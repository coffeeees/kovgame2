// 강화 수치로 예상 플레이타임을 계산한다. 실행: node balance/simulate.mjs
// 근사 모델: 탐색·메뉴 조작에 쓰는 시간은 efficiency 하나로 뭉뚱그린다.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const loadBalance = () =>
  JSON.parse(readFileSync(new URL('./balance.json', import.meta.url), 'utf8'));

export const PLAYERS = {
  능숙: { efficiency: 0.7, buyDelay: 3, pick: 'best' },
  느긋: { efficiency: 0.58, buyDelay: 12, pick: 'cheapest' },
};
const KEYS = ['power', 'rate', 'area', 'speed'];

export function stats(b, lv) {
  const u = b.upgrades;
  const grow = (k) => Math.min(u[k].cap ?? Infinity, u[k].base * u[k].effectGrowth ** lv[k]);
  return { power: grow('power'), rate: grow('rate'), speed: grow('speed'), area: u.area.steps[lv.area] };
}
export const cost = (b, k, level) =>
  Math.ceil(b.upgrades[k].baseCost * b.upgrades[k].costGrowth ** level);

// 초당 파괴 타일 수와 초당 자원
export function throughput(b, lv, layer, efficiency) {
  const s = stats(b, lv);
  let hits = 0, reward = 0;
  for (const t of Object.values(b.tileMix)) {
    hits += t.share * Math.ceil((layer.hp * t.hp) / s.power - 1e-9);
    reward += t.share * layer.reward * t.reward;
  }
  const seconds = hits / s.rate + Math.sqrt(s.area) / s.speed; // 한 묶음을 부수고 전진
  const tiles = (s.area / seconds) * efficiency;
  return { tiles, income: tiles * reward };
}

function choose(b, lv, layer, player, income) {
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
        const gain = throughput(b, { ...lv, [k]: lv[k] + n }, layer, player.efficiency).income - income;
        if (gain > 1e-9) score = Math.min(score, total / income + total / gain);
      }
    }
    if (!best || score < best.score) best = { k, c, score };
  }
  return best;
}

export function simulate(b, party, player, dt = 0.5) {
  const lv = { power: 0, rate: 0, area: 0, speed: 0 };
  const scale = b.partyGoalScale[party - 1];
  let t = 0, money = 0, lastBuy = -99;
  const buys = [], layers = [];
  for (const layer of b.layers) {
    const start = t;
    let tiles = 0, core = layer.coreHp * scale;
    const firstBuy = buys.length;
    while (core > 0 && t < 36000) {
      const now = throughput(b, lv, layer, player.efficiency);
      if (tiles < layer.goalTiles * scale) {
        tiles += now.tiles * party * dt;
        money += now.income * dt;
      } else {
        const s = stats(b, lv);
        core -= s.power * s.rate * party * player.efficiency * dt;
      }
      t += dt;
      const want = choose(b, lv, layer, player, now.income);
      if (want && money >= want.c && t - lastBuy >= player.buyDelay) {
        money -= want.c; lv[want.k]++; buys.push(t); lastBuy = t;
      }
    }
    layers.push({ name: layer.name, minutes: (t - start) / 60, tiles: Math.round(tiles), buys: buys.length - firstBuy, lv: { ...lv }, stats: stats(b, lv) });
  }
  const gaps = buys.slice(1).map((x, i) => x - buys[i]);
  return { minutes: t / 60, layers, buys, maxGap: Math.max(...gaps) / 60, lv };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const b = loadBalance();
  for (const [name, p] of Object.entries(PLAYERS)) for (let n = 1; n <= b.partyGoalScale.length; n++) {
    const r = simulate(b, n, p);
    const L = r.lv;
    console.log(`${name} ${n}인: ${Math.round(r.minutes)}분 | 지층별 ${r.layers.map((l) => l.minutes.toFixed(0)).join('/')}분 | 구매 ${r.layers.map((l) => l.buys).join('/')} | 첫 강화 ${r.buys[0].toFixed(0)}초, 세 번째 ${r.buys[2].toFixed(0)}초 | 최장 구매 간격 ${r.maxGap.toFixed(1)}분 | 최종 레벨 ${L.power}/${L.rate}/${L.area}/${L.speed} | 타일 ${r.layers.map((l) => l.tiles).join('/')}`);
  }
}
