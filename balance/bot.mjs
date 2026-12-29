// 실제 서버 규칙(Room)으로 표층을 플레이하는 봇. 계산 모델의 가정을 검증한다.
// 실행: npm run bot
import { pathToFileURL } from 'node:url';
import { PROTOCOL, TICK, Tile, isMineable, tileAt } from '../packages/shared/src/index.ts';
import { Room } from '../packages/server/src/room.ts';
import { PLAYERS, choose, loadBalance, simulate, throughput } from './simulate.mjs';

const b = loadBalance(), layer = b.layers[0];

export function play(seed, policy, minutes, fixed = null) {
  const room = new Room(seed), o = room.world;
  const mix = [0, 0, 0, 0];
  const id = room.join({ t: 'join', v: PROTOCOL, name: 'bot' }, (m) => { if (m.t === 'snap') for (const [, type] of m.broken) mix[type]++; });
  const p = room.players.get(id);
  if (fixed) p.lv = { ...fixed };
  let seq = 0, target = null, lastBuy = -99, buys = [], goal = null, ideal = 0;

  // 가까운 광석을 고르되 수정은 조금 멀어도 간다
  const seek = () => {
    const px = Math.floor(p.x), py = Math.floor(p.y);
    let best = null;
    for (let y = py - 9; y <= py + 9; y++) for (let x = px - 14; x <= px + 14; x++) {
      const t = tileAt(o, x, y);
      if (t !== Tile.Ore && t !== Tile.Crystal) continue;
      const d = Math.abs(x - px) + Math.abs(y - py) - (t === Tile.Crystal ? 4 : 0);
      if (!best || d < best.d) best = { x, y, d };
    }
    return best ?? { x: px, y: Math.min(o.h - 3, py + 8), d: 0 };
  };
  for (let n = 1; n * TICK < minutes * 60; n++) {
    const t = n * TICK;
    if (!target || !isMineable(tileAt(o, target.x, target.y))) target = seek();
    const dx = target.x + 0.5 - p.x, dy = target.y + 0.5 - p.y;
    const near = Math.hypot(dx, dy) < 1.9;
    // 가로로 먼저 맞추고 세로로 판다
    const h = Math.abs(dx) > 0.2;
    const mx = near ? 0 : h ? Math.sign(dx) : 0, my = near || h ? 0 : Math.sign(dy);
    const aim = near ? Math.atan2(dy, dx) : Math.atan2(my, mx);
    room.handle(id, { t: 'in', seq: ++seq, dx: mx, dy: my, aim, mine: true });
    room.tick();
    ideal += throughput(b, p.lv, layer, 1).tiles * TICK;
    if (!fixed && p.mined >= layer.goalTiles) { goal = t; break; }
    const want = !fixed && choose(b, p.lv, layer, policy, throughput(b, p.lv, layer, policy.efficiency).income);
    if (want && p.ore >= want.c * 1000 && t - lastBuy >= policy.buyDelay) {
      room.handle(id, { t: 'buy', id: `b${n}`, k: want.k }); lastBuy = t; buys.push(t);
    }
  }
  return { goal, mined: p.mined, buys, lv: p.lv, eff: p.mined / ideal, ore: mix[Tile.Ore] / p.mined, crystal: mix[Tile.Crystal] / p.mined };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, policy] of Object.entries(PLAYERS)) {
    const runs = [1, 2, 3, 4, 5].map((s) => play(s, policy, 15));
    const avg = (f) => runs.reduce((n, r) => n + f(r), 0) / runs.length;
    // 봇은 쉬지 않으므로 효율 100%인 모델과 비교한다. 핵은 아직 게임에 없다.
    const model = simulate({ ...b, layers: [{ ...layer, coreHp: 1 }] }, 1, { ...policy, efficiency: 1 }).minutes;
    console.log(`${name} 구매 방식: 표층 ${layer.goalTiles}타일에 봇 ${avg((r) => (r.goal ?? NaN) / 60).toFixed(1)}분, 모델 ${model.toFixed(1)}분 | 채굴 효율 ${(avg((r) => r.eff) * 100).toFixed(0)}% | 첫 강화 ${avg((r) => r.buys[0]).toFixed(0)}초, 강화 ${avg((r) => r.buys.length).toFixed(1)}회 | 캔 타일 중 광석 ${(avg((r) => r.ore) * 100).toFixed(0)}%, 수정 ${(avg((r) => r.crystal) * 100).toFixed(1)}%`);
  }
}
