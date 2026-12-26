import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASE_POINTS,
  BOARD_REFILL_MS,
  COMBO_BONUS_CAP,
  DEFEAT_BONUS,
  DUEL_CORE_HITS,
  DUEL_WINDOW_MS,
  FRENZY_COINS_PER_BUBBLE,
  GameSession,
  MAX_MONSTER_SHIELD,
  MISTAKE_COOLDOWN_MS,
  MISTAKE_PENALTY,
  pointsForCombo,
} from './GameSession.js';
import { getMonster, getMonsterMaxHp, MONSTERS, pickNextMonster } from './enemies.js';
import { getItem, ITEM_LIST, ITEMS } from './items.js';
import {
  ANGLER_SWAP_INTERVAL_MS,
  CLAM_CYCLE_MS,
  CLAM_PRY_MS,
  CLAM_STAGGER_MS,
  HERMIT_WEAKPOINT_INTERVAL_MS,
  JELLY_MINI_DEADLINE_MS,
  MANTA_CHAIN_WINDOW_MS,
  OUTER_BORDER_RING,
  PUFFER_CYCLE_MS,
  PUFFER_GOLDEN_START_MS,
  PUFFER_OVER_START_MS,
  SHARK_MAX_STEPS,
  SHARK_STEP_MS,
  TWIN_RESONANCE_MS,
} from './monsterTraits.js';

const fixedRandom = () => 0;

const SNAPSHOT_KEYS = [
  'phase',
  'coins',
  'combo',
  'defeatedMonsters',
  'monsterIndex',
  'monsterId',
  'monsterName',
  'monsterTexture',
  'monsterVfxTexture',
  'traitId',
  'traitName',
  'traitSummary',
  'monsterHp',
  'monsterMaxHp',
  'monsterShield',
  'monsterBounty',
  'rows',
  'cols',
  'board',
  'boardKind',
  'activeBuffs',
  'itemCooldowns',
  'items',
  'duel',
  'bubbles',
  'visibleTargetIndices',
  'remainingTargets',
  'targetCount',
  'lastSelectedIndex',
  'lastClearedIndices',
  'lastCoinDelta',
  'lastDamage',
  'lastDefeatBonus',
  'lastDefeated',
  'lastBountyRecovered',
  'lastShieldDamage',
  'lastCoreHit',
  'lastItemUsed',
  'lastTraitEvent',
  'refillElapsedMs',
  'refillDurationMs',
].sort();

function createSessionWithMonster(monsterId, options = {}) {
  let wall = options.startWall ?? 1000;
  const session = new GameSession(options.random ?? fixedRandom, () => wall);
  session.start();
  session.monster = getMonster(monsterId);
  session.monsterIndex = options.monsterIndex ?? 1;
  session.monsterMaxHp = options.hp ?? 300;
  session.monsterHp = options.hp ?? 300;
  session.monsterShield = 0;
  session.monsterBounty = options.bounty ?? 0;
  session.coins = options.coins ?? 0;
  session.combo = options.combo ?? 0;
  session.activeBuffs = { freezeMs: 0, rainbowMs: 0 };
  session.itemCooldowns = { vortex: 0, freeze: 0, rainbow: 0, frenzy: 0 };
  session.loadBoard({ frenzy: Boolean(options.frenzy) });
  return {
    session,
    advanceWall(ms) {
      wall += ms;
    },
  };
}

function makeTargetBoard(targetIndices, extra = {}) {
  const targetSet = new Set(targetIndices);
  return Array.from({ length: 16 }, (_, index) => {
    const spec = extra[index] ?? {};
    const isTarget = spec.isTarget ?? targetSet.has(index);
    return {
      index,
      row: Math.floor(index / 4),
      col: index % 4,
      isTarget,
      kind: spec.kind ?? (isTarget ? 'target' : 'normal'),
      inked: Boolean(spec.inked),
      cleared: Boolean(spec.cleared),
      traitState: spec.traitState ?? null,
    };
  });
}

test('快照字段完整且不含 score/bestScore，常量与道具注册表符合契约', () => {
  const session = new GameSession(fixedRandom);
  const snapshot = session.getSnapshot();

  assert.deepEqual(Object.keys(snapshot).sort(), SNAPSHOT_KEYS);
  assert.equal('score' in snapshot, false);
  assert.equal('bestScore' in snapshot, false);
  assert.equal(snapshot.phase, 'idle');
  assert.equal(snapshot.coins, 0);
  assert.equal(snapshot.combo, 0);
  assert.equal(snapshot.boardKind, 'normal');
  assert.deepEqual(snapshot.activeBuffs, { freezeMs: 0, rainbowMs: 0 });
  assert.deepEqual(snapshot.itemCooldowns, { vortex: 0, freeze: 0, rainbow: 0, frenzy: 0 });
  assert.equal(snapshot.items.length, 4);
  assert.equal(snapshot.lastItemUsed, null);
  assert.equal(snapshot.lastTraitEvent, null);

  assert.equal(BOARD_REFILL_MS, 280);
  assert.equal(BASE_POINTS, 10);
  assert.equal(COMBO_BONUS_CAP, 10);
  assert.equal(MISTAKE_PENALTY, 10);
  assert.equal(MISTAKE_COOLDOWN_MS, 400);
  assert.equal(DEFEAT_BONUS, 50);
  assert.equal(FRENZY_COINS_PER_BUBBLE, 5);
  assert.equal(MAX_MONSTER_SHIELD, 40);
  assert.equal(DUEL_CORE_HITS, 3);
  assert.equal(DUEL_WINDOW_MS, 2800);

  assert.equal(ITEM_LIST.length, 4);
  assert.deepEqual(ITEM_LIST.map((i) => i.id), ['vortex', 'freeze', 'rainbow', 'frenzy']);
  assert.equal(ITEMS.vortex.cost, 120);
  assert.equal(ITEMS.freeze.cost, 150);
  assert.equal(ITEMS.freeze.durationMs, 6000);
  assert.equal(ITEMS.rainbow.cost, 180);
  assert.equal(ITEMS.rainbow.durationMs, 6000);
  assert.equal(ITEMS.frenzy.cost, 300);
  assert.equal(getItem('unknown'), null);
  assert.equal(getItem('vortex').shortLabel, '旋涡');
  assert.equal(getItem('freeze').shortLabel, '凝时');
  assert.equal(getItem('rainbow').shortLabel, '连爆');
  assert.equal(getItem('frenzy').shortLabel, '黄金潮');

  assert.equal(MONSTERS.length, 10);
  const traitIds = new Set(MONSTERS.map((m) => m.traitId));
  assert.equal(traitIds.size, 10);
  for (const m of MONSTERS) {
    assert.ok(m.traitId && m.traitName && m.traitSummary);
    assert.equal(m.texture, `${m.id}-enemy`);
    assert.equal(m.vfxTexture, `vfx-${m.id}`);
  }
  assert.equal(getMonsterMaxHp(1), 80);
  assert.equal(getMonsterMaxHp(10), 300);
  assert.notEqual(pickNextMonster(fixedRandom, 'jelly').id, 'jelly');
});

test('基础泡泡点击、连击曲线、失误扣币封底与冷却防抖', () => {
  assert.equal(pointsForCombo(1), 10);
  assert.equal(pointsForCombo(5), 14);
  assert.equal(pointsForCombo(11), 20);
  assert.equal(pointsForCombo(30), 20);

  const { session } = createSessionWithMonster('jelly', { coins: 15, hp: 300 });
  session.bubbles = makeTargetBoard([0, 1, 2]);
  session.targetCount = 3;

  let update = session.select(0);
  assert.equal(update.effect, 'correct');
  assert.equal(update.snapshot.coins, 25);
  assert.equal(update.snapshot.lastCoinDelta, 10);
  assert.equal(update.snapshot.lastDamage, 10);
  assert.equal(update.snapshot.combo, 1);

  update = session.select(5); // mistake
  assert.equal(update.effect, 'mistake');
  assert.equal(update.snapshot.coins, 15);
  assert.equal(update.snapshot.lastCoinDelta, -10);
  assert.equal(update.snapshot.combo, 0);

  // Cooldown blocks rapid duplicate mistake on same cell
  update = session.select(5);
  assert.equal(update.effect, 'none');
  assert.equal(update.snapshot.coins, 15);

  // Advance 400ms -> mistake allowed again, capped at 0
  session.advanceTime(MISTAKE_COOLDOWN_MS);
  session.coins = 6;
  update = session.select(5);
  assert.equal(update.effect, 'mistake');
  assert.equal(update.snapshot.coins, 0);
  assert.equal(update.snapshot.lastCoinDelta, -6);

  // 0 coins mistake reports 0 delta
  session.advanceTime(MISTAKE_COOLDOWN_MS);
  update = session.select(5);
  assert.equal(update.effect, 'mistake');
  assert.equal(update.snapshot.coins, 0);
  assert.equal(update.snapshot.lastCoinDelta, 0);
});

test('绝不自动触发黄金泡泡潮（即使连续击败 3 只以上怪物）', () => {
  const session = new GameSession(fixedRandom);
  session.start();
  session.monsterHp = 10;
  for (let i = 0; i < 4; i += 1) {
    session.monsterHp = 10;
    const t = session.getVisibleTargetIndices()[0];
    const u = session.select(t);
    assert.equal(u.effect, 'monster-defeated');
    assert.equal(session.boardKind, 'normal');
    if (session.phase === 'refilling') {
      session.advanceTime(BOARD_REFILL_MS);
    }
    assert.equal(session.boardKind, 'normal');
  }
  assert.equal(session.defeatedMonsters, 4);
});

test('特性1 jelly (split-pop)：巨泡分裂双小泡，限时连爆获双弹连爆暴击', () => {
  const { session } = createSessionWithMonster('jelly', { hp: 300 });
  const giants = session.bubbles.filter((b) => b.kind === 'giant');
  assert.equal(giants.length, 2);

  const g0 = giants[0];
  const g0Group = g0.traitState.splitGroup;
  let u = session.select(g0.index);
  assert.equal(u.effect, 'correct');
  const minis = u.snapshot.bubbles.filter((b) => b.kind === 'mini' && b.traitState?.splitGroup === g0Group);
  assert.equal(minis.length, 2);
  assert.equal(minis[0].traitState.miniDeadlineMs, JELLY_MINI_DEADLINE_MS);

  // Pop both before deadline -> double-split crit
  u = session.select(minis[0].index);
  assert.equal(u.effect, 'correct');
  session.advanceTime(1000);
  u = session.select(minis[1].index);
  assert.equal(u.effect, 'trait-crit');
  assert.equal(u.snapshot.lastTraitEvent.code, 'double-split');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 25);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 20);

  // Second giant: let deadline expire -> no double-split
  const g1 = session.bubbles.find((b) => !b.cleared && b.kind === 'giant');
  const g1Group = g1.traitState.splitGroup;
  u = session.select(g1.index);
  const minis1 = u.snapshot.bubbles.filter((b) => b.kind === 'mini' && b.traitState?.splitGroup === g1Group);
  assert.equal(minis1.length, 2);
  session.advanceTime(JELLY_MINI_DEADLINE_MS + 100);
  session.select(minis1[0].index);
  u = session.select(minis1[1].index);
  assert.notEqual(u.snapshot.lastTraitEvent?.code, 'double-split');
});

test('特性2 angler (lantern-swap)：周期换位、幻影无惩消散、真灯破幻暴击', () => {
  const { session } = createSessionWithMonster('angler', { hp: 300, coins: 50, combo: 5 });
  const lanternBefore = session.bubbles.find((b) => b.kind === 'lantern');
  const decoys = session.bubbles.filter((b) => b.kind === 'decoy');
  assert.ok(lanternBefore);
  assert.equal(decoys.length, 2);

  // Swap after 1800ms
  session.advanceTime(ANGLER_SWAP_INTERVAL_MS);
  const lanternAfter = session.bubbles.find((b) => b.kind === 'lantern');
  assert.notEqual(lanternAfter.index, lanternBefore.index);

  // Tap decoy -> 0 coin penalty, keeps combo
  const decoy = session.bubbles.find((b) => b.kind === 'decoy' && !b.cleared);
  let u = session.select(decoy.index);
  assert.equal(u.effect, 'decoy-pop');
  assert.equal(u.snapshot.coins, 50);
  assert.equal(u.snapshot.combo, 5);

  // Tap lantern -> auto-bursts remaining decoy + truth-reveal
  u = session.select(lanternAfter.index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'truth-reveal');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 35);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 25);
  assert.equal(u.snapshot.bubbles.filter((b) => b.kind === 'decoy' && !b.cleared).length, 0);
});

test('特性3 hermit (shell-weakpoint)：40护盾减伤一半、弱点巡边移动、击破碎壳', () => {
  const { session } = createSessionWithMonster('hermit', { hp: 300 });
  assert.equal(session.monsterShield, MAX_MONSTER_SHIELD);
  const wp0 = session.bubbles.find((b) => b.kind === 'weakpoint');
  assert.ok(wp0);
  assert.ok(OUTER_BORDER_RING.includes(wp0.index));

  // Normal hit deals 0.5x dmg (ceil) while shield > 0
  const normalTarget = session.bubbles.find((b) => b.isTarget && b.kind === 'target');
  let u = session.select(normalTarget.index);
  assert.equal(u.effect, 'correct');
  assert.equal(u.snapshot.lastDamage, 5); // ceil(10 * 0.5)
  assert.equal(u.snapshot.monsterShield, 35);

  // Weakpoint crawls clockwise along outer border every 2000ms (skips cleared cells)
  const startRingPos = OUTER_BORDER_RING.indexOf(wp0.index);
  session.advanceTime(HERMIT_WEAKPOINT_INTERVAL_MS);
  const wp1 = session.bubbles.find((b) => b.kind === 'weakpoint');
  let expectedRingPos = (startRingPos + 1) % OUTER_BORDER_RING.length;
  while (session.bubbles[OUTER_BORDER_RING[expectedRingPos]].cleared) {
    expectedRingPos = (expectedRingPos + 1) % OUTER_BORDER_RING.length;
  }
  assert.equal(wp1.index, OUTER_BORDER_RING[expectedRingPos]);

  // Pop weakpoint -> shatters entire shield, full damage + shell-shatter bonus
  u = session.select(wp1.index);
  assert.equal(u.snapshot.monsterShield, 0);
  assert.equal(u.snapshot.lastShieldDamage, 35);
  assert.equal(u.snapshot.lastTraitEvent.code, 'shell-shatter');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 30);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 25);
});

test('特性4 manta (stream-chain)：3颗相邻洋流泡滑链或限时连点触发洋流冲击', () => {
  const { session } = createSessionWithMonster('manta', { hp: 300 });
  const streams = session.bubbles
    .filter((b) => b.kind === 'stream')
    .sort((a, b) => a.traitState.order - b.traitState.order);
  assert.equal(streams.length, 3);
  assert.equal(Math.abs(streams[0].row - streams[1].row) + Math.abs(streams[0].col - streams[1].col), 1);
  assert.equal(Math.abs(streams[1].row - streams[2].row) + Math.abs(streams[1].col - streams[2].col), 1);

  // Rapid tap within 900ms
  session.select(streams[0].index);
  session.advanceTime(400);
  session.select(streams[1].index);
  session.advanceTime(400);
  const u = session.select(streams[2].index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'tide-surge');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 45);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 30);
  assert.equal(u.snapshot.lastClearedIndices.length, 2); // stream3 + 1 bonus target

  // Exceeding 900ms resets chain
  const { session: s2 } = createSessionWithMonster('manta', { hp: 300 });
  const st2 = s2.bubbles.filter((b) => b.kind === 'stream').sort((a, b) => a.traitState.order - b.traitState.order);
  s2.select(st2[0].index);
  s2.advanceTime(MANTA_CHAIN_WINDOW_MS + 100);
  s2.select(st2[1].index);
  s2.advanceTime(200);
  const u2 = s2.select(st2[2].index);
  assert.notEqual(u2.snapshot.lastTraitEvent?.code, 'tide-surge');

  // Swipe continues chain even past 900ms
  const { session: s3 } = createSessionWithMonster('manta', { hp: 300 });
  const st3 = s3.bubbles.filter((b) => b.kind === 'stream').sort((a, b) => a.traitState.order - b.traitState.order);
  s3.select(st3[0].index, { isSwipe: true });
  s3.advanceTime(1200);
  s3.select(st3[1].index, { isSwipe: true });
  s3.advanceTime(1200);
  const u3 = s3.select(st3[2].index, { isSwipe: true });
  assert.equal(u3.snapshot.lastTraitEvent.code, 'tide-surge');
});

test('特性5 puffer (breath-timing)：金色期极限泄气连锁清泡，超时失控洗牌偷币不断连', () => {
  const { session } = createSessionWithMonster('puffer', { hp: 300, coins: 30, combo: 4 });
  const puffers = session.bubbles.filter((b) => b.kind === 'puffer');
  assert.equal(puffers.length, 2);
  assert.equal(puffers[0].traitState.phase, 'small');

  session.advanceTime(PUFFER_GOLDEN_START_MS);
  assert.equal(session.bubbles.find((b) => b.kind === 'puffer').traitState.phase, 'golden');

  let u = session.select(puffers[0].index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'peak-pop');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 35);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 25);
  assert.equal(u.snapshot.lastClearedIndices.length, 2);

  // Over-inflate test
  const { session: s2 } = createSessionWithMonster('puffer', { hp: 300, coins: 25, combo: 7 });
  s2.advanceTime(PUFFER_OVER_START_MS);
  assert.equal(s2.bubbles.find((b) => b.kind === 'puffer').traitState.phase, 'over');
  const overUpdate = s2.advanceTime(PUFFER_CYCLE_MS - PUFFER_OVER_START_MS);
  assert.equal(overUpdate.effect, 'monster-attack');
  assert.equal(overUpdate.snapshot.coins, 15);
  assert.equal(overUpdate.snapshot.monsterBounty, 10);
  assert.equal(overUpdate.snapshot.combo, 7); // NO combo break!
  assert.equal(overUpdate.snapshot.bubbles.find((b) => b.kind === 'puffer').traitState.phase, 'small');
});

test('特性6 octo (ink-wipe)：2x2墨雾、wipeInk 与 select 擦墨无惩、净墨加倍', () => {
  const { session } = createSessionWithMonster('octo', { hp: 300, coins: 40, combo: 3 });
  const inked = session.bubbles.filter((b) => b.inked);
  assert.equal(inked.length, 4);

  const inkedTarget = inked.find((b) => b.isTarget);
  const inkedNormal = inked.find((b) => !b.isTarget);
  assert.ok(inkedTarget);

  // Tapping inked target wipes ink first without popping or hurting combo
  let u = session.select(inkedTarget.index);
  assert.equal(u.effect, 'ink-wipe');
  assert.equal(u.snapshot.bubbles[inkedTarget.index].inked, false);
  assert.equal(u.snapshot.bubbles[inkedTarget.index].traitState.inkBonus, true);
  assert.equal(u.snapshot.bubbles[inkedTarget.index].cleared, false);
  assert.equal(u.snapshot.coins, 40);
  assert.equal(u.snapshot.combo, 3);

  // Popping wiped target awards ink-clean
  u = session.select(inkedTarget.index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'ink-clean');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 15);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 15);

  if (inkedNormal) {
    // Swiping wipeInk on normal cell causes 0 penalty
    u = session.wipeInk(inkedNormal.index);
    assert.equal(u.effect, 'ink-wipe');
    assert.equal(u.snapshot.bubbles[inkedNormal.index].inked, false);
    assert.equal(u.snapshot.coins, 68);
    assert.equal(u.snapshot.combo, 4);
  }
});

test('特性7 clam (pearl-timing)：双贝错峰开合、开壳双倍、闭壳轻点撬开不断连', () => {
  const { session } = createSessionWithMonster('clam', { hp: 300, coins: 20, combo: 3 });
  const clams = session.bubbles.filter((b) => b.kind === 'clam');
  assert.equal(clams.length, 2);
  assert.equal(clams[0].traitState.cycleMs, 0);
  assert.equal(clams[1].traitState.cycleMs, CLAM_STAGGER_MS);
  assert.equal(clams[0].traitState.phase, 'open');

  // Pop open clam -> 2x dmg & 2x coins
  let u = session.select(clams[0].index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'pearl-double');
  assert.equal(u.snapshot.lastCoinDelta, 26); // combo 4 => 13 * 2
  assert.equal(u.snapshot.lastDamage, 26);

  // Advance so clam1 enters closed phase
  session.advanceTime(300); // clam1 cycleMs = 1650 (closed)
  const clam1 = session.bubbles[clams[1].index];
  assert.equal(clam1.traitState.phase, 'closed');

  const coinsBefore = session.coins;
  const comboBefore = session.combo;
  u = session.select(clam1.index);
  assert.equal(u.effect, 'clam-pry');
  assert.equal(u.snapshot.coins, coinsBefore);
  assert.equal(u.snapshot.combo, comboBefore);
  assert.equal(u.snapshot.bubbles[clam1.index].traitState.priedMs, CLAM_PRY_MS);
  assert.equal(u.snapshot.bubbles[clam1.index].traitState.phase, 'open');

  // While pried open, popping yields double
  u = session.select(clam1.index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'pearl-double');
  assert.ok(CLAM_CYCLE_MS === 2700);
});

test('特性8 shark (surf-intercept)：每1.1s冲刺移动、截杀高额奖励、6步后逃脱变普通目标', () => {
  const { session } = createSessionWithMonster('shark', { hp: 300 });
  const shark0 = session.bubbles.find((b) => b.kind === 'shark');
  assert.ok(shark0);
  assert.equal(shark0.traitState.stepsRemaining, SHARK_MAX_STEPS);

  session.advanceTime(SHARK_STEP_MS);
  const shark1 = session.bubbles.find((b) => b.kind === 'shark');
  assert.ok(shark1);
  assert.equal(shark1.traitState.stepsRemaining, SHARK_MAX_STEPS - 1);
  assert.notEqual(shark1.index, shark0.index);

  const u = session.select(shark1.index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'shark-catch');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 40);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 40);

  // Escape after all steps
  const { session: s2 } = createSessionWithMonster('shark', { hp: 300 });
  let esc = null;
  for (let i = 0; i < SHARK_MAX_STEPS; i += 1) {
    esc = s2.advanceTime(SHARK_STEP_MS);
  }
  assert.equal(esc.effect, 'shark-escape');
  assert.equal(s2.bubbles.find((b) => b.kind === 'shark'), undefined);
});

test('特性9 star (twin-resonance)：对称双子、首破激活共振、限时再破超新星十字清泡', () => {
  const { session } = createSessionWithMonster('star', { hp: 300 });
  const twins = session.bubbles.filter((b) => b.kind === 'twin');
  assert.equal(twins.length, 2);
  assert.equal(twins[0].index + twins[1].index, 15);

  // Ensure a target exists in same row as twins[1]
  const extraTarget = session.bubbles.find((b) => !b.isTarget && b.row === twins[1].row);
  if (extraTarget) {
    extraTarget.isTarget = true;
    extraTarget.kind = 'target';
  }

  let u = session.select(twins[0].index);
  assert.equal(u.effect, 'correct');
  assert.equal(u.snapshot.bubbles[twins[1].index].traitState.resonantMs, TWIN_RESONANCE_MS);

  session.advanceTime(500);
  u = session.select(twins[1].index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'supernova');
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 40);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 30);
  assert.ok(u.snapshot.lastClearedIndices.length >= 2);

  // Expired resonance -> normal pop
  const { session: s2 } = createSessionWithMonster('star', { hp: 300 });
  const t2 = s2.bubbles.filter((b) => b.kind === 'twin');
  s2.select(t2[0].index);
  s2.advanceTime(TWIN_RESONANCE_MS + 100);
  const u2 = s2.select(t2[1].index);
  assert.notEqual(u2.snapshot.lastTraitEvent?.code, 'supernova');
});

test('特性10 narwhal (ice-core)：整排冰核3击极光贯通清排追赏，超时偷币加15盾', () => {
  const { session } = createSessionWithMonster('narwhal', { hp: 400, bounty: 20 });
  const core = session.bubbles.find((b) => b.kind === 'prism-core');
  assert.ok(core);
  const iceRow = core.traitState.iceRow;
  assert.equal(session.duel.active, true);
  assert.equal(session.duel.bubbleIndex, core.index);
  assert.equal(session.duel.hitsRequired, 3);
  assert.equal(session.duel.hitsRemaining, 3);

  let u = session.select(core.index);
  assert.equal(u.effect, 'core-hit');
  assert.equal(u.snapshot.duel.hitsRemaining, 2);
  assert.equal(u.snapshot.lastCoreHit.hitsDone, 1);

  u = session.select(core.index);
  assert.equal(u.effect, 'core-hit');
  assert.equal(u.snapshot.duel.hitsRemaining, 1);

  u = session.select(core.index);
  assert.equal(u.snapshot.lastTraitEvent.code, 'aurora-pierce');
  assert.equal(u.snapshot.lastTraitEvent.rowIndex, iceRow);
  assert.equal(u.snapshot.lastTraitEvent.bonusDamage, 50);
  assert.equal(u.snapshot.lastTraitEvent.bonusCoins, 35);
  assert.equal(u.snapshot.lastBountyRecovered, 20);
  assert.equal(u.snapshot.monsterBounty, 0);
  assert.equal(u.snapshot.duel.active, false);
  assert.equal(
    u.snapshot.bubbles.filter((b) => b.row === iceRow && b.isTarget && !b.cleared).length,
    0,
  );

  // Timeout test
  const { session: s2 } = createSessionWithMonster('narwhal', { hp: 400, coins: 15 });
  const uTimeout = s2.advanceTime(DUEL_WINDOW_MS);
  assert.equal(uTimeout.effect, 'monster-attack');
  assert.equal(uTimeout.snapshot.coins, 5);
  assert.equal(uTimeout.snapshot.monsterBounty, 10);
  assert.equal(uTimeout.snapshot.monsterShield, 15);
  assert.equal(uTimeout.snapshot.duel.active, false);
  assert.equal(uTimeout.snapshot.bubbles.find((b) => b.kind === 'prism-core'), undefined);
});

test('4个主动道具：金币不足拒绝、冷却拦截、旋涡清全盘、凝时冻结全怪、彩虹3x3溅射、黄金潮防永动机', () => {
  // Insufficient coins & cooldown
  const { session } = createSessionWithMonster('octo', { hp: 500, coins: 100 });
  assert.equal(session.useItem('vortex').effect, 'none');
  assert.equal(session.coins, 100);

  // Vortex wipes ink & clears all targets & starts refill
  session.coins = 200;
  const targetCountBefore = session.getRemainingTargets();
  let u = session.useItem('vortex');
  assert.equal(u.effect, 'item-vortex');
  assert.equal(u.snapshot.lastItemUsed.id, 'vortex');
  assert.equal(u.snapshot.lastItemUsed.clearedIndices.length, targetCountBefore);
  assert.equal(u.snapshot.bubbles.filter((b) => b.inked).length, 0);
  assert.equal(u.snapshot.phase, 'refilling');
  assert.ok(u.snapshot.itemCooldowns.vortex > 0);

  // Cooldown rejects immediate second cast
  session.coins = 500;
  session.advanceTime(BOARD_REFILL_MS);
  assert.equal(session.useItem('vortex').effect, 'none');
  session.advanceTime(400);
  assert.equal(session.useItem('vortex').effect, 'item-vortex');

  // Freeze locks puffer/clam/shark/angler/hermit/narwhal/jelly/star & grants 1.5x dmg
  for (const id of ['puffer', 'clam', 'shark', 'angler', 'hermit', 'narwhal']) {
    const { session: fs } = createSessionWithMonster(id, { hp: 400, coins: 200 });
    const before = fs.getSnapshot();
    const fu = fs.useItem('freeze');
    assert.equal(fu.effect, 'item-freeze');
    assert.equal(fu.snapshot.activeBuffs.freezeMs, 6000);
    if (id === 'puffer') {
      assert.ok(fu.snapshot.bubbles.filter((b) => b.kind === 'puffer').every((b) => b.traitState.phase === 'golden'));
    }
    if (id === 'clam') {
      assert.ok(fu.snapshot.bubbles.filter((b) => b.kind === 'clam').every((b) => b.traitState.phase === 'open'));
    }
    const frozenBeforeIdx = fu.snapshot.bubbles.find((b) => ['shark', 'lantern', 'weakpoint', 'prism-core'].includes(b.kind))?.index;
    fs.advanceTime(5000);
    const frozenAfter = fs.getSnapshot();
    assert.equal(frozenAfter.activeBuffs.freezeMs, 1000);
    if (frozenBeforeIdx !== undefined) {
      const afterIdx = frozenAfter.bubbles.find((b) => ['shark', 'lantern', 'weakpoint', 'prism-core'].includes(b.kind))?.index;
      assert.equal(afterIdx, frozenBeforeIdx, `freeze should lock ${id} position`);
    }
    if (id === 'narwhal') {
      assert.equal(frozenAfter.duel.remainingMs, before.duel.remainingMs);
    }
    if (id === 'hermit') {
      const normalT = frozenAfter.bubbles.find((b) => b.isTarget && b.kind === 'target');
      const hit = fs.select(normalT.index);
      assert.equal(hit.snapshot.lastDamage, Math.ceil(Math.ceil(10 * 1.5) * 0.5));
    }
  }

  // Rainbow 3x3 Chebyshev splash & ink wipe & 1.5x dmg
  const { session: rs } = createSessionWithMonster('jelly', { hp: 400, coins: 200 });
  rs.bubbles = makeTargetBoard([5, 6, 9, 15], { 4: { isTarget: false, inked: true } });
  rs.targetCount = 4;
  u = rs.useItem('rainbow');
  assert.equal(u.effect, 'item-rainbow');
  assert.equal(u.snapshot.activeBuffs.rainbowMs, 6000);
  u = rs.select(5);
  assert.ok(u.snapshot.lastClearedIndices.includes(5));
  assert.ok(u.snapshot.lastClearedIndices.includes(6));
  assert.ok(u.snapshot.lastClearedIndices.includes(9));
  assert.equal(u.snapshot.lastClearedIndices.includes(15), false);
  assert.equal(u.snapshot.bubbles[4].inked, false);
  assert.equal(u.snapshot.lastDamage, 15 + 17 + 18); // 1.5x on combos 1,2,3 (10->15, 11->17, 12->18)

  // Frenzy: 300 cost, 16 golden bubbles, 2x dmg, 5 coins each = 80 coins total (net cost 220)
  const { session: fr } = createSessionWithMonster('octo', { hp: 1000, coins: 300 });
  u = fr.useItem('frenzy');
  assert.equal(u.effect, 'item-frenzy');
  assert.equal(u.snapshot.coins, 0);
  assert.equal(u.snapshot.boardKind, 'frenzy');
  assert.equal(u.snapshot.remainingTargets, 16);
  assert.equal(u.snapshot.bubbles.filter((b) => b.inked).length, 0);

  for (let i = 0; i < 16; i += 1) {
    u = fr.select(i);
    assert.equal(u.snapshot.lastCoinDelta, FRENZY_COINS_PER_BUBBLE);
    assert.equal(u.snapshot.lastDamage, pointsForCombo(i + 1) * 2);
  }
  assert.equal(fr.coins, 16 * FRENZY_COINS_PER_BUBBLE);
  assert.equal(fr.coins, 80); // 80 < 300, impossible to infinite loop
  assert.equal(fr.phase, 'refilling');
});

test('vortex 在 hermit 身上优先碎壳、在 narwhal 身上立即极光贯通', () => {
  const { session: hs } = createSessionWithMonster('hermit', { hp: 400, coins: 200 });
  const u1 = hs.useItem('vortex');
  assert.equal(u1.snapshot.monsterShield, 0);
  assert.equal(u1.snapshot.lastTraitEvent.code, 'shell-shatter');

  const { session: ns } = createSessionWithMonster('narwhal', { hp: 500, coins: 200, bounty: 15 });
  const u2 = ns.useItem('vortex');
  assert.equal(u2.snapshot.duel.active, false);
  assert.equal(u2.snapshot.lastBountyRecovered, 15);
  assert.equal(u2.snapshot.lastTraitEvent.code, 'aurora-pierce');
});
