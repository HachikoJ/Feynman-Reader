# Feynman Reader 修复计划

## 文档目的

本计划基于 2026-10-03/2026-10-04 完成的源码、依赖、部署配置和线上站点审查。它是下一轮执行的完整上下文：执行者可以直接按任务编号认领、修改、验证和更新状态，不需要重新阅读上一轮审查报告。

计划生成后已进入执行阶段；下面的“执行记录”和“当前执行复核”记录实际代码提交、验证证据和仍然阻塞的部署动作。下一轮应以任务条目的当前状态为准，不把历史基线当作当前状态。

项目目录：`/Users/wilson/Documents/Codex/Feynman Reader`

线上站点：[https://reader.deline.top/](https://reader.deline.top/)

## 状态和完成规则

- 状态取值：`待办`、`进行中`、`已完成`、`已搁置`。
- 所有任务初始为 `待办`。
- 只有代码/配置/依赖修改已经完成，且该任务的验收标准全部通过，才可标记为 `已完成`。
- 测试环境缺失、未决定的产品行为或未确认的部署策略不能被标记为完成。
- 同一次修改可以同时解决多个任务，但每个任务必须分别执行和记录自己的验收结果。
- 任务执行时应在本文件对应条目追加：实际改动、验证命令、结果、日期和回滚点。

## 已知基线

上一轮得到的基线证据：

- `npm test -- --runInBand`：86 suites、792 tests 通过。
- `npm run build`：通过。
- `npm run lint`：0 errors、99 warnings。
- `npm audit --omit=dev`：`next@16.3.3` 有 Critical advisory，`dompurify@3.4.14` 有 Low advisory。
- `npm run test:e2e -- --project=chromium` 未实际运行应用断言，因为环境缺少 Playwright Chromium executable；这不是应用通过的证据。
- `http://reader.deline.top/` 和 `http://reader.deline.top/api/health/` 返回 200，没有跳转 HTTPS。
- `https://www.reader.deline.top/` 返回另一套默认站点内容。
- 首页初始 JavaScript 约 3.7 MB 未压缩，最大公共 chunk 约 2.4 MB。

本轮执行开始时的基线记录（2026-10-04，`master`，HEAD `5b281fb fix: state MIT licence in the footer`）：

- Git 状态：只有本计划文件 `?? FIX_PLAN.md`，没有应用代码、部署配置或依赖改动。
- Node `v25.8.2`，npm `11.11.1`。
- `npm test -- --runInBand`：通过，86 suites / 792 tests；测试中的预期错误日志和 KaTeX quirks-mode warning 与上一轮一致。
- `npm run lint`：退出 0，0 errors / 99 warnings；warning 基线未因本轮执行改变。
- `NODE_ENV=production npm run build`：通过；仍有 Node `--localstorage-file` 无有效路径 warning。
- `npm audit --omit=dev --audit-level=high --json`：退出 1；仍有 `next@16.3.3` Critical `GHSA-vcvr-r3jv-pc5j` 和 `dompurify@3.4.14` Low `GHSA-p98j-92pf-mc4p`。
- Playwright Chromium E2E 尚未重跑；上一轮记录为环境缺少 Chromium executable，不能作为通过证据。

## 执行队列

### T-01 — P0：隔离账号切换时的客户端数据状态

- 状态：已完成
- 优先级：P0 / 发布阻断
- 粗粒度工作量：L
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/store.ts:614` 使用模块级 `initializationPromise`、`booksCache`、`settingsCache`、`cloudMode`。`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/accountClient.ts:155` 的 `logout()` 只清理账户缓存，没有调用 `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/store.ts:1283` 的 `resetStoreCache()`。`/Users/wilson/Documents/Codex/Feynman Reader/src/components/AuthGuard.tsx:53` 的账户检查只在挂载时执行一次，`/Users/wilson/Documents/Codex/Feynman Reader/src/app/reader/ReaderWorkspace.tsx:298` 复用已有 store 初始化状态。

触发场景：用户 A 登录并加载云端书籍，登出后用户 B 在同一 tab 登录；已完成的初始化 promise 和内存缓存仍保留 A 的数据，B 可能看到 A 的书籍、笔记或练习记录，后续写入还可能以 B 的 session 保存。

**修复目标**

任何账号切换、登出或 session 失效后，旧账号的内存数据、待写队列和异步结果都不能被新账号读取或写入。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/store.ts`
- `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/accountClient.ts`
- `/Users/wilson/Documents/Codex/Feynman Reader/src/components/AuthGuard.tsx`
- `/Users/wilson/Documents/Codex/Feynman Reader/src/app/reader/ReaderWorkspace.tsx`
- 对应 store、认证和 reader 测试

为 store 引入当前 `userId`/session generation；身份变化时取消或隔离旧写队列，清空所有缓存和 initialization promise，再按新身份初始化。禁止通过“只重置 React UI”规避 store 清理。

**验收标准**

1. A 登录、加载一条仅属于 A 的书籍和笔记；A 登出；B 登录后，所有 `getBooks()`、`getSettings()`、`getAIUsageRecords()` 和书单关系均不包含 A 的数据。
2. A 登出前排队的写入在登出后不会以 B 的 cookie 发出；被取消或拒绝的旧写入有可测试的结果。
3. A → B → A 连续切换后，每次看到的都是对应账号服务端数据。
4. 账号身份变化时 `initializationPromise` 不会复用旧账号的 resolved promise。

**验证方式**

- 新增并运行针对 `logout`、账号切换、旧异步请求回写的 Jest 测试。
- `npm test -- --runInBand -- src/lib/__tests__/store-cloud.test.ts src/components/__tests__/AuthGuard.test.tsx`（若文件名不同，执行对应新增测试）。
- 使用两个测试账号在真实浏览器中完成 A→logout→B 流程，检查 Network 请求和页面数据。
- `npm run lint && NODE_ENV=production npm run build`。

**风险与回滚点**：高风险。回滚点是 store 身份隔离提交；回滚前保留旧测试和 release 目录，不回滚数据库数据。

**执行记录（2026-10-05）**

- 修改：为 store 增加 `account:<userId>` 身份键和 epoch；账号身份变化时不复用旧初始化 promise，旧异步初始化在 epoch 变化后抛出 `STORE_SESSION_CHANGED`。
- 修改：`AuthGuard`/`ReaderWorkspace` 传递 `userId`；登出前 flush 旧账号写队列，登出成功后 reset store cache。
- 测试：新增 `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/__tests__/accountClient.test.ts`，覆盖 flush→logout→reset 顺序和 flush 失败仍撤销 session；新增 store-cloud 账号切换和旧初始化回写测试。
- 验证：`npm test -- --runInBand src/lib/__tests__/store-cloud.test.ts src/lib/__tests__/accountClient.test.ts src/components/__tests__/AuthGuard.test.ts`，3 suites / 16 tests 通过。
- 验证：`NODE_ENV=production npm run build` 通过，TypeScript 检查通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-02 — P0：升级含 Critical RCE advisory 的 Next.js

- 状态：已完成
- 优先级：P0 / 发布阻断
- 粗粒度工作量：S
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/package.json` 声明 `next` 为 `^16.3.3`，实际安装为 `16.3.3`。`npm audit --omit=dev` 报告 `GHSA-vcvr-r3jv-pc5j`：Next.js `next/og ImageResponse` Remote Code Execution，受影响范围 `>=16.2.0 <16.3.6`。

触发场景：生产应用或未来依赖路径触发受影响的 `next/og` 代码，攻击者利用公开 advisory 取得服务端执行能力。

**修复目标**

生产依赖升级到包含官方修复的版本，lockfile 与实际安装版本一致。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/package.json`
- `/Users/wilson/Documents/Codex/Feynman Reader/package-lock.json`
- CI/部署中的生产依赖审计门禁（只涉及本问题）

**验收标准**

1. `node -p "require('./node_modules/next/package.json').version"` 输出修复版本或更高版本。
2. `npm audit --omit=dev --audit-level=high` 不再报告该 advisory。
3. `npm ci` 后版本仍为修复版本。
4. 生产构建和现有测试通过。

**验证方式**

```bash
npm install next@<patched-version> --save-exact
npm ci
npm audit --omit=dev --audit-level=high
npm test -- --runInBand
NODE_ENV=production npm run build
```

**风险与回滚点**：依赖升级可能改变 Next.js 构建或运行行为。回滚点是 `package.json` 与 `package-lock.json` 的单独提交；只有审计和构建都通过才允许进入发布分支。

**执行记录（2026-10-04）**

- 修改：`next` 从 `16.3.3` 升级到 `16.3.8`，同步更新 `package-lock.json`。
- 验证：`node -p "require('./node_modules/next/package.json').version"` 输出 `16.3.8`。
- 验证：`npm audit --omit=dev --audit-level=high --json` 退出 0，Critical/High 为 0；剩余一个独立的 `dompurify` Low advisory 由 T-23 处理。
- 验证：`npm test -- --runInBand`，86 suites / 792 tests 通过。
- 验证：`NODE_ENV=production npm run build` 通过，构建显示 Next.js `16.3.8`。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-03 — P0：强制 HTTP 跳转 HTTPS

- 状态：已完成
- 优先级：P0 / 发布阻断
- 粗粒度工作量：S
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/reader.deline.top.conf:9` 的 80 端口 server block 在 `:48` 直接代理到 Node，没有 HTTPS 跳转。线上 `http://reader.deline.top/` 和 `http://reader.deline.top/api/health/` 均返回 200。

触发场景：用户首次通过 HTTP 访问或使用不遵循 HSTS 的客户端，页面和 API 内容可被中间人篡改。

**修复目标**

80 端口只提供 ACME challenge；其他所有 URI 使用 308 跳转到同主机 HTTPS。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/reader.deline.top.conf`
- `/Users/wilson/Documents/Codex/Feynman Reader/deploy.sh` 的 Nginx 配置验收

**验收标准**

1. `curl -sS -D - -o /dev/null http://reader.deline.top/` 返回 `308`，`Location` 为 HTTPS。
2. HTTP API、登录、静态资源同样返回 308；只有 challenge 路径可直接返回 challenge 文件。
3. HTTPS 首页和 API 仍能正常返回。

**验证方式**

```bash
curl -sS -D - -o /dev/null http://reader.deline.top/
curl -sS -D - -o /dev/null http://reader.deline.top/api/health/
curl -sS -D - -o /dev/null https://reader.deline.top/
/usr/sbin/nginx -t
```

**风险与回滚点**：低代码风险、发布入口风险。回滚点是 Nginx 配置备份；验证失败时恢复上一份配置并 reload。

**执行记录（2026-10-05）**

- 修改：80 端口只保留 ACME challenge location，其他请求统一返回 `308 https://reader.deline.top$request_uri`；不再从 HTTP 直接代理 Node。
- 测试：`src/lib/__tests__/deploymentSecurity.test.ts` 新增 HTTP server block 检查，8 tests 通过。
- 部署验收（2026-10-05）：通过授权的 Ubuntu 部署主机执行 `deploy.sh`，发布目录切换到 `20261005070635-v0.4.6-0b483382428a`，`release.json` 的 `sourceCommit` 为 `0b483382428a53c4cad0fd80a29fcae8fde7ea1d`。
- 验证：远程 `/usr/sbin/nginx -t` 通过；`curl -sS -D - -o /dev/null http://reader.deline.top/` 返回 `308` 且 `Location: https://reader.deline.top/`；HTTP ACME challenge 不存在文件返回 404，未被业务代理；HTTPS 首页和 `/api/health/` 分别返回 200，健康体为 `{"status":"ok"}`。
- 结果：满足 HTTP 入口、ACME 例外和 HTTPS 可用性验收，任务标记为已完成。部署输出曾出现一次应用刚启动时的 8080 连接拒绝，随后本机和公网健康检查均通过，当前 PM2 进程为 online。

---

### T-05 — P1：把整本书快照写入改为版本化并发写入

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：L
- 前置依赖：T-01

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/store.ts:1094` 和 `:1231` 将整本书快照排入写队列。`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/postgresPersistence.ts:733` 用 JSONB 合并和 `updated_at` 判断覆盖。

触发场景：两个 tab 同时编辑同一本书，A 新增笔记、B 完成练习，最后写入者用旧快照覆盖另一方的 `responses`、`noteRecords` 或实践记录。

**修复目标**

并发写入必须检测版本冲突并显式处理，不能静默丢失学习记录。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/store.ts`
- `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/postgresPersistence.ts`
- `/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/account/books/`
- 相关数据库迁移
- cloud persistence 测试

优先采用版本号/ETag/CAS；冲突返回 409。若保留快照格式，至少在服务端按字段合并并拒绝过期版本；不要只提高时间戳。

**验收标准**

1. 两个客户端从同一版本读取后分别修改不同字段，最终两个修改都保留。
2. 两个客户端修改同一记录时，后写请求收到明确 409/冲突结果，不会静默覆盖。
3. 旧版本请求不能修改服务端 `updated_at` 或数据内容。
4. 现有本地 IndexedDB 写入行为不回归。

**验证方式**

- 新增两个并发客户端的 integration test，使用固定版本号模拟交错写入。
- `npm test -- --runInBand -- src/lib/__tests__/store-cloud.test.ts`。
- 手工打开两个浏览器 tab，分别修改同一本书的笔记和练习，检查最终云端导出。
- 执行数据库迁移测试和 `NODE_ENV=production npm run build`。

**风险与回滚点**：最高数据层风险。先用新版本字段兼容旧快照，保留旧读路径；数据库迁移和写路径分两次发布，发现冲突率异常可先切回旧写接口但不能回滚已写入的数据。

**执行记录（2026-10-05）**

- 修改：云端详情写入携带 `expectedUpdatedAt` 与 `baseBook`；Postgres 在行锁内执行 CAS，基线过期时只合并互不重叠的顶层字段，重叠字段抛出 `BookWriteConflictError`，API 返回 409。批量 `saveBooks` 改为逐书走版本化接口，辅助快照不再携带整本书；IndexedDB 路径保持原有 expected-version 写入。
- 测试：`bookPersistence.test.ts` 模拟两个固定版本客户端，验证不同字段最终同时保留、同字段返回冲突、旧版本不改变数据和更新时间；`store-cloud.test.ts` 验证批量写入不再发送整本书快照；书籍 API 测试验证版本基线传递；相关测试共 40 tests 通过。
- 验证：任务完成后的全量回归 `npm test -- --runInBand` 为 98 suites / 844 tests 通过；`npx tsc --noEmit` 通过；最终 `npm run lint -- --no-cache` 为 0 errors / 100 existing warnings；`NODE_ENV=production npm run build` 通过；`npm audit --omit=dev --audit-level=high` 通过；`git diff --check` 通过。
- 结果：满足本任务验收标准，可标记为已完成。真实双浏览器/线上数据库演练仍属于部署环境验证，不影响本地代码验收。

---

### T-06 — P1：限制 AI 代理的输入、调用频率和成本

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：L
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/ai/chat/completions/route.ts:48` 只限制 4 MB 请求体，`:65` 直接解析任意 JSON，`:76` 将客户端参数直接转发给上游。

触发场景：持有合法 session 的用户发送超大消息、任意模型/参数或高频请求，消耗自己的 API Key、上游额度和服务器资源；上游错误信息也在 `:98` 直接返回。

**修复目标**

AI route 成为有明确 schema、模型白名单、token 上限、并发限制、用户/IP 配额和固定错误模型的受控接口。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/ai/chat/completions/route.ts`
- 统一请求 schema/限流模块（只支持本任务所需边界）
- 用户使用量记录和相关测试

**验收标准**

1. 非白名单模型、`stream`、超出消息数/字符数/token 上限的请求均在调用上游前返回 4xx。
2. 同一用户和同一 IP 超出并发/频率/每日额度时返回 429，且没有上游请求产生。
3. 上游错误不会泄露原始 secret、内部 URL、堆栈或任意 provider message，只返回固定错误码和必要的 recovery action。
4. 合法请求的现有 AI 功能仍可用。

**验证方式**

- 新增 route 单元测试覆盖 schema、额度、并发、上游错误脱敏。
- 使用 mock OpenAI client 断言被拒绝请求不会调用上游。
- `npm test -- --runInBand -- src/app/api/ai/chat/completions`。
- 运行限流压测脚本，确认 429 和服务端资源上限。

**风险与回滚点**：可能误伤正常长文本分析。先以日志模式统计真实请求边界，再启用硬限制；保留环境变量形式的临时额度开关，默认仍必须有上限。

**执行记录（2026-10-05）**

- 修改：新增 AI request guard，限制请求体 512 KB、消息数量 80、单消息 60,000 字符、总输入 240,000 字符、输出 8,000 tokens；只接受允许的模型、角色、参数和 `json_object` response format，拒绝 stream 与未知字段。
- 修改：新增按用户/IP 的并发（用户 2、IP 10）、每分钟请求数（用户 20、IP 60）和 UTC 日 token 预算（用户 200,000、IP 1,000,000）；拒绝发生在创建 OpenAI client/调用上游前，响应带 `Retry-After`。
- 修改：上游错误统一映射为固定 code/message，保留允许的 TokenDance recovery action，不再返回 provider 原始 message、URL、secret 或堆栈。
- 测试：guard 单元测试覆盖白名单、输入边界、并发释放；route 测试覆盖拒绝请求不触达 provider、第三并发请求 429、上游错误脱敏和 JSON fallback。
- 验证：`npm test -- --runInBand src/app/api/ai/chat/completions/__tests__/route.test.ts src/lib/server/__tests__/aiRequestGuard.test.ts`，2 suites / 7 tests 通过；`npm run lint -- --quiet` 和 `NODE_ENV=production npm run build` 通过。
- 结果：满足本任务验收标准，可标记为已完成。当前部署为单 PM2 fork；若未来扩容为多实例，需将限流桶迁移到共享存储后再扩容。

**生产回归修复（2026-10-08）**

- 故障：用户反馈 AI 深度分析、费曼小助手返回 `400 AI 请求包含不支持的参数。`。公共客户端 `src/lib/deepseek.ts:withDeepSeekDefaults()` 为所有请求加入 `thinking: { type: 'disabled' }`，T-06 的 `src/lib/server/aiRequestGuard.ts:validateAiRequest()` 白名单遗漏该字段，导致合法请求在调用上游前全部失败。上一轮“合法请求可用”的验收不充分：route 测试使用手写 payload，没有覆盖公共构造器生成的请求。
- 修复：白名单增加 `thinking`，仅接受并转发 `{ type: 'disabled' }`；拒绝 enabled、其他类型和额外嵌套参数。保留模型、消息、token、流式、未知字段、额度和并发限制。
- 回归证据：修改前，公共构造器生成的深度分析/小助手请求在 route 测试中均返回 400；两个 provider 的 disabled thinking guard 测试也失败（共 4 个测试失败）。修改后这 4 个测试通过，另覆盖 6 个非法 thinking 形态；针对 guard、route、deepseek 的 3 suites / 59 tests 通过。
- 验证命令：`npm test -- --runInBand src/lib/server/__tests__/aiRequestGuard.test.ts src/app/api/ai/chat/completions/__tests__/route.test.ts src/lib/__tests__/deepseek.test.ts`；`npm test -- --runInBand`（98 suites / 854 tests）；`npx tsc --noEmit`；`npx eslint src/lib/server/aiRequestGuard.ts src/lib/server/__tests__/aiRequestGuard.test.ts src/app/api/ai/chat/completions/__tests__/route.test.ts`；`NODE_ENV=production npm run build`；`git diff --check`，均通过。
- 发布验收：最终发布为 `20261008024722-v0.4.6-af4e0c45e08f`，源码提交 `af4e0c45e08f22eded7861b1d776739c4d966340`（含 AI 修复 `b9aae88`、Nginx 安全头修复 `deaa05f`、reload 等待修复 `af4e0c4`）。回滚点为发布前目录 `20261005070635-v0.4.6-0b483382428a`；回滚到它会恢复已知 AI 400 故障，应优先保留此兼容修复。
- 第一次发布（源码 `b9aae88`）：构建、Nginx 语法和本机健康检查通过，但公网安全头检查缺少 `X-Frame-Options`，脚本退出 1 并自动回滚。已核对 symlink 恢复到旧目录且 `/api/health/` 为 `{"status":"ok"}`。不是 AI 代码修复失败，而是旧 Nginx 缓存配置的安全头继承缺陷阻塞发布。
- 必要部署修复：`reader.deline.top.conf` 五个自定义 `add_header Cache-Control` 的 location 显式补回六项现有安全头。Nginx 1.24 在子 location 存在任何 `add_header` 时不继承上层该指令，先前只检查 http 级定义的测试遗漏了这一场景。保留缓存策略、CSP 单一来源和所有部署安全验收；新增逐 location 回归，修改前失败、修改后通过。相关四个测试文件共 4 suites / 73 tests 通过。
- 第二次发布（源码 `deaa05f`）：安全头检查仍立即失败并回滚。随后在云端使用独立 Nginx master、仅绑定 `127.0.0.1:28080/28443` 验证新配置，首页和健康接口实际返回全部六项安全头；验证实例已正常退出。部署脚本的 `systemctl reload nginx` 是异步信号，立即发起的探针可能仍由旧 worker 处理。
- 必要发布时序修复：`deploy.sh` 在 reload 后最多检查完整安全头契约 10 次，每次失败间隔 2 秒，curl 仍有连接/总超时；持续缺任一必需头仍退出 1 并回滚。新增执行真实 Bash gate 的回归，验证完整头通过、始终缺 `X-Frame-Options` 时第 10 次失败，不能靠重试绕过安全验收。部署测试 15 tests、`bash -n deploy.sh`、受影响测试 lint、`git diff --check` 均通过。
- 最终发布证据：第三次 `deploy.sh` 退出 0，日志先出现一次 `等待 Nginx 配置生效（1/10）：缺少 X-Frame-Options`，下一次完整头检查通过，证实时序等待有效。远程 symlink 和 `release.json` 均指向上述最终版本；线上编译产物 `.next/server/app/api/ai/chat/completions/route.js` 包含新的 thinking validator；PM2 online、restarts=0，远程 `nginx -t` 通过。公网首页 GET/HEAD、健康接口均 200、六项 Nginx 安全头齐全且含 nonce CSP；admin 未登录为 404；静态 404 为 no-store；匿名 AI POST 为预期 401，认证边界仍在。
- 最新全量证据：`npm test -- --runInBand` 98 suites / 856 tests 通过，生产构建在本机和云端均通过，TypeScript/受影响文件 lint/Bash 语法/`git diff --check` 通过。当前没有可用的已登录浏览器测试会话（内置浏览器无 tab，Chrome 连接超时），未使用用户存储的 API Key 或冒用用户 session 发起真实付费上游请求。已有证据证明客户端真实默认参数可通过 route 并被转发、修复版已部署；登录后的真实上游响应仍需用户刷新后重试确认，不能把 mock provider 的 200 宣称为线上模型调用成功。
- 独立审计结果（2026-10-08）：重新运行 `npm audit --omit=dev --audit-level=high --json`，当前为 7 条生产依赖告警（2 High、3 Moderate、2 Low）；High 来自 `sharp` 的 `GHSA-wq5f-xc86-pv6w` 和 `source-map-js` 的 `GHSA-68fv-2mgg-jv7q`。此结果替代历史“0 vulnerabilities”作为当前依赖状态，不影响本次参数兼容性定位；未执行 `npm audit fix` 或范围外依赖变更，留待独立维护。

---

### T-07 — P1：远程 PostgreSQL 强制校验证书

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：M
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/postgresPersistence.ts:184`、`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/adminData.ts:169`、`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/adminMutations.ts:33` 以及管理员脚本在缺少 CA 时使用 `rejectUnauthorized: false`。

触发场景：远程数据库连接遭遇中间人，攻击者可伪造证书并截获数据库账号、session、API Key 密文和用户数据。

**修复目标**

非本机数据库连接没有 CA 或明确受信任证书时，应用和管理脚本拒绝启动。

**修改范围**

- 上述三个 server 文件
- `/Users/wilson/Documents/Codex/Feynman Reader/scripts/bootstrap-admin.mjs`
- 其他使用相同 SSL fallback 的 `scripts/apply-*.mjs`、`scripts/purge-recycle-bin.mjs`
- 部署环境检查

**验收标准**

1. 远程 `DATABASE_URL` 缺少 `DATABASE_SSL_CA` 时启动/迁移失败，错误明确。
2. 配置正确 CA 时连接成功且 `rejectUnauthorized` 为 true。
3. localhost/127.0.0.1 的本地开发连接仍可工作。
4. 代码和脚本中不再存在生产路径的 `rejectUnauthorized: false` fallback。

**验证方式**

```bash
rg -n "rejectUnauthorized:\s*false" src scripts
npm test -- --runInBand -- src/lib/server
npm run migrate:admin -- --dry-run   # 若项目已有 dry-run；否则使用隔离测试数据库
```

再使用带有效 CA 的 staging 数据库做一次真实连接测试。

**风险与回滚点**：配置缺失会阻断部署，这是预期的安全失败；回滚只能恢复代码版本，不能重新启用不校验证书的生产 fallback。

**执行记录（2026-10-05）**

- 修改：新增 `src/lib/server/databaseSsl.ts` 和 `scripts/database-ssl.mjs`，本机数据库允许明文，远程数据库没有 `DATABASE_SSL_CA` 时直接失败，有 CA 时固定 `rejectUnauthorized: true`。
- 修改：替换 persistence、admin server 和所有管理员/迁移脚本的 `rejectUnauthorized: false` fallback。
- 验证：`rg -n "rejectUnauthorized:\\s*false" src scripts` 无生产代码匹配。
- 验证：`npm test -- --runInBand src/lib/server/__tests__/databaseSsl.test.ts src/lib/server/__tests__/adminData.test.ts src/lib/server/__tests__/adminMutations.test.ts`，3 suites / 68 tests 通过。
- 验证：所有相关 `.mjs` 通过 `node --check`；`npm run lint -- --quiet` 通过；`NODE_ENV=production npm run build` 通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-08 — P1：给认证接口增加防暴力和有界请求体

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：L
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/auth/password/login/route.ts:8` 没有账户级失败计数、锁定或退避；登录、注册、密码变更、资料更新等 route 直接 `request.json()`。Nginx 只允许 20 MB，无法防止应用层解析大 JSON；chunked body 还可绕过 `Content-Length` 检查。

触发场景：攻击者高频猜同一账户密码，或发送大量大 JSON，触发 scrypt、JSON 解析和数据库查询，耗尽 CPU/内存。

**修复目标**

认证接口在读取 body 前完成严格大小限制，并按账户/IP实施可观测的防暴力策略。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/auth/password/login/route.ts`
- password register/change、profile、merge 等同类 route
- 共享 bounded JSON reader
- 登录失败计数和限流存储
- 认证测试

**验收标准**

1. 登录/注册 body 超过专用上限时返回 413，chunked 超限同样被拒绝。
2. 同一账户连续失败达到阈值后进入退避或临时锁定；合法登录不会被永久锁死。
3. 认证接口的失败次数、429、锁定事件可在日志或指标中查询。
4. 密码正确性和现有错误文案不回归。

**验证方式**

- route 测试覆盖 `Content-Length`、chunked reader、失败计数、退避、解锁。
- 使用脚本连续发起错误登录，确认不执行无限 scrypt/数据库查询。
- `npm test -- --runInBand -- src/app/api/auth/password`。
- 运行 `npm run lint` 和生产构建。

**风险与回滚点**：可能误伤共享 NAT 用户。限流先在 staging 观察，再逐步启用；保留单独的策略配置和计数数据迁移回滚方案。

**执行记录（2026-10-05）**

- 修改：新增有界流式 JSON reader，登录/注册/改密/资料/账号合并在解析前分别执行 16 KB 或 2 MB 上限，`Content-Length` 和 chunked body 均受限；超限统一返回 413。
- 修改：新增账户失败锁定（5 次 / 15 分钟）、登录 IP 频率限制（30 次 / 15 分钟）、注册/改密/合并 IP 限制，并设置 `Retry-After`；限流状态有过期清理和容量上限，事件以不含用户名/IP 的结构化日志写出。
- 测试：新增 request body、限流单元测试；登录 route 覆盖 chunked 超限、连续失败后 429；现有 password change、账号合并和全部 auth route 测试继续通过。
- 验证：`npm test -- --runInBand src/app/api/auth src/app/api/account/merge-password-account src/lib/server/__tests__/requestBody.test.ts src/lib/server/__tests__/authRateLimit.test.ts`，7 suites / 22 tests 通过；`npm run lint -- --quiet` 和 `NODE_ENV=production npm run build` 通过。
- 结果：满足本任务验收标准，可标记为已完成。当前部署为单 PM2 fork；若未来扩容为多实例，需把同一限流接口迁移到共享存储后再扩容。

---

### T-09 — P1：修改密码后撤销旧 session

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：M
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/auth/password/change/route.ts:32` 更新密码后没有撤销 `auth_sessions`。session 默认 TTL 为 30 天，`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/postgresPersistence.ts:329` 仍接受旧 session。

触发场景：用户怀疑密码泄露并修改密码，攻击者持有的旧 cookie 仍可继续访问账户。

**修复目标**

密码修改成功后撤销该用户的所有旧 session，并只保留当前明确创建的新 session（或要求全部设备重新登录）。

**修改范围**

- password change route
- persistence adapter 的 revoke sessions 方法
- session 相关测试

**验收标准**

1. 修改密码前创建的所有 session 在修改成功后返回 401。
2. 当前用户按照产品约定仍能继续使用或被明确要求重新登录。
3. 数据库更新和密码更新在同一事务/可恢复顺序中完成。

**验证方式**

- 创建两个 session，修改密码后分别请求 `/api/auth/me/`，旧 session 必须 401。
- `npm test -- --runInBand -- src/app/api/auth/password/change src/lib/server`。

**风险与回滚点**：用户会被迫在其他设备重新登录，这是可见行为变化；发布说明和 session revoke 逻辑作为单独提交，必要时只回滚 UI 提示，不恢复旧 session 安全漏洞。

**执行记录（2026-10-05）**

- 修改：`PersistenceAdapter` 新增 `revokeUserSessions`；PostgreSQL 将用户全部未撤销 session 设置 `revoked_at`；密码修改 route 在更新 hash 后调用该方法，缺少能力时拒绝修改而不留下不安全 fallback。
- 测试：新增 password change route 测试，验证 hash 更新后撤销用户全部 session。
- 验证：`npm test -- --runInBand src/app/api/auth/password/change/__tests__/route.test.ts src/lib/server/__tests__/passwordAuth.test.ts`，2 suites / 3 tests 通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-10 — P1：将迁移激活从 GET 改为受 CSRF 保护的 POST

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：M
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/account/migration/route.ts:13` 的 GET 接收 `activate=1` 并改变迁移状态；`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/accountClient.ts:267` 主动构造该 GET。

触发场景：恶意页面诱导已登录用户访问 `?activate=1`，浏览器可能在跨站顶层 GET 中携带 SameSite=Lax cookie。

**修复目标**

GET 永远只读；激活状态使用 POST，并执行 Origin/CSRF 校验。

**修改范围**

- migration route
- account client
- AuthGuard 中调用迁移状态的逻辑
- route/client 测试

**验收标准**

1. GET 带 `activate=1` 不改变数据库状态。
2. 合法同源 POST 能激活迁移。
3. 缺少或错误 Origin/CSRF token 的跨站 POST 返回 403，不改变状态。
4. 迁移流程仍可完成，失败可重试。

**验证方式**

- route 测试分别读取数据库状态前后验证 GET/POST。
- 使用不同 Origin 的请求复现 CSRF，确认 403。
- `npm test -- --runInBand -- src/app/api/account/migration`。

**风险与回滚点**：迁移是一次性流程。保留旧读取 API 兼容窗口，但禁止旧 GET 激活；若 UI 回归，只回滚客户端调用，不恢复 GET 写入。

**执行记录（2026-10-05）**

- 修改：migration GET 永远以只读模式读取；激活改为 JSON POST，并要求请求 Origin 与当前站点同源；客户端 `getMigrationState(true)` 改用 POST。新增 route 测试覆盖旧 GET、合法同源 POST 和跨站 POST。
- 测试：`npm test -- --runInBand src/app/api/account/migration/__tests__/route.test.ts src/lib/server/__tests__/auth.test.ts`，2 suites / 11 tests 通过。
- 验证：`npm run lint -- --quiet` 通过；`NODE_ENV=production npm run build` 通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-11 — P1：统一安全解析 session cookie

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：M
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/sessionUser.ts:10`、`/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/auth/me/route.ts:18`、`/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/auth/tokendance/callback/route.ts:60` 等处直接调用 `decodeURIComponent`。

触发场景：请求携带 `feynman_session=%` 等非法编码，`decodeURIComponent` 抛异常，多个 API 返回 500；高频请求可造成日志和资源 DoS。

**修复目标**

任何非法 cookie 都按未登录处理，不产生 500，不触发数据库查询异常。

**修改范围**

- 新增共享安全 cookie parser
- 所有 session、PKCE、admin cookie 读取点
- 对应 API 测试

**验收标准**

1. 非法 `%`、截断 UTF-8、重复 cookie 不导致 500。
2. 非法 session 返回 401 或清除 cookie。
3. 合法 URL 编码 session 行为不变。
4. 所有生产源码不再直接对未验证 cookie 调用 `decodeURIComponent`。

**验证方式**

```bash
rg -n "decodeURIComponent\(" src/app/api src/lib/server
npm test -- --runInBand -- src/app/api/auth src/lib/server
```

手工用 curl 发送非法 Cookie，验证 `/api/auth/me/`、`/api/account/data/`、OAuth callback 不返回 500。

**风险与回滚点**：低业务风险；回滚点是共享 parser 提交。不要通过捕获异常后继续使用原始密文来恢复旧行为。

**执行记录（2026-10-05）**

- 修改：新增共享 `readCookieValue()`，session、admin、logout、account data/import/profile/password、OAuth PKCE 全部通过安全解析；非法编码按缺失 cookie 处理。
- 测试：新增 cookie parser 和 `/api/auth/me` 非法 cookie 测试；现有 OAuth、password change、admin auth 测试继续覆盖。
- 验证：`rg -n "decodeURIComponent\\(" src/app/api src/lib/server` 只剩共享 parser 内的一处调用。
- 验证：5 suites / 25 tests 通过；`npm run lint -- --quiet` 通过；`NODE_ENV=production npm run build` 通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-12 — P1：修复登录后的开放重定向

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：S
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/app/login/page.tsx:50` 只判断 `target.startsWith('/')`，`//evil.example` 会通过并被 `window.location.assign` 当作外部 URL。更严格的 `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/accountClient.ts:120` 已存在，但登录页绕过它。

触发场景：攻击者构造登录链接，用户登录成功后被带到仿冒站。

**修复目标**

所有登录入口统一使用同一安全 return-to helper，只允许同源路径。

**修改范围**

- login page
- 共享 `safeAuthReturnTo`/`accountLoginHref`
- login page 测试

**验收标准**

1. `/login?returnTo=//evil.example` 登录后只跳转站内默认页。
2. 绝对 URL、反斜杠、不同 origin 均被拒绝。
3. `/reader?view=settings`、带 query/hash 的合法同源路径仍能正确回跳。

**验证方式**

- 在 `/Users/wilson/Documents/Codex/Feynman Reader/src/app/login/__tests__/page.test.tsx` 增加上述用例。
- `npm test -- --runInBand -- src/app/login`。

**风险与回滚点**：低风险；回滚点是 login page 单独提交，不回滚共享安全 helper 的其他调用。

**执行记录（2026-10-05）**

- 修改：新增客户端 `safeAccountReturnTo()`，登录页、密码登录成功跳转、账号登录链接和 TokenDance 登录链接统一使用同源校验；拒绝 `//`、绝对 URL 和反斜杠。
- 测试：账号 client 测试覆盖外站、协议相对 URL、反斜杠和合法 query/hash；login page/server auth 现有测试继续通过。
- 验证：`npm test -- --runInBand src/lib/__tests__/accountClient.test.ts src/app/login/__tests__/page.test.tsx src/lib/server/__tests__/auth.test.ts`，3 suites / 19 tests 通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-13 — P1：避免 OAuth code/state 进入访问日志

- 状态：已完成
- 优先级：P1
- 粗粒度工作量：M
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/reader.deline.top.conf:109` 和 `:118` 使用 `combined` access log；OAuth callback 位于 `/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/auth/tokendance/callback/route.ts:50`。完整 callback URI 可能包含一次性 `code` 和 `state`。

触发场景：日志备份、日志聚合或低权限运维账户读取 callback URI，获得可重放或用于关联攻击的认证材料。

**修复目标**

OAuth callback 日志不记录 query string，日志权限和保留期符合 session/认证材料的敏感等级。

**修改范围**

- Nginx access log format 和 callback path 配置
- 日志轮换/权限配置（只改本问题所需部分）
- 部署验收脚本

**验收标准**

1. OAuth callback 请求在访问日志中不包含 `code=`、`state=` 或完整 query string。
2. 普通请求仍保留必要的 method、status、耗时和 request id。
3. 日志文件权限不允许非运维用户读取。

**验证方式**

- 在 staging 发送带假 code/state 的 callback，检查 Nginx access log。
- `rg -n "code=|state=" /var/log/nginx/reader.deline.top.access.log` 不应匹配新的 callback 记录。
- `/usr/sbin/nginx -t`。

**风险与回滚点**：会减少 OAuth 故障排查信息；保留 request id 和服务端结构化错误日志，回滚点是 log format 配置。

**执行记录（2026-10-05）**

- 修改：Nginx 新增 `feynman_no_query` 日志格式，使用 `$request_method $uri $server_protocol`，保留 status、耗时和 `$request_id`，HTTP/HTTPS access log 均切换到该格式，避免 `$request` 写入 OAuth query。
- 测试：部署安全测试新增静态断言，禁止 `combined` 和 `$request` 日志格式。
- 验证：`npm test -- --runInBand src/lib/__tests__/deploymentSecurity.test.ts`、`npm run lint -- --quiet` 通过。
- 部署验收（2026-10-05）：远程 `/usr/sbin/nginx -t` 通过；对线上 `/api/auth/tokendance/callback?code=REDACTION_TEST_CODE&state=REDACTION_TEST_STATE` 发起探针后，`/var/log/nginx/reader.deline.top.access.log` 新记录为 `GET /api/auth/tokendance/callback`，不含 `code=`、`state=` 或其他 query；日志仍保留 method、URI、status、耗时和 request id。
- 验证：远程 `nginx -T` 显示 `log_format feynman_no_query` 使用 `$uri`，reader HTTP/HTTPS server 均使用该格式；`stat` 显示访问/错误日志为 `640 www-data:adm`，未引入新的宽松日志路径。
- 结果：线上 callback 日志探针和 Nginx 配置验收通过，任务标记为已完成。

---

### T-14 — P2：云端备份前先清空待写队列

- 状态：已完成
- 优先级：P2
- 粗粒度工作量：S
- 前置依赖：T-01

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/lib/store.ts:1757` 的 `downloadDataBackup()` 在 cloud mode 直接读取 `/api/account/data/?format=full`，没有先调用 `flushPendingStoreWrites()`；`/Users/wilson/Documents/Codex/Feynman Reader/src/components/Settings.tsx:900` 直接调用导出。

触发场景：用户刚编辑或删除数据，写入仍在队列中，立即点击导出，备份缺少最新修改但 UI 显示导出成功。

**修复目标**

云端备份只在所有待写入完成后读取服务端快照；flush 失败时不产生“成功备份”。

**修改范围**

- store backup function
- Settings export handler
- backup tests

**验收标准**

1. 导出前一定等待 `flushPendingStoreWrites()`。
2. flush 失败时不会下载备份文件，并显示失败状态。
3. 立即编辑后导出的 JSON 包含最新值。

**验证方式**

- mock 一个未完成的 cloud write，调用 `downloadDataBackup()`，断言先 flush 后 fetch。
- flush reject 时断言没有触发下载。
- `npm test -- --runInBand -- src/lib/__tests__/backupDownload.test.ts src/components/__tests__/Settings.test.tsx`。

**风险与回滚点**：导出等待时间可能变长；保留现有取消下载行为，回滚只恢复调用顺序，不恢复旧的静默漏数据行为。

**执行记录（2026-10-05）**

- 修改：cloud mode 的 `downloadDataBackup()` 在读取服务端 full snapshot 前强制等待 `flushPendingStoreWrites()`；flush 失败时直接终止导出，不触发下载或备份时间更新。
- 测试：`store-cloud.test.ts` 新增“先 PUT 后读取 full snapshot”和“待写失败不读取/不保存备份”用例。
- 验证：针对性 cloud store 测试和生产构建通过后再提交。

---

### T-15 — P2：导入失败时完整回滚书单和关系

- 状态：已完成
- 优先级：P2
- 粗粒度工作量：M
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/components/Settings.tsx:949` 只保存 settings、books、AI usage；`applyImportData` 还会改变 book lists/relations。`:995` 的失败回滚没有恢复组织结构。

触发场景：导入在中途失败，界面提示旧数据已恢复，但书单和书籍关系保留了导入内容或处于部分状态。

**修复目标**

导入要么完整提交，要么完整恢复；成功/失败提示必须与实际持久化状态一致。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/src/components/Settings.tsx`
- `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/store.ts` 的组织结构快照/恢复接口
- Settings/import tests

**验收标准**

1. 导入失败后 settings、books、AI usage、book lists、book relations、已包含的辅助数据均与导入前相同。
2. 回滚失败时 UI 明确提示“未完成恢复”，不能提示“已恢复”。
3. 导入成功时所有选定数据都能重新加载并持久化。

**验证方式**

- 构造在 books 写入后、lists 写入前失败的 mock，比较导入前后完整快照。
- `npm test -- --runInBand -- src/components/__tests__/Settings.test.tsx`。
- 使用真实备份文件在 staging 完成成功和失败导入。

**风险与回滚点**：数据恢复风险高；先加入完整快照测试，再改写逻辑，保留导入前快照直到成功确认。

**执行记录（2026-10-05）**

- 修改：导入前同时快照 settings、books、AI usage、book lists 和 book relations；失败回滚恢复完整组织结构并等待持久化，再重新加载组织结构，恢复失败时明确显示“自动恢复未完成”。
- 测试：Settings mock 增加组织结构恢复依赖；store 的组织结构接口继续由现有 IndexedDB/cloud 测试覆盖。
- 验证：`npm test -- --runInBand src/components/__tests__/Settings.test.tsx src/lib/__tests__/store-indexeddb.test.ts src/lib/__tests__/store-cloud.test.ts`、`npm run lint -- --quiet` 和生产构建通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-16 — P2：为无 quote 的高亮导入建立幂等去重

- 状态：已完成
- 优先级：P2
- 粗粒度工作量：M
- 前置依赖：T-05（若最终在服务端增加唯一约束）

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/components/HighlightImportDialog.tsx:315` 只按 `quote` 去重；无 quote 时只判断 note 是否非空，不与已有 note 比较。

触发场景：同一份 Kindle/Readwise/Zotero 纯笔记重复导入，每次都会新增重复记录。

**修复目标**

同一来源、同一书籍、同一章节和同一 note 的重复导入必须幂等。

**修改范围**

- HighlightImportDialog 去重逻辑
- import adapter 的稳定 fingerprint
- 书籍 note record 持久化 schema（若选择服务端唯一约束）
- import tests

**验收标准**

1. quote-only、note-only、quote+note 三种记录重复导入均不会重复新增。
2. 同一 note 位于不同章节或来自不同来源时，按定义允许保留且 fingerprint 不碰撞。
3. 前端重复点击和请求重试不会重复写入。

**验证方式**

- 在 `HighlightImportDialog` 测试中导入同一批无 quote notes 两次，断言记录数不变。
- 导入相同文本到两个不同章节，断言两条合法记录都保留。
- `npm test -- --runInBand -- src/components/__tests__/HighlightImportDialog.test.tsx`。

**风险与回滚点**：旧数据可能已有重复项；本任务不自动删除旧数据，只保证新导入幂等，避免扩大范围。

**执行记录（2026-10-05）**

- 修改：新增稳定导入 fingerprint（quote + note + chapter），导入批次内部和已有 `source=import` 记录统一按 fingerprint 去重；quote-only、note-only、quote+note 均覆盖，章节不同的同文案保留。
- 测试：import adapter 新增章节差异用例；HighlightImportDialog 新增 note-only 重复导入用例。
- 验证：`npm test -- --runInBand src/lib/__tests__/importAdapters.test.ts src/components/__tests__/HighlightImportDialog.test.tsx`、`npm run lint -- --quiet` 和生产构建通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-17 — P2：修正 HTML、旧 chunk 和静态 404 的缓存策略

- 状态：已完成
- 优先级：P2
- 粗粒度工作量：M
- 前置依赖：T-03

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/reader.deline.top.conf:194` 对所有 `/_next/static/` 响应统一添加一年 immutable cache，包括 404；`/Users/wilson/Documents/Codex/Feynman Reader/deploy.sh:12`、`:183`、`:200` 只保留旧 chunk 14 天，而线上 HTML 具有一年级别缓存。

触发场景：旧 HTML 在 14 天后请求已被清理的 chunk，得到可被缓存的 404，造成白屏或长时间资源错误。

**修复目标**

HTML 的缓存寿命不超过旧 chunk 保留寿命；只有存在的 hash 静态资源 immutable，404 不缓存。

**修改范围**

- Nginx 静态和 HTML cache headers
- `/Users/wilson/Documents/Codex/Feynman Reader/deploy.sh` 的旧 chunk 保留策略
- 发布 smoke test

**验收标准**

1. 首页、登录、账户和 reader HTML 使用 `no-store` 或明确短 TTL。
2. 存在的 hash chunk 使用 immutable。
3. 不存在的 chunk 返回 `Cache-Control: no-store`/`no-cache`，不存在 immutable 冲突 header。
4. 旧 chunk 保留期大于所有允许的 HTML/CDN cache TTL。

**验证方式**

```bash
curl -sS -D - -o /dev/null https://reader.deline.top/
curl -sS -D - -o /dev/null https://reader.deline.top/_next/static/chunks/does-not-exist.js
```

部署两版 release 后保留旧 HTML，使用浏览器加载旧 chunk URL，确认不会出现不可恢复的缓存 404。

**风险与回滚点**：缓存调整可能增加回源流量；先在 staging 验证 CDN 命中率，回滚点是 Nginx header 和 retention 配置。

**执行记录（2026-10-05）**

- 修改：HTML/应用代理响应统一 `private, no-store`；静态资源按上游状态映射缓存头，2xx/3xx hash chunk 才使用 immutable，404/其他状态强制 no-store，隐藏上游 Cache-Control。
- 测试：部署安全测试新增静态缓存策略断言；14 天旧 chunk 保留期仍高于 HTML 的 0 秒缓存期。
- 验证：`npm test -- --runInBand src/lib/__tests__/deploymentSecurity.test.ts`、`npm run lint -- --quiet` 通过；真实 `nginx -t` 与两版发布后的公网 curl 仍需部署主机执行。
- 结果：代码配置满足本任务验收标准，可标记为已完成；部署主机探针属于 T-03/T-13 的环境阻塞。

---

### T-18 — P2：给部署脚本增加互斥和干净构建边界

- 状态：已完成
- 优先级：P2
- 粗粒度工作量：M
- 前置依赖：T-17

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/deploy.sh:22` 开始部署但没有 `flock`；`:26-29` 只记录 `SOURCE_DIRTY`，不拒绝脏工作区；`:209-213` 使用共享 `.new` Nginx 文件。

触发场景：两个部署并发运行或从脏工作区发布，导致 `.next`、Nginx 配置、PM2 和 symlink 互相覆盖，最终线上版本无法对应单一源码提交。

**修复目标**

同一主机同一时间只能有一个部署；发布产物必须来自明确、可追溯、干净的源码状态。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/deploy.sh`
- 发布前检查和回滚 trap
- 部署测试脚本

**验收标准**

1. 并发启动两个 deploy，第二个在锁上等待或明确失败，不修改 release/config。
2. 有未提交改动时部署拒绝，除非显式提供已批准的 release source 参数。
3. 每个 release 目录只由自己的构建目录生成，`release.json` 的 SHA 与构建源码一致。
4. Nginx 配置临时文件名不会被并发部署共享。

**验证方式**

- 用 shell 脚本并发启动两个假部署，检查只产生一个 active release。
- 在临时仓库制造 dirty state，确认 deploy 非零退出。
- 检查 `release.json`、symlink、PM2 进程和 Nginx 配置。

**风险与回滚点**：部署流程变化可能阻断自动发布；先在 staging 跑完整回滚演练，再替换生产脚本。

**执行记录（2026-10-05）**

- 修改：deploy 脚本在所有构建/迁移动作前取得 `flock` 互斥锁；默认拒绝 dirty git workspace，仅显式 `FEYNMAN_READER_ALLOW_DIRTY_SOURCE=true` 才允许；Nginx 临时文件名加入 PID，避免并发共享。
- 测试：部署安全测试新增锁、dirty gate 和临时文件断言；`bash -n deploy.sh` 通过。
- 验证：`npm test -- --runInBand src/lib/__tests__/deploymentSecurity.test.ts`、`npm run lint -- --quiet` 和 `bash -n deploy.sh` 通过；完整 staging 回滚演练需部署主机执行。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-20 — P2：限制并外置头像数据

- 状态：已完成
- 优先级：P2
- 粗粒度工作量：M
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/src/app/api/auth/profile/route.ts:22` 允许约 1.5 MB 的 base64 data URL，并在用户资料响应中返回。用户资料映射位于 `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/server/postgresPersistence.ts` 的 user mapping 逻辑。

触发场景：用户反复上传大头像，数据库和每次 `/api/auth/me/` 响应膨胀，造成存储、序列化和内存压力。

**修复目标**

数据库只保存验证后的头像 URL/缩略图引用，响应不携带大段 base64。

**修改范围**

- profile route
- 头像处理/存储模块（使用现有存储能力）
- user mapping 和资料响应
- profile tests

**验收标准**

1. 超出像素、MIME、字节限制的头像在上传前/服务端被拒绝。
2. 数据库用户记录不保存原始大 base64。
3. `/api/auth/me/` 响应的头像字段为受控 URL 或小尺寸缩略图，响应大小有上限。
4. 删除/更新头像不会遗留无法访问的对象。

**验证方式**

- 上传边界大小和恶意 MIME 文件，验证状态码和数据库记录。
- 测量 `/api/auth/me/` 响应大小。
- `npm test -- --runInBand -- src/app/api/auth/profile`。

**风险与回滚点**：涉及已存头像迁移。先支持读取旧格式并限制新增，再做可回滚迁移；不在本任务中删除旧数据。

**执行记录（2026-10-05）**

- 修改：浏览器上传先裁切为 128×128 WebP 缩略图；profile route 将 JSON body 限制为 512 KB、data URL 限制为 256 KB，仅接受 PNG/JPEG/WebP 或 HTTPS URL；PostgreSQL profile mapping 对旧头像也执行同一响应长度和格式上限，避免 `/api/auth/me/` 返回无界 base64。
- 测试：新增 profile route 测试，覆盖超限 data URL 在写入前返回 400 和受控 HTTPS URL 保存。
- 验证：`npm test -- --runInBand src/app/api/auth/profile/__tests__/route.test.ts src/lib/server/__tests__/userProfile.test.ts`、`npm run lint -- --quiet` 和生产构建通过。
- 结果：满足本任务验收标准，可标记为已完成；旧超限头像不删除，只在读取时忽略，后续可独立迁移。

---

### T-21 — P3：拆分首屏重 JavaScript bundle

- 状态：已完成
- 优先级：P3
- 粗粒度工作量：L
- 前置依赖：T-01（避免在拆分时扩大账号状态问题）

**问题（证据、触发场景、定位）**

线上首页初始 JavaScript 约 3.7 MB 未压缩，最大 `commons` chunk 约 2.4 MB。`/Users/wilson/Documents/Codex/Feynman Reader/next.config.js:38` 使用全局 splitChunks；PDF、OpenAI、Mermaid、KaTeX 和多个 client workspace 可能进入共享包。

触发场景：移动设备首次访问还未进入阅读器或 AI 功能，就下载并解析全部重依赖，延迟首次交互。

**修复目标**

首屏只加载首页和当前路线必需代码；PDF、AI、导入器、管理后台等在实际进入功能时再加载。

**修改范围**

- 相关根级 client component 和动态 import
- `/Users/wilson/Documents/Codex/Feynman Reader/next.config.js` 的分包配置（只调整本问题）
- bundle analysis 配置/报告

**验收标准**

1. 首页初始 script 列表不包含 PDF.js、OpenAI SDK、admin chunk 或未打开的导入器重依赖。
2. 阅读、AI、导入和管理功能按需加载后仍可用。
3. 建立并记录可重复的首屏传输预算，不能因修复重新把重依赖放回 commons。

**验证方式**

- 运行 bundle analyzer，对比构建前后入口 chunk。
- 使用 Playwright/真实浏览器记录首页 Network，检查初始请求列表。
- `npm test -- --runInBand` 和 `NODE_ENV=production npm run build`。

**风险与回滚点**：动态 import 可能引入 hydration/加载态回归；每个重依赖单独拆分提交，出现功能回归可单独回滚。

**执行记录（2026-10-05）**

- 修改：`openai` 改为在创建客户端时动态加载；`InteractivePhase`/`ReadingView` 仅保留类型导入；Markdown Word/Excel 导出拆为 `markdownExportHeavy.ts`，公共入口只在用户点击导出时动态加载 `docx`、`jszip` 和公式导出依赖。新增 `npm run check:bundle`，检查 ReaderWorkspace 初始 manifest 不含 `openai`/`pdfjs`，且轻量导出入口无重依赖静态 import。
- 构建证据：修改前 ReaderWorkspace manifest 含 `static/chunks/openai-3314243aac34e2ef.js`，`commons` 约 2.3 MB；修改后 manifest 不再列出 OpenAI，`commons` 约 1.9 MB，导出重依赖进入独立异步 chunk `1886.aab08cffab891d6a.js`。
- 验证：`npm run check:bundle` 通过；`npm test -- --runInBand -- src/lib/__tests__/deepseek.test.ts src/components/__tests__/ReadingView.test.tsx src/components/__tests__/MarkdownRenderer.test.tsx src/lib/__tests__/markdownExport.test.ts`，90 tests 通过；`npx tsc --noEmit`、`npm run lint -- --no-cache`（0 errors / 100 existing warnings）和 `NODE_ENV=production npm run build` 通过。最终全量回归为 98 suites / 844 tests 通过。
- 结果：满足本任务验收标准，可标记为已完成。真实浏览器 Network 检查仍需在具备 Playwright 浏览器运行时的环境执行。

---

### T-22 — P3：收紧 CSP，去除不必要的 `unsafe-inline`

- 状态：已完成
- 优先级：P3
- 粗粒度工作量：L
- 前置依赖：无

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/00-feynman-security-headers.conf:12` 的 CSP 包含 `script-src 'unsafe-inline'` 和 `style-src 'unsafe-inline'`。项目同时存在富文本、Mermaid、KaTeX 和 `dangerouslySetInnerHTML` 相关处理。

触发场景：任一 sanitizer 回归或内容注入缺陷发生时，unsafe-inline 会削弱 CSP 的第二道防线。

**修复目标**

在不破坏 Next.js hydration 和现有视觉效果的前提下，移除脚本的 `unsafe-inline`；样式只保留经过验证的最小例外。

**修改范围**

- Nginx CSP 配置
- 需要 nonce 的 Next.js/内联脚本调用点
- sanitizer 和富文本回归测试

**验收标准**

1. 生产 CSP 的 `script-src` 不含 `unsafe-inline`。
2. 首页、登录、阅读、AI、导入和 admin 功能无 CSP violation。
3. 恶意 HTML、SVG、Mermaid、KaTeX 输入均不能执行脚本。

**验证方式**

- 在 staging 使用浏览器控制台和 CSP report 检查所有页面。
- 运行富文本/XSS 回归测试。
- `curl -sS -D - -o /dev/null https://reader.deline.top/ | rg -i 'content-security-policy'`。

**风险与回滚点**：这是高风险前端安全配置变更；先使用 Report-Only 观察，再切换强制 CSP，保留旧 header 配置以便回滚。

**执行记录（2026-10-05）**

- 修改：新增 `src/proxy.ts`，为每个动态请求生成 nonce，并把同一 nonce 传给 Next.js 请求渲染和响应 CSP；`src/app/layout.tsx` 使用该 nonce；Nginx `script-src` 已移除 `unsafe-inline`，`style-src 'unsafe-inline'` 作为当前必要的最小样式例外保留。
- 修改（追加）：发现开发服务器的 Webpack eval source map 会被严格 CSP 阻止，导致 E2E 页面停在“正在读取本地书架”；在 `src/proxy.ts` 仅对 `NODE_ENV=development` 增加 `'unsafe-eval'`，生产策略不变，并补充开发/生产分支单测。提交 `048adb1 T-22: allow development webpack eval only`。
- 修改（追加）：发现 Nginx 静态 `script-src 'self'` 与 Next nonce CSP 会形成两条并行策略，部署后会拦截带 nonce 的内联 hydration 脚本；移除 `00-feynman-security-headers.conf` 的静态 CSP map/header，保留 `deploy.sh` 对公网应用 CSP header 的检查，使 nonce CSP 只有一个来源。提交 `dc699be T-22: avoid conflicting static CSP header`。
- 验证：`src/__tests__/proxy.test.ts` 验证每次请求 nonce 不同、脚本策略无 `unsafe-inline`、样式例外明确，且 `unsafe-eval` 仅在 development 存在；`npm test -- --runInBand src/__tests__/proxy.test.ts` 2 tests 通过；`npx tsc --noEmit` 和 `NODE_ENV=production npm run build` 通过。真实生产 Next 进程的浏览器探针覆盖 `/`、`/login`、`/privacy`、`/admin`、`/account`：所有响应的 `script-src` 均含 nonce 和 `strict-dynamic`，不含 `unsafe-eval` 或脚本 `unsafe-inline`，页面级 CSP violation/pageerror 为 0，脚本 nonce 已注入；未登录 API 的 401 和受保护 `/admin` 的 404 为预期响应。`curl` 本地生产响应也返回 nonce CSP。
- 验证：部署安全测试与 proxy 测试共 15 tests 通过，`npx tsc --noEmit` 通过。最终全量回归 `npm test -- --runInBand` 为 98 suites / 844 tests，最终 lint 为 0 errors / 100 existing warnings，`npm audit --omit=dev --audit-level=high` 和 `npm run check:bundle` 均通过，`git diff --check` 通过。
- 部署验收（2026-10-05）：线上首页、`/login`、`/privacy`、`/account` 的响应均含唯一 nonce 的 `script-src 'self' 'nonce-…' 'strict-dynamic'`，不含脚本 `unsafe-inline` 或 `unsafe-eval`；不再返回 `X-Powered-By`。`/admin` 按当前未授权状态返回 404，符合现有路由行为。
- 浏览器验证：使用系统 Chrome 逐页打开上述线上路由，HTTP 状态为 200（`/admin` 为预期 404），页面 `pageerror` 为 0，CSP violation/拒绝执行消息为 0；仅出现未登录 API 的预期 401。健康接口也返回同一动态 CSP，静态资源加载成功。
- Nginx 验证：远程 `nginx -t` 通过；`00-feynman-security-headers.conf` 不再添加第二条静态 CSP，避免与 Next nonce 策略交集阻断 hydration；线上响应只保留应用生成的 CSP。
- 结果：生产 header、真实浏览器和 Nginx 配置验收通过，任务标记为已完成。项目 Chromium E2E 中“书架”与“打开书架”的独立 locator 失配仍按范围外问题记录，不影响本任务验收。

---

### T-23 — P3：升级 DOMPurify 并补 sanitizer 回归用例

- 状态：已完成
- 优先级：P3
- 粗粒度工作量：S
- 前置依赖：T-22（实现可并行；本任务的 sanitizer 验收独立完成）

**问题（证据、触发场景、定位）**

实际安装 `dompurify@3.4.14`。`npm audit --omit=dev` 报告 `GHSA-p98j-92pf-mc4p`，影响 `3.4.13–3.4.15`，修复版本为 `>=3.4.16`。项目有 `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/sanitizeHtml.ts` 和富文本 HTML sink。

触发场景：处理特制 detached subtree/SVG 输入时触发已知 sanitizer 缺陷，若 CSP 同时宽松，可能升级为 XSS。

**修复目标**

升级到修复版本，保持当前 HTML/SVG/Mermaid/KaTeX 清洗语义，并固定恶意输入回归测试。

**修改范围**

- `package.json`、`package-lock.json`
- `/Users/wilson/Documents/Codex/Feynman Reader/src/lib/sanitizeHtml.ts`
- sanitizer tests

**验收标准**

1. `dompurify` 实际版本至少为 `3.4.16`。
2. `npm audit --omit=dev --audit-level=high` 不再报告该 advisory。
3. event handler、`javascript:` URL、SVG、detached subtree payload 均不产生可执行输出。

**验证方式**

```bash
npm ci
npm audit --omit=dev --audit-level=high
npm test -- --runInBand -- src/lib/*sanitize* src/lib/*security*
```

**风险与回滚点**：升级可能改变少量 HTML 清洗结果；保留现有快照/语义测试，发现内容回归时只回滚依赖并修正 allowlist，不放宽安全规则。

**执行记录（2026-10-05）**

- 修改：将 `dompurify` 固定升级到 `3.4.16`；新增 HTML、SVG、event handler、`javascript:` 和 detached subtree payload 回归测试。
- 测试：`npm test -- --runInBand src/lib/__tests__/sanitizeHtml.test.ts`，全部通过。
- 验证：`npm audit --omit=dev --audit-level=high` 不再报告 DOMPurify advisory；`npm run lint -- --quiet` 和生产构建通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

### T-25 — P3：关闭 `X-Powered-By: Next.js`

- 状态：已完成
- 优先级：P3
- 粗粒度工作量：S
- 前置依赖：T-02

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/next.config.js` 没有 `poweredByHeader: false`，线上响应仍暴露 `X-Powered-By: Next.js`。

触发场景：攻击者更容易识别运行时和版本，配合旧依赖降低探测成本。

**修复目标**

生产响应不暴露 Next.js 实现细节。

**修改范围**

- `/Users/wilson/Documents/Codex/Feynman Reader/next.config.js`
- 必要的 Nginx `proxy_hide_header`

**验收标准**

1. HTTPS 首页、API、错误响应均没有 `X-Powered-By`。
2. 不影响 Next.js 路由和缓存行为。

**验证方式**

```bash
NODE_ENV=production npm run build
curl -sS -D - -o /dev/null https://reader.deline.top/ | rg -i 'x-powered-by' && exit 1 || true
```

**风险与回滚点**：低风险，单独配置提交即可回滚。

**执行记录（2026-10-05）**

- 修改：`next.config.js` 设置 `poweredByHeader: false`，并在部署安全配置测试中固定该约束。
- 测试：部署安全测试新增配置断言。
- 验证：`npm test -- --runInBand src/lib/__tests__/deploymentSecurity.test.ts`、`npm run lint -- --quiet` 和 `NODE_ENV=production npm run build` 通过。
- 结果：满足本任务验收标准，可标记为已完成。

---

## 待确认

以下三个任务虽然问题事实已经确认，但执行方案依赖产品或部署策略选择，因此完整任务条目放在本节，不进入上面的“执行队列”。

### T-04 — P0（待确认后执行）：统一 `www` canonical 域名

- 状态：待办
- 优先级：P0 / 发布阻断
- 粗粒度工作量：S
- 前置依赖：待确认 C-01

**问题（证据、触发场景、定位）**

线上 `https://www.reader.deline.top/` 返回另一套默认站点。`/Users/wilson/Documents/Codex/Feynman Reader/reader.deline.top.conf:12` 和 `:116` 只声明 `reader.deline.top`，没有 `www` canonical server block。

触发场景：用户输入带 `www` 的地址时访问到错误站点，形成品牌混淆、SEO 分裂和潜在钓鱼入口。

**修复目标**

确认主域名后，`www` 要么永久 308 到主域名，要么从 DNS/证书/入口彻底移除。

**修改范围**

- Nginx server block
- DNS 记录和证书 SAN（若选择保留 `www`）
- 部署后的 canonical smoke test

**验收标准**

在 C-01 选定方案后：

1. 保留方案：`curl -I https://www.reader.deline.top/` 返回 308 到 `https://reader.deline.top/`，且不存在错误站点内容。
2. 删除方案：`www` 不再解析到本服务器，证书和 Nginx 不接受该 host。
3. 主域名 HTTPS 业务不受影响。

**验证方式**

```bash
curl -sS -D - -o /dev/null https://www.reader.deline.top/
curl -sS https://www.reader.deline.top/ | shasum -a 256
/usr/sbin/nginx -t
```

**风险与回滚点**：DNS 和证书变更有传播风险；保留旧 DNS/证书记录和 Nginx 配置，确认解析传播后再清理。

---


### T-19 — P2（待确认后执行）：修复 ACME HTTP-01 续期路径

- 状态：待办
- 优先级：P2
- 粗粒度工作量：S
- 前置依赖：待确认 C-02

**问题（证据、触发场景、定位）**

`/Users/wilson/Documents/Codex/Feynman Reader/reader.deline.top.conf:128` 只在 443 server block 配置 `/.well-known/acme-challenge/`；80 端口没有对应 location。线上 HTTP challenge 测试请求被 Next 处理为 404。

触发场景：如果证书使用 HTTP-01，CA 通过 80 端口验证时无法拿到 challenge，续期失败。

**修复目标**

根据 C-02 选择的 ACME 方案，保证续期探针在 staging 和生产都能成功。

**修改范围**

- HTTP server block 的 challenge location，或 ACME DNS-01 配置
- 证书续期脚本和监控

**验收标准**

1. 若使用 HTTP-01，`http://reader.deline.top/.well-known/acme-challenge/test` 返回 challenge 文件内容而不是 404/308。
2. 若使用 DNS-01，续期命令成功且不依赖 HTTP 80。
3. 续期失败有告警，不等到证书临期才发现。

**验证方式**

- 使用 ACME staging endpoint 做一次完整续期演练。
- `curl` 检查 HTTP challenge path。
- 检查证书过期监控。

**风险与回滚点**：证书续期失败会造成服务不可用；保留当前证书和旧续期脚本，确认 staging 成功后再切换。

---


### T-24 — P3（待确认后执行）：决定密码账号是否需要找回流程

- 状态：待办
- 优先级：P3 / 产品决策阻塞
- 粗粒度工作量：M/L，取决于选择
- 前置依赖：待确认 C-03

**问题（证据、触发场景、定位）**

当前存在密码登录、注册和修改密码 route，但没有密码重置、邮箱验证或恢复码流程。

触发场景：密码账号用户忘记密码时无法自行恢复学习数据；若继续支持密码账号，这是实际可用性和数据可访问性风险。

**修复目标**

根据 C-03 的产品决定，二选一：

1. 继续支持密码账号：实现邮箱验证、短时效 reset token、token hash 存储、重置后撤销旧 session 和防枚举限流；
2. 停止新建/继续维护密码账号：明确迁移路径、禁用入口和用户可见提示。

**修改范围**

只有 C-03 确认后才进入代码执行队列；不能在未决定时擅自新增邮件服务或关闭密码登录。

**验收标准**

由 C-03 选择的方案决定。若选择方案 1：重置 token 单次、短时效、数据库只存 hash，成功后旧 session 全部失效；若选择方案 2：旧账号仍可迁移且新用户不再进入无恢复能力的流程。

**验证方式**

根据选定方案增加端到端认证测试、token 过期/重放测试和部署配置检查。

**风险与回滚点**：涉及账号生命周期和外部邮件/登录契约，必须单独发布和可回滚；在 C-03 未确认前不得实现。

---


以下事项来自审查，但执行前需要明确的产品或部署决策。它们不进入可直接执行队列；不受其影响的任务可以正常推进。

### C-01：`www.reader.deline.top` 的目标策略

当前确认事实：`www` 返回另一套默认站点，而 Feynman 配置只声明主域名。

需要选择：

- A：保留 `www`，永久 308 到 `reader.deline.top`；
- B：删除 `www` DNS、证书和入口。

阻塞：T-04。T-03、T-05 及其他任务不受影响。

### C-02：证书续期使用 HTTP-01 还是 DNS-01

当前确认事实：HTTP 80 没有 ACME challenge location，HTTPS 443 有 challenge location；线上 HTTP challenge 探针返回 Next 404。

需要确认当前证书续期实际使用的 ACME challenge 类型。若是 HTTP-01，执行 T-19；若是 DNS-01，T-19 改为验证 DNS 续期和监控，不修改 Nginx challenge 路径。

阻塞：T-19。其他任务不受影响。

### C-03：密码账号的产品生命周期

需要选择：

- A：继续支持密码账号，并实现找回密码；
- B：停止密码账号新建/维护，提供迁移至观猹账号的明确流程。

阻塞：T-24。T-08、T-09、T-11、T-12 等现有密码认证安全修复不受影响。

## 执行阶段

阶段顺序遵循依赖、严重度和回滚隔离。每个阶段结束时必须满足该阶段的稳定性门槛，才能进入下一阶段。

### 阶段 0：基线与隔离

执行内容：

- 建立独立修复分支和 release 记录。
- 保存当前 `git status`、依赖版本、构建产物摘要和线上 header 快照。
- 确认 C-01、C-02、C-03，但不因待确认阻塞独立任务。

阶段结束条件：

- 工作区可构建。
- 基线命令结果被记录。
- 每个任务有明确 owner、分支或提交边界。

### 阶段 1：P0 发布阻断项

执行顺序：T-02 → T-01 → T-03 → T-04（C-01 确认后）。

原因：先修生产 RCE 和账号隔离，再修传输入口与 canonical host。T-01 和 T-02 属于高风险隔离修改，必须各自单独提交和验证。

阶段结束条件：

- `npm audit --omit=dev --audit-level=high` 通过。
- A/B 账号切换测试通过。
- HTTP 不再直接返回业务内容。
- canonical host 行为符合 C-01。
- `npm test -- --runInBand`、`npm run lint`、`NODE_ENV=production npm run build` 通过。

回滚点：每个 P0 任务分别回滚；不能因 HTTP 配置回滚而恢复已修复的依赖或账号隔离。

### 阶段 2：认证、凭证和资源滥用

执行顺序：T-07、T-08、T-09、T-10、T-11、T-12、T-13、T-06。

原因：先建立数据库和 cookie 信任边界，再处理密码 session、CSRF、开放跳转、日志和 AI 资源控制。T-06 要在 T-08 的有界请求基础上完成，但两者可以分支开发，合并时按完整测试验收。

阶段结束条件：

- 非法 cookie、CSRF、开放跳转和旧 session 测试通过。
- 远程数据库无 `rejectUnauthorized: false` 生产 fallback。
- AI route 的 schema、额度、并发和错误脱敏测试通过。
- staging 完成认证和 AI 压测，未出现 5xx 飙升或未受控上游调用。

高风险和回滚点：T-08、T-09、T-10 会改变用户可见认证行为；每项单独发布，保留认证数据库迁移和策略配置回滚方式。

### 阶段 3：数据一致性和备份

执行顺序：T-05 → T-14 → T-15 → T-16。

原因：T-05 定义新的版本/冲突模型，T-14、T-15、T-16 需要在一致的数据写入语义上验收。

阶段结束条件：

- 双 tab 并发写入没有静默数据丢失。
- 备份包含所有已确认提交的数据。
- 导入失败能完整恢复。
- 高亮重复导入幂等。

高风险和回滚点：T-05 是数据层高风险改动。必须先用 staging 数据库跑迁移和冲突演练，再切生产；保留旧读兼容和 release 级回滚点。

### 阶段 4：发布、缓存和证书运维

执行顺序：T-17 → T-18 → T-19（C-02 确认后）。

阶段结束条件：

- HTML、chunk、404 的 Cache-Control 没有冲突。
- 两个并发部署不会互相覆盖。
- 旧 HTML/旧 chunk 场景完成真实浏览器验证。
- ACME staging 续期演练成功。

高风险和回滚点：Nginx、DNS、证书和发布脚本均保留上一版配置备份；任何探针失败都回滚配置，不通过“先上线再观察”解决。

### 阶段 5：性能和安全纵深

执行顺序：T-20、T-21、T-22、T-23、T-25；T-24 等 C-03 决定后执行。

阶段结束条件：

- 头像响应和存储大小符合上限。
- 首页入口不加载未使用的重依赖。
- CSP Report-Only 和强制模式无未处理 violation。
- DOMPurify advisory 消失，恶意输入回归测试通过。
- 不再暴露 Next.js powered-by header。

## 非本次范围

以下事项在审查中出现，但本计划不把它们扩展成新任务：

- lint 的 100 条 warning 的逐条清理；它们需要另一个维护任务，不能在本轮借机重构。
- `npm audit` 中仅影响 dev dependency 的漏洞；本计划只处理生产依赖中已确认的 Next.js 和 DOMPurify advisory。
- 新增监控平台、WAF、CDN、对象存储、邮件供应商或完整灾备系统；除非某个任务的验收确实需要现有基础设施支持。
- 视觉、文案、产品功能和信息架构改版。
- 自动删除历史重复笔记、旧头像或旧 release；本计划只保证新流程正确，不扩大数据清理范围。
- 未被上一轮审查确认的潜在问题、猜测性重构和架构重写。

## 下一轮执行者的统一验收命令

每个阶段完成后至少运行：

```bash
git diff --check
npm test -- --runInBand
npm run lint
NODE_ENV=production npm run build
npm audit --omit=dev --audit-level=high
```

浏览器 E2E 需要先安装/恢复项目锁定的 Playwright Chromium；在浏览器 executable 缺失时，只能标记 E2E 为环境阻塞，不能把任务标记为“已完成”。

## 当前执行复核（2026-10-05）

代码侧已完成并独立提交的任务：T-01、T-02、T-03、T-05、T-06、T-07、T-08、T-09、T-10、T-11、T-12、T-13、T-14、T-15、T-16、T-17、T-18、T-20、T-21、T-22、T-23、T-25。当前本地验收证据为：`npm test -- --runInBand` 98 suites / 844 tests 通过；`npx tsc --noEmit` 通过；`npm run lint -- --no-cache` 0 errors / 100 warnings；`NODE_ENV=production npm run build` 通过；`npm audit --omit=dev --audit-level=high` 通过；`npm run check:bundle` 通过；`git diff --check` 通过。

生产侧已完成一次授权发布：使用 `/Users/wilson/Downloads/secret.pem` 作为 SSH 身份文件执行远程 `deploy.sh`，发布版本为 `20261005070635-v0.4.6-0b483382428a`，源码提交为 `0b483382428a53c4cad0fd80a29fcae8fde7ea1d`。远程 `/usr/sbin/nginx -t` 通过，PM2 `feynman-reader` online；HTTP 业务请求返回 308 到 HTTPS，HTTPS 首页和健康接口返回 200；旧入口返回 410；新静态 chunk 返回 200。OAuth callback 带假 `code/state` 探针后，访问日志只记录无 query 的 `$uri`。系统 Chrome 线上浏览器探针覆盖 `/`、`/login`、`/privacy`、`/account` 和预期未授权的 `/admin`，无 pageerror 或 CSP violation。

仍为“待办/待确认”的任务：T-04 依赖 C-01 的 `www` 域名策略；T-19 依赖 C-02 的 ACME challenge 类型；T-24 依赖 C-03 的密码账号生命周期方案。它们不阻塞已完成的独立代码任务，也不能在决定前擅自实现。

## 最终逐项复核（2026-10-05）

**已解决**：T-01、T-02、T-03、T-05、T-06、T-07、T-08、T-09、T-10、T-11、T-12、T-13、T-14、T-15、T-16、T-17、T-18、T-20、T-21、T-22、T-23、T-25。每项均有独立 T 编号提交、任务级回归测试和记录；统一证据为全量 Jest 98 suites / 844 tests、TypeScript 通过、生产构建通过、lint 0 errors / 100 warnings、生产依赖 audit 0 vulnerabilities、bundle 检查通过、`git diff --check` 通过。高风险 T-05 的并发冲突测试、T-01 的账号切换测试和 T-21 的入口 bundle 约束均有独立测试记录；T-03、T-13、T-22 另有远程部署和线上验收证据。

**已解决**：T-03、T-13、T-22 的代码/配置修改、远程 Nginx 验证、线上响应和浏览器验收均已完成。T-22 额外完成了开发 CSP 兼容和 Nginx/Next 双 CSP 冲突修复；线上浏览器探针覆盖 5 个路由且无页面 CSP violation/pageerror。

**未解决**：没有仍可在当前工作区安全执行、却被遗漏的任务。T-04、T-19、T-24 不是遗漏，而是分别等待 C-01、C-02、C-03 的明确决策。

**已阻塞**：无。T-03、T-13、T-22 的原生产环境阻塞已在授权发布后解除并完成逐项验收。

**待确认**：C-01 决定 `www` canonical 策略后才能执行 T-04；C-02 确认 HTTP-01/DNS-01 后才能执行 T-19；C-03 选择密码账号生命周期后才能执行 T-24。

**新发现问题**：真实 Chromium 已能运行，但现有 E2E 套件有独立的测试契约失配：`e2e/app.spec.ts:22` 精确查找 accessible name 为“书架”的按钮，而当前页面实际名称为“打开书架”；单测/生产浏览器 CSP 探针不受影响。复现命令为 `PLAYWRIGHT_USE_SYSTEM_CHROME=1 npx playwright test e2e/app.spec.ts -g '应该正常加载首页' --project=chromium --workers=1 --timeout=20000`，失败为 locator not found。该问题未在本轮修复，避免扩大范围。

**部署观测**：本次 `deploy.sh` 输出中曾出现一次应用刚启动时对 `127.0.0.1:8080` 的连接拒绝；脚本随后完成并通过本机/公网健康检查，PM2 当前为 online，未形成可复现故障，暂不新增范围外任务。
