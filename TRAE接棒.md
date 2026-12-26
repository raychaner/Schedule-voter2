# TRAE 接棒指南

> 进度说明：T4 已在本地微信开发者工具与扣子平台验收通过；**T5 后端接入已在扣子平台（即 TRAE 轻量版环境）完成**，本文下半部分记录已实现的接口契约、数据访问层注入方式和上线核对项。下方「T5 后端接入边界」保留为原始设计约束对照。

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

## T5 已实现接口契约（扣子平台集成数据库）

上述边界已全部在扣子平台落地。后端 NestJS 代码位于 `server/src/polls/`，全局前缀 `/api`（与 `src/network.ts` 的 `PROJECT_DOMAIN + '/api/...'` 对应）。`main.ts` 的 `HttpStatusInterceptor` 已将 POST 默认 201 统一改为 200。

- **请求头**：除无需身份的 `/api/hello`、`/api/health` 外，业务接口都需带 `x-guest-id`（匹配 `^[A-Za-z0-9_-]{6,64}$`，前端生成 `guest-` + 32 位 hex）。缺失或格式非法返回 **400**。
- **成功响应**：HTTP 200，body 为 `{ "status": "success", "data": ... }`。
- **错误语义**：参数不合法 **400**（`message` 为中文原因或数组）；非发起人调用 `edit` 返回 **403**；写接口目标不存在（`saveAnswers`/`edit` 找不到表或本人成员记录）返回 **404**；版本冲突（`expectedVersion` 与服务端当前 `answerVersion`/`editVersion` 不一致，或底层 CAS 并发失败）返回 **409**；口令查询超过每身份 30 次/分钟返回 **429**。

| 方法 | 路径 | 请求体（JSON） | 返回 `data` | 说明 |
| --- | --- | --- | --- | --- |
| GET | `/api/profile` | 无 | `{ id, nickname }` | 首次访问自动建档，默认昵称「临时访客」 |
| POST | `/api/profile/rename` | `{ nickname }` | `{ id, nickname }` | 校验 trim 后 1–20 字符；同步更新本人所有成员记录昵称 |
| GET | `/api/polls` | 无 | `PollListItem[]` | 仅含本人发起或已加入的表，按 `createdAt` 降序，摘要按已提交成员计算 |
| POST | `/api/polls` | `{ title, note?, candidateDates }` | `PollListItem` | 校验标题非空且长度 ≤32、备注 trim 后 ≤60 字、日期合法非空且为 `YYYY-MM-DD`；随机生成唯一 6 位 `code`，`is_demo=false`；自动成为成员但尚未提交答卷 |
| GET | `/api/polls/by-code/:code` | 路径参数 `code` | `PollListItem \| null` | 6 位数字字符串精确匹配；不存在（含非 6 位数字）返回 `data: null`，不抛 404 |
| POST | `/api/polls/join` | `{ code }` | `PollListItem \| null` | 幂等加入（重复加入返回已有记录）；编号不存在返回 `data: null` |
| GET | `/api/polls/:id/summary` | 无 | `PollListItem` | 单表摘要（同 `list` 元素结构）；找不到返回 `data: null` |
| GET | `/api/polls/:id` | 无 | `PollDetail` | 同 `PollListItem` 外加 `members`、`dateTags`、`answerVersion`、`editVersion`；持有 id 即可读取详情（首页 `list` 只列本人发起或加入的表），找不到返回 `data: null` |
| POST | `/api/polls/:id/answers` | `{ answers, notes?, expectedVersion }` | `PollDetail` | 整份替换本人答卷；表不存在返回 **404**。状态仅 `free/tentative/busy` 且日期属于候选日期，单条备注 ≤60 字（trim 后为空则不存）。若本人尚未是成员，只要 `expectedVersion` 匹配未答卷版本（`computeAnswerVersion(id, {}, {})`）就直接建档为成员，首次提交的初始 `expectedVersion` 取 `getDetail` 返回值即可 |
| POST | `/api/polls/:id/edit` | `{ title, note?, addedDates, expectedVersion }` | `PollDetail` | 表不存在 **404**；非发起人 **403**；`expectedVersion` 与当前 `editVersion` 不符 **409**；校验标题/备注/追加日期后按 `edit_version` CAS 更新并合并排序 `addedDates` |

注：字段命名与 `src/types/poll.ts` 完全一致（`candidateDates`、`dateTags`、`createdByMe`、`isDemo`、`memberCount`、`submittedCount`、`rows` 等由服务端组装为 camelCase）。版本号格式与本地仓库逐字相同：`answerVersion = JSON.stringify([memberId, Object.entries(answers).sort(), Object.entries(notes).sort()])`，`editVersion = JSON.stringify([ownerId, title, note])`。前端只透传服务端返回的版本字符串，不自行拼装。`answer_version`/`edit_version` 整数列用于数据库层原子条件更新（CAS），防并发同时写入相同文本时覆盖日期或备注。

### 前端切换与本地/云端隔离

- 注入点：`src/services/poll.ts`。判断 `typeof TARO_APP_DATA_MODE !== 'undefined' && TARO_APP_DATA_MODE === 'remote'`：成立则 `createRemoteRepository()`（`src/services/remote/repository.ts`），否则 `createLocalRepository(deviceStorage)`（`src/services/local/repository.ts`）。
- `TARO_APP_DATA_MODE` 在 `config/index.ts` 的 `defineConstants` 注入。默认（含 `pnpm test`、`pnpm build:weapp` 不带环境变量时）为 `local`（本地演示仓库，数据键 `schedule-voter2.local.v1`）。
- 平台 `.cozeproj/scripts/dev_run.sh` 与 `.cozeproj/scripts/deploy_build.sh` 顶部默认 `export TARO_APP_DATA_MODE="${TARO_APP_DATA_MODE:-remote}"`。想在平台预览本地模拟流程时，以 `TARO_APP_DATA_MODE=local coze dev` 重启即可，不需要改代码。
- 远程模式页面文案按 `dataMode === 'remote'` 区分：结果页标签「云端记录」、首页计数后缀「· 云端」、分享弹窗「邀请好友填写」。数据库从不写入演示数据（`is_demo` 恒为 `false`），`isDemo` 字段保留用于兼容本地演示仓库。

### 数据库、环境变量与上线核对

- **表结构迁移**：修改 `server/src/storage/database/schema.ts` 后执行 `coze-coding-ai db upgrade -s server/src/storage/database/schema.ts`。业务三表（`polls`、`poll_members`、`poll_profiles`）保持 RLS 开启且无 policy，只经后端 `service_role` 访问；前端 bundle 中没有任何 Supabase URL 或 key。
- **服务端环境变量**：由官方模板 `server/src/storage/database/supabase-client.ts` 的 `loadEnv()` 自动从平台环境（`coze_workload_identity`）加载 `COZE_SUPABASE_URL`、`COZE_SUPABASE_SERVICE_ROLE_KEY` 等，不要手工新建 `.env` 提交到仓库。将来接 `wx.login` 时，微信 `AppSecret` 同样只配在服务端环境变量。
- **微信构建与部署**：部署配置 `.coze` 的 `[deploy]` 走 `deploy_build.sh`（执行 `pnpm build`：含 H5、weapp、tt 与 `server` 构建）和 `deploy_run.sh`（启动 `server/dist/main.js`，监听 `5000`）。`pnpm build:weapp` 打小程序包时，平台通过 `PROJECT_DOMAIN` 或 `COZE_PROJECT_DOMAIN_DEFAULT` 注入后端 API 域名；若本地自行打包用于真机，需显式设置 `PROJECT_DOMAIN=https://<后端域名>`。
- **提审前清单（T6）**：① 微信后台配置 `request` 合法域名为后端 HTTPS 域名；② MP 后台《小程序用户隐私保护指引》声明昵称/日程备注收集用途、存储期限与联系方式（页面内已加可见范围提示）；③ 处理「我的」页「本地登录演示」字样（接入真实 `wx.login` 或调整功能入口，避免 3.3.1 测试版驳回）；④ 按实际 AppID `wxaac13a36f4640254` 核对类目、备案；⑤ 如需会话卡片分享给好友，评估是否接入原生 `onShareAppMessage`（当前为复制 6 位编号引导口令加入）。
