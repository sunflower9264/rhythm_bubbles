import {
  CameraEffects,
  DropletEmitter,
  FrameClock,
  TintedImageCache,
  TimerScheduler,
  TweenManager,
  clamp,
  createDropletCanvas,
  distanceBetween,
} from './effects.js';
import { MONSTERS } from '../core/enemies.js';
import {
  CircleView,
  GraphicsLayer,
  Sprite,
  TextSprite,
  drawCircle,
  drawGraphicsLayer,
  drawSprite,
  drawText,
} from './views.js';

const WIDTH = 720;
const HEIGHT = 1280;
const BOARD_CENTER_Y = 920;
const BOARD_SIZE = 604;
const BOARD_FRAME_SIZE = 680;
const BOARD_PLAY_SIZE = 470;
const ENEMY_CENTER_Y = 482;
const ENEMY_DISPLAY_SIZE = 288;

const BUBBLE_TEXTURE_SIZE = 512;
const BUBBLE_HALO_TEXTURE_SIZE = 256;
const BUBBLE_HALO_SCALE = 1.42;
const ENEMY_TEXTURE_SIZE = 1254;
const ENEMY_CACHE_SIZE = 512;
const FONT_FAMILY = '"Avenir Next Rounded", "PingFang SC", sans-serif';
const MAX_RECENT_SFX = 12;

const HIT_EFFECTS = ['correct', 'board-clear', 'monster-defeated'];

function createBubbleHaloTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = BUBBLE_HALO_TEXTURE_SIZE;
  canvas.height = BUBBLE_HALO_TEXTURE_SIZE;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const center = BUBBLE_HALO_TEXTURE_SIZE / 2;
  const glow = context.createRadialGradient(center, center, center * 0.44, center, center, center);
  glow.addColorStop(0, 'rgba(255, 226, 156, 0)');
  glow.addColorStop(0.55, 'rgba(255, 222, 148, 0.35)');
  glow.addColorStop(0.78, 'rgba(255, 208, 122, 0.52)');
  glow.addColorStop(1, 'rgba(255, 208, 122, 0)');
  context.fillStyle = glow;
  context.beginPath();
  context.arc(center, center, center, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = 'rgba(255, 248, 214, 0.96)';
  context.lineWidth = center * 0.07;
  context.beginPath();
  context.arc(center, center, center * 0.79, 0, Math.PI * 2);
  context.stroke();

  context.strokeStyle = 'rgba(255, 201, 108, 0.9)';
  context.lineWidth = center * 0.032;
  context.beginPath();
  context.arc(center, center, center * 0.745, 0, Math.PI * 2);
  context.stroke();
  return canvas;
}

export class GameScene {
  constructor(controller, { container, images, audio }) {
    this.controller = controller;
    this.container = container;
    this.images = images;
    this.audio = audio;

    this.tweens = new TweenManager();
    this.timers = new TimerScheduler();
    this.dropletEmitter = new DropletEmitter();
    this.tintCache = new TintedImageCache();
    this.camera = new CameraEffects(WIDTH, HEIGHT);
    this.frameClock = new FrameClock();

    this.reducedMotion = this.readReducedMotion();
    this.reducedMotionQuery = undefined;
    this.handleReducedMotionChange = undefined;

    this.enemyBreathing = undefined;
    this.enemyEpoch = 0;
    this.enemyMotionEpoch = 0;
    this.enemyTransitionActive = false;
    this.enemyTexture = '';
    this.pendingNextTexture = undefined;
    this.enemyRestScaleX = ENEMY_DISPLAY_SIZE / ENEMY_TEXTURE_SIZE;
    this.enemyRestScaleY = ENEMY_DISPLAY_SIZE / ENEMY_TEXTURE_SIZE;
    this.enemyCenterY = ENEMY_CENTER_Y;
    this.enemyDisplaySize = ENEMY_DISPLAY_SIZE;

    this.bubbleViews = [];
    this.transientEffects = new Set();
    this.feedbackPhase = 'idle';
    this.correctReleaseCount = 0;
    this.wrongWobbleCount = 0;
    this.feedbackEpoch = 0;
    this.currentBoardKey = '';
    this.latestSnapshot = undefined;
    this.manualTime = false;
    this.combatText = undefined;
    this.lastCombatText = { message: '', y: 0 };
    this.recentSfx = [];
    this.audioKey = '';
    this.ambientBubbles = [];
    this.scaledTextures = new Map();
    this.haloTexture = undefined;
    this.bubbleTextureSize = BUBBLE_TEXTURE_SIZE;
    this.needsRender = true;
    this.lastFrameTime = null;

    this.createCanvasElement();
    this.initializeLayers();
    this.watchReducedMotion();

    this.controller.subscribe((update) => {
      this.latestSnapshot = update.snapshot;
      this.sync(update);
    });
    this.startLoop();
  }

  readReducedMotion() {
    if (typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  watchReducedMotion() {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotionQuery = query;
    this.handleReducedMotionChange = (event) => {
      this.reducedMotion = Boolean(event.matches);
      this.applyReducedMotion();
      this.needsRender = true;
    };
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', this.handleReducedMotionChange);
    } else if (typeof query.addListener === 'function') {
      query.addListener(this.handleReducedMotionChange);
    }
  }

  applyReducedMotion() {
    if (this.reducedMotion) {
      this.tweens.killTweensOf(this.ambientBubbles);
      this.ambientBubbles.forEach((bubble, index) => {
        const [x, y] = this.ambientRest[index];
        bubble.x = x;
        bubble.y = y;
      });
      this.clearTransientEffects();
      this.dropletEmitter.killAll();
      this.camera.reset();
      this.feedbackPhase = 'idle';
      if (this.enemyTransitionActive) this.finishEnemyDefeatTransition();
      if (this.enemy.visible) {
        this.stopEnemyMotion();
        this.enemy
          .clearTint()
          .setAlpha(1)
          .setAngle(0)
          .setPosition(WIDTH / 2, this.enemyCenterY)
          .setScale(this.enemyRestScaleX, this.enemyRestScaleY);
      }
      for (const view of this.bubbleViews) {
        const pendingPoints = view.pendingPoints;
        const pendingLarge = view.pendingLarge;
        this.tweens.killTweensOf(view.image);
        this.stopHaloPulse(view);
        if (view.cleared) {
          view.image.setVisible(false);
          if (pendingPoints !== undefined) {
            view.pendingPoints = undefined;
            this.correctReleaseCount += 1;
            this.floatScoreText(view.image.x, view.image.y, `+${pendingPoints}`, Boolean(pendingLarge));
          }
        } else {
          view.image.setVisible(true).setAlpha(1).setAngle(0).setScale(view.baseScale).clearTint();
        }
        if (view.halo) view.halo.setVisible(!view.cleared);
      }
      return;
    }
    this.startAmbientBubbles();
    if (this.enemy.visible && !this.enemyTransitionActive) this.restoreEnemyPose();
    for (const view of this.bubbleViews) {
      if (view.halo && !view.cleared) {
        view.halo.setVisible(true);
        this.startHaloPulse(view);
      }
    }
  }

  createCanvasElement() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.canvas.setAttribute('aria-label', '泡泡侠大战海洋怪游戏区：点击带金圈的泡泡攻击怪物');
    this.canvas.setAttribute('role', 'img');
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.handleResize = () => {
      this.fitCanvas();
      this.relayoutEnemy();
    };
    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.fitCanvas();
        this.relayoutEnemy();
      });
      this.resizeObserver.observe(this.container);
    }
    this.fitCanvas();
  }

  relayoutEnemy() {
    if (!this.enemy || !this.enemy.visible) return;
    if (this.enemyTransitionActive) {
      this.finishEnemyDefeatTransition();
      return;
    }
    this.stopEnemyBreathing();
    this.resolveEnemyLayout();
    this.enemy
      .setPosition(WIDTH / 2, this.enemyCenterY)
      .setDisplaySize(this.enemyDisplaySize, this.enemyDisplaySize);
    this.enemyRestScaleX = this.enemy.scaleX;
    this.enemyRestScaleY = this.enemy.scaleY;
    this.resolveCombatFeedbackY();
    if (!this.reducedMotion) this.startEnemyBreathing();
  }

  fitCanvas() {
    const rect = this.container.getBoundingClientRect();
    const containerWidth = rect.width > 0 ? rect.width : window.innerWidth || WIDTH;
    const containerHeight = rect.height > 0 ? rect.height : window.innerHeight || HEIGHT;
    const scale = Math.min(containerWidth / WIDTH, containerHeight / HEIGHT);
    const displayWidth = WIDTH * scale;
    const displayHeight = HEIGHT * scale;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const backingWidth = Math.max(1, Math.min(WIDTH, Math.round(displayWidth * pixelRatio)));
    const backingHeight = Math.max(1, Math.round((backingWidth * HEIGHT) / WIDTH));
    if (this.canvas.width !== backingWidth || this.canvas.height !== backingHeight) {
      this.canvas.width = backingWidth;
      this.canvas.height = backingHeight;
    }
    this.canvas.style.position = 'absolute';
    this.canvas.style.left = `${(containerWidth - displayWidth) / 2}px`;
    this.canvas.style.top = `${(containerHeight - displayHeight) / 2}px`;
    this.canvas.style.width = `${displayWidth}px`;
    this.canvas.style.height = `${displayHeight}px`;
    this.needsRender = true;
  }

  initializeLayers() {
    this.resolveEnemyLayout();
    const backgroundImage = this.getScaledTexture('garden-bg', WIDTH, HEIGHT);
    this.background = new Sprite('garden-bg', backgroundImage, WIDTH, HEIGHT, 0)
      .setPosition(WIDTH / 2, HEIGHT / 2)
      .setDisplaySize(WIDTH, HEIGHT);

    this.createAmbientBubbles();
    this.dropletCanvas = createDropletCanvas();
    this.haloTexture = createBubbleHaloTexture();

    // Warm the scaled texture caches before the first sync so starting a run
    // never pays image-resampling cost inside a frame tick.
    for (const monster of MONSTERS) {
      this.getScaledTexture(monster.texture, ENEMY_CACHE_SIZE);
    }
    const defaultBubbleSize = Math.ceil(((BOARD_SIZE - 70) / 4) * 0.76);
    this.getScaledTexture('bubble-normal', defaultBubbleSize);
    this.getScaledTexture('bubble-target', defaultBubbleSize);

    this.enemy = this.createSprite(MONSTERS[0].texture, ENEMY_TEXTURE_SIZE, ENEMY_TEXTURE_SIZE, 7)
      .setPosition(WIDTH / 2, this.enemyCenterY)
      .setDisplaySize(this.enemyDisplaySize, this.enemyDisplaySize)
      .setVisible(false);
    this.enemyRestScaleX = this.enemy.scaleX;
    this.enemyRestScaleY = this.enemy.scaleY;

    this.boardGlow = new GraphicsLayer();
    const boardImage = this.getScaledTexture('board-frame', BOARD_FRAME_SIZE, BOARD_FRAME_SIZE);
    this.board = new Sprite('board-frame', boardImage, BOARD_FRAME_SIZE, BOARD_FRAME_SIZE, 5)
      .setPosition(WIDTH / 2, BOARD_CENTER_Y);
    this.drawBoard();

    this.handleCanvasPointer = (event) => this.onCanvasPointer(event);
    this.canvas.addEventListener('pointerup', this.handleCanvasPointer, { passive: true });
  }

  getTexture(key) {
    return this.images?.get(key) || null;
  }

  createSprite(key, fallbackWidth, fallbackHeight, depth = 0) {
    return new Sprite(key, this.getTexture(key), fallbackWidth, fallbackHeight, depth);
  }

  // Downscaling the large source art once keeps every frame a cheap 1:1 blit.
  getScaledTexture(key, targetWidth, targetHeight = targetWidth) {
    const cacheKey = `${key}:${targetWidth}x${targetHeight}`;
    if (this.scaledTextures.has(cacheKey)) return this.scaledTextures.get(cacheKey);
    const source = this.getTexture(key);
    if (!source) {
      this.scaledTextures.set(cacheKey, null);
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(targetWidth));
    canvas.height = Math.max(1, Math.round(targetHeight));
    const context = canvas.getContext('2d');
    if (context) {
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    this.scaledTextures.set(cacheKey, canvas);
    return canvas;
  }

  startLoop() {
    this.lastFrameTime = null;
    const frame = (time) => {
      requestAnimationFrame(frame);
      const rawDelta = this.lastFrameTime === null ? 0 : Math.max(0, time - this.lastFrameTime);
      this.lastFrameTime = time;
      if (this.isFrozenPhase()) {
        this.frameClock.resetAccumulated();
      } else {
        const ruleDelta = this.frameClock.step(rawDelta);
        if (!this.manualTime && ruleDelta > 0) this.controller.tick(Math.min(ruleDelta, 100));
        const animationDelta = Math.min(rawDelta, 100);
        if (animationDelta > 0) {
          this.tweens.update(animationDelta);
          this.timers.update(animationDelta);
          this.dropletEmitter.update(animationDelta);
          this.camera.update(animationDelta);
        }
        this.needsRender = true;
      }
      if (this.needsRender) {
        this.render();
        this.needsRender = false;
      }
    };
    requestAnimationFrame(frame);
  }

  isFrozenPhase() {
    return this.latestSnapshot?.phase === 'idle';
  }

  setManualTime(value) {
    this.manualTime = value;
  }

  getFeedbackState() {
    return {
      transientEffects: this.transientEffects.size,
      activeDroplets: this.dropletEmitter.getAliveParticleCount(),
      phase: this.feedbackPhase,
      correctReleaseCount: this.correctReleaseCount,
      wrongWobbleCount: this.wrongWobbleCount,
      enemy: this.enemy ? {
        visible: this.enemy.visible,
        alpha: Number(this.enemy.alpha.toFixed(2)),
        x: Math.round(this.enemy.x),
        y: Math.round(this.enemy.y),
        restY: Math.round(this.enemyCenterY),
        displayWidth: Math.round(this.enemy.displayWidth),
        displayHeight: Math.round(this.enemy.displayHeight),
        restDisplayWidth: Math.round(this.enemy.width * this.enemyRestScaleX),
        restDisplayHeight: Math.round(this.enemy.height * this.enemyRestScaleY),
        scaleX: Number(this.enemy.scaleX.toFixed(3)),
        scaleY: Number(this.enemy.scaleY.toFixed(3)),
        breathing: this.enemyBreathing?.isPlaying() ?? false,
      } : null,
      performance: {
        fpsTarget: 120,
        fpsLimit: 120,
      },
      combatText: {
        visible: Boolean(this.combatText?.active),
        message: this.lastCombatText.message,
        anchorY: Math.round(this.lastCombatText.y),
      },
      audio: {
        recentSfx: this.recentSfx,
      },
      transformedBubbles: this.bubbleViews
        .map((view, index) => ({
          index,
          scaleX: Number((view.image.scaleX / view.baseScale).toFixed(2)),
          scaleY: Number((view.image.scaleY / view.baseScale).toFixed(2)),
          angle: Math.round(view.image.angle),
          alpha: Number(view.image.alpha.toFixed(2)),
          visible: view.image.visible,
        }))
        .filter((bubble) => bubble.visible && (
          bubble.scaleX !== 1 || bubble.scaleY !== 1 || bubble.angle !== 0 || bubble.alpha !== 1
        )),
    };
  }

  sync(update) {
    const snapshot = update.snapshot;
    this.needsRender = true;

    if (snapshot.phase === 'idle') {
      this.showIdle();
      this.syncAudio();
      return;
    }

    if (update.effect === 'start') this.resetFeedbackState();

    this.board.setVisible(true);
    this.boardGlow.setVisible(true);
    this.syncEnemy(snapshot, update);

    const boardKey = `${snapshot.board}:${snapshot.rows}x${snapshot.cols}`;
    if (boardKey !== this.currentBoardKey) {
      this.buildBubbles(snapshot);
      this.currentBoardKey = boardKey;
    }

    this.updateBubbles(snapshot, update);
    this.handleEffect(update);
    this.syncAudio();
  }

  showIdle() {
    this.feedbackEpoch += 1;
    this.enemyEpoch += 1;
    this.stopEnemyMotion();
    this.enemyTransitionActive = false;
    this.enemyTexture = '';
    this.pendingNextTexture = undefined;
    this.board.setVisible(false);
    this.boardGlow.setVisible(false);
    this.enemy.setVisible(false);
    this.clearBoard();
    this.clearTransientEffects();
    this.dropletEmitter.killAll();
    this.timers.clear();
    this.feedbackPhase = 'idle';
  }

  resetFeedbackState() {
    this.feedbackEpoch += 1;
    this.enemyEpoch += 1;
    this.stopEnemyMotion();
    this.enemyTransitionActive = false;
    this.enemyTexture = '';
    this.pendingNextTexture = undefined;
    this.feedbackPhase = 'idle';
    this.correctReleaseCount = 0;
    this.wrongWobbleCount = 0;
    this.recentSfx = [];
    this.timers.clear();
    this.clearTransientEffects();
    this.dropletEmitter.killAll();
    this.tweens.killTweensOf([this.board, this.enemy]);
    this.board.setDisplaySize(BOARD_FRAME_SIZE, BOARD_FRAME_SIZE);
    this.camera.reset();
    this.lastCombatText = { message: '', y: 0 };
    this.clearBoard();
    this.enemy.setVisible(false).setAlpha(1).setAngle(0).clearTint();
  }

  drawBoard() {
    this.boardGlow.clear();
    this.boardGlow.fillStyle(0x66cdbd, 0.2);
    this.boardGlow.fillRoundedRect(
      (WIDTH - BOARD_FRAME_SIZE) / 2 - 5,
      BOARD_CENTER_Y - BOARD_FRAME_SIZE / 2 + 16,
      BOARD_FRAME_SIZE + 10,
      BOARD_FRAME_SIZE,
      58,
    );
    this.board.setDisplaySize(BOARD_FRAME_SIZE, BOARD_FRAME_SIZE);
  }

  buildBubbles(snapshot) {
    this.clearBoard();
    if (snapshot.rows === 0 || snapshot.cols === 0) return;

    const innerSize = BOARD_PLAY_SIZE;
    const cellWidth = innerSize / snapshot.cols;
    const cellHeight = innerSize / snapshot.rows;
    const bubbleSizeArea = BOARD_SIZE - 70;
    const diameter = Math.min(bubbleSizeArea / snapshot.cols, bubbleSizeArea / snapshot.rows) * 0.76;
    const startX = WIDTH / 2 - innerSize / 2 + cellWidth / 2;
    const startY = BOARD_CENTER_Y - innerSize / 2 + cellHeight / 2;
    const textureSize = Math.ceil(diameter);
    this.bubbleTextureSize = textureSize;
    const normalTexture = this.getScaledTexture('bubble-normal', textureSize);
    const targetTexture = this.getScaledTexture('bubble-target', textureSize);

    for (const bubble of snapshot.bubbles) {
      const x = startX + bubble.col * cellWidth;
      const y = startY + bubble.row * cellHeight;
      const textureKey = bubble.isTarget ? 'bubble-target' : 'bubble-normal';
      const image = new Sprite(
        textureKey,
        bubble.isTarget ? targetTexture : normalTexture,
        BUBBLE_TEXTURE_SIZE,
        BUBBLE_TEXTURE_SIZE,
        10,
      ).setPosition(x, y).setDisplaySize(diameter, diameter);

      let halo = null;
      let haloScaleX = 0;
      let haloScaleY = 0;
      if (bubble.isTarget && this.haloTexture) {
        const haloSize = diameter * BUBBLE_HALO_SCALE;
        halo = new Sprite(
          'bubble-halo',
          this.haloTexture,
          BUBBLE_HALO_TEXTURE_SIZE,
          BUBBLE_HALO_TEXTURE_SIZE,
          9,
        ).setPosition(x, y).setDisplaySize(haloSize, haloSize);
        haloScaleX = halo.scaleX;
        haloScaleY = halo.scaleY;
      }

      const view = {
        image,
        halo,
        haloScaleX,
        haloScaleY,
        haloPulse: undefined,
        baseScale: image.scaleX,
        cleared: false,
      };
      this.bubbleViews.push(view);
      if (halo) this.startHaloPulse(view);
    }
  }

  startHaloPulse(view) {
    if (!view.halo || this.reducedMotion) return;
    this.stopHaloPulse(view);
    view.halo.setAlpha(0.9);
    view.haloPulse = this.tweens.add({
      targets: view.halo,
      scaleX: view.haloScaleX * 1.045,
      scaleY: view.haloScaleY * 1.045,
      alpha: 1,
      duration: 1150,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.InOut',
    });
  }

  stopHaloPulse(view) {
    if (view.haloPulse) {
      view.haloPulse.stop();
      view.haloPulse = undefined;
    }
    if (view.halo) view.halo.setScale(view.haloScaleX, view.haloScaleY).setAlpha(1);
  }

  setBubbleTexture(view, key) {
    const size = this.bubbleTextureSize;
    view.image.setTexture(key, this.getScaledTexture(key, size), BUBBLE_TEXTURE_SIZE, BUBBLE_TEXTURE_SIZE);
  }

  updateBubbles(snapshot, update) {
    for (const bubble of snapshot.bubbles) {
      const view = this.bubbleViews[bubble.index];
      if (!view || !bubble.cleared || view.cleared) continue;
      view.cleared = true;
      if (view.halo) {
        this.stopHaloPulse(view);
        view.halo.setVisible(false);
      }
      const animateClear = update.effectIndex === bubble.index && HIT_EFFECTS.includes(update.effect);
      if (animateClear) continue;
      if (this.reducedMotion) {
        view.image.setVisible(false);
      } else {
        this.tweens.add({
          targets: view.image,
          alpha: 0,
          scaleX: view.image.scaleX * 1.35,
          scaleY: view.image.scaleY * 1.35,
          duration: 180,
          ease: 'Back.In',
          onComplete: () => view.image.setVisible(false),
        });
      }
    }
  }

  render() {
    const context = this.ctx;
    if (!context) return;
    context.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = '#cdefe4';
    context.fillRect(0, 0, WIDTH, HEIGHT);

    context.save();
    if (this.camera.shake.running) {
      context.translate(this.camera.shake.offsetX, this.camera.shake.offsetY);
    }
    drawSprite(context, this.background, this.tintCache);
    for (const bubble of this.ambientBubbles) drawCircle(context, bubble);
    drawGraphicsLayer(context, this.boardGlow);
    drawSprite(context, this.board, this.tintCache);

    const dynamic = [];
    if (this.enemy.active && this.enemy.visible) {
      dynamic.push({ depth: this.enemy.depth, draw: () => drawSprite(context, this.enemy, this.tintCache) });
    }
    for (const view of this.bubbleViews) {
      if (view.halo && view.halo.active && view.halo.visible) {
        dynamic.push({ depth: view.halo.depth, draw: () => drawSprite(context, view.halo, this.tintCache) });
      }
      if (view.image.active && view.image.visible) {
        dynamic.push({ depth: view.image.depth, draw: () => drawSprite(context, view.image, this.tintCache) });
      }
    }
    if (this.dropletEmitter.particles.length > 0) {
      dynamic.push({ depth: 32, draw: () => this.drawDroplets(context) });
    }
    for (const effect of this.transientEffects) {
      if (!effect || !effect.active) continue;
      dynamic.push({ depth: effect.depth ?? 0, draw: () => this.drawTransient(context, effect) });
    }
    dynamic.sort((a, b) => a.depth - b.depth);
    for (const item of dynamic) item.draw();
    context.restore();
  }

  drawTransient(context, effect) {
    if (effect instanceof TextSprite) drawText(context, effect);
    else if (effect instanceof CircleView) drawCircle(context, effect);
  }

  drawDroplets(context) {
    for (const particle of this.dropletEmitter.particles) {
      const image = this.tintCache.get(this.dropletCanvas, particle.tint, false, 'bubble-droplet');
      if (!image) continue;
      context.save();
      context.globalAlpha = particle.alpha;
      context.translate(particle.x, particle.y);
      context.rotate((particle.rotate * Math.PI) / 180);
      context.scale(particle.scale, particle.scale);
      context.drawImage(image, -11, -14, 22, 28);
      context.restore();
    }
  }

  handleEffect(update) {
    const { effect, effectIndex } = update;
    const snapshot = update.snapshot;
    if (effect === 'next-board') {
      this.clearTransientEffects();
      this.dropletEmitter.killAll();
      this.feedbackPhase = 'idle';
      return;
    }
    if (effect === 'none' || effect === 'start') return;

    if (HIT_EFFECTS.includes(effect)) {
      const large = effect === 'board-clear' || effect === 'monster-defeated';
      if (effectIndex !== undefined) this.animateCorrectAt(effectIndex, large, snapshot.lastScoreDelta);
      const variation = ((Math.max(0, snapshot.combo - 1) + (effectIndex ?? 0)) % 3) + 1;
      this.playSfx(`correct-pop-${variation}`, 0.4);
      this.playSfx('enemy-hit', 0.22);

      if (effect === 'monster-defeated') {
        const defeated = snapshot.lastDefeated;
        this.animateEnemyDefeated(defeated, snapshot);
        this.floatCombatText(
          `击败！+${snapshot.lastDefeatBonus}`,
          '#ff6f7d',
          38,
        );
        if (!this.reducedMotion) this.camera.shakeFor(90, 0.002);
        const epoch = this.enemyEpoch;
        this.timers.delayedCall(80, () => {
          if (epoch !== this.enemyEpoch) return;
          this.playSfx('level-up', 0.45);
        });
      } else if (snapshot.lastDamage > 0) {
        this.animateEnemyHit(snapshot.lastDamage);
      }
      return;
    }

    if (effect === 'mistake') {
      const scoreDelta = snapshot.lastScoreDelta;
      this.clearCombatText();
      if (effectIndex !== undefined) {
        if (!this.reducedMotion) this.animateWrongAt(effectIndex);
        this.floatMistakeNear(effectIndex, scoreDelta);
      }
      this.playSfx('wrong-wobble', scoreDelta < 0 ? 0.38 : 0.28);
    }
  }

  clearCombatText() {
    if (!this.combatText) return;
    this.tweens.killTweensOf(this.combatText);
    this.destroyTransient(this.combatText);
  }

  animateCorrectAt(index, large, points) {
    const view = this.bubbleViews[index];
    if (!view) return;
    const image = view.image;
    const baseScale = view.baseScale;
    const { x, y } = image;
    const feedbackEpoch = this.feedbackEpoch;
    view.pendingPoints = points;
    view.pendingLarge = large;
    this.tweens.killTweensOf(image);
    if (view.halo) {
      this.stopHaloPulse(view);
      view.halo.setVisible(false);
    }
    this.setBubbleTexture(view, 'bubble-target');
    image.setVisible(true).setAlpha(1).setAngle(0).setScale(baseScale).clearTint();

    if (this.reducedMotion) {
      image.setVisible(false);
      view.pendingPoints = undefined;
      this.correctReleaseCount += 1;
      this.floatScoreText(x, y, `+${points}`, large);
      return;
    }

    image.setScale(baseScale * 1.08, baseScale * 0.78);
    this.feedbackPhase = 'pressed-correct';
    this.tweens.add({
      targets: image,
      scaleX: baseScale * 1.1,
      scaleY: baseScale * 0.76,
      duration: 90,
      ease: 'Sine.In',
      onComplete: () => {
        if (feedbackEpoch !== this.feedbackEpoch) return;
        this.releaseCorrectBubble(view, large, points);
      },
    });
  }

  releaseCorrectBubble(view, large, points) {
    const { image, baseScale } = view;
    const { x, y } = image;
    const diameter = image.width * baseScale;
    view.pendingPoints = undefined;
    this.feedbackPhase = 'released-correct';
    this.correctReleaseCount += 1;
    if (this.reducedMotion) {
      image.setVisible(false);
      this.floatScoreText(x, y, `+${points}`, large);
      return;
    }
    const ring = new CircleView(x, y, diameter * 0.34, null, 0, 29)
      .setStrokeStyle(large ? 13 : 10, 0xffffff, 0.92)
      .setScale(0.55);
    const glow = new CircleView(x, y, diameter * 0.3, large ? 0xffd66b : 0x9bf1e2, 0.34, 28);
    this.transientEffects.add(ring);
    this.transientEffects.add(glow);

    this.dropletEmitter.explode(large ? 24 : 14, x, y);

    this.tweens.add({
      targets: image,
      scaleX: baseScale * 1.32,
      scaleY: baseScale * 1.24,
      alpha: 0,
      duration: 150,
      ease: 'Cubic.Out',
      onComplete: () => image.setVisible(false),
    });
    this.destroyAfterTween(ring, { scale: large ? 2.6 : 2.15, alpha: 0, duration: large ? 320 : 260, ease: 'Cubic.Out' });
    this.destroyAfterTween(glow, { scale: large ? 2.8 : 2.3, alpha: 0, duration: 210, ease: 'Sine.Out' });
    this.floatScoreText(x, y, `+${points}`, large);
  }

  floatScoreText(x, y, text, large) {
    const points = new TextSprite({
      x,
      y: y - 12,
      text,
      fontFamily: FONT_FAMILY,
      fontSize: large ? 38 : 30,
      fontStyle: 'bold',
      color: '#ff6f7d',
      stroke: '#fffdf4',
      strokeThickness: 7,
      depth: 35,
      alpha: this.reducedMotion ? 1 : 0,
    }).setScale(this.reducedMotion ? 1 : 0.6);
    this.transientEffects.add(points);
    if (this.reducedMotion) {
      this.timers.delayedCall(650, () => this.destroyTransient(points));
      return;
    }
    this.tweens.add({
      targets: points,
      y: y - 54,
      alpha: 1,
      scale: 1,
      duration: 125,
      ease: 'Back.Out',
      onComplete: () => {
        this.tweens.add({
          targets: points,
          y: y - 84,
          alpha: 0,
          duration: 210,
          delay: 65,
          ease: 'Cubic.In',
          onComplete: () => this.destroyTransient(points),
        });
      },
    });
  }

  animateWrongAt(index) {
    const view = this.bubbleViews[index];
    if (!view) return;
    const { image, baseScale } = view;
    const { x, y } = image;
    this.tweens.killTweensOf(image);
    image.setVisible(true).setAlpha(1).setAngle(0).setScale(baseScale).setTint(0xffb7d6);

    image.setScale(baseScale * 1.12, baseScale * 0.76);
    this.feedbackPhase = 'wobbling-wrong';
    this.wrongWobbleCount += 1;
    this.createWrongRipple(x, y, image.width * baseScale);
    this.tweens.add({
      targets: image,
      scaleX: baseScale * 0.86,
      scaleY: baseScale * 1.14,
      angle: -7,
      duration: 82,
      ease: 'Back.Out',
      onComplete: () => this.tweens.add({
        targets: image,
        scaleX: baseScale * 1.08,
        scaleY: baseScale * 0.93,
        angle: 6,
        duration: 88,
        ease: 'Sine.InOut',
        onComplete: () => this.tweens.add({
          targets: image,
          scaleX: baseScale * 0.97,
          scaleY: baseScale * 1.03,
          angle: -3,
          duration: 100,
          ease: 'Sine.InOut',
          onComplete: () => this.tweens.add({
            targets: image,
            scaleX: baseScale,
            scaleY: baseScale,
            angle: 0,
            duration: 125,
            ease: 'Back.Out',
            onComplete: () => image.clearTint(),
          }),
        }),
      }),
    });
  }

  floatMistakeNear(index, scoreDelta) {
    const view = this.bubbleViews[index];
    if (!view) return;
    const { x, y } = view.image;
    const deducted = scoreDelta < 0;
    const text = new TextSprite({
      x,
      y: y - 12,
      text: deducted ? `失误 -${Math.abs(scoreDelta)}` : '不加分',
      fontFamily: FONT_FAMILY,
      fontSize: deducted ? 30 : 28,
      fontStyle: 'bold',
      color: deducted ? '#c24557' : '#3d4a7a',
      stroke: '#fffdf4',
      strokeThickness: 7,
      depth: 35,
      alpha: this.reducedMotion ? 1 : 0,
    }).setScale(this.reducedMotion ? 1 : 0.6);
    this.transientEffects.add(text);
    if (this.reducedMotion) {
      this.timers.delayedCall(650, () => this.destroyTransient(text));
      return;
    }
    this.tweens.add({
      targets: text,
      y: y - 42,
      alpha: 1,
      scale: 1,
      duration: 110,
      ease: 'Back.Out',
      onComplete: () => {
        this.tweens.add({
          targets: text,
          y: y - 64,
          alpha: 0,
          duration: 180,
          delay: 160,
          ease: 'Cubic.In',
          onComplete: () => this.destroyTransient(text),
        });
      },
    });
  }

  syncEnemy(snapshot, update) {
    if (update.effect === 'monster-defeated' || this.enemyTransitionActive) return;
    if (update.effect === 'start' || this.enemyTexture !== snapshot.monsterTexture) {
      this.showEnemy(snapshot.monsterTexture);
    }
  }

  applyEnemyTexture(textureKey) {
    this.enemyTexture = textureKey;
    this.enemy
      .setTexture(
        textureKey,
        this.getScaledTexture(textureKey, ENEMY_CACHE_SIZE),
        ENEMY_TEXTURE_SIZE,
        ENEMY_TEXTURE_SIZE,
      )
      .setVisible(true)
      .setAlpha(1)
      .setAngle(0)
      .setPosition(WIDTH / 2, this.enemyCenterY)
      .setDisplaySize(this.enemyDisplaySize, this.enemyDisplaySize)
      .setDepth(7)
      .clearTint();
    this.enemyRestScaleX = this.enemy.scaleX;
    this.enemyRestScaleY = this.enemy.scaleY;
  }

  showEnemy(textureKey) {
    this.enemyEpoch += 1;
    const epoch = this.enemyEpoch;
    this.stopEnemyMotion();
    this.enemyTransitionActive = false;
    this.resolveEnemyLayout();
    this.applyEnemyTexture(textureKey);
    this.resolveCombatFeedbackY();
    if (this.reducedMotion) return;
    this.enemy
      .setAlpha(0)
      .setScale(this.enemyRestScaleX * 0.72, this.enemyRestScaleY * 0.72)
      .setY(this.enemyCenterY - 14);
    this.tweens.add({
      targets: this.enemy,
      alpha: 1,
      y: this.enemyCenterY,
      scaleX: this.enemyRestScaleX,
      scaleY: this.enemyRestScaleY,
      duration: 300,
      ease: 'Back.Out',
      onComplete: () => {
        if (epoch !== this.enemyEpoch) return;
        this.startEnemyBreathing();
      },
    });
  }

  animateEnemyHit(damage) {
    if (this.enemyTransitionActive) this.finishEnemyDefeatTransition();
    if (!this.enemy.visible) return;
    const epoch = this.enemyEpoch;
    if (!this.reducedMotion) {
      this.stopEnemyMotion();
      const motionEpoch = this.enemyMotionEpoch;
      this.enemy
        .clearTint()
        .setDepth(7)
        .setPosition(WIDTH / 2, this.enemyCenterY)
        .setScale(this.enemyRestScaleX, this.enemyRestScaleY)
        .setAlpha(1);
      this.tweens.add({
        targets: this.enemy,
        x: this.enemy.x + 15,
        scaleX: this.enemyRestScaleX * 0.92,
        scaleY: this.enemyRestScaleY * 1.08,
        duration: 55,
        yoyo: true,
        ease: 'Sine.Out',
        onComplete: () => {
          if (epoch !== this.enemyEpoch || motionEpoch !== this.enemyMotionEpoch) return;
          this.enemy.setX(WIDTH / 2);
          this.restoreEnemyPose();
        },
      });
    }
    this.floatCombatText(`-${damage}`, '#7358b8', 32);
  }

  animateEnemyDefeated(defeated, snapshot) {
    this.enemyEpoch += 1;
    const epoch = this.enemyEpoch;
    this.stopEnemyMotion();
    this.enemyTransitionActive = true;
    this.resolveEnemyLayout();
    const oldTexture = defeated?.texture || this.enemyTexture || snapshot.monsterTexture;
    const nextTexture = snapshot.monsterTexture;
    this.pendingNextTexture = nextTexture;
    this.applyEnemyTexture(oldTexture);

    const burstX = WIDTH / 2;
    const burstY = this.enemyCenterY;
    if (!this.reducedMotion) {
      const ring = new CircleView(burstX, burstY, 92, null, 0, 30)
        .setStrokeStyle(12, 0xffd66b, 0.9)
        .setScale(0.6);
      const glow = new CircleView(burstX, burstY, 100, 0x9bf1e2, 0.3, 29);
      this.transientEffects.add(ring);
      this.transientEffects.add(glow);
      this.destroyAfterTween(ring, { scale: 2.2, alpha: 0, duration: 320, ease: 'Cubic.Out' });
      this.destroyAfterTween(glow, { scale: 1.9, alpha: 0, duration: 240, ease: 'Sine.Out' });
      this.dropletEmitter.explode(42, burstX, burstY, 66);
    }

    if (this.reducedMotion) {
      this.enterNextMonster(epoch, nextTexture);
      return;
    }

    this.tweens.add({
      targets: this.enemy,
      alpha: 0,
      y: this.enemyCenterY - 30,
      angle: 7,
      scaleX: this.enemyRestScaleX * 1.14,
      scaleY: this.enemyRestScaleY * 1.14,
      duration: 180,
      ease: 'Back.In',
      onComplete: () => {
        if (epoch !== this.enemyEpoch) return;
        this.enterNextMonster(epoch, nextTexture);
      },
    });
  }

  enterNextMonster(epoch, nextTexture) {
    if (epoch !== this.enemyEpoch) return;
    this.enemyTransitionActive = false;
    this.pendingNextTexture = undefined;
    this.resolveEnemyLayout();
    this.applyEnemyTexture(nextTexture);
    this.resolveCombatFeedbackY();
    if (this.reducedMotion) return;
    this.enemy
      .setAlpha(0)
      .setScale(this.enemyRestScaleX * 0.72, this.enemyRestScaleY * 0.72)
      .setY(this.enemyCenterY - 14);
    this.tweens.add({
      targets: this.enemy,
      alpha: 1,
      y: this.enemyCenterY,
      scaleX: this.enemyRestScaleX,
      scaleY: this.enemyRestScaleY,
      duration: 300,
      ease: 'Back.Out',
      onComplete: () => {
        if (epoch !== this.enemyEpoch) return;
        this.startEnemyBreathing();
      },
    });
  }

  finishEnemyDefeatTransition() {
    if (!this.enemyTransitionActive) return;
    const nextTexture = this.pendingNextTexture
      ?? this.latestSnapshot?.monsterTexture
      ?? this.enemyTexture;
    this.enemyEpoch += 1;
    this.stopEnemyMotion();
    this.enemyTransitionActive = false;
    this.pendingNextTexture = undefined;
    this.resolveEnemyLayout();
    this.applyEnemyTexture(nextTexture);
    this.resolveCombatFeedbackY();
    if (!this.reducedMotion) this.startEnemyBreathing();
  }

  restoreEnemyPose() {
    if (!this.enemy.active || !this.enemy.visible) return;
    this.stopEnemyMotion();
    this.enemy
      .clearTint()
      .setDepth(7)
      .setAlpha(1)
      .setAngle(0)
      .setPosition(WIDTH / 2, this.enemyCenterY)
      .setScale(this.enemyRestScaleX, this.enemyRestScaleY);
    this.startEnemyBreathing();
  }

  startEnemyBreathing() {
    if (this.reducedMotion || !this.enemy.visible || this.latestSnapshot?.phase === 'idle') return;
    this.stopEnemyBreathing();
    this.enemy
      .setPosition(WIDTH / 2, this.enemyCenterY)
      .setScale(this.enemyRestScaleX, this.enemyRestScaleY);
    this.enemyBreathing = this.tweens.add({
      targets: this.enemy,
      y: this.enemyCenterY - 5,
      scaleX: this.enemyRestScaleX * 1.018,
      scaleY: this.enemyRestScaleY * 0.982,
      duration: 1100,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.InOut',
    });
  }

  stopEnemyMotion() {
    this.enemyMotionEpoch += 1;
    this.stopEnemyBreathing();
    this.tweens.killTweensOf(this.enemy);
  }

  stopEnemyBreathing() {
    this.enemyBreathing?.stop();
    this.enemyBreathing = undefined;
  }

  resolveEnemyLayout() {
    const canvasRect = this.canvas.getBoundingClientRect();
    const enemyHudRect = document.getElementById('enemy-status')?.getBoundingClientRect();
    if (!enemyHudRect || canvasRect.height <= 0) {
      this.enemyCenterY = ENEMY_CENTER_Y;
      this.enemyDisplaySize = ENEMY_DISPLAY_SIZE;
      return;
    }
    const logicalScale = HEIGHT / canvasRect.height;
    const boardTop = BOARD_CENTER_Y - BOARD_FRAME_SIZE / 2;
    const hudBottom = (enemyHudRect.bottom - canvasRect.top) * logicalScale;
    const gap = boardTop - hudBottom;
    this.enemyDisplaySize = Math.max(180, Math.min(ENEMY_DISPLAY_SIZE, gap - 36));
    const preferredCenter = (hudBottom + boardTop) / 2 + 8;
    this.enemyCenterY = clamp(
      preferredCenter,
      hudBottom + this.enemyDisplaySize / 2 + 10,
      boardTop - this.enemyDisplaySize / 2 - 10,
    );
  }

  floatCombatText(message, color, size) {
    this.clearCombatText();
    const y = this.resolveCombatFeedbackY();
    const text = new TextSprite({
      x: WIDTH / 2,
      y,
      text: message,
      fontFamily: FONT_FAMILY,
      fontSize: size,
      fontStyle: 'bold',
      color,
      stroke: '#fffdf4',
      strokeThickness: 7,
      depth: 40,
      alpha: 1,
    }).setScale(this.reducedMotion ? 1 : 0.65);
    this.combatText = text;
    this.lastCombatText = { message, y };
    this.transientEffects.add(text);
    if (this.reducedMotion) {
      this.timers.delayedCall(700, () => this.destroyTransient(text));
      return;
    }
    this.tweens.add({
      targets: text,
      y,
      scale: 1,
      duration: 140,
      ease: 'Back.Out',
      onComplete: () => this.destroyAfterTween(text, { y: y - 20, alpha: 0, duration: 200, delay: 180, ease: 'Cubic.In' }),
    });
  }

  resolveCombatFeedbackY() {
    const canvasRect = this.canvas.getBoundingClientRect();
    const enemyHudRect = document.getElementById('enemy-status')?.getBoundingClientRect();
    const enemyRestHeight = this.enemy.height * this.enemyRestScaleY;
    const enemyTop = this.enemyCenterY - enemyRestHeight / 2;
    const hudBottom = enemyHudRect && canvasRect.height > 0
      ? (enemyHudRect.bottom - canvasRect.top) / canvasRect.height * HEIGHT
      : 0;
    return !enemyHudRect || canvasRect.height <= 0
      ? enemyTop - 24
      : clamp(
        Math.max(enemyTop - 24, hudBottom + 40),
        80,
        this.enemyCenterY - 32,
      );
  }

  createWrongRipple(x, y, diameter) {
    const ring = new CircleView(x, y, diameter * 0.38, null, 0, 28)
      .setStrokeStyle(9, 0x9b86d9, 0.72)
      .setScale(0.7);
    this.transientEffects.add(ring);
    this.destroyAfterTween(ring, { scaleX: 1.75, scaleY: 1.35, alpha: 0, duration: 280, ease: 'Cubic.Out' });
  }

  destroyAfterTween(target, config) {
    this.tweens.add({ ...config, targets: target, onComplete: () => this.destroyTransient(target) });
  }

  destroyTransient(target) {
    this.transientEffects.delete(target);
    if (target === this.combatText) this.combatText = undefined;
    target.destroy();
  }

  syncAudio() {
    const shouldPlay = this.latestSnapshot?.phase !== 'idle';
    const audioKey = shouldPlay ? 'playing' : 'idle';
    if (audioKey === this.audioKey) return;
    this.audioKey = audioKey;
    if (shouldPlay) this.audio?.syncMusic(true, 0.4, true);
    else this.audio?.stopMusic();
  }

  playSfx(key, volume) {
    this.recentSfx.push(key);
    if (this.recentSfx.length > MAX_RECENT_SFX) this.recentSfx.shift();
    this.audio?.playSfx(key, volume);
  }

  onCanvasPointer(event) {
    const snapshot = this.controller.getSnapshot();
    if (snapshot.phase !== 'playing') return;
    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const pointerX = ((event.clientX - bounds.left) / bounds.width) * WIDTH;
    const pointerY = ((event.clientY - bounds.top) / bounds.height) * HEIGHT;
    let selectedIndex = -1;
    let selectedDistance = Number.POSITIVE_INFINITY;

    for (let index = 0; index < this.bubbleViews.length; index += 1) {
      const bubble = snapshot.bubbles[index];
      const view = this.bubbleViews[index];
      if (!bubble || bubble.cleared || !view || !view.image.visible) continue;
      const distance = distanceBetween(pointerX, pointerY, view.image.x, view.image.y);
      if (distance <= view.image.displayWidth * 0.52 && distance < selectedDistance) {
        selectedIndex = index;
        selectedDistance = distance;
      }
    }

    if (selectedIndex < 0) return;
    this.playSfx('tap', 0.2);
    this.controller.select(selectedIndex);
  }

  clearBoard() {
    for (const view of this.bubbleViews) {
      this.tweens.killTweensOf(view.image);
      if (view.halo) {
        this.stopHaloPulse(view);
        this.tweens.killTweensOf(view.halo);
        view.halo.destroy();
      }
      view.image.destroy();
    }
    this.bubbleViews = [];
    this.currentBoardKey = '';
  }

  clearTransientEffects() {
    for (const effect of this.transientEffects) {
      this.tweens.killTweensOf(effect);
      effect.destroy();
    }
    this.transientEffects.clear();
    this.combatText = undefined;
  }

  createAmbientBubbles() {
    this.ambientRest = [
      [74, 252, 20, 0x63d6c5],
      [650, 420, 13, 0xff8e8a],
      [92, 1030, 16, 0xffd66b],
      [625, 1010, 22, 0x8fa7f2],
    ];
    for (const [x, y, radius, color] of this.ambientRest) {
      this.ambientBubbles.push(new CircleView(x, y, radius, color, 0.18, 2).setStrokeStyle(2, 0xffffff, 0.45));
    }
    this.startAmbientBubbles();
  }

  startAmbientBubbles() {
    this.tweens.killTweensOf(this.ambientBubbles);
    this.ambientBubbles.forEach((bubble, index) => {
      const [x, y, radius] = this.ambientRest[index];
      bubble.x = x;
      bubble.y = y;
      if (this.reducedMotion) return;
      this.tweens.add({
        targets: bubble,
        y: y - 18,
        x: x + 7,
        duration: 2600 + radius * 35,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.InOut',
      });
    });
  }
}
