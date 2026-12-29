// 실제 서버 규칙(Room)으로 표층을 플레이하는 봇. 계산 모델의 가정을 검증한다.
// 실행: npm run bot
import { pathToFileURL } from 'node:url';
import { PROTOCOL, SURFACE_Y, TICK, Tile, atShop, ropeX, statsFor, tileAt, tileHp } from '../packages/shared/src/index.ts';
import { Room } from '../packages/server/src/room.ts';
import { PLAYERS, choose, loadBalance, simulate, throughput } from './simulate.mjs';

const b = loadBalance(), layer = b.layers[0];

/** 걷기·벽 타기·낙하·굴착 시간을 비용으로 삼은 최단 경로의 첫걸음. 목표는 상점이거나 가장 빨리 캘 수 있는 광석. */
function plan(o, p, lv, home) {
  const s = statsFor(lv), W = o.w, T = o.tiles;
  const dig = [0, 1, 2, 3].map((k) => (k ? Math.ceil(tileHp(k) / s.power - 1e-9) / s.rate : 0));
  const from = Math.floor(p.y) * W + Math.floor(p.x);
  const cost = new Map([[from, 0]]), first = new Map(), done = new Set();
  const heap = [[0, from]];
  const push = (e) => { let i = heap.push(e) - 1; while (i && heap[(i - 1) >> 1][0] > heap[i][0]) { const j = (i - 1) >> 1; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
  const pop = () => {
    const top = heap[0], e = heap.pop();
    if (heap.length) { heap[0] = e; for (let i = 0; ;) { let j = i * 2 + 1; if (j >= heap.length) break; if (j + 1 < heap.length && heap[j + 1][0] < heap[j][0]) j++; if (heap[j][0] >= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } }
    return top;
  };
  const rope = ropeX(o);
  while (heap.length) {
    const [c, i] = pop();
    if (done.has(i)) continue;
    done.add(i);
    const x = i % W, y = (i - x) / W;
    if (i !== from && (home ? atShop(o, { x: x + 0.5, y: y + 0.5 }) : T[i] === Tile.Ore || T[i] === Tile.Crystal)) return first.get(i);
    const step = (j, sec) => {
      if (T[j] === Tile.Boundary || done.has(j)) return;
      const n = c + sec + dig[T[j]] * (T[j] === Tile.Crystal ? 0.5 : 1); // 수정은 조금 멀어도 간다
      if (n < (cost.get(j) ?? Infinity)) { cost.set(j, n); first.set(j, i === from ? j : first.get(i)); push([n, j]); }
    };
    const floor = T[i + W] !== Tile.Empty;
    for (const d of [-1, 1]) if (floor || T[i + d] !== Tile.Empty || T[i + d + W] !== Tile.Empty) step(i + d, 1 / s.speed);
    step(i + W, 0.1);
    const onRope = x === rope && y >= SURFACE_Y - 1;
    if (y > 1 && (onRope || T[i - 1] || T[i + 1] || T[i - W - 1] || T[i - W + 1])) step(i - W, 1 / (s.speed * (onRope ? 1.7 : 0.8)));
  }
  return null;
}

export function play(seed, policy, minutes, fixed = null, endless = false) {
  const room = new Room(seed), o = room.world;
  const mix = [0, 0, 0, 0];
  const id = room.join({ t: 'join', v: PROTOCOL, name: 'bot' }, (m) => { if (m.t === 'snap') for (const [, type] of m.broken) mix[type]++; });
  const p = room.players.get(id);
  if (fixed) p.lv = { ...fixed };
  let seq = 0, buys = [], goal = null, ideal = 0, home = false, lastVisit = 0, away = 0, full = 0, trips = 0, wait = 0, t = 0;
  let next = null, planned = -1, planKey = '', idle = 0, maxIdle = 0, lastMined = 0;
  const act = (dx, dy, aim) => { room.handle(id, { t: 'in', seq: ++seq, dx, dy, aim, mine: true }); room.tick(); };

  const travel = () => {
    const cx = Math.floor(p.x), cy = Math.floor(p.y), key = `${cx},${cy},${p.mined},${home}`;
    if (key !== planKey || t - planned > 1) { next = plan(o, p, p.lv, home); planKey = key; planned = t; }
    if (next === null) return act(0, 0, 0);
    const nx = next % o.w, ny = Math.floor(next / o.w);
    const aim = Math.atan2(ny + 0.5 - p.y, nx + 0.5 - p.x);
    if (ny === cy) return act(nx - cx, 0, aim);
    if (ny > cy) return act(0, 0, aim);
    // 오를 때는 벽 쪽으로 붙는다
    const off = p.x - cx - 0.5, solid = (d) => tileAt(o, cx + d, cy) || tileAt(o, cx + d, cy - 1);
    const d = cx === ropeX(o) ? 0 : solid(-1) ? -1 : 1;
    act(d && off * d < -0.12 ? d : 0, -1, aim);
  };
  for (let n = 1; n * TICK < minutes * 60; n++) {
    t = n * TICK;
    if (!fixed && !endless && p.mined >= layer.goalTiles) { goal = t; break; }
    idle = p.mined > lastMined ? 0 : idle + TICK; lastMined = p.mined; maxIdle = Math.max(maxIdle, idle);
    if (!home) ideal += throughput(b, p.lv, layer, 1).tiles * TICK;
    else {
      away += TICK;
      if (atShop(o, p)) {
        act(0, 0, 0);
        if (!atShop(o, p) || (wait += TICK) < 2) continue; // 상점을 열고 고르는 시간
        for (let want; (want = choose(b, p.lv, layer, policy)) && p.ore >= want.c * 1000;) {
          const had = p.lv[want.k];
          room.handle(id, { t: 'buy', id: `b${n}-${buys.length}`, k: want.k });
          if (p.lv[want.k] === had) throw new Error('살 수 있어야 하는데 거절됨');
          buys.push(t);
        }
        home = false; wait = 0; lastVisit = t; trips++;
        continue;
      }
    }
    travel();
    if (!fixed && !home) {
      const want = choose(b, p.lv, layer, policy);
      const packed = p.load >= statsFor(p.lv).bag * 1000;
      if (packed) full++;
      home = packed || (!!want && p.ore + p.bag >= want.c * 1000 && t - lastVisit >= (trips ? policy.visitGap : 0));
    }
  }
  return { goal, full, mined: p.mined, buys, trips, maxIdle, away: away / t, lv: p.lv, eff: p.mined / ideal, ore: mix[Tile.Ore] / p.mined, crystal: mix[Tile.Crystal] / p.mined };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, policy] of Object.entries(PLAYERS)) {
    const runs = [1, 2, 3, 4, 5].map((s) => play(s, policy, 25));
    const avg = (f) => runs.reduce((n, r) => n + f(r), 0) / runs.length;
    // 봇은 쉬지 않으므로 효율 100%인 모델과 비교한다. 핵은 아직 게임에 없다.
    const model = simulate({ ...b, layers: [{ ...layer, coreHp: 1 }] }, 1, { ...policy, efficiency: 1 }).minutes;
    console.log(`${name} 구매 방식: 표층 ${layer.goalTiles}타일에 봇 ${avg((r) => (r.goal ?? NaN) / 60).toFixed(1)}분, 모델 ${model.toFixed(1)}분 | 채굴 효율 ${(avg((r) => r.eff) * 100).toFixed(0)}% | 첫 강화 ${avg((r) => r.buys[0]).toFixed(0)}초, 강화 ${avg((r) => r.buys.length).toFixed(1)}회, 상점 ${avg((r) => r.trips).toFixed(1)}번(시간의 ${(avg((r) => r.away) * 100).toFixed(0)}%, 배낭이 차서 ${avg((r) => r.full).toFixed(1)}번) | 캔 타일 중 광석 ${(avg((r) => r.ore) * 100).toFixed(0)}%, 수정 ${(avg((r) => r.crystal) * 100).toFixed(1)}%`);
  }
}
