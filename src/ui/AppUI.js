import { MAX_MONSTER_SHIELD } from '../game/core/GameSession.js';
import { ITEM_LIST } from '../game/core/items.js';

const LOADING_BUBBLE_COUNT = 8;
const CORRECT_EFFECTS = ['correct', 'trait-crit', 'armor-break', 'core-hit', 'counter-hit', 'board-clear', 'monster-defeated'];
const TOAST_DURATION_MS = 1200;
const COMBO_PUNCH_DURATION_MS = 250;

const ITEM_TOASTS = {
  vortex: '深海旋涡！横扫泡泡',
  freeze: '寒冰凝时！定格怪招',
  rainbow: '彩虹连爆！3×3 爆破',
  frenzy: '黄金泡泡潮！全盘随便戳',
};

export class AppUI {
  constructor(controller, root) {
    this.controller = controller;
    this.root = root;
    this.loadingStartedAt = performance.now();
    this.loadingProgress = 0;
    this.loadingCompletionTimer = undefined;
    this.resourcesReady = false;
    this.hasHitTarget = false;
    this.hasShownZeroCoinMistake = false;
    this.previousCombo = 0;
    this.lastEnemyHealthRatio = -1;
    this.lastEnemyShieldRatio = -1;
    this.lastBadgeText = '';
    this.lastBadgeMode = '';
    this.lastItemStates = new Map();
    this.comboPunchTimer = undefined;
    this.toastTimer = undefined;
    this.liveToken = 0;
    this.elements = new Map();

    this.root.parentElement?.querySelector(':scope > #loading-screen')?.remove();
    this.root.innerHTML = this.template();
    this.elements.clear();
    this.loadingBubbles = [...this.root.querySelectorAll('.loading-progress-bubbles i')];
    this.bindItemDock();
    this.controller.subscribe((update) => this.sync(update));
  }

  bindItemDock() {
    const dock = this.get('#item-dock');
    const stopPropagation = (event) => {
      event.stopPropagation();
    };
    dock.addEventListener('pointerdown', stopPropagation);
    dock.addEventListener('pointermove', stopPropagation);
    dock.addEventListener('pointerup', stopPropagation);
    dock.addEventListener('click', (event) => {
      const button = event.target.closest?.('.item-slot');
      if (!button) return;
      event.stopPropagation();
      const itemId = button.dataset.itemId;
      if (!itemId) return;
      this.controller.useItem(itemId);
    });
  }

  sync(update) {
    const { snapshot, effect } = update;

    if (effect === 'start') {
      this.hasHitTarget = false;
      this.hasShownZeroCoinMistake = false;
      this.previousCombo = 0;
      this.lastEnemyHealthRatio = -1;
      this.lastEnemyShieldRatio = -1;
      this.lastBadgeText = '';
      this.lastBadgeMode = '';
      this.lastItemStates.clear();
      this.liveToken += 1;
      this.clearComboPunch();
      this.clearToast();
    }

    const previousCombo = this.previousCombo;
    const isPlayingUi = this.resourcesReady && snapshot.phase !== 'idle';
    this.toggleClass('#hud', 'is-visible', isPlayingUi);
    this.toggleClass('#item-dock', 'is-visible', isPlayingUi);

    const coins = snapshot.coins ?? 0;
    this.text('#coin-value', String(coins));

    const shield = snapshot.monsterShield ?? 0;
    const bounty = snapshot.monsterBounty ?? 0;
    const duelActive = Boolean(snapshot.duel?.active);
    const freezeMs = snapshot.activeBuffs?.freezeMs ?? 0;
    const rainbowMs = snapshot.activeBuffs?.rainbowMs ?? 0;
    this.text('#enemy-name', snapshot.monsterName);
    this.text('#monster-count', `第 ${snapshot.monsterIndex} 只`);

    let badgeText = '';
    let badgeMode = '';
    if (freezeMs > 0) {
      badgeText = '冰封中';
      badgeMode = 'is-freeze';
    } else if (rainbowMs > 0) {
      badgeText = '彩虹中';
      badgeMode = 'is-rainbow';
    } else if (duelActive) {
      badgeText = '蓄力·破招';
      badgeMode = 'is-duel';
    } else if (bounty > 0) {
      badgeText = `悬赏+${bounty}`;
      badgeMode = 'is-bounty';
    } else if (snapshot.traitName) {
      badgeText = snapshot.traitName;
      badgeMode = 'is-trait';
    }
    if (badgeText !== this.lastBadgeText || badgeMode !== this.lastBadgeMode) {
      this.lastBadgeText = badgeText;
      this.lastBadgeMode = badgeMode;
      this.text('#enemy-duel-badge', badgeText);
      const badge = this.get('#enemy-duel-badge');
      this.toggleClass(badge, 'is-freeze', badgeMode === 'is-freeze');
      this.toggleClass(badge, 'is-rainbow', badgeMode === 'is-rainbow');
      this.toggleClass(badge, 'is-duel', badgeMode === 'is-duel');
      this.toggleClass(badge, 'is-bounty', badgeMode === 'is-bounty');
      this.toggleClass(badge, 'is-trait', badgeMode === 'is-trait');
    }

    const healthText = shield > 0
      ? `${snapshot.monsterHp}/${snapshot.monsterMaxHp} · 盾${shield}`
      : `${snapshot.monsterHp}/${snapshot.monsterMaxHp}`;
    this.text('#enemy-health-value', healthText);
    const healthBar = this.get('.health-track--enemy');
    this.attribute(healthBar, 'aria-valuenow', String(snapshot.monsterHp));
    this.attribute(healthBar, 'aria-valuemax', String(snapshot.monsterMaxHp));
    const enemyRatio = snapshot.monsterHp / Math.max(1, snapshot.monsterMaxHp);
    if (enemyRatio !== this.lastEnemyHealthRatio) {
      this.style('#enemy-health-fill', 'width', `${enemyRatio * 100}%`);
      this.lastEnemyHealthRatio = enemyRatio;
    }
    const shieldRatio = shield > 0 ? Math.min(1, shield / MAX_MONSTER_SHIELD) : 0;
    if (shieldRatio !== this.lastEnemyShieldRatio) {
      this.style('#enemy-shield-fill', 'width', `${shieldRatio * 100}%`);
      this.lastEnemyShieldRatio = shieldRatio;
    }

    this.renderTargetBubbles(snapshot.remainingTargets);
    this.toggleClass('#target-bubbles', 'is-frenzy', snapshot.boardKind === 'frenzy');
    this.syncItemDock(snapshot);

    const comboVisible = snapshot.combo >= 2 && snapshot.phase !== 'idle';
    this.text('#combo-burst-value', String(snapshot.combo));
    this.toggleClass('#combo-burst', 'is-visible', comboVisible);
    this.toggleClass('#combo-burst', 'is-hot', snapshot.combo >= 5);
    this.toggleClass('#combo-burst', 'is-fever', snapshot.combo >= 10);

    if (CORRECT_EFFECTS.includes(effect)) {
      this.hasHitTarget = true;
      if (comboVisible) this.triggerComboPunch();
    }

    const showHint = this.resourcesReady && !this.hasHitTarget && snapshot.phase !== 'idle';
    this.toggleClass('#play-hint', 'is-visible', showHint);

    if (effect === 'monster-defeated') {
      const name = snapshot.lastDefeated?.name ?? snapshot.monsterName;
      const recovered = snapshot.lastBountyRecovered ?? 0;
      if (recovered > 0) {
        this.showToast(`击败 ${name}！+${snapshot.lastDefeatBonus} · 追回+${recovered}`);
        this.announce(`击败 ${name}，追回 ${recovered} 泡泡币`);
      } else {
        this.showToast(`击败 ${name}！+${snapshot.lastDefeatBonus}`);
        this.announce(`击败 ${name}`);
      }
    } else if (effect === 'item-used' || effect === 'item-vortex' || effect === 'item-freeze' || effect === 'item-rainbow' || effect === 'item-frenzy') {
      const itemId = snapshot.lastItemUsed?.id || effect.replace(/^item-/, '');
      const msg = ITEM_TOASTS[itemId] || snapshot.lastItemUsed?.name || '道具已发动';
      this.showToast(msg);
      this.announce(msg);
    } else if (effect === 'trait-crit' && snapshot.lastTraitEvent?.label) {
      const evt = snapshot.lastTraitEvent;
      const parts = [evt.label];
      if (evt.bonusCoins > 0) parts.push(`+${evt.bonusCoins}币`);
      const text = parts.join(' ');
      this.showToast(text);
      this.announce(text);
    } else if (effect === 'counter-hit') {
      const bonus = snapshot.lastCounterBonus ?? 0;
      const recovered = snapshot.lastBountyRecovered ?? 0;
      if (recovered > 0) {
        this.showToast(`破招暴击！+${bonus} · 追回+${recovered}`);
        this.announce(`破招暴击，加 ${bonus} 泡泡币，追回 ${recovered} 泡泡币`);
      } else {
        this.showToast(`破招暴击！+${bonus}`);
        this.announce(`破招暴击，加 ${bonus} 泡泡币`);
      }
    } else if (effect === 'monster-attack') {
      const attack = snapshot.lastMonsterAttack;
      const evtLabel = snapshot.lastTraitEvent?.label;
      const moveName = evtLabel || attack?.moveName || '怪招';
      const stolen = attack?.stolen ?? 0;
      if (stolen > 0) {
        this.showToast(`${moveName} · 抢走 ${stolen} 币`);
        this.announce(`${snapshot.monsterName}发动${moveName}，抢走 ${stolen} 泡泡币`);
      } else {
        this.showToast(`${snapshot.monsterName} · ${moveName}`);
        this.announce(`${snapshot.monsterName}${moveName}`);
      }
    } else if (effect === 'core-hit' && snapshot.lastCoreHit) {
      this.announce(`破核 ${snapshot.lastCoreHit.hitsDone}/${snapshot.lastCoreHit.hitsRequired}`);
    } else if (effect === 'armor-break') {
      this.announce('击碎护甲');
    } else if (effect === 'ink-wipe') {
      this.announce('擦净墨汁');
    } else if (effect === 'next-board' && snapshot.boardKind === 'frenzy') {
      this.showToast('黄金泡泡潮！全盘随便戳');
      this.announce('黄金泡泡潮，全盘可点击');
    } else if (effect === 'mistake') {
      const delta = snapshot.lastCoinDelta ?? 0;
      if (previousCombo >= 2) {
        this.showToast('连击中断');
      } else if (delta === 0 && !this.hasShownZeroCoinMistake) {
        this.hasShownZeroCoinMistake = true;
        this.showToast('戳带金圈的泡泡赚泡泡币');
      }
      const msg = delta < 0 ? `普通泡泡，扣 ${Math.abs(delta)} 泡泡币` : '普通泡泡，不加币';
      this.announce(previousCombo >= 2 ? `${msg}，连击中断` : msg);
    }

    this.previousCombo = snapshot.combo;
  }

  syncItemDock(snapshot) {
    const coins = snapshot.coins ?? 0;
    const activeBuffs = snapshot.activeBuffs ?? { freezeMs: 0, rainbowMs: 0 };
    const cooldowns = snapshot.itemCooldowns ?? {};
    const items = Array.isArray(snapshot.items) && snapshot.items.length > 0
      ? snapshot.items
      : ITEM_LIST.map((item) => {
        const remainingCooldownMs = cooldowns[item.id] ?? 0;
        const activeMs = item.id === 'freeze'
          ? (activeBuffs.freezeMs ?? 0)
          : item.id === 'rainbow'
            ? (activeBuffs.rainbowMs ?? 0)
            : 0;
        return {
          ...item,
          affordable: coins >= item.cost,
          remainingCooldownMs,
          activeMs,
        };
      });

    for (const item of items) {
      const selector = `.item-slot[data-item-id="${item.id}"]`;
      const button = this.get(selector);
      const fillPct = Math.round(Math.max(0, Math.min(1, coins / Math.max(1, item.cost))) * 100);
      const activeMs = item.activeMs ?? 0;
      const activeSec = activeMs > 0 ? Math.ceil(activeMs / 1000) : 0;
      const isCooldown = (item.remainingCooldownMs ?? 0) > 0;
      const isActive = activeSec > 0;
      const isReady = Boolean(item.affordable) && !isCooldown && snapshot.phase === 'playing';
      const disabled = !isReady;
      const stateKey = `${fillPct}|${isReady ? 1 : 0}|${isActive ? 1 : 0}|${isCooldown ? 1 : 0}|${activeSec}|${disabled ? 1 : 0}`;
      if (this.lastItemStates.get(item.id) === stateKey) continue;
      this.lastItemStates.set(item.id, stateKey);

      this.style(button, '--fill', `${fillPct}%`);
      this.toggleClass(button, 'is-ready', isReady);
      this.toggleClass(button, 'is-active', isActive);
      this.toggleClass(button, 'is-cooldown', isCooldown && !isActive);
      button.disabled = disabled;
      this.attribute(button, 'aria-disabled', String(disabled));

      const badge = this.get(`${selector} .item-badge`);
      const badgeText = activeSec > 0 ? `${activeSec}s` : '';
      if (badge.textContent !== badgeText) badge.textContent = badgeText;
      this.toggleClass(badge, 'is-visible', activeSec > 0);
    }
  }

  triggerComboPunch() {
    const combo = this.get('#combo-burst');
    if (this.comboPunchTimer !== undefined) window.clearTimeout(this.comboPunchTimer);
    combo.classList.remove('is-punch');
    void combo.offsetWidth;
    combo.classList.add('is-punch');
    this.comboPunchTimer = window.setTimeout(() => {
      this.comboPunchTimer = undefined;
      combo.classList.remove('is-punch');
    }, COMBO_PUNCH_DURATION_MS);
  }

  clearComboPunch() {
    if (this.comboPunchTimer !== undefined) window.clearTimeout(this.comboPunchTimer);
    this.comboPunchTimer = undefined;
    this.get('#combo-burst').classList.remove('is-punch');
  }

  showToast(message) {
    const toast = this.get('#level-toast');
    toast.textContent = message;
    toast.classList.remove('is-active');
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    toast.classList.toggle('is-static', reducedMotion);
    void toast.offsetWidth;
    toast.classList.add('is-active');
    if (this.toastTimer !== undefined) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastTimer = undefined;
      toast.classList.remove('is-active');
    }, TOAST_DURATION_MS);
  }

  clearToast() {
    if (this.toastTimer !== undefined) window.clearTimeout(this.toastTimer);
    this.toastTimer = undefined;
    const toast = this.get('#level-toast');
    toast.classList.remove('is-active', 'is-static');
    if (toast.textContent !== '') toast.textContent = '';
  }

  setLoadingProgress(progress) {
    this.loadingProgress = Math.max(this.loadingProgress, Math.min(1, progress));
    const percent = Math.round(this.loadingProgress * 100);
    const progressBar = this.get('#loading-progress');
    this.attribute(progressBar, 'aria-valuenow', String(percent));
    this.text('#loading-progress-value', `${percent}%`);
    const filledCount = Math.ceil(this.loadingProgress * LOADING_BUBBLE_COUNT);
    this.loadingBubbles.forEach((bubble, index) => {
      this.toggleClass(bubble, 'is-filled', index < filledCount);
      this.toggleClass(bubble, 'is-current', index === filledCount - 1 && percent < 100);
    });
  }

  completeLoading() {
    this.setLoadingProgress(1);
    if (this.loadingCompletionTimer !== undefined) return;
    const delay = Math.max(0, 500 - (performance.now() - this.loadingStartedAt));
    this.loadingCompletionTimer = window.setTimeout(() => {
      this.loadingCompletionTimer = undefined;
      this.resourcesReady = true;
      const loading = this.get('#loading-screen');
      loading.classList.add('is-complete');
      this.controller.start();
      window.setTimeout(() => {
        loading.classList.remove('is-visible');
        loading.setAttribute('aria-hidden', 'true');
      }, 360);
    }, delay);
  }

  renderTargetBubbles(remaining) {
    const targetBubbles = this.get('#target-bubbles');
    while (targetBubbles.childElementCount > remaining) targetBubbles.lastElementChild?.remove();
    while (targetBubbles.childElementCount < remaining) {
      const bubble = document.createElement('i');
      bubble.setAttribute('aria-hidden', 'true');
      targetBubbles.append(bubble);
    }
    this.attribute(targetBubbles, 'aria-label', `还需点击 ${remaining} 个泡泡`);
  }

  toggleClass(target, name, active) {
    const element = typeof target === 'string' ? this.get(target) : target;
    if (element.classList.contains(name) !== active) element.classList.toggle(name, active);
  }

  text(selector, value) {
    const element = this.get(selector);
    if (element.textContent !== value) element.textContent = value;
  }

  attribute(element, name, value) {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }

  announce(message) {
    const region = this.get('#live-region');
    if (region.textContent === message) region.textContent = '';
    const token = ++this.liveToken;
    window.setTimeout(() => {
      if (token !== this.liveToken) return;
      this.text('#live-region', message);
    }, 30);
  }

  style(target, property, value) {
    const element = typeof target === 'string' ? this.get(target) : target;
    if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value);
  }

  get(selector) {
    const cached = this.elements.get(selector);
    if (cached) return cached;
    const element = this.root.querySelector(selector);
    if (!element) throw new Error(`Missing UI element: ${selector}`);
    this.elements.set(selector, element);
    return element;
  }

  template() {
    const itemButtons = ITEM_LIST.map((item) => `
      <button
        type="button"
        class="item-slot"
        data-item-id="${item.id}"
        style="--item-accent:${item.accent};--fill:0%"
        aria-label="${item.name}（${item.cost} 泡泡币）"
        aria-disabled="true"
        disabled
      >
        <span class="item-fill" aria-hidden="true"></span>
        <img class="item-icon" src="art/${item.icon}.webp" alt="" draggable="false">
        <span class="item-label">${item.shortLabel}</span>
        <span class="item-cost"><i class="coin-dot-xs" aria-hidden="true"></i>${item.cost}</span>
        <b class="item-badge" aria-hidden="true"></b>
      </button>
    `).join('');

    return `
      <section id="loading-screen" class="loading-screen is-visible" aria-label="正在加载游戏资源" aria-live="polite">
        <img class="loading-game-title" src="art/game-title.webp" alt="泡泡侠大战海洋怪" draggable="false">
        <div id="loading-progress" class="loading-progress-wrap" role="progressbar" aria-label="游戏资源加载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="loading-progress-bubbles" aria-hidden="true">
            ${Array.from({ length: LOADING_BUBBLE_COUNT }, () => '<i></i>').join('')}
          </div>
          <strong id="loading-progress-value" class="loading-progress-value">0%</strong>
        </div>
      </section>

      <section id="hud" class="hud" aria-label="游戏状态">
        <div class="hud-safe">
          <div class="hud-top-row">
            <div class="coin-card" aria-label="泡泡币">
              <i class="coin-badge" aria-hidden="true"></i>
              <div class="coin-meta">
                <small>泡泡币</small>
                <strong id="coin-value">0</strong>
              </div>
            </div>
            <div id="enemy-status" class="enemy-status">
              <div class="enemy-heading"><strong id="enemy-name">紫莓果冻</strong><em id="enemy-duel-badge" class="enemy-duel-badge" aria-hidden="true"></em><span id="monster-count">第 1 只</span></div>
              <div class="health-track health-track--enemy liquid-meter" role="progressbar" aria-label="怪物生命" aria-valuemin="0" aria-valuemax="80" aria-valuenow="80">
                <i id="enemy-health-fill" class="liquid-fill"></i>
                <i id="enemy-shield-fill" class="shield-fill"></i>
                <b id="enemy-health-value">80/80</b>
              </div>
            </div>
          </div>
          <div id="target-bubbles" class="target-bubbles" role="status" aria-label="还需点击 0 个泡泡"></div>
          <div id="level-toast" class="level-toast" aria-hidden="true"></div>
        </div>
      </section>

      <nav id="item-dock" class="item-dock" aria-label="海洋道具">
        ${itemButtons}
      </nav>

      <div id="combo-burst" class="combo-burst" aria-hidden="true">
        <span><b id="combo-burst-value">2</b><i>连击</i></span>
        <strong>COMBO</strong>
      </div>
      <p id="play-hint" class="play-hint">戳带金圈的泡泡，攒币用道具！</p>
      <div id="live-region" class="sr-only" aria-live="polite"></div>
    `;
  }
}
