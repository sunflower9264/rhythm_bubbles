const LOADING_BUBBLE_COUNT = 8;
const CORRECT_EFFECTS = ['correct', 'board-clear', 'monster-defeated'];
const TOAST_DURATION_MS = 1200;
const COMBO_PUNCH_DURATION_MS = 250;

export class AppUI {
  constructor(controller, root) {
    this.controller = controller;
    this.root = root;
    this.loadingStartedAt = performance.now();
    this.loadingProgress = 0;
    this.loadingCompletionTimer = undefined;
    this.resourcesReady = false;
    this.hasHitTarget = false;
    this.hasShownZeroScoreMistake = false;
    this.previousCombo = 0;
    this.lastEnemyHealthRatio = -1;
    this.comboPunchTimer = undefined;
    this.toastTimer = undefined;
    this.liveToken = 0;

    this.root.parentElement?.querySelector(':scope > #loading-screen')?.remove();
    this.root.innerHTML = this.template();
    this.controller.subscribe((update) => this.sync(update));
  }

  sync(update) {
    const { snapshot, effect } = update;

    if (effect === 'start') {
      this.hasHitTarget = false;
      this.hasShownZeroScoreMistake = false;
      this.previousCombo = 0;
      this.lastEnemyHealthRatio = -1;
      this.clearComboPunch();
      this.clearToast();
    }

    const previousCombo = this.previousCombo;
    this.toggleClass('#hud', 'is-visible', this.resourcesReady && snapshot.phase !== 'idle');

    this.text('#score-value', String(snapshot.score));
    this.text('#best-score-value', String(this.controller.getBestScore()));

    this.text('#enemy-name', snapshot.monsterName);
    this.text('#monster-count', `第 ${snapshot.monsterIndex} 只`);
    this.text('#enemy-health-value', `${snapshot.monsterHp}/${snapshot.monsterMaxHp}`);
    const healthBar = this.get('.health-track--enemy');
    this.attribute(healthBar, 'aria-valuenow', String(snapshot.monsterHp));
    this.attribute(healthBar, 'aria-valuemax', String(snapshot.monsterMaxHp));
    const enemyRatio = snapshot.monsterHp / snapshot.monsterMaxHp;
    if (enemyRatio !== this.lastEnemyHealthRatio) {
      this.style('#enemy-health-fill', 'width', `${enemyRatio * 100}%`);
      this.lastEnemyHealthRatio = enemyRatio;
    }
    this.renderTargetBubbles(snapshot.remainingTargets);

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
      this.showToast(`击败 ${name}！+${snapshot.lastDefeatBonus}`);
      this.announce(`击败 ${name}`);
    } else if (effect === 'mistake') {
      if (previousCombo >= 2) {
        this.showToast('连击中断');
      } else if (snapshot.lastScoreDelta === 0 && !this.hasShownZeroScoreMistake) {
        this.hasShownZeroScoreMistake = true;
        this.showToast('带金圈的泡泡才得分 · 最低 0 分');
      }
      const scoreMessage = snapshot.lastScoreDelta < 0
        ? `普通泡泡，扣 ${Math.abs(snapshot.lastScoreDelta)} 分`
        : '普通泡泡，不加分';
      this.announce(previousCombo >= 2 ? `${scoreMessage}，连击中断` : scoreMessage);
    }

    this.previousCombo = snapshot.combo;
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
    const value = String(percent);
    if (progressBar.getAttribute('aria-valuenow') !== value) progressBar.setAttribute('aria-valuenow', value);
    this.text('#loading-progress-value', `${percent}%`);
    const filledCount = Math.ceil(this.loadingProgress * LOADING_BUBBLE_COUNT);
    this.root.querySelectorAll('.loading-progress-bubbles i').forEach((bubble, index) => {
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
    const label = `还需点击 ${remaining} 个泡泡`;
    if (targetBubbles.getAttribute('aria-label') !== label) targetBubbles.setAttribute('aria-label', label);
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
    const element = this.root.querySelector(selector);
    if (!element) throw new Error(`Missing UI element: ${selector}`);
    return element;
  }

  template() {
    return `
      <section id="loading-screen" class="loading-screen is-visible" aria-label="正在加载游戏资源" aria-live="polite">
        <img class="loading-game-title" src="art/game-title.webp" alt="泡泡侠大战海洋怪">
        <div id="loading-progress" class="loading-progress-wrap" role="progressbar" aria-label="游戏资源加载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="loading-progress-bubbles" aria-hidden="true">
            ${Array.from({ length: LOADING_BUBBLE_COUNT }, () => '<i></i>').join('')}
          </div>
          <strong id="loading-progress-value" class="loading-progress-value">0%</strong>
        </div>
      </section>

      <section id="hud" class="hud" aria-label="游戏状态">
        <div class="hud-safe">
          <div class="score-card">
            <small>得分</small>
            <strong id="score-value">0</strong>
            <span>最佳 <b id="best-score-value">0</b></span>
          </div>
          <div id="enemy-status" class="enemy-status">
            <div class="enemy-heading"><strong id="enemy-name">紫莓果冻</strong><span id="monster-count">第 1 只</span></div>
            <div class="health-track health-track--enemy liquid-meter" role="progressbar" aria-label="怪物生命" aria-valuemin="0" aria-valuemax="80" aria-valuenow="80">
              <i id="enemy-health-fill" class="liquid-fill"></i>
              <b id="enemy-health-value">80/80</b>
            </div>
          </div>
          <div id="target-bubbles" class="target-bubbles" role="status" aria-label="还需点击 0 个泡泡"></div>
        </div>
      </section>

      <div id="combo-burst" class="combo-burst" aria-hidden="true">
        <span><b id="combo-burst-value">2</b><i>连击</i></span>
        <strong>COMBO</strong>
      </div>
      <p id="play-hint" class="play-hint">戳带金圈的泡泡，打它！</p>
      <div id="level-toast" class="level-toast" aria-hidden="true"></div>
      <div id="live-region" class="sr-only" aria-live="polite"></div>
    `;
  }
}
