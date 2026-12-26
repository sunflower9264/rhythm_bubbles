import { distanceBetween } from './effects.js';
import {
  ARMOR_DROPLET_TINTS, BOARD_CENTER_Y, BOARD_FRAME_SIZE, BOARD_PLAY_SIZE,
  BUBBLE_HALO_SCALE, BUBBLE_HALO_TEXTURE_SIZE, BUBBLE_TEXTURE_SIZE, ENEMY_CENTER_Y,
  FREEZE_DROPLET_TINTS, INK_DROPLET_TINTS, PARRY_DROPLET_TINTS, POP_FRAMES,
  RAINBOW_DROPLET_TINTS, VFX_TEXTURE_SIZE, VORTEX_DROPLET_TINTS, WIDTH,
  createBubbleHaloTexture, resolveBubbleTextures,
} from './renderCatalog.js';
import {
  ChainArcView, Sprite, VortexSpiralView,
  drawBoardBuffFrame, drawBoardGlow, drawBubbleTraitOverlay, drawBubbleTraitUnderlay,
  drawSprite, drawStreamRibbon,
} from './views.js';

function getTraitScaleFactor(kind, traitState) {
  if (kind === 'giant') return 1.16;
  if (kind === 'mini') return 0.8;
  if (kind === 'puffer') {
    const phase = traitState?.phase;
    if (phase === 'small') return 0.86;
    if (phase === 'golden') return 1.16;
    if (phase === 'over') return 1.24;
  }
  return 1;
}

function isDuelCoreKind(kind) {
  return kind === 'counter' || kind === 'prism-core';
}

export class BoardView {
  constructor(scene) {
    this.scene = scene;
    this.atlas = scene.atlas;
    this.tweens = scene.tweens;
    this.animator = scene.animator;
    this.timers = scene.timers;

    this.haloTexture = createBubbleHaloTexture();
    this.boardKind = 'normal';
    this.bubbleTextureSize = BUBBLE_TEXTURE_SIZE;
    this.cellHeight = BOARD_PLAY_SIZE / 4;
    this.startY = BOARD_CENTER_Y - BOARD_PLAY_SIZE / 2 + this.cellHeight / 2;
    this.bubbleViews = [];
    this.currentBoardKey = '';
    this.feedbackPhase = 'idle';
    this.correctReleaseCount = 0;
    this.wrongWobbleCount = 0;

    const boardImage = this.atlas.getScaledTexture('board-frame', BOARD_FRAME_SIZE, BOARD_FRAME_SIZE);
    this.board = new Sprite('board-frame', boardImage, BOARD_FRAME_SIZE, BOARD_FRAME_SIZE, 5).setPosition(WIDTH / 2, BOARD_CENTER_Y);
    this.setBoardKind('normal');
  }

  setVisible(visible) {
    this.board.setVisible(visible);
  }

  setBoardKind(boardKind = 'normal') {
    this.boardKind = boardKind;
    this.board.setDisplaySize(BOARD_FRAME_SIZE, BOARD_FRAME_SIZE);
    this.boardBaseScaleX = this.board.scaleX;
    this.boardBaseScaleY = this.board.scaleY;
  }

  pulseBoard(scaleFactor, duration) {
    if (this.scene.reducedMotion) return;
    this.tweens.killTweensOf(this.board);
    this.board.setScale(this.boardBaseScaleX * scaleFactor, this.boardBaseScaleY * scaleFactor);
    this.tweens.add({ targets: this.board, scaleX: this.boardBaseScaleX, scaleY: this.boardBaseScaleY, duration, ease: 'Jelly.Out' });
  }

  getView(index) {
    return this.bubbleViews[index] ?? null;
  }

  resetMetrics() {
    this.feedbackPhase = 'idle';
    this.correctReleaseCount = 0;
    this.wrongWobbleCount = 0;
  }

  stopBubbleMotion(view, busy = false) {
    this.animator.stop(view.image);
    this.tweens.killTweensOf(view.image);
    view.isPressed = false;
    view.isBusy = busy;
  }

  getRestScale(view) {
    const swell = view.coreHitsDone > 0 ? 1 + Math.min(view.coreHitsDone, 2) * 0.1 : 1;
    const traitFactor = view.traitScaleFactor ?? 1;
    return view.baseScale * traitFactor * swell;
  }

  getRestAlpha(view) {
    return view.kind === 'decoy' ? 0.78 : 1;
  }

  applyRestVisual(view) {
    if (view.kind === 'decoy') view.image.setTint(0xdcc8ff);
    else view.image.clearTint();
    view.image.setAlpha(this.getRestAlpha(view));
  }

  resetBubbleSprite(view) {
    const scale = this.getRestScale(view);
    view.image.setVisible(true).setAngle(0).setPosition(view.restX, view.restY).setScale(scale);
    this.applyRestVisual(view);
  }

  hideHalo(view) {
    if (!view.halo) return;
    this.stopHaloPulse(view);
    view.halo.setVisible(false);
  }

  floatScore(x, y, amount, large) {
    this.scene.spawnFloatingText({
      x, y: y - 12, text: `+${amount}`, fontSize: large ? 36 : 28, color: '#ff6f7d',
      steps: [{ y: y - 52, alpha: 1, scale: 1, duration: 125, ease: 'Back.Out' }, { y: y - 82, alpha: 0, duration: 210, delay: 65, ease: 'Cubic.In' }],
    });
  }

  completeReducedClear(view, amount, large) {
    view.image.setVisible(false);
    view.pendingPoints = undefined;
    this.correctReleaseCount += 1;
    if (amount > 0) this.floatScore(view.restX, view.restY, amount, large);
  }

  drawBoard(context, tintCache) {
    if (!this.board.visible) return;
    drawBoardGlow(context, this.boardKind, WIDTH, BOARD_CENTER_Y, BOARD_FRAME_SIZE);
    drawSprite(context, this.board, tintCache);
  }

  drawBoardOverlays(context, snapshot, timeMs = 0) {
    if (!this.board.visible || !snapshot) return;
    const freezeMs = snapshot.activeBuffs?.freezeMs ?? 0;
    const rainbowMs = snapshot.activeBuffs?.rainbowMs ?? 0;
    if (freezeMs > 0 || rainbowMs > 0 || snapshot.boardKind === 'frenzy') {
      drawBoardBuffFrame(context, {
        freezeMs,
        rainbowMs,
        boardKind: snapshot.boardKind,
        width: WIDTH,
        boardCenterY: BOARD_CENTER_Y,
        boardFrameSize: BOARD_FRAME_SIZE,
        timeMs,
        reducedMotion: this.scene.reducedMotion,
      });
    }
  }

  drawBubbles(context, tintCache, snapshot = null, timeMs = 0) {
    const reduced = this.scene.reducedMotion;

    // 1. Gold halos (let faint halo peek through even under inked blobs!)
    for (const view of this.bubbleViews) {
      if (view.halo?.active && view.halo.visible && !view.cleared) {
        drawSprite(context, view.halo, tintCache);
      }
    }

    // 2. Manta stream ribbon inside the board ONLY (NO tether to monster!)
    const streamViews = this.bubbleViews
      .filter((view) => !view.cleared && view.image.visible && view.kind === 'stream' && Number.isInteger(view.traitState?.order))
      .sort((a, b) => (a.traitState.order ?? 99) - (b.traitState.order ?? 99));
    if (streamViews.length >= 2) {
      drawStreamRibbon(context, streamViews, timeMs, reduced);
    }

    // 3. Per-bubble trait underlays
    for (const view of this.bubbleViews) {
      if (!view.cleared && view.image.visible) {
        drawBubbleTraitUnderlay(context, view, timeMs, reduced);
      }
    }

    // 4. Bubble sprites
    for (const view of this.bubbleViews) {
      if (view.image.active && view.image.visible) drawSprite(context, view.image, tintCache);
    }

    // 5. Coat & crack sprites
    for (const view of this.bubbleViews) {
      if (view.coatSprite?.active && view.coatSprite.visible && view.image.visible) {
        this.syncCoatTransform(view);
        drawSprite(context, view.coatSprite, tintCache);
      }
      if (view.crackSprite?.active && view.crackSprite.visible && view.image.visible) {
        this.syncCrackTransform(view);
        drawSprite(context, view.crackSprite, tintCache);
      }
    }

    // 6. Per-bubble trait overlays (including ink cloud on top!)
    for (const view of this.bubbleViews) {
      if (!view.cleared && view.image.visible) {
        drawBubbleTraitOverlay(context, view, timeMs, reduced);
      }
    }
  }

  hasAnimatedTraits() {
    for (const view of this.bubbleViews) {
      if (view.cleared || !view.image.visible) continue;
      if (view.inked || (view.traitState?.iceRow !== undefined && view.traitState?.iceRow !== null)) return true;
      if (['giant', 'mini', 'lantern', 'decoy', 'weakpoint', 'stream', 'puffer', 'clam', 'shark', 'twin'].includes(view.kind)) {
        return true;
      }
    }
    return false;
  }

  build(snapshot) {
    this.clear();
    this.setBoardKind(snapshot.boardKind);
    this.currentBoardKey = `${snapshot.board}:${snapshot.rows}x${snapshot.cols}`;
    if (snapshot.rows === 0 || snapshot.cols === 0) return;

    const cellWidth = BOARD_PLAY_SIZE / snapshot.cols;
    const cellHeight = BOARD_PLAY_SIZE / snapshot.rows;
    const diameter = Math.min(cellWidth, cellHeight) * 0.86;
    const startX = WIDTH / 2 - BOARD_PLAY_SIZE / 2 + cellWidth / 2;
    const startY = BOARD_CENTER_Y - BOARD_PLAY_SIZE / 2 + cellHeight / 2;
    this.cellHeight = cellHeight;
    this.startY = startY;
    this.bubbleTextureSize = Math.ceil(diameter);

    for (const bubble of snapshot.bubbles) {
      const x = startX + bubble.col * cellWidth;
      const y = startY + bubble.row * cellHeight;
      const textures = resolveBubbleTextures(bubble);
      const image = new Sprite(textures.idle, this.atlas.getScaledTexture(textures.idle, this.bubbleTextureSize), BUBBLE_TEXTURE_SIZE, BUBBLE_TEXTURE_SIZE, 10)
        .setPosition(x, y).setDisplaySize(diameter, diameter);
      const traitScaleFactor = getTraitScaleFactor(bubble.kind, bubble.traitState);
      const view = {
        index: bubble.index, row: bubble.row, col: bubble.col, restX: x, restY: y, diameter,
        kind: bubble.kind, isTarget: bubble.isTarget, inked: Boolean(bubble.inked),
        traitState: bubble.traitState ? { ...bubble.traitState } : null,
        traitScaleFactor,
        armor: bubble.armor ?? 0, coreHitsDone: 0,
        image, halo: null, haloScaleX: 0, haloScaleY: 0, haloPulse: undefined,
        coatSprite: null, coatBaseScale: 0, crackSprite: null, crackBaseScale: 0,
        idleTextureKey: textures.idle, blinkKey: textures.blink, pressTextureKey: textures.press, swellKey: textures.swell,
        isPressed: false, isBusy: false, nextBlinkMs: 1600 + bubble.index * 290 + Math.random() * 2200,
        baseScale: image.scaleX, cleared: false,
      };
      this.bubbleViews.push(view);
      this.applyRestVisual(view);
      const targetScale = this.getRestScale(view);
      if (bubble.isTarget && bubble.kind !== 'decoy') this.ensureHalo(view);
      if (view.armor > 0) this.syncCoat(view, true);
      if (!this.scene.reducedMotion && snapshot.board > 1) {
        image.setPosition(x, y + 12).setScale(targetScale * 0.42);
        this.tweens.add({ targets: image, y, scaleX: targetScale, scaleY: targetScale, duration: 210, delay: (bubble.row + bubble.col) * 16, ease: 'Jelly.Out' });
      } else {
        image.setScale(targetScale);
      }
      if (view.halo) this.startHaloPulse(view);
    }
  }

  ensureHalo(view) {
    if (!this.haloTexture) return;
    const haloSize = view.diameter * BUBBLE_HALO_SCALE * (view.traitScaleFactor ?? 1);
    if (!view.halo) {
      view.halo = new Sprite('bubble-halo', this.haloTexture, BUBBLE_HALO_TEXTURE_SIZE, BUBBLE_HALO_TEXTURE_SIZE, 9).setPosition(view.restX, view.restY);
    }
    view.halo.setDisplaySize(haloSize, haloSize).setVisible(true);
    view.haloScaleX = view.halo.scaleX;
    view.haloScaleY = view.halo.scaleY;
  }

  startHaloPulse(view) {
    if (!view.halo || this.scene.reducedMotion) return;
    this.stopHaloPulse(view);
    view.halo.setAlpha(0.9);
    view.haloPulse = this.tweens.add({
      targets: view.halo, scaleX: view.haloScaleX * 1.045, scaleY: view.haloScaleY * 1.045, alpha: 1,
      duration: 1150, yoyo: true, repeat: -1, ease: 'Sine.InOut',
    });
  }

  stopHaloPulse(view) {
    view.haloPulse?.stop();
    view.haloPulse = undefined;
    if (view.halo) {
      this.tweens.killTweensOf(view.halo);
      view.halo.setScale(view.haloScaleX, view.haloScaleY).setAlpha(1);
    }
  }

  syncCoat(view, visible) {
    if (!visible) {
      if (view.coatSprite) {
        this.tweens.killTweensOf(view.coatSprite);
        view.coatSprite.setVisible(false);
      }
      return;
    }
    const coatImage = this.atlas.getScaledTexture('bubble-jelly-coat', this.bubbleTextureSize);
    if (!coatImage) return;
    const coatSize = view.diameter * 1.06;
    if (!view.coatSprite) {
      view.coatSprite = new Sprite('bubble-jelly-coat', coatImage, BUBBLE_TEXTURE_SIZE, BUBBLE_TEXTURE_SIZE, 12).setPosition(view.restX, view.restY).setDisplaySize(coatSize, coatSize);
    } else {
      view.coatSprite.setTexture('bubble-jelly-coat', coatImage, BUBBLE_TEXTURE_SIZE, BUBBLE_TEXTURE_SIZE).setDisplaySize(coatSize, coatSize);
    }
    view.coatBaseScale = view.coatSprite.scaleX;
    view.coatSprite.setVisible(true);
  }

  syncCoatTransform(view) {
    const coat = view.coatSprite;
    if (!coat || !view.baseScale) return;
    coat.setPosition(view.image.x, view.image.y).setAngle(view.image.angle).setAlpha(view.image.alpha)
      .setScale(view.coatBaseScale * (view.image.scaleX / view.baseScale), view.coatBaseScale * (view.image.scaleY / view.baseScale));
  }

  syncCrack(view, hitsDone) {
    if (hitsDone <= 0) {
      if (view.crackSprite) {
        this.tweens.killTweensOf(view.crackSprite);
        view.crackSprite.setVisible(false);
      }
      return;
    }
    const key = hitsDone >= 2 ? 'vfx-core-crack-2' : 'vfx-core-crack-1';
    const crackImage = this.atlas.getScaledTexture(key, VFX_TEXTURE_SIZE);
    if (!crackImage) return;
    const crackSize = view.diameter * (hitsDone >= 2 ? 1.24 : 1.12);
    if (!view.crackSprite) {
      view.crackSprite = new Sprite(key, crackImage, VFX_TEXTURE_SIZE, VFX_TEXTURE_SIZE, 13)
        .setPosition(view.restX, view.restY)
        .setDisplaySize(crackSize, crackSize);
    } else {
      view.crackSprite
        .setTexture(key, crackImage, VFX_TEXTURE_SIZE, VFX_TEXTURE_SIZE)
        .setDisplaySize(crackSize, crackSize);
    }
    view.crackBaseScale = view.crackSprite.scaleX;
    view.crackSprite.setVisible(true);
  }

  syncCrackTransform(view) {
    const crack = view.crackSprite;
    if (!crack || !view.baseScale) return;
    crack.setPosition(view.image.x, view.image.y).setAngle(view.image.angle).setAlpha(view.image.alpha)
      .setScale(view.crackBaseScale * (view.image.scaleX / view.baseScale), view.crackBaseScale * (view.image.scaleY / view.baseScale));
  }

  setBubbleTexture(view, key) {
    const scaled = this.atlas.getScaledTexture(key, this.bubbleTextureSize);
    if (!scaled && view.image.image) return;
    view.image.setTexture(key, scaled, BUBBLE_TEXTURE_SIZE, BUBBLE_TEXTURE_SIZE);
  }

  pulsePopIn(view) {
    if (this.scene.reducedMotion || !view || view.cleared || !view.image.visible) return;
    const restScale = this.getRestScale(view);
    this.tweens.killTweensOf(view.image);
    view.image.setPosition(view.restX, view.restY).setAngle(0).setScale(restScale * 1.18, restScale * 0.84);
    this.applyRestVisual(view);
    this.tweens.add({ targets: view.image, scaleX: restScale, scaleY: restScale, duration: 160, ease: 'Jelly.Out' });
  }

  syncBubbles(snapshot, update, resolvedCleared) {
    const reduced = this.scene.reducedMotion;
    const shuffled = (update.effect === 'monster-attack' && Boolean(snapshot.lastMonsterAttack?.shuffled))
      || Boolean(snapshot.lastMonsterEntrance?.shuffled);
    const activeDuelIndex = snapshot.duel?.active ? snapshot.duel.bubbleIndex : null;
    const duelHitsDone = snapshot.duel?.active
      ? Math.max(0, (snapshot.duel.hitsRequired || 3) - (snapshot.duel.hitsRemaining ?? 3))
      : 0;

    for (const bubble of snapshot.bubbles) {
      const view = this.bubbleViews[bubble.index];
      if (!view) continue;
      if (bubble.cleared) {
        view.armor = 0;
        view.inked = false;
        view.coreHitsDone = 0;
        view.kind = bubble.kind;
        view.isTarget = bubble.isTarget;
        view.traitState = null;
        this.syncCoat(view, false);
        this.syncCrack(view, 0);
        if (view.cleared) continue;
        view.cleared = true;
        this.hideHalo(view);
        if (resolvedCleared?.has(bubble.index)) continue;
        if (reduced) view.image.setVisible(false);
        else this.tweens.add({ targets: view.image, alpha: 0, scaleX: view.image.scaleX * 1.35, scaleY: view.image.scaleY * 1.35, duration: 180, ease: 'Back.In', onComplete: () => view.image.setVisible(false) });
        continue;
      }

      const prevIsTarget = view.isTarget;
      const prevKind = view.kind;
      const prevInked = view.inked;
      const prevArmor = view.armor;
      const prevScaleFactor = view.traitScaleFactor;
      const nextArmor = bubble.armor ?? 0;
      const nextInked = Boolean(bubble.inked);
      const nextCoreHits = bubble.index === activeDuelIndex ? duelHitsDone : 0;
      const nextScaleFactor = getTraitScaleFactor(bubble.kind, bubble.traitState);
      const kindChanged = prevKind !== bubble.kind || prevIsTarget !== bubble.isTarget;
      const armorChanged = prevArmor !== nextArmor;
      const scaleChanged = Math.abs(prevScaleFactor - nextScaleFactor) > 0.001;

      view.kind = bubble.kind;
      view.isTarget = bubble.isTarget;
      view.inked = nextInked;
      view.traitState = bubble.traitState ? { ...bubble.traitState } : null;
      view.traitScaleFactor = nextScaleFactor;
      view.armor = nextArmor;

      if (prevInked && !nextInked && !reduced) {
        this.animateInkWipe(bubble.index);
      }

      if (kindChanged) {
        const textures = resolveBubbleTextures(bubble);
        view.idleTextureKey = textures.idle;
        view.blinkKey = textures.blink;
        view.pressTextureKey = textures.press;
        view.swellKey = textures.swell;
        this.animator.stop(view.image);
        if (bubble.isTarget && bubble.kind !== 'decoy') {
          this.ensureHalo(view);
          if (reduced) this.stopHaloPulse(view);
          else this.startHaloPulse(view);
        } else {
          this.hideHalo(view);
        }
        const isUpgraded = isDuelCoreKind(bubble.kind) || (!prevIsTarget && bubble.isTarget);
        if (update.effect === 'monster-attack' || isUpgraded) {
          this.stopBubbleMotion(view, false);
          this.resetBubbleSprite(view);
        } else {
          this.applyRestVisual(view);
        }
        this.setBubbleTexture(view, view.isPressed ? view.pressTextureKey : view.idleTextureKey);
        if (!reduced && !shuffled && isUpgraded) this.pulsePopIn(view);
      } else if (scaleChanged) {
        if (bubble.isTarget && bubble.kind !== 'decoy' && view.halo) {
          this.ensureHalo(view);
          if (!reduced) this.startHaloPulse(view);
        }
        if (!view.isPressed && !view.isBusy) {
          const targetScale = this.getRestScale(view);
          if (reduced) view.image.setScale(targetScale);
          else {
            this.tweens.killTweensOf(view.image);
            this.tweens.add({ targets: view.image, scaleX: targetScale, scaleY: targetScale, duration: 180, ease: 'Jelly.Out' });
          }
        }
      }

      if (view.coreHitsDone !== nextCoreHits) {
        view.coreHitsDone = nextCoreHits;
        this.syncCrack(view, nextCoreHits);
        if (nextCoreHits === 0 && !view.isBusy && !view.isPressed) {
          this.tweens.killTweensOf(view.image);
          this.resetBubbleSprite(view);
        }
      } else if (nextCoreHits > 0 && (!view.crackSprite || !view.crackSprite.visible)) {
        this.syncCrack(view, nextCoreHits);
      }

      if (armorChanged) {
        this.syncCoat(view, nextArmor > 0);
        if (nextArmor > 0 && !reduced && !shuffled) {
          this.pulsePopIn(view);
        } else if (prevArmor > 0 && nextArmor === 0 && !shuffled && update.effect !== 'armor-break' && snapshot.lastArmorBrokenIndex !== bubble.index && !reduced) {
          this.scene.dropletEmitter.explode(10, view.restX, view.restY, 12, ARMOR_DROPLET_TINTS);
        }
      } else if (nextArmor > 0 && (!view.coatSprite || !view.coatSprite.visible)) {
        this.syncCoat(view, true);
      }
    }
  }

  animateInkWipe(index) {
    const view = this.bubbleViews[index];
    if (!view || this.scene.reducedMotion) return;
    this.scene.spawnRippleRing({
      x: view.restX, y: view.restY, radius: view.diameter * 0.42, depth: 31,
      strokeWidth: 7, color: 0xc365d8, strokeAlpha: 0.78, startScale: 0.7, endScale: 1.75, duration: 200,
    });
    this.scene.dropletEmitter.explode(12, view.restX, view.restY, 12, INK_DROPLET_TINTS);
    this.scene.needsRender = true;
  }

  animateVortex(clearedIndices = []) {
    if (this.scene.reducedMotion) return;
    const spiral = new VortexSpiralView(WIDTH / 2, BOARD_CENTER_Y, BOARD_PLAY_SIZE * 0.56, 34);
    this.scene.transientEffects.add(spiral);
    this.tweens.chain(spiral, [
      { scale: 1.05, rotation: Math.PI * 1.4, alpha: 0.96, duration: 220, ease: 'Cubic.Out' },
      { scale: 1.24, rotation: Math.PI * 2.5, alpha: 0, duration: 240, ease: 'Cubic.In' },
    ], () => this.scene.destroyTransient(spiral));
    this.scene.dropletEmitter.explode(30, WIDTH / 2, BOARD_CENTER_Y, 16, VORTEX_DROPLET_TINTS);
    this.pulseBoard(0.968, 220);
    for (const idx of clearedIndices) {
      const view = this.bubbleViews[idx];
      if (!view) continue;
      this.scene.dropletEmitter.explode(8, view.restX, view.restY, 10, VORTEX_DROPLET_TINTS);
    }
    this.scene.needsRender = true;
  }

  animateFreezeBurst() {
    if (this.scene.reducedMotion) return;
    this.scene.spawnRippleRing({
      x: WIDTH / 2, y: BOARD_CENTER_Y, radius: BOARD_PLAY_SIZE * 0.24, depth: 32,
      strokeWidth: 12, color: 0x8ad8ff, strokeAlpha: 0.92, startScale: 0.5, endScale: 2.35, duration: 360,
    });
    this.scene.dropletEmitter.explode(22, WIDTH / 2, BOARD_CENTER_Y - 120, 24, FREEZE_DROPLET_TINTS);
    this.scene.needsRender = true;
  }

  animateRainbowWave(originIndex) {
    if (this.scene.reducedMotion) return;
    const view = this.bubbleViews[originIndex];
    const x = view ? view.restX : WIDTH / 2;
    const y = view ? view.restY : BOARD_CENTER_Y;
    const colors = [0xff7aa2, 0xffd66b, 0x6ee7b7, 0x60a5fa];
    colors.forEach((color, idx) => {
      this.scene.spawnRippleRing({
        x, y, radius: (view?.diameter || 95) * (0.48 + idx * 0.14), depth: 29,
        strokeWidth: 7 - idx, color, strokeAlpha: 0.88 - idx * 0.12,
        startScale: 0.55, endScale: 2.6 + idx * 0.3, duration: 290 + idx * 35,
      });
    });
    this.scene.dropletEmitter.explode(20, x, y, 10, RAINBOW_DROPLET_TINTS);
    this.scene.needsRender = true;
  }

  updateIdleBlinks(delta) {
    for (const view of this.bubbleViews) {
      if (view.cleared || view.isPressed || view.isBusy || !view.image.visible) continue;
      view.nextBlinkMs -= delta;
      if (view.nextBlinkMs > 0) continue;
      view.nextBlinkMs = 2600 + Math.random() * 2800;
      if (!this.atlas.getTexture(view.blinkKey)) continue;
      const idleKey = view.idleTextureKey;
      this.animator.play(view.image, [{ key: view.blinkKey, duration: 135 }, { key: idleKey, duration: 1 }], {
        onFrame: (frame) => {
          if (view.cleared || view.isPressed || view.isBusy || !view.image.visible || view.idleTextureKey !== idleKey) return;
          this.setBubbleTexture(view, frame.key);
          this.scene.needsRender = true;
        },
      });
    }
  }

  hitTest(x, y, snapshot, radiusFactor = 0.52) {
    let selectedIndex = -1;
    let selectedDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < this.bubbleViews.length; index += 1) {
      const bubble = snapshot.bubbles[index];
      const view = this.bubbleViews[index];
      if (!bubble || bubble.cleared || !view || !view.image.visible) continue;
      const distance = distanceBetween(x, y, view.restX, view.restY);
      const hitRadius = view.diameter * (view.traitScaleFactor ? Math.max(1, view.traitScaleFactor * 0.94) : 1) * radiusFactor;
      if (distance <= hitRadius && distance < selectedDistance) {
        selectedIndex = index;
        selectedDistance = distance;
      }
    }
    return selectedIndex;
  }

  pressAt(index) {
    const view = this.bubbleViews[index];
    if (!view || view.cleared || !view.image.visible) return;
    this.animator.stop(view.image);
    view.isPressed = true;
    view.isBusy = false;
    this.setBubbleTexture(view, view.pressTextureKey);
    if (this.scene.reducedMotion) {
      this.scene.needsRender = true;
      return;
    }
    const { isTarget } = view;
    const restScale = this.getRestScale(view);
    this.tweens.killTweensOf(view.image);
    view.image.setAngle(0).setPosition(view.restX, view.restY + (isTarget ? 1 : 0))
      .setScale(restScale * (isTarget ? 1.07 : 1.05), restScale * (isTarget ? 0.89 : 0.91));
    this.applyRestVisual(view);
    this.tweens.add({ targets: view.image, y: view.restY + (isTarget ? 3 : 2), scaleX: restScale * (isTarget ? 1.16 : 1.12), scaleY: restScale * (isTarget ? 0.78 : 0.82), duration: 55, ease: 'Sine.Out' });
    if (view.halo && view.halo.visible) {
      this.stopHaloPulse(view);
      view.haloPulse = this.tweens.add({ targets: view.halo, scaleX: view.haloScaleX * 0.94, scaleY: view.haloScaleY * 0.94, duration: 55, ease: 'Sine.Out' });
    }
    this.scene.needsRender = true;
  }

  releaseAt(index) {
    const view = this.bubbleViews[index];
    if (!view) return;
    this.stopBubbleMotion(view, false);
    if (view.cleared || !view.image.visible) return;
    this.setBubbleTexture(view, view.idleTextureKey);
    if (this.scene.reducedMotion) {
      this.resetBubbleSprite(view);
      if (view.halo) this.stopHaloPulse(view);
      this.scene.needsRender = true;
      return;
    }
    const restScale = this.getRestScale(view);
    view.image.setAngle(0).setScale(restScale * 1.06, restScale * 0.9);
    this.applyRestVisual(view);
    this.tweens.add({ targets: view.image, y: view.restY, scaleX: restScale, scaleY: restScale, duration: 135, ease: 'Jelly.Out' });
    if (view.halo && view.halo.visible) {
      this.stopHaloPulse(view);
      this.startHaloPulse(view);
    }
    this.scene.needsRender = true;
  }

  animateCoreHitAt(index, amount, hitsDone, keepCrack = true) {
    const view = this.bubbleViews[index];
    if (!view) return;
    const { image, baseScale, restX: x, restY: y, diameter } = view;
    const swell = 1 + Math.min(hitsDone, 2) * 0.1;
    const targetScale = keepCrack ? baseScale * swell : baseScale;
    view.coreHitsDone = keepCrack ? hitsDone : 0;
    this.stopBubbleMotion(view, false);
    this.syncCrack(view, keepCrack ? hitsDone : 0);
    this.setBubbleTexture(view, view.idleTextureKey);
    image.setVisible(true).setAlpha(1).setAngle(0).setPosition(x, y).clearTint();
    if (this.scene.reducedMotion) {
      image.setScale(targetScale);
      if (amount > 0) this.floatScore(x, y, amount, false);
      this.scene.needsRender = true;
      return;
    }
    if (this.atlas.getTexture(view.swellKey)) {
      this.animator.play(image, [{ key: view.swellKey, duration: 90 }, { key: view.idleTextureKey, duration: 1 }], {
        onFrame: (frame) => {
          if (view.cleared || view.isPressed) return;
          this.setBubbleTexture(view, frame.key);
          this.scene.needsRender = true;
        },
      });
    }
    image.setScale(baseScale * (swell + 0.14), baseScale * (swell - 0.12));
    this.tweens.add({
      targets: image,
      scaleX: targetScale,
      scaleY: targetScale,
      duration: 180,
      ease: 'Jelly.Out',
    });
    this.scene.spawnRippleRing({
      x, y, radius: diameter * 0.4, depth: 29, strokeWidth: 9,
      color: hitsDone >= 2 ? 0xffe066 : 0xff7eb3, strokeAlpha: 0.9,
      startScale: 0.65, endScale: 2.05, duration: 220,
    });
    this.scene.dropletEmitter.explode(10 + hitsDone * 4, x, y, 10, PARRY_DROPLET_TINTS);
    if (amount > 0) this.floatScore(x, y, amount, false);
    this.scene.needsRender = true;
  }

  playMonsterVfx(monsterId, vfxKey, options = {}) {
    const {
      affectedIndices = [],
      rowIndex = null,
      enemyCenterY = ENEMY_CENTER_Y,
      skipRecord = false,
    } = options;
    if (!skipRecord) this.scene.recordVfx(vfxKey);
    if (this.scene.reducedMotion) return;
    const image = this.atlas.getScaledTexture(vfxKey, VFX_TEXTURE_SIZE);
    if (!image) return;

    const spawnVfxSprite = ({
      x, y, size, depth = 33,
      startScale = 0.45, peakScale = 1.08, endScale = 1.25,
      scaleXRatio = 1, scaleYRatio = 1,
      angleStart = 0, angleEnd = 0, duration = 420, delay = 0,
      targetX = null, targetY = null,
    }) => {
      const sprite = new Sprite(vfxKey, image, VFX_TEXTURE_SIZE, VFX_TEXTURE_SIZE, depth)
        .setPosition(x, y)
        .setDisplaySize(size * scaleXRatio, size * scaleYRatio)
        .setAngle(angleStart)
        .setAlpha(0);
      const baseSX = sprite.scaleX;
      const baseSY = sprite.scaleY;
      sprite.setScale(baseSX * startScale, baseSY * startScale);
      this.scene.transientEffects.add(sprite);

      const riseDuration = Math.max(90, Math.round(duration * 0.42));
      const fadeDuration = Math.max(110, duration - riseDuration);
      const midAngle = angleStart + (angleEnd - angleStart) * 0.55;
      const step1 = {
        alpha: 0.96, scaleX: baseSX * peakScale, scaleY: baseSY * peakScale,
        angle: midAngle, duration: riseDuration, delay, ease: 'Back.Out',
      };
      const step2 = {
        alpha: 0, scaleX: baseSX * endScale, scaleY: baseSY * endScale,
        angle: angleEnd, duration: fadeDuration, ease: 'Cubic.In',
      };
      if (Number.isFinite(targetX)) {
        step1.x = x + (targetX - x) * 0.72;
        step2.x = targetX;
      }
      if (Number.isFinite(targetY)) {
        step1.y = y + (targetY - y) * 0.72;
        step2.y = targetY;
      }
      this.tweens.chain(sprite, [step1, step2], () => this.scene.destroyTransient(sprite));
      this.scene.needsRender = true;
      return sprite;
    };

    const affectedViews = affectedIndices.map((idx) => this.bubbleViews[idx]).filter(Boolean);

    switch (monsterId) {
      case 'jelly':
      case 'octo': {
        const angleEnd = monsterId === 'octo' ? 18 : -12;
        const angleStart = monsterId === 'octo' ? -10 : 8;
        if (affectedViews.length > 0) {
          affectedViews.forEach((view, idx) => {
            spawnVfxSprite({
              x: view.restX, y: view.restY, size: 156,
              startScale: 0.42, peakScale: 1.12, endScale: 1.24,
              angleStart, angleEnd, duration: 430, delay: idx * 45,
            });
          });
        } else {
          spawnVfxSprite({
            x: WIDTH / 2, y: BOARD_CENTER_Y, size: 260,
            startScale: 0.42, peakScale: 1.08, endScale: 1.24,
            angleStart, angleEnd, duration: 440,
          });
        }
        break;
      }
      case 'hermit': {
        spawnVfxSprite({
          x: WIDTH / 2, y: enemyCenterY, size: 290,
          startScale: 0.4, peakScale: 1.08, endScale: 1.18, duration: 500,
        });
        break;
      }
      case 'clam': {
        spawnVfxSprite({
          x: WIDTH / 2, y: enemyCenterY, size: 270,
          startScale: 0.45, peakScale: 1.06, endScale: 1.18,
          angleStart: 0, angleEnd: 90, duration: 480,
        });
        affectedViews.forEach((view, idx) => {
          spawnVfxSprite({
            x: view.restX, y: view.restY, size: 145,
            startScale: 0.4, peakScale: 1.1, endScale: 1.24,
            angleStart: 0, angleEnd: 45, duration: 400, delay: 40 + idx * 35,
          });
        });
        break;
      }
      case 'angler': {
        spawnVfxSprite({
          x: WIDTH / 2, y: BOARD_CENTER_Y, size: 350,
          startScale: 0.38, peakScale: 1.08, endScale: 1.22,
          angleStart: -20, angleEnd: 145, duration: 520,
        });
        break;
      }
      case 'manta': {
        spawnVfxSprite({
          x: WIDTH / 2, y: BOARD_CENTER_Y, size: 330,
          startScale: 0.42, peakScale: 1.08, endScale: 1.24,
          angleStart: 0, angleEnd: -120, duration: 480,
        });
        affectedViews.forEach((view, idx) => {
          spawnVfxSprite({
            x: view.restX, y: view.restY, size: 145,
            startScale: 0.4, peakScale: 1.1, endScale: 1.25,
            angleStart: 0, angleEnd: -40, duration: 400, delay: 45 + idx * 35,
          });
        });
        break;
      }
      case 'puffer': {
        const targetView = affectedViews[0] ?? null;
        spawnVfxSprite({
          x: WIDTH / 2, y: enemyCenterY,
          targetX: targetView ? targetView.restX : WIDTH / 2,
          targetY: targetView ? targetView.restY : BOARD_CENTER_Y,
          size: 196, startScale: 0.48, peakScale: 1.14, endScale: 1.28,
          angleStart: 0, angleEnd: 75, duration: 420,
        });
        break;
      }
      case 'shark': {
        spawnVfxSprite({
          x: WIDTH / 2 - 140, y: BOARD_CENTER_Y - 10,
          targetX: WIDTH / 2 + 120, targetY: BOARD_CENTER_Y - 10,
          size: 290, startScale: 0.52, peakScale: 1.12, endScale: 1.2,
          angleStart: -22, angleEnd: 18, duration: 460,
        });
        affectedViews.forEach((view, idx) => {
          spawnVfxSprite({
            x: view.restX, y: view.restY, size: 148,
            startScale: 0.42, peakScale: 1.1, endScale: 1.24,
            angleStart: -12, angleEnd: 24, duration: 390, delay: 55 + idx * 35,
          });
        });
        break;
      }
      case 'star': {
        spawnVfxSprite({
          x: WIDTH / 2, y: BOARD_CENTER_Y, size: 345,
          startScale: 0.38, peakScale: 1.08, endScale: 1.24,
          angleStart: 0, angleEnd: 130, duration: 500,
        });
        break;
      }
      case 'narwhal': {
        const rowView = Number.isInteger(rowIndex)
          ? this.bubbleViews.find((view) => view.row === rowIndex)
          : null;
        const rowY = rowView
          ? rowView.restY
          : Number.isInteger(rowIndex)
            ? this.startY + rowIndex * this.cellHeight
            : BOARD_CENTER_Y;
        spawnVfxSprite({
          x: WIDTH / 2 - 100, y: rowY,
          targetX: WIDTH / 2 + 100, targetY: rowY,
          size: 315, scaleXRatio: 1.32, scaleYRatio: 0.82,
          startScale: 0.48, peakScale: 1.08, endScale: 1.18,
          angleStart: -6, angleEnd: 6, duration: 460,
        });
        spawnVfxSprite({
          x: WIDTH / 2, y: enemyCenterY, size: 215,
          startScale: 0.45, peakScale: 1.08, endScale: 1.2,
          angleStart: 0, angleEnd: 60, duration: 440,
        });
        break;
      }
      default: {
        spawnVfxSprite({ x: WIDTH / 2, y: BOARD_CENTER_Y, size: 280, duration: 420 });
        break;
      }
    }
  }

  animateArmorBreakAt(index, amount) {
    const view = this.bubbleViews[index];
    if (!view) return;
    const { image, restX: x, restY: y, diameter } = view;
    const restScale = this.getRestScale(view);
    this.stopBubbleMotion(view, false);
    this.syncCoat(view, false);
    this.setBubbleTexture(view, view.idleTextureKey);
    this.resetBubbleSprite(view);
    if (!this.scene.reducedMotion) {
      image.setScale(restScale * 1.18, restScale * 0.82);
      this.tweens.add({ targets: image, scaleX: restScale, scaleY: restScale, duration: 185, ease: 'Jelly.Out' });
      this.scene.spawnRippleRing({ x, y, radius: diameter * 0.38, strokeWidth: 9, color: 0xd49eff, strokeAlpha: 0.88, startScale: 0.65, endScale: 1.95, duration: 220 });
      this.scene.dropletEmitter.explode(14, x, y, 10, ARMOR_DROPLET_TINTS);
    }
    if (amount > 0) this.floatScore(x, y, amount, false);
  }

  animateCorrectAt(index, large, amount, dropletPalette) {
    const view = this.bubbleViews[index];
    if (!view) return;
    const { image } = view;
    const restScale = this.getRestScale(view);
    const wasPressed = view.isPressed;
    this.stopBubbleMotion(view, true);
    view.pendingPoints = amount;
    view.pendingLarge = large;
    this.hideHalo(view);
    this.setBubbleTexture(view, view.swellKey);
    this.resetBubbleSprite(view);
    if (this.scene.reducedMotion) {
      this.completeReducedClear(view, amount, large);
      return;
    }
    image.setScale(restScale * (wasPressed ? 1.16 : 1.09), restScale * (wasPressed ? 0.78 : 0.88));
    this.feedbackPhase = 'pressed-correct';
    this.tweens.add({
      targets: image, y: view.restY - 3, scaleX: restScale * 1.15, scaleY: restScale * 1.15,
      duration: wasPressed ? 28 : 44, ease: 'Cubic.Out',
      onComplete: () => this.releaseCorrectBubble(view, large, amount, dropletPalette),
    });
  }

  triggerParryArc(fromIndex, toIndex, amount, order) {
    const fromView = this.bubbleViews[fromIndex];
    const toView = this.bubbleViews[toIndex];
    if (!fromView || !toView) return;
    if (this.scene.reducedMotion) {
      this.stopBubbleMotion(toView, true);
      if (toView.halo) toView.halo.setVisible(false);
      this.completeReducedClear(toView, amount, true);
      return;
    }
    toView.pendingPoints = amount;
    toView.pendingLarge = true;
    const arc = new ChainArcView(fromView.restX, fromView.restY, toView.restX, toView.restY, 31);
    this.scene.transientEffects.add(arc);
    this.tweens.chain(arc, [
      { progress: 1, duration: 75 * order, ease: 'Cubic.Out' },
      { alpha: 0, duration: 140, ease: 'Sine.Out' },
    ], () => this.scene.destroyTransient(arc));
    this.timers.delayedCall(55 * order, () => {
      this.stopBubbleMotion(toView, true);
      this.hideHalo(toView);
      this.setBubbleTexture(toView, toView.swellKey);
      this.releaseCorrectBubble(toView, true, amount, PARRY_DROPLET_TINTS);
      this.scene.audio?.playSfx(`correct-pop-${(order % 3) + 1}`, 0.28, 1.18 + order * 0.08);
    }, 'board');
  }

  triggerCounterParryBeam(fromIndex, targetY) {
    if (this.scene.reducedMotion) return;
    const fromView = this.bubbleViews[fromIndex];
    if (!fromView) return;
    const side = fromView.restX < WIDTH / 2 ? -24 : 24;
    const beam = new ChainArcView(fromView.restX, fromView.restY, WIDTH / 2, targetY, 31, {
      controlX: (fromView.restX + WIDTH / 2) / 2 + side,
      controlY: (fromView.restY + targetY) / 2,
      outerColor: 'rgba(255, 118, 152, 0.9)', innerColor: 'rgba(255, 250, 224, 0.98)',
      starColor: '#fff5c8', outerWidth: 14, innerWidth: 5.5, starRadius: 15,
    });
    this.scene.transientEffects.add(beam);
    this.tweens.chain(beam, [
      { progress: 1, duration: 110, ease: 'Cubic.Out' },
      { alpha: 0, duration: 170, ease: 'Sine.Out' },
    ], () => this.scene.destroyTransient(beam));
  }

  releaseCorrectBubble(view, large, amount, dropletPalette) {
    const { image, diameter, restX: x, restY: y } = view;
    this.stopBubbleMotion(view, true);
    view.pendingPoints = undefined;
    this.feedbackPhase = 'released-correct';
    this.correctReleaseCount += 1;
    image.setVisible(false);

    this.scene.spawnRippleRing({ x, y, radius: diameter * 0.34, depth: 29, strokeWidth: large ? 13 : 10, color: 0xffffff, strokeAlpha: 0.92, startScale: 0.55, endScale: large ? 2.6 : 2.15, duration: large ? 320 : 260 });
    this.scene.spawnRippleRing({ x, y, radius: diameter * 0.3, depth: 28, fillColor: large ? 0xffd66b : 0x9bf1e2, fillAlpha: 0.34, endScale: large ? 2.8 : 2.3, duration: 210, ease: 'Sine.Out' });

    const firstPopKey = POP_FRAMES[0].key;
    const firstPopTexture = this.atlas.getScaledTexture(firstPopKey, this.bubbleTextureSize);
    if (firstPopTexture) {
      const popSize = diameter * (large ? 1.48 : 1.32);
      const popSprite = new Sprite(firstPopKey, firstPopTexture, this.bubbleTextureSize, this.bubbleTextureSize, 30)
        .setPosition(x, y).setDisplaySize(popSize, popSize).setAlpha(0.98);
      const endScale = popSprite.scaleX * (large ? 1.38 : 1.24);
      popSprite.setScale(popSprite.scaleX * 0.86);
      this.scene.transientEffects.add(popSprite);
      this.animator.play(popSprite, POP_FRAMES, {
        onFrame: (frame) => {
          popSprite.setTexture(frame.key, this.atlas.getScaledTexture(frame.key, this.bubbleTextureSize), this.bubbleTextureSize, this.bubbleTextureSize);
          this.scene.needsRender = true;
        },
        onComplete: () => this.scene.destroyTransient(popSprite),
      });
      this.tweens.add({ targets: popSprite, scaleX: endScale, scaleY: endScale, duration: 190, ease: 'Cubic.Out' });
      this.tweens.add({ targets: popSprite, alpha: 0, duration: 70, delay: 120, ease: 'Sine.Out' });
    }

    this.scene.dropletEmitter.explode(large ? 24 : 16, x, y, 0, dropletPalette);
    this.nudgeNeighbors(view.index);
    if (large) this.pulseBoard(0.992, 140);
    if (amount > 0) this.floatScore(x, y, amount, large);
  }

  animateMistakeAt(index, coinDelta) {
    const view = this.bubbleViews[index];
    if (!view) return;
    if (!this.scene.reducedMotion) this.animateWrongAt(index);
    const { x, y } = view.image;
    const deducted = coinDelta < 0;
    this.scene.spawnFloatingText({
      x, y: y - 12, text: deducted ? `失误 -${Math.abs(coinDelta)}` : '再试试',
      fontSize: deducted ? 28 : 26, color: deducted ? '#c24557' : '#3d4a7a',
      steps: [{ y: y - 42, alpha: 1, scale: 1, duration: 110, ease: 'Back.Out' }, { y: y - 64, alpha: 0, duration: 180, delay: 160, ease: 'Cubic.In' }],
    });
  }

  animateWrongAt(index) {
    const view = this.bubbleViews[index];
    if (!view) return;
    const { image, restX: x, restY: y, diameter } = view;
    const restScale = this.getRestScale(view);
    this.stopBubbleMotion(view, true);
    this.animator.play(image, [{ key: view.pressTextureKey, duration: 260 }, { key: view.idleTextureKey, duration: 1 }], {
      onFrame: (frame) => {
        if (view.cleared || view.isPressed) return;
        this.setBubbleTexture(view, frame.key);
        this.scene.needsRender = true;
      },
    });
    image.setVisible(true).setAlpha(this.getRestAlpha(view)).setAngle(0).setPosition(x, y).setScale(restScale * 1.12, restScale * 0.76).setTint(0xffb7d6);
    this.feedbackPhase = 'wobbling-wrong';
    this.wrongWobbleCount += 1;
    this.scene.spawnRippleRing({ x, y, radius: diameter * 0.38, depth: 28, strokeWidth: 9, color: 0x9b86d9, strokeAlpha: 0.72, startScale: 0.7, endScaleX: 1.75, endScaleY: 1.35, duration: 280 });
    this.tweens.chain(image, [
      { y: y - 4, scaleX: restScale * 0.86, scaleY: restScale * 1.14, angle: -7, duration: 82, ease: 'Back.Out' },
      { y: y + 2, scaleX: restScale * 1.08, scaleY: restScale * 0.93, angle: 6, duration: 88, ease: 'Sine.InOut' },
      { y: y - 1, scaleX: restScale * 0.97, scaleY: restScale * 1.03, angle: -3, duration: 100, ease: 'Sine.InOut' },
      { y, scaleX: restScale, scaleY: restScale, angle: 0, duration: 125, ease: 'Jelly.Out' },
    ], () => {
      view.isBusy = false;
      this.applyRestVisual(view);
    });
  }

  animateShuffle() {
    if (this.scene.reducedMotion) return;
    for (const view of this.bubbleViews) {
      if (view.cleared || !view.image.visible) continue;
      const restScale = this.getRestScale(view);
      this.stopBubbleMotion(view, false);
      this.setBubbleTexture(view, view.idleTextureKey);
      view.image.setPosition(view.restX, view.restY).setAngle(0).setScale(restScale * 0.18, restScale * 1.08);
      this.applyRestVisual(view);
      this.tweens.add({ targets: view.image, scaleX: restScale, scaleY: restScale, duration: 180, delay: (view.row + view.col) * 12, ease: 'Back.Out' });
    }
  }

  nudgeNeighbors(originIndex) {
    const origin = this.bubbleViews[originIndex];
    if (!origin || this.scene.reducedMotion) return;
    for (const neighbor of this.bubbleViews) {
      if (neighbor.index === originIndex || neighbor.cleared || neighbor.isPressed || neighbor.isBusy || !neighbor.image.visible) continue;
      if (Math.max(Math.abs(neighbor.row - origin.row), Math.abs(neighbor.col - origin.col)) !== 1) continue;
      const restScale = this.getRestScale(neighbor);
      this.tweens.killTweensOf(neighbor.image);
      neighbor.image.setPosition(neighbor.restX, neighbor.restY).setScale(restScale * 1.045, restScale * 0.955);
      this.tweens.add({ targets: neighbor.image, scaleX: restScale, scaleY: restScale, duration: 115, ease: 'Jelly.Out' });
    }
  }

  applyReducedMotion(reduced) {
    if (!reduced) {
      for (const view of this.bubbleViews) {
        if (view.halo && view.isTarget && view.kind !== 'decoy' && !view.cleared) {
          view.halo.setVisible(true);
          this.startHaloPulse(view);
        }
      }
      return;
    }
    this.timers.clearTag('board');
    this.feedbackPhase = 'idle';
    this.tweens.killTweensOf(this.board);
    this.board.setScale(this.boardBaseScaleX, this.boardBaseScaleY);
    for (const view of this.bubbleViews) {
      const { pendingPoints, pendingLarge } = view;
      this.stopBubbleMotion(view, false);
      this.stopHaloPulse(view);
      if (view.cleared) {
        if (pendingPoints !== undefined) this.completeReducedClear(view, pendingPoints, Boolean(pendingLarge));
        else view.image.setVisible(false);
      } else {
        this.setBubbleTexture(view, view.idleTextureKey);
        this.resetBubbleSprite(view);
      }
      if (view.halo) view.halo.setVisible(!view.cleared && view.isTarget && view.kind !== 'decoy');
      if (view.coatSprite) {
        this.tweens.killTweensOf(view.coatSprite);
        view.coatSprite.setVisible(!view.cleared && view.armor > 0);
      }
      if (view.crackSprite) {
        this.tweens.killTweensOf(view.crackSprite);
        view.crackSprite.setVisible(!view.cleared && view.coreHitsDone > 0);
      }
    }
  }

  clear() {
    this.timers.clearTag('board');
    for (const view of this.bubbleViews) {
      this.stopBubbleMotion(view, false);
      if (view.halo) {
        this.stopHaloPulse(view);
        view.halo.destroy();
      }
      if (view.coatSprite) {
        this.tweens.killTweensOf(view.coatSprite);
        view.coatSprite.destroy();
      }
      if (view.crackSprite) {
        this.tweens.killTweensOf(view.crackSprite);
        view.crackSprite.destroy();
      }
      view.image.destroy();
    }
    this.bubbleViews = [];
    this.currentBoardKey = '';
  }

  getTransformedDebugState() {
    return this.bubbleViews
      .map((view, index) => ({
        index, texture: view.image.textureKey,
        scaleX: Number((view.image.scaleX / view.baseScale).toFixed(2)),
        scaleY: Number((view.image.scaleY / view.baseScale).toFixed(2)),
        angle: Math.round(view.image.angle),
        alpha: Number(view.image.alpha.toFixed(2)),
        visible: view.image.visible,
      }))
      .filter((bubble) => bubble.visible && (bubble.scaleX !== 1 || bubble.scaleY !== 1 || bubble.angle !== 0 || bubble.alpha !== 1));
  }
}
