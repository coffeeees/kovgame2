import { Container, Sprite, Texture } from 'pixi.js';

const MAX = 1500;
interface P { s: Sprite; vx: number; vy: number; g: number; life: number; max: number; size: number; home: (() => { x: number; y: number }) | null; done: (() => void) | null }

/** 고정 크기 풀. 꽉 차면 새 입자를 만들지 않는다. 좌표는 타일 단위. */
export class Particles {
  readonly view = new Container();
  quality = 1;
  private live: P[] = [];
  private free: P[] = [];
  constructor(private_px: number) {
    this.px = private_px;
    for (let i = 0; i < MAX; i++) {
      const s = new Sprite(Texture.WHITE);
      s.anchor.set(0.5); s.visible = false;
      this.view.addChild(s);
      this.free.push({ s, vx: 0, vy: 0, g: 0, life: 0, max: 1, size: 1, home: null, done: null });
    }
  }
  private px: number;
  get count() { return this.live.length; }

  /** 품질 설정에 따라 개수를 줄인다. 최소 1개는 남긴다. */
  amount(n: number): number { return Math.max(1, Math.round(n * this.quality)); }

  add(x: number, y: number, vx: number, vy: number, color: number, size: number, life: number, o: { g?: number; home?: P['home']; done?: P['done']; add?: boolean } = {}): boolean {
    const p = this.free.pop();
    if (!p) return false;
    p.s.position.set(x * this.px, y * this.px);
    p.s.tint = color; p.s.visible = true; p.s.alpha = 1;
    p.s.blendMode = o.add ? 'add' : 'normal';
    p.vx = vx; p.vy = vy; p.g = o.g ?? 0; p.life = p.max = life; p.size = size; p.home = o.home ?? null; p.done = o.done ?? null;
    p.s.width = p.s.height = size;
    this.live.push(p);
    return true;
  }

  update(dt: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.life -= dt;
      let end = p.life <= 0;
      if (p.home) {
        const age = p.max - p.life;
        if (age > 0.16) { // 튀어나온 뒤 주인에게 빨려 간다
          const t = p.home(), dx = t.x - p.s.x / this.px, dy = t.y - p.s.y / this.px, d = Math.hypot(dx, dy) || 1;
          const v = 7 + (age - 0.16) * 60;
          p.vx = (dx / d) * v; p.vy = (dy / d) * v;
          if (d < Math.max(0.35, v * dt)) end = true;
        } else { p.vx *= 0.9; p.vy *= 0.9; }
        if (end) p.done?.();
      } else {
        p.vy += p.g * dt;
        const s = Math.max(1, Math.round(p.size * Math.min(1, (p.life / p.max) * 1.6)));
        p.s.width = p.s.height = s;
      }
      p.s.x += p.vx * dt * this.px; p.s.y += p.vy * dt * this.px;
      if (!end) continue;
      p.s.visible = false; p.home = p.done = null;
      this.live[i] = this.live[this.live.length - 1];
      this.live.pop();
      this.free.push(p);
    }
  }
}
