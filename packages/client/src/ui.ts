import { UPGRADE_KEYS, SURFACE_Y, statsFor, type UpgradeKey } from '@deepmine/shared';
import type { Game } from './game.ts';
import { COLORS } from './scene.ts';
import { num } from './format.ts';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LABEL: Record<UpgradeKey, [string, (v: number) => string, string]> = {
  power: ['굴착력', (v) => (v < 100 ? v.toFixed(2) : num(v)), ''],
  rate: ['채굴 속도', (v) => v.toFixed(1), '회/초'],
  area: ['굴착 범위', (v) => String(v), '칸'],
  speed: ['이동 속도', (v) => v.toFixed(1), '칸/초'],
};
/** 바뀐 때만 DOM을 건드린다 */
const text = (e: Element, s: string) => { if (e.textContent !== s) e.textContent = s; };

export class Ui {
  open = innerWidth > 760;
  private cards = {} as Record<UpgradeKey, { el: HTMLButtonElement; lv: Element; fx: Element; cost: Element }>;
  private earned: { at: number; v: number }[] = [];
  private total = 0;
  private bought = 0;
  private game: Game;

  constructor(game: Game, buy: (k: UpgradeKey) => void) {
    this.game = game;
    UPGRADE_KEYS.forEach((k, i) => {
      const el = document.createElement('button');
      el.className = 'up'; el.type = 'button';
      el.innerHTML = `<b><kbd>${i + 1}</kbd>${LABEL[k][0]} <small></small></b><span class="cost"></span><small class="fx"></small>`;
      el.onclick = () => { buy(k); el.blur(); };
      $('cards').append(el);
      this.cards[k] = { el, lv: el.querySelector('b small')!, fx: el.querySelector('.fx')!, cost: el.querySelector('.cost')! };
    });
    $('shopTab').onclick = () => this.toggle();
    this.toggle(this.open);
    $('hud').hidden = false;
  }

  toggle(v = !this.open): void { this.open = v; $('shop').hidden = !v; $('shopTab').hidden = v; }
  /** 월드를 가리는 폭 */
  get panel() { return this.open ? $('shop').offsetWidth + 16 : 0; }

  gained(milli: number): void { this.total += milli; }
  get buys() { return this.bought; }
  flash(k: UpgradeKey): void {
    this.bought++;
    const { el } = this.cards[k];
    el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit');
  }

  update(now: number): void {
    const g = this.game;
    if (!this.earned.length || now - this.earned.at(-1)!.at > 250) this.earned.push({ at: now, v: this.total });
    while (this.earned.length > 2 && now - this.earned[0].at > 5000) this.earned.shift();
    const a = this.earned[0], sec = (now - a.at) / 1000;
    const rate = sec > 0.5 ? (this.total - a.v) / 1000 / sec : 0;
    text($('ore'), num(g.me.ore / 1000));
    text($('rate'), `초당 +${rate < 10 ? rate.toFixed(1) : num(rate)}`);
    text($('depth'), `깊이 ${Math.max(0, Math.floor(g.pos.y - SURFACE_Y + 1))}m`);
    for (const k of UPGRADE_KEYS) {
      const c = this.cards[k], cost = g.cost(k), can = g.canBuy(k), [, fmt, unit] = LABEL[k];
      c.el.classList.toggle('can', can);
      text(c.lv, `Lv.${g.lv[k]}`);
      const cur = fmt(statsFor(g.lv)[k]);
      text(c.fx, (cost === null ? cur : `${cur} → ${fmt(statsFor({ ...g.lv, [k]: g.lv[k] + 1 })[k])}`) + unit);
      text(c.cost, cost === null ? '최대' : num(cost));
    }
    $('shopTab').classList.toggle('can', g.canBuyAny);
    const crew = [...g.players.values()].sort((x, y) => x.view.slot - y.view.slot);
    const key = crew.map((f) => `${f.view.slot}${f.view.name}`).join('|');
    if ($('crew').dataset.key !== key) {
      $('crew').dataset.key = key;
      $('crew').replaceChildren(...crew.map((f) => {
        const row = document.createElement('div'), tag = document.createElement('i');
        tag.textContent = `P${f.view.slot + 1}`;
        tag.style.background = `#${COLORS[f.view.slot].toString(16).padStart(6, '0')}`;
        row.append(tag, f.view.name + (f.view.id === g.id ? ' (나)' : ''));
        return row;
      }));
    }
    text($('hint'), g.me.mined < 3 ? 'WASD로 이동, 마우스로 겨누고 왼쪽 버튼을 누르고 있으면 채굴'
      : !this.bought && g.canBuyAny ? (this.open ? '광물이 모였어요. 숫자키 1~4나 클릭으로 강화하세요' : 'E를 눌러 장비를 강화하세요') : '');
  }
}
