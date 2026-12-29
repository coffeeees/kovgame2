import 'pixi.js/unsafe-eval'; // eval을 막는 페이지에서도 동작하게 한다
import './style.css';
import { Application } from 'pixi.js';
import { PROTOCOL, UPGRADE_KEYS, type ServerMsg, type UpgradeKey } from '@deepmine/shared';
import { Game, type Input } from './game.ts';
import { connectLocal, connectServer, type Link } from './net.ts';
import { Scene } from './scene.ts';
import { setVolume, sound, startAudio } from './audio.ts';
import { $, Ui } from './ui.ts';

const SOLO = import.meta.env.MODE === 'solo';
const store = {
  get(k: string, d: string) { try { return localStorage.getItem(`deepmine.${k}`) ?? d; } catch { return d; } },
  set(k: string, v: string) { try { localStorage.setItem(`deepmine.${k}`, v); } catch { /* 저장이 막힌 브라우저 */ } },
};

$('intro').textContent = SOLO ? '혼자 해보는 체험판이에요. 새로고침하면 처음부터 다시 시작해요.' : '친구 4명까지 같은 굴에 들어와요. 새로고침하면 내 광물과 강화는 처음으로 돌아가요.';
const nameInput = $<HTMLInputElement>('name');
nameInput.value = store.get('name', '');
$('reload').onclick = () => location.reload();

const REFUSED = { full: '자리가 없어요. 최대 4명까지 들어올 수 있어요.', version: '게임이 업데이트됐어요. 새로고침해 주세요.' };

function join(link: Link, name: string): Promise<Extract<ServerMsg, { t: 'welcome' }>> {
  return new Promise((resolve, reject) => {
    link.onMessage = (m) => { if (m.t === 'welcome') resolve(m); else if (m.t === 'refused') reject(new Error(REFUSED[m.reason])); };
    link.onClose = () => reject(new Error('서버와 연결이 끊겼어요.'));
    link.send({ t: 'join', v: PROTOCOL, name });
  });
}

// 폼 전송이 막힌 프레임에서도 시작할 수 있게 버튼과 Enter를 직접 받는다
nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) $('start').click(); });
$('start').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('start');
  button.disabled = true;
  $('error').textContent = '';
  startAudio();
  store.set('name', nameInput.value);
  try {
    const link = await (SOLO ? connectLocal() : connectServer().catch(() => { throw new Error('서버에 연결할 수 없어요.'); }));
    const welcome = await join(link, nameInput.value);
    $('join').hidden = true;
    nameInput.blur();
    await play(link, welcome);
  } catch (err) {
    console.error(err);
    $('join').hidden = false;
    $('error').textContent = err instanceof Error ? err.message : '시작하지 못했어요.';
    button.disabled = false;
  }
});

async function play(link: Link, welcome: Extract<ServerMsg, { t: 'welcome' }>): Promise<void> {
  // 화면을 준비하는 동안 온 스냅샷도 놓치지 않도록 먼저 연결한다
  const game = new Game(link, welcome);
  link.onClose = () => { $('lost').hidden = false; };
  const app = new Application();
  await Promise.all([
    app.init({ resizeTo: window, background: 0x17100f, antialias: false, autoDensity: true, resolution: Math.min(2, devicePixelRatio), roundPixels: true, preference: 'webgl' }),
    document.fonts.load('700 24px G', '가').catch(() => {}),
  ]);
  $('view').append(app.canvas);
  while (!game.ready) await new Promise((r) => setTimeout(r, 10));

  const input: Input = { dx: 0, dy: 0, aim: Math.PI / 2, mine: false };
  game.frame(0, input);
  const scene = new Scene(app, game);
  scene.snapCamera();

  const buy = (k: UpgradeKey) => { if (ui.open && game.canBuy(k)) game.buy(k); else sound.deny(); };
  const ui = new Ui(game, buy);
  const gained = game.onGain;
  game.onGain = (g) => { gained(g); ui.gained(g); };
  game.onSold = (v) => { sound.sell(); scene.sold(v); };
  game.onBought = (k, ok) => { if (ok) { sound.upgrade(); ui.flash(k); scene.burst(); } else sound.deny(); };

  // --- 입력
  const keys = new Set<string>();
  const mouse = { x: innerWidth / 2, y: innerHeight, down: false };
  const release = () => { keys.clear(); mouse.down = false; };
  const menu = (open: boolean) => { $('menu').hidden = !open; release(); };
  addEventListener('keydown', (e) => {
    if (e.code === 'Escape') return menu($('menu').hidden === true);
    if (!$('menu').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'F3') { e.preventDefault(); $('dev').hidden = !$('dev').hidden; }
    if (e.repeat) return;
    if (e.code === 'KeyE') ui.toggle();
    const n = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
    if (n && ui.open) buy(UPGRADE_KEYS[Number(n[1]) - 1]);
    if (/^Arrow|^Space$/.test(e.code)) e.preventDefault();
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; if (e.pointerType === 'mouse' && !(e.buttons & 1)) mouse.down = false; });
  app.canvas.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; mouse.x = e.clientX; mouse.y = e.clientY; mouse.down = true; startAudio(); });
  addEventListener('pointerup', (e) => { if (e.button === 0) mouse.down = false; });
  addEventListener('pointercancel', release);
  addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => {
    release();
    // 탭이 숨으면 화면 갱신이 멈추므로 정지 명령을 직접 보낸다
    if (document.hidden) game.frame(0.05, { ...input, dx: 0, dy: 0, mine: false });
  });
  addEventListener('contextmenu', (e) => e.preventDefault());

  // --- 설정
  const vol = $<HTMLInputElement>('volume'), quality = $<HTMLSelectElement>('quality'), shake = $<HTMLInputElement>('shake');
  vol.value = store.get('volume', '50'); quality.value = store.get('quality', '1');
  shake.checked = store.get('shake', matchMedia('(prefers-reduced-motion: reduce)').matches ? '0' : '1') === '1';
  const apply = () => {
    setVolume(Number(vol.value) / 100); scene.particles.quality = Number(quality.value); scene.shake = shake.checked;
    store.set('volume', vol.value); store.set('quality', quality.value); store.set('shake', shake.checked ? '1' : '0');
  };
  for (const e of [vol, quality, shake]) e.addEventListener('input', apply);
  apply();
  $('resume').onclick = () => menu(false);

  // --- 루프
  const held = (...c: string[]) => (c.some((k) => keys.has(k)) ? 1 : 0);
  const start = performance.now();
  let fps = 60, bytes = 0, kbps = 0, devAt = 0;
  app.ticker.add((t) => {
    const now = performance.now(), dt = Math.min(0.1, t.elapsedMS / 1000);
    input.dx = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft');
    input.dy = held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp');
    input.aim = scene.aimFrom(mouse.x, mouse.y);
    input.mine = mouse.down;
    game.frame(dt, input);
    scene.update(dt, input, ui.panel);
    ui.update(now);
    fps += (1 / Math.max(dt, 0.001) - fps) * 0.05;
    if (now - devAt > 500) {
      kbps = (link.bytes - bytes) / 1024 / ((now - devAt) / 1000); bytes = link.bytes; devAt = now;
      const min = (now - start) / 60000;
      if (!$('dev').hidden) $('dev').textContent = [
        `FPS ${fps.toFixed(0)}  frame ${(performance.now() - now).toFixed(1)}ms`,
        `server tick ${game.serverMs.toFixed(2)}ms  RTT ${game.rtt.toFixed(0)}ms  ${kbps.toFixed(1)}KB/s`,
        `chunks ${scene.chunks}  particles ${scene.particles.count}`,
        `play ${min.toFixed(1)}min  tiles ${game.me.mined} (${(game.me.mined / min / 60).toFixed(2)}/s)`,
        `buys ${ui.buys}  first buy ${game.me.firstBuy.toFixed(0)}s`,
      ].join('\n');
    }
  });
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) Object.assign(window, { deepmine: { game, scene } });
}
