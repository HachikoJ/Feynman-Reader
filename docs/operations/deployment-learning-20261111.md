# 阅读学习优化上线记录

## 部署结果

最终版本已于北京时间 2026 年 11 月 11 日 14:42 切换正式站点，项目按既有 L2 产品的常规更新验收。站点可访问，健康检查正常。 [费曼读书助手](https://reader.deline.top/)

| 项目 | 实际值 |
| --- | --- |
| 发布目录 | `/var/www/feynman-reader-deploy/releases/20261111064211-v0.4.6-learning-d5bc1cf4cbaa` |
| 应用版本 | `0.4.6` |
| 源码基线 | `b38db46ea20bad4d9446f7a14ebcce3ec75b7bed` |
| 源码归档 SHA-256 | `d5bc1cf4cbaa3ff7e3c36e5b7de4201ae30df3bbc86d105f4fa0e0a1c8d9da94` |
| 发布标识 | `learning-optimization-2026-11-11` |
| 运行环境 | Node.js `22.23.2`，Next.js `16.4.6` |
| 线上身份与 AI 渠道 | 观猹登录，用户自行配置 TokenDance |

本次沿用现有应用版本号，以完整源码归档及其摘要标识独立部署快照。服务器 `release.json` 明确记录 `sourceDirty: true`、基线提交、归档摘要和切换时间。

## 本次功能

- 知识点练习可从笔记、原文选区、费曼实践入口开始，先写讲述，再进入独立小助手会话。
- 当前页面内保留原会话草稿，所选素材及其引用范围随练习消息保存。
- 练习弹窗手机端按钮使用双列布局，并限制为颜色过渡，覆盖中英文按钮文案的宽度压力检查。
- 微信读书官方 Key 可读取个人划线和想法，按书籍预览并导入，重复内容沿用现有去重。
- 文档导入提供目录及正文预览，保存后进入原文阅读。
- 引导、设置和 AI 入口说明用户自行配置 TokenDance 及费用承担方式，隐私政策补充微信读书数据流。

## 发布前验证

- 104 个套件、907 项单元及 DOM 回归测试通过。
- TypeScript 检查、生产构建、客户端入口 bundle 检查及 `git diff --check` 通过。
- ESLint 为 0 错误、100 条告警。
- 桌面和手机浏览器走通文档保存并阅读、原文选段练习、笔记导入后练习及独立会话预填。
- 微信读书导入交互使用合成响应验证，覆盖选书、划线与想法预览、保存和练习衔接。

## 依赖复核

上线审计发现新公告后，将 Next.js 从 `16.3.8` 更新到 `16.4.6`，DOMPurify 从 `3.4.16` 更新到 `3.4.17`，随后重新执行全部测试和构建。补丁依据为上游的框架与 HTML 净化安全公告。 [Next.js 图片优化公告](https://github.com/advisories/GHSA-2464-fhr4-w9xw)、[Next.js 缓存组件公告](https://github.com/advisories/GHSA-673q-mjm6-r5xr)、[DOMPurify 公告](https://github.com/advisories/GHSA-cg2g-xh64-v4q7)

`npm audit --omit=dev` 仍有同一 Zod 漏洞沿 `openai → zod` 传导的 2 项高危包告警，严重级别告警为 0。源码采用普通 Chat Completions 调用及 JSON 解析，Zod 数组校验入口的使用数为 0。本地文件追踪中 Zod 引用数为 0，线上 standalone 的 Zod 目录数为 0。此处保留包级审计结果及其适用范围。 [Zod 公告](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)

## 服务器及公网验收

- 在独立源码目录使用锁文件安装依赖，完成 Linux 生产构建和 bundle 检查。
- 候选版本先绑定 `127.0.0.1:18081`，首页、隐私、健康、登录渠道及匿名请求边界通过后切换正式目录。
- 公网首页、当前 JS 与 CSS、健康接口和 Service Worker 正常，安全响应头及单一 `no-store` 缓存策略通过。
- 公网客户端资源包含知识点练习、微信读书 Key 和保存并阅读的新入口文案。
- 微信读书导入接口对 GET 返回 405，对匿名 POST 返回 401，账号及管理员匿名请求返回预期拒绝状态。
- 线上实际源码摘要与本地待发布归档一致，PM2 进程为 online，旧版本静态资源仍可访问。
- 公网浏览器检查系统示例的知识点练习入口及 1440px、768px、375px 布局，隐私政策在浏览器完成渲染后可见微信读书导入说明。按钮长文案压力检查在实际线上 CSS 下替换为英文标签，检验宽度、行高及视口切换过程。

控制台出现的 `/api/auth/me/` 401 对应匿名状态探测。

## 构建期间的响应超时

最终补发版本在服务器执行 TypeScript 检查期间出现 SSH 与 HTTPS 响应超时。恢复连接时记录到服务器物理内存约 2 GB，Swap 使用约 3.6 GB，负载均值为 37.38，TypeScript 阶段耗时约 10 分钟。

构建任务结束后，SSH 与 HTTPS 恢复，最终版本完成切换。随后健康接口返回 200，公网探针和手机端布局复验通过。2 GB 生产机上的原地构建资源压力仍属于后续部署需要处理的运维问题。

## 恢复与证据

部署前数据库备份已生成并核验，大小为 5,220,185 字节，权限为 600。原发布目录及配置、环境备份均保留在服务器的受限部署目录中。

最近的应用回退点为 `/var/www/feynman-reader-deploy/releases/20261111022457-v0.4.6-learning-9965b903bda2`。此前安全补丁目录 `/var/www/feynman-reader-deploy/releases/20261022022903-v0.4.6-security-1a5b7fcd4cb4` 也保留在服务器。

源码归档、摘要、测试、审计、构建与公网验证结果位于 `output/deployment-learning-20261111/`。最终线上 `release.json` 副本为该目录的 `deployment-result-final.json`，公网探针结果为 `public-verification.json`，最终源码归档为 `source-layout-final.tar.gz`。

微信读书真实账号读取及真实 TokenDance 调用仍待在用户配置相应 Key 后联调。
