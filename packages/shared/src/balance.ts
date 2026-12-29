import data from '../../../balance/balance.json' with { type: 'json' };

export type UpgradeKey = 'power' | 'rate' | 'area' | 'speed' | 'bag';
export type Levels = Record<UpgradeKey, number>;
export type Balance = typeof data;
export const UPGRADE_KEYS: readonly UpgradeKey[] = ['power', 'rate', 'area', 'speed', 'bag'];
export const balance: Balance = data;

export interface Stats { power: number; rate: number; area: number; speed: number; /** 배낭에 담는 칸 수 */ bag: number }

export const newLevels = (): Levels => ({ power: 0, rate: 0, area: 0, speed: 0, bag: 0 });

export function statsFor(lv: Levels, b: Balance = balance): Stats {
  const u = b.upgrades;
  return {
    power: u.power.base * u.power.effectGrowth ** lv.power,
    rate: Math.min(u.rate.cap, u.rate.base * u.rate.effectGrowth ** lv.rate),
    area: u.area.steps[lv.area],
    speed: Math.min(u.speed.cap, u.speed.base * u.speed.effectGrowth ** lv.speed),
    bag: Math.round(u.bag.base * u.bag.effectGrowth ** lv.bag),
  };
}

/** level에서 level+1로 올리는 비용(광물 단위) */
export const upgradeCost = (key: UpgradeKey, level: number, b: Balance = balance): number =>
  Math.ceil(b.upgrades[key].baseCost * b.upgrades[key].costGrowth ** level);

export const isUpgradeKey = (v: unknown): v is UpgradeKey =>
  typeof v === 'string' && (UPGRADE_KEYS as readonly string[]).includes(v);
