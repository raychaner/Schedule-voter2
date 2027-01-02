# TRAE 接棒指南

> **部署只由用户本人在 TRAE 菜单发起。** AI 不执行或重试部署、上传微信包、提审或发布。2027-01-02 用户已部署 `8eae52b` 并成功提交微信审核。同步文档无需再次部署。最新状态与待核验项见 [开发进度](开发进度.md)，工作边界见 [部署约定](AGENTS.md#trae-部署与验收)。

## 2027-01-03 · 冷启动和数据库请求优化（待平台验证）

本次改动尚未部署。保持扣子 SDK 版本、打包方式、官方数据库客户端和两个构建入口不变。以下检查在 TRAE 轻量版集成数据库内完成，开发库和生产库分别核对。

### 数据库顺序与回滚

1. 先只读核对环境、四张表、RLS、建表及微信绑定函数。新环境按 [schema](server/src/storage/database/schema.ts) → [微信绑定](server/migrations/link-poll-wechat.sql) → [幂等建表](server/migrations/create-poll-once.sql) → [本次六个函数](server/migrations/poll-fast-paths.sql) 的顺序处理。老环境只补缺失或定义不一致的迁移。本次脚本只增改函数和授权，不改表或存量答卷。
2. 下方查询应返回六行，存在、仅服务端可执行、调用者权限和固定搜索路径各列均为真。另对照脚本核对函数定义。不要在生产库运行 [SQL 测试](server/tests/poll-fast-paths.test.sql)，它会插入虚构数据再回滚。

```sql
with required(signature) as (values
  ('public.resolve_poll_session(text)'),
  ('public.get_poll_home(text)'),
  ('public.read_poll_detail(text,text)'),
  ('public.join_poll_detail(text,text)'),
  ('public.save_poll_answers(text,text,jsonb,text,boolean)'),
  ('public.read_poll_avatar(text,text,text)')
)
select r.signature, p.oid is not null as present,
  has_function_privilege('service_role', p.oid, 'execute')
    and not has_function_privilege('anon', p.oid, 'execute')
    and not has_function_privilege('authenticated', p.oid, 'execute')
    and not exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as service_only,
  not p.prosecdef as invoker, 'search_path=pg_catalog, public' = any(p.proconfig) as fixed_path
from required r left join pg_proc p on p.oid = to_regprocedure(r.signature);
```

3. 开发环境用两个会话核对建表、口令和分享进入、保存、重复加入、移除本人答卷、未加入成员读取头像被拒、旧版本提交 409。建表和口令加入的首次结果页应复用返回详情。平台可见真实用户数据时不要写入演示记录。确认生产环境的函数可用后，由用户本人在 TRAE 菜单部署同版前后端。
4. 若日志出现 `RPC unavailable`，检查目标库函数签名及 PostgREST 的 schema 缓存。只有 HTTP 404 且 [PGRST202](https://docs.postgrest.org/en/stable/references/errors.html#group-2-schema-cache) 才回到旧查询，每个进程对缺失函数单独记 60 秒。权限错误、超时和结果不明的请求均不重放。若需回滚，优先由用户恢复上一个验证通过的前后端版本。旧版可与新函数共存，不删表、不清数据、不重跑旧迁移。

### 冷启动和请求计时

- 观察闲置后自然发生的首个请求，再与同类热请求比较，不发保活请求。用平台容器事件与客户端耗时补足 Node 进程开始前的等待时间。不要记录真实 URL 参数、令牌、凭据、答卷、头像或 SDK 返回值。
- `server_start`、`startup_dependencies_loaded`、`startup_nest_created`、`startup_http_listening` 记录启动过程，监听事件的 `elapsedMs` 从 Node 进程开始计时。依赖加载已经包含 `startup_db_module_loaded`，该项覆盖整个官方数据库模块。
- `startup_env_checked` 记录变量是否齐备。实际调用 Python 时另有 `platform_env_load`，与依赖加载重叠，时间不可直接相加。8 秒超时，结束后冷却 5 秒，仍有缺项时由需要该组变量的请求触发重试。数据库 URL、匿名密钥和服务端密钥缺一项会阻止业务请求并返回 503。微信凭据仅影响登录。`GET /api/health` 只验证 HTTP 存活。
- `business_request` 记录首个业务请求和耗时至少 500 ms 的请求。查看路由模板、状态、总耗时 `durationMs`、鉴权 `authMs`、Supabase 调用数 `dbCalls` 和累计等待 `dbMs`。鉴权包含数据库访问，并行等待可能重叠。有效会话下，首页、详情、建表、入表、答卷和单张成员头像通常各为 2 次调用。首次游客开户、口令碰撞、多人表建表重试、旧库兼容查询会另计。

## 平台环境核验

[TRAE 数据库文档](https://docs.coze.cn/guides_integrate_database)说明开发库与生产库物理隔离，首次部署按开发库表结构创建生产库，后续同步表结构变更。文档未明确承诺同步自定义函数和授权。[环境变量文档](https://docs.coze.cn/guides_environment_variables)也区分开发与生产配置。

- 开发沙箱里的 `PGDATABASE_URL` 和 `COZE_SUPABASE_URL` 是两种访问入口。主机名不同不能证明分库，表 OID 一致也不能证明开发和生产共库。先核对平台标明的环境和资源归属。只有开发侧证据时，生产侧标为待核验。
- 对已有环境先只读核对。按下节检查建表迁移，另核对绑定、更正函数和 RLS。无生产环境访问权限时注明缺少的证据，不用重跑迁移或写入测试数据来判断环境。
- [Python SDK](https://pypi.org/project/coze-workload-identity/) 的 `Client.get_project_env_vars()` 返回 `ProjectEnvVars`，可迭代条目的 `key`、`value`，也可按键读取。项目的 [服务端加载器](server/src/platform-env.ts) 通过 `python3` 调用 SDK。排查时核对该环境的 Python 模块和调用条件，仅报告必要键是否存在，不打印变量值、整份环境或连接串。

| 阶段 | 如何核验 |
| --- | --- |
| 开发预览 | 查 `dev_run.sh` 或 `dev_run.ps1` 的域名赋值和预览请求目标。预览地址只说明本次预览的配置。 |
| 微信构建 | 查 `build_wechatmini` 日志与 [域名校验](config/build-settings.cjs)，再核对实际微信包请求的 HTTPS origin。打包成功无法确定用了哪个变量。 |
| 后端镜像 | 查 `image` 日志，确认只做检查、构建 NestJS 并生成 `server/dist/main.js`。旧日志显示该次未取到域名，无法据此列出镜像里的变量。 |
| 服务运行 | 查 `main.ts` 启动时的 `loadPlatformEnv()` 和下方登录响应。环境标识、部署成功或进程启动均不能替代业务验证。 |

按 [登录代码](server/src/polls/wechat-login.ts) 区分 `POST /api/profile/wechat` 的响应。400「凭证无效」来自本地格式校验，400「凭证已失效」对应微信返回 40029 或 40163。503「仍可继续使用游客模式」对应缺少 AppID 或 AppSecret，503「请稍后重试」还可能由网络、上游错误或响应异常引起。不要记录临时登录码或令牌。

## 2027-01-02 PR #1 · 建表、会话和资料设置

TRAE 已报告开发库建表迁移核验通过。以下为按环境核对的清单，已有环境只补缺失的迁移。

1. 对照 [create-poll-once.sql](server/migrations/create-poll-once.sql) 核对 `polls.create_request_key` 可空、唯一索引 `polls_create_request_unique` 有效、`public.create_poll_once(text,text,text,text,jsonb)` 存在。核对 `service_role` 可执行，`PUBLIC`、`anon`、`authenticated` 均未获执行权。全新环境按下文第 3 步处理，测试脚本只用于空测试库。
2. 确认数据库迁移状态后，由用户在 TRAE 菜单统一部署同一版本的前后端。旧客户端不带 requestId 仍可建表。新客户端在同一新建页内重试相同内容复用编号，改内容后提交或重新打开新建页会分配新编号。服务端按已验证的发起人和请求编号去重，建表和写入发起人同事务完成。验证并发重试和响应丢失后只生成一张表，同名主动新建仍可生成另一张。
3. 原 v1 对象仅在 homeScope 匹配时迁移，先写入新键再移除旧键。无域名的旧字符串默认保留但不发送。若能确认旧包唯一后端，首次升级构建前可单独配置 LEGACY_SESSION_ORIGIN，填原始 HTTPS origin（不带末尾斜杠）。仅当它与当前后端完全一致且尚无该域新版会话时才导入。切勿随预览域名自动赋值。未指定时，这部分用户可能需要重新登录微信，旧游客会话不会自动认领。
4. 验收时模拟口令加入、头像或详情返回 401，检查旧数据清除且不自动重放写请求。模拟老账号登录后的首次首页刷新失败，确认「我的」可重试，恢复后只向该账号提示一次，跳过不重复弹窗。

## 2026-12-31 微信正式版假登录修复（历史记录）
- 根因：旧 pack 脚本没有设置数据模式，Taro 默认 local；「我的」仍显示微信一键登录并仅切换 `demoSignedIn`，即使是正式发布包也不会请求微信或后端。
- 统一默认远程、校验小程序 HTTPS 后端 origin、禁止正式版 local、删除模拟登录；真实身份返回校验成功后才显示「微信已登录」，首次及资料不完整的账号可选择补充头像、昵称。
- **无需数据库迁移，勿清理本机数据或数据库。** 旧演示包的本机统计表不等于云端数据，不会自动上传。
- TRAE 同步本次源码后核实线上后端 HTTPS 域名与微信 request/downloadFile 合法域名，以及服务端微信凭据。该修复已由用户随 2027-01-02 版本部署并提审。确认首页显示「云端」，登录请求实际到达 `POST /api/profile/wechat`；已同意隐私时可能不再次弹微信隐私窗口，这是正常行为。用另一微信设备核实跨设备数据；验证拒绝授权、无效 code 和后端失败时仍是游客。首次及登录后资料不完整时可补充或跳过。

## 2026-12-30 备注功能下线

同步本次前端和后端代码，无需数据库迁移。新建和编辑统计表时忽略旧客户端传来的活动备注，详情和摘要的 `note` 兼容字段固定为空。答卷保存忽略新增备注，详情成员行不再返回 `notes`。普通保存保留历史备注，明确发送空答卷和空备注对象时按「移除我的答卷」清除二者。验收时用历史数据确认备注在汇总、逐日详情和日期浮窗均不可见，再验证新建、改主题、追加日期、标注和移除答卷。

## 扣子平台侧历史记录（2026-12-30）

以下为当时的开发环境验收和部署尝试。正式环境的迁移状态需单独核对。

- **数据库已升级**：`poll_profiles` 增补 `guest_token_hash`、`wechat_openid`、`avatar_data`、`avatar_revision`（后两者可空）并加唯一索引；已建 `poll_wechat_sessions`（`token_hash` 主键 + `profile_id` 外键）；已执行 `server/migrations/link-poll-wechat.sql`，`link_poll_wechat` 事务函数已生效。四张业务表均 `ENABLE ROW LEVEL SECURITY` 且无 policy，函数与 `poll_wechat_sessions` 仅授予 `service_role`。后续版本按下文核对实际函数和权限。
- **注意**：`coze-coding-ai db upgrade -s server/src/storage/database/schema.ts` 在本次环境中未实际写入目标库（四张表与新列均未变化），改用等价 SQL 完成同步。后续若新增表结构，建议先用该 CLI 再核对 `information_schema` 实际列，避免误判为已升级。
- **后端与前端已联通**：预览 H5 对外 `5000`、NestJS 内部 `3000`，`/api` 经 5000 代理；`TARO_APP_DATA_MODE` 默认 `remote`；`PROJECT_DOMAIN` 由平台注入为 `https://<项目>.dev.coze.site`，已确认打进 weapp 产物。
- **微信凭据已配置且可读**：`WECHAT_APP_ID`（与 `project.config.json` 的 `wxaac13a36f4640254` 一致）与 `WECHAT_APP_SECRET` 已写入平台服务端环境变量。
  - **当时的问题。** 数据库客户端提前返回时未补齐微信凭据，已增加独立的服务端加载器。按 [平台环境核验](#平台环境核验) 区分凭据缺失与上游故障。
- **平台侧已验证**：会话令牌签发与校验、统计表创建/改名/成员同步、`link_poll_wechat` 合并事务 10 项断言（首次绑定、同 openid 再绑定被拒、跨设备游客合并、成员行迁移、属主转移、令牌轮换）、后端集成测试与前端 40 项测试全部通过。微信 `code2Session` 交换、官方隐私授权弹窗与 `chooseAvatar` 需要真机，按第 7、8 步人工复验。
- **当时的 CLI 尝试**在 `pre_upload` 遇到额度错误 `130000007`。后续用户已手动部署成功，无需重试 CLI。


## 两批统一部署与验收

微信登录界面已在开发者工具模拟器复验。「微信一键登录」占满卡片内容宽度，与协议区留出触控间距。点复选框或「我已阅读并同意」可勾选和取消，点协议链接只打开正文。协议弹窗的两个按钮等宽并加高，界面已移除本地演示提示和额外确认框。本地模式用于验证界面与交互，微信官方授权和账号绑定按第 7 步用实际 AppID 在真机上验收。

1. 从 GitHub `raychaner/Schedule-voter2` 的 `main` 导入交接消息指定的提交。前端和 NestJS 从同一提交构建。保留现有 Supabase 服务端变量，并设置 `WECHAT_APP_ID`（与小程序 `project.config.json` 一致）和 `WECHAT_APP_SECRET`（对应小程序的 AppSecret）。使用扣子平台服务端环境变量，预览和正式环境分别配置。微信登录配置缺失时，其余游客流程仍可使用。
2. 在目标平台环境确认旧版 `poll_profiles`、`polls`、`poll_members` 是否有真实记录，只记录汇总结果。旧版访客 ID 曾作为客户端可见的身份凭据，不能用于自动认领。这次迁移保留现有行。若已有真实旧记录，先和项目负责人确认恢复访问方式再切换。旧版测试脚本和缓存中的 `x-guest-id` 无法在新版鉴权。
3. 全新环境先同步 [表结构](server/src/storage/database/schema.ts)，用 `information_schema` 核对实际列，再依次应用 [微信绑定迁移](server/migrations/link-poll-wechat.sql)、[建表迁移](server/migrations/create-poll-once.sql) 和 [六个业务函数](server/migrations/poll-fast-paths.sql)。已有环境先核对 `poll_profiles` 的可空唯一列 `guest_token_hash`、`wechat_openid` 及可空头像列 `avatar_data`、`avatar_revision`，另查 `poll_members.answer_saved_at`、`poll_wechat_sessions.merge_choices` 和上方建表清单。业务四表均开启 RLS 且无 policy。核对 `link_poll_wechat`、`resolve_poll_wechat_merge` 和 `create_poll_once` 的定义与执行权限，业务调用仅允许 `service_role`。
4. 在隔离的预览数据库用 `coze dev` 联调。确认 H5 代理与微信请求都能正常发送 `Authorization` 头且日志不记录凭据。新版前端首次调用 `POST /api/profile/guest`，后续请求使用同一会话。刷新后昵称与列表仍在。
5. 用两个独立访客验收。A 创建并标注一个有空日期后提交；B 的首页起初无此表，详情也不可读。B 输入正确的六位口令后直达汇总，返回首页和刷新都能找到该表。重复入表仍只有一份成员记录。此时显示 **1 人已填写**。B 只存备注仍是 **1**；至少标注一个日期并提交后是 **2**；清空全部状态并保存后恢复为 **1**，表仍在 B 的列表。B 可看同表成员昵称和逐日标注，不能编辑活动。另在同一会话两个标签页验证旧草稿返回 409。
6. 用同一 AppID 的微信开发者工具和真机验证分享卡片。A 在汇总页点分享，B 打开卡片直达汇总并立即出现在 B 的列表。B 此时不增加分母，提交日期状态后才计入。测试重复打开、失效邀请、未登录打开及复制口令。H5 保留复制口令，普通统计表 ID 只对已有成员开放。[Taro 分享钩子文档](https://docs.taro.zone/docs/hooks#useshareappmessage)
7. 用微信真机验证登录。打开《用户协议》和《隐私政策》，确认登录复选框默认不勾选。未勾选时点登录，确认弹窗只展示协议链接，点链接可按需打开正文。点「暂不登录」后复选框仍未勾选，也未发起登录。重新打开弹窗并点「同意并登录」，确认复选框自动勾选，直接进入微信官方隐私授权流程。手动勾选后点登录也进入同一流程。分别验证拒绝后仍可使用游客模式，以及同意后正常登录。用尚未绑定的测试微信账号登录，确认保留游客记录和编辑权限，并自动打开可跳过的资料设置。分别验证微信昵称、手填昵称、微信头像和相册选择，确认头像在点「保存资料」后才上传。同一微信再次登录可找回同一份列表，退出一台设备不影响另一台。另用已有微信记录和本机游客重复加入同一张表，确认只统计一次。同表同日期有不同状态或备注时，先按该表最后一次提交的答卷合并，非冲突内容均保留。分别验证关闭提示或直接退出后仍保留合并结果、改选微信或游客侧时只改冲突项，以及提示打开期间另一设备提交后，旧选择被拒绝且新提交仍可见。[微信官方隐私授权文档](https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/PrivacyAuthorize.html)
   - **登录弹窗内的两个协议链接都打开小程序内置正文**（《用户协议》《隐私政策》摘要），不再跳转微信官方隐私指引；关闭正文后回到登录弹窗，勾选状态与登录态都不变。「我的」页的「隐私政策」仍走 `wx.openPrivacyContract` 打开后台正式指引，保留合规入口。`Taro.requirePrivacyAuthorize` 只在真正登录时调用，用于触发微信官方隐私授权。
8. 在微信「我的」分别测试「上传头像」与「使用当前微信头像」。后者打开微信选择器，由用户选择当前头像；更新微信头像后可再次选择，应用不会主动读取。A 保存后，已入表的 B 在首页卡片发起人、详情页成员名单、逐日列表与浮窗看到新头像，刷新后生效。同一账号换设备也能看到。未入表的访客请求头像应返回 404。删除后各处恢复默认首字。旧版仅本机保存的头像需由用户重新选择后发布。昵称填写仍可选，保存后同表可见。[微信头像昵称填写文档](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/userProfile.html)
9. 核对微信后台将后端 HTTPS 域名同时加入 `request` 和 `downloadFile` 合法域名，以及备案和类目。在实际 AppID 的微信后台填写并发布《小程序用户隐私保护指引》，如实写明游客标识、微信账号标识、头像与昵称、选中照片、日期标注、备注的用途和可见范围，填写实际保存期限、运营者联系方式及删除和撤回同意方式。项目内自带用户协议和隐私政策摘要，原生入口通过 `wx.openPrivacyContract` 打开后台的正式指引。配置后用未授权的测试身份验证官方弹窗或拒绝行为，将验证结果交给用户。
   - **隐私类型必须逐项对应**（否则调用相关接口直接报 `errno: 112 api scope is not declared in the privacy agreement`）：`<button open-type="chooseAvatar">` 与 `<input type="nickname">` 对应「收集你的昵称、头像」；`wx.chooseMedia`（相册上传头像）对应「收集你选中的照片或视频信息」。按[隐私接口与处理信息对照表](https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/miniprogram-intro.html)填写，其余项按实际是否使用勾选。开发阶段可在微信开发者工具勾选「不校验合法域名」或用 `wx.getPrivacySetting` 观察 `needAuthorization`，但发布前必须在后台真实声明。
   - 微信小程序的业务接口使用 `request`，头像下载使用 `downloadFile`。预览使用平台注入的后端域名 `https://<项目>.dev.coze.site`，正式发布使用部署后的正式域名。将对应环境的域名同时加入微信后台的两类合法域名。

在项目根目录运行 `pnpm test` 可执行前端测试及后端集成测试。只跑后端可用 `pnpm --filter server test`。后端测试先构建 NestJS，再启动 HTTP 服务并连接临时 PostgREST 测试替身。合并事务可在空测试数据库完成两步迁移后运行 `server/tests/wechat-link.test.sql`，测试数据随事务回滚。实际微信凭证交换与原生卡片需要平台和真机复验。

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

下表是本批部署后的接口。NestJS 代码位于 `server/src/polls/`，全局前缀 `/api`（与 `src/network.ts` 的 `PROJECT_DOMAIN + '/api/...'` 对应）。`main.ts` 的 `HttpStatusInterceptor` 将 POST 默认 201 改为 200。

- **请求头**：`/api/hello`、`/api/health` 和 `POST /api/profile/guest` 可匿名访问。其他业务接口使用 `Authorization: Bearer <游客令牌>`，缺失或无效返回 **401**。服务端使用安全随机数签发令牌，数据库只保存摘要，前端只将令牌存于本机（`schedule-voter2.session.v2:<编码后的后端地址>`，存储不可用时留在会话内存）。
- **成功响应**：HTTP 200，body 为 `{ "status": "success", "data": ... }`。
- **错误语义**：参数不合法 **400**；未加入的人提交答卷或普通成员编辑活动返回 **403**；写入的目标表不存在返回 **404**；版本不一致或底层 CAS 并发失败返回 **409**；口令查询超过每身份 30 次/分钟返回 **429**。

| 方法 | 路径 | 请求体（JSON） | 返回 `data` | 说明 |
| --- | --- | --- | --- | --- |
| POST | `/api/profile/guest` | 无 | `{ token }` | 建立访客会话，默认昵称「临时访客」；响应禁止缓存 |
| GET | `/api/profile` | 无 | `{ id, nickname, wechatLinked? }` | 读取当前会话档案，微信会话返回 `wechatLinked: true` |
| GET | `/api/profile/home` | 无 | `{ profile, polls }` | 一次读取会话资料和本人统计表摘要，响应禁止 HTTP 缓存；前端可在本机复用同一会话的摘要 |
| POST | `/api/profile/wechat` | `{ code }` | `{ status: 'linked', token, profile, firstLogin, conflictCount }` | 仅从游客发起，服务端通过微信 `code2Session` 校验并立即合并，冲突默认采用较晚提交的答卷 |
| POST | `/api/profile/wechat/merge` | `{ preference }` | `{ status }` | 使用本次登录签发的会话，15 分钟内可选 `latest`、`guest` 或 `wechat`。改选前校验合并后的答卷版本，返回 `resolved`、`stale` 或 `unavailable` |
| POST | `/api/profile/logout` | 无 | `null` | 撤销本设备的微信会话，其他设备的会话继续有效 |
| POST | `/api/profile/rename` | `{ nickname }` | `{ id, nickname }` | 校验 trim 后 1–20 字符；同步更新本人所有成员记录昵称 |
| POST | `/api/profile/avatar` | `{ image }` | `{ avatarRevision }` | 微信已登录账号可上传 base64 图片或传 `null` 移除；单张源图至多 4 MB，后端只保留不带元数据的 96×96 JPEG 缩略图 |
| GET | `/api/profile/avatar` | 无 | JPEG | 仅可读自己的头像 |
| GET | `/api/polls` | 无 | `PollListItem[]` | 仅含本人发起或已加入的表，按 `createdAt` 降序，摘要按已提交成员计算 |
| POST | `/api/polls` | `{ title, candidateDates, requestId? }` | `PollDetail` | 主题 1–32 字符，日期非空，忽略旧备注。请求编号为 8–80 位字母、数字、下划线或短横线。同一发起人相同请求返回同一张表，编号复用但内容不一致返回 409 |
| GET | `/api/polls/by-code/:code` | 路径参数 `code` | `PollListItem \| null` | 按 6 位数字字符串查询摘要，找不到返回 `data: null`；首页的口令入口直接调用 `join` |
| POST | `/api/polls/join` | `{ code }` | `PollDetail \| null` | 口令匹配即写入成员记录，表出现在访客列表中；重复加入保留原答卷，找不到返回 `data: null` |
| POST | `/api/polls/join-detail` | `{ code }` | `PollDetail \| null` | 分享卡片入口，沿用口令校验及限流，加入后直接返回该表详情 |
| GET | `/api/polls/:id/summary` | 无 | `PollListItem \| null` | 已加入成员可读摘要；无权限或找不到返回 `data: null` |
| GET | `/api/polls/:id` | 无 | `PollDetail \| null` | 已加入成员可读详情；无权限或找不到返回 `data: null` |
| GET | `/api/polls/:id/members/:memberId/avatar` | 无 | JPEG | 仅同表成员可读；成员行 ID 来自当前表，未加入或头像不存在返回 404 |
| POST | `/api/polls/:id/answers` | `{ answers, notes?, expectedVersion }` | `PollDetail` | 已加入成员可整份替换本人答卷，状态仅 `free/tentative/busy` 且日期属于候选日期，忽略新备注，只有显式空答卷加空备注对象才清除历史逐日备注。首次和后续提交均透传最近一次详情的 `answerVersion` |
| POST | `/api/polls/:id/edit` | `{ title, note?, addedDates, expectedVersion }` | `PollDetail` | 表不存在 **404**；非发起人 **403**；`expectedVersion` 与当前 `editVersion` 不符 **409**；校验标题及追加日期后按 `edit_version` CAS 更新并合并排序 `addedDates` |

详情的 `members[].id` 是该表的公开成员行 ID。`answerVersion` 是本人答卷的版本字符串，`editVersion` 仅返回给发起人；远程仓库只透传版本，数据库按整数列做 CAS。`memberCount` 表示已加入人数，`submittedCount` 表示当前有至少一个日期状态的人数。推荐、各日分母和全员有空都以 `submittedCount` 为准。

微信首次绑定保留当前档案。已有微信账号时，在同一数据库事务内重归属统计表与成员记录，撤销被绑定的游客令牌并签发本设备会话。已有微信昵称优先，账号昵称仍为默认值时保留游客自填昵称。微信 `openid` 与会话摘要只在服务端使用，`session_key` 不保存或下发。绑定成功后的档案包含 `wechatLinked: true`。若绑定已成功但网络未收到结果，再次用同一微信登录可找回记录。

### 前端切换与本地/云端隔离

- 注入点：`src/services/poll.ts`。判断 `typeof TARO_APP_DATA_MODE !== 'undefined' && TARO_APP_DATA_MODE === 'remote'`：成立则 `createRemoteRepository()`（`src/services/remote/repository.ts`），否则 `createLocalRepository(deviceStorage)`（`src/services/local/repository.ts`）。
- `TARO_APP_DATA_MODE` 在 `config/index.ts` 由 `config/build-settings.cjs` 统一注入，所有构建默认 remote；仅显式设置 local 才使用本地演示仓库（数据键 `schedule-voter2.local.v1`），未编译 Node 测试除外。远程微信/TT 打包缺失 HTTPS 后端 origin 时拒绝构建；正式微信版本拒绝使用演示仓库。
- 平台预览与部署默认 remote，部署明确拒绝 local。只想演示时可以 `TARO_APP_DATA_MODE=local coze dev`，不得上传该演示包。微信正式发布包必须在正确后端域名下重新构建并提交审核。
- 远程模式页面文案按 `dataMode === 'remote'` 区分：结果页标签「云端记录」、首页计数后缀「· 云端」、分享弹窗「邀请好友填写」。数据库从不写入演示数据（`is_demo` 恒为 `false`），`isDemo` 字段保留用于兼容本地演示仓库。

### 首页缓存与分享入表

- **本机快照**：`GET /api/profile/home` 成功后，远程仓库把 `{ token, homeScope, home: { profile, polls } }` 写进 `schedule-voter2.session.v2:<编码后的后端地址>`（对象形式，微信存储直接可用）。`homeScope` 取构建期 `PROJECT_DOMAIN`；作用域或令牌不一致时缓存作废。
- **首屏顺序**：同一会话再次打开时先渲染快照并显示「正在加载最新内容…」，刷新成功后覆盖；失败保留快照并提示「更新失败，显示上次内容。点击重试」；当前会话收到 401 立即清空旧身份和缓存，首页和资料读取换新会话重试一次，写请求不自动重放。
- **分享入表**：分享路径为 `/pages/results/index?invite=<code>`，页面用 `POST /api/polls/join-detail` 一次完成「加入 + 取详情」，重复进入保留原答卷。首页口令加入仍走 `POST /api/polls/join`。建表和口令加入均返回完整详情，前端只在同一会话的内存中保留 15 秒，匹配表 ID 和一次性导航标识后消费。旧后端仅返回摘要、跳转失败或超时则正常请求详情。分享链接不带该标识。
- **头像缓存**。按带版本的完整图片路径合并下载，复用当前会话图片，超出 48 项时淘汰未在使用的旧项。身份变更、退出和当前会话失效时清空，H5 释放 Blob URL。
- **无保活请求**：首页与分享入口都不额外发 `/api/profile` 或 `/api/polls`。
- 单元验证见 `tests/weapp-runtime.test.cjs`（wx 风格存储与请求层测试）。注意 `src/services/poll.ts` 在模块加载时即按 `TARO_APP_DATA_MODE` 选定仓库，测试必须先设 `globalThis.TARO_APP_DATA_MODE` 再 require。

### 数据库、环境变量与上线核对

- **表结构与事务**：按 [平台环境核验](#平台环境核验) 逐项核对，确认业务四表保持 RLS 开启且无 policy，前端 bundle 无 Supabase URL、数据库凭据或微信 AppSecret。
- **服务端环境变量**：由 `server/src/platform-env.ts` 的 `loadPlatformEnv()` 从平台环境（`coze_workload_identity`）加载 `COZE_SUPABASE_URL`、`COZE_SUPABASE_SERVICE_ROLE_KEY` 等。`WECHAT_APP_ID` 与 `WECHAT_APP_SECRET` 也配置在服务端。微信接口见 [小程序登录](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/login.html) 与 [code2Session](https://developers.weixin.qq.com/miniprogram/dev/server/API/user-login/api_code2session.html)。
- **微信构建与部署**。2027-01-02 的平台日志显示 `build_wechatmini` 和 `image` 分开执行。后端镜像的 `deploy_build.sh` 运行 `pnpm validate` 和 `pnpm build:server`，检查 `deploy_run.sh` 所需的 `server/dist/main.js`，启动端口为 `5000`。不要在镜像阶段调用全量 `pnpm build` 或拉取前端域名。
- **小程序包核验**。远程微信和 TT 构建仍要求 `PROJECT_DOMAIN` 或 `COZE_PROJECT_DOMAIN_DEFAULT` 提供后端 HTTPS origin。本地真机打包可显式指定 `PROJECT_DOMAIN=https://<后端域名>`。平台打包成功不代表已接入正式后端，需核对实际微信包的请求目标。TRAE AI 只做代码修改和本地验证，部署由用户手动操作。
- **提审前核对**：在实际 AppID 下按本文件验收步骤核对核心游客流程、真实微信登录、原生分享、隐私指引生效、后端合法域名、类目与备案。
