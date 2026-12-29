import test from 'node:test';
import assert from 'node:assert/strict';
import { SURFACE_Y, Stance, TICK, Tile, atShop, balance, generateWorld, mineTargets, raycast, ropeX, shopLeft, stepMove, tileAt, type Body, type World } from '../src/index.ts';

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

const body = (x: number, y: number): Body => ({ x, y, vy: 0, st: Stance.Air });
const run = (o: World, p: Body, dx: number, dy: number, ticks: number, speed = 5) => { for (let i = 0; i < ticks; i++) stepMove(o, p, dx, dy, speed, TICK); return p; };
/** 로프가 끼어들지 않게 왼쪽에 놓은 넓은 지도. 글자가 그대로 지형이 된다. */
const room = (rows: string[]) => map(rows.map((r) => r.padEnd(60, '#')));

test('중력: 떨어져 바닥에 서고, 아무리 높아도 바닥을 뚫지 않는다', () => {
  const o = room([...Array(50).fill('#....#'), '######']);
  const p = run(o, body(2.5, 0.5), 0, 0, 120);
  assert.equal(p.st, Stance.Ground);
  assert.ok(Math.abs(p.y - 49.6) < 0.01, `${p.y}`);
});

test('이동: 벽 앞에서 멈추고, 사라지면 지나간다 (T04)', () => {
  const o = room(['......', '..#...', '######']);
  const p = run(o, body(0.5, 1.5), 1, 0, 40, 10);
  assert.ok(p.x > 1.59 && p.x < 1.6, `${p.x}`);
  o.tiles[o.w + 2] = Tile.Empty;
  run(o, p, 1, 0, 40, 10);
  assert.ok(p.x > 5);
});

test('벽 타기: 위로만 눌러도 구덩이를 빠져나와 턱 위에 선다', () => {
  for (const pit of ['###.####', '##...###', '#.....##']) {
    const o = room(['........', '........', '........', ...Array(6).fill(pit), '########']);
    const p = run(o, body(3.5, 8.5), 0, 0, 10);
    run(o, p, -1, 0, 30); // 왼쪽 벽까지 걷고
    run(o, p, 0, -1, 90); // 오른다
    run(o, p, 0, 0, 20);
    assert.ok(p.y < 3 && p.st === Stance.Ground, `${pit} ${p.x},${p.y}`);
  }
});

test('벽 타기: 벽 쪽을 누르면 매달리고, 놓으면 떨어진다', () => {
  const o = room([...Array(12).fill('#...##'), '######']);
  const p = run(o, body(3, 2), 1, 0, 10);
  assert.equal(p.st, Stance.Cling);
  const y = p.y;
  run(o, p, 1, 0, 20);
  assert.equal(p.y, y);
  run(o, p, 0, 0, 40);
  assert.equal(p.st, Stance.Ground);
});

test('좁은 갱도: 한 칸 옆굴을 지나 오르고, 옆을 누르면 옆굴로 들어간다', () => {
  const o = room(['........', ...Array(4).fill('##.#####'), '##......', ...Array(4).fill('##.#####'), '########']);
  const up = run(o, body(2.5, 9.5), 0, -1, 80);
  assert.ok(up.y < 1.1, `${up.y}`);
  const side = run(o, body(2.5, 9.5), 0, -1, 10, 5);
  for (let i = 0; i < 80 && side.x < 4; i++) stepMove(o, side, side.y < 5.8 ? 1 : 0, side.y < 5.8 ? 0 : -1, 5, TICK);
  assert.ok(side.x > 4 && Math.floor(side.y) === 5, `${side.x},${side.y}`);
});

test('바닥을 파면 살짝 어긋나 있어도 구멍으로 내려간다', () => {
  const o = room(['......', '##.###', '##.###', '######']);
  const p = run(o, body(2.15, 0.5), 0, 0, 40);
  assert.ok(p.y > 2.5, `${p.y}`);
});

test('로프: 벽이 하나도 없어도 지상까지 올라와 상점에 들어간다', () => {
  const o = generateWorld(3);
  for (let y = SURFACE_Y; y < o.h - 1; y++) for (let x = 1; x < o.w - 1; x++) if (o.tiles[y * o.w + x] !== Tile.Boundary) o.tiles[y * o.w + x] = Tile.Empty;
  const p = run(o, body(ropeX(o) + 0.5, o.h - 2), 0, 0, 10, 3.2);
  run(o, p, 0, -1, 460, 3.2);
  assert.ok(p.y < SURFACE_Y - 0.4, `${p.y}`);
  // 상점 바닥까지는 로프 꼭대기에서 옆으로 걸으면 된다
  run(o, p, 1, -1, 10, 3.2);
  run(o, p, 1, 0, 20, 3.2);
  assert.ok(atShop(o, p), `${p.x},${p.y}`);
});

test('상점에서 왼쪽으로 걸으면 갱도로 떨어진다', () => {
  for (const [speed, dy] of [[3.2, 0], [3.2, 1], [10, 1]]) { // 빨라지면 S를 함께 누른다
    const o = generateWorld(3);
    const p = run(o, body(shopLeft(o) + 2, SURFACE_Y - 0.5), -1, dy, 60, speed);
    assert.ok(p.y > SURFACE_Y + 1, `${speed}: ${p.x},${p.y}`);
  }
});

test('이동: 무작위로 움직이고 부숴도 벽에 끼거나 뚫지 않는다', () => {
  const o = generateWorld(7);
  const p = body(shopLeft(o) + 2, SURFACE_Y - 1);
  let k = 1;
  const rand = (n: number) => (k = (k * 48271) % 2147483647) % n;
  let dx = 0, dy = 0;
  for (let i = 0; i < 40000; i++) {
    if (i % 9 === 0) { dx = rand(3) - 1; dy = rand(3) - 1; }
    if (i % 3 === 0) { const hit = raycast(o, p, rand(628) / 100); if (hit) o.tiles[hit.ty * o.w + hit.tx] = Tile.Empty; }
    stepMove(o, p, dx, dy, 3 + (i % 8), i % 2 ? TICK : TICK * 0.37);
    for (const [x, y] of [[-0.399, -0.399], [0.399, -0.399], [-0.399, 0.399], [0.399, 0.399]])
      assert.equal(tileAt(o, Math.floor(p.x + x), Math.floor(p.y + y)), Tile.Empty, `${i}`);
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
