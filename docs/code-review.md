# 项目 Code Review 与整改清单

- **评审范围**：全仓库（`core/`、`studio/`、`studio/remote/`、`studio/creator/`、`tools/`、`ios/` 及文档）
- **基线提交**：`0c2c079`（`main`）
- **目标读者**：负责后续修复与重构的研发同学

---

## 总览与整改任务表

> 整体工程底子扎实，尤其在 `studio/remote/` 的防重复扣费/防误发布 fail-closed 机制、PIN 限流与鉴权隔离、以及 iOS 端会话竞态保护上做得非常到位。以下聚焦已核实的 **Bug、安全边界风险、架构债务与可维护性问题**，按优先级排序供排期处理。

| 编号 | 优先级 | 模块 | 问题摘要 | 状态 |
|---|---|---|---|---|
| [P0-1](#p0-1-actualcues-读错-eventsjson-路径导致知识口播审片镜头定位失效) | P0 | `studio/remote` | `actualCues()` 读 `out/events.json`，与 `render.py` 写入路径不一致 | [x] 已修复并提交（`a54ab92`） |
| [P0-2](#p0-2-deploymd-将无鉴权的本地工作台暴露至公网与安全边界冲突) | P0 | `studio` / `DEPLOY.md` | 无鉴权 `studio/server.mjs`（4400 端口）暴露公网且文档泄露隧道信息 | [x] 已修复并提交（`a54ab92`；注意核查其他机器上旧隧道配置是否已删） |
| [P0-3](#p0-3-corerendervideomjs-吞掉-ffmpeg-子进程非零退出码) | P0 | `core/render` | 分段渲染忽略 `ffmpeg` 退出码，可能静默产出损坏视频 | [x] 已修复并提交（`a54ab92`） |
| [P0-4](#p0-4-远程创作间登录限流依赖-cf-connecting-ip-且内存表无淘汰) | P0 | `studio/remote` | 限流 IP 来源脆弱、`attempts` Map 无清理、`Content-Type` 过严 | [x] 已修复并提交（`a54ab92`） |
| [NEW-1](#复核新发现待立即修复) | P0 阻塞 | `core/render/serve.mjs` | 第 1 轮复核发现的 `serve()` 未返回 `pageURL` / `server` 未赋值 Bug | [x] 已修复并提交（`a54ab92`） |
| [P1-1](#p1-1-拆分大文件studioremoteservermjs-与-frontjs) | P1 | `studio/remote` | `server.mjs`（1,345 行）与 `front.js`（1,153 行）职责过重 | [x] 服务端 10 模块 + 前端 9 模块，均 ≤302 行（`a54ab92`） |
| [P1-2](#p1-2-同步单文件-json-持久化与全局串行-busy-锁瓶颈) | P1 | `studio/remote` | `studio.json` 全量同步写盘且无裁剪；单一 `busy` 锁阻塞无关任务 | [x] 资源级并发锁 + `compact()` + 节流写盘 + 空 `item` 防护 + 单测（`a54ab92`） |
| [P1-3](#p1-3-收敛多代工作台架构并修正过时文档) | P1 | 全局 / `docs` | 4 套代际入口并存、校验重复、部分文档与实现脱节 | [x] 共享 `timing.mjs` + 更新 `README.md` / `core/article/README.md` / `docs/creator-studio.md`（`a54ab92`） |
| [P1-4](#p1-4-抽离硬编码个人域名路径与固定水印) | P1 | `studio` / `ios` | 域名、SSH 主机、本地路径、水印硬编码，不利于多环境与多人协作 | [x] 已配置化（`xcconfig` / 环境变量 / `brief.watermark`，`a54ab92`） |
| [P2-1](#p2-1-浏览器自动化选择器巡检与集中管理) | P2 | `studio/remote` | `driver.txt` / `grok.txt` 强依赖外部站点文案，建议增加只读巡检 | [x] 集中选择器 + `studio/remote/inspect.mjs`（`npm run studio:inspect`，`a54ab92`） |
| [P2-2](#p2-2-工程规范与零散代码隐患清理) | P2 | 全局 | 格式化/Lint 缺失、`sh -c` 拼接、全局可变 `filmDir`、常量时间比较等 | [x] `local-task.mjs` + `eslint` + `prettier` + `.github/workflows/check.yml` 全绿（`a54ab92`） |

---

## 复核新发现（待立即修复）

> **最终复核结果（提交 `a54ab92`，对应处理记录见 `docs/code-review-followup.md`）**：
> - ✅ **全部 11 项问题（P0 × 4 + NEW-1 + P1 × 4 + P2 × 2）已全部完成、验证并提交至 `main`（`a54ab92`，61 files changed）**：
>   - `studio/remote/front.js` 拆分为 9 个模块（单文件 ≤287 行），`server.mjs` 的 `publicAssets`、`versioned()` 和 `index.html` 的 `modulepreload` 全部对齐且经脚本核验无非路径误替换；
>   - `scheduling.mjs` + `queue.mjs` 已补齐缺失 `item`/缺失账号保护（`resource === 'invalid'`），并新增 `scheduling.test.mjs`（6 项单测，覆盖并发调度、24h 配额边界、节流写盘、巡检、空水印、坏队列容错）；
>   - 新增 `studio/remote/inspect.mjs`（`npm run studio:inspect`）并集中 `driver.txt` / `grok.txt` 关键选择器；
>   - 新增 `eslint.config.mjs`、`.prettierrc`、`.github/workflows/check.yml`，`npm run lint` 与 `npm run format:check` 均 **0 报错全绿**；
>   - `README.md`、`core/article/README.md`、`DEPLOY.md`、`docs/creator-studio.md` 全部同步更新；
>   - 同事侧已完成全量真机/本机验收（含线上 `events.json` 对照、真实多段编码、Swift 模型测试、iOS 模拟器构建及 Flow/Grok/抖音/YouTube 只读巡检，详见 `docs/code-review-followup.md`）。
> - **唯一遗留运维提醒**：`docs/code-review-followup.md` 注明旧域名目前返回 530（DNS 未改），请抽空在原宿主机/Cloudflare 后台确认旧 `video-workbench` 隧道配置已彻底删除，并在生产环境按需补齐 `STUDIO_CLIENT_IP_HEADER` 后再推 `origin/main`。

---

## P0：明确 Bug 与高风险安全问题（建议优先修复）

### P0-1. `actualCues()` 读错 `events.json` 路径，导致知识口播审片镜头定位失效

- **问题位置**：
  - `studio/remote/server.mjs:108-119`
  - `studio/creator/render.py:209, 269-272`
- **现状与原因**：
  - `studio/creator/render.py` 第 269 行将生成的 `events.json` 移动到影片根目录：
    ```python
    (work / 'events.json').replace(FILM / 'events.json')
    ```
    第 271 行只把 `.mp4`、`.srt`、`.jpg`、`zh.wav`、`en.wav`、`qa.json` 移入 `out/`。仓库内其他管线（`core/render/events.mjs`、`core/edit/assemble.mjs`）也统一将 `events.json` 放在 `<film>/events.json`。
  - 但 `studio/remote/server.mjs:111` 读取的是：
    ```js
    const file = path.join(dir(item), 'out', 'events.json');
    ```
- **影响**：
  - 线上 `actualCues(item)` 永远返回 `undefined`。
  - 对于知识口播（`cards`）模式，当实际配音比原计划长、镜头自动延长时，审片标注的时间戳映射仍退回使用 `plan.shots` 的规划时长，导致标注落到错误镜头上。
  - 现有回归测试（`studio/remote/remote.test.mjs:773-776`）仅对 `shotAtTime()` 做了纯函数单测，未覆盖 `server.mjs` 读取真实文件的路径。
- **修改建议**：
  1. 将 `actualCues(item)` 优先读取 `path.join(dir(item), 'events.json')`（如需兼容历史手放文件，可再回退检查 `path.join(dir(item), 'out', 'events.json')`）。
  2. 在 `studio/remote/remote.test.mjs` 中补充集成测试：在模拟的影片根目录写入 `events.json`，验证 `/data` 返回的 `item.cues` 非空，且 `POST /action` (`op: 'annotate'`) 按实际 `events.json` 映射到正确镜头。
- **验收标准**：知识口播成片完成后，`/data` 返回 `cues`；对超时延长镜头打标时，`shot` / `shotLabel` 与实际画面镜头一致。

---

### P0-2. `DEPLOY.md` 将无鉴权的本地工作台暴露至公网，与安全边界冲突

- **问题位置**：
  - `DEPLOY.md:5-24`
  - `README.md:7`
  - `studio/server.mjs:313-398`
- **现状与原因**：
  - `README.md:7` 明确说明：`npm run studio`（4400 端口）**仅供本机，不要将此端口接入公网**。
  - 但 `DEPLOY.md` 仍记录将 `studio/server.mjs` 监听在 `0.0.0.0:4400` 并通过 Cloudflare 命名隧道暴露到 `https://video.danghb.cn`，同时在仓库中明文提交了隧道 ID 与宿主机路径（`/home/box/...`）。
  - `studio/server.mjs` **无任何登录鉴权**：
    - 静态服务挂载整个仓库根目录（仅拦截点文件），公网可遍历下载 `films/`、源码与配置；
    - `studio/server.mjs:322` 的 Origin 防护只在请求携带 `Origin` 头时生效（`if (req.method === 'POST' && req.headers.origin && ...)`），使用 `curl` 等不带 `Origin` 的客户端可直接调用 `POST /api/jobs`、`/api/new`、`/api/tasks`、`/api/creator/upload`（最大 300MB）等写接口。
- **修改建议**：
  1. 立即核查线上 `video.danghb.cn` 隧道是否仍在运行：若需公网访问，前端加 Cloudflare Access 认证或下线 4400 隧道、统一走带鉴权的 `studio/remote`（19440）。
  2. 更新或移除 `DEPLOY.md` 中的敏感运维信息（隧道 ID、宿主机目录、公网暴露本地端口的命令）。
  3. 即使仅供本机，`studio/server.mjs:322` 建议对写请求强制校验 `Origin` 或 `Sec-Fetch-Site`（或默认仅允许 `127.0.0.1` 绑定，显式警告非回环监听）。
- **验收标准**：无鉴权的 4400 端口不再直连公网；`DEPLOY.md` 与 `README.md` 安全声明一致，不含环境私密 ID。

---

### P0-3. `core/render/video.mjs` 吞掉 `ffmpeg` 子进程非零退出码

- **问题位置**：`core/render/video.mjs:23-32`
- **现状与原因**：
  ```js
  const ff = spawn('ffmpeg', [ ... ]);
  ...
  ff.stdin.end(); await new Promise(r => ff.on('close', r)); await browser.close();
  ```
  `ff.on('close', ...)` 忽略了退出码 `code` 与信号 `signal`，且未监听 `ff.on('error', ...)` 和 `ff.stderr`。
- **影响**：任一 worker 的 `ffmpeg` 编码异常退出（如磁盘满、参数错误、帧管道中断）时，主流程不会中止，后续 `concat` 会静默拼入截断或损坏的分段文件。
- **修改建议**：
  - 收集 `ff.stderr`，在 `close` 事件中校验 `code === 0`，非零时 `reject(new Error(...))`；同时监听 `ff.on('error', reject)` 与 `ff.stdin.on('error', ...)`，并确保出错时在 `finally` 中关闭 `browser`。
- **验收标准**：模拟某 worker `ffmpeg` 异常退出时，`video.mjs` 返回非零退出码并输出错误日志，不产出残缺 `video.mp4`。

---

### P0-4. 远程创作间登录限流依赖 `cf-connecting-ip` 且内存表无淘汰

- **问题位置**：
  - `studio/remote/server.mjs:1092, 1191-1196`
  - `studio/remote/server.mjs:1175`
- **现状与原因**：
  1. 第 1192 行：`const ip = req.headers['cf-connecting-ip'] || 'local'`。如果反代不是 Cloudflare 或未强制覆盖该 Header，要么所有用户共用 `'local'` 桶（单人输错触发全员 429），要么客户端可伪造该头绕过单 IP 限流（仅靠 `pin.mjs` 的全局 12 次/15 分钟兜底）。
  2. `attempts` Map 只增不删，长期运行下不同 IP 条目永不回收。
  3. 第 1175 行严格判断 `req.headers['content-type'] !== 'application/json'`，若客户端（或代理、测试脚本）携带 `; charset=utf-8` 会被 403 拒绝。
- **修改建议**：
  1. 通过环境变量（如 `STUDIO_CLIENT_IP_HEADER`）明确配置可信代理头，未配置时回退到 `req.socket.remoteAddress`。
  2. 在 `attempts` 写入时清理过期条目，并对 Map 大小设上限（例如超过 1000 条时清理过期项）。
  3. 将 `Content-Type` 校验调整为基于 MIME 类型判断（如 `req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json'`）。
- **验收标准**：`npm test` 全部通过；携带 `application/json; charset=utf-8` 的合法 POST 可正常处理；`attempts` 过期条目能自动回收。

---

## P1：架构与可维护性改进（建议下一迭代排期）

### P1-1. 拆分大文件：`studio/remote/server.mjs` 与 `studio/remote/front.js`

- **问题位置**：
  - `studio/remote/server.mjs`（1,345 行）
  - `studio/remote/front.js`（1,153 行）
- **现状与原因**：
  - `server.mjs` 将 HTTP 路由、会话鉴权、JSON DB 读写、任务队列、Flow/Grok/发布编排、预览预热和管理后台全部放在单文件顶层闭包中，修改任一业务都容易牵动全局，且难以对子模块做独立单测。
  - `front.js` 将全局状态、接口调用、6 个以上页面的字符串模板、事件委托和轮询全部揉在一个文件中；虽然目前所有动态字段都严谨调用了 `h()` 转义，但长文件里新增功能时漏转义引入 XSS 的风险会随行数上升。
- **修改建议**：
  - 服务端拆分：`store.mjs`（持久化与查询）、`auth.mjs`（登录/PIN/会话/权限）、`worker.mjs`（队列与 `generate`/`produce`/`post`）、`actions.mjs`（业务操作分发）、`server.mjs`（仅保留 HTTP 入口与路由装配）。
  - 前端拆分：延续现有 `ops.js` / `guide.js` / `editor-tools.js` 的模块化方式，拆出 `api.js`、`views/home.js`、`views/editor.js`、`views/review.js`、`views/admin.js`。
- **验收标准**：单文件控制在 300–400 行以内；现有全部 50 项测试无需大幅改写即可通过。

---

### P1-2. 同步单文件 JSON 持久化与全局串行 `busy` 锁瓶颈

- **问题位置**：
  - `studio/remote/server.mjs:60, 424, 485-532`
  - `studio/creator/plan.mjs:135-138`
- **现状与原因**：
  1. `persist()` 每次任务进度 `step()` 回调都会全量 `JSON.stringify(db)` 并同步写盘（`writeFileSync` + `renameSync`）。`db.items`、`db.tasks`、`db.usage` 持续增长且没有定期归档或裁剪机制，数据量变大后会明显阻塞 Node 事件循环。
  2. `let busy = false` 是全局单锁：本地无浏览器依赖的 `cards` 合成、多张原图 `restore` 下载、以及分属不同浏览器 profile（Flow vs Grok vs 第二组账号）的任务会被完全串行化，同时阻塞余额同步。
- **修改建议**：
  1. 短期：对已完结的旧 `tasks`（保留最近 N 条或按月归档）与过期 `sessions`、`usage`（超过 30 天）定期清理；`step()` 进度更新合并节流写盘。
  2. 中期：评估迁移到 Node 22+ 内置的 `node:sqlite`（零外部依赖、支持事务与按行更新）。
  3. 并发锁：将全局 `busy` 细化为按资源/浏览器 profile 加锁（例如 `profile:paofu`、`profile:grok`、`local:render`），同一 profile 保持串行，互不冲突的任务允许并发。
- **验收标准**：`cards` 渲染不再阻塞 Flow/Grok 生图任务；`studio.json` 体积在长期运行下可控。

---

### P1-3. 收敛多代工作台架构并修正过时文档

- **问题位置**：
  - `studio/server.mjs` + `studio/app.js`（经典代码/素材工作台）
  - `studio/creator/`（本地创作台）
  - `studio/remote/`（远程多用户创作间）
  - `core/article/`（视频转公众号文章，未在根目录 `README.md` 索引）
  - `README.md:85`
- **现状与原因**：
  - 分镜数据结构与校验逻辑同时分散在 `studio/creator/plan.mjs` 与 `studio/remote/story.mjs`，状态文件分布在 `brief.json`、`status.json`、`creator.json`、`studio.json` 四套 schema 中。
  - 文档与现状存在漂移：
    - `README.md:85` 仍写着「安全区还没做」，而 `docs/footage.md` 与 `core/edit/reframe.mjs` 早已完成竖屏安全区与 MediaPipe 人脸智能裁切。
    - `core/article/README.md:7-10` 步骤编号顺序写反（`1 → 2 → 3 → 6 → 5 → 4`）。
- **修改建议**：
  1. 明确当前主线（例如以 `studio/remote` + `ios` 为日常生产主入口，`studio/server.mjs` 明确标注为本地代码/素材开发工具），并在 `README.md` 增加一张清晰的架构入口对照表（含 `core/article/`）。
  2. 统一 `plan.mjs` 与 `story.mjs` 的公共校验与时长归一化函数，避免两处规则逐渐分叉。
  3. 同步修正 `README.md` 与 `core/article/README.md` 中的过时描述。

---

### P1-4. 抽离硬编码个人域名、宿主机路径与固定水印

- **问题位置**：
  - 域名硬编码：`studio/remote/server.mjs:31`、`ios/Studio/Session.swift:19`、`ios/Studio/StudioData.swift:98`、`ios/Studio/StudioApp.swift:66`
  - 本机/远程路径硬编码：`studio/remote/sync-ops.mjs:10-13`（`racknerd-vps`、`/workspace/puff-ops`）、`studio/creator/render.py:16`（`交接/泡芙-Flow独立验收-20261227/.asr-venv`）、`studio/remote/server.mjs:237`、`studio/creator/api.mjs:13`
  - 水印硬编码：`studio/creator/render.py:157`（所有 `cards` 视频统一写死 `'Hobson 小党'`）
- **修改建议**：
  1. iOS 端将站点域名提取到 `ios/Studio.xcconfig` → `Info.plist`，代码从 `Bundle.main` 读取，方便同事本地调试和切 Staging 环境。
  2. `sync-ops.mjs` 的 SSH Host 和远端目录改为读取环境变量（如 `PUFF_OPS_SSH_HOST`、`PUFF_OPS_REMOTE_DIR`），不再硬编码宿主机名。
  3. `render.py:157` 改为读取 `brief.json` 的 `watermark` 字段（为空时不绘制），不再对所有成员的知识口播硬编码同一水印。

---

## P2：工程化与细节改进（可顺手优化）

### P2-1. 浏览器自动化选择器巡检与集中管理

- **问题位置**：`studio/remote/driver.txt`、`studio/remote/grok.txt`
- **现状与原因**：两份脚本对 Flow、Grok、抖音创作者平台、YouTube Studio 的中英文文案及 DOM 结构有强耦合（如 `个 Google Flow 点数`、`每周 SuperGrok 限额`、`内容由AI生成`）。外部平台任意一次 UI 改版都会导致生产中断。
- **修改建议**：
  1. 把易变选择器与文案正则抽到脚本顶部集中定义，方便改版时快速定位。
  2. 补充一个只读巡检脚本（复用现有 `inspectOnly` / `grokUsage` 模式），供管理员定时或发布前一键验证 4 个平台的登录态与关键 DOM 是否仍然匹配。

---

### P2-2. 工程规范与零散代码隐患清理

1. **统一格式化与 Lint + CI**：
   - 近期提交在 `studio/remote/server.mjs:892-1042`、`studio/remote/story.mjs` 中混杂了压缩式无空格风格与常规格式化风格。建议补充 `.prettierrc`、基础 `eslint` 配置，并添加 GitHub Actions（运行 `npm test` + 格式检查）。
2. **消除 `sh -c` 字符串拼接**：
   - `studio/server.mjs:234-243` 的 `sheet` 与 `asr` 任务使用 `sh -c` 拼接路径字符串（`ROOT` 若包含特殊字符存在命令解释风险）。建议改为独立的 Node/Python 脚本或参数数组调用 `spawn`。
3. **移除模块级可变全局状态**：
   - `core/render/serve.mjs:15` 的 `let filmDir = null;` 是模块级全局状态，多实例复用 `serve()` 时会互相覆盖，建议改为 `serve()` 闭包内局部变量。
4. **统一常量时间校验**：
   - `studio/remote/server.mjs:1209, 1222` 对非 PIN 登录码与 session token 使用 `===` 比较，建议与 `pin.mjs` 对齐统一使用 `crypto.timingSafeEqual`。
5. **解除 `result[0-3]` 个位切片假设**：
   - `studio/remote/server.mjs:1129, 1309` 使用 `Number(asset.slice(-1))` 解析索引，当前受正则 `result[0-3]` 保护没有越界，但若未来单次生成数量支持 > 9 会出错，建议改为 `Number(asset.slice(6))`。

---

## 验证命令

修复完成后，建议在非沙箱本机环境执行以下验证：

```sh
# 1. 全量单元测试与集成测试（需允许 127.0.0.1 回环端口）
npm test

# 2. 如有修改 iOS 端，运行 Swift 测试
swift ios/Tests/main.swift

# 3. 验证知识口播端到端流程（确认 events.json 与审片镜头映射）
# 在 studio/remote 中创建一条 cards 项目，渲染完成后检查 /data 中的 cues 字段及审片打标结果
```
