import type { Levels, UpgradeKey } from './balance.ts';

export const PROTOCOL = 3;
export const MAX_PLAYERS = 4;
export const NAME_MAX = 10;

export type ClientMsg =
  | { t: 'join'; v: number; name: string }
  /** 50ms마다 보내는 의도. 좌표나 보상은 보내지 않는다. */
  | { t: 'in'; seq: number; dx: number; dy: number; aim: number; mine: boolean }
  | { t: 'buy'; id: string; k: UpgradeKey }
  | { t: 'ping'; c: number };

export interface PlayerView { id: number; name: string; slot: number; x: number; y: number; aim: number; mine: boolean; st: number; lv: Levels }
/** 모두 1/1000 정수. ore: 쓸 수 있는 돈, bag: 배낭 속 광물의 값, load: 배낭에 찬 칸 */
export interface SelfView { ack: number; x: number; y: number; vy: number; st: number; ore: number; bag: number; load: number; gain: number; mined: number; firstBuy: number }
/** [타일 번호, 부수기 전 종류, 마지막으로 부순 플레이어] */
export type Broken = [number, number, number];
/** [타일 번호, 남은 내구도 %] */
export type Damaged = [number, number];

export type ServerMsg =
  | { t: 'welcome'; v: number; id: number; w: number; h: number; tiles: string; damaged: Damaged[]; rev: number }
  | { t: 'snap'; rev: number; me: SelfView; players: PlayerView[]; broken: Broken[]; damaged: Damaged[]; ms: number }
  | { t: 'bought'; id: string; ok: boolean; k: UpgradeKey }
  | { t: 'pong'; c: number }
  | { t: 'refused'; reason: 'full' | 'version' };
