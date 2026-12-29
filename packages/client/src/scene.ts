import { REACH, SURFACE_Y, Tile, raycast, type Broken, type World } from '@deepmine/shared';
import { Application, CanvasSource, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import type { Friend, Game, Input } from './game.ts';
import { sound } from './audio.ts';
import { num } from './format.ts';
import { Particles } from './particles.ts';
import { PX, TileLayer, tileColor } from './tiles.ts';

export const COLORS = [0xffb03a, 0x3fd0c0, 0xb48af0, 0xf0719a];
const LIGHT = 4; // 타일 한 칸을 4×4 밝기 점으로
const FONT = { fontFamily: 'G', fontSize: 24, fontWeight: '700', fill: 0xffffff, stroke: { color: 0x150c0a, width: 6 } } as const;

/** 드릴 굴착기. 장비 레벨에 따라 드릴이 커진다. */
class Rig {
  readonly view = new Container();
  private arm = new Container();
  private bits: Graphics[] = [];
  private flame = new Graphics();
  private label: Text;
  private spin = 0;
  hitClock = 0;

  constructor(slot: number, name: string, mine: boolean) {
    const c = COLORS[slot], line = 0x1c1210;
    for (let f = 0; f < 3; f++) {
      const g = new Graphics();
      g.rect(3, -5, 3, 10).fill(line).rect(4, -4, 2, 8).fill(0x8a8f9c);
      for (let i = 0; i < 9; i++) { // 줄무늬를 한 칸씩 밀면 도는 것처럼 보인다
        const h = Math.max(1, 4.5 - i * 0.5);
        g.rect(6 + i, -h - 1, 1, h * 2 + 2).fill(line).rect(6 + i, -h, 1, h * 2).fill((i + f) % 3 ? 0xc6ced8 : 0x7b8494);
      }
      this.arm.addChild(g); this.bits.push(g);
    }
    const body = new Graphics()
      .rect(-5, -7, 10, 14).rect(-7, -5, 14, 10).rect(-6, -6, 12, 12).fill(line)
      .rect(-4, -6, 8, 12).rect(-6, -4, 12, 8).rect(-5, -5, 10, 10).fill(c)
      .rect(-4, -6, 8, 1).rect(-5, -5, 2, 1).fill({ color: 0xffffff, alpha: 0.5 })
      .rect(-5, 3, 10, 2).fill({ color: 0, alpha: 0.25 })
      .rect(-4, -4, 8, 6).fill(line).rect(-3, -3, 6, 4).fill(0xbfeaf2)
      .rect(-2, -2, 4, 3).fill(0xf2b98a).rect(-3, -3, 6, 1).fill(0xffd23e)
      .rect(-1, -1, 1, 1).rect(1, -1, 1, 1).fill(line);
    this.label = new Text({ text: `P${slot + 1} ${name}`, style: { ...FONT, fontSize: 18, stroke: { color: 0x150c0a, width: 5 }, fill: mine ? 0xffffff : c } });
    this.label.anchor.set(0.5, 1);
    this.view.addChild(this.flame, this.arm, body, this.label);
  }

  update(dt: number, aim: number, mining: boolean, moving: boolean, power: number, area: number, zoom: number, t: number): void {
    this.spin += dt * (mining ? 26 : 3);
    this.bits.forEach((b, i) => { b.visible = i === Math.floor(this.spin) % 3; });
    this.arm.rotation = aim;
    const jolt = mining ? Math.sin(t * 70) * 0.7 : 0;
    this.arm.position.set(Math.cos(aim) * jolt, Math.sin(aim) * jolt);
    this.arm.scale.set(1 + Math.min(0.45, power * 0.012) + area * 0.05, 1 + Math.min(0.5, power * 0.014) + area * 0.09);
    this.flame.clear();
    const h = (moving ? 4 : 2) + Math.floor(t * 12) % 2;
    this.flame.rect(-4, 6, 2, h).rect(2, 6, 2, h).fill(0xff8a3c).rect(-4, 6, 2, 1).rect(2, 6, 2, 1).fill(0xffe06a);
    this.label.scale.set(1 / zoom);
    this.label.position.set(0, -11);
  }
}

export class Scene {
  shake = true;
  readonly particles: Particles;
  chunks = 0;
  private world = new Container();
  private tiles: TileLayer;
  private rigs = new Map<number, Rig>();
  private rigLayer = new Container();
  private floats: { text: Text; life: number; vy: number }[] = [];
  private cursor = new Graphics();
  private light: CanvasRenderingContext2D;
  private lightTex: Texture;
  private lightSprite: Sprite;
  private cam: { x: number; y: number };
  private trauma = 0;
  private gain = 0;
  private gainAt = 0;
  private time = 0;
  zoom = 3;
  private app: Application;
  private game: Game;

  constructor(app: Application, game: Game) {
    this.app = app; this.game = game;
    this.tiles = new TileLayer(game.world, game.damaged);
    this.particles = new Particles(PX);
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    this.light = c.getContext('2d')!;
    this.lightTex = new Texture({ source: new CanvasSource({ resource: c, scaleMode: 'nearest' }) });
    this.lightSprite = new Sprite(this.lightTex);
    this.world.addChild(sky(game.world), this.tiles.view, this.rigLayer, this.lightSprite, this.particles.view, this.cursor);
    app.stage.addChild(this.world);
    for (let i = 0; i < 8; i++) {
      const text = new Text({ text: '', style: { ...FONT, fill: 0xffd95e, fontSize: 28 } });
      text.anchor.set(0.5); text.visible = false;
      this.world.addChild(text);
      this.floats.push({ text, life: 0, vy: 0 });
    }
    this.cam = { ...game.pos };
    game.onTiles = (b, d) => this.tilesChanged(game.world, b, d);
    game.onGain = (g) => { this.gain += g; };
  }

  snapCamera(): void { this.cam = { ...this.game.pos }; }

  private at(id: number): { x: number; y: number } {
    const f = this.game.players.get(id);
    return id === this.game.id || !f ? this.game.pos : f;
  }

  private tilesChanged(o: World, broken: Broken[], damaged: number[]): void {
    for (const i of damaged) this.tiles.touch(i, false);
    if (!broken.length) return;
    // 한꺼번에 많이 부서지면 타일당 파편을 줄여 총량을 묶는다
    const per = this.particles.amount(Math.min(9, 90 / broken.length));
    let mine = 0, gem = false;
    for (const [i, type, by] of broken) {
      this.tiles.touch(i, true);
      const x = (i % o.w) + 0.5, y = Math.floor(i / o.w) + 0.5, color = tileColor(o, type, y);
      for (let n = 0; n < per; n++) this.particles.add(x + rnd(0.7), y + rnd(0.7), rnd(9), rnd(8) - 2, n % 3 ? color : tileColor(o, Tile.Rock, y), 2 + Math.floor(Math.random() * 3), 0.35 + Math.random() * 0.4, { g: 22 });
      const own = by === this.game.id;
      if (own) { mine++; gem ||= type === Tile.Crystal; }
      const bits = type === Tile.Rock ? 1 : type === Tile.Ore ? 3 : 5;
      for (let n = 0; n < Math.min(bits, Math.ceil(60 / broken.length)); n++)
        this.particles.add(x + rnd(0.4), y + rnd(0.4), rnd(10), rnd(10), type === Tile.Rock ? 0xe8c48c : color, type === Tile.Rock ? 2 : 3, 1.2, { home: () => this.at(by), done: own ? sound.pickup : null, add: type !== Tile.Rock });
    }
    if (!mine) return;
    sound.crack();
    if (gem) sound.crystal();
    this.trauma = Math.min(1, this.trauma + 0.12 + mine * 0.03 + (gem ? 0.25 : 0));
  }

  private float(text: string, x: number, y: number): void {
    const f = this.floats.reduce((a, b) => (a.life < b.life ? a : b));
    f.text.text = text; f.text.visible = true; f.life = 0.9; f.vy = 2.2;
    f.text.position.set(x * PX, y * PX);
  }

  burst(): void { // 강화했을 때
    for (let n = 0, m = this.particles.amount(30); n < m; n++) { const a = (n / m) * 6.283; this.particles.add(this.game.pos.x, this.game.pos.y, Math.cos(a) * 8, Math.sin(a) * 8, n % 2 ? 0xffd95e : 0xffffff, 3, 0.4, { add: true }); }
  }

  /** 화면 좌표를 조준 각도로 */
  aimFrom(px: number, py: number): number {
    const { x, y } = this.world.position;
    return Math.atan2((py - y) / this.zoom / PX - this.game.pos.y, (px - x) / this.zoom / PX - this.game.pos.x);
  }

  update(dt: number, input: Input, panel: number): void {
    this.time += dt;
    const g = this.game, { width: W, height: H } = this.app.screen;
    this.zoom = Math.max(2, Math.round(H / (18 * PX)));
    const z = this.zoom, k = 1 - Math.exp(-dt * 9);
    this.cam.x += (g.pos.x - this.cam.x) * k;
    this.cam.y += (g.pos.y - this.cam.y) * k;
    this.trauma = Math.max(0, this.trauma - dt * 3);
    const s = this.shake ? this.trauma ** 2 * 7 : 0;
    // 강화 창이 가린 만큼 가운데를 왼쪽으로 옮긴다
    const cx = (W - panel) / 2;
    this.world.scale.set(z);
    this.world.position.set(Math.round(cx - this.cam.x * PX * z + rnd(s)), Math.round(H / 2 - this.cam.y * PX * z + rnd(s)));
    const l = -this.world.x / z, t = -this.world.y / z;
    this.chunks = this.tiles.update(l, t, l + W / z, t + H / z);

    for (const [id, rig] of this.rigs) if (!g.players.has(id)) { rig.view.destroy({ children: true }); this.rigs.delete(id); }
    for (const f of g.players.values()) this.drawRig(dt, f, input);
    this.particles.update(dt);

    this.gainAt -= dt;
    if (this.gain && this.gainAt <= 0) { // 0.35초 동안 모아서 한 번에 보여준다
      if (this.gain >= 500) { this.float(`+${num(Math.round(this.gain / 1000))}`, g.pos.x, g.pos.y - 1.5); this.gain = 0; }
      this.gainAt = 0.35;
    }
    for (const f of this.floats) {
      if (f.life <= 0) continue;
      f.life -= dt;
      f.text.y -= f.vy * dt * PX; f.text.alpha = Math.min(1, f.life * 3); f.text.scale.set((f.life > 0.8 ? 1.3 : 1) / z);
      if (f.life <= 0) f.text.visible = false;
    }
    this.drawCursor(input);
    this.drawLight(l, t, W / z, H / z);
  }

  private drawRig(dt: number, f: Friend, input: Input): void {
    const me = f.view.id === this.game.id, o = this.game.world;
    let rig = this.rigs.get(f.view.id);
    if (!rig) { rig = new Rig(f.view.slot, f.view.name, me); this.rigs.set(f.view.id, rig); this.rigLayer.addChild(rig.view); }
    const p = me ? this.game.pos : f, aim = me ? input.aim : f.aim, mining = me ? input.mine : f.view.mine;
    const last = { x: rig.view.x / PX, y: rig.view.y / PX };
    rig.view.position.set(p.x * PX, p.y * PX);
    const moving = Math.hypot(p.x - last.x, p.y - last.y) > dt;
    const { power, area, rate } = f.view.lv;
    rig.update(dt, aim, mining, moving, power, area, this.zoom, this.time);
    // 스파크와 소리는 서버를 기다리지 않고 바로 낸다
    rig.hitClock = Math.max(0, rig.hitClock - dt);
    const hit = mining && rig.hitClock <= 0 ? raycast(o, p, aim) : null;
    if (!hit) return;
    rig.hitClock = me ? 1 / this.game.stats.rate : 1 / (3 * 1.1 ** rate);
    if (me) sound.hit();
    const type = o.tiles[hit.ty * o.w + hit.tx], n = this.particles.amount(4 + area);
    for (let i = 0; i < n; i++) {
      const a = aim + Math.PI + rnd(1.3), v = 3 + Math.random() * 8;
      this.particles.add(hit.x, hit.y, Math.cos(a) * v, Math.sin(a) * v, i % 2 ? 0xffe9a0 : 0xff9a3c, 2, 0.14 + Math.random() * 0.14, { add: true });
      if (i % 2) this.particles.add(hit.x, hit.y, Math.cos(a) * v * 0.6, Math.sin(a) * v * 0.6, tileColor(o, type, hit.ty), 2, 0.35, { g: 20 });
    }
  }

  private drawCursor(input: Input): void {
    const hit = raycast(this.game.world, this.game.pos, input.aim);
    this.cursor.clear();
    if (!hit) return;
    const x = hit.tx * PX, y = hit.ty * PX, a = input.mine ? 0.9 : 0.55;
    for (const [cx, cy, sx, sy] of [[0, 0, 1, 1], [PX, 0, -1, 1], [0, PX, 1, -1], [PX, PX, -1, -1]])
      this.cursor.rect(x + cx - (sx < 0 ? 5 : 0), y + cy - (sy < 0 ? 1 : 0), 5, 1).rect(x + cx - (sx < 0 ? 1 : 0), y + cy - (sy < 0 ? 5 : 0), 1, 5);
    this.cursor.fill({ color: 0xffffff, alpha: a });
  }

  private drawLight(l: number, t: number, w: number, h: number): void {
    const c = this.light, o = this.game.world;
    const x0 = Math.floor(l / PX) - 1, y0 = Math.floor(t / PX) - 1, cols = Math.ceil(w / PX) + 3, rows = Math.ceil(h / PX) + 3;
    if (c.canvas.width !== cols * LIGHT || c.canvas.height !== rows * LIGHT) {
      c.canvas.width = cols * LIGHT; c.canvas.height = rows * LIGHT;
      this.lightTex.source.resize(cols * LIGHT, rows * LIGHT);
      this.lightTex.update();
    }
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    for (let y = 0; y < rows; y++) {
      const a = Math.max(0, Math.min(0.86, (y + y0 - SURFACE_Y) * 0.075));
      if (a) { c.fillStyle = `rgba(14,8,18,${a})`; c.fillRect(0, y * LIGHT, cols * LIGHT, LIGHT); }
    }
    c.globalCompositeOperation = 'destination-out';
    const glow = (x: number, y: number, r: number, a: number) => {
      const px = (x - x0) * LIGHT, py = (y - y0) * LIGHT, g = c.createRadialGradient(px, py, 0, px, py, r * LIGHT);
      g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(0.45, `rgba(0,0,0,${a * 0.8})`); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g; c.fillRect(px - r * LIGHT, py - r * LIGHT, r * LIGHT * 2, r * LIGHT * 2);
    };
    for (const f of this.game.players.values()) { const p = this.at(f.view.id); glow(p.x, p.y, 8.5, 1); glow(p.x + Math.cos(f.aim) * REACH, p.y + Math.sin(f.aim) * REACH, 5, 0.6); }
    for (let y = Math.max(0, y0); y < Math.min(o.h, y0 + rows); y++) for (let x = Math.max(0, x0); x < Math.min(o.w, x0 + cols); x++) {
      const type = o.tiles[y * o.w + x];
      if (type === Tile.Crystal) glow(x + 0.5, y + 0.5, 1.9, 0.42);
      else if (type === Tile.Ore) glow(x + 0.5, y + 0.5, 1.1, 0.16);
    }
    this.lightTex.source.update();
    this.lightSprite.position.set(x0 * PX, y0 * PX);
    this.lightSprite.width = cols * PX; this.lightSprite.height = rows * PX;
  }
}

const rnd = (n: number) => (Math.random() - 0.5) * 2 * n;

function sky(o: World): Graphics {
  const g = new Graphics(), w = o.w * PX, ground = SURFACE_Y * PX, M = 2000;
  const bands = [0x6fb6d2, 0x86c5d9, 0xa5d8dc, 0xc3e4d6, 0xdcefd2];
  g.rect(-M, -M, w + M * 2, M + ground).fill(bands[0]);
  bands.forEach((c, i) => g.rect(-M, (i * ground) / 5 - 16, w + M * 2, ground / 5 + 17).fill(c));
  for (let i = 0; i < 40; i++) { const x = i * 83 % w, y = 8 + (i * 37) % 60; g.rect(x, y, 34, 5).rect(x + 7, y - 4, 18, 4).fill(0xf4faf0); }
  for (let i = -20; i < w / 26 + 20; i++) { const h = 14 + ((i * 7919) % 17 + 17) % 17; g.rect(i * 26, ground - h, 27, h + 2).fill(0x8dbb86); }
  g.rect(-M, ground, w + M * 2, o.h * PX + M).fill(0x17100f);
  return g;
}
