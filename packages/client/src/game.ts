// 서버 상태의 사본과 내 이동 예측. 그리기는 모른다.
import {
  Stance, TICK, UPGRADE_KEYS, atShop, balance, newLevels, statsFor, stepMove, upgradeCost,
  type Body, type Broken, type PlayerView, type SelfView, type ServerMsg, type UpgradeKey, type Vec, type World,
} from '@deepmine/shared';
import type { Link } from './net.ts';

export interface Input { dx: number; dy: number; aim: number; mine: boolean }
export interface Friend { view: PlayerView; x: number; y: number; aim: number; trail: { at: number; x: number; y: number; aim: number }[] }

const INTERP_MS = 110; // 친구는 조금 늦게, 대신 부드럽게

export class Game {
  readonly damaged = new Map<number, number>();
  readonly players = new Map<number, Friend>();
  me: SelfView = { ack: 0, x: 0, y: 0, vy: 0, st: Stance.Air, ore: 0, bag: 0, load: 0, gain: 0, mined: 0, firstBuy: 0 };
  lv = newLevels();
  serverMs = 0;
  rtt = 0;
  /** 화면에 그릴 내 위치 */
  pos: Vec = { x: 0, y: 0 };
  onTiles: (broken: Broken[], damaged: number[]) => void = () => {};
  onGain: (milli: number) => void = () => {};
  onSold: (milli: number) => void = () => {};
  onBought: (k: UpgradeKey, ok: boolean) => void = () => {};

  private base: Body = { x: 0, y: 0, vy: 0, st: Stance.Air };
  private offset: Vec = { x: 0, y: 0 };
  private pending: { seq: number; dx: number; dy: number }[] = [];
  private seq = 0;
  private acc = 0;
  private buyNo = 0;
  private waiting = new Set<UpgradeKey>();
  private link: Link;
  readonly world: World;
  readonly id: number;

  constructor(link: Link, w: Extract<ServerMsg, { t: 'welcome' }>) {
    this.link = link;
    this.id = w.id;
    this.world = { w: w.w, h: w.h, tiles: Uint8Array.from(atob(w.tiles), (c) => c.charCodeAt(0)) };
    for (const [i, hp] of w.damaged) this.damaged.set(i, hp);
    link.onMessage = (m) => this.receive(m);
    setInterval(() => link.send({ t: 'ping', c: performance.now() }), 1000);
  }

  get stats() { return statsFor(this.lv); }
  get ready() { return this.players.has(this.id); }

  cost(k: UpgradeKey): number | null {
    return this.lv[k] >= balance.upgrades[k].maxLevel ? null : upgradeCost(k, this.lv[k]);
  }
  canBuy(k: UpgradeKey): boolean { const c = this.cost(k); return c !== null && this.me.ore >= c * 1000; }
  get atShop() { return atShop(this.world, this.pos); }
  /** 내 자세(예측값) */
  get stance() { return this.base.st; }
  get bagFull() { return this.me.load >= this.stats.bag * 1000; }
  /** 배낭을 팔면 살 수 있는 것까지 */
  get canBuySoon() { return UPGRADE_KEYS.some((k) => { const c = this.cost(k); return c !== null && this.me.ore + this.me.bag >= c * 1000; }); }
  get canBuyAny() { return UPGRADE_KEYS.some((k) => this.canBuy(k)); }

  buy(k: UpgradeKey): void {
    if (this.waiting.has(k)) return;
    this.waiting.add(k); // 응답 전에는 같은 강화를 또 보내지 않는다
    this.link.send({ t: 'buy', id: `${this.id}-${++this.buyNo}`, k });
  }

  private receive(m: ServerMsg): void {
    if (m.t === 'pong') this.rtt = performance.now() - m.c;
    else if (m.t === 'bought') { this.waiting.delete(m.k); this.onBought(m.k, m.ok); }
    else if (m.t === 'snap') this.snapshot(m);
  }

  private snapshot(m: Extract<ServerMsg, { t: 'snap' }>): void {
    const now = performance.now();
    this.serverMs = m.ms;
    for (const [i] of m.broken) { this.world.tiles[i] = 0; this.damaged.delete(i); }
    for (const [i, hp] of m.damaged) this.damaged.set(i, hp);
    const first = !this.ready;
    const seen = new Set<number>();
    for (const v of m.players) {
      seen.add(v.id);
      let f = this.players.get(v.id);
      if (!f) this.players.set(v.id, (f = { view: v, x: v.x, y: v.y, aim: v.aim, trail: [] }));
      f.view = v;
      f.trail.push({ at: now, x: v.x, y: v.y, aim: v.aim });
      while (f.trail.length > 2 && f.trail[1].at < now - INTERP_MS * 2) f.trail.shift();
      if (v.id === this.id) this.lv = v.lv;
    }
    for (const id of this.players.keys()) if (!seen.has(id)) this.players.delete(id);

    // 서버가 확인한 위치에서 아직 확인되지 않은 입력을 다시 적용한다
    const before = { ...this.base };
    const sold = m.me.ore - this.me.ore, emptied = this.me.load > 0 && m.me.load === 0;
    this.me = m.me;
    if (emptied && sold > 0) this.onSold(sold);
    this.base = { x: m.me.x, y: m.me.y, vy: m.me.vy, st: m.me.st };
    this.pending = this.pending.filter((c) => c.seq > m.me.ack);
    const { speed } = this.stats;
    for (const c of this.pending) stepMove(this.world, this.base, c.dx, c.dy, speed, TICK);
    if (!first) {
      const ex = before.x - this.base.x, ey = before.y - this.base.y;
      if (Math.hypot(ex, ey) < 3) { this.offset.x += ex; this.offset.y += ey; } // 어긋난 만큼 서서히 맞춘다
    }
    this.onTiles(m.broken, m.damaged.map((d) => d[0]));
    if (m.me.gain) this.onGain(m.me.gain);
  }

  frame(dt: number, input: Input): void {
    this.acc = Math.min(this.acc + dt, TICK * 4);
    const { speed } = this.stats;
    while (this.acc >= TICK) {
      this.acc -= TICK;
      const c = { seq: ++this.seq, dx: input.dx, dy: input.dy };
      this.link.send({ t: 'in', ...c, aim: input.aim, mine: input.mine });
      this.pending.push(c);
      stepMove(this.world, this.base, c.dx, c.dy, speed, TICK);
    }
    // 다음 명령까지 남은 시간도 미리 움직여 60FPS로 매끄럽게 보인다
    const p = { ...this.base };
    stepMove(this.world, p, input.dx, input.dy, speed, this.acc);
    const k = Math.exp(-dt * 14);
    this.offset.x *= k; this.offset.y *= k;
    this.pos = { x: p.x + this.offset.x, y: p.y + this.offset.y };

    const at = performance.now() - INTERP_MS;
    for (const f of this.players.values()) {
      const t = f.trail;
      let n = t.length - 1;
      while (n > 0 && t[n].at > at) n--;
      const a = t[n], b = t[Math.min(n + 1, t.length - 1)];
      const u = b.at > a.at ? Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at))) : 1;
      f.x = a.x + (b.x - a.x) * u;
      f.y = a.y + (b.y - a.y) * u;
      f.aim = a.aim + Math.atan2(Math.sin(b.aim - a.aim), Math.cos(b.aim - a.aim)) * u;
    }
  }
}
