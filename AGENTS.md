# 哪天有空统计表

- 「哪天有空统计表」是用于收集空闲日期、汇总可用时间和协调活动日程的微信小程序。新版代码、配置和测试都放在 `Schedule-voter2`。同级目录 `../微信小程序日程投票器` 只读，按需查阅旧实现。
- 保持 Stitch 定稿，页面细节按 [重构方案](重构方案.md) 执行。业务源码使用 TRAE 模板的 Taro + React + TypeScript，适配微信胶囊按钮、屏幕尺寸及安全区。保持定稿布局和三条业务路由。
- 维护 `main` 上的唯一 Taro 业务源码。原生验收基线在 Git 历史中。按阶段交用户预览确认；T4 本地闭环与平台验收均已通过，T5 后端阶段已在平台接入。
- 后端采用 TRAE 轻量版（即扣子平台环境）的集成数据库（Supabase/PostgreSQL）。TRAE 轻量版与扣子平台指同一环境，平台侧代码、数据库、环境变量与部署验证直接在该环境完成，不推给外部平台。正式环境明确区分真实数据与演示数据：数据库只存真实记录（`is_demo = false`），演示数据仅存在于本地模拟模式的本机存储。
- 页面统一通过共享数据访问层读写业务数据，本地模拟与后端实现分离，通过替换数据访问层接入后端（已完成，注入点为 `src/services/poll.ts`）。
- GitHub 仓库为公开仓库。TRAE 后端必须使用平台服务端环境变量管理数据库凭据、微信 AppSecret、访问令牌及其他密钥；禁止写入前端、源码、日志、测试样例、导出配置或提交历史。真实环境变量文件不纳入版本控制；同步 GitHub 前检查待提交差异及敏感信息，不将数据库内容或真实答卷上传到 GitHub。
- 小程序只统计可用日期，不提供定档选项、状态或功能，最终日期由用户在程序外协商决定。全员有空仅统计已提交答卷的成员，且每人须明确标注有空；没有全员有空时按有空人数、再按待定人数降序推荐，并列全部显示。普通参与者可查看成员昵称及逐日标注。未回答不等于不行。
- 设计或修改微信能力、隐私及审核相关功能前，主动核对 [微信开放文档](https://developers.weixin.qq.com/miniprogram/dev/framework/)、[平台运营规范](https://developers.weixin.qq.com/miniprogram/product/) 和 [常见拒绝情形](https://developers.weixin.qq.com/miniprogram/product/reject.html)。提审按实际功能和 AppID 核对类目、备案、隐私、分享及访问配置。游客可完成核心流程。
- 用户确认新的长期约定后同步本文件，页面细节与待定规则记录在重构方案。
- 开发进度、未完成事项及新聊天交接入口见 [开发进度](开发进度.md)；阶段完成时同步更新。
- 日期答卷为有空、待定、不行三态及未回答，支持每日期可选个人备注（60 字符）；单击只切换状态，长按或日历下方日期列表的小笔打开备注浮窗，点击窗外暂存，随答卷提交。备注不参与可用人数或推荐计算；活动整体备注独立保留。
- 当前本地预览流程与验收记录见 [开发进度](开发进度.md)，平台导入、剩余验收和后端契约见 [TRAE 接棒](TRAE接棒.md)。
- 平台侧运行/预览：根 `.coze` 为单层结构（`[subprojects].path = ["."]`），`project_type = "miniprogram"`，`sub_id = "d2adfc14"`；预览走 `.cozeproj/scripts/dev_run.sh`（`coze dev` 触发，H5 对外 5000、NestJS 内部 3000，重启只用 `coze dev`）；`.preview` 固定 `expose_port = 5000`，已加入 `.gitignore`；部署 `[deploy]` 指向 `deploy_build.sh`/`deploy_run.sh`（`kind = "miniprogram"` + `backend.enabled = true`，服务端口固定 5000）。

## 后端与数据模式（T5 已接入）

- **数据模式开关**：全局编译常量 `TARO_APP_DATA_MODE`（`config/index.ts` 注入，类型在 `types/global.d.ts`）。`src/services/poll.ts` 在 `TARO_APP_DATA_MODE === 'remote'` 时注入 `src/services/remote/repository.ts` 的远程仓库，其余情况注入 `src/services/local/repository.ts`（`local-demo`）。远程模式不读写本地演示快照 `schedule-voter2.local.v1`，不播种演示数据；本地模式不发起云端请求。平台 `dev_run.sh` 和 `deploy_build.sh` 默认 `export TARO_APP_DATA_MODE="${TARO_APP_DATA_MODE:-remote}"`（外部环境变量设为 `local` 可切回本地模拟）。
- **前端网络与身份**：远程仓库只通过 `src/network.ts` 的 `Network.request`（自动拼 `PROJECT_DOMAIN`）请求 `/api/...`，并带请求头 `x-guest-id`（本机存储 `schedule-voter2.guest-id.v1`，值为 `guest-` + 32 位随机 hex，storage 不可写时用内存兜底）。当前身份是**设备级访客令牌**，不是微信实名登录；跨设备合并同一身份需 T6 接 `wx.login` code2session（AppSecret 只能用服务端环境变量）。服务端根据 `x-guest-id` 计算 `isMe`/`createdByMe` 和编辑权限，不信任客户端传入的 `isMe`/`ownerId`。
- **后端模块**：NestJS 代码在 `server/src/polls/`（`polls.types.ts`、`polls.service.ts`、`polls.controller.ts`、`polls.module.ts`），全局前缀 `/api`，路由为 `/api/profile` 与 `/api/polls/*`（精确契约见 [TRAE 接棒](TRAE接棒.md)）。后端独立维护 `polls.types.ts`，不 import 前端 `src/*`；CRUD 一律用 Supabase client（`.from()`），不用 Drizzle 查询。写接口返回 400（参数错误）、403（非发起人编辑）、404（写目标不存在）、409（版本冲突）、429（口令查询限流，每身份每分钟 30 次）；读接口 `findByCode`/`findById`/`getDetail` 找不到记录返回 200 且 `data: null`。前端远程仓库把 409 映射为 `PollConflictError`。
- **数据库与 RLS**：schema 在 `server/src/storage/database/schema.ts`（`poll_profiles`、`polls`、`poll_members`，另保留平台自带 `health_check`；目录内只放 `schema.ts` 和官方 `supabase-client.ts`，不放 `relations.ts`）。修改 schema 后用 `coze-coding-ai db upgrade -s server/src/storage/database/schema.ts` 同步表结构，并确认业务三表保持 `ENABLE ROW LEVEL SECURITY` 且**不建任何 policy**（场景 A：无 Supabase Auth 登录，`anon` 完全不可读写，只有后端持有的 `service_role` 绕过 RLS 访问数据库）。Supabase URL 与密钥只从平台服务端环境变量读取（`supabase-client.ts` 自动经 `coze_workload_identity` 加载），绝不写入前端或提交 Git。
- **并发与汇总一致性**：对外 `answerVersion`/`editVersion` 沿用本地内容快照 JSON 字符串（前端只透传或比较相等），底层用整数列 `answer_version`/`edit_version` 做 `.eq(...)` 原子条件更新（CAS）防并发覆盖。服务端汇总口径与前端一致：只统计 `submitted`（至少标了一个日期）的成员；已提交成员某天未标计入未回答，未回答不能凑成全员有空；备注与昵称由服务端校验长度（昵称 1–20、整体备注与逐日备注 ≤60）。
- **T6 提审前合规待办**：普通 `<input>` 填昵称不触发隐私接口硬拦截，但收集并跨成员展示昵称须告知用途并取得同意（昵称弹窗与「关于」已写明同表成员互见，昵称输入也避开了 `type="nickname"`）。提审前仍需在 MP 后台《小程序用户隐私保护指引》如实声明昵称等自定义收集信息的用途、存储期限和联系方式；去除「我的」页「本地登录演示」测试版字样；把后端 HTTPS 域名（`PROJECT_DOMAIN`）加入小程序 `request` 合法域名；按实际 AppID（`wxaac13a36f4640254`）核对类目、备案、原生分享与「小程序用户隐私保护指引」生效状态。
