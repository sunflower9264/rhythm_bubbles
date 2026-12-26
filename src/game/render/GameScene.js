import { DEFAULT_MUSIC_VOLUME } from '../audio/AudioEngine.js';
import { MONSTERS } from '../core/enemies.js';
import { DUEL_WINDOW_MS, pointsForCombo } from '../core/GameSession.js';
import { BoardInput } from './BoardInput.js';
import { BoardView } from './BoardView.js';
import { EnemyPresenter } from './EnemyPresenter.js';
import {
  CameraEffects, DropletEmitter, FrameClock, SpriteAnimator, TintedImageCache,
  TimerScheduler, TweenManager, createDropletCanvas, createMicroBubbleCanvas,
} from './effects.js';
import {
  ENEMY_CENTER_Y, FONT_FAMILY, FRENZY_DROPLET_TINTS, HEIGHT, HIT_EFFECTS,
  PARRY_DROPLET_TINTS, TextureAtlas, VORTEX_DROPLET_TINTS, WIDTH, getMonsterMaterial,
} from './renderCatalog.js';
import { CircleView, Sprite, TextSprite, drawCircle, drawEffectLayer, drawSprite } from './views.js';

const MAX_RECENT_SFX = 12;
const AMBIENT_REST = [
  [74, 252, 20, 0x63d6c5],
  [650, 420, 13, 0xff8e8a],
  [92, 1030, 16, 0xffd66b],
  [625, 1010, 22, 0x8fa7f2],
];

function resolveClearedIndices(snapshot, update) {
  const isArmorKill = update.effect === 'monster-defeated'
    && snapshot.lastArmorBrokenIndex !== null
    && snapshot.lastArmorBrokenIndex !== undefined
    && (!snapshot.lastClearedIndices || snapshot.lastClearedIndices.length === 0);
  const isCoreKill = update.effect === 'monster-defeated'
    && snapshot.lastCoreHit !== null
    && snapshot.lastCoreHit !== undefined
    && (!snapshot.lastClearedIndices || snapshot.lastClearedIndices.length === 0);
  const isItemClear = update.effect === 'item-used' || update.effect === 'item-vortex';
  if (!HIT_EFFECTS.includes(update.effect) && !isItemClear) {
    return { isArmorKill, isCoreKill, cleared: [] };
  }
  const cleared = snapshot.lastClearedIndices?.length
    ? snapshot.lastClearedIndices
    : !isArmorKill && !isCoreKill && !isItemClear && update.effectIndex !== undefined ? [update.effectIndex] : [];
  return { isArmorKill, isCoreKill, cleared };
}

function getCoinDelta(snapshot) {
  return snapshot?.lastCoinDelta ?? 0;
}

export class GameScene {
  constructor(controller, { container, images, audio }) {
    this.controller = controller;
    this.container = container;
    this.audio = audio;

    this.atlas = new TextureAtlas(images);
    this.tweens = new TweenManager();
    this.animator = new SpriteAnimator();
    this.timers = new TimerScheduler();
    this.dropletEmitter = new DropletEmitter();
    this.tintCache = new TintedImageCache();
    this.camera = new CameraEffects(WIDTH, HEIGHT);
    this.frameClock = new FrameClock();

    this.reducedMotion = false;
    this.transientEffects = new Set();
    this.latestSnapshot = undefined;
    this.manualTime = false;
    this.combatText = undefined;
    this.lastCombatText = { message: '', y: 0 };
    this.recentSfx = [];
    this.audioKey = '';
    this.ambientBubbles = [];
    this.needsRender = true;
    this.lastFrameTime = null;
    this.rafId = null;
    this.duelDisplayRemainingMs = 0;
    this.duelDurationMs = DUEL_WINDOW_MS;
    this.duelVisualTimeMs = 0;
    this.lastVfxKey = null;
    this.vfxPlayCount = 0;
    this.lastTraitEventRef = null;

    this.bindReducedMotion(true);
    this.initializeScene();
    this.unsubscribe = this.controller.subscribe((update) => {
      this.latestSnapshot = update.snapshot;
      this.sync(update);
    });
    this.startLoop();
  }

  bindReducedMotion(attach) {
    if (attach) {
      if (typeof window.matchMedia !== 'function') return;
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = Boolean(query.matches);
      this.reducedMotionQuery = query;
      this.handleReducedMotionChange = (event) => {
        this.reducedMotion = Boolean(event.matches);
        this.applyReducedMotion();
        this.needsRender = true;
      };
      query.addEventListener?.('change', this.handleReducedMotionChange)
        ?? query.addListener?.(this.handleReducedMotionChange);
      return;
    }
    const query = this.reducedMotionQuery;
    if (!query || !this.handleReducedMotionChange) return;
    query.removeEventListener?.('change', this.handleReducedMotionChange)
      ?? query.removeListener?.(this.handleReducedMotionChange);
  }

  applyReducedMotion() {
    if (this.reducedMotion) {
      this.tweens.killTweensOf(this.ambientBubbles);
      this.ambientBubbles.forEach((bubble, index) => { [bubble.x, bubble.y] = AMBIENT_REST[index]; });
      this.animator.clear();
      this.clearTransientEffects();
      this.dropletEmitter.killAll();
      this.camera.reset();
    } else {
      this.startAmbientBubbles();
    }
    this.enemy.applyReducedMotion(this.reducedMotion);
    this.boardView.applyReducedMotion(this.reducedMotion);
  }

  initializeScene() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.canvas.setAttribute('aria-label', '泡泡侠大战海洋怪游戏区：戳带金圈的泡泡赚泡泡币，使用底部道具打败海洋怪');
    this.canvas.setAttribute('role', 'img');
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.handleResize = () => {
      this.fitCanvas();
      this.enemy?.relayout(this.canvas);
    };
    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.handleResize);
      this.resizeObserver.observe(this.container);
    }
    this.fitCanvas();

    this.background = new Sprite('garden-bg', this.atlas.getScaledTexture('garden-bg', WIDTH, HEIGHT), WIDTH, HEIGHT, 0)
      .setPosition(WIDTH / 2, HEIGHT / 2).setDisplaySize(WIDTH, HEIGHT);
    for (const [x, y, radius, color] of AMBIENT_REST) {
      this.ambientBubbles.push(new CircleView(x, y, radius, color, 0.18, 2).setStrokeStyle(2, 0xffffff, 0.45));
    }
    this.startAmbientBubbles();
    this.dropletCanvas = createDropletCanvas();
    this.microBubbleCanvas = createMicroBubbleCanvas();
    this.atlas.prewarm(MONSTERS);

    this.enemy = new EnemyPresenter(this);
    this.boardView = new BoardView(this);
    this.boardInput = new BoardInput({
      canvas: this.canvas,
      boardView: this.boardView,
      getSnapshot: () => this.latestSnapshot,
      onSelect: (index, tapVolume, options) => {
        this.playSfx('tap', tapVolume);
        this.controller.select(index, options);
      },
      onWipe: (index) => {
        this.playSfx('tap', 0.16, 1.35);
        this.controller.wipeInk?.(index);
      },
    });
    this.boardInput.bind();
  }

  fitCanvas() {
    const rect = this.container.getBoundingClientRect();
    const containerWidth = rect.width > 0 ? rect.width : window.innerWidth || WIDTH;
    const containerHeight = rect.height > 0 ? rect.height : window.innerHeight || HEIGHT;
    const scale = Math.min(containerWidth / WIDTH, containerHeight / HEIGHT);
    const displayWidth = WIDTH * scale;
    const displayHeight = HEIGHT * scale;
    const backingWidth = Math.max(1, Math.min(WIDTH, Math.round(displayWidth * Math.min(window.devicePixelRatio || 1, 2))));
    const backingHeight = Math.max(1, Math.round((backingWidth * HEIGHT) / WIDTH));
    if (this.canvas.width !== backingWidth || this.canvas.height !== backingHeight) {
      this.canvas.width = backingWidth;
      this.canvas.height = backingHeight;
    }
    Object.assign(this.canvas.style, {
      position: 'absolute',
      left: `${(containerWidth - displayWidth) / 2}px`,
      top: `${(containerHeight - displayHeight) / 2}px`,
      width: `${displayWidth}px`,
      height: `${displayHeight}px`,
    });
    this.needsRender = true;
  }

  startLoop() {
    this.lastFrameTime = null;
    const frame = (time) => {
      this.rafId = requestAnimationFrame(frame);
      const rawDelta = this.lastFrameTime === null ? 0 : Math.max(0, time - this.lastFrameTime);
      this.lastFrameTime = time;
      if (this.latestSnapshot?.phase === 'idle') {
        this.frameClock.resetAccumulated();
      } else {
        const ruleDelta = this.frameClock.step(rawDelta);
        if (!this.manualTime && ruleDelta > 0) this.controller.tick(Math.min(ruleDelta, 100));
        const delta = Math.min(rawDelta, 100);
        if (delta > 0) {
          const hadMotion = this.tweens.tweens.length > 0 || this.animator.clips.size > 0
            || this.dropletEmitter.particles.length > 0 || this.camera.shake.running;
          this.tweens.update(delta);
          this.animator.update(delta);
          const timerFired = this.timers.update(delta);
          this.dropletEmitter.update(delta);
          this.camera.update(delta);
          let hasContinuousVisual = false;
          if (!this.reducedMotion) {
            this.duelVisualTimeMs = (this.duelVisualTimeMs + delta) % 60000;
            const snap = this.latestSnapshot;
            if (snap?.phase === 'playing') {
              if (snap.duel?.active) {
                hasContinuousVisual = true;
                if (!this.manualTime) this.duelDisplayRemainingMs = Math.max(0, this.duelDisplayRemainingMs - delta);
              }
              if (snap.monsterShield > 0
                || (snap.activeBuffs?.freezeMs ?? 0) > 0
                || (snap.activeBuffs?.rainbowMs ?? 0) > 0
                || snap.boardKind === 'frenzy'
                || this.boardView.hasAnimatedTraits()) {
                hasContinuousVisual = true;
              }
              this.boardView.updateIdleBlinks(delta);
              this.enemy.updateIdleBlink(delta, snap);
            }
          }
          if (hadMotion || timerFired || hasContinuousVisual) this.needsRender = true;
        }
      }
      if (this.needsRender) {
        this.render();
        this.needsRender = false;
      }
    };
    this.rafId = requestAnimationFrame(frame);
  }

  setManualTime(value) {
    this.manualTime = value;
  }

  getFeedbackState() {
    const activeFloatingTexts = [];
    for (const effect of this.transientEffects) {
      if (effect instanceof TextSprite && effect.active && effect.visible && effect.text) {
        activeFloatingTexts.push(effect.text);
      }
    }
    return {
      transientEffects: this.transientEffects.size,
      activeDroplets: this.dropletEmitter.getAliveParticleCount(),
      phase: this.boardView.feedbackPhase,
      correctReleaseCount: this.boardView.correctReleaseCount,
      wrongWobbleCount: this.boardView.wrongWobbleCount,
      enemy: this.enemy ? this.enemy.getDebugState() : null,
      performance: { fpsTarget: 120, fpsLimit: 120 },
      combatText: { visible: Boolean(this.combatText?.active), message: this.lastCombatText.message, anchorY: Math.round(this.lastCombatText.y) },
      activeFloatingTexts,
      audio: { recentSfx: this.recentSfx },
      vfx: { lastKey: this.lastVfxKey, count: this.vfxPlayCount },
      transformedBubbles: this.boardView.getTransformedDebugState(),
    };
  }

  sync(update) {
    const { snapshot } = update;
    this.needsRender = true;
    if (snapshot.phase === 'idle') {
      this.resetRuntime(false);
      this.boardView.setVisible(false);
      this.syncAudio();
      return;
    }
    if (update.effect === 'start') this.resetRuntime(true);
    if (snapshot.duel?.active) {
      this.duelDisplayRemainingMs = snapshot.duel.remainingMs;
      this.duelDurationMs = snapshot.duel.durationMs || DUEL_WINDOW_MS;
    } else {
      this.duelDisplayRemainingMs = 0;
    }

    this.boardView.setVisible(true);
    this.enemy.sync(snapshot, update);
    if (`${snapshot.board}:${snapshot.rows}x${snapshot.cols}` !== this.boardView.currentBoardKey) {
      this.boardView.build(snapshot);
    }

    if (update.effect === 'monster-attack') this.boardInput.releaseAll();
    const resolved = resolveClearedIndices(snapshot, update);
    const clearedSet = resolved.cleared.length > 0 ? new Set(resolved.cleared) : null;
    this.boardView.syncBubbles(snapshot, update, clearedSet);
    this.handleEffect(update, resolved);
    this.handleTraitEvent(snapshot, update.effect);
    this.syncAudio();
  }

  handleTraitEvent(snapshot, effect) {
    const evt = snapshot.lastTraitEvent;
    if (!evt || evt === this.lastTraitEventRef) return;
    if (effect === 'start' || effect === 'next-board' || effect === 'none') {
      this.lastTraitEventRef = evt;
      return;
    }
    this.lastTraitEventRef = evt;
    if (evt.code === 'ink-wipe') return;
    if (evt.label && (evt.bonusDamage > 0 || evt.bonusCoins > 0 || evt.code === 'trait-crit' || effect === 'trait-crit')) {
      this.playSfx('gimmick-crit', 0.36);
      this.floatCombatText(evt.label, getMonsterMaterial(evt.monsterId || snapshot.monsterId).combatColor, 34);
    }
  }

  resetRuntime(resetSession) {
    this.boardInput.releaseAll();
    this.animator.clear();
    this.enemy.reset();
    this.duelDisplayRemainingMs = 0;
    this.boardView.clear();
    this.clearTransientEffects();
    this.dropletEmitter.killAll();
    this.timers.clear();
    this.boardView.feedbackPhase = 'idle';
    if (!resetSession) return;
    this.boardView.resetMetrics();
    this.recentSfx = [];
    this.tweens.killTweensOf(this.boardView.board);
    this.boardView.setBoardKind('normal');
    this.camera.reset();
    this.lastCombatText = { message: '', y: 0 };
    this.lastVfxKey = null;
    this.vfxPlayCount = 0;
    this.lastTraitEventRef = null;
  }

  recordVfx(vfxKey) {
    if (!vfxKey) return;
    this.lastVfxKey = vfxKey;
    this.vfxPlayCount += 1;
  }

  playMonsterVfx(monsterId, vfxKey, options = {}) {
    const resolvedKey = vfxKey || getMonsterMaterial(monsterId).vfxTexture;
    this.recordVfx(resolvedKey);
    if (this.reducedMotion) return;
    this.boardView.playMonsterVfx(monsterId, resolvedKey, {
      enemyCenterY: this.enemy?.centerY ?? ENEMY_CENTER_Y,
      ...options,
      skipRecord: true,
    });
  }

  triggerMonsterEntrance(entrance, snapshot, skipCombatText = false) {
    if (!entrance) return;
    const vfxKey = entrance.vfxTexture || getMonsterMaterial(entrance.monsterId).vfxTexture;
    this.playMonsterVfx(entrance.monsterId, vfxKey, {
      affectedIndices: entrance.affectedIndices ?? [],
      rowIndex: entrance.rowIndex ?? null,
      enemyCenterY: this.enemy.centerY,
    });
    this.enemy.animateEntrance(entrance, snapshot);
    if (!entrance.duelSpawned || skipCombatText) {
      this.playSfx('monster-cast', 0.34);
    }
    if (entrance.shuffled) this.boardView.animateShuffle();
    if (!skipCombatText && entrance.entranceName) {
      const material = getMonsterMaterial(entrance.monsterId);
      this.floatCombatText(entrance.entranceName, material.combatColor, 34);
    }
  }

  handleItemEffect(itemId, snapshot, cleared) {
    if (itemId === 'vortex') {
      this.playSfx('item-vortex', 0.45);
      this.boardView.animateVortex(cleared);
      cleared.slice(0, 12).forEach((idx, i) => {
        if (i === 0) this.boardView.animateCorrectAt(idx, true, getCoinDelta(snapshot), VORTEX_DROPLET_TINTS);
        else this.boardView.triggerParryArc(cleared[0], idx, 0, Math.min(i, 4));
      });
      this.floatCombatText('深海旋涡!', '#1b8a80', 36);
      if (snapshot.lastDamage > 0) this.triggerEnemyHit(snapshot.lastDamage, snapshot.monsterId, false);
      if (!this.reducedMotion) this.camera.shakeFor(65, 0.0018);
    } else if (itemId === 'freeze') {
      this.playSfx('item-freeze', 0.42);
      this.boardView.animateFreezeBurst();
      this.floatCombatText('寒冰凝时!', '#2575b5', 36);
    } else if (itemId === 'rainbow') {
      this.playSfx('item-rainbow', 0.42);
      this.boardView.pulseBoard(0.985, 180);
      this.floatCombatText('彩虹连爆!', '#c8478a', 36);
    } else if (itemId === 'frenzy') {
      this.playSfx('frenzy-start', 0.46);
      this.boardView.pulseBoard(0.972, 220);
      if (!this.reducedMotion) {
        this.dropletEmitter.explode(26, WIDTH / 2, 838, 14, FRENZY_DROPLET_TINTS);
      }
      this.floatCombatText('黄金泡泡潮!', '#c97b00', 38);
    }
    if (snapshot.lastDefeated) {
      this.playMonsterHitSfx(snapshot.lastDefeated.id);
      this.enemy.animateDefeated(snapshot.lastDefeated, snapshot);
      if (!this.reducedMotion) this.camera.shakeFor(90, 0.002);
      this.timers.delayedCall(80, () => this.playSfx('level-up', 0.45), 'session');
    }
  }

  handleEffect(update, { isArmorKill, isCoreKill, cleared }) {
    const { effect, effectIndex, snapshot } = update;
    if (effect === 'board-clear' || effect === 'start' || (effect === 'counter-hit' && snapshot.phase === 'refilling')) {
      this.boardInput.clear();
    }
    if (effect === 'start') {
      if (snapshot.lastMonsterEntrance) {
        this.triggerMonsterEntrance(snapshot.lastMonsterEntrance, snapshot, false);
      }
      return;
    }
    if (effect === 'next-board') {
      this.boardInput.clear();
      this.timers.clearTag('board');
      this.clearTransientEffects();
      this.dropletEmitter.killAll();
      this.boardView.feedbackPhase = 'idle';
      const isFrenzy = snapshot.boardKind === 'frenzy';
      this.playSfx(isFrenzy ? 'frenzy-start' : 'board-refill', isFrenzy ? 0.44 : 0.36);
      this.boardView.pulseBoard(0.975, 200);
      if (snapshot.lastMonsterEntrance) {
        this.triggerMonsterEntrance(snapshot.lastMonsterEntrance, snapshot, false);
      }
      return;
    }
    if (effect === 'none') return;

    if (effect === 'item-used' || effect === 'item-vortex' || effect === 'item-freeze' || effect === 'item-rainbow' || effect === 'item-frenzy') {
      const itemId = snapshot.lastItemUsed?.id || effect.replace(/^item-/, '');
      this.handleItemEffect(itemId, snapshot, cleared);
      return;
    }

    if (effect === 'ink-wipe') {
      const wipeIndex = effectIndex ?? snapshot.lastTraitEvent?.indices?.[0];
      if (Number.isInteger(wipeIndex)) this.boardView.animateInkWipe(wipeIndex);
      this.playSfx('correct-pop-1', 0.2, 1.35);
      return;
    }

    if (effect === 'decoy-pop') {
      if (effectIndex !== undefined) {
        const view = this.boardView.getView(effectIndex);
        if (view && !this.reducedMotion) {
          this.spawnRippleRing({
            x: view.restX, y: view.restY, radius: view.diameter * 0.4, depth: 30,
            strokeWidth: 7, color: 0xc8b2ff, strokeAlpha: 0.85, startScale: 0.7, endScale: 1.85, duration: 220,
          });
          this.dropletEmitter.explode(10, view.restX, view.restY, 10, [0xc8b2ff, 0xe8dcff, 0x9fa8ff]);
        }
      }
      this.playSfx('wrong-wobble', 0.22, 1.3);
      return;
    }

    if (effect === 'clam-pry') {
      if (effectIndex !== undefined) {
        const view = this.boardView.getView(effectIndex);
        if (view) this.boardView.pulsePopIn(view);
      }
      this.playSfx('shield-crack', 0.26, 1.15);
      return;
    }

    if (effect === 'shark-escape') {
      const escapeLabel = snapshot.lastTraitEvent?.label || '小鲨溜走!';
      this.floatCombatText(escapeLabel, getMonsterMaterial('shark').combatColor, 32);
      this.playSfx('monster-attack', 0.28, 1.12);
      return;
    }

    if (effect === 'core-hit') {
      const hitsDone = snapshot.lastCoreHit?.hitsDone ?? 1;
      const coreIndex = snapshot.lastCoreHit?.index ?? effectIndex;
      if (coreIndex !== undefined) {
        this.boardView.animateCoreHitAt(coreIndex, getCoinDelta(snapshot), hitsDone);
      }
      this.playSfx('shield-crack', 0.26 + hitsDone * 0.08, 1.02 + hitsDone * 0.14);
      this.playCorrectPopSfx(snapshot.combo, coreIndex, 0.36);
      this.playMonsterHitSfx(snapshot.monsterId);
      this.triggerEnemyHit(snapshot.lastDamage, snapshot.monsterId);
      return;
    }

    if (effect === 'armor-break') {
      const brokenIndex = snapshot.lastArmorBrokenIndex ?? effectIndex;
      if (brokenIndex !== undefined) this.boardView.animateArmorBreakAt(brokenIndex, getCoinDelta(snapshot));
      this.playSfx('shield-crack', 0.34);
      this.playCorrectPopSfx(snapshot.combo, brokenIndex, 0.34);
      this.playMonsterHitSfx(snapshot.monsterId);
      this.triggerEnemyHit(snapshot.lastDamage, snapshot.monsterId);
      return;
    }

    if (effect === 'monster-attack') {
      this.playSfx('monster-attack', 0.38);
      const attack = snapshot.lastMonsterAttack;
      const monsterId = attack?.monsterId ?? snapshot.monsterId;
      const material = getMonsterMaterial(monsterId);
      this.enemy.animateAttack(attack, snapshot);
      this.playMonsterVfx(monsterId, snapshot.monsterVfxTexture || material.vfxTexture, {
        enemyCenterY: this.enemy.centerY,
      });
      const stolen = attack?.stolen ?? 0;
      this.floatCombatText(stolen > 0 ? `被抢 -${stolen}` : `${attack?.moveName || '怪招'}!`, material.combatColor, 34);
      if (attack?.shuffled) this.boardView.animateShuffle();
      return;
    }

    if (HIT_EFFECTS.includes(effect)) {
      const coinDelta = getCoinDelta(snapshot);
      const isVortexKill = effect === 'monster-defeated' && snapshot.lastItemUsed?.id === 'vortex';
      const isCounter = effect === 'counter-hit' || (snapshot.lastCounterBonus ?? 0) > 0;
      const isRainbowActive = (snapshot.activeBuffs?.rainbowMs ?? 0) > 0;
      const large = effect === 'board-clear' || effect === 'monster-defeated' || isCounter || isRainbowActive;
      const isMultiClear = cleared.length > 1;
      const startCombo = snapshot.combo - cleared.length + 1;
      const stepAmounts = cleared.map((_, i) => pointsForCombo(Math.max(1, startCombo + i)));

      if (isVortexKill) {
        this.playSfx('item-vortex', 0.45);
        this.boardView.animateVortex(cleared);
      }

      if (isArmorKill) {
        this.boardView.animateArmorBreakAt(snapshot.lastArmorBrokenIndex, coinDelta);
      } else if (isCoreKill) {
        this.boardView.animateCoreHitAt(
          snapshot.lastCoreHit.index,
          coinDelta,
          snapshot.lastCoreHit.hitsDone,
          false,
        );
      } else if (cleared.length > 0) {
        const displayAmount = isMultiClear ? coinDelta : (stepAmounts[0] || coinDelta);
        this.boardView.animateCorrectAt(
          cleared[0],
          large || isMultiClear,
          displayAmount,
          isCounter || isMultiClear ? PARRY_DROPLET_TINTS : undefined,
        );
        if (isRainbowActive) this.boardView.animateRainbowWave(cleared[0]);
      }

      if (isCounter) this.playSfx('counter-parry', 0.46);
      else if (isArmorKill) this.playSfx('shield-crack', 0.34);
      else if (isCoreKill) {
        const hitsDone = snapshot.lastCoreHit?.hitsDone ?? 1;
        this.playSfx('shield-crack', 0.26 + hitsDone * 0.08, 1.02 + hitsDone * 0.14);
      }
      this.playCorrectPopSfx(snapshot.combo, effectIndex, isCounter ? 0.36 : 0.4);
      if (snapshot.lastShieldDamage > 0 && (isCounter || (!isArmorKill && !isCoreKill))) {
        this.playSfx('shield-crack', isCounter ? 0.36 : 0.26);
      }

      if (isMultiClear) {
        for (let k = 1; k < Math.min(cleared.length, 8); k += 1) {
          this.boardView.triggerParryArc(cleared[0], cleared[k], stepAmounts[k] ?? 0, k);
        }
      }
      if (isCounter && cleared.length > 0) this.boardView.triggerCounterParryBeam(cleared[0], this.enemy.centerY);

      if (effect === 'monster-defeated') {
        const defeated = snapshot.lastDefeated;
        this.playMonsterHitSfx(defeated?.id ?? snapshot.monsterId);
        this.enemy.animateDefeated(defeated, snapshot);
        this.floatCombatText(`击败！+${snapshot.lastDefeatBonus}`, '#ff6f7d', 38);
        if (!this.reducedMotion) this.camera.shakeFor(90, 0.002);
        this.timers.delayedCall(80, () => this.playSfx('level-up', 0.45), 'session');
        if (snapshot.lastMonsterEntrance) {
          const entrance = snapshot.lastMonsterEntrance;
          if (this.reducedMotion) {
            this.triggerMonsterEntrance(entrance, snapshot, true);
          } else {
            this.timers.delayedCall(240, () => {
              this.triggerMonsterEntrance(entrance, this.latestSnapshot ?? snapshot, true);
            }, 'board');
          }
        }
      } else {
        this.playMonsterHitSfx(snapshot.monsterId);
        this.triggerEnemyHit(snapshot.lastDamage, snapshot.monsterId, !isCounter);
        if (isCounter) {
          this.floatCombatText(
            snapshot.lastBountyRecovered > 0 ? `破招追回 +${coinDelta}` : `破招! +${coinDelta}`,
            '#ff6b4a',
            36,
          );
          if (!this.reducedMotion) this.camera.shakeFor(65, 0.0016);
        }
      }
      return;
    }

    if (effect === 'mistake') {
      if (this.combatText) this.destroyTransient(this.combatText);
      if (effectIndex !== undefined) this.boardView.animateMistakeAt(effectIndex, getCoinDelta(snapshot));
      this.playSfx('wrong-wobble', getCoinDelta(snapshot) < 0 ? 0.38 : 0.28);
    }
  }

  triggerEnemyHit(damage, monsterId, showCombatText = true) {
    if (damage > 0 && this.enemy.animateHit(monsterId) && showCombatText) {
      this.floatCombatText(`-${damage}`, getMonsterMaterial(monsterId).combatColor, 32);
    }
  }

  spawnFloatingText({ x, y, text, fontSize, color, depth = 35, initialAlpha = 0, initialScale = 0.6, reducedDuration = 650, steps }) {
    const sprite = new TextSprite({
      x, y, text, fontFamily: FONT_FAMILY, fontSize, fontStyle: 'bold', color,
      stroke: '#fffdf4', strokeThickness: 7, depth, alpha: this.reducedMotion ? 1 : initialAlpha,
    }).setScale(this.reducedMotion ? 1 : initialScale);
    this.transientEffects.add(sprite);
    if (this.reducedMotion) this.timers.delayedCall(reducedDuration, () => this.destroyTransient(sprite), 'transient');
    else this.tweens.chain(sprite, steps, () => this.destroyTransient(sprite));
    return sprite;
  }

  floatCombatText(message, color, size) {
    if (this.combatText) this.destroyTransient(this.combatText);
    const y = this.enemy.combatFeedbackY;
    this.combatText = this.spawnFloatingText({
      x: WIDTH / 2, y, text: message, fontSize: size, color, depth: 40,
      initialAlpha: 1, initialScale: 0.65, reducedDuration: 700,
      steps: [{ y, scale: 1, duration: 140, ease: 'Back.Out' }, { y: y - 20, alpha: 0, duration: 200, delay: 180, ease: 'Cubic.In' }],
    });
    this.lastCombatText = { message, y };
  }

  spawnRippleRing({ x, y, radius, depth = 29, fillColor = null, fillAlpha = 0, strokeWidth = 0, color = 0xffffff, strokeAlpha = 1, startScale = 1, endScale, endScaleX, endScaleY, duration, ease = 'Cubic.Out' }) {
    const ring = new CircleView(x, y, radius, fillColor, fillAlpha, depth);
    if (strokeWidth > 0) ring.setStrokeStyle(strokeWidth, color, strokeAlpha);
    if (startScale !== 1) ring.setScale(startScale);
    this.transientEffects.add(ring);
    const tweenConfig = { targets: ring, alpha: 0, duration, ease, onComplete: () => this.destroyTransient(ring) };
    if (endScaleX !== undefined || endScaleY !== undefined) {
      tweenConfig.scaleX = endScaleX ?? startScale;
      tweenConfig.scaleY = endScaleY ?? startScale;
    } else if (endScale !== undefined) {
      tweenConfig.scale = endScale;
    }
    this.tweens.add(tweenConfig);
    return ring;
  }

  destroyTransient(target) {
    this.transientEffects.delete(target);
    if (target === this.combatText) this.combatText = undefined;
    this.animator.stop(target);
    this.tweens.killTweensOf(target);
    target.destroy();
    this.needsRender = true;
  }

  clearTransientEffects() {
    this.timers.clearTag('transient');
    for (const effect of this.transientEffects) {
      this.animator.stop(effect);
      this.tweens.killTweensOf(effect);
      effect.destroy();
    }
    this.transientEffects.clear();
    this.combatText = undefined;
  }

  render() {
    const context = this.ctx;
    if (!context) return;
    context.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = '#cdefe4';
    context.fillRect(0, 0, WIDTH, HEIGHT);

    context.save();
    if (this.camera.shake.running) context.translate(this.camera.shake.offsetX, this.camera.shake.offsetY);
    drawSprite(context, this.background, this.tintCache);
    for (const bubble of this.ambientBubbles) drawCircle(context, bubble);
    this.boardView.drawBoard(context, this.tintCache);
    const snapshot = this.latestSnapshot;
    this.boardView.drawBoardOverlays(context, snapshot, this.duelVisualTimeMs);
    this.enemy.draw(context, this.tintCache, snapshot, this.duelVisualTimeMs);
    this.boardView.drawBubbles(context, this.tintCache, snapshot, this.duelVisualTimeMs);
    this.enemy.drawDuel(context, snapshot, this.boardView, this.duelDisplayRemainingMs, this.duelDurationMs, this.duelVisualTimeMs);
    drawEffectLayer(context, this.transientEffects, this.dropletEmitter.particles, this.dropletCanvas, this.microBubbleCanvas, this.tintCache);
    context.restore();
  }

  syncAudio() {
    const shouldPlay = this.latestSnapshot?.phase !== 'idle' && !document.hidden;
    const audioKey = shouldPlay ? 'playing' : 'idle';
    if (audioKey === this.audioKey) return;
    this.audioKey = audioKey;
    if (shouldPlay) this.audio?.syncMusic(true, DEFAULT_MUSIC_VOLUME, true);
    else this.audio?.stopMusic();
  }

  recordSfx(key) {
    this.recentSfx.push(key);
    if (this.recentSfx.length > MAX_RECENT_SFX) this.recentSfx.shift();
  }

  playSfx(key, volume, playbackRate = 1) {
    this.recordSfx(key);
    this.audio?.playSfx(key, volume, playbackRate);
  }

  playCorrectPopSfx(combo, seedIndex, volume) {
    const steps = Math.max(0, combo - 1);
    this.playSfx(`correct-pop-${((steps + (seedIndex ?? 0)) % 3) + 1}`, volume, 1 + Math.min(steps, 12) * 0.022);
  }

  playMonsterHitSfx(monsterId) {
    this.recordSfx('enemy-hit');
    const material = getMonsterMaterial(monsterId);
    const hasMaterialBuffer = this.audio?.hasSfx(material.sfx);
    this.audio?.playSfx(hasMaterialBuffer ? material.sfx : 'enemy-hit', hasMaterialBuffer ? 0.26 : 0.22);
  }

  startAmbientBubbles() {
    this.tweens.killTweensOf(this.ambientBubbles);
    this.ambientBubbles.forEach((bubble, index) => {
      const [x, y, radius] = AMBIENT_REST[index];
      bubble.x = x;
      bubble.y = y;
      if (this.reducedMotion) return;
      this.tweens.add({ targets: bubble, y: y - 18, x: x + 7, duration: 2600 + radius * 35, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    });
  }

  destroy() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    window.removeEventListener('resize', this.handleResize);
    this.resizeObserver?.disconnect();
    this.bindReducedMotion(false);
    this.boardInput?.unbind();
    this.unsubscribe?.();
    this.resetRuntime(false);
    this.tweens.killTweensOf(this.ambientBubbles);
    this.canvas?.remove();
  }
}
