# 哪天有空统计表

- 「哪天有空统计表」是用于收集空闲日期、汇总可用时间和协调活动日程的微信小程序。新版代码、配置和测试都放在 `Schedule-voter2`。同级目录 `../微信小程序日程投票器` 只读，按需查阅旧实现。
- 保持 Stitch 定稿，页面细节按 [重构方案](重构方案.md) 执行。业务源码使用 TRAE 模板的 Taro + React + TypeScript，适配微信胶囊按钮、屏幕尺寸及安全区。保持定稿布局和三条业务路由。
- 维护 `main` 上的唯一 Taro 业务源码。原生验收基线在 Git 历史中。按阶段交用户预览确认；T4 本地闭环与平台验收均已通过，T5 后端阶段已在平台接入。
- 后端采用 TRAE 轻量版（即扣子平台环境）的集成数据库（Supabase/PostgreSQL）。TRAE 轻量版与扣子平台指同一环境，平台侧代码、数据库、环境变量与部署验证直接在该环境完成，不推给外部平台。正式环境明确区分真实数据与演示数据：数据库只存真实记录（`is_demo = false`），演示数据仅存在于本地模拟模式的本机存储。
- 页面统一通过共享数据访问层读写业务数据，本地模拟与后端实现分离，通过替换数据访问层接入后端（已完成，注入点为 `src/services/poll.ts`）。
- 首页优先展示当前会话上次的资料和统计表摘要，同时通过一次业务请求刷新；没有缓存时显示加载状态。分享卡片直接请求目标表的入表和详情，不发单独的保活请求。
  - **实现约定**：`GET /api/profile/home` 一次返回 `{ profile, polls }`；远程仓库把 `{ token, homeScope, home }` 写进本机 `schedule-voter2.session.v2:<编码后的后端地址>`（对象形式），`homeScope` 取构建期 `PROJECT_DOMAIN`，作用域或令牌不一致则缓存作废。刷新失败保留缓存并提示可重试；当前令牌遇 401 立即清缓存并通知页面，只有首页和个人资料读取会换会话重试一次，其他业务请求不自动重放。分享路径为 `/pages/results/index?invite=<code>`，用 `POST /api/polls/join-detail` 一次完成加入与取详情；首页口令加入仍走 `POST /api/polls/join`。
- GitHub 仓库为公开仓库。TRAE 后端必须使用平台服务端环境变量管理数据库凭据、微信 AppSecret、访问令牌及其他密钥；禁止写入前端、源码、日志、测试样例、导出配置或提交历史。真实环境变量文件不纳入版本控制；同步 GitHub 前检查待提交差异及敏感信息，不将数据库内容或真实答卷上传到 GitHub。
- 小程序只统计可用日期，不提供定档选项、状态或功能，最终日期由用户在程序外协商决定。全员有空仅统计已提交答卷的成员，且每人须明确标注有空；没有全员有空时按有空人数、再按待定人数降序推荐，并列全部显示。普通参与者可查看成员昵称及逐日标注。未回答不等于不行。
- 通过微信分享卡片或六位口令进表时自动加入自己的列表，重复进入保留原答卷。成员至少提交一个日期状态才计入统计；清空所有状态后退出统计。微信登录可选，昵称由本人填写。
- 设计或修改微信能力、隐私及审核相关功能前，主动核对 [微信开放文档](https://developers.weixin.qq.com/miniprogram/dev/framework/)、[平台运营规范](https://developers.weixin.qq.com/miniprogram/product/) 和 [常见拒绝情形](https://developers.weixin.qq.com/miniprogram/product/reject.html)。提审按实际功能和 AppID 核对类目、备案、隐私、分享及访问配置。游客可完成核心流程。
- 用户确认新的长期约定后同步本文件，页面细节与待定规则记录在重构方案。
- 开发进度、未完成事项及新聊天交接入口见 [开发进度](开发进度.md)；阶段完成时同步更新。
- 日期答卷为有空、待定、不行三态及未回答，单击切换状态。活动整体备注和逐日备注均已禁用，保留历史存储数据。
- 已提交成员可在统计表汇总页二次确认后移除本人答卷。清空该表的个人日期状态和历史逐日备注，退出统计分母，保留成员身份和重新填写入口。
- 当前本地预览流程与验收记录见 [开发进度](开发进度.md)，平台导入、剩余验收和后端契约见 [TRAE 接棒](TRAE接棒.md)。
- 每次修改并准备交付小程序前端源码、样式或配置后，在项目根目录运行 `corepack pnpm build:weapp`，确认成功更新 `project.config.json` 指定的本工作区 `dist/`。微信开发者工具的「编译」用于加载 Taro 已生成的产物；在开发者工具可用时重新编译并复验本次改动，涉及布局或交互时检查对应界面的实际显示和操作。若构建或模拟器复验受阻，在交付时说明具体情况。`dist/` 作为本地产物保留，不提交 Git。
- 平台侧运行/预览：根 `.coze` 为单层结构（`[subprojects].path = ["."]`），`project_type = "miniprogram"`，`sub_id = "d2adfc14"`；预览走 `.cozeproj/scripts/dev_run.sh`（`coze dev` 触发，H5 对外 5000、NestJS 内部 3000，重启只用 `coze dev`）；`.preview` 固定 `expose_port = 5000`，已加入 `.gitignore`；部署 `[deploy]` 指向 `deploy_build.sh`/`deploy_run.sh`（`kind = "miniprogram"` + `backend.enabled = true`，服务端口固定 5000）。

## TRAE 部署与验收

- **只由用户本人在 TRAE 部署菜单点击部署。** Codex 和 TRAE AI 可审查、修改代码、构建、测试、分析日志并列出待核对项。不得通过界面、`coze deploy`、API 或其他自动化发起或重试部署、上传微信包、提审或发布，也不得委托其他 AI 执行。同步 GitHub 代码不代表授权部署。部署可能自动提交微信审核。
- **Git 同步。** 修改文档或审核代码不包含推送权限。用户要求同步时先核对分支、远端和差异。普通推送被拒时先报告分歧，未经用户明确授权，不得使用 `--force`、`--force-with-lease` 或其他方式改写远端历史。
- **分开构建。** 本项目的 `build_wechatmini` 与 `image` 并行运行。微信包由前者构建。后端镜像的 `deploy_build.sh` 安装依赖后执行 `pnpm validate`、`pnpm build:server`，检查 `server/dist/main.js`，由 `deploy_run.sh` 在端口 5000 启动。镜像无需前端域名，不要在此执行全量 `pnpm build` 重复打包。
- **按阶段核对变量。** 分别确认开发预览、小程序构建、镜像构建和服务运行时能获取哪些变量。使用平台 SDK 时核对适用阶段及文档依据，保留服务启动时的 `loadPlatformEnv()`。不要从变量名推断正式域名、写死预览地址或切到 `local` 绕过远程包的 HTTPS 校验。 排查时只报告必要变量是否存在，不输出环境变量全集、连接串或 SDK 返回值。详见 [平台环境核验](TRAE接棒.md#平台环境核验)。
- **排查与回归。** 先找失败任务的首个有效报错，对比最近成功部署的提交。构建入口或校验变更后，复验无前端域名时镜像能构建、远程小程序打包会拒绝缺失或非法域名（见 [构建测试](tests/taro-build.test.cjs)）。分开记录本地测试、平台部署、微信提审、审核结果和真机验收。最近成功记录见 [开发进度](开发进度.md)。
- **数据库请求计数与预览日志。** 核实每个操作的数据库请求次数时用 `pg_stat_statements` 前后差值，快照查询要排除自身。开发预览日志在 `/app/work/logs/bypass/`（`dev.log`、`app.log`），不是 `/tmp/coze-logs`。

## 后端与数据模式（T5 已接入）

- **数据模式开关**：全局编译常量 `TARO_APP_DATA_MODE` 由 `config/index.ts` 统一通过 `config/build-settings.cjs` 注入。所有 Taro 构建入口默认 `remote`（含 pack、微信直接构建、watch）；只有显式设置 `TARO_APP_DATA_MODE=local` 才构建本地演示版。远程微信/TT 构建必须提供有效的 HTTPS 后端 origin（`PROJECT_DOMAIN` 或 `COZE_PROJECT_DOMAIN_DEFAULT`），缺失或非法直接构建失败；部署脚本拒绝 local。运行时微信正式版（或无法验证为开发/体验版）禁止启用本地演示仓库，错误包显示配置错误。已编译的远程模式不读取本地演示快照 `schedule-voter2.local.v1`；本地演示版无微信登录按钮。Node 未编译测试仍默认 local-demo。
- **前端网络与身份**：远程仓库通过 `src/network.ts` 的 `Network.request` 请求 `/api/...`。应用会话由服务端签发并通过 `Authorization: Bearer` 使用，本机存储键 `schedule-voter2.session.v2:<编码后的后端地址>`，存储不可用时留在会话内存。数据库只存令牌摘要，档案 ID 和公开成员行 ID 与令牌分离。服务端据已验证的会话计算 `isMe`、`createdByMe` 和编辑权限。微信登录走 `wx.login` 与服务端 `code2Session`，`WECHAT_APP_ID`、`WECHAT_APP_SECRET` 由平台服务端变量管理。
- **后端模块**：NestJS 代码在 `server/src/polls/`，全局前缀 `/api`，契约见 [TRAE 接棒](TRAE接棒.md)。后端独立维护 `polls.types.ts`，不 import 前端 `src/*`。服务端复用不带用户令牌的 Supabase Client。微信绑定和幂等建表使用 `link_poll_wechat` 和 `create_poll_once`。身份、首页、详情、入表、答卷及成员头像使用 [六个业务 RPC](server/migrations/poll-fast-paths.sql)。仅 HTTP 404 且 PGRST202 时兼容旧查询，超时或权限错误不重放。建表与口令加入返回完整详情，同一会话首次跳转可在 15 秒内复用一次。会话无效返回 401；参数错误、非成员提交或非发起人编辑、写目标不存在、版本冲突、口令限流依次为 400、403、404、409、429。通过 ID 查询的摘要与详情限已加入成员，找不到或无访问权限返回 200 且 `data: null`。前端把 409 映射为 `PollConflictError`。
- **数据库与 RLS**：schema 在 `server/src/storage/database/schema.ts`（`poll_profiles`、`polls`、`poll_members`、`poll_wechat_sessions`，另保留平台 `health_check`；目录内只放 `schema.ts` 和官方 `supabase-client.ts`）。新环境先同步并核实表结构，再依次执行 `server/migrations/link-poll-wechat.sql`、`server/migrations/create-poll-once.sql` 和 `server/migrations/poll-fast-paths.sql`。业务四表保持 RLS 开启且无 policy，业务函数仅对 `service_role` 开放。Supabase 环境变量由平台官方加载器读取。
  - **先核对目标环境。** [TRAE 集成数据库说明](https://docs.coze.cn/guides_integrate_database)明确区分开发库与生产库。开发环境两个连接入口的表 OID 一致，不能证明线上服务连接同一库。存量环境先只读核对列、索引、函数、执行权限及 RLS，已满足要求的迁移不重复执行。CLI 成功或部署日志中的数据库步骤成功，均不能替代逐项核验。
  - **绑定合并语义**：`link_poll_wechat` 将当前游客档案合并进对应微信账号，迁移成员行和属主，签发新会话并使旧游客会话失效。同表冲突按 `answer_saved_at` 采用最后提交的答卷，同一时间采用微信侧，非冲突内容均保留。退出或关闭提示时默认合并已生效。`resolve_poll_wechat_merge` 允许本次登录会话在 15 分钟内改用一侧的冲突项，使用合并后的答卷版本防止覆盖后续提交。
  - **迁移现状（2027-01-03 核对）**。开发库已执行 `poll-fast-paths.sql`，六个业务 RPC 就绪（仅 `service_role` 可执行、SECURITY INVOKER、`search_path` 固定），四张业务表 RLS 开启且无 policy。生产库仍缺这六个函数，且 `create_poll_once` 的 EXECUTE 仍授予 PUBLIC/anon/authenticated。平台 SQL 工具在生产环境只允许 SELECT，生产库的函数迁移与授权收紧须由用户手动执行后逐项复验；开发库结果不能代表生产库。

- **并发与汇总一致性**：远程 `answerVersion`/`editVersion` 是服务端版本字符串，前端只透传或比较相等。数据库用整数列 `answer_version`/`edit_version` 做 CAS 防并发覆盖。已提交成员某天未标计为未回答；服务端校验昵称为 1–20 字符，忽略旧客户端提交的新备注。
- **微信头像与昵称**：登录和资料填写各自可选。「我的」可从相册上传头像，也可用微信 `chooseAvatar` 选择当前微信头像。后端只保存归一化的小头像，已加入同一表的成员能在统计表卡片、详情成员列表、逐日列表及浮窗看到。头像可替换、移除。昵称用原生 `type="nickname"` 或手动填写，确认后对同表成员可见。
- **登录同意与首次设置**：「我的」在微信登录按钮下提供默认未勾选的《用户协议》和《隐私政策》复选框与可阅读入口。未勾选时点登录，弹窗提供协议链接与「暂不登录」「同意并登录」，协议正文由用户点链接查看。用户确认同意后先调用 `wx.requirePrivacyAuthorize`，使用微信官方隐私授权，再调用 `wx.login`。首次成功绑定由服务端返回 `firstLogin`，打开可跳过的资料设置；已有账号显式登录后仍缺头像或昵称为「临时访客」时也提示补充。微信登录只有后端返回 linked 且 profile.wechatLinked 为 true 才能显示成功；微信头像或相册上传在用户确认保存后才上传，昵称可用微信原生建议或手填。拒绝微信授权仍可使用游客模式。
- **登录弹窗内的协议链接打开内置正文**：弹窗里的《用户协议》《隐私政策》都打开小程序内置正文（`policies` 摘要），不跳微信官方隐私指引；关闭正文回到弹窗，勾选与登录态不变。「我的」页的「隐私政策」保留 `wx.openPrivacyContract` 打开后台正式指引的合规入口。
- **微信登录在 H5 不可用**：`canLogin` 要求 `dataMode === 'remote' && Taro.getEnv() === WEAPP`，H5 预览里没有登录入口，这是设计而非缺陷。微信路径的交互断言依赖 `tests/taro-pages.test.cjs`（用 `ENV_TYPE.WEAPP` 打桩），真机行为需在微信开发者工具或真机复验。
- **微信验证环境。** TRAE 沙箱曾找不到微信开发者工具，用户的 Windows 本机已安装，曾因 CLI 服务端口关闭无法自动编译。每次按实际环境确认可用性。工具不可用时用 `tests/weapp-runtime.test.cjs` 验证模拟存储和网络行为，单列尚待模拟器或真机验证的操作。
  - **踩坑**：`src/services/poll.ts` 在模块加载时就按 `TARO_APP_DATA_MODE` 选定仓库，测试里事后赋值 `services.dataMode` 无效；必须先设 `globalThis.TARO_APP_DATA_MODE` 再 require。mock `@tarojs/taro` 需返回 `{ __esModule: true, default: taro }`，否则 `import Taro from` 拿到 undefined。

- **服务启动时补齐平台变量**。本项目曾遇到平台变量未自动进入进程的情况。`server/src/main.ts` 调用 `server/src/platform-env.ts` 的 `loadPlatformEnv()`，仅在有未定义的必要变量时通过异步 Python 调用 `coze_workload_identity`，与模块加载并行。数据库三项配置在业务访问前核验，微信凭据在登录时按需等待。启动、首次业务请求和慢请求计时见 [TRAE 接棒](TRAE接棒.md#冷启动和请求计时)。
  - **加载条件。** `supabase-client.ts` 的 `loadEnv()` 在已经加载过，或 Supabase URL 与匿名密钥均已设置时会提前返回。数据库能连通不代表微信凭据和服务端密钥均已加载。
  - **约定**：`loadPlatformEnv()` 只补齐**未定义**（`undefined`）的键，空字符串视为调用方显式设置（后端测试用它模拟缺凭据），不要改成 falsy 判断。
  - **登录排查。** 按 [微信登录实现](server/src/polls/wechat-login.ts) 核对响应文案。400 可能是本地参数校验或微信返回失效码，503 也可能来自网络或微信上游，不能单凭状态码判断凭据是否注入。详见 [平台环境核验](TRAE接棒.md#平台环境核验)。
  - **日志判读。** 五个必要变量都由平台注入时不产生 `platform_env_load`（未启动 Python），不能据此判断变量缺失。`business_request` 只记录首个业务请求和 ≥500ms 的慢请求，日志里没有某次请求不代表未发生。
- **T6 提审前合规待办**：MP 后台隐私指引需声明可选登录使用的微信账号标识、用户主动选用的云端头像、昵称、日期标注及历史备注的用途、存储期限和联系方式。配置后端 HTTPS `request` 与 `downloadFile` 合法域名，按实际 AppID `wxaac13a36f4640254` 核对类目、备案及隐私指引生效状态，并用真机验收游客、原生分享、登录和资料填写。
