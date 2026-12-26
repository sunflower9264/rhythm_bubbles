# 无限解压版设计契约（endless mode · v83）

本文是当前玩法、DOM、资源预加载、自动化接口和验收的单一契约。实现代码与测试脚本都按本文的常量、DOM id、快照字段和音效名对齐。

## 1. 目标与不变量

核心体验是打开就能戳泡泡，没有学习成本和失败威胁。十只海洋怪各自拥有**完全不重复的盘面专属机制**，玩家通过戳泡泡赚取**唯一货币：泡泡币（`coins`）**，并在底部道具栏主动释放 4 个解压道具。

- 加载页结束后直接进入 `playing`，没有主菜单、设置、暂停、图鉴、结算或失败页。
- **单一货币 `coins`（泡泡币）**：已移除无意义的 `战绩 / 最佳`（`score` / `bestScore` / `BEST_SCORE_KEY`）；玩家没有生命、护盾、能量或失败状态。
- 输入严格限定在 4×4 棋盘泡泡与底部 `#item-dock` 的 4 个道具按钮上。点击上方怪物不触发任何规则，不暴露 `window.strikeMonster`。
- 十只海洋怪各自拥有 5 张动画帧、专属透明 VFX 贴图（`vfx-<id>.webp`）、专属材质受击音（`hit-<id>.wav`）以及零重复的盘面专属机制，随机轮换上场且不连续重复。
- 盘面固定 4×4，目标泡泡持续显示，全场零陷阱泡。点错普通泡泡扣币（最低为 0）并清空连击。
- 玩法数值和判定只写在 `src/game/core/`；渲染层与 UI 只读快照、播放反馈，不改规则状态。
- 必须保留且仅暴露 6 个自动化全局入口：`window.render_game_to_text()`、`window.advanceTime(ms)`、`window.startGame()`、`window.restartGame()`、`window.selectBubble(index, options)`、`window.useItem(itemId)`。

## 2. 规则数值（单一来源：`GameSession.js` / `items.js`）

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `BOARD_REFILL_MS` | `280` | 最后一个目标泡泡清除后换新盘面的等待时间（ms） |
| `BASE_POINTS` | `10` | 第 1 连击的基础收益与伤害 |
| `COMBO_BONUS_CAP` | `10` | 连击每高 1 点多加 1，最多加 10（单次 10–20） |
| `MISTAKE_PENALTY` | `10` | 点错普通泡泡扣除的泡泡币（封底为 0） |
| `MISTAKE_COOLDOWN_MS` | `400` | 同一普通泡泡防手抖连扣冷却时间（ms） |
| `DEFEAT_BONUS` | `50` | 击败一只怪物的固定泡泡币奖励 |
| `FRENZY_COINS_PER_BUBBLE` | `5` | 黄金泡泡潮每颗泡泡产出泡泡币（16 颗共 80 币 vs 300 成本，防永动机） |
| `MAX_MONSTER_SHIELD` | `40` | 怪物护盾上限 |
| `DUEL_CORE_HITS` | `3` | 霜糖独角鲸 `prism-core` 破核所需点击次数 |
| `DUEL_WINDOW_MS` | `2800` | 霜糖独角鲸 `prism-core` 破核窗口时长（ms） |

- 正确点击：`combo += 1`，`base = 10 + Math.min(combo - 1, 10)`。伤害按 `ceil(base * activeDmgMult * traitDmgMult)` 计算（寄居蟹有盾时减伤一半 `ceil(raw * 0.5)`，至少 1；碎壳直穿护盾）；先抵扣 `monsterShield`，剩余扣除 `monsterHp`。
- 怪物血量：`getMonsterMaxHp(monsterIndex) = Math.min(80 + 25 * (monsterIndex - 1), 300)`，`monsterIndex` 从 1 开始，第 10 只起封顶 300。
- 怪物轮换：`pickNextMonster(random, previousId)` 在 10 只海洋怪中均匀随机，排除上一只。
- 目标数量：常规盘 `base = Math.min(4 + Math.floor((level - 1) / 2), 7)`，`targetCount = Math.min(8, base + Math.floor(random() * 2))`。
- 盘面换新：最后一个目标清除后进入 `refilling`，累计 `280ms` 后生成新常规盘并回到 `playing`（`next-board`），期间忽略点击。
- **已移除自动狂欢**：不再按固定每击败 3 只怪物自动进入黄金泡泡潮，`frenzy` 仅通过底部道具 `useItem('frenzy')` 主动触发。

## 3. 4 个主动道具（`src/game/core/items.js`）

| id | 名称 / 短标签 | 花费 | 时长 | 冷却 | 效果 |
| --- | --- | --- | --- | --- | --- |
| `vortex` | 深海旋涡 / `旋涡` | `120` | 瞬发 | `400ms` | 清除盘面墨雾并横扫全部剩余目标（寄居蟹优先击破弱点碎壳，独角鲸触发极光贯通），立即换盘或击杀 |
| `freeze` | 寒冰凝时 / `凝时` | `150` | `6000ms` | `400ms` | 冻结全部怪物计时/移动/换位/破核倒计时；刺豚锁定金色期、贝贝锁定开壳期；全击伤害 `1.5×` |
| `rainbow` | 彩虹连爆 / `连爆` | `180` | `6000ms` | `400ms` | 每次命中向 3×3 切比雪夫邻域溅射，自动爆破相邻目标并擦除相邻墨雾；全击伤害 `1.5×` |
| `frenzy` | 黄金泡泡潮 / `黄金潮` | `300` | 单盘 | `600ms` | 立即切换 16 颗全金圈黄金泡泡潮：immune 怪物特性、`2×` 伤害、每颗 `5` 币（净耗 `220` 币） |

- `freeze` 与 `rainbow` 可叠加（`1.5 × 1.5 = 2.25×` 伤害倍率）。

## 4. 十只海洋怪与零重复专属机制（`enemies.js` / `monsterTraits.js`）

| id | 名字 | `traitId` / `traitName` | 核心机制 |
| --- | --- | --- | --- |
| `jelly` | 紫莓果冻 | `split-pop` / 分裂弹爆 | 2 颗 `giant` 巨泡，戳破分裂成 2 颗 `mini` 小泡（`2200ms` 限时）；连爆同组双小泡触发 `double-split`（`双弹连爆`，+25 伤 / +20 币） |
| `angler` | 灯笼骗骗鱼 | `lantern-swap` / 提灯辨真 | 1 颗真 `lantern` + 2 颗 `decoy` 幻影，每 `1800ms` 换位；点幻影无惩消散，点真灯引爆全部幻影并触发 `truth-reveal`（`破幻暴击`，+35 伤 / +25 币） |
| `hermit` | 铠潮寄居蟹 | `shell-weakpoint` / 追边碎壳 | 入场撑起 `40` 护盾，有盾时普攻减伤一半；1 颗 `weakpoint` 每 `2000ms` 沿外圈 `[0,1,2,3,7,11,15,14,13,12,8,4]` 顺时针移动，击破直接碎盾并触发 `shell-shatter`（`碎壳破甲`，+30 伤 / +25 币） |
| `manta` | 星翼魔鬼鱼 | `stream-chain` / 一笔滑链 | 3 颗正交相邻 `stream` 洋流泡（`order: 1..3`）；滑连或 `900ms` 内连点完成 3 颗触发 `tide-surge`（`洋流冲击`，+45 伤 / +30 币）并额外清 1 目标 |
| `puffer` | 泡泡刺豚 | `breath-timing` / 呼吸卡点 | 2 颗 `puffer` 每 `2400ms` 循环（`0..900` small / `900..1750` golden / `1750..2400` over）；金色期戳破触发 `peak-pop`（`极限泄气`，+35 伤 / +25 币）并清 1 邻泡；过鼓洗牌并偷 10 币入悬赏（不断连） |
| `octo` | 莓墨章鱼 | `ink-wipe` / 指尖擦墨 | 在 2×2 区域涂墨 `inked: true`；按压/滑动触发 `wipeInk` 擦除（零惩罚不断连，点击亦自动先擦），再戳净墨目标触发 `ink-clean`（`净墨加倍`，+15 伤 / +15 币） |
| `clam` | 珍珠贝贝 | `pearl-timing` / 开合夺珠 | 2 颗错峰 `1350ms` 的 `clam`，每 `2700ms` 开合（`0..1600` open / `1600..2700` closed）；开壳双倍伤害双倍币（`pearl-double`，`爆珠双倍`），闭壳轻点撬开 `650ms`（`clam-pry`，零惩罚不断连） |
| `shark` | 浪花小鲨 | `surf-intercept` / 冲浪截杀 | 1 颗 `shark` 每 `1100ms` 冲刺相邻格（共 6 步）；拦截触发 `shark-catch`（`鲨口夺金`，+40 伤 / +40 币），逃脱后还原普通目标（`shark-escape`） |
| `star` | 甜芒海星 | `twin-resonance` / 双子共振 | 对称一对 `twin`；戳破首颗激活伴星 `1800ms` 共振，限时再破触发 `supernova`（`双星超新星`，+40 伤 / +30 币）并十字清最多 2 颗目标 |
| `narwhal` | 霜糖独角鲸 | `ice-core` / 冰核折射 | 选可用格最多行标记 `iceRow` 并升级 1 颗 `prism-core`（`2800ms`、`3` 击）；前 2 击 `core-hit`，第 3 击 `aurora-pierce`（`极光贯通`，+50 伤 / +35 币，清整排并追回全部悬赏）；超时偷 10 币入悬赏并加 `15` 护盾 |

## 5. `GameSession` 快照契约

`getSnapshot()` 导出字段（不含 `score` / `bestScore`）：

```js
{
  phase, coins, combo, defeatedMonsters, monsterIndex,
  monsterId, monsterName, monsterTexture, monsterVfxTexture,
  traitId, traitName, traitSummary,
  monsterHp, monsterMaxHp, monsterShield, monsterBounty,
  rows, cols, board, boardKind,               // boardKind: 'normal' | 'frenzy'
  activeBuffs: { freezeMs, rainbowMs },
  itemCooldowns: { vortex, freeze, rainbow, frenzy },
  items: [{ id, name, shortLabel, cost, durationMs, cooldownMs, icon, accent, affordable, remainingCooldownMs, activeMs }],
  duel: { active, monsterId, bubbleIndex, remainingMs, durationMs, hitsRequired, hitsRemaining },
  bubbles: [{ index, row, col, isTarget, kind, inked, cleared, traitState }],
  visibleTargetIndices, remainingTargets, targetCount,
  lastSelectedIndex, lastClearedIndices, lastCoinDelta, lastDamage,
  lastDefeatBonus, lastDefeated, lastBountyRecovered, lastShieldDamage,
  lastCoreHit, lastItemUsed, lastTraitEvent,
  refillElapsedMs, refillDurationMs: BOARD_REFILL_MS,
}
```

## 6. `GameController.js`

- 移除 `BEST_SCORE_KEY` / `bestScore` / `storage` 监听。
- 公开方法：`subscribe`、`start`、`restart`、`select(index, options)`、`wipeInk(index)`、`useItem(itemId)`、`tick(ms, flush)`、`getSnapshot()`。
- 正反馈震动（`prefers-reduced-motion` 下关闭；`mistake`、`monster-attack`、`shark-escape` 不震动）：`correct`、`ink-wipe`、`clam-pry`、`decoy-pop`、`core-hit`、`trait-crit`、`board-clear`、`monster-defeated` 与全部 4 个主动道具。

## 7. 渲染层与布局

- 逻辑坐标系 `720×1280`，`BOARD_CENTER_Y = 838`、`BOARD_FRAME_SIZE = 612`、`BOARD_PLAY_SIZE = 442`（棋盘底边 `1144`，底部留白 `136` 给 `#item-dock`）；`ENEMY_CENTER_Y = 416`、`ENEMY_DISPLAY_SIZE = 276`。
- `BoardInput` 支持 `onWipe(index)`（按压/滑动擦墨不断连）、阻止自动滑戳 `decoy` 与 `inked` 格，并向 `onSelect(index, tapVolume, { isSwipe })` 传递滑动标记。
- 所有 10 种特性视觉与 `drawStreamRibbon` 均严格限制在棋盘区域内，零怪物到泡泡的牵引线（`drawDuelOverlay` 仅绘气泡引信环）。
- `canvas` `aria-label`：`泡泡侠大战海洋怪游戏区：戳带金圈的泡泡赚泡泡币，使用底部道具打败海洋怪`。
- 尊重 `prefers-reduced-motion: reduce`。

## 8. `AppUI.js` 与 DOM 契约

- 移除 `#score-value`、`#best-score-value`、`score-card`；左上角为 `.coin-card`（`#coin-value`），右侧为单行高度稳定的 `#enemy-status`（含 `#enemy-name`、`#enemy-duel-badge`、`#monster-count`、`#enemy-health-fill`、`#enemy-shield-fill`、`#enemy-health-value`）。
- `#enemy-duel-badge` 优先级：`冰封中` → `彩虹中` → `蓄力·破招` → `悬赏+N` → 当前怪物 `traitName`。
- 底部 `#item-dock` 含 4 个等宽果冻 `<button type="button" class="item-slot" data-item-id="vortex|freeze|rainbow|frenzy">`，展示 `art/item-<id>.webp`、短标签、花费、液态进度 `--fill`、`.is-ready`/`.is-active`/`.is-cooldown` 与整数秒 `.item-badge`（缓存状态键，避免静置/buff 期间逐帧 DOM 抖动）。
- 关键 DOM id：`#loading-screen`、`#loading-progress`、`#loading-progress-value`、`#hud`、`#coin-value`、`#enemy-status`、`#enemy-name`、`#enemy-duel-badge`、`#monster-count`、`#enemy-health-fill`、`#enemy-shield-fill`、`#enemy-health-value`、`#target-bubbles`、`#level-toast`、`#item-dock`、`#combo-burst`、`#combo-burst-value`、`#play-hint`、`#live-region`。

## 9. 分层预加载与 `public/sw.js`

- `GAME_RESOURCES`（首屏关键资源，共 **83** 项：66 张 WebP + 17 个 WAV，合计 **`1,616,878` 字节**，严格低于 `1.55 MiB` / `1,625,292 B` 预算）：
  - 原有 62 张 WebP + 4 张新道具图标 `art/item-{vortex,freeze,rainbow,frenzy}.webp`。
  - 原有 13 个核心/对决 WAV + 4 个新 WAV `audio/{item-vortex,item-freeze,item-rainbow,gimmick-crit}.wav`。
- `DEFERRED_RESOURCES`（后台加载，共 **31** 项）：20 张怪物 `blink`/`daze` WebP + 10 个 `hit-<id>.wav` + `bubble-garden-groove-v2.wav`（BGM SHA-256 保持不变）。
- `public/sw.js`：缓存名 **`rhythm-bubbles-v83`**；`CORE_ASSETS` 与运行产物 1:1 对齐，共 **135** 项（`./` + `./manifest.webmanifest` + 17 个 `src/` 文件 + 86 张 WebP + 2 张 PNG + 28 个 WAV）。

## 10. 自动化接口（exact 6 globals）

```js
window.render_game_to_text() // 返回 JSON 快照（含 coins, combo, activeBuffs, items, monster{traitId,traitName,traitSummary,...}, duel, bubbles{inked,traitState,...}, lastItemUsed, lastTraitEvent, lastCoinDelta, lastDamage, feedback；不含 score/bestScore）
window.advanceTime(ms)       // 手动推进规则时间并 flush
window.startGame()           // 启动一局
window.restartGame()         // 重置并重新开始
window.selectBubble(index, options) // 按下标点击（可传 { isSwipe }）
window.useItem(itemId)       // 主动释放 vortex / freeze / rainbow / frenzy
```

## 11. 验证命令

```bash
npm test
npm run build
npm audit --omit=dev
npm run preview -- --port 4174
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-loading-first-frame.mjs
PERF_ASSERT=1 GAME_URL=http://127.0.0.1:4174 node scripts/perf-mobile.mjs
```
