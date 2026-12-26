import assert from 'node:assert/strict';
import test from 'node:test';
import { GameController } from './GameController.js';
import { BOARD_REFILL_MS, DUEL_WINDOW_MS } from './GameSession.js';
import { getMonster } from './enemies.js';
import { CLAM_STAGGER_MS, PUFFER_CYCLE_MS } from './monsterTraits.js';

const fixedRandom = () => 0;

function installGlobal(name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  return {
    restore() {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    },
  };
}

test('GameController 不再暴露 bestScore/BEST_SCORE_KEY，subscribe 推送 coins 与完整快照', () => {
  const controller = new GameController(fixedRandom);
  assert.equal('getBestScore' in controller, false);
  assert.equal('bestScore' in controller, false);

  const updates = [];
  const unsubscribe = controller.subscribe((update) => updates.push(update));
  assert.equal(updates.length, 1);
  assert.equal(updates[0].snapshot.phase, 'idle');
  assert.equal(updates[0].snapshot.coins, 0);
  assert.equal('score' in updates[0].snapshot, false);

  controller.start();
  assert.equal(updates.length, 2);
  assert.equal(updates[1].effect, 'start');
  assert.equal(updates[1].snapshot.phase, 'playing');

  const firstTarget = updates[1].snapshot.visibleTargetIndices[0];
  controller.select(firstTarget);
  assert.equal(controller.getSnapshot().coins, 10);

  controller.restart();
  assert.equal(controller.getSnapshot().coins, 0);

  unsubscribe();
  const count = updates.length;
  controller.select(controller.getSnapshot().visibleTargetIndices[0]);
  assert.equal(updates.length, count);
});

test('正反馈与道具触发震动，失误与怪物失控/逃脱不震动', () => {
  const calls = [];
  const nav = installGlobal('navigator', {
    vibrate: (pattern) => {
      calls.push(pattern);
      return true;
    },
  });

  try {
    const controller = new GameController(fixedRandom);
    controller.start();

    // Mistake -> no vibration
    const wrong = controller.getSnapshot().bubbles.find((b) => !b.isTarget).index;
    controller.select(wrong);
    assert.deepEqual(calls, []);

    // Octo ink-wipe -> [6]
    controller.session.monster = getMonster('octo');
    controller.session.loadBoard({ frenzy: false });
    const inked = controller.getSnapshot().bubbles.find((b) => b.inked);
    controller.wipeInk(inked.index);
    assert.equal(calls.at(-1), 6);

    // Items -> positive haptics
    controller.session.coins = 1000;
    controller.session.monsterHp = 1000;
    controller.useItem('freeze');
    assert.deepEqual(calls.at(-1), [10, 12]);
    controller.useItem('rainbow');
    assert.deepEqual(calls.at(-1), [10, 8, 14]);
    controller.useItem('frenzy');
    assert.deepEqual(calls.at(-1), [16, 10, 20]);
    controller.useItem('vortex');
    assert.deepEqual(calls.at(-1), [12, 8, 18]);

    // Puffer over-inflate -> NO vibration
    controller.tick(BOARD_REFILL_MS, true);
    controller.session.activeBuffs.freezeMs = 0;
    controller.session.monster = getMonster('puffer');
    controller.session.loadBoard({ frenzy: false });
    const beforeOver = calls.length;
    controller.tick(PUFFER_CYCLE_MS, true);
    assert.equal(calls.length, beforeOver);

    // Clam pry -> 6
    controller.session.monster = getMonster('clam');
    controller.session.loadBoard({ frenzy: false });
    const clam1 = controller.getSnapshot().bubbles.find((b) => b.kind === 'clam' && b.traitState.cycleMs === CLAM_STAGGER_MS);
    controller.tick(300, true);
    controller.select(clam1.index);
    assert.equal(calls.at(-1), 6);

    // Narwhal core-hit -> [8, 12], timeout -> no vibration
    controller.session.monster = getMonster('narwhal');
    controller.session.monsterHp = 300;
    controller.session.loadBoard({ frenzy: false });
    const coreIdx = controller.getSnapshot().duel.bubbleIndex;
    controller.select(coreIdx);
    assert.deepEqual(calls.at(-1), [8, 12]);

    const beforeTimeout = calls.length;
    controller.tick(DUEL_WINDOW_MS, true);
    assert.equal(calls.length, beforeTimeout);
  } finally {
    nav.restore();
  }
});

test('prefersReducedMotion 抑制震动，navigator.vibrate 缺失或抛错不影响流程', () => {
  const calls = [];
  const nav = installGlobal('navigator', {
    vibrate: (pattern) => {
      calls.push(pattern);
      return true;
    },
  });
  const win = installGlobal('window', {
    matchMedia: (query) => ({ matches: query === '(prefers-reduced-motion: reduce)' }),
  });

  try {
    const controller = new GameController(fixedRandom);
    controller.start();
    controller.session.coins = 500;
    controller.useItem('freeze');
    controller.useItem('vortex');
    assert.deepEqual(calls, []);
  } finally {
    win.restore();
    nav.restore();
  }

  const navThrow = installGlobal('navigator', {
    vibrate: () => {
      throw new Error('blocked');
    },
  });
  try {
    const controller = new GameController(fixedRandom);
    controller.start();
    assert.doesNotThrow(() => controller.select(controller.getSnapshot().visibleTargetIndices[0]));
    assert.equal(controller.getSnapshot().coins, 10);
  } finally {
    navThrow.restore();
  }
});

test('tick 节流并在 buff/冷却/换盘到期边界立即 flush', () => {
  const controller = new GameController(fixedRandom);
  const updates = [];
  controller.subscribe((update) => updates.push(update));
  controller.start();
  controller.session.monster = getMonster('octo'); // no passive timer
  controller.session.loadBoard({ frenzy: false });
  const baseline = updates.length;

  // Idle timer -> zero pushes
  controller.tick(500);
  assert.equal(updates.length, baseline);

  // Use freeze (cooldown 400, buff 6000)
  controller.session.coins = 200;
  controller.useItem('freeze');
  const afterFreeze = updates.length;

  controller.tick(50);
  assert.equal(updates.length, afterFreeze);
  controller.tick(50);
  assert.equal(updates.length, afterFreeze + 1);
  assert.equal(controller.getSnapshot().itemCooldowns.freeze, 300);

  // Refill exact boundary
  controller.useItem('vortex');
  // vortex cost 120 > coins 50 so give coins first
  controller.session.coins = 200;
  controller.useItem('vortex');
  assert.equal(controller.getSnapshot().phase, 'refilling');
  const atRefill = updates.length;
  controller.tick(200);
  assert.equal(updates.length, atRefill + 1);
  assert.equal(controller.getSnapshot().phase, 'refilling');
  controller.tick(80);
  assert.equal(updates.at(-1).effect, 'next-board');
  assert.equal(controller.getSnapshot().phase, 'playing');
});
