# 2026-10-22 PHP2Shell 与依赖检查记录

检查对象：本地 Feynman Reader 工作区、`https://reader.deline.top/` 及其生产服务器。检查时间为北京时间 2026-10-22 上午。源码基线为 `b38db46ea20bad4d9446f7a14ebcce3ec75b7bed`。现有公开产品属于 L2；本次检查安全风险、修复相关依赖并上线，不改动产品界面或扩展展示建设。

## PHP2Shell：本项目不涉及 PHP 运行时

依据用户指定的 [phpcheck-server 技能](https://github.com/openai/php2shell-checker/blob/main/skills/phpcheck-server/SKILL.md)，需要核实实际服务站点的 PHP-FPM / Apache / 容器版本，不能仅凭隐藏版本头判断已修复。本次未发送漏洞利用探针。

执行官方 URL 检查器得到：

```json
{"patch_status":"unknown","php_version":null,"reason":"PHP version not found","exit_code":3}
```

检查器 SHA-256：`f7e4715278822e3e0573cedc273cd065c161ee3c6f2a864693de47fcc70a36cf`。

本项目没有受 Git 跟踪的 PHP、PHTML、PHAR 或 Composer 文件。通过 `ubuntu` 登录生产服务器并核实：

- 实际站点由 Nginx 转发到 `127.0.0.1:8080` 的 Next.js / Node.js 22.23.2 服务。
- `php` 命令不存在；包清单未发现已安装的 PHP 运行包。
- 运行进程、服务单元和生效的 Nginx 配置没有 PHP-FPM、Apache 或 PHP FastCGI 上游。
- 未发现 Docker / Podman / nerdctl 命令、相关服务或常用容器存储目录。
- `/usr/sbin/phpstat-bpfcc` 等名称为 PHP 的程序是 BPF 跟踪工具，不是 PHP 解释器。

因此 PHP2Shell 的 PHP 补丁更新对本项目为 N/A；URL 检查器的 `UNKNOWN` 结果保持原样，不将“不暴露版本”当作“PHP 已修补”。检查范围不构成对服务器全部软件或未知路径的全面认证。

## 已完成的本地修复

| 依赖 | 原版本 | 修复后 | 依据 |
| --- | --- | --- | --- |
| sharp 及平台二进制 | 0.35.4 | 0.35.5 | [librsvg 安全公告](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) |
| source-map-js | 1.2.1 | 1.2.2 | [拒绝服务公告](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) |
| Mermaid 间接依赖的 KaTeX | 0.16.47 | 0.18.4 | [信任限制绕过公告](https://github.com/advisories/GHSA-238p-pmpm-9mq7) |

通过 `package.json` 的 Mermaid 定向 override 复用项目已使用的 KaTeX 0.18.4，并固定该版本，保留现有 Node.js 20.9 起的兼容范围。没有升级 Mermaid 主版本或更改渲染组件。

生产依赖审计由 7 项告警（2 高危、3 中危、2 低危）减少为 3 项中危告警，涉及同一条 `mammoth -> argparse -> sprintf-js` 依赖链，审计仍返回非零状态。`sprintf-js` 的[官方公告](https://github.com/advisories/GHSA-hp3w-g68c-fv3c)暂未给出修复版本；未按 npm 建议将 Mammoth 降级至 0.3.29。

源码检查显示 Mammoth 仅在 `bin/mammoth` 中引用 argparse，文档转换库入口不引用它。最终构建的文件追踪及 `.next/standalone/node_modules` 均不包含 mammoth、argparse 或 sprintf-js。该结论针对本次服务端构建，不等于依赖包自身已修补。

包括开发依赖的完整审计仍报告 44 项告警（38 高危、6 中危，含依赖链传播计数），涉及 brace-expansion、braces、browserslist、js-yaml、postcss-selector-parser 和 sprintf-js。此记录不声称全项目依赖审计通过；开发工具链尚待单独评估和修复，不能以生产依赖高危归零替代完整审计。

## 验证证据

- `npx tsc --noEmit`：通过。
- `npm run lint`：0 错误，100 条已有警告；未修改涉及警告的源码。
- `npm test -- --runInBand`：98 个测试套件、856 项测试通过。
- 最终依赖状态下重复文档解析、Markdown 和公式渲染测试：3 个套件、54 项测试通过。
- `npm run build`：最终生产构建通过，生成 standalone 产物；有 Browserslist 数据陈旧提示。
- `npm run check:bundle`：通过。
- `npm ls sharp source-map-js katex --all`：依赖解析有效，Mermaid 复用 KaTeX 0.18.4。
- `git diff --check`：通过。
- 服务器 Node.js 22.23.2 环境的 `npm ci`、生产构建及 `npm run check:bundle`：通过。
- 部署配置测试：15 项通过；Nginx 配置检查通过。另一个既有站点的 HTTP/2 协议参数重复产生警告，未改动该站点配置。
- 仅绑定本机 18081 端口的候选版本验证：首页、隐私、健康、登录渠道及匿名访问拒绝均通过，之后才切换正式入口。
- 部署后公网验证脚本通过：查询参数、安全响应头、CSS / JS、Service Worker、只读接口的方法限制、敏感路径拦截及旧入口状态均正确；旧版本 JavaScript Chunk 继续可访问。

本次未做浏览器端完整学习流程、真实账号登录或付费 AI 调用；桌面内置浏览器打开请求超时，未将其计为浏览器验证通过。

## 公网现状及已修复的验证问题

首页、隐私页面、健康接口、Service Worker 和首页 CSS / JS 返回 200；健康接口返回 `{"status":"ok"}`。首页包含 CSP、HSTS、X-Frame-Options、nosniff、Referrer-Policy、Permissions-Policy 和 Cross-Origin-Opener-Policy。匿名管理员页面为 404，管理员资产权限接口为 401；`.env`、`.git/config` 为 403，配置及未知 source map 为 404，旧入口为 410。

额外修复：

- `/sw.js` 原来同时返回上游的 `public, max-age=0` 和 Nginx 的 no-store。已隐藏上游 Cache-Control；公网确认现在仅返回一条 `no-store, no-cache, must-revalidate, max-age=0`。
- Next.js 对空 POST 请求返回首页不代表发生写操作。验收脚本改为检查只读 `/api/health/` 明确拒绝 POST（405），避免误判；同时检查 Service Worker 缓存头唯一且包含 no-store。
- 原验收脚本按 HTML 的第一行提取资源，一行含多个 CSS / JS 引用时会拼成无效 URL。已改为提取第一个匹配项，并用真实公网页面验证通过。这项验收工具修正发生在应用切换之后，不需要重建应用。

## 部署状态

**已上线并通过公网验收。** 站点：[费曼读书助手](https://reader.deline.top/)。应用版本号沿用 0.4.6，本次作为有源码摘要的安全补丁部署，尚未 commit、push 或发布 GitHub Release。

- 切换时间：北京时间 2026-10-22 10:29。
- 当前发布：`/var/www/feynman-reader-deploy/releases/20261022022903-v0.4.6-security-1a5b7fcd4cb4`。
- 上一发布完整保留：`/var/www/feynman-reader-deploy/releases/20261008061523-v0.4.6-b38db46ea20b`。
- 私有部署记录与备份：`/var/www/feynman-reader-deploy/security-20261022-sRLPZj`，权限 700；包括源归档、清单、构建与审计日志、原环境及 Nginx 配置。
- 构建源码包 SHA-256：`1a5b7fcd4cb43109a797b9496941fadcbe2ac35cf4574f77dd49cb285d44ad79`。`release.json` 如实记录基线提交、`sourceDirty: true` 和该摘要；后续验收工具修正另存于部署记录目录。
- 确认线上 standalone 使用 `sharp 0.35.5`、`source-map-js 1.2.2`，PM2 进程 online；观猹渠道仍为唯一启用的登录方式。
- 本次从独立源码目录构建，保留旧 Chunk，原子切换发布链接，重新启动原 PM2 应用并重载 Nginx。未运行数据库迁移、未修改认证配置、未清理旧发布目录。

如需恢复，应在核实当前发布仍为以上安全补丁后，使用保存的上一发布路径和 Nginx 配置恢复链接、重启原 PM2 应用并重新验收；数据库与密钥不需要回滚。
