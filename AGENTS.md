# AGENTS.md

本机部署使用宿主机统一的 `nginx.service`（`/usr/sbin/nginx`），监听 `18088`，站点配置为 `/etc/nginx/sites-available/rhythm-bubbles`，静态目录为 `/var/www/rhythm-bubbles`。


## 项目定位

`Rhythm Bubbles` 是移动端竖屏 H5 无限解压泡泡点击游戏：加载页结束后直接进入 `playing`，盘面固定 4×4 并持续显示目标泡泡，点中带金圈的亮色目标泡泡得分并伤害当前海洋怪物，点错普通泡泡扣分并清空连击，分数最低为 0，没有失败状态和终点。五只海洋怪（紫莓果冻、灯笼骗骗鱼、铠潮寄居蟹、星翼魔鬼鱼、泡泡刺豚）只有外观与名字的差异，随机轮流挨打且不连续重复。

本文件与 `docs/design/endless-mode.md` 是当前玩法、DOM、自动化接口和验收的契约。新会话先读本文件，再按任务需要读取仓库内 `.codex/skills/` 中的本地 Skill。

## 关键入口

- `docs/design/endless-mode.md`：玩法、规则数值、DOM、自动化接口和验收的单一契约。
- `src/game/core/GameSession.js`：纯规则状态机（得分、连击、失误扣分、换盘、怪物击败与血量公式）；数值常量从这里导出，先改这里并补 `GameSession.test.js`。
- `src/game/core/enemies.js`：五只海洋怪资料、不连续随机轮换 `pickNextMonster` 与血量公式 `getMonsterMaxHp`。
- `src/game/core/level.js`：4×4 盘面尺寸、目标数量与随机生成。
- `src/game/core/GameController.js`：订阅分发、最佳分持久化、正反馈震动与 100ms 状态节流。
- `src/game/render/GameScene.js`：原生 Canvas 2D 场景、泡泡与怪物绘制、触控输入、动画与反馈。
- `src/game/render/effects.js` / `views.js`：缓动、粒子、相机反馈与精灵/矢量/文字视图。
- `src/game/audio/AudioEngine.js`：Web Audio 音效与循环音乐。
- `src/ui/AppUI.js`：加载页、HUD、连击、首次提示、击败提示与 live region。
- `src/main.js`：资源预加载、组装 Controller、场景与 UI、自动化接口和音乐可见性处理。
- `scripts/serve.mjs` / `scripts/build.mjs`：零依赖本地/预览静态服务与静态产物复制。
- `scripts/generate-audio.mjs`：重新生成 `public/audio/*.wav` 的确定性脚本。
- `scripts/e2e-production.mjs` / `scripts/perf-mobile.mjs` / `scripts/e2e-loading-first-frame.mjs`：浏览器验收、性能采样与首屏加载检查脚本，依赖 `GAME_URL`。
- `public/sw.js`：离线缓存与 `CORE_ASSETS` 清单，缓存名 `rhythm-bubbles-v74`。

## 工作规则

- 加载与界面：加载页展示进度并自动调用 `controller.start()`，结束后自动进入 `playing`。界面只包含加载页、HUD、连击、首次提示、击败提示和 live region；没有主菜单、设置、暂停、奖励、图鉴、结算、失败页或可点击按钮。DOM id 与文案以 `docs/design/endless-mode.md` 第 9 节为准。
- 怪物与盘面：五只海洋怪只有 id、名字和图片的差异，按 `pickNextMonster` 随机轮流挨打并排除上一只，没有技能、攻击计时、蓄力、护盾或特殊机制。盘面固定 4×4，目标泡泡持续显示且不标点击顺序，任意顺序可点；最后一个目标清除后进入 `refilling`，等待 420ms 换新盘面并回到 `playing`，期间忽略点击，得分与连击保留。
- 数值规则：正确点击连击 +1，得分 `10 + Math.min(combo - 1, 10)`（10 到 20 分），伤害等于得分；点错扣 `MISTAKE_PENALTY = 10` 分、最低到 0、连击清零、泡泡保留且不伤害怪物，`lastScoreDelta` 为实际扣分（0 或负数）；击败怪物奖励 `DEFEAT_BONUS = 50` 分并立刻换上满血的下一只怪物；连击只在点错时清零；怪物最大生命 `Math.min(80 + 25 * (index - 1), 300)`；得分始终为非负整数。数值单一来源是 `GameSession.js` 导出常量。
- 玩家状态：只有当前得分与本地最佳分（`BEST_SCORE_KEY = 'rhythm-bubbles:best-score:v1'`），最佳分只在 `score > bestScore` 时更新；玩家没有生命、护盾、能量、大招或失败状态。
- 规则与呈现分离：判定、数值和状态转换只写在 `src/game/core/`；`GameScene` 与 `AppUI` 只读快照并播放反馈，不直接修改得分、连击、怪物生命、盘面或最佳分。
- 自动化契约：必须保持 `window.render_game_to_text()`、`window.advanceTime(ms)`、`window.startGame()`、`window.restartGame()`、`window.selectBubble(index)`，以及契约中的快照字段、DOM id 和音效名。
- 交互与布局：默认移动端竖屏 9:16，以触控为正式操作方式；桌面端居中显示并兼容指针点击。关键 DOM 使用 `env(safe-area-inset-*)` 与响应式布局，在 320×568、390×844、1280×800 下不重叠、不溢出。canvas 的 `aria-label` 为“泡泡侠大战海洋怪游戏区：点击带金圈的泡泡攻击怪物”。
- 反馈与音频：事件反馈短促、有层级并尊重系统 reduced-motion（CSS 媒体查询与 `window.matchMedia('(prefers-reduced-motion: reduce)')`）；减少动态效果时不呼吸、不播放粒子/位移/震动，toast 与 +N 反馈以静态文字保留。相机震动只用于击败怪物，普通正确点击和点错只做局部反馈。加载阶段用 `AudioEngine.prepare()` 创建 suspended 上下文并预解码关键音效，首次用户手势只负责 resume 解锁；音乐默认音量 40%，BGM 在开局后后台加载；触感只用于正反馈，点错不震动；`visibilitychange` 只暂停和恢复音乐。
- 加载体积：运行时图片使用 WebP 并压缩到显示所需尺寸，首屏关键资源约 0.9MB；怪物显示尺寸与中心根据 HUD 到棋盘的实际空隙动态计算，resize 时重排。
- 素材：图片只使用 `public/art/` 中的项目素材，`public/art/ui/` 只保留 `board-frame.webp`；音频只使用 `public/audio/` 中的 8 个原创 WAV，或通过 `scripts/generate-audio.mjs` 重建。增删运行时素材时同步 `src/main.js` 预加载清单与 `public/sw.js` 的 `CORE_ASSETS`，并升级缓存名。
- 服务边界：不新增未被需求授权的账号、联网、排行榜、支付、埋点或第三方服务；部署和发布仍需用户明确要求。
- 改动纪律：只做与任务直接相关的最小改动，保留用户已有改动，不使用破坏性 Git 操作。每轮游戏开发在 `progress.md` 记录原始需求、已完成工作、测试结果、已知问题和下一步。

## 验证命令

所有有意义的玩法改动都要运行 `npm test`、`npm audit --omit=dev` 和生产预览上的 `GAME_URL=... node scripts/e2e-production.mjs`；性能相关改动再运行 `PERF_ASSERT=1 ... node scripts/perf-mobile.mjs`。

```bash
npm install
npm test
npm run build
npm audit --omit=dev
npm run preview -- --port 4174
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
BROWSER=firefox GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
BROWSER=webkit GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-loading-first-frame.mjs
PERF_ASSERT=1 GAME_URL=http://127.0.0.1:4174 node scripts/perf-mobile.mjs
```

生产静态产物在 `dist/`；`public/sw.js` 提供基础离线缓存，缓存名 `rhythm-bubbles-v74`，部署到 HTTPS 后注册。
