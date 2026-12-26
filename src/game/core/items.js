export const ITEMS = Object.freeze({
  vortex: Object.freeze({
    id: 'vortex',
    name: '深海旋涡',
    shortLabel: '旋涡',
    cost: 120,
    durationMs: 0,
    cooldownMs: 400,
    icon: 'item-vortex',
    accent: '#2ec4b6',
  }),
  freeze: Object.freeze({
    id: 'freeze',
    name: '寒冰凝时',
    shortLabel: '凝时',
    cost: 150,
    durationMs: 6000,
    cooldownMs: 400,
    icon: 'item-freeze',
    accent: '#4ea8de',
  }),
  rainbow: Object.freeze({
    id: 'rainbow',
    name: '彩虹连爆',
    shortLabel: '连爆',
    cost: 180,
    durationMs: 6000,
    cooldownMs: 400,
    icon: 'item-rainbow',
    accent: '#ff7aa2',
  }),
  frenzy: Object.freeze({
    id: 'frenzy',
    name: '黄金泡泡潮',
    shortLabel: '黄金潮',
    cost: 300,
    durationMs: 0,
    cooldownMs: 600,
    icon: 'item-frenzy',
    accent: '#f5b700',
  }),
});

export const ITEM_LIST = Object.freeze([
  ITEMS.vortex,
  ITEMS.freeze,
  ITEMS.rainbow,
  ITEMS.frenzy,
]);

export function getItem(id) {
  return ITEMS[id] ?? null;
}
