import { MONSTERS } from '../core/enemies.js';
import { DUEL_WINDOW_MS, MAX_MONSTER_SHIELD } from '../core/GameSession.js';
import { clamp } from './effects.js';
import {
  BOARD_CENTER_Y, BOARD_FRAME_SIZE, ENEMY_CACHE_SIZE, ENEMY_CENTER_Y,
  ENEMY_DISPLAY_SIZE, ENEMY_TEXTURE_SIZE, HEIGHT, HIT_EFFECTS, WIDTH,
  getMonsterMaterial,
} from './renderCatalog.js';
import {
  Sprite, drawDuelOverlay, drawIceOverlayOnMonster, drawMonsterShieldAura, drawSprite,
} from './views.js';

export class EnemyPresenter {
  constructor(scene) {
    this.scene = scene;
    this.atlas = scene.atlas;
    this.tweens = scene.tweens;
    this.animator = scene.animator;
    this.timers = scene.timers;

    this.centerY = ENEMY_CENTER_Y;
    this.displaySize = ENEMY_DISPLAY_SIZE;
    this.combatFeedbackY = ENEMY_CENTER_Y - ENEMY_DISPLAY_SIZE / 2 - 24;
    this.textureKey = '';
    this.poseState = 'idle';
    this.breathing = undefined;
    this.pendingNextTexture = undefined;
    this.lastCastKey = '';
    this.nextBlinkMs = 2400;

    this.resolveLayout(scene.canvas);
    const initialKey = MONSTERS[0].texture;
    this.sprite = new Sprite(initialKey, this.atlas.getTexture(initialKey), ENEMY_TEXTURE_SIZE, ENEMY_TEXTURE_SIZE, 7)
      .setPosition(WIDTH / 2, this.centerY)
      .setDisplaySize(this.displaySize, this.displaySize)
      .setVisible(false);
    this.restScaleX = this.sprite.scaleX;
    this.restScaleY = this.sprite.scaleY;
  }

  resolveLayout(canvas = this.scene.canvas) {
    const canvasRect = canvas.getBoundingClientRect();
    const enemyHudRect = document.getElementById('enemy-status')?.getBoundingClientRect();
    const targetBubblesRect = document.getElementById('target-bubbles')?.getBoundingClientRect();
    if (!enemyHudRect || canvasRect.height <= 0) {
      this.centerY = ENEMY_CENTER_Y;
      this.displaySize = ENEMY_DISPLAY_SIZE;
      this.combatFeedbackY = this.centerY - this.displaySize / 2 - 24;
      return;
    }
    const logicalScale = HEIGHT / canvasRect.height;
    const boardTop = BOARD_CENTER_Y - BOARD_FRAME_SIZE / 2;
    const lowestHudEdge = Math.max(
      enemyHudRect.bottom,
      targetBubblesRect && targetBubblesRect.height > 0 ? targetBubblesRect.bottom : enemyHudRect.bottom,
    );
    const hudBottom = Math.max(0, (lowestHudEdge - canvasRect.top) * logicalScale);
    const availableGap = Math.max(120, boardTop - hudBottom);
    this.displaySize = Math.max(168, Math.min(ENEMY_DISPLAY_SIZE, availableGap - 34));
    this.centerY = clamp(
      (hudBottom + boardTop) / 2 + 4,
      hudBottom + this.displaySize / 2 + 10,
      boardTop - this.displaySize / 2 - 10,
    );
    const enemyTop = this.centerY - this.displaySize / 2;
    this.combatFeedbackY = clamp(Math.max(enemyTop - 22, hudBottom + 36), 80, this.centerY - 30);
  }

  resetPose() {
    this.sprite.setAlpha(1).setAngle(0).setPosition(WIDTH / 2, this.centerY).setScale(this.restScaleX, this.restScaleY);
  }

  setTextureIfAvailable(textureKey) {
    if (!textureKey || !this.atlas.getTexture(textureKey)) return false;
    const scaled = this.atlas.getScaledTexture(textureKey, ENEMY_CACHE_SIZE);
    if (!scaled) return false;
    this.sprite.setTexture(textureKey, scaled, ENEMY_TEXTURE_SIZE, ENEMY_TEXTURE_SIZE);
    this.scene.needsRender = true;
    return true;
  }

  getRestingTexture(snapshot = this.scene.latestSnapshot) {
    const idleTexture = snapshot?.monsterTexture || this.textureKey;
    if (snapshot?.duel?.active) {
      const material = getMonsterMaterial(snapshot.monsterId);
      if (this.atlas.getTexture(material.castTexture)) return material.castTexture;
    }
    return idleTexture;
  }

  applyTexture(baseTextureKey, poseTextureKey = baseTextureKey) {
    this.textureKey = baseTextureKey;
    const displayKey = this.atlas.getTexture(poseTextureKey) ? poseTextureKey : baseTextureKey;
    this.sprite
      .setTexture(displayKey, this.atlas.getScaledTexture(displayKey, ENEMY_CACHE_SIZE), ENEMY_TEXTURE_SIZE, ENEMY_TEXTURE_SIZE)
      .setVisible(true)
      .setAlpha(1)
      .setAngle(0)
      .setPosition(WIDTH / 2, this.centerY)
      .setDisplaySize(this.displaySize, this.displaySize);
    this.restScaleX = this.sprite.scaleX;
    this.restScaleY = this.sprite.scaleY;
  }

  draw(context, tintCache, snapshot, timeMs) {
    if (!this.sprite.active || !this.sprite.visible) return;
    drawSprite(context, this.sprite, tintCache);
    if (snapshot?.monsterShield > 0 && this.sprite.alpha > 0.05) {
      drawMonsterShieldAura(context, {
        x: this.sprite.x, y: this.sprite.y, displaySize: this.displaySize,
        shield: snapshot.monsterShield, maxShield: MAX_MONSTER_SHIELD,
        alpha: this.sprite.alpha, timeMs, reducedMotion: this.scene.reducedMotion,
      });
    }
    if ((snapshot?.activeBuffs?.freezeMs ?? 0) > 0 && this.sprite.alpha > 0.05) {
      drawIceOverlayOnMonster(context, {
        x: this.sprite.x, y: this.sprite.y, displaySize: this.displaySize,
        alpha: this.sprite.alpha, timeMs, reducedMotion: this.scene.reducedMotion,
      });
    }
  }

  drawDuel(context, snapshot, boardView, remainingMs, durationMs, timeMs) {
    const duel = snapshot?.duel;
    if (!duel?.active || !this.sprite.active || !this.sprite.visible || !Number.isInteger(duel.bubbleIndex)) return;
    const counterView = boardView.getView(duel.bubbleIndex);
    if (!counterView || counterView.cleared || !counterView.image.active || !counterView.image.visible) return;
    const progress = clamp(remainingMs / (durationMs || duel.durationMs || DUEL_WINDOW_MS), 0, 1);
    const reduced = this.scene.reducedMotion;
    drawDuelOverlay(context, {
      bubbleX: counterView.restX,
      bubbleY: counterView.restY,
      bubbleDiameter: counterView.diameter,
      progress,
    });

    const hitsRequired = duel.hitsRequired || 3;
    const hitsRemaining = duel.hitsRemaining ?? hitsRequired;
    const hitsDone = Math.max(0, hitsRequired - hitsRemaining);
    const ringRadius = counterView.diameter * 0.56;

    context.save();
    if (hitsDone > 0 && progress > 0.005) {
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + Math.PI * 2 * progress;
      context.lineCap = 'round';
      context.strokeStyle = hitsDone >= 2 ? 'rgba(255, 224, 102, 0.5)' : 'rgba(255, 126, 179, 0.34)';
      context.lineWidth = 12 + hitsDone * 2.5;
      context.beginPath();
      context.arc(counterView.restX, counterView.restY, ringRadius, startAngle, endAngle);
      context.stroke();
    }

    const pipSpacing = 18;
    const pipY = counterView.restY + ringRadius + 12;
    const firstPipX = counterView.restX - ((hitsRequired - 1) * pipSpacing) / 2;
    const pulseScale = hitsRemaining === 1 && !reduced ? 1 + Math.sin(timeMs * 0.014) * 0.14 : 1;

    for (let i = 0; i < hitsRequired; i += 1) {
      const px = firstPipX + i * pipSpacing;
      if (i < hitsRemaining) {
        const pipRadius = 6.5 * pulseScale;
        context.fillStyle = '#ff5e7a';
        context.beginPath();
        context.arc(px, pipY, pipRadius, 0, Math.PI * 2);
        context.fill();

        context.fillStyle = '#ffe47a';
        context.beginPath();
        context.arc(px, pipY, pipRadius * 0.52, 0, Math.PI * 2);
        context.fill();

        context.strokeStyle = '#fffdf4';
        context.lineWidth = 2.5;
        context.beginPath();
        context.arc(px, pipY, pipRadius, 0, Math.PI * 2);
        context.stroke();
      } else {
        context.fillStyle = 'rgba(38, 20, 68, 0.24)';
        context.beginPath();
        context.arc(px, pipY, 5, 0, Math.PI * 2);
        context.fill();

        context.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        context.lineWidth = 2;
        context.beginPath();
        context.arc(px, pipY, 5, 0, Math.PI * 2);
        context.stroke();
      }
    }
    context.restore();
  }

  sync(snapshot, update) {
    if (!snapshot.duel?.active) this.lastCastKey = '';
    if (update.effect === 'monster-defeated' || this.poseState === 'defeating') return;

    let showedNewEnemy = false;
    if (update.effect === 'start' || this.textureKey !== snapshot.monsterTexture) {
      this.show(snapshot.monsterTexture);
      showedNewEnemy = true;
    }

    if (snapshot.duel?.active) {
      const castKey = `${snapshot.board}:${snapshot.duel.monsterId}:${snapshot.duel.bubbleIndex}`;
      const isNewCast = castKey !== this.lastCastKey;
      if (isNewCast) {
        this.lastCastKey = castKey;
        this.scene.playSfx('monster-cast', 0.34);
      }
      const willAnimateHit = (update.effect === 'armor-break' || update.effect === 'core-hit' || HIT_EFFECTS.includes(update.effect)) && snapshot.lastDamage > 0;
      if (!willAnimateHit && this.poseState === 'idle' && this.sprite.visible) {
        const material = getMonsterMaterial(snapshot.monsterId);
        if (this.sprite.textureKey !== material.castTexture) this.setTextureIfAvailable(material.castTexture);
        if (isNewCast && !showedNewEnemy && !this.scene.reducedMotion) this.playCastBounce();
      }
    } else if (this.poseState === 'idle' && this.sprite.visible && this.sprite.textureKey !== snapshot.monsterTexture) {
      this.setTextureIfAvailable(snapshot.monsterTexture);
    }
  }

  show(textureKey) {
    this.stopMotion();
    this.pendingNextTexture = undefined;
    this.resolveLayout();
    this.applyTexture(textureKey);
    if (this.scene.reducedMotion) {
      this.poseState = 'idle';
      return;
    }
    this.poseState = 'entering';
    this.sprite.setAlpha(0).setScale(this.restScaleX * 0.72, this.restScaleY * 0.72).setY(this.centerY - 14);
    this.tweens.chain(
      this.sprite,
      [{ alpha: 1, y: this.centerY, scaleX: this.restScaleX, scaleY: this.restScaleY, duration: 300, ease: 'Back.Out' }],
      () => {
        this.poseState = 'idle';
        const snapshot = this.scene.latestSnapshot;
        this.setTextureIfAvailable(this.getRestingTexture(snapshot));
        if (snapshot?.duel?.active) this.playCastBounce();
        else this.startBreathing();
      },
    );
  }

  animateHit(monsterId) {
    if (this.poseState === 'defeating') this.finishDefeatTransition();
    if (!this.sprite.visible) return false;
    const material = getMonsterMaterial(monsterId);
    this.stopMotion();
    this.poseState = 'hit';
    this.setTextureIfAvailable(material.hitTexture);
    this.resetPose();
    this.scene.needsRender = true;
    if (!this.scene.reducedMotion) {
      this.scene.spawnRippleRing({ x: WIDTH / 2, y: this.centerY, radius: this.displaySize * 0.24, strokeWidth: 7, color: material.droplets[0] ?? 0xffd66b, strokeAlpha: 0.78, startScale: 0.7, endScale: 1.65, duration: 190 });
      this.scene.dropletEmitter.explode(8, WIDTH / 2, this.centerY, 34, material.droplets);
      this.tweens.chain(this.sprite, [
        { x: WIDTH / 2 + material.offsetX, y: this.centerY + material.offsetY, angle: material.angle, scaleX: this.restScaleX * material.squashX, scaleY: this.restScaleY * material.squashY, duration: material.duration, ease: 'Cubic.Out' },
        { x: WIDTH / 2 - material.offsetX * 0.35, y: this.centerY - material.offsetY * 0.35, angle: -material.angle * 0.45, scaleX: this.restScaleX * material.reboundX, scaleY: this.restScaleY * material.reboundY, duration: 85, ease: 'Sine.InOut' },
        { x: WIDTH / 2, y: this.centerY, angle: 0, scaleX: this.restScaleX, scaleY: this.restScaleY, duration: 135, ease: 'Jelly.Out' },
      ], () => this.startBreathing());
    }
    this.timers.delayedCall(165, () => this.setTextureIfAvailable(material.dazeTexture), 'enemy');
    this.timers.delayedCall(320, () => {
      this.poseState = 'idle';
      const snapshot = this.scene.latestSnapshot;
      this.setTextureIfAvailable(this.getRestingTexture(snapshot));
      if (snapshot?.duel?.active && !this.scene.reducedMotion) this.playCastBounce();
    }, 'enemy');
    return true;
  }

  animateEntrance(entrance, snapshot = this.scene.latestSnapshot) {
    if (this.scene.reducedMotion || !this.sprite || !this.sprite.visible || this.poseState === 'defeating' || this.poseState === 'hit') return;
    const material = getMonsterMaterial(entrance?.monsterId ?? snapshot?.monsterId);
    this.stopMotion();
    this.poseState = 'cast';
    this.setTextureIfAvailable(material.castTexture);
    this.resetPose();
    this.sprite.setScale(this.restScaleX * 1.12, this.restScaleY * 0.88);
    this.tweens.chain(
      this.sprite,
      [
        { y: this.centerY - 16, scaleX: this.restScaleX * 0.94, scaleY: this.restScaleY * 1.09, duration: 105, ease: 'Cubic.Out' },
        { y: this.centerY, scaleX: this.restScaleX, scaleY: this.restScaleY, duration: 135, ease: 'Jelly.Out' },
      ],
      () => {
        if (this.poseState === 'cast') this.startBreathing();
      },
    );
    this.timers.delayedCall(220, () => {
      if (this.poseState !== 'cast') return;
      this.poseState = 'idle';
      const current = this.scene.latestSnapshot;
      this.setTextureIfAvailable(this.getRestingTexture(current));
      if (!this.breathing?.isPlaying()) this.startBreathing();
    }, 'enemy');
  }

  animateAttack(attack, snapshot) {
    if (this.poseState === 'defeating' || !this.sprite.visible) return;
    const material = getMonsterMaterial(attack?.monsterId ?? snapshot.monsterId);
    this.stopMotion();
    if (this.scene.reducedMotion) {
      this.poseState = 'idle';
      this.setTextureIfAvailable(snapshot.monsterTexture || this.textureKey);
      this.resetPose();
      return;
    }
    this.poseState = 'attack';
    this.setTextureIfAvailable(material.castTexture);
    this.resetPose();
    this.scene.spawnRippleRing({ x: WIDTH / 2, y: this.centerY + 18, radius: this.displaySize * 0.28, strokeWidth: 8, color: material.auraColor, strokeAlpha: 0.8, startScale: 0.75, endScale: 1.85, duration: 240 });
    this.scene.dropletEmitter.explode(14, WIDTH / 2, this.centerY + 24, 36, material.droplets);
    this.tweens.chain(this.sprite, [
      { y: this.centerY + 34, scaleX: this.restScaleX * 1.14, scaleY: this.restScaleY * 1.14, duration: 110, ease: 'Cubic.Out' },
      { y: this.centerY, scaleX: this.restScaleX, scaleY: this.restScaleY, duration: 220, ease: 'Jelly.Out' },
    ], () => {
      this.poseState = 'idle';
      this.setTextureIfAvailable(this.getRestingTexture());
      this.startBreathing();
    });
  }

  animateDefeated(defeated, snapshot) {
    this.stopMotion();
    this.poseState = 'defeating';
    this.resolveLayout();
    const defeatedMaterial = getMonsterMaterial(defeated?.id);
    const oldBaseTexture = defeated?.texture || this.textureKey || snapshot.monsterTexture;
    const oldPoseTexture = defeated?.id && this.atlas.getTexture(defeatedMaterial.dazeTexture)
      ? defeatedMaterial.dazeTexture
      : defeated?.id && this.atlas.getTexture(defeatedMaterial.hitTexture)
        ? defeatedMaterial.hitTexture
        : oldBaseTexture;
    const nextTexture = snapshot.monsterTexture;
    this.pendingNextTexture = nextTexture;
    this.applyTexture(oldBaseTexture, oldPoseTexture);

    if (!this.scene.reducedMotion) {
      const burstX = WIDTH / 2;
      const burstY = this.centerY;
      this.scene.spawnRippleRing({ x: burstX, y: burstY, radius: 92, depth: 30, strokeWidth: 12, color: 0xffd66b, strokeAlpha: 0.9, startScale: 0.6, endScale: 2.2, duration: 320 });
      this.scene.spawnRippleRing({ x: burstX, y: burstY, radius: 100, depth: 29, fillColor: 0x9bf1e2, fillAlpha: 0.3, endScale: 1.9, duration: 240, ease: 'Sine.Out' });
      const popTexture = this.atlas.getScaledTexture('bubble-pop-burst', ENEMY_CACHE_SIZE);
      if (popTexture) {
        const pop = new Sprite('bubble-pop-burst', popTexture, ENEMY_CACHE_SIZE, ENEMY_CACHE_SIZE, 30)
          .setPosition(burstX, burstY).setDisplaySize(this.displaySize * 0.92, this.displaySize * 0.92).setAlpha(0.95);
        this.scene.transientEffects.add(pop);
        this.tweens.add({ targets: pop, scaleX: pop.scaleX * 1.48, scaleY: pop.scaleY * 1.48, alpha: 0, duration: 210, ease: 'Cubic.Out', onComplete: () => this.scene.destroyTransient(pop) });
      }
      this.scene.dropletEmitter.explode(42, burstX, burstY, 66, defeatedMaterial.droplets);
    }

    if (this.scene.reducedMotion) {
      this.enterNextMonster(nextTexture);
      return;
    }
    this.tweens.chain(this.sprite, [
      { scaleX: this.restScaleX * 1.16, scaleY: this.restScaleY * 1.16, duration: 50, ease: 'Cubic.Out' },
      { alpha: 0, y: this.centerY - 44, angle: 13, scaleX: this.restScaleX * 0.88, scaleY: this.restScaleY * 1.14, duration: 165, ease: 'Back.In' },
    ], () => this.enterNextMonster(nextTexture));
  }

  enterNextMonster(nextTexture) {
    this.pendingNextTexture = undefined;
    this.resolveLayout();
    this.applyTexture(nextTexture);
    if (this.scene.reducedMotion) {
      this.poseState = 'idle';
      return;
    }
    this.poseState = 'entering';
    this.sprite.setAlpha(0).setScale(this.restScaleX * 0.86, this.restScaleY * 1.14).setY(this.centerY - 36);
    this.tweens.chain(this.sprite, [
      { alpha: 1, y: this.centerY + 6, scaleX: this.restScaleX * 1.11, scaleY: this.restScaleY * 0.89, duration: 140, ease: 'Cubic.Out' },
      { y: this.centerY, scaleX: this.restScaleX, scaleY: this.restScaleY, duration: 190, ease: 'Jelly.Out' },
    ], () => {
      this.poseState = 'idle';
      this.startBreathing();
    });
  }

  finishDefeatTransition() {
    if (this.poseState !== 'defeating') return;
    const nextTexture = this.pendingNextTexture ?? this.scene.latestSnapshot?.monsterTexture ?? this.textureKey;
    this.stopMotion();
    this.poseState = 'idle';
    this.pendingNextTexture = undefined;
    this.resolveLayout();
    this.applyTexture(nextTexture);
    if (!this.scene.reducedMotion) this.startBreathing();
  }

  playCastBounce() {
    if (this.scene.reducedMotion || !this.sprite.visible || this.poseState !== 'idle') return;
    this.stopMotion();
    this.sprite.setPosition(WIDTH / 2, this.centerY).setAngle(0).setScale(this.restScaleX * 1.09, this.restScaleY * 0.92);
    this.tweens.chain(
      this.sprite,
      [{ y: this.centerY - 8, scaleX: this.restScaleX, scaleY: this.restScaleY, duration: 180, ease: 'Jelly.Out' }],
      () => this.startBreathing(),
    );
  }

  updateIdleBlink(delta, snapshot) {
    if (!this.sprite.visible || this.poseState !== 'idle' || !this.textureKey || snapshot?.duel?.active) return;
    if ((snapshot?.activeBuffs?.freezeMs ?? 0) > 0) return;
    this.nextBlinkMs -= delta;
    if (this.nextBlinkMs > 0) return;
    this.nextBlinkMs = 2400 + Math.random() * 1800;
    const material = getMonsterMaterial(snapshot?.monsterId);
    if (!this.atlas.getTexture(material.blinkTexture)) return;
    const idleKey = this.textureKey;
    this.animator.play(this.sprite, [{ key: material.blinkTexture, duration: 130 }, { key: idleKey, duration: 1 }], {
      onFrame: (frame) => {
        if (!this.sprite.visible || this.poseState !== 'idle' || this.textureKey !== idleKey || this.scene.latestSnapshot?.duel?.active) return;
        this.setTextureIfAvailable(frame.key);
      },
    });
  }

  snapToRestingPose() {
    this.stopMotion();
    this.poseState = 'idle';
    const idleTexture = this.scene.latestSnapshot?.monsterTexture || this.textureKey;
    if (idleTexture) {
      this.applyTexture(idleTexture, this.getRestingTexture());
    } else {
      this.sprite.setPosition(WIDTH / 2, this.centerY).setDisplaySize(this.displaySize, this.displaySize);
      this.restScaleX = this.sprite.scaleX;
      this.restScaleY = this.sprite.scaleY;
      this.resetPose();
    }
  }

  relayout(canvas = this.scene.canvas) {
    if (!this.sprite.visible) return;
    if (this.poseState === 'defeating') {
      this.finishDefeatTransition();
      return;
    }
    this.resolveLayout(canvas);
    this.snapToRestingPose();
    if (!this.scene.reducedMotion) this.startBreathing();
  }

  applyReducedMotion(reduced) {
    if (reduced && this.poseState === 'defeating') this.finishDefeatTransition();
    if (!this.sprite.visible || this.poseState === 'defeating') return;
    this.snapToRestingPose();
    if (!reduced) this.startBreathing();
  }

  startBreathing() {
    if (this.scene.reducedMotion || !this.sprite.visible || this.scene.latestSnapshot?.phase === 'idle') return;
    this.breathing?.stop();
    this.sprite.setPosition(WIDTH / 2, this.centerY).setScale(this.restScaleX, this.restScaleY);
    this.breathing = this.tweens.add({
      targets: this.sprite, y: this.centerY - 5,
      scaleX: this.restScaleX * 1.018, scaleY: this.restScaleY * 0.982,
      duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.InOut',
    });
  }

  stopMotion() {
    this.timers.clearTag('enemy');
    this.animator.stop(this.sprite);
    this.breathing?.stop();
    this.breathing = undefined;
    this.tweens.killTweensOf(this.sprite);
  }

  reset() {
    this.stopMotion();
    this.poseState = 'idle';
    this.textureKey = '';
    this.pendingNextTexture = undefined;
    this.lastCastKey = '';
    this.sprite.setVisible(false).setAlpha(1).setAngle(0);
  }

  getDebugState() {
    return {
      visible: this.sprite.visible,
      texture: this.sprite.textureKey,
      alpha: Number(this.sprite.alpha.toFixed(2)),
      x: Math.round(this.sprite.x),
      y: Math.round(this.sprite.y),
      restY: Math.round(this.centerY),
      displayWidth: Math.round(this.sprite.displayWidth),
      displayHeight: Math.round(this.sprite.displayHeight),
      restDisplayWidth: Math.round(this.sprite.width * this.restScaleX),
      restDisplayHeight: Math.round(this.sprite.height * this.restScaleY),
      scaleX: Number(this.sprite.scaleX.toFixed(3)),
      scaleY: Number(this.sprite.scaleY.toFixed(3)),
      breathing: this.breathing?.isPlaying() ?? false,
    };
  }
}
