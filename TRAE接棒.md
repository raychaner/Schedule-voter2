# TRAE 接棒指南

## 导入并验收 T4

- 从 GitHub `raychaner/Schedule-voter2` 的 `main` 导入原有 Taro 工程。先核对本地最新修复是否已同步，当前基线与具体进度见 [开发进度](开发进度.md)。保留 `.coze`、脚本、pnpm 锁文件及真实模板配置。
- TRAE 0.1.9 的 Taro 模板使用 Node 24、pnpm 9.0.0、Taro 4.1.9、React 18 和 Vite。以 `pnpm install --frozen-lockfile` 安装，`pnpm dev` 启动 H5 5000 与 NestJS 3000，`/api` 转发到服务端。服务端此阶段提供 `/api/hello` 和 `/api/health`。
- H5、微信、TT、打包、NestJS 及全量构建入口分别为 `pnpm build:web`、`pnpm build:weapp`、`pnpm build:tt`、`pnpm build:pack`、`pnpm build:server`、`pnpm build`。产物分别在 `dist-web/`、`dist/`、`dist-tt/`、`server/dist/`。Windows 平台脚本 `.cozeproj/scripts/dev_run.ps1` 的 `-Stop` 只停止已核实归属的预览，`DEPLOY_RUN_PORT` 和 `SERVER_PORT` 可分别调整端口。
- TRAE 需核对模板识别、在线预览、镜像同步、热更新和微信产物。服务端已验证的构建入口是 `server/dist/main.js`，`.coze` 的 `server.js` 元数据用途待平台实测。
- 用虚构数据验证首页、新建直达个人标注、备注、提交到汇总、刷新持久化、编号加入及发起人追加日期。汇总浮窗需从窗内外分别滑动，另点日期切换，点窗外关闭。数字、配色、统计规则见 [重构方案](重构方案.md)。
- H5 保存和首次播种要求当前安全上下文支持 Web Locks。用 TRAE 实际预览验证这一点，再用同源双标签确认旧草稿冲突不会覆盖先保存的状态和备注。
- 本地微信开发者工具的新建与浮窗交互已由用户实测。仍待验证相同 AppID 的原有缓存读取、真实设备的键盘、安全区、长按、系统返回和侧滑。用户确认 T4 后再开始 T5。

## T5 后端接入边界

在目标 TRAE 项目先确认集成数据库、开发与正式环境隔离、会话身份及 HTTPS 域名能力。前端沿用 `src/types/poll.ts` 的异步契约，通过 `src/services/poll.ts` 注入远程仓库。平台请求经 `src/network.ts`，业务页面继续使用统一数据层。

| 方法 | 服务端需要保证 |
| --- | --- |
| `list` | 返回当前身份发起或加入的活动，摘要由实际答卷生成。 |
| `findByCode` / `findById` / `getDetail` | 六位编号按字符串精确匹配，读取需鉴权，区分不存在和网络失败。限制编号枚举。 |
| `join` | 按授权范围加入，活动与成员组合唯一，重复请求幂等。若允许分享后直接标注，仍需在服务端校验加入权限。 |
| `create` | 校验主题、备注和候选日期，六位编号唯一。创建过程和发起人加入在事务内，支持请求幂等。 |
| `saveAnswers` / `edit` | 按 `answerVersion` 或 `editVersion` 条件写入，冲突映射为 `PollConflictError`。整份答卷替换限本人，状态与备注各自可清空。仅发起人可编辑活动信息或追加日期。 |
| `getProfile` / `rename` | 游客也有稳定会话身份，昵称 1–20 字符，改昵称不改变身份。 |

日期使用 `YYYY-MM-DD` 民用日期，答卷键只能是候选日期。服务器依据会话鉴权，客户端 `isMe`、`ownerId` 等字段不能作为权限凭据。接入时按会话与实际使用场景限制 H5 来源、凭据、请求体和频率，区分未找到、拒绝、冲突、限流和超时，失败时保留草稿。

生产与本地演示模式隔离。数据库凭据、AppSecret、令牌及上传密钥只用平台服务端环境变量。公开 GitHub 和日志仅记录可公开的配置名称及结构，真实答卷、数据导出和密钥均不得写入。接入后使用两个独立会话验证创建、加入、标注、并发冲突、编辑权限及环境隔离。T6 再按实际 AppID 复核微信登录、分享、隐私、域名、类目、备案及审核。
