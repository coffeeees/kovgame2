import { SURFACE_Y, Tile, isMineable, ropeX, tileAt, type World } from './world.ts';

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

export const Stance = { Air: 0, Ground: 1, Cling: 2 } as const;
/** st: 지금 자세. 땅에 서 있거나 벽·로프에 붙어 있을 때만 캘 수 있다. */
export interface Body extends Vec { vy: number; st: number }

const GRAVITY = 34;
const MAX_FALL = 17; // 낙하 피해는 없다
const CLIMB = 0.8; // 걷는 속도 대비
const ROPE = 1.7;
const TOUCH = 0.03;
const GRAB = 0.25; // 오를 때는 조금 떨어진 벽도 잡아, 한 칸 갱도에서는 위만 눌러도 된다

function wallAt(o: World, p: Vec, side: number, gap: number): boolean {
  const x = Math.floor(p.x + side * (HALF + gap));
  // 위쪽을 조금 더 살펴 한 칸짜리 옆굴은 끊기지 않고 지나 오른다
  for (let y = Math.floor(p.y - HALF - 0.3); y <= Math.floor(p.y + HALF - TOUCH); y++) if (tileAt(o, x, y) !== Tile.Empty) return true;
  return false;
}
export const onRope = (o: World, p: Vec): boolean =>
  Math.floor(p.x) === ropeX(o) && p.y > SURFACE_Y - 1 && tileAt(o, Math.floor(p.x), Math.floor(p.y)) === Tile.Empty;

/**
 * 서버와 클라이언트 예측이 함께 쓰는 이동. p를 직접 바꾼다.
 * 좌우: 걷기, 아래: 구멍으로 내려가기, 위: 닿은 벽이나 로프를 오르기, 벽 쪽 유지: 매달리기, 그 밖에는 떨어진다.
 */
export function stepMove(o: World, p: Body, dx: number, dy: number, speed: number, dt: number): void {
  const n = Math.max(1, Math.ceil((dt * MAX_FALL) / 0.45)); // 한 번에 반 칸 넘게 움직이지 않는다
  for (let i = 0; i < n; i++) subStep(o, p, dx, dy, speed, dt / n);
}

function subStep(o: World, p: Body, dx: number, dy: number, speed: number, dt: number): void {
  if (dt <= 0) return;
  const reach = speed * dt;
  const gap = dy < 0 ? GRAB : TOUCH;
  const left = wallAt(o, p, -1, gap), right = wallAt(o, p, 1, gap), rope = onRope(o, p);

  // 벽 끝까지 올랐으면 위로만 눌러도 턱 위로 올라선다
  if (dy < 0 && !dx && !left && !right && !rope) {
    const foot = Math.floor(p.y + HALF + 0.2);
    if (tileAt(o, Math.floor(p.x), foot) === Tile.Empty) {
      if (tileAt(o, Math.floor(p.x + HALF + GRAB), foot) !== Tile.Empty) dx = 1;
      else if (tileAt(o, Math.floor(p.x - HALF - GRAB), foot) !== Tile.Empty) dx = -1;
    }
  }

  // 아래를 누르면 빠르게 걷다가도 구멍 위에서 멈춰 내려간다
  if (dy > 0 && tileAt(o, Math.floor(p.x), Math.floor(p.y + HALF + 0.02)) === Tile.Empty) dx = 0;

  let entering = false;
  if (dx) {
    const nx = p.x + dx * reach;
    if (!blocked(o, nx, p.y)) p.x = nx;
    else {
      const wall = Math.floor(nx + dx * HALF);
      const flush = dx > 0 ? wall - HALF - EPS : wall + 1 + HALF + EPS;
      if ((flush - p.x) * dx > 0 && !blocked(o, flush, p.y)) p.x = flush;
      // 옆굴 입구에 살짝 어긋나 있으면 가운데로 밀어 넣는다
      if (tileAt(o, wall, Math.floor(p.y)) === Tile.Empty) {
        const y = toward(p.y, Math.floor(p.y) + 0.5, reach);
        if (!blocked(o, p.x, y)) { p.y = y; entering = true; }
      }
    }
  }

  const standing = p.vy >= 0 && blocked(o, p.x, p.y + 0.02);
  if (dy < 0 && (rope || left || right)) {
    p.vy = -speed * (rope ? ROPE : CLIMB);
    p.st = Stance.Cling;
    if (rope && !dx) p.x = toward(p.x, ropeX(o) + 0.5, reach);
    if (rope && p.y + p.vy * dt < SURFACE_Y - 0.9) p.vy = Math.min(0, (SURFACE_Y - 0.9 - p.y) / dt); // 로프 꼭대기
  } else if (standing) {
    p.vy = 0;
    p.st = Stance.Ground;
    const floor = Math.floor(p.y + HALF + 0.02) - HALF - EPS;
    if (floor > p.y && !blocked(o, p.x, floor)) p.y = floor;
    // 발밑 가운데가 뚫렸으면 그 구멍으로 미끄러진다
    if (!dx && tileAt(o, Math.floor(p.x), Math.floor(p.y + HALF + 0.02)) === Tile.Empty) {
      const x = toward(p.x, Math.floor(p.x) + 0.5, reach);
      if (!blocked(o, x, p.y)) p.x = x;
    }
  } else if (dy <= 0 && ((dx < 0 && left) || (dx > 0 && right))) {
    p.vy = 0;
    p.st = Stance.Cling;
  } else if (entering) p.vy = 0;
  else {
    p.vy = Math.min(MAX_FALL, p.vy + GRAVITY * dt);
    p.st = Stance.Air;
  }
  if (!p.vy) return;

  const ny = p.y + p.vy * dt;
  if (!blocked(o, p.x, ny)) { p.y = ny; return; }
  const down = p.vy > 0, wall = Math.floor(ny + (down ? HALF : -HALF));
  const flush = down ? wall - HALF - EPS : wall + 1 + HALF + EPS;
  if ((flush - p.y) * p.vy > 0 && !blocked(o, p.x, flush)) p.y = flush;
  if (down) p.st = Stance.Ground;
  else if (!dx && tileAt(o, Math.floor(p.x), wall) === Tile.Empty) { // 머리 위 구멍으로
    const x = toward(p.x, Math.floor(p.x) + 0.5, reach);
    if (!blocked(o, x, p.y)) p.x = x;
  }
  p.vy = 0;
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
