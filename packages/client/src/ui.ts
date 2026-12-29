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
  bag: ['배낭 크기', num, '칸'],
};
/** 바뀐 때만 DOM을 건드린다 */
const text = (e: Element, s: string) => { if (e.textContent !== s) e.textContent = s; };

export class Ui {
  open = false;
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
    this.toggle(false);
    $('hud').hidden = false;
  }

  /** 상점은 지상의 가게 앞에서만 열린다 */
  toggle(v = !this.open): void { this.open = v && this.game.atShop; $('shop').hidden = !this.open; }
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
    const cap = g.stats.bag, full = g.bagFull;
    $('bagFill').style.width = `${Math.min(100, g.me.load / cap / 10)}%`;
    $('bag').classList.toggle('full', full);
    text($('bagText'), full ? `배낭 가득 ${num(cap)}칸` : `배낭 ${num(Math.floor(g.me.load / 1000))}/${num(cap)}칸`);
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
    const here = g.atShop, tab = $<HTMLButtonElement>('shopTab');
    if (this.open && !here) this.toggle(false);
    tab.hidden = this.open || (!here && !g.canBuySoon && !full);
    tab.disabled = !here;
    tab.classList.toggle('can', here ? g.canBuyAny : true);
    text(tab, here ? '상점 열기 E' : full ? '↑ 배낭이 가득 찼어요. 상점에서 비우세요' : '↑ 지상 상점에서 강화할 수 있어요');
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
    text($('hint'), g.me.mined < 1 && here ? 'A로 왼쪽 갱도까지 가서 S로 내려가세요'
      : g.me.mined < 3 ? '마우스로 겨누고 왼쪽 버튼을 누르고 있으면 채굴'
      : this.bought ? '' : this.open ? (g.canBuyAny ? '숫자키 1~5나 클릭으로 강화하세요' : '')
      : here && g.canBuyAny ? 'E를 눌러 상점을 여세요'
      : g.canBuySoon || full ? 'W로 올라가 상점에 가면 광물이 자동으로 팔려요'
      : g.me.mined < 9 ? '벽에 붙어 W를 누르면 올라가고, 벽 쪽을 누르고 있으면 매달려요' : '');
  }
}
