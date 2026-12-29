import { balance } from './balance.ts';

export const Tile = { Empty: 0, Rock: 1, Ore: 2, Crystal: 3, Boundary: 4 } as const;
export type TileType = (typeof Tile)[keyof typeof Tile];

/** 이 행부터 땅이 시작된다. 위쪽은 하늘. */
export const SURFACE_Y = 9;
export const CHUNK = 32;

export interface World { w: number; h: number; tiles: Uint8Array }

/** 결정적 난수(mulberry32) */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 월드 바깥은 부술 수 없는 경계로 취급한다. */
export const tileAt = (o: World, x: number, y: number): number =>
  x < 0 || y < 0 || x >= o.w || y >= o.h ? Tile.Boundary : o.tiles[y * o.w + x];

export const isMineable = (t: number): boolean => t === Tile.Rock || t === Tile.Ore || t === Tile.Crystal;

const MIX = balance.tileMix;
const kind = (t: number) => (t === Tile.Ore ? MIX.ore : t === Tile.Crystal ? MIX.crystal : MIX.rock);
const LAYER = balance.layers[0]; // 1A는 표층만 있다

export const tileHp = (t: number): number => LAYER.hp * kind(t).hp;
/** 1/1000 광물 단위의 정수 보상 */
export const tileReward = (t: number): number => Math.round(LAYER.reward * kind(t).reward * 1000);

/** 지상 상점의 바닥(부술 수 없음)과 갱도 로프의 위치 */
export const SHOP_W = 8;
export const shopLeft = (o: World) => Math.floor(o.w / 2) + 1;
export const ropeX = (o: World) => shopLeft(o) - 1;
export const atShop = (o: World, p: { x: number; y: number }): boolean =>
  p.x >= shopLeft(o) - 0.5 && p.x <= shopLeft(o) + SHOP_W + 0.5 && p.y < SURFACE_Y && p.y > SURFACE_Y - 4;

export const spawnPoint = (o: World, slot: number) => ({ x: shopLeft(o) + 1.2 + slot * 1.8, y: SURFACE_Y - 0.5 });

export function generateWorld(seed: number, w = 192, h = 120): World {
  const rand = rng(seed);
  const tiles = new Uint8Array(w * h);
  for (let y = SURFACE_Y; y < h; y++) tiles.fill(Tile.Rock, y * w, (y + 1) * w);
  const inside = (x: number, y: number) => x > 0 && x < w - 1 && y > SURFACE_Y && y < h - 1;

  // 상점 바닥과, 로프가 내려가는 갱도 입구
  for (let y = SURFACE_Y; y < SURFACE_Y + 2; y++) tiles.fill(Tile.Boundary, y * w + shopLeft({ w, h, tiles }), y * w + shopLeft({ w, h, tiles }) + SHOP_W);
  for (let y = SURFACE_Y; y < SURFACE_Y + 3; y++) tiles.fill(Tile.Empty, y * w + ropeX({ w, h, tiles }) - 1, y * w + ropeX({ w, h, tiles }) + 1); // 두 칸이라 걸어서 건너뛰지 않는다

  // 뭉친 덩어리를 만든다: 이미 칠한 칸의 이웃으로 번진다
  const blob = (type: number, x: number, y: number, size: number): number => {
    const cells: [number, number][] = [];
    const put = (cx: number, cy: number) => {
      if (!inside(cx, cy) || tiles[cy * w + cx] !== Tile.Rock) return;
      tiles[cy * w + cx] = type;
      cells.push([cx, cy]);
    };
    put(x, y);
    for (let guard = size * 8; cells.length && cells.length < size && guard > 0; guard--) {
      const [cx, cy] = cells[Math.floor(rand() * cells.length)];
      const d = Math.floor(rand() * 4);
      put(cx + [1, -1, 0, 0][d], cy + [0, 0, 1, -1][d]);
    }
    return cells.length;
  };
  const area = (w - 2) * (h - 2 - SURFACE_Y);

  // 작은 동굴
  for (let n = 0; n < area * 0.03; ) n += Math.max(1, blob(Tile.Empty, 1 + Math.floor(rand() * (w - 2)), SURFACE_Y + 5 + Math.floor(rand() * (h - SURFACE_Y - 7)), 8 + Math.floor(rand() * 16)));

  // 시작 지점 바로 아래에는 언제나 광맥이 있다
  const mid = Math.floor(w / 2);
  let ore = blob(Tile.Ore, mid - 5, SURFACE_Y + 3, 7) + blob(Tile.Ore, mid + 4, SURFACE_Y + 4, 8) + blob(Tile.Ore, mid - 1, SURFACE_Y + 8, 9);
  let crystal = blob(Tile.Crystal, mid + 1, SURFACE_Y + 13, 4);

  const minable = area * 0.97;
  const pick = () => [1 + Math.floor(rand() * (w - 2)), SURFACE_Y + 1 + Math.floor(rand() * (h - SURFACE_Y - 2))] as const;
  while (ore < minable * MIX.ore.share) { const [x, y] = pick(); ore += blob(Tile.Ore, x, y, 5 + Math.floor(rand() * 10)); }
  while (crystal < minable * MIX.crystal.share) {
    const [x, y] = pick();
    if (rand() < 0.25 + (0.75 * y) / h) crystal += blob(Tile.Crystal, x, y, 3 + Math.floor(rand() * 4));
  }
  for (let y = 0; y < h; y++) tiles[y * w] = tiles[y * w + w - 1] = Tile.Boundary;
  tiles.fill(Tile.Boundary, (h - 1) * w);
  return { w, h, tiles };
}
