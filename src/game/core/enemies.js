import { clampedRoll } from './level.js';

function defineMonster({ id, name, traitId, traitName, traitSummary }) {
  return Object.freeze({
    id,
    name,
    texture: `${id}-enemy`,
    vfxTexture: `vfx-${id}`,
    traitId,
    traitName,
    traitSummary,
  });
}

export const MONSTERS = Object.freeze([
  defineMonster({
    id: 'jelly',
    name: '紫莓果冻',
    traitId: 'split-pop',
    traitName: '分裂弹爆',
    traitSummary: '巨泡裂成双小泡，限时连爆双弹暴击',
  }),
  defineMonster({
    id: 'angler',
    name: '灯笼骗骗鱼',
    traitId: 'lantern-swap',
    traitName: '提灯辨真',
    traitSummary: '周期换位，识破真灯泡引爆幻影',
  }),
  defineMonster({
    id: 'hermit',
    name: '铠潮寄居蟹',
    traitId: 'shell-weakpoint',
    traitName: '追边碎壳',
    traitSummary: '有盾减伤一半，击破巡边弱点碎盾',
  }),
  defineMonster({
    id: 'manta',
    name: '星翼魔鬼鱼',
    traitId: 'stream-chain',
    traitName: '一笔滑链',
    traitSummary: '按序滑连三颗洋流泡触发冲击',
  }),
  defineMonster({
    id: 'puffer',
    name: '泡泡刺豚',
    traitId: 'breath-timing',
    traitName: '呼吸卡点',
    traitSummary: '金色鼓气瞬间戳爆连锁清泡',
  }),
  defineMonster({
    id: 'octo',
    name: '莓墨章鱼',
    traitId: 'ink-wipe',
    traitName: '指尖擦墨',
    traitSummary: '擦除2×2墨雾后击破获净墨加倍',
  }),
  defineMonster({
    id: 'clam',
    name: '珍珠贝贝',
    traitId: 'pearl-timing',
    traitName: '开合夺珠',
    traitSummary: '开壳夺珠双倍，闭壳轻点撬开',
  }),
  defineMonster({
    id: 'shark',
    name: '浪花小鲨',
    traitId: 'surf-intercept',
    traitName: '冲浪截杀',
    traitSummary: '小鲨每1.1秒冲刺，拦截夺高额悬赏',
  }),
  defineMonster({
    id: 'star',
    name: '甜芒海星',
    traitId: 'twin-resonance',
    traitName: '双子共振',
    traitSummary: '戳破一颗引发共振，限时再破触发超新星',
  }),
  defineMonster({
    id: 'narwhal',
    name: '霜糖独角鲸',
    traitId: 'ice-core',
    traitName: '冰核折射',
    traitSummary: '三击破冰核贯通整排并清盾悬赏',
  }),
]);

export function getMonster(id) {
  return MONSTERS.find((monster) => monster.id === id) ?? MONSTERS[0];
}

export function pickNextMonster(random, previousId) {
  const pool = MONSTERS.filter((monster) => monster.id !== previousId);
  return pool[Math.floor(clampedRoll(random) * pool.length)] ?? MONSTERS[0];
}

export function getMonsterMaxHp(monsterIndex) {
  return Math.min(80 + 25 * (monsterIndex - 1), 300);
}
