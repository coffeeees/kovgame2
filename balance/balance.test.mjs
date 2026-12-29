import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBalance, simulate, PLAYERS } from './simulate.mjs';

const b = loadBalance();
for (const [name, player] of Object.entries(PLAYERS)) {
  for (let party = 1; party <= b.partyGoalScale.length; party++) {
    test(`${name} ${party}인: 완주 2~3시간, 첫 지층 5~12분`, () => {
      const r = simulate(b, party, player);
      assert.ok(r.minutes >= 120 && r.minutes <= 180, `${r.minutes.toFixed(1)}분`);
      const first = r.layers[0].minutes;
      assert.ok(first >= 5 && first <= 12, `첫 지층 ${first.toFixed(1)}분`);
      for (const l of r.layers) assert.ok(l.buys >= 5, `${l.name} 구매 ${l.buys}회`);
    });
  }
}
