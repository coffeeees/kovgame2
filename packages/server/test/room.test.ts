import test from 'node:test';
import assert from 'node:assert/strict';
import { PROTOCOL, SURFACE_Y, Tile, spawnPoint, statsFor, tileHp, tileReward, upgradeCost, type ServerMsg } from '@deepmine/shared';
import { Room, cleanName } from '../src/room.ts';

type Snap = Extract<ServerMsg, { t: 'snap' }>;
function join(room: Room, name = 'a') {
  const got: ServerMsg[] = [];
  const id = room.join({ t: 'join', v: PROTOCOL, name }, (m) => got.push(structuredClone(m)));
  let seq = 0;
  return {
    id: id!, got, raw: (m: unknown) => room.handle(id!, m),
    send: (o: object = {}) => room.handle(id!, { t: 'in', seq: ++seq, dx: 0, dy: 0, aim: Math.PI / 2, mine: false, ...o }),
    snap: () => got.filter((m): m is Snap => m.t === 'snap').at(-1)!,
    snaps: () => got.filter((m): m is Snap => m.t === 'snap'),
    p: () => room.players.get(id!)!,
  };
}
/** 두 플레이어를 같은 자리에 놓고 발밑 타일을 원하는 종류로 바꾼다 */
function stage(room: Room, ps: ReturnType<typeof join>[], type: number): number {
  const x = 50, i = SURFACE_Y * room.world.w + x;
  for (const p of ps) Object.assign(p.p(), { x: x + 0.5, y: SURFACE_Y - 0.5 });
  room.world.tiles[i] = type;
  return i;
}

test('T06: 셋이 같은 광석을 캐면 한 번만 부서지고, 보상 합계가 정확하다', () => {
  const room = new Room(1);
  const ps = [join(room), join(room), join(room)];
  const i = stage(room, ps, Tile.Crystal);
  ps[1].p().lv.power = 2; ps[2].p().lv.power = 3;
  for (let t = 0; t < 200 && room.world.tiles[i]; t++) { ps.forEach((p) => p.send({ mine: true })); room.tick(); }
  assert.equal(room.world.tiles[i], Tile.Empty);
  const breaks = ps[0].snaps().flatMap((s) => s.broken).filter((b) => b[0] === i);
  assert.equal(breaks.length, 1);
  const ore = ps.map((p) => p.p().bag);
  assert.equal(ps.reduce((n, p) => n + p.p().load, 0), 1000);
  assert.equal(ore.reduce((a, b) => a + b), tileReward(Tile.Crystal));
  // 순서대로 때리며, 마지막 타격은 남은 만큼만 기여로 친다
  const hp = tileHp(Tile.Crystal), dealt = [0, 0, 0];
  for (let left = hp, n = 0; left > 1e-9; n++) { const d = Math.min(left, 1.22 ** [0, 2, 3][n % 3]); dealt[n % 3] += d; left -= d; }
  ore.forEach((v, n) => assert.ok(Math.abs(v - (tileReward(Tile.Crystal) * dealt[n]) / hp) < 2, `${ore}`));
});

test('T07: 다른 플레이어의 스냅샷과 새로 들어온 사람의 지형이 서버와 같다', () => {
  const room = new Room(2);
  const a = join(room), b = join(room);
  const w0 = b.got[0] as Extract<ServerMsg, { t: 'welcome' }>;
  const tiles = Uint8Array.from(atob(w0.tiles), (c) => c.charCodeAt(0));
  a.p().lv.area = 7; a.p().lv.power = 20;
  for (let t = 0; t < 400; t++) { a.send({ mine: true }); if (t === 0) a.p().x = 40; room.tick(); }
  for (const s of b.snaps()) for (const [i] of s.broken) tiles[i] = 0;
  assert.ok(a.p().mined > 100);
  assert.deepEqual(tiles, room.world.tiles);
  const w1 = join(room).got[0] as typeof w0;
  assert.deepEqual(Uint8Array.from(atob(w1.tiles), (c) => c.charCodeAt(0)), room.world.tiles);
});

test('T08/T09: 구매는 산 사람만 바꾸고, 부족하면 거절, 같은 요청은 한 번만 처리', () => {
  const room = new Room(3);
  const a = join(room), b = join(room);
  a.raw({ t: 'buy', id: 'x0', k: 'power' });
  assert.equal(a.p().lv.power, 0);
  a.p().ore = (upgradeCost('power', 0) + upgradeCost('power', 1)) * 1000;
  for (let n = 0; n < 5; n++) a.raw({ t: 'buy', id: 'x1', k: 'power' });
  assert.equal(a.p().lv.power, 1);
  assert.equal(a.p().ore, upgradeCost('power', 1) * 1000);
  for (let n = 0; n < 5; n++) a.raw({ t: 'buy', id: `y${n}`, k: 'power' });
  assert.equal(a.p().lv.power, 2);
  assert.equal(a.p().ore, 0);
  assert.deepEqual(b.p().lv, { power: 0, rate: 0, area: 0, speed: 0, bag: 0 });
});

test('배낭: 가득 차면 더 담기지 않고, 상점에 오면 팔려 돈이 된다', () => {
  const room = new Room(3);
  const a = join(room), cap = statsFor(a.p().lv).bag;
  Object.assign(a.p(), { x: 40.5 }); a.p().lv.power = 30; a.p().lv.area = 3;
  for (let t = 0; t < 400; t++) { a.send({ mine: true }); room.tick(); }
  assert.ok(a.p().mined > cap);
  assert.equal(a.p().load, cap * 1000);
  assert.equal(a.p().ore, 0);
  const worth = a.p().bag;
  assert.equal(a.snaps().reduce((n, s) => n + s.me.gain, 0), worth); // 넘친 광물은 번 것으로 치지 않는다
  a.raw({ t: 'buy', id: 'b', k: 'bag' });
  assert.equal(a.p().lv.bag, 0); // 배낭 속 광물로는 못 산다
  Object.assign(a.p(), { ...spawnPoint(room.world, 0) });
  a.send(); room.tick();
  assert.deepEqual([a.p().ore, a.p().bag, a.p().load], [worth, 0, 0]);
});

test('배낭: 자리가 반 칸 남으면 값도 반만 담긴다', () => {
  const room = new Room(1);
  const a = join(room);
  stage(room, [a], Tile.Crystal);
  a.p().load = statsFor(a.p().lv).bag * 1000 - 500;
  a.p().lv.power = 40;
  a.send({ mine: true }); a.send({ mine: true }); room.tick(); room.tick();
  assert.equal(a.p().bag, tileReward(Tile.Crystal) / 2);
});

test('상점 밖에서는 살 수 없다', () => {
  const room = new Room(3);
  const a = join(room);
  a.p().ore = 1e9; a.p().x = 20;
  a.raw({ t: 'buy', id: 'far', k: 'power' });
  assert.equal(a.p().lv.power, 0);
});

test('떨어지는 동안에는 캐지 못한다', () => {
  const room = new Room(3);
  const a = join(room);
  Object.assign(a.p(), { x: 40.5, y: 1 });
  a.p().lv.power = 40;
  for (let t = 0; t < 7; t++) { a.send({ mine: true }); room.tick(); }
  assert.ok(a.p().y > 1.5 && a.p().mined === 0);
  for (let t = 0; t < 40; t++) { a.send({ mine: true }); room.tick(); }
  assert.ok(a.p().mined > 0);
});

test('최대 레벨을 넘겨 살 수 없다', () => {
  const room = new Room(3);
  const a = join(room);
  a.p().ore = 1e15; a.p().lv.area = 7;
  a.raw({ t: 'buy', id: 'z', k: 'area' });
  assert.equal(a.p().lv.area, 7);
});

test('T12: 입력이 끊기면 0.5초 뒤 채굴을 멈춘다', () => {
  const room = new Room(4);
  const a = join(room);
  a.p().lv.power = 0;
  stage(room, [a], Tile.Rock);
  a.send({ mine: true });
  for (let t = 0; t < 12; t++) room.tick();
  assert.equal(a.p().mine, false);
  const y = a.p().y;
  for (let t = 0; t < 40; t++) room.tick();
  assert.equal(a.p().y, y);
});

test('T02: 네 명까지만 들어오고, 나가면 자리가 난다', () => {
  const room = new Room(5);
  const ps = [1, 2, 3, 4].map(() => join(room));
  const got: ServerMsg[] = [];
  assert.equal(room.join({ t: 'join', v: PROTOCOL, name: 'e' }, (m) => got.push(m)), null);
  assert.deepEqual(got, [{ t: 'refused', reason: 'full' }]);
  room.leave(ps[1].id);
  assert.equal(join(room).p().slot, 1);
});

test('명령을 몰아 보내도 정상 속도보다 멀리 가지 못한다', () => {
  const room = new Room(6);
  const a = join(room), b = join(room);
  a.p().x = b.p().x = 40;
  for (let t = 0; t < 100; t++) { b.send({ dx: 1 }); for (let n = 0; n < 5; n++) a.send({ dx: 1 }); room.tick(); }
  assert.ok(a.p().x - 40 <= (b.p().x - 40) * 1.02 + 0.01, `${a.p().x} ${b.p().x}`);
});

test('이상한 입력은 상태를 바꾸지 않는다', () => {
  const room = new Room(7);
  const a = join(room);
  const before = JSON.stringify({ ...a.p(), send: 0 });
  for (const m of [null, 1, 'x', [], {}, { t: 'in' }, { t: 'in', seq: 1, dx: NaN, dy: 0, aim: 0, mine: true }, { t: 'in', seq: 1, dx: 50, dy: 0, aim: 0, mine: true }, { t: 'in', seq: 1, dx: 0, dy: 0, aim: Infinity, mine: true }, { t: 'in', seq: 1.5, dx: 0, dy: 0, aim: 0, mine: true }, { t: 'buy', id: 'q', k: '__proto__' }, { t: 'buy', id: {}, k: 'power' }, { t: 'join' }]) a.raw(m);
  assert.equal(JSON.stringify({ ...a.p(), send: 0 }), before);
});

test('이름 정리', () => {
  assert.equal(cleanName('  지우\u0000\u202e  '), '지우');
  assert.equal(cleanName('가'.repeat(50)).length, 10);
  assert.equal(cleanName({}), '광부');
});

test('성능: 4명이 최대 강화로 캘 때 평균 틱 5ms 이하', () => {
  const room = new Room(8);
  const ps = [1, 2, 3, 4].map(() => join(room));
  for (const p of ps) p.p().lv = { power: 40, rate: 14, area: 7, speed: 9, bag: 10 };
  let ms = 0;
  for (let t = 0; t < 600; t++) {
    ps.forEach((p, k) => p.send({ mine: true, dy: t % 100 < 50 ? 1 : 0, dx: (k + Math.floor(t / 50)) % 2 ? 1 : -1, aim: t / 40 % 3 }));
    const t0 = performance.now(); room.tick(); ms += performance.now() - t0;
    for (const p of ps) p.got.length = 0;
  }
  assert.ok(ms / 600 < 5, `${ms / 600}ms`);
});
