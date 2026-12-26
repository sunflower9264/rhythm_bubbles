import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { AudioEngine } from '../audio/AudioEngine.js';
import { MONSTERS } from '../core/enemies.js';
import { GameController } from '../core/GameController.js';
import { createSeededRandom } from '../core/level.js';
import { BoardInput } from './BoardInput.js';
import { BoardView } from './BoardView.js';
import {
  CameraEffects,
  DropletEmitter,
  FrameClock,
  SpriteAnimator,
  TimerScheduler,
  TweenManager,
} from './effects.js';
import {
  BOARD_CENTER_Y, BOARD_PLAY_SIZE, BUBBLE_TEXTURES, POP_FRAMES, TextureAtlas, WIDTH,
} from './renderCatalog.js';
import {
  Sprite, TextSprite, VortexSpiralView,
  drawBoardBuffFrame, drawDuelOverlay, drawStreamRibbon, drawText, drawVortexSpiral,
} from './views.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PUBLIC_DIR = resolve(ROOT, 'public');
const SRC_DIR = resolve(ROOT, 'src');
const ART_DIR = resolve(PUBLIC_DIR, 'art');
const AUDIO_DIR = resolve(PUBLIC_DIR, 'audio');

const BGM_FILE = 'bubble-garden-groove-v2.wav';
const BGM_SHA256 = '9615b92cab4dbe27579e291ca8cf5a74f251176e26af8ff2d2bc1b271616bda8';

const EXPECTED_WAV_FILES = [
  'board-refill.wav',
  BGM_FILE,
  'correct-pop-1.wav',
  'correct-pop-2.wav',
  'correct-pop-3.wav',
  'counter-parry.wav',
  'enemy-hit.wav',
  'frenzy-start.wav',
  'gimmick-crit.wav',
  'hit-angler.wav',
  'hit-clam.wav',
  'hit-hermit.wav',
  'hit-jelly.wav',
  'hit-manta.wav',
  'hit-narwhal.wav',
  'hit-octo.wav',
  'hit-puffer.wav',
  'hit-shark.wav',
  'hit-star.wav',
  'item-freeze.wav',
  'item-rainbow.wav',
  'item-vortex.wav',
  'level-up.wav',
  'monster-attack.wav',
  'monster-cast.wav',
  'shield-crack.wav',
  'tap.wav',
  'wrong-wobble.wav',
].sort();

const NEW_MONSTER_HIT_FILES = [
  'hit-octo.wav',
  'hit-clam.wav',
  'hit-shark.wav',
  'hit-star.wav',
  'hit-narwhal.wav',
];

const NEW_DUEL_COMBAT_FILES = [
  'monster-cast.wav',
  'counter-parry.wav',
  'monster-attack.wav',
  'shield-crack.wav',
];

const NEW_ITEM_AND_CRIT_FILES = [
  'item-vortex.wav',
  'item-freeze.wav',
  'item-rainbow.wav',
  'gimmick-crit.wav',
];

const ITEM_ICON_FILES = [
  'item-vortex.webp',
  'item-freeze.webp',
  'item-rainbow.webp',
  'item-frenzy.webp',
];

function withPatchedGlobals(patches, fn) {
  const saved = new Map();
  for (const [key, value] of Object.entries(patches)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }
  let result;
  try {
    result = fn();
  } catch (error) {
    restoreGlobals(saved);
    throw error;
  }
  if (result && typeof result.then === 'function') {
    return result.finally(() => restoreGlobals(saved));
  }
  restoreGlobals(saved);
  return result;
}

function restoreGlobals(saved) {
  for (const [key, descriptor] of saved.entries()) {
    if (descriptor === undefined) {
      delete globalThis[key];
    } else {
      Object.defineProperty(globalThis, key, descriptor);
    }
  }
}

function withPatchedRandom(sequence, fn) {
  const original = Math.random;
  let cursor = 0;
  Math.random = () => {
    const value = sequence[cursor % sequence.length];
    cursor += 1;
    return value;
  };
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

function walkFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

function createFake2dContext(counters = {}) {
  return {
    font: '',
    textAlign: '',
    textBaseline: '',
    lineJoin: '',
    lineCap: '',
    lineWidth: 0,
    strokeStyle: '',
    fillStyle: '',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    measureText(text) {
      return { width: String(text).length * 12 };
    },
    fillText() {
      if (counters.fillText !== undefined) counters.fillText += 1;
    },
    strokeText() {
      if (counters.strokeText !== undefined) counters.strokeText += 1;
    },
    drawImage() {
      if (counters.drawImage !== undefined) counters.drawImage += 1;
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    setLineDash() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    ellipse() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
  };
}

function createFakeDocument(counters = {}) {
  return {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const canvas = {
        width: 0,
        height: 0,
        getContext(kind) {
          assert.equal(kind, '2d');
          return createFake2dContext(counters);
        },
      };
      return canvas;
    },
  };
}

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type, event = {}) {
      for (const listener of Array.from(listeners.get(type) ?? [])) {
        listener(event);
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function createBoardHarness(seed = 32) {
  const fakeWindow = createEventTarget();
  const fakeDocument = createFakeDocument();
  const fakeCanvas = {
    ...createEventTarget(),
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 720, height: 1280 };
    },
  };

  const images = new Map();
  const stubImage = { width: 512, height: 512, naturalWidth: 512, naturalHeight: 512 };
  const textureKeys = [
    'board-frame',
    'bubble-jelly-coat',
    'vfx-core-crack-1',
    'vfx-core-crack-2',
    ...MONSTERS.map((monster) => monster.vfxTexture),
    ...Object.values(BUBBLE_TEXTURES).flatMap((set) => Object.values(set)),
    ...POP_FRAMES.map((frame) => frame.key),
  ];
  for (const key of textureKeys) images.set(key, stubImage);

  return {
    fakeWindow,
    fakeDocument,
    run(fn) {
      return withPatchedGlobals({ window: fakeWindow, document: fakeDocument }, () => {
        let now = 0;
        const controller = new GameController(createSeededRandom(seed), () => now);
        const atlas = new TextureAtlas(images);
        const tweens = new TweenManager();
        const animator = new SpriteAnimator();
        const timers = new TimerScheduler();
        const dropletEmitter = new DropletEmitter();
        const transientEffects = new Set();

        const scene = {
          atlas,
          tweens,
          animator,
          timers,
          dropletEmitter,
          transientEffects,
          reducedMotion: false,
          needsRender: false,
          lastVfxKey: null,
          vfxPlayCount: 0,
          recordVfx(vfxKey) {
            if (!vfxKey) return;
            this.lastVfxKey = vfxKey;
            this.vfxPlayCount += 1;
          },
          spawnFloatingText() {
            return null;
          },
          spawnRippleRing() {
            return null;
          },
          destroyTransient(target) {
            transientEffects.delete(target);
            animator.stop(target);
            tweens.killTweensOf(target);
            target?.destroy?.();
          },
        };

        const boardView = new BoardView(scene);
        const selectCalls = [];
        const selectEvents = [];
        const wipeCalls = [];
        const boardInput = new BoardInput({
          canvas: fakeCanvas,
          boardView,
          getSnapshot: () => controller.getSnapshot(),
          onSelect: (index, _tapVolume, options) => {
            selectCalls.push(index);
            selectEvents.push({ index, isSwipe: Boolean(options?.isSwipe) });
            controller.select(index, options);
          },
          onWipe: (index) => {
            wipeCalls.push(index);
            controller.wipeInk(index);
          },
        });
        boardInput.bind();

        const unsubscribe = controller.subscribe((update) => {
          const { snapshot, effect, effectIndex } = update;
          if (snapshot.phase === 'idle') return;
          const boardKey = `${snapshot.board}:${snapshot.rows}x${snapshot.cols}`;
          if (boardKey !== boardView.currentBoardKey) {
            boardView.build(snapshot);
          }
          if (effect === 'monster-attack') boardInput.releaseAll();
          const cleared = snapshot.lastClearedIndices?.length ? new Set(snapshot.lastClearedIndices) : null;
          boardView.syncBubbles(snapshot, update, cleared);
          if (effect === 'core-hit') {
            const hitsDone = snapshot.lastCoreHit?.hitsDone ?? 1;
            const coreIndex = snapshot.lastCoreHit?.index ?? effectIndex;
            if (coreIndex !== undefined) {
              boardView.animateCoreHitAt(coreIndex, snapshot.lastCoinDelta, hitsDone);
            }
          } else if (effect === 'armor-break') {
            boardView.animateArmorBreakAt(snapshot.lastArmorBrokenIndex ?? effectIndex, snapshot.lastCoinDelta);
          } else if (
            effect === 'correct'
            || effect === 'trait-crit'
            || effect === 'counter-hit'
            || effect === 'board-clear'
            || effect === 'monster-defeated'
          ) {
            const isCoreKill = effect === 'monster-defeated'
              && snapshot.lastCoreHit !== null
              && (!snapshot.lastClearedIndices || snapshot.lastClearedIndices.length === 0);
            const idx = snapshot.lastClearedIndices?.[0] ?? effectIndex;
            if (isCoreKill) {
              boardView.animateCoreHitAt(
                snapshot.lastCoreHit.index,
                snapshot.lastCoinDelta,
                snapshot.lastCoreHit.hitsDone,
                false,
              );
            } else if (idx !== undefined) {
              boardView.animateCorrectAt(idx, false, snapshot.lastCoinDelta);
            }
          } else if (effect === 'monster-attack' && snapshot.lastTraitEvent?.code === 'over-inflate') {
            boardView.animateShuffle();
          }
        });

        controller.start();
        try {
          return fn({
            controller,
            scene,
            boardView,
            boardInput,
            canvas: fakeCanvas,
            window: fakeWindow,
            selectCalls,
            selectEvents,
            wipeCalls,
            advanceWall(ms) {
              now += ms;
            },
          });
        } finally {
          boardInput.unbind();
          unsubscribe();
          boardView.clear();
        }
      });
    },
  };
}

test('SpriteAnimator advances multi-frame clip and invokes onComplete once', () => {
  const animator = new SpriteAnimator();
  const sprite = { active: true, textureKey: '' };
  const frames = [
    { key: 'frame-0', duration: 50 },
    { key: 'frame-1', duration: 75 },
    { key: 'frame-2', duration: 100 },
  ];
  const seen = [];
  let completed = 0;

  animator.play(sprite, frames, {
    onFrame: (frame, index) => {
      sprite.textureKey = frame.key;
      seen.push([frame.key, index]);
    },
    onComplete: () => {
      completed += 1;
    },
  });

  assert.deepEqual(seen, [['frame-0', 0]]);
  assert.equal(sprite.textureKey, 'frame-0');
  assert.equal(completed, 0);

  animator.update(49);
  assert.deepEqual(seen, [['frame-0', 0]]);
  assert.equal(sprite.textureKey, 'frame-0');

  animator.update(1);
  assert.deepEqual(seen, [
    ['frame-0', 0],
    ['frame-1', 1],
  ]);
  assert.equal(sprite.textureKey, 'frame-1');

  animator.update(75);
  assert.deepEqual(seen, [
    ['frame-0', 0],
    ['frame-1', 1],
    ['frame-2', 2],
  ]);
  assert.equal(sprite.textureKey, 'frame-2');
  assert.equal(completed, 0);

  animator.update(100);
  assert.equal(completed, 1);
  assert.equal(animator.clips.has(sprite), false);

  animator.update(500);
  assert.equal(completed, 1);
  assert.equal(seen.length, 3);
  assert.equal(sprite.textureKey, 'frame-2');
});

test('SpriteAnimator handles huge-delta looping accurately and guards invalid inputs', () => {
  const animator = new SpriteAnimator();

  // Looping 2-frame clip: 100ms per frame (200ms cycle).
  const loopFrames = [
    { key: 'a', duration: 100 },
    { key: 'b', duration: 100 },
  ];
  const loopingSprite = { active: true, textureKey: '' };
  let loopCompleted = 0;
  animator.play(loopingSprite, loopFrames, {
    loop: true,
    onFrame: (frame) => {
      loopingSprite.textureKey = frame.key;
    },
    onComplete: () => {
      loopCompleted += 1;
    },
  });
  assert.equal(loopingSprite.textureKey, 'a');

  // 100_150ms = 500 full 200ms cycles + 150ms -> frame 1 ('b') with 50ms remainder.
  animator.update(100_150);
  assert.equal(loopingSprite.textureKey, 'b');
  assert.equal(loopCompleted, 0);

  // +60ms (50ms + 60ms = 110ms) -> wraps to frame 0 ('a') with 10ms remainder.
  animator.update(60);
  assert.equal(loopingSprite.textureKey, 'a');
  assert.equal(loopCompleted, 0);

  // Exact remainder preservation: +89ms stays on 'a' (99ms), +1ms advances to 'b'.
  animator.update(89);
  assert.equal(loopingSprite.textureKey, 'a');
  animator.update(1);
  assert.equal(loopingSprite.textureKey, 'b');
  assert.equal(loopCompleted, 0);

  // Also verify an even-cycle huge delta (100_050ms = 500 * 200ms + 50ms -> 'a' with 50ms remainder).
  const evenLoopSprite = { active: true, textureKey: '' };
  let evenCompleted = 0;
  animator.play(evenLoopSprite, loopFrames, {
    loop: true,
    onFrame: (frame) => {
      evenLoopSprite.textureKey = frame.key;
    },
    onComplete: () => {
      evenCompleted += 1;
    },
  });
  animator.update(100_050);
  assert.equal(evenLoopSprite.textureKey, 'a');
  animator.update(50);
  assert.equal(evenLoopSprite.textureKey, 'b');
  assert.equal(evenCompleted, 0);

  // Non-looping clip fires onComplete exactly once and stops updating.
  const oneShotSprite = { active: true, textureKey: '' };
  const oneShotSeen = [];
  let oneShotCompleted = 0;
  animator.play(oneShotSprite, loopFrames, {
    loop: false,
    onFrame: (frame, index) => {
      oneShotSprite.textureKey = frame.key;
      oneShotSeen.push([frame.key, index]);
    },
    onComplete: () => {
      oneShotCompleted += 1;
    },
  });
  for (const badDelta of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -16, 0]) {
    animator.update(badDelta);
  }
  assert.deepEqual(oneShotSeen, [['a', 0]]);
  assert.equal(oneShotCompleted, 0);

  animator.update(100_050);
  assert.equal(oneShotSprite.textureKey, 'b');
  assert.equal(oneShotCompleted, 1);
  assert.equal(animator.clips.has(oneShotSprite), false);

  animator.update(500);
  assert.equal(oneShotCompleted, 1);
  assert.deepEqual(oneShotSeen, [['a', 0], ['b', 1]]);

  // Empty frames, inactive sprite, and mid-playback deactivation guards.
  const emptySprite = { active: true };
  let emptyCalls = 0;
  animator.play(emptySprite, [], {
    onFrame: () => { emptyCalls += 1; },
    onComplete: () => { emptyCalls += 1; },
  });
  animator.update(100);
  assert.equal(emptyCalls, 0);

  const inactiveSprite = { active: false };
  let inactiveCalls = 0;
  animator.play(inactiveSprite, loopFrames, {
    onFrame: () => { inactiveCalls += 1; },
    onComplete: () => { inactiveCalls += 1; },
  });
  animator.update(100);
  assert.equal(inactiveCalls, 0);

  const midInactive = { active: true };
  const midSeen = [];
  let midCompleted = 0;
  animator.play(midInactive, loopFrames, {
    onFrame: (frame) => midSeen.push(frame.key),
    onComplete: () => { midCompleted += 1; },
  });
  midInactive.active = false;
  animator.update(200);
  assert.deepEqual(midSeen, ['a']);
  assert.equal(midCompleted, 0);

  midInactive.active = true;
  animator.update(200);
  assert.deepEqual(midSeen, ['a']);
  assert.equal(midCompleted, 0);
});

test('DropletEmitter moves all particles, honors microBubbleRatio, fades alpha, expires, clears on killAll, and guards NaN deltas', () => {
  const emitter = new DropletEmitter();

  // Deterministic sequence ensures both micro-bubbles and droplets spawn at ratio 0.5.
  withPatchedRandom([0.1, 0.4, 0.5, 0.25, 0.3, 0.6, 0.2, 0.9, 0.7, 0.35], () => {
    emitter.explode(10, 120, 240, 12, undefined, { microBubbleRatio: 0.5 });
  });
  assert.equal(emitter.getAliveParticleCount(), 10);

  const microCount = emitter.particles.filter((p) => p.kind === 'micro-bubble').length;
  const dropletCount = emitter.particles.filter((p) => p.kind === 'droplet').length;
  assert.ok(microCount > 0, `expected micro-bubble particles, got ${microCount}`);
  assert.ok(dropletCount > 0, `expected droplet particles, got ${dropletCount}`);
  assert.equal(microCount + dropletCount, 10);

  const initial = emitter.particles.map((p) => ({
    x: p.x,
    y: p.y,
    age: p.age,
    alpha: p.alpha,
  }));

  // First update advances age and moves every single particle.
  emitter.update(50);
  assert.equal(emitter.getAliveParticleCount(), 10);
  let movedCount = 0;
  for (let i = 0; i < emitter.particles.length; i += 1) {
    const p = emitter.particles[i];
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.equal(p.age, initial[i].age + 50);
    if (p.x !== initial[i].x || p.y !== initial[i].y) movedCount += 1;
  }
  assert.equal(movedCount, 10, 'all 10 spawned particles must move');

  // Second update fades alpha strictly below initial alpha.
  emitter.update(80);
  assert.equal(emitter.getAliveParticleCount(), 10);
  for (let i = 0; i < emitter.particles.length; i += 1) {
    const p = emitter.particles[i];
    assert.ok(p.alpha < initial[i].alpha, `particle ${i} alpha (${p.alpha}) must fade below ${initial[i].alpha}`);
    assert.ok(p.alpha > 0);
  }

  // Non-finite and non-positive deltas must leave all coordinates, age, and alpha untouched.
  const beforeBadDelta = emitter.particles.map((p) => ({ x: p.x, y: p.y, age: p.age, alpha: p.alpha }));
  for (const badDelta of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50, 0]) {
    emitter.update(badDelta);
  }
  assert.equal(emitter.getAliveParticleCount(), 10);
  for (let i = 0; i < emitter.particles.length; i += 1) {
    const p = emitter.particles[i];
    assert.deepEqual({ x: p.x, y: p.y, age: p.age, alpha: p.alpha }, beforeBadDelta[i]);
  }

  // killAll clears immediately.
  emitter.killAll();
  assert.equal(emitter.getAliveParticleCount(), 0);

  // Boundary microBubbleRatio checks (1 -> all micro-bubble, 0 -> all droplet).
  emitter.explode(6, 50, 80, 4, undefined, { microBubbleRatio: 1 });
  assert.equal(emitter.particles.every((p) => p.kind === 'micro-bubble'), true);
  emitter.killAll();

  emitter.explode(6, 50, 80, 4, undefined, { microBubbleRatio: 0 });
  assert.equal(emitter.particles.every((p) => p.kind === 'droplet'), true);

  // Particles expire to 0 alive after exceeding max lifetime.
  for (let step = 0; step < 16; step += 1) {
    emitter.update(50);
  }
  assert.equal(emitter.getAliveParticleCount(), 0);
});

test('DropletEmitter guards null options and non-finite coordinates', () => {
  const emitter = new DropletEmitter();

  assert.doesNotThrow(() => {
    emitter.explode(8, 100, 150, 10, undefined, null);
  });
  assert.equal(emitter.getAliveParticleCount(), 8);
  for (const particle of emitter.particles) {
    assert.ok(Number.isFinite(particle.x));
    assert.ok(Number.isFinite(particle.y));
  }

  emitter.killAll();
  const badCoords = [
    [Number.NaN, 100],
    [100, Number.NaN],
    [Number.POSITIVE_INFINITY, 100],
    [100, Number.NEGATIVE_INFINITY],
  ];
  for (const [x, y] of badCoords) {
    emitter.explode(8, x, y, 10, undefined, null);
  }
  assert.equal(emitter.getAliveParticleCount(), 0);
});

test('FrameClock smooths 60Hz and 120Hz, clamps spikes, accumulates sub-steps, resets backlog, and guards invalid deltas', () => {
  // 60Hz steady stepping.
  const clock60 = new FrameClock();
  let last60 = 0;
  for (let i = 0; i < 10; i += 1) {
    last60 = clock60.step(16.67);
  }
  assert.ok(Math.abs(last60 - 16.67) < 0.001, `expected ~16.67ms at 60Hz, got ${last60}`);

  // 120Hz steady stepping converges to 1000 / 120 (~8.333ms).
  const clock120 = new FrameClock();
  const frame120 = 1000 / 120;
  let last120 = 0;
  for (let i = 0; i < 10; i += 1) {
    last120 = clock120.step(frame120);
    assert.ok(last120 > 0, `120Hz step ${i} must advance`);
  }
  assert.ok(Math.abs(last120 - frame120) < 0.001, `expected ~${frame120}ms at 120Hz, got ${last120}`);

  // Spike clamping (> 33.33ms clamped instead of jumping).
  const spikeClock = new FrameClock();
  const afterSpike = spikeClock.step(500);
  assert.ok(afterSpike <= 1000 / 30, `spike must clamp <= 33.33ms, got ${afterSpike}`);
  assert.ok(Math.abs(afterSpike - 1000 / 60) < 0.001, `spike should fall back to history (~16.67ms), got ${afterSpike}`);

  // Sub-step accumulation (< 8.333ms returns 0 until threshold crossed).
  const subClock = new FrameClock();
  assert.equal(subClock.step(3), 0);
  assert.equal(subClock.step(3), 0);
  const emitted = subClock.step(3); // accumulated = 9ms >= 8.333ms
  const expectedAvg = (9 * (1000 / 60) + 9) / 10;
  assert.ok(Math.abs(emitted - expectedAvg) < 0.001, `expected ${expectedAvg}, got ${emitted}`);
  assert.equal(subClock.accumulated, 0);

  // resetAccumulated clears backlog before threshold is crossed.
  assert.equal(subClock.step(5), 0);
  subClock.resetAccumulated();
  assert.equal(subClock.step(5), 0); // would have emitted 10ms if backlog were not cleared

  // NaN, Infinity, -Infinity, and negative deltas return 0 safely without poisoning state.
  const guardClock = new FrameClock();
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -25, 0]) {
    assert.equal(guardClock.step(bad), 0);
  }
  const recovered = guardClock.step(16.67);
  assert.ok(Number.isFinite(recovered) && Math.abs(recovered - 16.67) < 0.01);
});

test('TweenManager.chain executes sequential steps with delay and aborts cleanly on killTweensOf mid-chain', () => {
  const tweens = new TweenManager();
  const target = { x: 0, alpha: 1 };
  const events = [];

  const handle = tweens.chain(
    target,
    [
      { x: 100, duration: 100, ease: 'Linear', onComplete: () => events.push('step1') },
      { x: 200, alpha: 0, delay: 50, duration: 100, ease: 'Linear', onComplete: () => events.push('step2') },
    ],
    () => events.push('done'),
  );

  assert.equal(handle.isPlaying(), true);

  // Tween.update activates on first frame (delta=0), then advances elapsed on subsequent updates.
  tweens.update(16);
  assert.equal(target.x, 0);

  tweens.update(50);
  assert.equal(target.x, 50);
  assert.deepEqual(events, []);

  // Complete step 1 -> step 2 is queued.
  tweens.update(50);
  assert.equal(target.x, 100);
  assert.deepEqual(events, ['step1']);
  assert.equal(handle.isPlaying(), true);

  // First tick of step 2 activates it; next 40ms stay inside its 50ms delay.
  tweens.update(16);
  tweens.update(40);
  assert.equal(target.x, 100);
  assert.equal(target.alpha, 1);

  // +60ms consumes remaining 10ms delay + 50ms of 100ms duration -> midpoint (x=150, alpha=0.5).
  tweens.update(60);
  assert.equal(target.x, 150);
  assert.equal(target.alpha, 0.5);

  // Finish step 2 -> fires step2 then chain onComplete in order.
  tweens.update(50);
  assert.equal(target.x, 200);
  assert.equal(target.alpha, 0);
  assert.deepEqual(events, ['step1', 'step2', 'done']);
  assert.equal(handle.isPlaying(), false);

  // killTweensOf(target) mid-chain must abort remaining steps and never fire onComplete.
  const killedTarget = { x: 0 };
  let killedCompleteCount = 0;
  let step2Started = false;
  const killedHandle = tweens.chain(
    killedTarget,
    [
      { x: 100, duration: 100, ease: 'Linear' },
      { x: 300, delay: 20, duration: 100, ease: 'Linear', onComplete: () => { step2Started = true; } },
    ],
    () => { killedCompleteCount += 1; },
  );

  tweens.update(16); // activate step 1
  tweens.update(40); // advance step 1 to x=40
  assert.equal(killedTarget.x, 40);

  tweens.killTweensOf(killedTarget);
  assert.equal(killedHandle.isPlaying(), false);

  for (let i = 0; i < 10; i += 1) tweens.update(100);
  assert.equal(killedTarget.x, 40, 'killed chain target must remain frozen');
  assert.equal(step2Started, false);
  assert.equal(killedCompleteCount, 0, 'killed chain must not invoke onComplete');

  // handle.stop() mid-chain also aborts cleanly; empty steps calls onComplete immediately.
  const stoppedTarget = { x: 0 };
  let stoppedDone = 0;
  const stoppedHandle = tweens.chain(
    stoppedTarget,
    [
      { x: 100, duration: 100, ease: 'Linear' },
      { x: 200, duration: 100, ease: 'Linear' },
    ],
    () => { stoppedDone += 1; },
  );
  tweens.update(16);
  tweens.update(25);
  assert.equal(stoppedTarget.x, 25);
  stoppedHandle.stop();
  assert.equal(stoppedHandle.isPlaying(), false);
  tweens.update(500);
  assert.equal(stoppedTarget.x, 25);
  assert.equal(stoppedDone, 0);

  let emptyDone = 0;
  assert.equal(tweens.chain({}, [], () => { emptyDone += 1; }), null);
  assert.equal(emptyDone, 1);
});

test('TimerScheduler fires at exact elapsed time, cancels handles, clears only matching tag, and guards invalid deltas', () => {
  const timers = new TimerScheduler();
  let exactCalls = 0;
  timers.delayedCall(100, () => { exactCalls += 1; }, 'session');

  // Non-finite, negative, and zero deltas must not fire or corrupt elapsed time.
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50, 0]) {
    assert.equal(timers.update(bad), false);
  }
  assert.equal(timers.update(99), false);
  assert.equal(exactCalls, 0);
  assert.equal(timers.update(1), true);
  assert.equal(exactCalls, 1);
  assert.equal(timers.update(500), false);
  assert.equal(exactCalls, 1);

  // cancel(handle) prevents firing, including cancelling a due sibling from inside a callback.
  let cancelledCalls = 0;
  const cancelledHandle = timers.delayedCall(50, () => { cancelledCalls += 1; }, 'transient');
  timers.cancel(cancelledHandle);
  assert.equal(timers.update(100), false);
  assert.equal(cancelledCalls, 0);

  let siblingCalls = 0;
  let siblingHandle = null;
  timers.delayedCall(50, () => timers.cancel(siblingHandle), 'board');
  siblingHandle = timers.delayedCall(50, () => { siblingCalls += 1; }, 'board');
  assert.equal(timers.update(50), true);
  assert.equal(siblingCalls, 0);

  // clearTag cancels ONLY matching tag while preserving session, enemy, board, transient others.
  const firedTags = [];
  for (const tag of ['session', 'enemy', 'board', 'transient']) {
    timers.delayedCall(80, () => firedTags.push(tag), tag);
  }
  timers.clearTag(null);
  timers.clearTag(undefined);
  timers.clearTag('board');

  assert.equal(timers.update(80), true);
  assert.deepEqual(firedTags, ['session', 'enemy', 'transient']);

  // Second pass: clearing transient preserves session, enemy, and board.
  const firedTags2 = [];
  for (const tag of ['session', 'enemy', 'board', 'transient']) {
    timers.delayedCall(40, () => firedTags2.push(tag), tag);
  }
  timers.clearTag('transient');
  assert.equal(timers.update(40), true);
  assert.deepEqual(firedTags2, ['session', 'enemy', 'board']);
});

test('CameraEffects enforces shake intensity precedence, resets cleanly to (0, 0), and guards invalid deltas', () => {
  const camera = new CameraEffects(720, 1280);

  camera.shakeFor(100, 0.02);
  assert.equal(camera.shake.running, true);
  assert.equal(camera.shake.intensity, 0.02);

  withPatchedRandom([0.9, 0.1], () => {
    camera.update(40);
  });
  assert.equal(camera.shake.elapsed, 40);
  assert.ok(Math.abs(camera.shake.offsetX) > 0 && Math.abs(camera.shake.offsetX) <= 0.02 * 720);
  assert.ok(Math.abs(camera.shake.offsetY) > 0 && Math.abs(camera.shake.offsetY) <= 0.02 * 1280);

  // Weaker shake must be ignored during a stronger active shake.
  camera.shakeFor(250, 0.01);
  assert.equal(camera.shake.intensity, 0.02);
  assert.equal(camera.shake.duration, 100);
  assert.equal(camera.shake.elapsed, 40);

  // Equal intensity overrides and resets elapsed/duration.
  camera.shakeFor(150, 0.02);
  assert.equal(camera.shake.intensity, 0.02);
  assert.equal(camera.shake.duration, 150);
  assert.equal(camera.shake.elapsed, 0);

  // Stronger intensity overrides.
  camera.update(30);
  camera.shakeFor(80, 0.05);
  assert.equal(camera.shake.intensity, 0.05);
  assert.equal(camera.shake.duration, 80);
  assert.equal(camera.shake.elapsed, 0);

  // Invalid shakeFor inputs are ignored without stopping active shake.
  camera.shakeFor(Number.NaN, 0.1);
  camera.shakeFor(100, Number.NaN);
  camera.shakeFor(0, 0.1);
  camera.shakeFor(100, 0);
  assert.equal(camera.shake.running, true);
  assert.equal(camera.shake.intensity, 0.05);

  // Non-finite and non-positive deltas leave shake state and offsets intact.
  withPatchedRandom([0.75, 0.25], () => {
    camera.update(20);
  });
  const snapshotBeforeBad = { ...camera.shake };
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -15, 0]) {
    camera.update(bad);
  }
  assert.deepEqual(camera.shake, snapshotBeforeBad);

  // Completion cleanly resets running to false and offsets to (0, 0).
  camera.update(60);
  assert.equal(camera.shake.running, false);
  assert.equal(camera.shake.offsetX, 0);
  assert.equal(camera.shake.offsetY, 0);

  // reset() mid-shake clears all shake state immediately.
  camera.shakeFor(100, 0.04);
  withPatchedRandom([0.8, 0.2], () => {
    camera.update(25);
  });
  assert.equal(camera.shake.running, true);
  camera.reset();
  assert.deepEqual(camera.shake, {
    running: false,
    elapsed: 0,
    duration: 0,
    intensity: 0,
    offsetX: 0,
    offsetY: 0,
  });
});

test('TextSprite and drawText enforce 64-entry bounded FIFO offscreen canvas cache', () => {
  const counters = { fillText: 0, strokeText: 0, drawImage: 0 };
  const fakeDocument = createFakeDocument(counters);
  const mainContext = createFake2dContext(counters);

  withPatchedGlobals({ document: fakeDocument }, () => {
    const firstSprite = new TextSprite({
      x: 100,
      y: 200,
      text: 'fifo-entry-0',
      fontSize: 32,
      strokeThickness: 6,
    });

    // Drawing the same TextSprite twice renders offscreen text ONCE and blits TWICE.
    drawText(mainContext, firstSprite);
    drawText(mainContext, firstSprite);
    assert.equal(counters.fillText, 1);
    assert.equal(counters.strokeText, 1);
    assert.equal(counters.drawImage, 2);

    // Fill cache to exact 64-entry capacity (entries 0..63).
    const sprites = [firstSprite];
    for (let i = 1; i < 64; i += 1) {
      const sprite = new TextSprite({ x: 100, y: 200, text: `fifo-entry-${i}`, fontSize: 32, strokeThickness: 6 });
      sprites.push(sprite);
      drawText(mainContext, sprite);
    }
    assert.equal(counters.fillText, 64);
    assert.equal(counters.drawImage, 65);

    // At capacity 64, entry 0 is still cached (and reading it must NOT refresh FIFO order).
    drawText(mainContext, firstSprite);
    assert.equal(counters.fillText, 64);
    assert.equal(counters.drawImage, 66);

    // Drawing the 65th distinct text evicts entry 0 (FIFO oldest).
    const entry64 = new TextSprite({ x: 100, y: 200, text: 'fifo-entry-64', fontSize: 32, strokeThickness: 6 });
    drawText(mainContext, entry64);
    assert.equal(counters.fillText, 65);
    assert.equal(counters.drawImage, 67);

    // Entry 1 must still be cached (proving single-entry eviction at cap 64).
    drawText(mainContext, sprites[1]);
    assert.equal(counters.fillText, 65);
    assert.equal(counters.drawImage, 68);

    // Redrawing entry 0 now misses cache and triggers a fresh fillText.
    drawText(mainContext, firstSprite);
    assert.equal(counters.fillText, 66);
    assert.equal(counters.strokeText, 66);
    assert.equal(counters.drawImage, 69);
  });
});

test('AudioEngine prepares context, frees rawBuffers on decode, gates BGM flush to bgm key, avoids duplicate BGM sources, and clamps playSfx', async () => {
  const createdContexts = [];

  class MockAudioContext {
    constructor() {
      this.state = 'suspended';
      this.destination = { kind: 'destination' };
      this.resumeCalls = 0;
      this.bufferSources = [];
      this.gains = [];
      this.pendingDecodes = [];
      createdContexts.push(this);
    }

    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }

    decodeAudioData(buffer, onSuccess, onError) {
      return new Promise((resolvePromise, rejectPromise) => {
        this.pendingDecodes.push({
          buffer,
          resolve(decoded) {
            onSuccess?.(decoded);
            resolvePromise(decoded);
          },
          reject(err) {
            onError?.(err);
            rejectPromise(err);
          },
        });
      });
    }

    createBufferSource() {
      const source = {
        buffer: null,
        loop: false,
        playbackRate: { value: 1 },
        connectedTo: [],
        disconnected: false,
        startedAt: null,
        stopped: false,
        onended: null,
        connect(node) { this.connectedTo.push(node); },
        disconnect() { this.disconnected = true; },
        start(when) { this.startedAt = when; },
        stop() { this.stopped = true; },
      };
      this.bufferSources.push(source);
      return source;
    }

    createGain() {
      const gain = {
        gain: { value: 1 },
        connectedTo: [],
        disconnected: false,
        connect(node) { this.connectedTo.push(node); },
        disconnect() { this.disconnected = true; },
      };
      this.gains.push(gain);
      return gain;
    }
  }

  await withPatchedGlobals({ AudioContext: MockAudioContext, webkitAudioContext: undefined }, async () => {
    const engine = new AudioEngine();
    // Buffers stored before prepare() are queued and decoded once prepare() creates the context.
    engine.storeBuffer('pre-queued', new ArrayBuffer(12));
    assert.equal(engine.hasSfx('pre-queued'), false);
    assert.equal(engine.rawBuffers.has('pre-queued'), true);

    const ctx = engine.prepare();
    assert.equal(createdContexts.length, 1);
    assert.equal(ctx, createdContexts[0]);
    assert.equal(ctx.pendingDecodes.length, 1);
    ctx.pendingDecodes[0].resolve({ duration: 0.1, key: 'pre-queued' });
    await Promise.resolve();
    assert.equal(engine.hasSfx('pre-queued'), true);
    assert.equal(engine.rawBuffers.has('pre-queued'), false);

    // Request BGM playback before any remaining buffers are decoded.
    engine.syncMusic(true, 0.4, true);

    let flushCalls = 0;
    const origFlush = engine.flushMusic.bind(engine);
    engine.flushMusic = () => {
      flushCalls += 1;
      return origFlush();
    };

    // Store & decode a non-'bgm' SFX key.
    const tapRaw = new ArrayBuffer(16);
    engine.storeBuffer('tap', tapRaw);
    assert.equal(engine.hasSfx('tap'), false);
    assert.equal(engine.rawBuffers.has('tap'), true);

    // Failed decode must NOT flip hasSfx to true.
    engine.storeBuffer('broken', new ArrayBuffer(8));
    assert.equal(ctx.pendingDecodes.length, 3);
    ctx.pendingDecodes[2].reject(new Error('bad wav'));
    await Promise.resolve();
    assert.equal(engine.hasSfx('broken'), false);

    // Successful decode of 'tap': hasSfx flips true, rawBuffers entry deleted, flushMusic NOT called.
    const decodedTap = { duration: 0.085, key: 'tap' };
    ctx.pendingDecodes[1].resolve(decodedTap);
    await Promise.resolve();
    assert.equal(engine.hasSfx('tap'), true);
    assert.equal(engine.rawBuffers.has('tap'), false, 'rawBuffers entry must be deleted after decode');
    assert.equal(flushCalls, 0, 'non-bgm decode must not trigger flushMusic');
    assert.equal(engine.musicSource, null);

    // Store & decode 'bgm': triggers flushMusic and starts single looping music source.
    engine.storeBuffer('bgm', new ArrayBuffer(32));
    const bgmJob = ctx.pendingDecodes[3];
    const decodedBgm = { duration: 16, key: 'bgm' };
    bgmJob.resolve(decodedBgm);
    await Promise.resolve();
    assert.equal(engine.hasSfx('bgm'), true);
    assert.equal(engine.rawBuffers.has('bgm'), false);
    assert.equal(flushCalls, 1, 'bgm decode must trigger flushMusic');
    assert.ok(engine.musicSource !== null);
    assert.equal(engine.musicSource.loop, true);
    assert.equal(engine.musicSource.startedAt, 0);
    assert.equal(engine.musicGain.gain.value, 0.4);
    assert.equal(ctx.bufferSources.filter((s) => s.loop).length, 1);

    // Repeated syncMusic(true, ...) calls must NOT spawn duplicate looping BGM sources.
    engine.syncMusic(true, 0.4, true);
    engine.syncMusic(true, 0.25, true);
    engine.syncMusic(true, 1.8, true);
    assert.equal(ctx.bufferSources.filter((s) => s.loop).length, 1);
    assert.equal(engine.musicGain.gain.value, 1);

    // playSfx safely no-ops for unknown keys.
    const sourcesBeforeUnknown = ctx.bufferSources.length;
    assert.doesNotThrow(() => engine.playSfx('non-existent-sfx', 0.5, 1.2));
    assert.equal(ctx.bufferSources.length, sourcesBeforeUnknown);

    // playSfx clamps volume >= 0 and playbackRate within [0.5, 2] (NaN -> 1), resumes suspended ctx.
    ctx.state = 'suspended';
    engine.playSfx('tap', -0.5, 0.1);
    assert.equal(ctx.resumeCalls, 1);
    const lowSource = ctx.bufferSources.at(-1);
    const lowGain = ctx.gains.at(-1);
    assert.equal(lowSource.playbackRate.value, 0.5);
    assert.equal(lowGain.gain.value, 0);
    assert.equal(lowSource.startedAt, 0);
    lowSource.onended();
    assert.equal(lowSource.disconnected, true);
    assert.equal(lowGain.disconnected, true);

    engine.playSfx('tap', 0.75, 4.5);
    assert.equal(ctx.bufferSources.at(-1).playbackRate.value, 2);
    assert.equal(ctx.gains.at(-1).gain.value, 0.75);

    engine.playSfx('tap', 0.6, Number.NaN);
    assert.equal(ctx.bufferSources.at(-1).playbackRate.value, 1);

    // stopMusic stops and disconnects active music source.
    const activeBgm = engine.musicSource;
    engine.stopMusic();
    assert.equal(engine.musicSource, null);
    assert.equal(activeBgm.stopped, true);
    assert.equal(activeBgm.disconnected, true);
  });
});

test('src/main.js preload manifests satisfy 83/31 uniqueness, VFX/item inclusion, disk existence, no chain assets, and < 1.55 MiB first-screen budget', () => {
  const mainSource = readFileSync(resolve(SRC_DIR, 'main.js'), 'utf8');
  const gameMatch = mainSource.match(/const GAME_RESOURCES = (\[[\s\S]*?\n\]);/);
  const deferredMatch = mainSource.match(/const DEFERRED_RESOURCES = (\[[\s\S]*?\n\]);/);
  assert.ok(gameMatch, 'GAME_RESOURCES declaration must exist in src/main.js');
  assert.ok(deferredMatch, 'DEFERRED_RESOURCES declaration must exist in src/main.js');

  const MONSTER_IDS = MONSTERS.map((monster) => monster.id);
  const gameResources = Array.from(vm.runInNewContext(`(${gameMatch[1]})`, { MONSTER_IDS }));
  const deferredResources = Array.from(vm.runInNewContext(`(${deferredMatch[1]})`, { MONSTER_IDS }));

  assert.equal(gameResources.length, 83, `GAME_RESOURCES must have 83 entries (got ${gameResources.length})`);
  const gameWebpCount = gameResources.filter((entry) => entry.endsWith('.webp')).length;
  const gameWavCount = gameResources.filter((entry) => entry.endsWith('.wav')).length;
  assert.equal(gameWebpCount, 66, `GAME_RESOURCES must include 66 WebP assets (got ${gameWebpCount})`);
  assert.equal(gameWavCount, 17, `GAME_RESOURCES must include 17 WAV assets (got ${gameWavCount})`);
  assert.equal(deferredResources.length, 31, `DEFERRED_RESOURCES must have 31 entries (got ${deferredResources.length})`);
  assert.equal(
    gameResources.some((entry) => entry.includes('bubble-chain') || entry.includes('chain-pop')),
    false,
    'GAME_RESOURCES must not include removed golden chain bubble assets',
  );

  for (const requiredVfx of [
    'art/vfx-core-crack-1.webp',
    'art/vfx-core-crack-2.webp',
    ...ITEM_ICON_FILES.map((file) => `art/${file}`),
    ...NEW_ITEM_AND_CRIT_FILES.map((file) => `audio/${file}`),
    ...MONSTER_IDS.map((id) => `art/vfx-${id}.webp`),
  ]) {
    assert.equal(gameResources.includes(requiredVfx), true, `GAME_RESOURCES must include ${requiredVfx}`);
  }

  const cssSource = readFileSync(resolve(SRC_DIR, 'styles.css'), 'utf8');
  assert.match(cssSource, /user-select:\s*none;/, 'styles.css must disable text selection');
  assert.match(cssSource, /-webkit-user-select:\s*none;/, 'styles.css must disable WebKit selection');
  assert.match(cssSource, /-webkit-touch-callout:\s*none;/, 'styles.css must disable iOS long-press callout');
  assert.match(cssSource, /-webkit-user-drag:\s*none;/, 'styles.css must disable WebKit image drag');
  assert.match(cssSource, /touch-action:\s*none;/, 'styles.css must disable browser touch gestures');
  assert.match(mainSource, /addEventListener\('contextmenu'/, 'main.js must block contextmenu');
  assert.match(mainSource, /addEventListener\('selectstart'/, 'main.js must block selectstart');
  assert.match(mainSource, /addEventListener\('dragstart'/, 'main.js must block dragstart');

  const gameSet = new Set(gameResources);
  const deferredSet = new Set(deferredResources);
  assert.equal(gameSet.size, gameResources.length, 'GAME_RESOURCES must contain 0 duplicates');
  assert.equal(deferredSet.size, deferredResources.length, 'DEFERRED_RESOURCES must contain 0 duplicates');

  const overlap = gameResources.filter((entry) => deferredSet.has(entry));
  assert.deepEqual(overlap, [], 'GAME_RESOURCES and DEFERRED_RESOURCES must have 0 overlap');

  let firstScreenBytes = 0;
  for (const resource of gameResources) {
    const filePath = resolve(PUBLIC_DIR, resource);
    assert.equal(existsSync(filePath), true, `Missing GAME_RESOURCES file: public/${resource}`);
    firstScreenBytes += statSync(filePath).size;
  }
  for (const resource of deferredResources) {
    const filePath = resolve(PUBLIC_DIR, resource);
    assert.equal(existsSync(filePath), true, `Missing DEFERRED_RESOURCES file: public/${resource}`);
  }

  const budgetBytes = Math.floor(1.55 * 1024 * 1024);
  assert.ok(
    firstScreenBytes < budgetBytes,
    `GAME_RESOURCES total size ${firstScreenBytes} bytes must be strictly < ${budgetBytes} bytes (1.55 MiB)`,
  );
});

test('public/sw.js CACHE_NAME and CORE_ASSETS match runtime public/ and src/ files 1:1', () => {
  const swSource = readFileSync(resolve(PUBLIC_DIR, 'sw.js'), 'utf8');
  const cacheNameMatch = swSource.match(/const CACHE_NAME = (['"`][^'"`]+['"`]);/);
  const coreAssetsMatch = swSource.match(/const CORE_ASSETS = (\[[\s\S]*?\n\]);/);
  assert.ok(cacheNameMatch, 'CACHE_NAME declaration must exist in public/sw.js');
  assert.ok(coreAssetsMatch, 'CORE_ASSETS declaration must exist in public/sw.js');

  const cacheName = vm.runInNewContext(`(${cacheNameMatch[1]})`, {});
  const coreAssets = Array.from(vm.runInNewContext(`(${coreAssetsMatch[1]})`, {}));

  assert.equal(cacheName, 'rhythm-bubbles-v83');
  assert.equal(coreAssets.length, 135, `CORE_ASSETS must have 135 entries (got ${coreAssets.length})`);
  assert.equal(new Set(coreAssets).size, coreAssets.length, 'CORE_ASSETS must contain 0 duplicates');
  assert.equal(
    coreAssets.some((entry) => entry.includes('bubble-chain') || entry.includes('chain-pop')),
    false,
    'CORE_ASSETS must not include removed golden chain bubble assets',
  );

  const publicFiles = walkFiles(PUBLIC_DIR)
    .map((filePath) => `./${relative(PUBLIC_DIR, filePath).replaceAll('\\', '/')}`)
    .filter((entry) => entry !== './sw.js');
  const srcFiles = walkFiles(SRC_DIR)
    .filter((filePath) => !filePath.endsWith('.test.js'))
    .map((filePath) => `./${relative(ROOT, filePath).replaceAll('\\', '/')}`);

  const expectedCoreAssets = ['./', ...publicFiles, ...srcFiles].sort();
  assert.deepEqual([...coreAssets].sort(), expectedCoreAssets);

  for (const requiredModule of [
    './src/game/core/items.js',
    './src/game/core/monsterTraits.js',
    './src/game/render/renderCatalog.js',
    './src/game/render/EnemyPresenter.js',
    './src/game/render/BoardView.js',
    './src/game/render/BoardInput.js',
    ...ITEM_ICON_FILES.map((file) => `./art/${file}`),
    ...NEW_ITEM_AND_CRIT_FILES.map((file) => `./audio/${file}`),
  ]) {
    assert.equal(coreAssets.includes(requiredModule), true, `CORE_ASSETS must include ${requiredModule}`);
  }
});

test('All 4 item WebP icons exist, are valid RIFF/WEBP, non-empty, and <= 12 KB each', () => {
  assert.equal(ITEM_ICON_FILES.length, 4);
  for (const filename of ITEM_ICON_FILES) {
    const filePath = resolve(ART_DIR, filename);
    assert.equal(existsSync(filePath), true, `Missing item icon: public/art/${filename}`);
    const bytes = readFileSync(filePath);
    assert.ok(bytes.length > 16, `${filename} must be non-empty WebP`);
    assert.ok(bytes.length <= 12 * 1024, `${filename} must be <= 12 KB (got ${bytes.length})`);
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', `${filename} RIFF header`);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', `${filename} WEBP signature`);
  }
});

test('All 10 monsters have valid 5-frame WebP sprites, dedicated VFX WebPs, crack overlays, and valid hit-<id>.wav SFX within size caps', () => {
  assert.equal(MONSTERS.length, 10);
  const frameSuffixes = ['', '-blink', '-hit', '-daze', '-cast'];

  const assertValidWebp = (filename) => {
    const filePath = resolve(ART_DIR, filename);
    assert.equal(existsSync(filePath), true, `Missing WebP asset: public/art/${filename}`);
    const bytes = readFileSync(filePath);
    assert.ok(bytes.length > 16, `${filename} must be non-empty WebP`);
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', `${filename} RIFF header`);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', `${filename} WEBP signature`);
  };

  for (const crackFile of ['vfx-core-crack-1.webp', 'vfx-core-crack-2.webp']) {
    assertValidWebp(crackFile);
  }

  for (const monster of MONSTERS) {
    for (const suffix of frameSuffixes) {
      assertValidWebp(`${monster.id}-enemy${suffix}.webp`);
    }
    assertValidWebp(`vfx-${monster.id}.webp`);

    const wavName = `hit-${monster.id}.wav`;
    const wavPath = resolve(AUDIO_DIR, wavName);
    assert.equal(existsSync(wavPath), true, `Missing monster hit SFX: public/audio/${wavName}`);
    const wavBytes = readFileSync(wavPath);
    assert.ok(wavBytes.length > 44, `${wavName} must exceed WAV header`);
    assert.equal(wavBytes.toString('ascii', 0, 4), 'RIFF', `${wavName} RIFF header`);
    assert.equal(wavBytes.toString('ascii', 8, 12), 'WAVE', `${wavName} WAVE signature`);
    const maxBytes = NEW_MONSTER_HIT_FILES.includes(wavName) ? 20 * 1024 : 24 * 1024;
    assert.ok(
      wavBytes.length <= maxBytes,
      `${wavName} must be <= ${maxBytes} bytes (got ${wavBytes.length})`,
    );
  }
});

test('public/audio contains exact 28 valid PCM WAV files with clean levels, zero-click SFX edges, and identical BGM', () => {
  const actualFiles = readdirSync(AUDIO_DIR)
    .filter((file) => file.endsWith('.wav'))
    .sort();
  assert.deepEqual(actualFiles, EXPECTED_WAV_FILES);
  assert.equal(actualFiles.length, 28);

  let newItemAndCritTotalBytes = 0;

  for (const filename of EXPECTED_WAV_FILES) {
    const bytes = readFileSync(resolve(AUDIO_DIR, filename));
    assert.ok(bytes.length > 44, `${filename} must exceed 44-byte WAV header`);

    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', `${filename} RIFF header`);
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8, `${filename} RIFF chunk size`);
    assert.equal(bytes.toString('ascii', 8, 12), 'WAVE', `${filename} WAVE format`);
    assert.equal(bytes.toString('ascii', 12, 16), 'fmt ', `${filename} fmt chunk`);
    assert.equal(bytes.readUInt32LE(16), 16, `${filename} PCM fmt length`);
    assert.equal(bytes.readUInt16LE(20), 1, `${filename} PCM audioFormat`);
    assert.equal(bytes.readUInt16LE(22), 1, `${filename} mono channel count`);
    assert.equal(bytes.readUInt32LE(24), 44_100, `${filename} 44.1kHz sample rate`);
    assert.equal(bytes.readUInt32LE(28), 88_200, `${filename} byte rate`);
    assert.equal(bytes.readUInt16LE(32), 2, `${filename} block align`);
    assert.equal(bytes.readUInt16LE(34), 16, `${filename} 16-bit depth`);
    assert.equal(bytes.toString('ascii', 36, 40), 'data', `${filename} data chunk`);

    const dataSize = bytes.readUInt32LE(40);
    assert.equal(dataSize, bytes.length - 44, `${filename} data size`);
    assert.equal(dataSize % 2, 0, `${filename} even 16-bit byte length`);

    const sampleCount = dataSize / 2;
    assert.ok(sampleCount > 0, `${filename} sample count > 0`);

    let clippedCount = 0;
    let sumSquares = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const sample = bytes.readInt16LE(44 + i * 2);
      if (Math.abs(sample) >= 32767) clippedCount += 1;
      sumSquares += sample * sample;
    }
    const rms = Math.sqrt(sumSquares / sampleCount);
    assert.equal(clippedCount, 0, `${filename} must have 0 clipped samples`);
    assert.ok(rms > 0, `${filename} must have non-zero RMS energy`);

    if (filename !== BGM_FILE) {
      const firstSample = bytes.readInt16LE(44);
      const lastSample = bytes.readInt16LE(44 + (sampleCount - 1) * 2);
      assert.deepEqual([firstSample, lastSample], [0, 0], `${filename} must start and end at 0`);
    }

    if (NEW_MONSTER_HIT_FILES.includes(filename)) {
      assert.ok(bytes.length <= 20 * 1024, `${filename} must be <= 20 KB (got ${bytes.length})`);
    }
    if (NEW_DUEL_COMBAT_FILES.includes(filename)) {
      assert.ok(bytes.length <= 35 * 1024, `${filename} must be <= 35 KB (got ${bytes.length})`);
    }
    if (NEW_ITEM_AND_CRIT_FILES.includes(filename)) {
      assert.ok(bytes.length <= 30 * 1024, `${filename} must be <= 30 KB (got ${bytes.length})`);
      newItemAndCritTotalBytes += bytes.length;
    }
  }
  assert.ok(
    newItemAndCritTotalBytes <= 85 * 1024,
    `4 new item/crit WAVs total ${newItemAndCritTotalBytes} bytes must be <= ${85 * 1024} bytes`,
  );

  const bgmBytes = readFileSync(resolve(AUDIO_DIR, BGM_FILE));
  const actualBgmSha = createHash('sha256').update(bgmBytes).digest('hex');
  assert.equal(actualBgmSha, BGM_SHA256);
});

test('BoardInput cancels off-canvas mouse release (ghost-hover), ignores right-click, releases duplicate pointerId, and clears on window blur', () => {
  const harness = createBoardHarness(32);
  harness.run(({ controller, boardView, boardInput, canvas, window: win, selectCalls }) => {
    const [firstTarget, secondTarget] = controller.getSnapshot().visibleTargetIndices;
    const view1 = boardView.getView(firstTarget);
    const view2 = boardView.getView(secondTarget);

    // 1. Off-canvas release / ghost-hover fix: pointermove with buttons: 0 cancels & prevents selecting another target.
    canvas.dispatch('pointerdown', {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      buttons: 1,
      clientX: view1.restX,
      clientY: view1.restY,
    });
    assert.equal(view1.isPressed, true);
    assert.equal(boardInput.activePointers.size, 1);

    canvas.dispatch('pointermove', {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 0,
      clientX: view1.restX + view1.diameter * 0.6,
      clientY: view1.restY,
    });
    assert.equal(view1.isPressed, false);
    assert.equal(view1.image.textureKey, view1.idleTextureKey);
    assert.equal(boardInput.activePointers.size, 0);

    canvas.dispatch('pointermove', {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 0,
      clientX: view2.restX,
      clientY: view2.restY,
    });
    win.dispatch('pointerup', {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: view2.restX,
      clientY: view2.restY,
    });
    assert.deepEqual(selectCalls, []);
    assert.equal(controller.getSnapshot().bubbles[firstTarget].cleared, false);
    assert.equal(controller.getSnapshot().bubbles[secondTarget].cleared, false);

    // 2. Right-click ignored: button: 2 never presses or selects.
    canvas.dispatch('pointerdown', {
      pointerId: 2,
      pointerType: 'mouse',
      button: 2,
      buttons: 2,
      clientX: view1.restX,
      clientY: view1.restY,
    });
    assert.equal(view1.isPressed, false);
    assert.equal(boardInput.activePointers.size, 0);
    win.dispatch('pointerup', {
      pointerId: 2,
      pointerType: 'mouse',
      button: 2,
      clientX: view1.restX,
      clientY: view1.restY,
    });
    assert.deepEqual(selectCalls, []);

    // 3. Duplicate pointerId releases first bubble press before pressing second bubble.
    canvas.dispatch('pointerdown', {
      pointerId: 7,
      pointerType: 'touch',
      button: 0,
      buttons: 1,
      clientX: view1.restX,
      clientY: view1.restY,
    });
    assert.equal(view1.isPressed, true);
    assert.equal(view1.image.textureKey, view1.pressTextureKey);

    canvas.dispatch('pointerdown', {
      pointerId: 7,
      pointerType: 'touch',
      button: 0,
      buttons: 1,
      clientX: view2.restX,
      clientY: view2.restY,
    });
    assert.equal(view1.isPressed, false, 'first bubble press must release on duplicate pointerId');
    assert.equal(view1.image.textureKey, view1.idleTextureKey);
    assert.equal(view2.isPressed, true);
    assert.equal(view2.image.textureKey, view2.pressTextureKey);

    // 4. Window blur releases active press and clears activePointers.
    win.dispatch('blur');
    assert.equal(view2.isPressed, false);
    assert.equal(view2.image.textureKey, view2.idleTextureKey);
    assert.equal(boardInput.activePointers.size, 0);
    win.dispatch('pointerup', {
      pointerId: 7,
      pointerType: 'touch',
      button: 0,
      clientX: view2.restX,
      clientY: view2.restY,
    });
    assert.deepEqual(selectCalls, []);
  });
});

test('BoardInput wipes octo ink on press/swipe without breaking combo, passes isSwipe, honors 0.54 rim alignment, and blocks auto-swiping angler decoy', () => {
  // Seed 21235486088 starts with octo (inked [8, 9, 12, 13], targets [2, 12, 13, 15]).
  const octoHarness = createBoardHarness(21235486088);
  octoHarness.run(({ controller, boardView, canvas, window: win, selectEvents, wipeCalls }) => {
    const initialSnap = controller.getSnapshot();
    assert.equal(initialSnap.monsterId, 'octo');

    // 1. Rim alignment (0.54): stationary tap at 0.53 * diameter selects uninked target 2 with isSwipe: false.
    const rimIndex = initialSnap.bubbles.find((b) => b.isTarget && !b.cleared && !b.inked).index;
    const rimView = boardView.getView(rimIndex);
    const rimX = rimView.restX + rimView.diameter * 0.53;
    const rimY = rimView.restY;

    assert.equal(boardView.hitTest(rimX, rimY, initialSnap, 0.52), -1, '0.53 * diameter must be outside old 0.52 radius');
    assert.equal(boardView.hitTest(rimX, rimY, initialSnap, 0.54), rimIndex, '0.53 * diameter must hit under 0.54 radius');

    canvas.dispatch('pointerdown', {
      pointerId: 10,
      pointerType: 'touch',
      button: 0,
      buttons: 1,
      clientX: rimX,
      clientY: rimY,
    });
    assert.equal(rimView.isPressed, true);
    win.dispatch('pointerup', {
      pointerId: 10,
      pointerType: 'touch',
      button: 0,
      clientX: rimX,
      clientY: rimY,
    });
    assert.deepEqual(selectEvents, [{ index: rimIndex, isSwipe: false }]);
    assert.equal(controller.getSnapshot().combo, 1);
    assert.equal(controller.getSnapshot().bubbles[rimIndex].cleared, true);

    // 2. Pressing inked target 12 calls onWipe (not onSelect), clears ink, sets inkBonus, keeps combo.
    const inkedTarget = controller.getSnapshot().bubbles.find((b) => b.isTarget && b.inked && !b.cleared);
    assert.ok(inkedTarget, 'expected an inked target bubble on octo board');
    const inkedView = boardView.getView(inkedTarget.index);
    const inkedNormal = controller.getSnapshot().bubbles.find((b) => !b.isTarget && b.inked && !b.cleared);
    assert.ok(inkedNormal, 'expected an inked normal bubble on octo board');
    const inkedNormalView = boardView.getView(inkedNormal.index);

    canvas.dispatch('pointerdown', {
      pointerId: 11,
      pointerType: 'touch',
      button: 0,
      buttons: 1,
      clientX: inkedView.restX,
      clientY: inkedView.restY,
    });
    assert.deepEqual(wipeCalls, [inkedTarget.index]);
    assert.equal(controller.getSnapshot().bubbles[inkedTarget.index].inked, false);
    assert.equal(controller.getSnapshot().bubbles[inkedTarget.index].cleared, false);
    assert.equal(controller.getSnapshot().bubbles[inkedTarget.index].traitState?.inkBonus, true);
    assert.equal(controller.getSnapshot().combo, 1);
    assert.equal(selectEvents.length, 1);

    // 3. Continuing swipe over inked normal cell wipes it cleanly without breaking combo or calling onSelect.
    canvas.dispatch('pointermove', {
      pointerId: 11,
      pointerType: 'touch',
      buttons: 1,
      clientX: inkedNormalView.restX,
      clientY: inkedNormalView.restY,
    });
    assert.deepEqual(wipeCalls, [inkedTarget.index, inkedNormal.index]);
    assert.equal(controller.getSnapshot().bubbles[inkedNormal.index].inked, false);
    assert.equal(controller.getSnapshot().bubbles[inkedNormal.index].cleared, false);
    assert.equal(controller.getSnapshot().combo, 1);
    assert.equal(selectEvents.length, 1);

    // 4. Further swipe onto now-clean target 12 selects it with isSwipe: true.
    canvas.dispatch('pointermove', {
      pointerId: 11,
      pointerType: 'touch',
      buttons: 1,
      clientX: inkedView.restX,
      clientY: inkedView.restY,
    });
    assert.deepEqual(selectEvents.at(-1), { index: inkedTarget.index, isSwipe: true });
    assert.equal(controller.getSnapshot().bubbles[inkedTarget.index].cleared, true);
    assert.equal(controller.getSnapshot().combo, 2);

    win.dispatch('pointerup', {
      pointerId: 11,
      pointerType: 'touch',
      button: 0,
      clientX: inkedView.restX,
      clientY: inkedView.restY,
    });
  });

  // Seed 61052022503 starts with angler (lantern + 2 decoys).
  const anglerHarness = createBoardHarness(61052022503);
  anglerHarness.run(({ controller, boardView, canvas, window: win, selectEvents }) => {
    const snap = controller.getSnapshot();
    assert.equal(snap.monsterId, 'angler');
    const decoy = snap.bubbles.find((b) => b.kind === 'decoy' && !b.cleared);
    const lantern = snap.bubbles.find((b) => b.kind === 'lantern' && !b.cleared);
    const regularTarget = snap.bubbles.find((b) => b.isTarget && b.kind === 'target' && !b.cleared);
    assert.ok(decoy && lantern && regularTarget, 'expected decoy, lantern, and regular target on angler board');

    const startView = boardView.getView(regularTarget.index);
    const decoyView = boardView.getView(decoy.index);

    canvas.dispatch('pointerdown', {
      pointerId: 12,
      pointerType: 'touch',
      button: 0,
      buttons: 1,
      clientX: startView.restX,
      clientY: startView.restY,
    });
    canvas.dispatch('pointermove', {
      pointerId: 12,
      pointerType: 'touch',
      buttons: 1,
      clientX: (startView.restX + decoyView.restX) / 2,
      clientY: (startView.restY + decoyView.restY) / 2,
    });
    // Start target popped with isSwipe: true.
    assert.deepEqual(selectEvents, [{ index: regularTarget.index, isSwipe: true }]);

    // Sweeping across decoy must NOT auto-select decoy.
    canvas.dispatch('pointermove', {
      pointerId: 12,
      pointerType: 'touch',
      buttons: 1,
      clientX: decoyView.restX,
      clientY: decoyView.restY,
    });
    assert.equal(selectEvents.length, 1);
    assert.equal(controller.getSnapshot().bubbles[decoy.index].cleared, false);
    win.dispatch('pointerup', {
      pointerId: 12,
      pointerType: 'touch',
      button: 0,
      clientX: decoyView.restX,
      clientY: decoyView.restY,
    });
  });
});

test('BoardView.animateShuffle stops active wobble clips and restores idle texture, and shuffle sync suppresses armor-shatter droplets', () => {
  const harness = createBoardHarness(32);
  harness.run(({ controller, scene, boardView }) => {
    const snap = controller.getSnapshot();
    const normalBubble = snap.bubbles.find((b) => !b.isTarget && !b.cleared);
    assert.ok(normalBubble, 'expected a normal bubble on board 1');
    const normalView = boardView.getView(normalBubble.index);

    // 1. Start wobble animation on normal bubble -> SpriteAnimator clip active with wobble texture.
    boardView.animateWrongAt(normalBubble.index);
    assert.equal(scene.animator.clips.has(normalView.image), true);
    assert.equal(normalView.image.textureKey, normalView.pressTextureKey);
    assert.equal(normalView.isBusy, true);

    // animateShuffle must stop SpriteAnimator clip and immediately restore idleTextureKey.
    boardView.animateShuffle();
    assert.equal(scene.animator.clips.has(normalView.image), false);
    assert.equal(normalView.image.textureKey, normalView.idleTextureKey);
    assert.equal(normalView.isBusy, false);
    assert.equal(normalView.image.tint, 0xffffff);

    // Advancing animator afterwards must not overwrite the restored idle texture.
    scene.animator.update(300);
    assert.equal(normalView.image.textureKey, normalView.idleTextureKey);

    // 2. syncBubbles on a monster-attack with shuffled: true emits 0 armor-shatter droplets when armor moves slots.
    const [targetA, targetB] = snap.visibleTargetIndices;
    const armoredSnap = {
      ...snap,
      bubbles: snap.bubbles.map((b) => (b.index === targetA ? { ...b, armor: 1 } : { ...b })),
    };
    boardView.syncBubbles(armoredSnap, { effect: 'monster-attack', snapshot: armoredSnap }, null);
    assert.equal(boardView.getView(targetA).armor, 1);
    assert.equal(boardView.getView(targetA).coatSprite?.visible, true);

    scene.dropletEmitter.killAll();
    const shuffledSnap = {
      ...snap,
      lastMonsterAttack: { monsterId: 'angler', moveId: 'lantern-shuffle', moveName: '幻光迷魂泡', shuffled: true },
      bubbles: snap.bubbles.map((b) => (b.index === targetB ? { ...b, armor: 1 } : { ...b, armor: 0 })),
    };
    boardView.syncBubbles(shuffledSnap, { effect: 'monster-attack', snapshot: shuffledSnap }, null);
    assert.equal(scene.dropletEmitter.getAliveParticleCount(), 0, 'shuffled monster-attack must emit 0 armor-shatter droplets');
    assert.equal(boardView.getView(targetA).armor, 0);
    assert.equal(boardView.getView(targetA).coatSprite?.visible, false);
    assert.equal(boardView.getView(targetB).armor, 1);
    assert.equal(boardView.getView(targetB).coatSprite?.visible, true);

    // Contrast check: non-shuffle armor purge (e.g. counter-hit purgeArmor) DOES emit 10 armor-shatter droplets.
    const purgedSnap = {
      ...snap,
      lastArmorBrokenIndex: null,
      bubbles: snap.bubbles.map((b) => ({ ...b, armor: 0 })),
    };
    boardView.syncBubbles(purgedSnap, { effect: 'counter-hit', snapshot: purgedSnap }, null);
    assert.equal(scene.dropletEmitter.getAliveParticleCount(), 10, 'non-shuffle armor purge must emit 10 armor-shatter droplets');
  });
});

test('BoardInput and BoardView execute narwhal 3-tap prism-core swipe guard, crack progression, swell scale, and aurora-pierce clear', () => {
  // Seed 7963307283 starts with narwhal (active prism-core on row 0, targets [0, 1, 2, 5, 6, 15]).
  const harness = createBoardHarness(7963307283);
  harness.run(({ controller, scene, boardView, canvas, window: win, selectCalls }) => {
    const effects = [];
    const unsubscribe = controller.subscribe((update) => effects.push(update.effect));
    try {
      controller.session.monsterHp = 300;
      const duelSnap = controller.getSnapshot();
      assert.equal(duelSnap.monsterId, 'narwhal');
      assert.equal(duelSnap.duel.active, true);
      assert.equal(duelSnap.duel.hitsRequired, 3);
      assert.equal(duelSnap.duel.hitsRemaining, 3);

      const coreIndex = duelSnap.duel.bubbleIndex;
      assert.equal(duelSnap.bubbles[coreIndex].kind, 'prism-core');
      const otherTarget = duelSnap.bubbles.find(
        (b) => b.isTarget && !b.cleared && b.index !== coreIndex && b.traitState?.iceRow === undefined,
      );
      assert.ok(otherTarget, 'expected another non-iceRow target bubble to initiate swipe');

      const startView = boardView.getView(otherTarget.index);
      const coreView = boardView.getView(coreIndex);
      const callsBeforeSwipe = selectCalls.length;
      const coreHitsBefore = effects.filter((e) => e === 'core-hit').length;

      // 1. Continuous swipe from other target into active 3-tap prism-core triggers EXACTLY 1 core-hit.
      canvas.dispatch('pointerdown', {
        pointerId: 21,
        pointerType: 'touch',
        button: 0,
        buttons: 1,
        clientX: startView.restX,
        clientY: startView.restY,
      });
      canvas.dispatch('pointermove', {
        pointerId: 21,
        pointerType: 'touch',
        buttons: 1,
        clientX: (startView.restX + coreView.restX) / 2,
        clientY: (startView.restY + coreView.restY) / 2,
      });
      assert.equal(controller.getSnapshot().bubbles[otherTarget.index].cleared, true);

      canvas.dispatch('pointermove', {
        pointerId: 21,
        pointerType: 'touch',
        buttons: 1,
        clientX: coreView.restX,
        clientY: coreView.restY,
      });

      const afterFirstHit = controller.getSnapshot();
      assert.equal(effects.at(-1), 'core-hit');
      assert.equal(effects.filter((e) => e === 'core-hit').length, coreHitsBefore + 1);
      assert.equal(afterFirstHit.duel.active, true);
      assert.equal(afterFirstHit.duel.hitsRemaining, 2);
      assert.equal(afterFirstHit.bubbles[coreIndex].cleared, false);
      assert.equal(coreView.coreHitsDone, 1);
      assert.equal(coreView.crackSprite?.textureKey, 'vfx-core-crack-1');
      assert.equal(coreView.crackSprite?.visible, true);
      assert.equal(selectCalls.length, callsBeforeSwipe + 2);

      // Subsequent pointermove events inside the same prism-core must NOT deal extra hits.
      for (const [dx, dy] of [[4, 0], [-5, 3], [2, -6], [0, 0]]) {
        canvas.dispatch('pointermove', {
          pointerId: 21,
          pointerType: 'touch',
          buttons: 1,
          clientX: coreView.restX + dx,
          clientY: coreView.restY + dy,
        });
      }
      assert.equal(controller.getSnapshot().duel.hitsRemaining, 2);
      assert.equal(controller.getSnapshot().bubbles[coreIndex].cleared, false);
      assert.equal(effects.filter((e) => e === 'core-hit').length, coreHitsBefore + 1);
      assert.equal(selectCalls.length, callsBeforeSwipe + 2);

      win.dispatch('pointerup', {
        pointerId: 21,
        pointerType: 'touch',
        button: 0,
        clientX: coreView.restX,
        clientY: coreView.restY,
      });

      // 2. Tapping prism-core a 2nd time advances to crack-2 with swelled rest scale > baseScale.
      canvas.dispatch('pointerdown', {
        pointerId: 22,
        pointerType: 'touch',
        button: 0,
        buttons: 1,
        clientX: coreView.restX,
        clientY: coreView.restY,
      });
      win.dispatch('pointerup', {
        pointerId: 22,
        pointerType: 'touch',
        button: 0,
        clientX: coreView.restX,
        clientY: coreView.restY,
      });

      const afterSecondHit = controller.getSnapshot();
      assert.equal(effects.at(-1), 'core-hit');
      assert.equal(afterSecondHit.duel.active, true);
      assert.equal(afterSecondHit.duel.hitsRemaining, 1);
      assert.equal(afterSecondHit.bubbles[coreIndex].cleared, false);
      assert.equal(coreView.coreHitsDone, 2);
      assert.equal(coreView.crackSprite?.textureKey, 'vfx-core-crack-2');
      assert.equal(coreView.crackSprite?.visible, true);
      assert.ok(
        boardView.getRestScale(coreView) > coreView.baseScale,
        `expected swelled rest scale > baseScale (${boardView.getRestScale(coreView)} vs ${coreView.baseScale})`,
      );
      scene.tweens.update(16);
      scene.tweens.update(200);
      assert.ok(coreView.image.scaleX > coreView.baseScale);
      assert.ok(coreView.image.scaleY > coreView.baseScale);

      // 3. Tapping a 3rd time shatters prism-core with aurora-pierce, clears iceRow targets, and hides crackSprite.
      const iceRow = afterSecondHit.bubbles[coreIndex].traitState.iceRow;
      canvas.dispatch('pointerdown', {
        pointerId: 23,
        pointerType: 'touch',
        button: 0,
        buttons: 1,
        clientX: coreView.restX,
        clientY: coreView.restY,
      });
      win.dispatch('pointerup', {
        pointerId: 23,
        pointerType: 'touch',
        button: 0,
        clientX: coreView.restX,
        clientY: coreView.restY,
      });

      const afterThirdHit = controller.getSnapshot();
      assert.equal(effects.at(-1), 'trait-crit');
      assert.equal(afterThirdHit.lastTraitEvent?.code, 'aurora-pierce');
      assert.equal(afterThirdHit.duel.active, false);
      assert.equal(afterThirdHit.bubbles[coreIndex].cleared, true);
      assert.equal(
        afterThirdHit.bubbles.filter((b) => b.row === iceRow && b.isTarget && !b.cleared).length,
        0,
        'aurora-pierce must clear all remaining targets in iceRow',
      );
      assert.equal(coreView.coreHitsDone, 0);
      assert.equal(coreView.crackSprite?.visible, false);
    } finally {
      unsubscribe();
    }
  });
});

test('BoardView.playMonsterVfx spawns Sprite VFX and tracks telemetry for all 10 monsters, and spawns 0 sprites under reducedMotion', () => {
  const harness = createBoardHarness(32);
  harness.run(({ scene, boardView }) => {
    assert.equal(MONSTERS.length, 10);
    scene.reducedMotion = false;
    scene.vfxPlayCount = 0;
    scene.lastVfxKey = null;

    MONSTERS.forEach((monster, idx) => {
      scene.transientEffects.clear();
      boardView.playMonsterVfx(monster.id, monster.vfxTexture, {
        affectedIndices: [0, 5],
        rowIndex: 1,
      });

      assert.equal(scene.vfxPlayCount, idx + 1, `${monster.id} must increment vfxPlayCount`);
      assert.equal(scene.lastVfxKey, monster.vfxTexture, `${monster.id} must record lastVfxKey`);
      assert.ok(scene.transientEffects.size >= 1, `${monster.id} must spawn at least 1 VFX sprite`);

      for (const transient of scene.transientEffects) {
        assert.ok(transient instanceof Sprite, `${monster.id} transient VFX must be a Sprite`);
        assert.equal(transient.textureKey, monster.vfxTexture, `${monster.id} VFX sprite textureKey`);
      }

      // Advance tweens so chained VFX sprites complete and clean themselves up.
      for (let step = 0; step < 20; step += 1) {
        scene.tweens.update(50);
      }
      assert.equal(scene.transientEffects.size, 0, `${monster.id} transient VFX must clean up after playback`);
    });

    // Under reducedMotion, telemetry is still recorded while 0 animated transient VFX sprites spawn.
    scene.reducedMotion = true;
    scene.transientEffects.clear();
    const countBeforeReduced = scene.vfxPlayCount;

    MONSTERS.forEach((monster, idx) => {
      boardView.playMonsterVfx(monster.id, monster.vfxTexture, {
        affectedIndices: [0, 5],
        rowIndex: 1,
      });
      assert.equal(scene.vfxPlayCount, countBeforeReduced + idx + 1, `${monster.id} reducedMotion must still record vfxPlayCount`);
      assert.equal(scene.lastVfxKey, monster.vfxTexture, `${monster.id} reducedMotion must still record lastVfxKey`);
      assert.equal(scene.transientEffects.size, 0, `${monster.id} reducedMotion must spawn 0 transient VFX sprites`);
    });
  });
});

test('drawDuelOverlay renders only the bubble countdown fuse ring with zero monster-to-bubble tether lines', () => {
  const ops = [];
  const context = {
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
    beginPath() { ops.push(['beginPath']); },
    stroke() { ops.push(['stroke']); },
    fill() { ops.push(['fill']); },
    arc(x, y, radius, start, end) { ops.push(['arc', x, y, radius, start, end]); },
    moveTo(...args) { ops.push(['moveTo', ...args]); },
    lineTo(...args) { ops.push(['lineTo', ...args]); },
    quadraticCurveTo(...args) { ops.push(['quadraticCurveTo', ...args]); },
    bezierCurveTo(...args) { ops.push(['bezierCurveTo', ...args]); },
  };

  drawDuelOverlay(context, {
    bubbleX: 360,
    bubbleY: 960,
    bubbleDiameter: 112,
    progress: 0.72,
  });

  const lineOps = ops.filter(([op]) => ['moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo'].includes(op));
  assert.equal(lineOps.length, 0, 'drawDuelOverlay must not draw any tether line between monster and bubble');

  const arcOps = ops.filter(([op]) => op === 'arc');
  assert.ok(arcOps.length >= 4, 'drawDuelOverlay must still draw the base ring and active fuse arc');
  const ringRadius = 112 * 0.56;
  for (const [, x, y] of arcOps) {
    assert.ok(
      Math.hypot(x - 360, y - 960) <= ringRadius + 1,
      `all duel overlay arcs must stay centered on/around the target bubble, got (${x}, ${y})`,
    );
  }
});

test('drawVortexSpiral, drawBoardBuffFrame, and drawStreamRibbon render cleanly and keep stream ribbons inside board bounds', () => {
  const recordedOps = [];
  let saveDepth = 0;
  let arrowDepth = null;
  const context = {
    ...createFake2dContext(),
    save() { saveDepth += 1; },
    restore() {
      if (arrowDepth !== null && saveDepth === arrowDepth) arrowDepth = null;
      saveDepth = Math.max(0, saveDepth - 1);
    },
    moveTo(x, y) { recordedOps.push(['moveTo', x, y, arrowDepth !== null]); },
    lineTo(x, y) { recordedOps.push(['lineTo', x, y, arrowDepth !== null]); },
    translate(x, y) {
      recordedOps.push(['translate', x, y, arrowDepth !== null]);
      arrowDepth = saveDepth;
    },
  };

  assert.doesNotThrow(() => {
    const spiral = new VortexSpiralView(WIDTH / 2, BOARD_CENTER_Y, BOARD_PLAY_SIZE * 0.56, 34);
    spiral.scale = 0.85;
    spiral.rotation = Math.PI * 0.7;
    drawVortexSpiral(context, spiral);
  });

  assert.doesNotThrow(() => {
    drawBoardBuffFrame(context, {
      freezeMs: 4000,
      rainbowMs: 3000,
      boardKind: 'frenzy',
      width: WIDTH,
      boardCenterY: BOARD_CENTER_Y,
      boardFrameSize: 612,
      timeMs: 1200,
      reducedMotion: false,
    });
  });

  recordedOps.length = 0;
  saveDepth = 0;
  arrowDepth = null;
  const boardLeft = WIDTH / 2 - BOARD_PLAY_SIZE / 2;
  const boardRight = WIDTH / 2 + BOARD_PLAY_SIZE / 2;
  const boardTop = BOARD_CENTER_Y - BOARD_PLAY_SIZE / 2;
  const boardBottom = BOARD_CENTER_Y + BOARD_PLAY_SIZE / 2;
  const cell = BOARD_PLAY_SIZE / 4;

  const streamViews = [
    { restX: boardLeft + cell * 0.5, restY: boardTop + cell * 0.5 },
    { restX: boardLeft + cell * 1.5, restY: boardTop + cell * 0.5 },
    { restX: boardLeft + cell * 1.5, restY: boardTop + cell * 1.5 },
  ];

  assert.doesNotThrow(() => {
    drawStreamRibbon(context, streamViews, 600, false);
  });

  const ribbonPoints = recordedOps.filter(([op, , , isLocal]) => !isLocal && (op === 'moveTo' || op === 'lineTo'));
  const arrowCenters = recordedOps.filter(([op]) => op === 'translate');
  assert.ok(ribbonPoints.length >= 4, 'expected main ribbon segment coordinates');
  assert.ok(arrowCenters.length >= 2, 'expected arrow pips between stream cells');
  for (const [, x, y] of ribbonPoints) {
    assert.ok(x >= boardLeft && x <= boardRight, `stream ribbon X ${x} must stay inside [${boardLeft}, ${boardRight}]`);
    assert.ok(y >= boardTop && y <= boardBottom, `stream ribbon Y ${y} must stay inside [${boardTop}, ${boardBottom}]`);
  }
  for (const [, x, y] of arrowCenters) {
    assert.ok(x >= boardLeft && x <= boardRight, `arrow pip X ${x} must stay inside [${boardLeft}, ${boardRight}]`);
    assert.ok(y >= boardTop && y <= boardBottom, `arrow pip Y ${y} must stay inside [${boardTop}, ${boardBottom}]`);
  }
});
