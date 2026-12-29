import test from 'node:test';
import assert from 'node:assert/strict';
import { SURFACE_Y, TICK, Tile, balance, generateWorld, mineTargets, raycast, stepMove, tileAt, type World } from '../src/index.ts';

function map(rows: string[]): World {
  const w = rows[0].length;
  return { w, h: rows.length, tiles: Uint8Array.from(rows.join(''), (c) => (c === '#' ? Tile.Rock : Tile.Empty)) };
}

test('월드: 같은 시드는 같은 지형, 광석 비율은 밸런스 데이터와 일치', () => {
  for (const seed of [1, 2, 3, 99, 12345]) {
    const a = generateWorld(seed);
    assert.deepEqual(a.tiles, generateWorld(seed).tiles);
    const n = [0, 0, 0, 0, 0];
    for (const t of a.tiles) n[t]++;
    const solid = n[1] + n[2] + n[3];
    assert.ok(Math.abs(n[2] / solid - balance.tileMix.ore.share) < 0.01, `광석 ${n[2] / solid}`);
    assert.ok(Math.abs(n[3] / solid - balance.tileMix.crystal.share) < 0.005, `수정 ${n[3] / solid}`);
    assert.ok(solid > 3.4 * balance.layers[0].goalTiles, '4인 목표량보다 타일이 많다');
  }
});

test('이동: 대각선도 같은 속도 (T03)', () => {
  const o = map(Array(20).fill('.'.repeat(20)));
  const a = { x: 5, y: 5 }, b = { x: 5, y: 5 };
  stepMove(o, a, 1, 0, 5, TICK);
  stepMove(o, b, 1, 1, 5, TICK);
  assert.ok(Math.abs(a.x - 5 - Math.hypot(b.x - 5, b.y - 5)) < 1e-9);
});

test('이동: 타일 앞에서 멈추고, 사라지면 지나간다 (T04)', () => {
  const o = map(['......', '..#...', '......'].map((r) => r));
  const p = { x: 0.5, y: 1.5 };
  for (let i = 0; i < 40; i++) stepMove(o, p, 1, 0, 10, TICK);
  assert.ok(p.x > 1.59 && p.x < 1.6, `${p.x}`);
  o.tiles[1 * 6 + 2] = Tile.Empty;
  for (let i = 0; i < 40; i++) stepMove(o, p, 1, 0, 10, TICK);
  assert.ok(p.x > 5);
});

test('이동: 살짝 어긋나도 한 칸 굴에 들어간다', () => {
  const o = map(['..####', '......', '..####']);
  const p = { x: 0.6, y: 1.2 };
  for (let i = 0; i < 40; i++) stepMove(o, p, 1, 0, 5, TICK);
  assert.ok(p.x > 4);
});

test('이동: 최고 속도로 무작위로 움직여도 벽에 끼거나 뚫지 않는다', () => {
  const o = generateWorld(7);
  const p = { x: o.w / 2, y: SURFACE_Y - 1 };
  for (let i = 0; i < 20000; i++) {
    const a = Math.floor(i / 7) * 2654435761 % 9;
    stepMove(o, p, (a % 3) - 1, Math.floor(a / 3) - 1, 10, TICK);
    for (const [x, y] of [[-0.399, -0.399], [0.399, -0.399], [-0.399, 0.399], [0.399, 0.399]])
      assert.equal(tileAt(o, Math.floor(p.x + x), Math.floor(p.y + y)), Tile.Empty);
  }
});

test('조준: 첫 타일만 맞고, 사거리 밖과 경계는 맞지 않는다', () => {
  const o = map(['......', '..##..', '......']);
  assert.deepEqual([raycast(o, { x: 0.5, y: 1.5 }, 0)?.tx], [2]);
  assert.equal(raycast(o, { x: 0.5, y: 0.5 }, 0), null);
  assert.equal(raycast(o, { x: 0.5, y: 1.5 }, Math.PI), null);
});

test('범위: 정확한 개수, 중복 없음, 첫 타일 포함', () => {
  const o = map(Array(20).fill('.'.repeat(5) + '#'.repeat(15)));
  for (const n of balance.upgrades.area.steps) {
    const got = mineTargets(o, { tx: 5, ty: 10 }, 0, n);
    assert.equal(got.length, n);
    assert.equal(new Set(got).size, n);
    assert.equal(got[0], 10 * 20 + 5);
  }
});
