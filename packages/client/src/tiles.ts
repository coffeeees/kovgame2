// 임시 도트: 타일을 코드로 그려 청크 텍스처에 굽는다.
import { CHUNK, SURFACE_Y, Tile, tileAt, type World } from '@deepmine/shared';
import { CanvasSource, Container, Sprite, Texture } from 'pixi.js';

export const PX = 16;

const hash = (x: number, y: number, n: number): number => {
  let h = (x * 374761393 + y * 668265263 + n * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: RGB, k = 1) => `rgb(${c.map((v) => Math.max(0, Math.min(255, Math.round(v * k)))).join()})`;
const hex = ([r, g, b]: RGB) => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
const TOP: RGB = [170, 112, 68], DEEP: RGB = [112, 84, 82];
const ORE: RGB = [240, 158, 66], CRYSTAL: RGB = [96, 226, 220];

const earth = (o: World, y: number): RGB => mix(TOP, DEEP, Math.min(1, (y - SURFACE_Y) / (o.h - SURFACE_Y)));
/** 파편 색 */
export const tileColor = (o: World, type: number, y: number): number => (type === Tile.Ore ? hex(ORE) : type === Tile.Crystal ? hex(CRYSTAL) : hex(earth(o, y)));

function lumps(r: (x: number, y: number, w: number, h: number, c: string) => void, x: number, y: number, c: RGB, gem: boolean): void {
  const spots = [[3, 3], [9, 2], [6, 7], [11, 8], [2, 10], [8, 12]];
  spots.forEach(([a, b], i) => {
    if (hash(x, y, 40 + i) < 0.18) return;
    const s = 3 + Math.floor(hash(x, y, 50 + i) * 2), t = gem ? s + 1 : s;
    a += Math.floor(hash(x, y, 60 + i) * 2);
    r(a - 1, b - 1, s + 2, t + 2, css(c, 0.38));
    r(a, b, s, t, css(c, 0.82));
    r(a, b, s - 1, t - 1, css(c));
    r(a, b, gem ? 1 : 2, gem ? 2 : 1, css(c, 1.6));
  });
}

export class TileLayer {
  readonly view = new Container();
  private chunks: { ctx: CanvasRenderingContext2D; tex: Texture; sprite: Sprite; dirty: Set<number> }[] = [];
  private cols: number;
  private o: World;
  private damaged: Map<number, number>;

  constructor(o: World, damaged: Map<number, number>) {
    this.o = o; this.damaged = damaged;
    this.cols = Math.ceil(o.w / CHUNK);
    for (let cy = 0; cy < Math.ceil(o.h / CHUNK); cy++)
      for (let cx = 0; cx < this.cols; cx++) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = CHUNK * PX;
        const tex = new Texture({ source: new CanvasSource({ resource: canvas, scaleMode: 'nearest' }) });
        const sprite = new Sprite(tex);
        sprite.position.set(cx * CHUNK * PX, cy * CHUNK * PX);
        this.view.addChild(sprite);
        const ctx = canvas.getContext('2d')!;
        this.chunks.push({ ctx, tex, sprite, dirty: new Set() });
        for (let y = cy * CHUNK; y < Math.min(o.h, (cy + 1) * CHUNK); y++) for (let x = cx * CHUNK; x < Math.min(o.w, (cx + 1) * CHUNK); x++) this.draw(ctx, x, y);
      }
  }

  touch(i: number, around: boolean): void {
    const x = i % this.o.w, y = Math.floor(i / this.o.w);
    const r = around ? 1 : 0;
    for (let ty = y - r; ty <= y + r; ty++) for (let tx = x - r; tx <= x + r; tx++) {
      if (tx < 0 || ty < 0 || tx >= this.o.w || ty >= this.o.h) continue;
      this.chunks[Math.floor(ty / CHUNK) * this.cols + Math.floor(tx / CHUNK)].dirty.add(ty * this.o.w + tx);
    }
  }

  /** 바뀐 타일만 다시 그리고, 보이는 청크 수를 돌려준다 */
  update(l: number, t: number, r: number, b: number): number {
    let shown = 0;
    for (const c of this.chunks) {
      const s = CHUNK * PX, { x, y } = c.sprite;
      c.sprite.visible = x < r && x + s > l && y < b && y + s > t;
      if (c.sprite.visible) shown++;
      if (!c.dirty.size) continue;
      for (const i of c.dirty) this.draw(c.ctx, i % this.o.w, Math.floor(i / this.o.w));
      c.dirty.clear();
      c.tex.source.update();
    }
    return shown;
  }

  private draw(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const o = this.o, type = tileAt(o, x, y);
    const ox = (x % CHUNK) * PX, oy = (y % CHUNK) * PX;
    const r = (a: number, b: number, w: number, h: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(ox + a, oy + b, w, h); };
    ctx.clearRect(ox, oy, PX, PX);
    if (type === Tile.Empty && y < SURFACE_Y) return;
    const base = earth(o, y);
    const solid = (dx: number, dy: number) => tileAt(o, x + dx, y + dy) !== Tile.Empty;

    if (type === Tile.Empty) { // 파낸 자리: 어두운 뒷벽
      r(0, 0, PX, PX, css(base, 0.36));
      for (let i = 0; i < 4; i++) r(Math.floor(hash(x, y, i) * 13), Math.floor(hash(x, y, i + 9) * 14), 3, 2, css(base, i % 2 ? 0.42 : 0.3));
      if (solid(0, -1)) r(0, 0, PX, 4, css(base, 0.22));
      if (solid(-1, 0)) r(0, 0, 2, PX, css(base, 0.26));
      return;
    }
    if (type === Tile.Boundary) {
      r(0, 0, PX, PX, '#2a2430'); r(0, 0, PX, 2, '#3b3344'); r(0, 0, 2, PX, '#3b3344');
      r(4, 5, 8, 6, '#1d1822'); r(5, 6, 6, 4, '#332c3b');
      return;
    }
    const tone = 0.93 + hash(x >> 1, y >> 1, 3) * 0.12;
    r(0, 0, PX, PX, css(base, tone));
    for (let i = 0; i < 7; i++) {
      const w = 1 + Math.floor(hash(x, y, i + 20) * 4);
      r(Math.floor(hash(x, y, i) * (PX - w)), Math.floor(hash(x, y, i + 10) * 15), w, 1 + (i % 2), css(base, tone * (i % 3 ? 0.84 : 1.14)));
    }
    if (hash(x, y, 33) < 0.16) { r(4, 6, 6, 4, css(base, 0.72)); r(4, 6, 5, 3, css(base, 1.2)); }
    if (type === Tile.Ore) lumps(r, x, y, ORE, false);
    if (type === Tile.Crystal) lumps(r, x, y, CRYSTAL, true);

    // 드러난 면: 위와 왼쪽은 밝게, 아래와 오른쪽은 어둡게
    const up = !solid(0, -1), dn = !solid(0, 1), lt = !solid(-1, 0), rt = !solid(1, 0);
    if (dn) r(0, 13, PX, 3, css(base, 0.52));
    if (rt) r(14, 0, 2, PX, css(base, 0.6));
    if (lt) r(0, 0, 2, PX, css(base, 1.22));
    if (up) {
      if (y === SURFACE_Y) {
        r(0, 0, PX, 5, '#5fa845'); r(0, 0, PX, 2, '#8fd066');
        for (let i = 0; i < 4; i++) r(i * 4 + 1, 5, 2, 1 + Math.floor(hash(x, i, 7) * 4), '#5fa845');
      } else r(0, 0, PX, 2, css(base, 1.32));
    }
    const back = css(base, 0.36);
    const corner = (open: boolean, cx: number, cy: number) => { if (!open) return; if (y === SURFACE_Y && cy === 0) ctx.clearRect(ox + cx, oy + cy, 2, 2); else r(cx, cy, 2, 2, back); };
    corner(up && lt, 0, 0); corner(up && rt, 14, 0); corner(dn && lt, 0, 14); corner(dn && rt, 14, 14);

    const hp = this.damaged.get(y * o.w + x);
    if (hp === undefined) return;
    const dark = css(base, 0.4);
    const cracks: number[][] = [[7, 6, 2, 3], [8, 4, 1, 3], [5, 8, 3, 1], [9, 8, 3, 1], [4, 9, 1, 3], [11, 9, 1, 3], [9, 2, 1, 3], [6, 9, 1, 4], [12, 5, 2, 1], [11, 6, 1, 2], [2, 6, 3, 1], [2, 11, 2, 1], [12, 12, 2, 1], [5, 3, 2, 1], [4, 3, 1, 3], [7, 13, 1, 2]];
    for (const [a, b, w, h] of cracks.slice(0, Math.ceil((1 - hp / 100) * cracks.length))) r(a, b, w, h, dark);
  }
}
