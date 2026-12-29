import { Tile, isMineable, tileAt, type World } from './world.ts';

export const TICK_MS = 50;
export const TICK = TICK_MS / 1000;
export const REACH = 2.5;
const HALF = 0.4; // 몸통은 0.8칸이라 한 칸 굴을 지나갈 수 있다
const EPS = 1e-4;

export interface Vec { x: number; y: number }

function blocked(o: World, x: number, y: number): boolean {
  for (let ty = Math.floor(y - HALF); ty <= Math.floor(y + HALF); ty++)
    for (let tx = Math.floor(x - HALF); tx <= Math.floor(x + HALF); tx++)
      if (tileAt(o, tx, ty) !== Tile.Empty) return true;
  return false;
}

const toward = (from: number, to: number, max: number) => from + Math.max(-max, Math.min(max, to - from));

/** 서버와 클라이언트 예측이 함께 쓰는 이동. p를 직접 바꾼다. */
export function stepMove(o: World, p: Vec, dx: number, dy: number, speed: number, dt: number): void {
  const len = Math.hypot(dx, dy);
  if (!len) return;
  const vx = (dx / len) * speed * dt;
  const vy = (dy / len) * speed * dt;
  if (vx) {
    const nx = p.x + vx;
    if (!blocked(o, nx, p.y)) p.x = nx;
    else {
      const wall = Math.floor(nx + Math.sign(vx) * HALF);
      const flush = vx > 0 ? wall - HALF - EPS : wall + 1 + HALF + EPS;
      if ((flush - p.x) * vx > 0 && !blocked(o, flush, p.y)) p.x = flush;
      // 굴 입구에 살짝 어긋나 있으면 가운데로 밀어 넣는다
      if (!dy && tileAt(o, wall, Math.floor(p.y)) === Tile.Empty) {
        const y = toward(p.y, Math.floor(p.y) + 0.5, Math.abs(vx));
        if (!blocked(o, p.x, y)) p.y = y;
      }
    }
  }
  if (vy) {
    const ny = p.y + vy;
    if (!blocked(o, p.x, ny)) p.y = ny;
    else {
      const wall = Math.floor(ny + Math.sign(vy) * HALF);
      const flush = vy > 0 ? wall - HALF - EPS : wall + 1 + HALF + EPS;
      if ((flush - p.y) * vy > 0 && !blocked(o, p.x, flush)) p.y = flush;
      if (!dx && tileAt(o, Math.floor(p.x), wall) === Tile.Empty) {
        const x = toward(p.x, Math.floor(p.x) + 0.5, Math.abs(vy));
        if (!blocked(o, x, p.y)) p.x = x;
      }
    }
  }
}

/** 조준 방향에서 처음 만나는 타일. 경계에 막히면 null. */
export function raycast(o: World, from: Vec, aim: number, reach = REACH): { tx: number; ty: number; x: number; y: number } | null {
  const dx = Math.cos(aim), dy = Math.sin(aim);
  let tx = Math.floor(from.x), ty = Math.floor(from.y);
  const sx = Math.sign(dx), sy = Math.sign(dy);
  let nextX = sx ? ((sx > 0 ? tx + 1 : tx) - from.x) / dx : Infinity;
  let nextY = sy ? ((sy > 0 ? ty + 1 : ty) - from.y) / dy : Infinity;
  for (;;) {
    let d: number;
    if (nextX < nextY) { d = nextX; tx += sx; nextX += sx / dx; }
    else { d = nextY; ty += sy; nextY += sy / dy; }
    if (d > reach) return null;
    const t = tileAt(o, tx, ty);
    if (t === Tile.Empty) continue;
    return isMineable(t) ? { tx, ty, x: from.x + dx * d, y: from.y + dy * d } : null;
  }
}

/** 첫 타일과, 그 주변에서 가까운 순서로 count개까지의 타일 번호 */
export function mineTargets(o: World, hit: { tx: number; ty: number }, aim: number, count: number): number[] {
  const first = hit.ty * o.w + hit.tx;
  if (count <= 1) return [first];
  const push = (Math.sqrt(count) - 1) / 2;
  const cx = hit.tx + Math.cos(aim) * push, cy = hit.ty + Math.sin(aim) * push;
  const r = Math.ceil(Math.sqrt(count)) + 1;
  const found: { i: number; d: number }[] = [];
  for (let y = hit.ty - r; y <= hit.ty + r; y++)
    for (let x = hit.tx - r; x <= hit.tx + r; x++) {
      const i = y * o.w + x;
      const d = Math.hypot(x - cx, y - cy);
      if (i !== first && d <= r && isMineable(tileAt(o, x, y))) found.push({ i, d });
    }
  found.sort((a, b) => a.d - b.d || a.i - b.i);
  return [first, ...found.slice(0, count - 1).map((f) => f.i)];
}
