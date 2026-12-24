import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASE_POINTS,
  BOARD_REFILL_MS,
  COMBO_BONUS_CAP,
  DEFEAT_BONUS,
  GameSession,
  MISTAKE_PENALTY,
} from './GameSession.js';
import { getMonster, getMonsterMaxHp, MONSTERS, pickNextMonster } from './enemies.js';
import { BOARD_COLS, BOARD_ROWS, createLevelConfig, createSeededRandom } from './level.js';

const fixedRandom = () => 0;

const SNAPSHOT_KEYS = [
  'phase',
  'score',
  'combo',
  'defeatedMonsters',
  'monsterIndex',
  'monsterId',
  'monsterName',
  'monsterTexture',
  'monsterHp',
  'monsterMaxHp',
  'rows',
  'cols',
  'bubbles',
  'visibleTargetIndices',
  'remainingTargets',
  'targetCount',
  'board',
  'lastSelectedIndex',
  'lastScoreDelta',
  'lastDamage',
  'lastDefeatBonus',
  'lastDefeated',
  'refillElapsedMs',
  'refillDurationMs',
].sort();

function targetIndices(snapshot) {
  return snapshot.bubbles
    .filter((bubble) => bubble.isTarget && !bubble.cleared)
    .map((bubble) => bubble.index);
}

function wrongIndices(snapshot) {
  return snapshot.bubbles
    .filter((bubble) => !bubble.isTarget && !bubble.cleared)
    .map((bubble) => bubble.index);
}

function clickNextTarget(session) {
  let snapshot = session.getSnapshot();
  if (snapshot.phase === 'refilling') snapshot = session.advanceTime(BOARD_REFILL_MS).snapshot;
  const [nextTarget] = targetIndices(snapshot);
  assert.notEqual(nextTarget, undefined);
  return session.select(nextTarget);
}

function defeatNextMonster(session) {
  for (let guard = 0; guard < 200; guard += 1) {
    const update = clickNextTarget(session);
    if (update.effect === 'monster-defeated') return update;
  }
  throw new Error('monster was not defeated');
}

test('初始为 idle 且快照字段完整，常量符合契约', () => {
  const snapshot = new GameSession(fixedRandom).getSnapshot();

  assert.deepEqual(Object.keys(snapshot).sort(), SNAPSHOT_KEYS);
  assert.equal(snapshot.phase, 'idle');
  assert.equal(snapshot.score, 0);
  assert.equal(snapshot.combo, 0);
  assert.equal(snapshot.defeatedMonsters, 0);
  assert.equal(snapshot.monsterIndex, 1);
  assert.equal(snapshot.rows, 0);
  assert.equal(snapshot.cols, 0);
  assert.deepEqual(snapshot.bubbles, []);
  assert.deepEqual(snapshot.visibleTargetIndices, []);
  assert.equal(snapshot.remainingTargets, 0);
  assert.equal(snapshot.targetCount, 0);
  assert.equal(snapshot.board, 0);
  assert.equal(snapshot.lastSelectedIndex, null);
  assert.equal(snapshot.lastScoreDelta, 0);
  assert.equal(snapshot.lastDamage, 0);
  assert.equal(snapshot.lastDefeatBonus, 0);
  assert.equal(snapshot.lastDefeated, null);
  assert.equal(snapshot.refillElapsedMs, 0);
  assert.equal(snapshot.refillDurationMs, BOARD_REFILL_MS);
  assert.equal(snapshot.monsterId, getMonster(snapshot.monsterId).id);
  assert.ok(MONSTERS.some((monster) => monster.id === snapshot.monsterId));

  assert.equal(BOARD_REFILL_MS, 420);
  assert.equal(BASE_POINTS, 10);
  assert.equal(COMBO_BONUS_CAP, 10);
  assert.equal(MISTAKE_PENALTY, 10);
  assert.equal(DEFEAT_BONUS, 50);

  const session = new GameSession(fixedRandom);
  const beforeIdleClick = session.getSnapshot();
  const idleClick = session.select(0);
  assert.equal(idleClick.effect, 'none');
  assert.equal(idleClick.effectIndex, undefined);
  assert.deepEqual(idleClick.snapshot, beforeIdleClick);
  assert.deepEqual(session.advanceTime(BOARD_REFILL_MS).snapshot, beforeIdleClick);
});

test('start 直接进入 playing 并生成 4x4 盘面', () => {
  const session = new GameSession(fixedRandom);
  const update = session.start();
  const snapshot = update.snapshot;

  assert.equal(update.effect, 'start');
  assert.equal(snapshot.phase, 'playing');
  assert.equal(snapshot.score, 0);
  assert.equal(snapshot.combo, 0);
  assert.equal(snapshot.defeatedMonsters, 0);
  assert.equal(snapshot.monsterIndex, 1);
  assert.equal(snapshot.monsterHp, 80);
  assert.equal(snapshot.monsterMaxHp, 80);
  assert.equal(snapshot.monsterName, getMonster(snapshot.monsterId).name);
  assert.equal(snapshot.monsterTexture, getMonster(snapshot.monsterId).texture);
  assert.equal(snapshot.board, 1);
  assert.equal(snapshot.rows, BOARD_ROWS);
  assert.equal(snapshot.cols, BOARD_COLS);
  assert.equal(snapshot.bubbles.length, 16);
  assert.ok([4, 5].includes(snapshot.targetCount));
  assert.equal(snapshot.remainingTargets, snapshot.targetCount);
  assert.deepEqual(snapshot.visibleTargetIndices, targetIndices(snapshot));
  assert.equal(snapshot.lastSelectedIndex, null);
  assert.equal(snapshot.lastScoreDelta, 0);
  assert.equal(snapshot.lastDamage, 0);
  assert.equal(snapshot.lastDefeatBonus, 0);
  assert.equal(snapshot.lastDefeated, null);
  assert.equal(snapshot.refillElapsedMs, 0);
  assert.deepEqual(Object.keys(snapshot.bubbles[0]).sort(), ['cleared', 'col', 'index', 'isTarget', 'row']);
  snapshot.bubbles.forEach((bubble, index) => {
    assert.equal(bubble.index, index);
    assert.equal(bubble.row, Math.floor(index / BOARD_COLS));
    assert.equal(bubble.col, index % BOARD_COLS);
    assert.equal(bubble.cleared, false);
  });
});

test('正确点击按连击公式加分并造成等量伤害', () => {
  const session = new GameSession(fixedRandom);
  const started = session.start();
  assert.equal(started.snapshot.targetCount, 4);
  const [first, second, third, fourth] = targetIndices(started.snapshot);

  let update = session.select(first);
  assert.equal(update.effect, 'correct');
  assert.equal(update.effectIndex, first);
  assert.equal(update.snapshot.score, 10);
  assert.equal(update.snapshot.combo, 1);
  assert.equal(update.snapshot.monsterHp, 70);
  assert.equal(update.snapshot.lastSelectedIndex, first);
  assert.equal(update.snapshot.lastScoreDelta, 10);
  assert.equal(update.snapshot.lastDamage, 10);
  assert.equal(update.snapshot.lastDefeatBonus, 0);
  assert.equal(update.snapshot.lastDefeated, null);
  assert.equal(update.snapshot.remainingTargets, 3);
  assert.equal(update.snapshot.bubbles[first].cleared, true);
  assert.equal(update.snapshot.visibleTargetIndices.includes(first), false);

  update = session.select(second);
  assert.equal(update.effect, 'correct');
  assert.equal(update.snapshot.score, 21);
  assert.equal(update.snapshot.combo, 2);
  assert.equal(update.snapshot.monsterHp, 59);
  assert.equal(update.snapshot.lastScoreDelta, 11);
  assert.equal(update.snapshot.lastDamage, 11);

  update = session.select(third);
  assert.equal(update.effect, 'correct');
  assert.equal(update.snapshot.score, 33);
  assert.equal(update.snapshot.combo, 3);
  assert.equal(update.snapshot.monsterHp, 47);
  assert.equal(update.snapshot.lastScoreDelta, 12);
  assert.equal(update.snapshot.lastDamage, 12);
  assert.equal(update.snapshot.remainingTargets, 1);

  update = session.select(fourth);
  assert.equal(update.effect, 'board-clear');
  assert.equal(update.effectIndex, fourth);
  assert.equal(update.snapshot.score, 46);
  assert.equal(update.snapshot.combo, 4);
  assert.equal(update.snapshot.monsterHp, 34);
  assert.equal(update.snapshot.lastScoreDelta, 13);
  assert.equal(update.snapshot.lastDamage, 13);
  assert.equal(update.snapshot.phase, 'refilling');
  assert.equal(update.snapshot.remainingTargets, 0);
  assert.deepEqual(update.snapshot.visibleTargetIndices, []);
});

test('连击加分逐次递增并在 20 分封顶', () => {
  const session = new GameSession(fixedRandom);
  session.start();
  const expectedDeltas = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 20, 20];

  for (let click = 1; click <= expectedDeltas.length; click += 1) {
    const update = clickNextTarget(session);
    const expectedDelta = expectedDeltas[click - 1];
    assert.equal(update.snapshot.combo, click, `combo at click ${click}`);
    assert.equal(
      update.snapshot.lastScoreDelta,
      BASE_POINTS + Math.min(update.snapshot.combo - 1, COMBO_BONUS_CAP),
      `delta at click ${click}`,
    );
    assert.equal(update.snapshot.lastScoreDelta, expectedDelta, `delta value at click ${click}`);
    assert.equal(update.snapshot.lastDamage, expectedDelta, `damage at click ${click}`);
    assert.ok(Number.isInteger(update.snapshot.score) && update.snapshot.score >= 0);
  }
});

test('连击只在点错时清零，时间推进、换盘和击败怪物都不清零', () => {
  const session = new GameSession(fixedRandom);
  let update = session.start();

  update = session.select(targetIndices(update.snapshot)[0]);
  assert.equal(update.snapshot.combo, 1);
  update = session.advanceTime(60000);
  assert.equal(update.effect, 'none');
  assert.equal(update.snapshot.combo, 1);
  assert.equal(update.snapshot.phase, 'playing');
  assert.equal(update.snapshot.board, 1);

  for (const index of targetIndices(update.snapshot)) {
    update = session.select(index);
  }
  assert.equal(update.effect, 'board-clear');
  assert.equal(update.snapshot.combo, 4);

  update = session.advanceTime(BOARD_REFILL_MS);
  assert.equal(update.effect, 'next-board');
  assert.equal(update.snapshot.combo, 4);
  assert.equal(update.snapshot.board, 2);

  while (update.effect !== 'monster-defeated') {
    update = clickNextTarget(session);
  }
  assert.equal(update.snapshot.combo, 7);
  assert.equal(update.snapshot.lastDefeated.id, 'jelly');

  while (session.getSnapshot().phase === 'playing') {
    update = session.select(targetIndices(update.snapshot)[0]);
  }
  assert.equal(update.effect, 'board-clear');
  assert.equal(update.snapshot.combo, 8);

  update = session.advanceTime(BOARD_REFILL_MS);
  assert.equal(update.effect, 'next-board');
  assert.equal(update.snapshot.combo, 8);

  const wrong = wrongIndices(update.snapshot)[0];
  update = session.select(wrong);
  assert.equal(update.effect, 'mistake');
  assert.equal(update.snapshot.combo, 0);

  update = session.select(targetIndices(update.snapshot)[0]);
  assert.equal(update.snapshot.combo, 1);
});

test('点错 0 分时不显示假扣分且清空连击、不清除泡泡', () => {
  const session = new GameSession(fixedRandom);
  const started = session.start();
  session.combo = 4;
  const wrong = wrongIndices(started.snapshot)[0];
  const monsterHpBefore = started.snapshot.monsterHp;

  const update = session.select(wrong);
  assert.equal(update.effect, 'mistake');
  assert.equal(update.effectIndex, wrong);
  assert.equal(update.snapshot.score, 0);
  assert.equal(update.snapshot.combo, 0);
  assert.equal(update.snapshot.lastSelectedIndex, wrong);
  assert.equal(update.snapshot.lastScoreDelta, 0);
  assert.equal(update.snapshot.lastDamage, 0);
  assert.equal(update.snapshot.lastDefeatBonus, 0);
  assert.equal(update.snapshot.lastDefeated, null);
  assert.equal(update.snapshot.bubbles[wrong].cleared, false);
  assert.equal(update.snapshot.monsterHp, monsterHpBefore);
  assert.equal(update.snapshot.remainingTargets, started.snapshot.remainingTargets);
});

test('点错扣 10 分；7 分时只扣 7 分；超过 10 分也只扣 10 分', () => {
  const tenPointSession = new GameSession(fixedRandom);
  let update = tenPointSession.start();
  const [firstTarget] = targetIndices(update.snapshot);
  update = tenPointSession.select(firstTarget);
  assert.equal(update.snapshot.score, 10);
  const wrong = wrongIndices(update.snapshot)[0];
  update = tenPointSession.select(wrong);
  assert.equal(update.effect, 'mistake');
  assert.equal(update.snapshot.score, 0);
  assert.equal(update.snapshot.lastScoreDelta, -10);
  assert.equal(update.snapshot.combo, 0);
  assert.equal(update.snapshot.monsterHp, 70);
  assert.equal(update.snapshot.bubbles[wrong].cleared, false);
  assert.ok(Number.isInteger(update.snapshot.score) && update.snapshot.score >= 0);

  const sevenPointSession = new GameSession(fixedRandom);
  update = sevenPointSession.start();
  sevenPointSession.score = 7;
  sevenPointSession.combo = 5;
  update = sevenPointSession.select(wrongIndices(update.snapshot)[0]);
  assert.equal(update.effect, 'mistake');
  assert.equal(update.snapshot.score, 0);
  assert.equal(update.snapshot.lastScoreDelta, -7);
  assert.equal(update.snapshot.combo, 0);
  assert.equal(update.snapshot.lastDamage, 0);
  assert.equal(update.snapshot.lastDefeatBonus, 0);
  assert.equal(update.snapshot.lastDefeated, null);

  const richSession = new GameSession(fixedRandom);
  update = richSession.start();
  richSession.score = 25;
  update = richSession.select(wrongIndices(update.snapshot)[0]);
  assert.equal(update.snapshot.score, 15);
  assert.equal(update.snapshot.lastScoreDelta, -10);
});

test('无效点击、负数下标和已清除泡泡返回 none 且不改变状态', () => {
  const session = new GameSession(fixedRandom);
  let update = session.start();
  const [first] = targetIndices(update.snapshot);

  for (const invalidIndex of [-1, 16, 1.5, NaN, undefined, null, '0']) {
    const before = session.getSnapshot();
    const invalid = session.select(invalidIndex);
    assert.equal(invalid.effect, 'none', `index ${String(invalidIndex)}`);
    assert.equal(invalid.effectIndex, undefined);
    assert.deepEqual(invalid.snapshot, before);
  }

  update = session.select(first);
  assert.equal(update.effect, 'correct');
  assert.equal(update.snapshot.score, 10);
  assert.equal(update.snapshot.combo, 1);
  assert.equal(update.snapshot.lastScoreDelta, 10);

  const repeat = session.select(first);
  assert.equal(repeat.effect, 'none');
  assert.equal(repeat.effectIndex, undefined);
  assert.equal(repeat.snapshot.score, 10);
  assert.equal(repeat.snapshot.combo, 1);
  assert.equal(repeat.snapshot.monsterHp, 70);
  assert.equal(repeat.snapshot.lastScoreDelta, 10);
  assert.equal(repeat.snapshot.bubbles[first].cleared, true);

  assert.equal(session.advanceTime(-100).effect, 'none');
});

test('目标泡泡可按任意顺序点击，重复点击已清除泡泡无效', () => {
  const session = new GameSession(fixedRandom);
  const started = session.start();
  const targets = targetIndices(started.snapshot);
  assert.equal(targets.length, 4);

  let update = session.select(targets[2]);
  assert.equal(update.effect, 'correct');
  assert.equal(update.snapshot.bubbles[targets[2]].cleared, true);
  assert.equal(update.snapshot.score, 10);

  update = session.select(targets[2]);
  assert.equal(update.effect, 'none');
  assert.equal(update.snapshot.score, 10);
  assert.equal(update.snapshot.combo, 1);

  update = session.select(targets[0]);
  assert.equal(update.effect, 'correct');
  assert.equal(update.snapshot.score, 21);
  assert.equal(update.snapshot.combo, 2);

  update = session.select(targets[1]);
  assert.equal(update.effect, 'correct');
  assert.equal(update.snapshot.score, 33);
  assert.equal(update.snapshot.combo, 3);

  update = session.select(targets[3]);
  assert.equal(update.effect, 'board-clear');
  assert.equal(update.snapshot.score, 46);
  assert.equal(update.snapshot.combo, 4);
  assert.equal(update.snapshot.phase, 'refilling');
});

test('refilling 期间忽略点击与负时间，416ms 未满 420ms，满后换新盘面并保留连击', () => {
  const session = new GameSession(fixedRandom);
  let update = session.start();
  for (const index of targetIndices(update.snapshot)) {
    update = session.select(index);
  }
  assert.equal(update.effect, 'board-clear');
  assert.equal(update.snapshot.phase, 'refilling');
  assert.equal(update.snapshot.board, 1);
  assert.equal(update.snapshot.combo, 4);
  assert.equal(update.snapshot.score, 46);
  assert.equal(update.snapshot.refillElapsedMs, 0);
  const lastSelectedOnClear = update.snapshot.lastSelectedIndex;

  for (const index of [0, 1, 2, 3, -1, 99]) {
    const ignored = session.select(index);
    assert.equal(ignored.effect, 'none');
    assert.equal(ignored.effectIndex, undefined);
    assert.equal(ignored.snapshot.phase, 'refilling');
    assert.equal(ignored.snapshot.board, 1);
    assert.equal(ignored.snapshot.score, 46);
    assert.equal(ignored.snapshot.combo, 4);
    assert.equal(ignored.snapshot.refillElapsedMs, 0);
  }

  update = session.advanceTime(-50);
  assert.equal(update.effect, 'none');
  assert.equal(update.snapshot.phase, 'refilling');
  assert.equal(update.snapshot.refillElapsedMs, 0);

  update = session.advanceTime(416);
  assert.equal(update.effect, 'none');
  assert.equal(update.snapshot.phase, 'refilling');
  assert.equal(update.snapshot.refillElapsedMs, 416);
  assert.equal(update.snapshot.board, 1);
  assert.equal(update.snapshot.lastSelectedIndex, lastSelectedOnClear);
  assert.equal(update.snapshot.bubbles.length, 16);

  update = session.advanceTime(3);
  assert.equal(update.effect, 'none');
  assert.equal(update.snapshot.phase, 'refilling');
  assert.equal(update.snapshot.refillElapsedMs, 419);
  assert.equal(update.snapshot.board, 1);

  update = session.advanceTime(1);
  assert.equal(update.effect, 'next-board');
  assert.equal(update.snapshot.phase, 'playing');
  assert.equal(update.snapshot.board, 2);
  assert.equal(update.snapshot.refillElapsedMs, 0);
  assert.equal(update.snapshot.lastSelectedIndex, null);
  assert.equal(update.snapshot.combo, 4);
  assert.equal(update.snapshot.score, 46);
  assert.equal(update.snapshot.bubbles.length, 16);
  assert.equal(update.snapshot.bubbles.every((bubble) => !bubble.cleared), true);
  assert.deepEqual(update.snapshot.visibleTargetIndices, targetIndices(update.snapshot));

  const exactSession = new GameSession(fixedRandom);
  let exact = exactSession.start();
  for (const index of targetIndices(exact.snapshot)) {
    exact = exactSession.select(index);
  }
  assert.equal(exact.snapshot.phase, 'refilling');
  const afterExact = exactSession.advanceTime(BOARD_REFILL_MS);
  assert.equal(afterExact.effect, 'next-board');
  assert.equal(afterExact.snapshot.board, 2);
  assert.equal(afterExact.snapshot.phase, 'playing');
});

test('击败怪物立刻结算 50 分奖励并换成下一只满血怪物，未清盘时保留当前盘面', () => {
  const session = new GameSession(fixedRandom);
  let update = session.start();

  for (let click = 0; click < 6; click += 1) {
    update = clickNextTarget(session);
  }
  assert.equal(update.snapshot.combo, 6);
  assert.equal(update.snapshot.score, 75);
  assert.equal(update.snapshot.monsterHp, 5);
  assert.equal(update.snapshot.phase, 'playing');
  assert.equal(update.snapshot.board, 2);
  const boardBeforeDefeat = update.snapshot;
  const [target] = targetIndices(boardBeforeDefeat);

  update = session.select(target);
  assert.equal(update.effect, 'monster-defeated');
  assert.equal(update.effectIndex, target);
  const snapshot = update.snapshot;
  assert.equal(snapshot.phase, 'playing');
  assert.equal(snapshot.board, boardBeforeDefeat.board);
  assert.equal(snapshot.remainingTargets, boardBeforeDefeat.remainingTargets - 1);
  assert.equal(snapshot.score, 75 + 16 + DEFEAT_BONUS);
  assert.equal(snapshot.lastScoreDelta, 16);
  assert.equal(snapshot.lastDamage, 16);
  assert.equal(snapshot.lastDefeatBonus, 50);
  assert.deepEqual(snapshot.lastDefeated, {
    id: 'jelly',
    name: '紫莓果冻',
    texture: 'jelly-enemy',
    index: 1,
  });
  assert.equal(snapshot.monsterIndex, 2);
  assert.equal(snapshot.monsterId, 'angler');
  assert.notEqual(snapshot.monsterId, snapshot.lastDefeated.id);
  assert.equal(snapshot.monsterMaxHp, 105);
  assert.equal(snapshot.monsterHp, 105);
  assert.equal(snapshot.combo, 7);
  assert.equal(snapshot.defeatedMonsters, 1);
  assert.equal(snapshot.bubbles[target].cleared, true);

  const [nextTarget] = targetIndices(snapshot);
  update = session.select(nextTarget);
  assert.equal(update.effect, 'board-clear');
  assert.equal(update.snapshot.phase, 'refilling');
  assert.equal(update.snapshot.score, 158);
  assert.equal(update.snapshot.monsterHp, 88);
  assert.equal(update.snapshot.lastScoreDelta, 17);
  assert.equal(update.snapshot.lastDamage, 17);
  assert.equal(update.snapshot.lastDefeatBonus, 0);
  assert.equal(update.snapshot.lastDefeated, null);
});

test('击败怪物同时清空盘面时优先返回 monster-defeated 并进入 refilling', () => {
  const session = new GameSession(fixedRandom);
  let update = session.start();
  const targets = targetIndices(update.snapshot);

  update = session.select(targets[0]);
  update = session.select(targets[1]);
  assert.equal(update.snapshot.monsterHp, 59);
  assert.equal(update.snapshot.remainingTargets, 2);
  update = session.select(targets[2]);
  assert.equal(update.snapshot.monsterHp, 47);
  assert.equal(update.snapshot.remainingTargets, 1);

  session.monsterHp = 5;
  update = session.select(targets[3]);
  assert.equal(update.effect, 'monster-defeated');
  assert.equal(update.effectIndex, targets[3]);
  assert.equal(update.snapshot.phase, 'refilling');
  assert.equal(update.snapshot.board, 1);
  assert.equal(update.snapshot.remainingTargets, 0);
  assert.deepEqual(update.snapshot.visibleTargetIndices, []);
  assert.equal(update.snapshot.combo, 4);
  assert.equal(update.snapshot.score, 33 + 13 + DEFEAT_BONUS);
  assert.equal(update.snapshot.lastScoreDelta, 13);
  assert.equal(update.snapshot.lastDamage, 13);
  assert.equal(update.snapshot.lastDefeatBonus, 50);
  assert.equal(update.snapshot.lastDefeated.index, 1);
  assert.equal(update.snapshot.monsterIndex, 2);
  assert.equal(update.snapshot.monsterHp, 105);

  update = session.advanceTime(BOARD_REFILL_MS);
  assert.equal(update.effect, 'next-board');
  assert.equal(update.snapshot.board, 2);
  assert.equal(update.snapshot.phase, 'playing');
  assert.equal(update.snapshot.combo, 4);
});

test('怪物血量按序号递增并封顶 300，长局换怪始终满足公式', () => {
  assert.equal(getMonsterMaxHp(1), 80);
  assert.equal(getMonsterMaxHp(2), 105);
  assert.equal(getMonsterMaxHp(5), 180);
  assert.equal(getMonsterMaxHp(9), 280);
  assert.equal(getMonsterMaxHp(10), 300);
  assert.equal(getMonsterMaxHp(11), 300);
  assert.equal(getMonsterMaxHp(100), 300);

  const session = new GameSession(fixedRandom);
  session.start();
  let previousMonsterId = session.getSnapshot().monsterId;

  for (let defeatCount = 1; defeatCount <= 14; defeatCount += 1) {
    const update = defeatNextMonster(session);
    const snapshot = update.snapshot;
    assert.equal(snapshot.defeatedMonsters, defeatCount);
    assert.equal(snapshot.monsterIndex, defeatCount + 1);
    assert.equal(snapshot.monsterMaxHp, getMonsterMaxHp(defeatCount + 1));
    assert.equal(snapshot.monsterHp, snapshot.monsterMaxHp);
    assert.equal(snapshot.lastDefeated.index, defeatCount);
    assert.equal(snapshot.lastDefeated.id, previousMonsterId);
    assert.notEqual(snapshot.monsterId, snapshot.lastDefeated.id);
    assert.ok(snapshot.targetCount >= 4 && snapshot.targetCount <= 8);
    previousMonsterId = snapshot.monsterId;
  }

  const finalSnapshot = session.getSnapshot();
  assert.equal(finalSnapshot.monsterIndex, 15);
  assert.equal(finalSnapshot.monsterMaxHp, 300);
  assert.equal(finalSnapshot.monsterHp, 300);
});

test('pickNextMonster 排除上一只并均匀随机，首只不受限，找不到怪物时回退', () => {
  for (const previous of MONSTERS) {
    const random = createSeededRandom(12345);
    const counts = new Map();
    for (let sample = 0; sample < 400; sample += 1) {
      const monster = pickNextMonster(random, previous.id);
      assert.notEqual(monster.id, previous.id);
      assert.ok(MONSTERS.includes(monster));
      counts.set(monster.id, (counts.get(monster.id) ?? 0) + 1);
    }
    assert.equal(counts.size, MONSTERS.length - 1);
    for (const count of counts.values()) {
      assert.ok(count > 60 && count < 140, `count ${count}`);
    }
  }

  const firstMonsterIds = new Set();
  for (let seed = 1; seed <= 40; seed += 1) {
    firstMonsterIds.add(pickNextMonster(createSeededRandom(Math.imul(seed, 0x9e3779b1))).id);
  }
  assert.equal(firstMonsterIds.size, MONSTERS.length);
  assert.equal(pickNextMonster(() => 0).id, 'jelly');
  assert.equal(pickNextMonster(() => 0.999).id, 'puffer');
  assert.notEqual(pickNextMonster(() => 1, 'jelly').id, 'jelly');
  assert.notEqual(pickNextMonster(() => NaN, 'jelly').id, 'jelly');
  assert.equal(getMonster('missing').id, 'jelly');
  assert.equal(getMonster('manta').name, '星翼魔鬼鱼');
});

test('无限换怪过程中怪物不会连续重复且五只都会轮换到', () => {
  const session = new GameSession(createSeededRandom(7));
  const started = session.start();
  const seenIds = new Set([started.snapshot.monsterId]);
  let previousId = started.snapshot.monsterId;

  for (let defeat = 0; defeat < 15; defeat += 1) {
    const update = defeatNextMonster(session);
    assert.equal(update.snapshot.lastDefeated.id, previousId);
    assert.notEqual(update.snapshot.monsterId, previousId);
    assert.equal(update.snapshot.lastDefeated.index, defeat + 1);
    assert.equal(update.snapshot.defeatedMonsters, defeat + 1);
    assert.equal(update.snapshot.monsterIndex, defeat + 2);
    seenIds.add(update.snapshot.monsterId);
    previousId = update.snapshot.monsterId;
  }

  assert.equal(seenIds.size, MONSTERS.length);
});

test('目标数量随等级增长并封顶 8', () => {
  const at = (level, roll) => createLevelConfig(level, () => roll);

  assert.deepEqual(
    [[1, 3], [2, 3], [3, 4], [4, 4], [5, 5], [6, 5], [7, 6], [8, 6], [9, 7], [10, 7], [11, 7], [100, 7]]
      .map(([level]) => at(level, 0).targetCount),
    [4, 4, 5, 5, 6, 6, 7, 7, 7, 7, 7, 7],
  );
  for (const level of [1, 2, 3, 5, 9, 100]) {
    const low = at(level, 0);
    const high = at(level, 0.999);
    assert.equal(low.rows, BOARD_ROWS);
    assert.equal(low.cols, BOARD_COLS);
    assert.equal(low.level, level);
    assert.equal(high.targetCount, low.targetCount + 1);
    assert.ok(high.targetCount <= 8);
  }
});

test('restart 重置全部进度并回到第一只怪物', () => {
  const session = new GameSession(fixedRandom);
  const initial = session.start().snapshot;
  let update = clickNextTarget(session);
  update = clickNextTarget(session);
  update = clickNextTarget(session);
  update = session.advanceTime(BOARD_REFILL_MS);
  for (let click = 0; click < 4; click += 1) {
    update = clickNextTarget(session);
  }
  const wrong = wrongIndices(update.snapshot)[0];
  const mistake = session.select(wrong);
  assert.equal(mistake.effect, 'mistake');
  assert.equal(mistake.snapshot.score, 131);
  assert.equal(mistake.snapshot.combo, 0);

  const restarted = session.restart();
  assert.equal(restarted.effect, 'start');
  assert.deepEqual(restarted.snapshot, initial);
});
