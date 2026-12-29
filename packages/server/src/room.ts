// 방 하나의 권위 있는 상태. 네트워크도 Node도 모르므로 브라우저 체험판에서도 그대로 돌아간다.
import {
  MAX_PLAYERS, NAME_MAX, PROTOCOL, Stance, TICK, Tile, atShop, generateWorld, isMineable, isUpgradeKey, mineTargets, newLevels, raycast,
  spawnPoint, statsFor, stepMove, tileHp, tileReward, upgradeCost, balance,
  type Broken, type Damaged, type Levels, type ServerMsg, type UpgradeKey, type World,
} from '@deepmine/shared';

interface Cmd { seq: number; dx: number; dy: number; aim: number; mine: boolean }
interface Player {
  id: number; slot: number; name: string; send: (m: ServerMsg) => void;
  x: number; y: number; vy: number; st: number; aim: number; mine: boolean;
  queue: Cmd[]; lastSeq: number; ack: number; budget: number; lastInputTick: number;
  cooldown: number; ore: number; bag: number; load: number; gain: number; lv: Levels;
  results: Map<string, { ok: boolean; k: UpgradeKey }>;
  joinTick: number; mined: number; firstBuy: number;
}
interface Damage { hp: number; by: Map<number, number> }

const INPUT_TIMEOUT_TICKS = 10; // 0.5초
const MAX_QUEUE = 20;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const axis = (v: unknown): v is number => v === -1 || v === 0 || v === 1;

export function cleanName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim() : '';
  return [...s].slice(0, NAME_MAX).join('') || '광부';
}

export class Room {
  readonly world: World;
  readonly players = new Map<number, Player>();
  private damage = new Map<number, Damage>();
  private broken: Broken[] = [];
  private touched = new Set<number>();
  private rev = 0;
  private tickNo = 0;
  private nextId = 1;
  /** 직전 틱 처리 시간(ms) */
  lastMs = 0;

  constructor(seed: number, w?: number, h?: number) {
    this.world = generateWorld(seed, w, h);
  }

  /** 들어올 수 없으면 null */
  join(msg: unknown, send: (m: ServerMsg) => void): number | null {
    const m = (msg ?? {}) as Record<string, unknown>;
    if (m.t !== 'join') return null;
    if (m.v !== PROTOCOL) { send({ t: 'refused', reason: 'version' }); return null; }
    if (this.players.size >= MAX_PLAYERS) { send({ t: 'refused', reason: 'full' }); return null; }
    const used = new Set([...this.players.values()].map((p) => p.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    const id = this.nextId++;
    this.players.set(id, {
      id, slot, name: cleanName(m.name), send, ...spawnPoint(this.world, slot), vy: 0, st: Stance.Air, aim: Math.PI / 2, mine: false,
      queue: [], lastSeq: 0, ack: 0, budget: 1, lastInputTick: this.tickNo,
      cooldown: 0, ore: 0, bag: 0, load: 0, gain: 0, lv: newLevels(), results: new Map(),
      joinTick: this.tickNo, mined: 0, firstBuy: 0,
    });
    let bin = '';
    for (const b of this.world.tiles) bin += String.fromCharCode(b);
    // 이번 틱의 변경분은 이미 타일에 반영돼 있고, 다음 스냅샷에서 다시 와도 결과가 같다
    send({ t: 'welcome', v: PROTOCOL, id, w: this.world.w, h: this.world.h, tiles: btoa(bin), damaged: [...this.damage.keys()].map((i) => this.damagedView(i)), rev: this.rev });
    return id;
  }

  leave(id: number): void { this.players.delete(id); }

  /** 검증되지 않은 메시지를 받는다. 이상한 값은 조용히 버린다. */
  handle(id: number, msg: unknown): void {
    const p = this.players.get(id);
    if (!p || typeof msg !== 'object' || msg === null) return;
    const m = msg as Record<string, unknown>;
    if (m.t === 'in') {
      if (!Number.isSafeInteger(m.seq) || (m.seq as number) <= p.lastSeq || !axis(m.dx) || !axis(m.dy) || !finite(m.aim) || Math.abs(m.aim) > 7 || typeof m.mine !== 'boolean') return;
      p.lastSeq = m.seq as number;
      p.queue.push({ seq: p.lastSeq, dx: m.dx, dy: m.dy, aim: m.aim, mine: m.mine });
      if (p.queue.length > MAX_QUEUE) p.queue.shift();
      p.lastInputTick = this.tickNo;
    } else if (m.t === 'buy') {
      if (typeof m.id === 'string' && m.id.length > 0 && m.id.length <= 40 && isUpgradeKey(m.k)) this.buy(p, m.id, m.k);
    } else if (m.t === 'ping' && finite(m.c)) p.send({ t: 'pong', c: m.c });
  }

  private buy(p: Player, id: string, k: UpgradeKey): void {
    let r = p.results.get(id);
    if (!r) {
      const cost = upgradeCost(k, p.lv[k]) * 1000;
      const ok = atShop(this.world, p) && p.lv[k] < balance.upgrades[k].maxLevel && p.ore >= cost;
      if (ok) {
        p.ore -= cost;
        p.lv[k]++;
        p.firstBuy ||= (this.tickNo - p.joinTick) * TICK;
      }
      r = { ok, k };
      p.results.set(id, r);
      if (p.results.size > 100) p.results.delete(p.results.keys().next().value!);
    }
    p.send({ t: 'bought', id, ...r });
  }

  tick(): void {
    const t0 = performance.now();
    this.tickNo++;
    for (const p of this.players.values()) {
      const s = statsFor(p.lv);
      // 명령 하나가 1틱의 이동이다. 틱마다 1개씩만 허용량이 쌓이므로 빨리 보내도 빨라지지 않는다.
      p.budget = Math.min(10, p.budget + 1);
      for (let n = 0; p.queue.length && p.budget >= 1 && n < 3; n++) {
        const c = p.queue.shift()!;
        p.budget--;
        stepMove(this.world, p, c.dx, c.dy, s.speed, TICK);
        p.aim = c.aim; p.mine = c.mine; p.ack = c.seq;
      }
      if (this.tickNo - p.lastInputTick > INPUT_TIMEOUT_TICKS) p.mine = false;
      p.cooldown = Math.max(0, p.cooldown - TICK);
      if (p.mine) this.mine(p, s);
      if (p.load && atShop(this.world, p)) { p.ore += p.bag; p.bag = p.load = 0; } // 상점에 오면 배낭을 비워 판다
    }
    this.lastMs = performance.now() - t0;
    this.broadcast();
  }

  private mine(p: Player, s: { power: number; rate: number; area: number }): void {
    // 부동소수점 오차로 타격이 한 틱 밀리지 않게 여유를 둔다
    if (p.cooldown > TICK / 2 || p.st === Stance.Air) return; // 떨어지는 중에는 못 캔다
    const hit = raycast(this.world, p, p.aim);
    if (!hit) return;
    p.cooldown += 1 / s.rate;
    for (const i of mineTargets(this.world, hit, p.aim, s.area)) this.hitTile(p, i, s.power);
  }

  private hitTile(p: Player, i: number, power: number): void {
    const type = this.world.tiles[i];
    if (!isMineable(type)) return;
    let d = this.damage.get(i);
    if (!d) this.damage.set(i, (d = { hp: tileHp(type), by: new Map() }));
    const dealt = Math.min(d.hp, power); // 남은 내구도까지만 기여로 인정
    d.hp -= dealt;
    d.by.set(p.id, (d.by.get(p.id) ?? 0) + dealt);
    if (d.hp > 1e-9) { this.touched.add(i); return; }

    this.world.tiles[i] = Tile.Empty;
    this.damage.delete(i);
    this.touched.delete(i);
    this.broken.push([i, type, p.id]);
    this.rev++;
    p.mined++;
    this.share(tileReward(type), d.by, p);
  }

  /** 기여한 비율로 나누고, 나머지는 마지막에 부순 사람에게 준다. 배낭에 자리가 있으면 합계는 항상 보상과 같다. */
  private share(reward: number, by: Map<number, number>, last: Player): void {
    const here = [...by].filter(([id]) => this.players.has(id));
    const total = here.reduce((n, [, v]) => n + v, 0);
    let left = reward, room = 1000; // 타일 하나는 배낭 한 칸(1000)
    for (const [id, v] of here) {
      if (id === last.id) continue;
      const part = Math.floor((reward * v) / total);
      const size = Math.floor((1000 * v) / total);
      this.store(this.players.get(id)!, part, size);
      left -= part; room -= size;
    }
    this.store(last, left, room);
  }

  /** 자리가 모자라면 들어가는 만큼만 담고 나머지는 버려진다 */
  private store(p: Player, value: number, size: number): void {
    const free = statsFor(p.lv).bag * 1000 - p.load;
    if (free < size) { value = Math.floor((value * free) / size); size = free; }
    p.bag += value; p.gain += value; p.load += size;
  }

  private damagedView(i: number): Damaged {
    return [i, Math.ceil((this.damage.get(i)!.hp / tileHp(this.world.tiles[i])) * 100)];
  }

  private broadcast(): void {
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const players = [...this.players.values()].map((p) => ({ id: p.id, name: p.name, slot: p.slot, x: round(p.x), y: round(p.y), aim: round(p.aim), mine: p.mine, st: p.st, lv: p.lv }));
    const damaged = [...this.touched].map((i) => this.damagedView(i));
    for (const p of this.players.values()) {
      p.send({
        t: 'snap', rev: this.rev, players, broken: this.broken, damaged, ms: round(this.lastMs),
        me: { ack: p.ack, x: p.x, y: p.y, vy: p.vy, st: p.st, ore: p.ore, bag: p.bag, load: p.load, gain: p.gain, mined: p.mined, firstBuy: p.firstBuy },
      });
      p.gain = 0;
    }
    this.broken = [];
    this.touched.clear();
  }
}
