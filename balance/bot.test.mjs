import test from 'node:test';
import assert from 'node:assert/strict';
import { play } from './bot.mjs';
import { PLAYERS } from './simulate.mjs';

// 파고, 벽을 타고, 상점에 다녀오기를 실제 규칙으로 되풀이해도 갇히지 않는다
for (const seed of [1, 2, 3, 4]) test(`봇이 15분 동안 갇히지 않고 상점을 오간다 (seed ${seed})`, () => {
  const r = play(seed, PLAYERS.능숙, 15, null, true);
  assert.ok(r.trips >= 5, `상점 ${r.trips}번`);
  assert.ok(r.maxIdle < 45, `${r.maxIdle.toFixed(0)}초 동안 못 캠`);
});
