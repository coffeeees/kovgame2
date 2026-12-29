// 강화 수치로 예상 플레이타임을 계산한다. 실행: node balance/simulate.mjs
// 근사 모델: 쉬지 않고 정확히 움직이는 봇에 비해 사람이 얼마나 느린지는 efficiency 하나로 뭉뚱그린다.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { statsFor, upgradeCost } from '../packages/shared/src/balance.ts';

export const loadBalance = () =>
  JSON.parse(readFileSync(new URL('./balance.json', import.meta.url), 'utf8'));

export const PLAYERS = {
  능숙: { efficiency: 0.75, visitGap: 45, pick: 'best' },
  느긋: { efficiency: 0.55, visitGap: 80, pick: 'cheapest' },
};
const KEYS = ['power', 'rate', 'area', 'speed', 'bag'];

export const stats = (b, lv) => statsFor(lv, b);
export const cost = (b, k, level) => upgradeCost(k, level, b);

// 사람은 보이는 광석을 골라 캐지만, 범위가 넓을수록 주변 암반도 함께 캔다.
// 아래 두 식의 계수는 실제 규칙으로 움직이는 봇을 144가지 강화 상태에서 재어 맞췄다(오차 약 16%).
export function minedMix(area) {
  const ore = 0.7 * area ** -0.47, crystal = 0.076 * area ** -0.29;
  return { rock: 1 - ore - crystal, ore, crystal };
}

// 초당 파괴 타일 수와 초당 자원. efficiency는 봇 대비 비율이다.
export function throughput(b, lv, layer, efficiency) {
  const s = stats(b, lv), mix = minedMix(s.area);
  let hits = 0, reward = 0;
  for (const [k, t] of Object.entries(b.tileMix)) {
    hits += mix[k] * Math.ceil((layer.hp * t.hp) / s.power - 1e-9);
    reward += mix[k] * layer.reward * t.reward;
  }
  const seconds = hits / s.rate + 0.05 + (0.2 * s.area) / s.speed; // 부순 뒤 다음 타일까지 걷거나 떨어지거나 오른다
  const tiles = (s.area / seconds) * efficiency;
  return { tiles, income: tiles * reward };
}

/** 배낭이 차서 상점에 다녀오는 시간까지 넣은 초당 수입 */
export function earning(b, lv, layer, efficiency) {
  const s = stats(b, lv), { tiles, income } = throughput(b, lv, layer, efficiency), fill = s.bag / tiles;
  return (income * fill) / (fill + tripSeconds(s.speed));
}

export function choose(b, lv, layer, player) {
  const income = earning(b, lv, layer, player.efficiency);
  const open = KEYS.filter((k) => lv[k] < b.upgrades[k].maxLevel);
  let best = null;
  for (const k of open) {
    const c = cost(b, k, lv[k]);
    let score = c;
    if (player.pick === 'best') {
      // 타격 횟수는 정수라 한 레벨로는 변화가 없을 수 있어 3레벨 앞까지 본다
      score = Infinity;
      let total = 0;
      for (let n = 1; n <= 3 && lv[k] + n <= b.upgrades[k].maxLevel; n++) {
        total += cost(b, k, lv[k] + n - 1);
        const gain = earning(b, { ...lv, [k]: lv[k] + n }, layer, player.efficiency) - income;
        if (gain > 1e-9) score = Math.min(score, total / income + total / gain);
      }
    }
    if (!best || score < best.score) best = { k, c, score };
  }
  return best;
}

/** 갱도에서 상점에 다녀오는 시간(초). 평균 깊이 20칸, 옆으로 8칸, 고르는 시간 4초로 본다. */
export const tripSeconds = (speed) => 20 / (speed * 1.7) + 20 / 15 + 16 / speed + 4;

export function simulate(b, party, player, dt = 0.5) {
  const lv = { power: 0, rate: 0, area: 0, speed: 0, bag: 0 };
  const scale = b.partyGoalScale[party - 1];
  let t = 0, money = 0, load = 0, lastVisit = -999, away = 0;
  const buys = [], visits = [], layers = [];
  for (const layer of b.layers) {
    const start = t, firstBuy = buys.length;
    let tiles = 0, core = layer.coreHp * scale, now = null, want = null;
    while (core > 0 && t < 36000) {
      if (!now) { now = throughput(b, lv, layer, player.efficiency); want = choose(b, lv, layer, player); }
      const space = stats(b, lv).bag;
      if (load >= space || (want && money >= want.c && t - lastVisit >= player.visitGap)) {
        const trip = tripSeconds(stats(b, lv).speed);
        t += trip; away += trip; lastVisit = t; visits.push(t); load = 0;
        for (; want && money >= want.c; want = choose(b, lv, layer, player)) { money -= want.c; lv[want.k]++; buys.push(t); }
        now = null;
        continue;
      }
      if (tiles < layer.goalTiles * scale) {
        // 배낭이 차는 순간까지만 담는다
        const part = Math.min(dt, (space - load) / now.tiles);
        tiles += now.tiles * party * part;
        money += now.income * part;
        load = part < dt ? space : load + now.tiles * part;
      } else {
        const s = stats(b, lv);
        core -= s.power * s.rate * party * player.efficiency * dt;
      }
      t += dt;
    }
    layers.push({ name: layer.name, minutes: (t - start) / 60, tiles: Math.round(tiles), buys: buys.length - firstBuy, lv: { ...lv }, stats: stats(b, lv) });
  }
  const gaps = buys.slice(1).map((x, i) => x - buys[i]);
  return { minutes: t / 60, layers, buys, visits, away: away / t, maxGap: Math.max(0, ...gaps) / 60, lv };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const b = loadBalance();
  for (const [name, p] of Object.entries(PLAYERS)) for (let n = 1; n <= b.partyGoalScale.length; n++) {
    const r = simulate(b, n, p);
    const L = r.lv;
    console.log(`${name} ${n}인: ${Math.round(r.minutes)}분 | 지층별 ${r.layers.map((l) => l.minutes.toFixed(0)).join('/')}분 | 구매 ${r.layers.map((l) => l.buys).join('/')} | 첫 강화 ${r.buys[0].toFixed(0)}초, 상점 ${r.visits.length}번(시간의 ${(r.away * 100).toFixed(0)}%) | 최장 구매 간격 ${r.maxGap.toFixed(1)}분 | 최종 레벨 ${L.power}/${L.rate}/${L.area}/${L.speed}/${L.bag} | 타일 ${r.layers.map((l) => l.tiles).join('/')}`);
  }
}
