# 泡泡侠大战海洋怪 · Rhythm Bubbles

本机部署使用宿主机统一的 `nginx.service`（`/usr/sbin/nginx`），监听 `18088`，站点配置为 `/etc/nginx/sites-available/rhythm-bubbles`，静态目录为 `/var/www/rhythm-bubbles`。

Rhythm Bubbles 是一款打开就能玩的无限解压泡泡点击 H5 小游戏。加载页结束后直接进入游戏；点中带金圈的亮色目标泡泡就戳破并攻击当前海洋怪物，点错普通泡泡会扣分并清空连击。游戏没有终点，也没有失败状态，可以一直玩下去。

盘面固定 4×4，目标泡泡持续显示，可以按任意顺序点击。五只海洋怪（紫莓果冻、灯笼骗骗鱼、铠潮寄居蟹、星翼魔鬼鱼、泡泡刺豚）只有外观和名字不同，按随机顺序轮流挨打，并且不会连续重复。游戏只记录当前得分和保存在浏览器本地的最佳分。

完整玩法、DOM、自动化接口和验收契约见 `docs/design/endless-mode.md`。

## 规则与数值

数值常量定义在 `src/game/core/GameSession.js`，修改数值时以那里为准。

| 环节 | 规则 |
| --- | --- |
| 盘面 | 固定 4×4；目标泡泡持续显示，可按任意顺序点击 |
| 正确点击 | 连击 +1；单次得分 `10 + Math.min(combo - 1, 10)`，即 10 到 20 分；伤害等于得分 |
| 点错普通泡泡 | 扣 10 分，最低到 0（0 分点错保持 0）；连击清零；泡泡保留，不伤害怪物 |
| 连击 | 没有时间窗口，只在点错时清零；换盘面和击败怪物都保留 |
| 击败怪物 | 奖励 50 分，立刻换上下一只满血怪物；当前盘面保持不变 |
| 怪物血量 | 第 N 只为 `Math.min(80 + 25 * (N - 1), 300)`，依次是 80、105、130、155、180、205、230、255、280、300，第 10 只起封顶 300 |
| 目标数量 | `base = Math.min(4 + Math.floor((N - 1) / 2), 7)`，目标数为 `base` 或 `base + 1`，最多 8 个；第 1 只是 4 或 5 个 |
| 换盘面 | 最后一个目标泡泡清除后进入 `refilling`，等待 `BOARD_REFILL_MS = 420` 毫秒后生成新盘面回到 `playing`；期间点击无效 |
| 最佳分 | 保存在浏览器本地，只在当前得分更高时更新 |

怪物轮换由 `src/game/core/enemies.js` 的 `pickNextMonster` 负责：在五只怪里均匀随机，并排除上一只。

## 操作与反馈

- 手机竖屏触控是正式操作方式；桌面浏览器居中显示，也支持鼠标或指针点击。
- 点中泡泡会先播放 `tap` 音效并进入判定。正确点击播放 `correct-pop-1..3` 与 `enemy-hit`；点错播放 `wrong-wobble`。
- 目标泡泡是暖色图片，并叠有一圈奶油金光环，和普通薄荷泡泡不只靠颜色区分；首次提示写“戳带金圈的泡泡，打它！”。
- 运行时图片全部是 WebP（怪物 512px、泡泡 256px、棋盘 720px、加载原画和标题 768px），首屏先加载约 0.9MB 的图片和音效后直接开局，1.4MB 的循环音乐在开局后后台加载。
- 音效、音乐和触感常开。声音在第一次用户触控后解锁，音乐默认音量为 40%；震动只用于正反馈（正确点击、换盘、击败怪物），点错不震动。
- 系统开启“减少动态效果”时，CSS 媒体查询和 `prefers-reduced-motion` 会关闭呼吸、脉冲和抖动动画。
- 页面隐藏时只暂停音乐，回到可见且游戏进行中时恢复音乐。

## 技术栈

- 原生 HTML + CSS + ES Modules JavaScript：没有游戏框架、UI 框架和打包器
- Canvas 2D API：盘面、泡泡、怪物、粒子与反馈
- Web Audio API：原创 WAV 音效与循环音乐
- Node.js 20.19+：本地静态服务、音频生成与浏览器验收

全部开发和运行只需要 Node.js 与现代浏览器。

## 本地开发

```bash
npm install
npm run dev
```

开发服务器默认监听 `0.0.0.0:5173`，可从服务器端口直接访问。预览构建产物时使用 `npm run preview -- --port 4174`（默认端口为 `4173`）。

## 构建与验证

```bash
npm test
npm run build
npm audit --omit=dev
```

需要重建音频时运行 `npm run generate:audio`。构建后，在一个终端启动生产预览：

```bash
npm run build
npm run preview -- --port 4174
```

另一个终端运行浏览器验收：

```bash
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
BROWSER=firefox GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
BROWSER=webkit GAME_URL=http://127.0.0.1:4174 node scripts/e2e-production.mjs
GAME_URL=http://127.0.0.1:4174 node scripts/e2e-loading-first-frame.mjs
PERF_ASSERT=1 GAME_URL=http://127.0.0.1:4174 node scripts/perf-mobile.mjs
```

`e2e-production.mjs` 使用 390×844 的触控移动视口，覆盖：加载页自动进入游戏、当前界面没有菜单/设置/结算类节点和按钮、canvas 与剩余目标的无障碍语义、真实触控目标泡泡与普通泡泡时实际启动对应音源、连点浮字保留各自分值、血条宽度与 progressbar 语义同步、`selectBubble` + `advanceTime` 清盘与换盘、连续击败多只怪物（血量公式、300 血封顶、击败奖励与不连续重复）、`restartGame` 重置、320×568 与 1280×800 下 HUD/怪物/棋盘互不遮挡、减少动态效果下的静态提示与零粒子零震动，以及控制台和页面异常为 0。截图写入 `output/e2e/<browser>/`。

`perf-mobile.mjs` 在加载页隐藏并进入 `playing` 后采样，默认采样 5000 毫秒（可用 `PERF_SAMPLE_MS` 调整）。设置 `PERF_ASSERT=1` 时额外检查绘制调用与静置 DOM 变更预算。`e2e-loading-first-frame.mjs` 检查首屏加载页骨架。

## 目录

```text
src/
  game/core/       # 纯规则状态机、怪物与关卡生成、状态快照与单测
  game/render/     # Canvas 2D 场景、缓动、粒子与输入反馈
  game/audio/      # Web Audio 音效与循环音乐
  ui/AppUI.js      # 加载页、HUD、连击、首次提示、击败提示与 live region
  main.js          # 资源预加载、启动组装与自动化接口
  styles.css
public/
  art/             # 背景、泡泡、海洋怪、标题与应用图标
  art/ui/          # 盘面边框 board-frame.webp
  audio/           # 原创 WAV 音效与循环音乐
  sw.js            # 离线缓存与 CORE_ASSETS 清单
scripts/
  serve.mjs        # 零依赖开发/预览静态服务器
  build.mjs        # 零依赖静态产物复制
  generate-audio.mjs
  e2e-production.mjs
  e2e-loading-first-frame.mjs
  perf-mobile.mjs
docs/design/
  endless-mode.md  # 玩法、DOM、自动化接口与验收契约
```

## 自动化接口

```js
window.render_game_to_text() // 返回 JSON 字符串状态快照
window.advanceTime(ms)       // 切到手动规则时间，推进 ms 并提交一次状态
window.startGame()           // 启动一局，重置全部状态
window.restartGame()         // 重新开始一局，效果同 startGame
window.selectBubble(index)   // 按泡泡下标触发一次点击
```

URL 参数 `?seed=2654435761` 可固定随机序列，方便复现。快照包含 `phase`（`idle` / `playing` / `refilling`）、`score`、`bestScore`、`combo`、`monster`（`index`、`defeated`、`id`、`name`、`texture`、`hp`、`maxHp`）、`grid`、`board`、`remainingTargets`、`targetCount`、`visibleTargets`、`lastSelectedIndex`、`lastScoreDelta`、`lastDamage`、`lastDefeatBonus`、`lastDefeated`、`bubbles` 和 `feedback`。泡泡下标按行优先（= 先从左到右，再从上到下）排列。`feedback.audio.recentSfx` 记录最近播放的音效名，`feedback.wrongWobbleCount` 记录错误抖动次数，`feedback.enemy` 提供怪物位置与呼吸状态。

关键 DOM id：`#loading-screen`、`#score-value`、`#best-score-value`、`#enemy-name`、`#monster-count`、`#enemy-health-value`、`#enemy-health-fill`、`#target-bubbles`、`#combo-burst`、`#combo-burst-value`、`#play-hint`、`#level-toast`、`#live-region`。完整结构和样式约定见 `docs/design/endless-mode.md` 第 9 节。

## 生产注意事项

- `dist/` 是生产静态产物；`public/sw.js` 提供基础离线缓存，缓存名为 `rhythm-bubbles-v74`，部署到 HTTPS 后注册。
- 增删运行时素材时同步更新 `src/main.js` 的预加载清单和 `public/sw.js` 的 `CORE_ASSETS`，并升级缓存名。
- 图片只使用 `public/art/` 中的项目素材，`public/art/ui/` 只保留 `board-frame.webp`；音频只使用 `public/audio/` 中的原创 WAV，或通过 `npm run generate:audio` 重建。原创图片源文件保存在 `design/source-art/`。
- 自动化接口和 DOM 契约是浏览器脚本的依赖，改动时同步更新 `scripts/e2e-production.mjs` 并运行验证。

## 本机 Nginx 部署

当前站点监听高位端口 `18088`，静态目录为 `/var/www/rhythm-bubbles`，版本化配置保存在 `deploy/nginx/rhythm-bubbles.conf`，站点配置为 `/etc/nginx/sites-available/rhythm-bubbles`。

后续更新版本时执行：

```bash
npm run build
sudo rsync -a --delete dist/ /var/www/rhythm-bubbles/
sudo nginx -t && sudo systemctl reload nginx
```
