# 无限解压版设计契约（endless mode）

本文是这次改版的单一契约。实现 worker 直接按本文写代码；测试脚本按本文的 DOM id、状态字段和效果名断言。产品动机与调研证据见 `docs/research/stress-relief.md`、`docs/design/expert-review.md`、`docs/design/steelman-score-floor.md`。

## 1. 目标与不变量

用户要的是能吸引流量、后续变现的解压 H5 小游戏。核心体验是打开就能戳泡泡，没有学习成本和失败威胁。

专家会诊（`docs/design/expert-review.md`）里的大部分建议已吸收：更快的怪物血量封顶、目标泡泡不只靠颜色区分、触感只给正反馈、首次 0 分失误的中性提示、首屏资源压缩到约 1MB 量级、首次点击前完成音频解码、动态怪物布局与可读性修正、完整的 reduced-motion 与无障碍语义。以下建议明确推迟到以后有数据再做，本轮不实现：主动“收工”结果页、1080×1920 战绩卡、每 5 杀“航程”提示、同气泡 400ms 防连点、换怪锁定输入、6 目标固定重生、乘法连击倍率。本轮保持更简单的“清空盘面→短等待→换新盘面”和线性连击加分。

- 加载页结束后直接进入游戏（`playing`），没有主菜单、设置、暂停、奖励、图鉴、结算或失败页。
- 玩家没有生命、护盾、能量或大招。只有当前得分和本地最佳分。
- 怪物没有技能、攻击计时、蓄力、护盾或特殊机制。五只海洋怪只是不同外观和名字，轮流挨打。
- 无限游玩，没有终点。点对亮色目标泡泡就戳破并伤害当前怪物、加分；点错普通泡泡扣分并清空连击。
- 盘面固定 4×4，目标泡泡持续显示、任意顺序可点。
- 玩法数值和判定只存在于 `src/game/core/`；渲染层与 UI 只读快照、播放反馈，不改规则状态。
- 必须保留 `window.render_game_to_text()` 和 `window.advanceTime(ms)`。

## 2. 规则数值（单一来源：`GameSession.js` 导出常量）

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `BOARD_REFILL_MS` | `420` | 最后一个目标泡泡被点掉后换新盘面的等待时间 |
| `BASE_POINTS` | `10` | 第 1 连击的正确点击得分 |
| `COMBO_BONUS_CAP` | `10` | 连击每高 1 点多加 1 分，最多加 10 |
| `MISTAKE_PENALTY` | `10` | 点错一次扣的分 |
| `DEFEAT_BONUS` | `50` | 击败一只怪物的奖励分 |

- 正确点击：先 `combo += 1`，`points = BASE_POINTS + Math.min(combo - 1, COMBO_BONUS_CAP)`，`score += points`，`monsterHp = Math.max(0, monsterHp - points)`。所以单次得分在 10 到 20 之间，伤害等于得分。
- 点错：`combo = 0`；先记 `previousScore = score`，再执行 `score = Math.max(0, score - MISTAKE_PENALTY)`，`lastScoreDelta = score - previousScore`（0 或负数）。泡泡不清除，不伤害怪物，不出现负分。
- 连击没有时间窗口，只在点错时清零。换盘面和击败怪物都不清零。
- 击败怪物：`monsterHp` 归零时立刻结算 `DEFEAT_BONUS`，`defeatedMonsters += 1`，迅速换成下一只怪物并回满血；当前盘面还没点完时保持同一盘面。
- 怪物血量：`getMonsterMaxHp(monsterIndex) = Math.min(80 + 25 * (monsterIndex - 1), 300)`，`monsterIndex` 从 1 开始。依次是 80、105、130……第 10 只起封顶 300，避免后期单只怪物拖太久。
- 怪物轮换：`pickNextMonster(random, previousId)` 在 5 种怪物里均匀随机，排除上一只；首只不受限。随机源返回越界或 NaN 时夹到安全区间，保证结果仍不等于 `previousId`。
- 目标数量：`createLevelConfig(level, random)` 用当前怪物序号 `level`；`base = Math.min(4 + Math.floor((level - 1) / 2), 7)`，`targetCount = Math.min(8, base + Math.floor(random() * 2))`。`level` 为 1 时是 4 或 5。
- 盘面换新：最后一个目标泡泡清除后 `phase = 'refilling'`，`advanceTime(ms)` 累计 `refillElapsedMs`，达到 `BOARD_REFILL_MS` 后生成新盘面并回到 `playing`，返回效果 `next-board`。换盘面不重置 `score` 和 `combo`。
- 盘面用完却没有点错的情况不存在；玩家可以无限继续。`refilling` 期间忽略所有点击。

## 3. `enemies.js`

```js
export const MONSTERS = [
  { id: 'jelly', name: '紫莓果冻', texture: 'jelly-enemy' },
  { id: 'angler', name: '灯笼骗骗鱼', texture: 'angler-enemy' },
  { id: 'hermit', name: '铠潮寄居蟹', texture: 'hermit-enemy' },
  { id: 'manta', name: '星翼魔鬼鱼', texture: 'manta-enemy' },
  { id: 'puffer', name: '泡泡刺豚', texture: 'puffer-enemy' },
];
export function getMonster(id) { /* 找不到回退 MONSTERS[0] */ }
export function pickNextMonster(random, previousId) { /* 排除 previousId 后均匀随机 */ }
export function getMonsterMaxHp(monsterIndex) { /* 见上表 */ }
```

删除 `BATTLE_STATS`、`createEnemyOrder`、`ENEMY_ARCHETYPES`、`getEnemyArchetype` 和旧机制字段。

## 4. `level.js`

保留 `BOARD_ROWS = 4`、`BOARD_COLS = 4`、`createSeededRandom(seed)`、`createBubbles(config, random)`。把 `createLevelConfig` 改为 `createLevelConfig(level, random)`，不再接收 `lastTargetCount`。`createBubbles` 仍返回 16 个 `{ index, row, col, isTarget, cleared: false }`。

## 5. `GameSession.js`

状态字段（都是普通字段，测试直接查快照）：

- `phase`: `'idle'`（加载中）→ `'playing'`；换盘期间 `'refilling'`。
- `score`, `combo`, `defeatedMonsters`, `monsterIndex`（当前第几只，从 1 开始）。
- `monster`（`{ id, name, texture }`）, `monsterHp`, `monsterMaxHp`。
- `board`（从 1 开始，每次生成新盘面加 1）, `bubbles`, `targetCount`。
- `lastSelectedIndex`, `lastScoreDelta`, `lastDamage`, `lastDefeatBonus`, `lastDefeated`。
- `refillElapsedMs`。

方法：

- `constructor(random = createSeededRandom())`
- `start()`：重置全部状态，随机首怪，加载盘面，`phase = 'playing'`，返回 `update('start')`。
- `restart()`：等价于 `start()`。
- `select(index)`：只在 `playing` 且泡泡存在且未清除时生效，否则 `update('none')`。每次有效点击先重置 `lastScoreDelta = 0; lastDamage = 0; lastDefeatBonus = 0; lastDefeated = null`。按第 2 节结算后返回：
  - 点错：`effect = 'mistake'`, `effectIndex = index`。
  - 点对且怪物被打死：`effect = 'monster-defeated'`, `effectIndex = index`；若同时清空盘面，`phase` 设为 `'refilling'`。
  - 点对且清空盘面（怪物未死）：`effect = 'board-clear'`, `effectIndex = index`，`phase = 'refilling'`。
  - 其他点对：`effect = 'correct'`, `effectIndex = index`。
- `advanceTime(ms)`：仅 `refilling` 时累计 `refillElapsedMs`（忽略负数），达到 `BOARD_REFILL_MS` 后生成新盘面（`board += 1`，`phase = 'playing'`，清空 `lastSelectedIndex`，返回 `update('next-board')`）；否则 `update('none')`。
- `getRemainingTargets()`、`getSnapshot()`。
- `update(effect = 'none', effectIndex)` 返回 `{ snapshot, effect, effectIndex }`。

`getSnapshot()` 字段（渲染层、UI、自动化接口都按这个读）：

```js
{
  phase, score, combo,
  defeatedMonsters, monsterIndex,
  monsterId, monsterName, monsterTexture,
  monsterHp, monsterMaxHp,
  rows, cols,                     // 盘面存在时为 4；idle 时为 0
  bubbles,                        // [{ index, row, col, isTarget, cleared }]
  visibleTargetIndices,           // 未清除目标泡泡的下标，按 index 升序
  remainingTargets, targetCount,
  board,
  lastSelectedIndex, lastScoreDelta, lastDamage, lastDefeatBonus,
  lastDefeated,                   // null 或 { id, name, texture, index }
  refillElapsedMs,
  refillDurationMs: BOARD_REFILL_MS,
}
```

`getSnapshot()` 不包含最佳分；最佳分由 `GameController` 持有并通过 `getBestScore()` 暴露。

## 6. `GameController.js`

- 删除偏好设置、`setPreference`、`getPreferences` 和 `PREFERENCES_KEY`。声音、音乐、震动常开（不支持震动的设备静默跳过）。
- 保留 `BEST_SCORE_KEY` 持久化最佳分（`rhythm-bubbles:best-score:v1`）。每次 `commit` 时若 `snapshot.score > bestScore`，先读一次存储并与内存、当前分取最大值，只在大于存储值时写入，防止旧标签页用低分覆盖另一标签页刚写下的高分。监听 `storage` 事件，另一标签页写高最佳分时同步内存并通知订阅者。最佳分初始 0，读取损坏值回退 0。
- `subscribe(listener)` 立即回调一次 `{ snapshot, effect: 'none' }`，然后每次 commit 通知 `update`。
- `start()`, `restart()`, `select(index)`, `tick(milliseconds, flush = false)`, `getSnapshot()`, `getBestScore()`。
- `tick`：只有 `snapshot.phase === 'refilling'` 时才累计 `pendingTimeMs`，每满 `STATE_TICK_MS = 100` 或 `flush = true` 时调用 `session.advanceTime(elapsed)` 并 commit；其他阶段把 `pendingTimeMs` 清零。`effect === 'none'` 的 tick 可以不广播（避免 DOM 空转），但 `advanceTime` 的自动化调用必须触发一次提交。
- 震动只用于正反馈（`navigator.vibrate` 可选调用，包在 try/catch）：`correct` → `8`；`board-clear` → `12`；`monster-defeated` → `[16, 12, 24]`；`mistake` 不震动。
- 保留 `readStorage`/`writeStorage` 的安全读写。

## 7. 失误扣分下限（钢人论证结论）

结论来自 `docs/design/steelman-score-floor.md`：选择宽容扣分，分数最低 0，连击始终清零，最佳分从 0 起算。

- 点错前 `score > 0`：扣 `MISTAKE_PENALTY`，最低到 0；`lastScoreDelta = -min(scoreBefore, MISTAKE_PENALTY)`。例如 0 分点错 `lastScoreDelta = 0`，10 分点错 `-10`，7 分点错 `-7`。
- 点错前 `score === 0`：分数保持 0，`lastScoreDelta = 0`，仍然清空连击并播放错误反馈。不能显示假的 `-10`。
- `lastDamage` 与 `lastDefeatBonus` 在点错时都为 0；`lastDefeated` 为 `null`。
- 分数在所有显示与自动化接口里始终是非负整数。`GameController` 只在 `score > bestScore` 时更新最佳分。

## 8. `GameScene.js`（渲染层）

保留现有 Canvas 2D 架构：`WIDTH = 720`, `HEIGHT = 1280`, 棋盘中心 `BOARD_CENTER_Y = 920`, `BOARD_SIZE = 604`, `BOARD_FRAME_SIZE = 680`, `BOARD_PLAY_SIZE = 470`, 怪物中心基准 `ENEMY_CENTER_Y = 482`。继续用 `public/art/` 现有素材的 WebP 版本：`bubble-garden.webp`、`bubble-normal.webp`、`bubble-target.webp`、五张怪物 `*.webp`、`ui/board-frame.webp`。

删除：护盾、意图连线、标记文字、怪物蓄力/撞屏/破势/机制、奖励、菜单清场、玩家受伤、大招点击怪物。`TriangleView` 等不再使用的 import 一起清掉。

保留并简化：

- canvas 自适应、位图纹理缩放缓存、环境泡泡、粒子 `DropletEmitter`、`TweenManager`、`TimerScheduler`、相机震动（只用于击败怪物）。
- 怪物：显示当前怪物，待机呼吸（`reducedMotion` 时不呼吸）。怪物最大静态显示宽高为 `288×288`；`resolveEnemyLayout` 根据 `#enemy-status` 底部到棋盘顶部之间的实际空隙动态计算显示尺寸和中心（留出上下安全间距，最小 180），保证怪物不压 HUD 和棋盘。窗口 resize、`ResizeObserver`、换怪和开局都要重新计算并重排怪物。`reducedMotion` 用 `window.matchMedia('(prefers-reduced-motion: reduce)').matches` 初始化并监听变化，不读偏好设置。
- 泡泡：4×4 布局沿用旧坐标；`isTarget` 用 `bubble-target` 图，普通泡泡用 `bubble-normal` 图；没有标记文字。目标泡泡在图片下方叠一圈柔和的奶油金圆环/光晕（只给目标泡泡，静态或 `reducedMotion` 时静止），让目标与普通泡泡不只靠颜色区分；普通泡泡不加光环。
- 输入：`pointerup` 只做泡泡命中检测（命中半径 `displayWidth * 0.52`），命中后播放 `tap` 音效（音量 0.2）并调用 `controller.select(index)`；`phase !== 'playing'` 时不响应；点击怪物不触发任何规则。
- 效果处理（`update.effect`）：
  - `start`：清空瞬态效果、粒子和反馈阶段，重置棋盘缩放，同步当前怪物和盘面。
  - `correct` / `board-clear` / `monster-defeated`：播放目标泡泡按压→爆裂动画（`animateCorrectAt`，`board-clear` 和 `monster-defeated` 用大号粒子），泡泡处浮 `+${lastScoreDelta}`；播放 `correct-pop-${variation}`（音量 0.4，variation 取 1..3，由 combo 和 index 决定）与 `enemy-hit`；怪物受击只做短促位移/挤压（不使用整只白色 tintFill），怪物上方浮 `-${lastDamage}`，浮动文字总时长约 500ms。`monster-defeated` 额外：旧怪物从 `lastDefeated.texture` 保持原色放大淡出（约 180ms），新怪物弹入并恢复呼吸；环形光效与约 42 颗粒子从 66 半径内向四周散开；怪物上方漂浮短文案 `击败！+${lastDefeatBonus}`（全名由底部 toast 显示，避免和右侧 Combo 大字重叠）；播放 `level-up`（约 0.45，延迟 80ms 与受击错开）；非 `reducedMotion` 时触发一次轻微 `camera.shakeFor(90, 0.002)`。`board-clear` 触发换盘等待；`next-board` 清空所有瞬态浮字、粒子和涟漪，再由盘面 key 变化重建泡泡。
  - `mistake`：目标泡泡不动；先清掉怪物上方残留的伤害浮字，避免同一个 `-10` 同时表示怪物掉血和自己扣分；错误泡泡按现有 `animateWrongAt` 抖动（`reducedMotion` 时跳过）。`lastScoreDelta < 0` 时泡泡附近浮 `失误 -${Math.abs(lastScoreDelta)}`（通常是 `失误 -10`），否则浮 `不加分`。播放 `wrong-wobble`：有扣分时 0.38，0 分时为 0.28。不缩放棋盘、不闪屏。
  - `next-board`：重建新盘面；不播放额外强反馈。
- 音乐：`syncAudio()` 在 `phase !== 'idle'` 时调用 `audio.syncMusic(true, 0.4, true)`，`idle` 时 `stopMusic()`；只在状态变化时调用。`AudioEngine` 接口不变。
- 冻结：只有 `phase === 'idle'` 时 `isFrozenPhase()` 为真。`refilling` 仍跑动画。
- `reducedMotion`：不启动/立即停止环境泡泡、呼吸、光环脉冲、受击抖动、击败淡出、粒子、相机震动和浮字位移动画；正确点击仍立即隐藏泡泡并显示静态 `+N` 文字 650ms，失误显示静态文字 650ms，击败文字静态显示 700ms；运行中切换系统偏好时取消进行中的瞬态与按压 tween、清空粒子和瞬态效果、停止换怪淡出并立即切到新怪物，对被中断的按压点击补一条静态 `+N` 反馈。
- 连点安全：每次正确点击的得分值在 `animateCorrectAt` 入口固定下来并传给后续动画，不读取 90ms 后的 `latestSnapshot`；快速连点或点错时每个泡泡浮字仍显示自己那次点击的 `+N` 或 `失误 -N`。
- 换怪过渡期输入：`monster-defeated` 的约 180ms 淡出期间如果玩家继续点中目标，立即结束旧怪物淡出、切到新怪物并正常播放受击与 `-${lastDamage}` 浮字（替换“击败！”浮字）；过渡期间 resize 也会立即完成换怪并重排怪物。
- `getFeedbackState()` 保留这些字段名：`transientEffects`, `activeDroplets`, `phase`, `correctReleaseCount`, `wrongWobbleCount`, `enemy`（`visible, alpha, x, y, restY, displayWidth, displayHeight, restDisplayWidth, restDisplayHeight, scaleX, scaleY, breathing`）, `performance: { fpsTarget: 120, fpsLimit: 120 }`, `combatText: { visible, message, anchorY }`, `audio: { recentSfx }`, `transformedBubbles`。删除 `intentLinks` 和 `shield`。
- `#enemy-status` 仍用于怪物垂直定位和浮动文字定位（`resolveEnemyCenterY`、`resolveCombatFeedbackY` 保留该依赖）。
- canvas 使用 `role="img"`，`aria-label` 为“泡泡侠大战海洋怪游戏区：点击带金圈的泡泡攻击怪物”；`#game-container` 不再设置 `aria-hidden`。

## 9. `AppUI.js`

只保留：加载页、HUD、连击、首次提示、击败 toast、live region。删除全部设置/暂停/主菜单/奖励/胜利/失败/图鉴 DOM 和事件。

DOM 契约（E2E 依赖，id 不能改）：

```html
<section id="loading-screen" class="loading-screen is-visible" aria-label="正在加载游戏资源" aria-live="polite">
  <img class="loading-game-title" src="art/game-title.webp" alt="泡泡侠大战海洋怪">
  <div id="loading-progress" class="loading-progress-wrap" role="progressbar" aria-label="游戏资源加载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
    <div class="loading-progress-bubbles" aria-hidden="true"><i></i> × 8</div>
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
```

行为：

- `completeLoading()`：进度到 100%；最短展示约 500ms 后加 `is-complete`，同时调用 `controller.start()`，360ms 后移除 loading 的 `is-visible` 并设 `aria-hidden="true"`。`resourcesReady` 门控 HUD 显示。不要等待用户点击开始。
- `sync(update)`：
  - `#score-value` 显示 `snapshot.score`，`#best-score-value` 显示 `controller.getBestScore()`。
  - `#enemy-name` 显示 `snapshot.monsterName`，`#monster-count` 显示 `第 ${snapshot.monsterIndex} 只`，`#enemy-health-value` 显示 `${snapshot.monsterHp}/${snapshot.monsterMaxHp}`，`#enemy-health-fill` 宽度为 `monsterHp / monsterMaxHp`；`.health-track--enemy` 同步更新 `aria-valuenow` / `aria-valuemax`。
  - `#target-bubbles` 里的 `<i>` 数量等于 `remainingTargets`，`aria-label` 为 `还需点击 N 个泡泡`。
  - `#combo-burst` 在 `combo >= 2` 且 `phase !== 'idle'` 时加 `is-visible`；`combo >= 5` 加 `is-hot`，`combo >= 10` 加 `is-fever`；`correct` 类效果时加一次 `is-punch`（250ms 后移除）。`#combo-burst-value` 显示当前连击。
  - `#play-hint`：玩家还没点中过目标泡泡时显示（加载完成后）；第一次 `correct` / `board-clear` / `monster-defeated` 后隐藏；重启时重新显示。
  - `#level-toast`：`monster-defeated` 时显示 `击败 ${lastDefeated.name}！+${lastDefeatBonus}`；`mistake` 时若玩家此前连击 ≥ 2 显示 `连击中断`，否则若这是首次在 0 分时点错显示 `带金圈的泡泡才得分 · 最低 0 分`；约 1.2s 后移除 `is-active`。
  - `live-region` 仅在失误和击败时更新文案（有扣分时 `普通泡泡，扣 ${Math.abs(lastScoreDelta)} 分`，0 分时 `普通泡泡，不加分`；失误前连击 ≥ 2 时追加 `，连击中断`；击败时 `击败 ${name}`），相同文案先清空再写入，避免读屏漏播；不要每次点击都播报。
  - HUD 文字保持可读：正文标签不小于约 11px（紧凑屏约 10px），怪物血量数字使用深色字保证对比度，`--ink-soft`、`--coral-deep` 和 toast 文字满足至少约 4.5:1 对比度。
  - 用现有的 `text()` / `style()` 工具避免重复写 DOM；静置时不产生 Mutation（性能脚本会检查）。
- 删除 `openSettings`、`openBestiary`、`selectMenuEnemy`、`flashToast` 旧调用、`renderTargetBubbles` 保留、`setLoadingProgress` 保留。
- 构造时直接 `this.root.innerHTML = this.template()`、`controller.subscribe(...)`；没有按钮事件需要绑定。

## 10. `main.js` 与资源

预加载清单：

- 图片：`art/loading-battle-key-art.webp`, `art/game-title.webp`, `art/bubble-garden.webp`, `art/bubble-normal.webp`, `art/bubble-target.webp`, `art/jelly-enemy.webp`, `art/angler-enemy.webp`, `art/hermit-enemy.webp`, `art/manta-enemy.webp`, `art/puffer-enemy.webp`, `art/ui/board-frame.webp`。
- 音频：首屏关键 `audio/tap.wav`, `audio/correct-pop-1.wav`, `audio/correct-pop-2.wav`, `audio/correct-pop-3.wav`, `audio/wrong-wobble.wav`, `audio/level-up.wav`, `audio/enemy-hit.wav`；`audio/bubble-garden-groove-v2.wav`（key `bgm`）在开局后由 `loadDeferredAudio()` 后台加载，进度条只按关键资源计数。
- 音频解锁：`AudioEngine.prepare()` 在加载阶段创建 suspended `AudioContext` 并立即解码已缓存音频；第一次 `pointerdown` 只负责 `resume()` 和启动音乐，确保首击就能听到音效。

运行时图片全部转为 WebP 并缩到显示所需尺寸（怪物 512px、泡泡 256px、棋盘 720px、加载原画和标题 768px），源图仍保留在 `design/source-art/`。`public/art/ui/` 只保留 `board-frame.webp`。`scripts/generate-audio.mjs` 只生成运行时使用的 8 个音频，其余旧音效已删除。

自动化接口：

```js
window.render_game_to_text = () => JSON.stringify({
  coordinateSystem: 'bubble indices are row-major, origin at top-left; x increases right, y increases down',
  phase, score, bestScore, combo,
  monster: { index, defeated, id, name, texture, hp, maxHp },
  grid: { rows, cols },
  board,
  remainingTargets, targetCount, visibleTargets, lastSelectedIndex,
  lastScoreDelta, lastDamage, lastDefeatBonus, lastDefeated,
  bubbles,
  feedback: scene ? scene.getFeedbackState() : null,
});
window.advanceTime = (ms) => { scene?.setManualTime(true); controller.tick(Math.max(0, ms), true); };
window.startGame = () => controller.start();
window.restartGame = () => controller.restart();
window.selectBubble = (index) => controller.select(index);
```

删除 `window.selectReward`、`window.selectUltimateUpgrade`、`window.activateUltimate`。Service Worker 注册和 `pagehide` 停止音乐保留。`visibilitychange` 只处理音乐：页面隐藏时暂停音乐，回到可见且游戏不是 `idle` 时恢复音乐；不新增暂停界面。

## 11. `index.html`、`styles.css`、`public/sw.js`

- `index.html`：保留静态加载页骨架（`#loading-screen.is-visible`、标题、8 个进度泡泡、`#loading-progress-value`、`art/loading-battle-key-art.webp` 预加载、`art/game-title.webp`），`#ui-layer` 留空由 AppUI 填充；`#game-container` 不加 `aria-hidden`；更新 meta description 为无限解压玩法。
- `styles.css`：只保留设计系统和实际使用的样式。保留视觉基调（奶油、薄荷、珊瑚、蓝紫、水彩背景、圆角、液体数值条、Combo 大字）。删除 menu / modal / settings / reward / bestiary / pause / player-status / shield / energy / attack-intent / combo-window / result / bestiary 等未使用样式。继续使用安全区域 `env(safe-area-inset-*)`、`@media (prefers-reduced-motion: reduce)` 关闭动效、桌面端居中 `#game-shell` 最大宽 `28.125rem`，320×568 与 390×844 都不能重叠或溢出。
- HUD 视觉建议：左上奶油白圆角得分卡（小字“得分”、大号分数、下面“最佳 N”），下方居中怪物状态卡（名字 + 第 N 只 + 珊瑚色液体血条），再下面左侧剩余目标小泡泡。不使用已删除的 HUD 框图片。Combo 放在右侧 HUD 下方，保留旧版大字风格但去掉时间条和 impact 小条。首次提示 `#play-hint` 放在怪物与棋盘之间或棋盘上方安全位置，不遮挡泡泡，轻脉冲。
- `public/sw.js`：缓存名升级到 `rhythm-bubbles-v74`；`CORE_ASSETS` 列出实际存在的模块、WebP 美术、8 个音频、manifest、`.` 和两个 PNG 图标。

## 12. 测试与验收

- `src/game/core/GameSession.test.js` 重写为覆盖：初始 idle、start 后状态、正确点击得分/伤害/连击公式与上限、连击只在点错时清零、点错扣分与不清泡泡、扣分最低 0 且 `lastScoreDelta` 为实际扣分（0 分时 0、7 分时 -7、10 分时 -10）、盘面清空进入 refilling 并在 `advanceTime(420)` 后换新盘面且连击保留、`refilling` 期间点击无效、怪物击败奖励与立刻换怪、怪物血量公式与上限、怪物不连续重复、目标数量随等级、任意顺序点击、重复点击已清除泡泡无效。
- `src/game/core/GameController.test.js`：最佳分读取、最佳分只在更高时更新、震动/无震动不报错、100ms 节流只在 refilling 阶段推进、推送更新。
- `scripts/e2e-production.mjs` 重写：加载页 → 自动进入 playing，无菜单/设置/结算类 DOM；检查 `#game-container` 未隐藏、canvas 为 `img` 角色且 aria-label 正确；真实触控点目标泡泡（按棋盘坐标换算）和错误泡泡，并包装 `AudioBufferSourceNode.start` 验证首击实际启动 tap、correct-pop、enemy-hit 三个音源以及点错启动 wrong-wobble；校验得分、扣分、连击、血条、音效记录；用 `window.selectBubble` + `window.advanceTime` 跑完盘面、击败至少 6 只怪物（实际打到第 10 只，验证无限、换怪、不连续重复、血量公式与 300 封顶、分数含击败奖励）；连续点击时校验浮字保留各自分值且不出现 `+-`；校验血条宽度和 progressbar 的 `aria-valuenow/max`；`restartGame` 重置；独立 reduced-motion 上下文验证不呼吸、静态 toast 可见、正确点击仍给静态 +N、无粒子且不震动；检查 390×844、320×568、桌面 1280×800 下 HUD 互不重叠且怪物位于 HUD 与棋盘之间；检查控制台 0 错误；截图写入 `output/e2e/<browser>/`。
- `scripts/perf-mobile.mjs`：去掉点击 `#start-game`，改为等加载页隐藏并进入 `playing`；只统计 Canvas 2D `drawImage`，预算为 3600 次/秒（对应 120 FPS 下约 30 次/帧）和静置 UI 变更不超过 12 次/秒。
- 删除已失去意义的旧脚本：`e2e-ultimate.mjs`、`e2e-mechanic-target-consumption.mjs`、`e2e-result-copy.mjs`、`e2e-toast-layout.mjs`、`e2e-bubble-art.mjs`。保留 `e2e-loading-first-frame.mjs` 和 `web-game-playwright-client.mjs`。
- 验证命令：`npm test`、`npm run build`、`npm audit --omit=dev`、生产预览 + `GAME_URL=... node scripts/e2e-production.mjs`（chromium/firefox/webkit 可由主线程按时间跑）、`GAME_URL=... node scripts/e2e-loading-first-frame.mjs`、`GAME_URL=... node scripts/perf-mobile.mjs`。
