export const MONSTERS = [
  { id: 'jelly', name: '紫莓果冻', texture: 'jelly-enemy' },
  { id: 'angler', name: '灯笼骗骗鱼', texture: 'angler-enemy' },
  { id: 'hermit', name: '铠潮寄居蟹', texture: 'hermit-enemy' },
  { id: 'manta', name: '星翼魔鬼鱼', texture: 'manta-enemy' },
  { id: 'puffer', name: '泡泡刺豚', texture: 'puffer-enemy' },
];

export function getMonster(id) {
  return MONSTERS.find((monster) => monster.id === id) ?? MONSTERS[0];
}

export function pickNextMonster(random, previousId) {
  const pool = MONSTERS.filter((monster) => monster.id !== previousId);
  const value = random();
  const roll = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999) : 0;
  return pool[Math.floor(roll * pool.length)] ?? MONSTERS[0];
}

export function getMonsterMaxHp(monsterIndex) {
  return Math.min(80 + 25 * (monsterIndex - 1), 300);
}
