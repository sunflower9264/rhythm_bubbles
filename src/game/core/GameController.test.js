import assert from 'node:assert/strict';
import test from 'node:test';
import { BEST_SCORE_KEY, GameController } from './GameController.js';
import { BOARD_REFILL_MS } from './GameSession.js';

const fixedRandom = () => 0;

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

function installLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const writes = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => {
        writes.push([key, String(value)]);
        store.set(key, String(value));
      },
    },
  });
  return {
    store,
    writes,
    restore() {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
      else delete globalThis.localStorage;
    },
  };
}

test('subscribe 立即回调 idle 快照，之后每次 commit 推送 update', () => {
  const storage = installLocalStorage();
  try {
    const controller = new GameController(fixedRandom);
    const updates = [];
    const unsubscribe = controller.subscribe((update) => updates.push(update));

    assert.equal(updates.length, 1);
    assert.equal(updates[0].effect, 'none');
    assert.equal(updates[0].effectIndex, undefined);
    assert.equal(updates[0].snapshot.phase, 'idle');
    assert.deepEqual(Object.keys(updates[0]).sort(), ['effect', 'snapshot']);

    controller.start();
    assert.equal(updates.length, 2);
    assert.equal(updates[1].effect, 'start');
    assert.equal(updates[1].snapshot.phase, 'playing');
    assert.deepEqual(updates[1].snapshot, controller.getSnapshot());

    const [target] = targetIndices(updates[1].snapshot);
    controller.select(target);
    assert.equal(updates.length, 3);
    assert.equal(updates[2].effect, 'correct');
    assert.equal(updates[2].snapshot.score, 10);

    controller.restart();
    assert.equal(updates.length, 4);
    assert.equal(updates[3].effect, 'start');
    assert.equal(updates[3].snapshot.score, 0);
    assert.equal(updates[3].snapshot.phase, 'playing');

    unsubscribe();
    controller.select(target);
    assert.equal(updates.length, 4);
  } finally {
    storage.restore();
  }
});

test('最佳分从本地存储读取，旧值或损坏值保证为有限数字', () => {
  const cases = [
    ['450', 450],
    ['0', 0],
    [null, 0],
    ['"450"', 0],
    ['null', 0],
    ['not-json', 0],
    ['-12', 0],
    ['1e999', 0],
  ];

  for (const [raw, expected] of cases) {
    const storage = installLocalStorage(raw === null ? {} : { [BEST_SCORE_KEY]: raw });
    try {
      const bestScore = new GameController(fixedRandom).getBestScore();
      assert.equal(bestScore, expected, `raw ${String(raw)}`);
      assert.ok(Number.isFinite(bestScore));
    } finally {
      storage.restore();
    }
  }
});

test('最佳分只在分数更高时更新并写入存储', () => {
  const storage = installLocalStorage();
  try {
    const controller = new GameController(fixedRandom);
    controller.start();
    const snapshot = controller.getSnapshot();
    const targets = targetIndices(snapshot);
    const wrong = wrongIndices(snapshot)[0];

    controller.select(targets[0]);
    assert.equal(controller.getSnapshot().score, 10);
    assert.equal(controller.getBestScore(), 10);
    assert.deepEqual(storage.writes, [[BEST_SCORE_KEY, '10']]);

    controller.select(wrong);
    assert.equal(controller.getSnapshot().score, 0);
    assert.equal(controller.getBestScore(), 10);
    assert.equal(storage.writes.length, 1);

    controller.select(targets[1]);
    assert.equal(controller.getSnapshot().score, 10);
    assert.equal(controller.getBestScore(), 10);
    assert.equal(storage.writes.length, 1);

    controller.select(targets[2]);
    assert.equal(controller.getSnapshot().score, 21);
    assert.equal(controller.getBestScore(), 21);
    assert.deepEqual(storage.writes, [[BEST_SCORE_KEY, '10'], [BEST_SCORE_KEY, '21']]);

    controller.restart();
    assert.equal(controller.getSnapshot().score, 0);
    assert.equal(controller.getBestScore(), 21);
    assert.equal(storage.writes.length, 2);
  } finally {
    storage.restore();
  }
});

test('另一标签页写入更高最佳分后，本标签页不会用低分覆盖', () => {
  const storage = installLocalStorage();
  try {
    const controller = new GameController(fixedRandom);
    controller.start();
    storage.store.set(BEST_SCORE_KEY, '141');
    const [target] = targetIndices(controller.getSnapshot());
    controller.select(target);
    assert.equal(controller.getSnapshot().score, 10);
    assert.equal(controller.getBestScore(), 141);
    assert.equal(storage.writes.length, 0);
    assert.equal(JSON.parse(storage.store.get(BEST_SCORE_KEY)), 141);
  } finally {
    storage.restore();
  }
});

test('已保存的更高最佳分不会被较低分数覆盖', () => {
  const storage = installLocalStorage({ [BEST_SCORE_KEY]: '100' });
  try {
    const controller = new GameController(fixedRandom);
    assert.equal(controller.getBestScore(), 100);
    controller.start();

    for (let click = 0; click < 7; click += 1) {
      if (controller.getSnapshot().phase === 'refilling') {
        controller.tick(BOARD_REFILL_MS, true);
      }
      const [target] = targetIndices(controller.getSnapshot());
      controller.select(target);
    }

    assert.equal(controller.getSnapshot().score, 141);
    assert.equal(controller.getBestScore(), 141);
    assert.deepEqual(storage.writes, [[BEST_SCORE_KEY, '141']]);
  } finally {
    storage.restore();
  }
});

test('点击效果触发对应震动模式', () => {
  const storage = installLocalStorage();
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const calls = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      vibrate: (pattern) => {
        calls.push(pattern);
        return true;
      },
    },
  });

  try {
    const controller = new GameController(fixedRandom);
    controller.start();
    assert.deepEqual(calls, []);

    controller.select(wrongIndices(controller.getSnapshot())[0]);
    assert.deepEqual(calls, [], '失误不应触发震动');

    controller.select(targetIndices(controller.getSnapshot())[0]);
    controller.select(targetIndices(controller.getSnapshot())[0]);
    controller.select(targetIndices(controller.getSnapshot())[0]);
    controller.select(targetIndices(controller.getSnapshot())[0]);
    assert.deepEqual(calls, [8, 8, 8, 12], '连续正确点击后清盘');

    controller.tick(BOARD_REFILL_MS, true);
    assert.equal(controller.getSnapshot().phase, 'playing');
    controller.select(targetIndices(controller.getSnapshot())[0]);
    controller.select(targetIndices(controller.getSnapshot())[0]);
    controller.select(targetIndices(controller.getSnapshot())[0]);
    assert.deepEqual(calls, [8, 8, 8, 12, 8, 8, [16, 12, 24]], '击败怪物触发击败震动');
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
    storage.restore();
  }
});

test('navigator.vibrate 不存在或抛错时不报错', () => {
  const storage = installLocalStorage();
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    const controller = new GameController(fixedRandom);
    assert.doesNotThrow(() => {
      controller.start();
      controller.select(wrongIndices(controller.getSnapshot())[0]);
      controller.select(targetIndices(controller.getSnapshot())[0]);
    });
    assert.equal(controller.getSnapshot().score, 10);

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        vibrate: () => {
          throw new Error('vibration blocked');
        },
      },
    });
    const updates = [];
    controller.subscribe((update) => updates.push(update));
    const before = updates.length;
    assert.doesNotThrow(() => controller.select(targetIndices(controller.getSnapshot())[0]));
    assert.equal(updates.length, before + 1);
    assert.equal(updates.at(-1).effect, 'correct');
    assert.equal(controller.getSnapshot().score, 21);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
    storage.restore();
  }
});

test('tick 只在 refilling 阶段按 100ms 节流推进，flush 提交且 416ms 尚未换盘', () => {
  const storage = installLocalStorage();
  try {
    const controller = new GameController(fixedRandom);
    const updates = [];
    controller.subscribe((update) => updates.push(update));
    assert.equal(updates.length, 1);
    controller.start();
    assert.equal(updates.length, 2);

    controller.tick(500);
    assert.equal(updates.length, 2);
    assert.equal(controller.getSnapshot().phase, 'playing');
    assert.equal(controller.getSnapshot().board, 1);
    assert.equal(controller.getSnapshot().refillElapsedMs, 0);

    controller.tick(500, true);
    assert.equal(updates.length, 3);
    assert.equal(updates[2].effect, 'none');
    assert.equal(controller.getSnapshot().phase, 'playing');
    assert.equal(controller.getSnapshot().board, 1);

    for (const index of targetIndices(controller.getSnapshot())) {
      controller.select(index);
    }
    assert.equal(updates.length, 7);
    assert.equal(updates[6].effect, 'board-clear');
    assert.equal(controller.getSnapshot().phase, 'refilling');

    controller.tick(99);
    assert.equal(updates.length, 7);
    assert.equal(controller.getSnapshot().refillElapsedMs, 0);

    controller.tick(1);
    assert.equal(updates.length, 8);
    assert.equal(updates[7].effect, 'none');
    assert.equal(controller.getSnapshot().refillElapsedMs, 100);
    assert.equal(controller.getSnapshot().phase, 'refilling');

    controller.tick(316);
    assert.equal(updates.length, 9);
    assert.equal(updates[8].effect, 'none');
    assert.equal(controller.getSnapshot().refillElapsedMs, 416);
    assert.equal(controller.getSnapshot().phase, 'refilling');
    assert.equal(controller.getSnapshot().board, 1);

    controller.tick(4, true);
    assert.equal(updates.length, 10);
    assert.equal(updates[9].effect, 'next-board');
    assert.equal(controller.getSnapshot().phase, 'playing');
    assert.equal(controller.getSnapshot().board, 2);
    assert.equal(controller.getSnapshot().refillElapsedMs, 0);

    for (const index of targetIndices(controller.getSnapshot())) {
      controller.select(index);
    }
    assert.equal(controller.getSnapshot().phase, 'refilling');
    const beforeFlush = updates.length;
    controller.tick(50, true);
    assert.equal(updates.length, beforeFlush + 1);
    assert.equal(updates.at(-1).effect, 'none');
    assert.equal(controller.getSnapshot().refillElapsedMs, 50);
    assert.equal(controller.getSnapshot().phase, 'refilling');

    controller.tick(99);
    assert.equal(updates.length, beforeFlush + 1);
    assert.equal(controller.getSnapshot().refillElapsedMs, 50);
    controller.tick(1);
    assert.equal(updates.length, beforeFlush + 2);
    assert.equal(controller.getSnapshot().refillElapsedMs, 150);
    assert.equal(controller.getSnapshot().phase, 'refilling');
  } finally {
    storage.restore();
  }
});
