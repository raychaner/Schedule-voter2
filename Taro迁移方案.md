# 哪天有空统计表 · Taro 全量迁移方案

2026-12-26。用户反馈 TRAE 编程轻量版不支持当前原生微信小程序的在线预览，希望后续能在 TRAE 中边修改边调试，已确定迁移方向为 Taro。本文是已确认的实施计划；T4 已完成本地回归及原生源码清理，待 TRAE/微信实际验收，迁移代码已推送 GitHub main（2026-12-26 核对远端为 14ea04a）。原生基线保留在 Git 历史。

## 1. 目标与范围

- 将现有原生 WXML/WXSS/TypeScript 小程序完整迁移到 Taro，保持原有三条页面路由、Stitch UI、业务规则和验收结果。不另设定档功能，不扩大产品范围。
- 迁移基准为已验收的原生第五阶段：GitHub `main` 提交 `65f28db13a0130fda29c70a27cd60fab68ff10ad`。以此版本及设计参考比对，不用 AI 重新猜测需求。
- Taro 模板、版本、Node 环境、包管理器、启动和部署脚本以当前 TRAE 编程轻量版实际可预览的小程序模板为准，不盲目固定到最新版本。优先 React + TypeScript，使用 Taro 基础组件和普通样式，不引入额外组件库或状态管理框架，除非模板本身确有要求。
- 优先实现 TRAE 可在线预览；同时保留微信小程序编译产物，可在微信开发者工具和真机验证。H5 若是 TRAE 实际预览目标，则作为同一份 Taro 源码的额外构建目标，不另做独立网页产品；预览环境的本地数据不等同于微信端或正式数据库。

## 2. 第零步：先验证模板兼容性（原计划与 T0 历史记录）

在开始迁移前，用户在 TRAE 中创建一个最小的空白 Taro 微信小程序（一个可显示文字的页面即可），确认在线预览成功，导出其完整代码或提供相应模板文件；确认 `package.json`、锁文件、构建配置、页面路径、预览与部署指令、Node 版本及是否包含平台特定的配置。若直接导入官方 Taro 模板也能验证成功，可使用该模板。

### 已获取 TRAE 实际模板（2026-12-26）

用户提供导出的 `project_20261226_001431.tar.gz`；已静态检查归档结构、依赖锁、配置与脚本，未执行归档内代码、未覆盖原项目。模板详情：

| 项目 | 实际配置 |
| --- | --- |
| TRAE 模板 | `.coze` 中声明 miniprogram / taro，模板版本 0.1.9 |
| Node / 包管理器 | Node.js 24（平台要求），pnpm 9.0.0，lockfileVersion 9.0 |
| 前端 | Taro 4.1.9 + React 18.3.1 + TypeScript 5.9.3 + Vite 4.5.14（按锁文件） |
| 样式 | Tailwind CSS 4、weapp-tailwindcss、Less；保留模板构建插件，迁移业务样式不额外引入 UI 框架 |
| 后端骨架 | pnpm workspace 中的 NestJS 10.4.20，server/；已包含 PostgreSQL/Drizzle、coze-coding-dev-sdk 等依赖，但尚未验证数据库实例或连接 |
| TRAE 在线预览 | `pnpm dev` 并行运行 `dev:web`（Taro H5）与 `dev:server`（NestJS），默认前端 5000、后端 3000，H5 /api 代理至后端 |
| 微信小程序 | `pnpm build:weapp`，默认产物 dist/，project.config.json 的 miniprogramRoot 为 ./dist |
| 其他构建 | `pnpm build:web` 默认产物 dist-web/；模板默认还包括抖音 dist-tt/，此项目不新增抖音功能或发布渠道 |
| 平台接入 | `.cozeproj/scripts`、`.coze`、Vite HMR、src/presets/、src/network.ts、pnpm 依赖补丁、锁文件及 server/ 骨架均需保留或审查兼容后适配 |

模板使用 H5 模拟导航及预览容器，应检查 `navigationStyle: custom` 时是否隐藏模板导航，避免与原有自绘页头重复。原 UI 的 rpx/px 迁移须在 H5 和微信两个目标检查，不因模板的默认样式改造设计。网络请求沿用平台 `Network.request`、`PROJECT_DOMAIN` 注入机制，真实后端在 T5 接入；本地仓库在 T1–T4 仍是数据来源。

**公开仓库安全：** 归档包含专用 .git/ 历史和 key/private.appid.key（本次为零字节占位，未来可能含真实上传私钥）。绝不能复制归档 .git/、key/、真实 .env 文件、私有项目配置、缓存、构建产物或数据库内容进入项目公开 Git 历史；模板 .gitignore 默认并未启用 key/ 和 .env.local 排除，迁移时必须保留并扩充本项目更严格的忽略规则。.coze 属构建元数据，.npmrc 须确认无凭据再复制，项目 AppID 使用现有项目配置，不采用空白模板 AppID。生产凭据只在 TRAE 环境变量中配置。

T0 核对时本机为 Node v22.14.0、有 Corepack 但没有直接可用的 pnpm 命令；当时尚未运行模板的本地 H5/微信构建。T4 已完成两端直接 CLI 构建，当前进度以本文末尾与开发进度为准。T0 的静态检查完成，仍需用户确认空白模板的 TRAE 实际在线预览成功，并在 T1 使用与平台一致的工具链完成编译和回导验证。不得把静态检查称为实际构建通过。

验证目标：

1. 在 TRAE 内可预览、修改文字后可刷新，保存后的源文件可以同步或导出。
2. 获取微信小程序的实际编译命令及产物目录；确认可以用已有 AppID 在微信开发者工具中打开产物。
3. 确认 TRAE 使用原生小程序预览还是 Web/H5 预览；不通过伪造脚本或只生成截图声称兼容。
4. 此阶段不开发数据库、不重写现有页面，也不发布正式小程序。

## 3. 版本管理与目录

用户已确认不继续维护原生版本，不建立独立迁移分支，直接以 GitHub `main` 作为 Taro 开发主线。原生第五阶段可通过历史提交查看，不强推覆盖历史。同步前继续检查凭据及构建产物。

T4 当前主要结构（省略模板内置组件和细分样式文件）：

```text
Schedule-voter2/
  config/                 # Taro 配置（保留 TRAE 模板要求）
  src/
    app.tsx
    app.config.ts
    app.css
    schedule.css
    sitemap.json
    pages/
      home/index.tsx
      create/index.tsx
      results/index.tsx
    components/
      candidate-calendar/
      poll-card/
      schedule-ui/
    services/
      poll.ts
      local/repository.ts
      local/storage.ts
      local/storage-adapter.ts
      mock/polls.ts
      platform/
    types/poll.ts
    utils/
    assets/icons/
    network.ts
    presets/
  server/src/             # NestJS 空骨架
  .coze
  .cozeproj/scripts/
  tests/
    taro-local.test.cjs
    taro-pages.test.cjs
  pnpm-lock.yaml
  pnpm-workspace.yaml
  package.json
  project.config.json
```

页面各自保留样式和必要页面配置。生成的 dist、缓存和依赖不提交；保留锁文件，生产与预览配置区分。微信开发者工具的 miniprogramRoot 指向实际微信编译产物；同一个 AppID 保留，不能改成其他 AppID。旧 `miniprogram/` 在迁移期间仅作只读对照，已于 T4 清理；原生历史可由 Git 提交查阅，当前只有一套 Taro 业务源码。

## 4. 逐层迁移，而不是业务重写

| 现有内容 | Taro 实现 | 验收要点 |
| --- | --- | --- |
| WXML、页面配置 | TSX、Taro View/Text/Button/Input/ScrollView、app.config.ts | 原三条页面路由、结构、文案和交互一致 |
| WXSS 及图标 | SCSS/CSS、原 SVG 资源 | 现有配色、栅格、按钮、日历、弹窗；检查 rpx/px 换算、屏幕尺寸以及 H5/微信端差异 |
| Page/Component、setData | React 函数组件、局部 state、事件及生命周期 Hooks | 页面返回刷新、表单草稿、提交中防重复点击、按键反馈 |
| wx API | Taro API 与必要的平台适配 | 导航、缓存、剪贴板、安全区和胶囊、长按、原生返回保护、昵称输入；微信专有能力在微信端测试，H5 使用明确的兼容方式 |
| types、utils | 迁移现有纯 TypeScript 文件 | 日期、统计、三态、未回答及推荐并列规则不改变 |
| services/local、服务接口 | 继续沿用 PollRepository/IdentityRepository，只替换设备存储适配层 | 身份、提交、权限、备注、重启、失败重试均保持 |
| tests | 保留纯逻辑和仓库测试，重写原生 Page/WXML 专用测试 | 既有 20 项所覆盖的行为不遗漏，新增 Taro 构建及 UI 交互验证 |

注意：Taro 的组件、样式、长按和生命周期不与 WXML 完全相同；需要实际回归，不能仅逐句机械翻译。微信端原存储键 `schedule-voter2.local.v1` 与数据结构保持兼容；在相同 AppID 及相同存储环境中验证旧数据能否读出，不能读时明确告知并调查，禁止静默覆盖。H5 与微信端的数据隔离属预期行为。

## 5. 实施阶段及通过标准

| 阶段 | 实施内容 | 通过标准 |
| --- | --- | --- |
| T0. TRAE 兼容性验证 | 获取并核对能预览的真实 Taro 模板；确认编译/启动命令 | TRAE 实际在线预览可用、微信产物可生成 |
| T1. 骨架与共享基础 | 建立 Taro 编译结构、三路由、全局样式、安全区、图标、服务接口、设备适配 | 页面可切换、两个实际需要的构建目标都通过、导入 TRAE 再预览 |
| T2. 首页与新建 | 迁移首页、我的、编号加入、新建日历及确认返回弹窗 | 与 Stitch 和原生版对照；跨年日期、重复提交保护、昵称和编号校验通过 |
| T3. 汇总与个人标注 | 迁移日历、推荐、成员详情浮窗、橙色入口、个人标注、个人备注、发起人编辑 | 单击三态、长按不改变状态、备注窗外关闭、小笔、取消/保存、追加日期全数回归 |
| T4. 本地业务闭环 | 接回本地仓库、种子及身份，回归原生第五阶段 | 已有行为测试、持久化、权限、统计、异常处理均通过；TRAE 交互验收与微信模拟器验收 |
| T5. TRAE 后端 | 在用户实际 TRAE 项目中开通平台集成数据库并接替换服务实现 | 开发环境真实多人、数据隔离、服务端鉴权与幂等，正式环境无演示种子 |
| T6. 真机与上线 | 核对微信登录/游客、分享、隐私、类目与域名，真机测试 | 由用户确认，审核及部署前复核安全 |

每个阶段先交用户预览确认再继续。原计划尽早导入并在 T2–T4 持续使用 TRAE 实际预览；实际用户同意继续完成本地迁移，在线验收尚未完成，因此不能将 T4 本地构建视为 TRAE 已通过。当前 main 可直接导入；避免多人同时修改相同文件或自动同步造成冲突。

## 6. 后端及正式环境

保持原《重构方案》第五阶段的数据层契约（list、findByCode、findById、join、create、getDetail、saveAnswers、edit、getProfile、rename），客户端身份仅为本地演示；正式身份应由服务端鉴别。数据库开通、证书、真实接口和微信身份认证由 TRAE 项目环境确定，不能提前猜测驱动或硬编码连接地址。

公开 GitHub 仅同步代码、非敏感配置、数据库结构定义、测试和文档，不提交密钥、连接字符串的真实值、微信 AppSecret、真实答卷、数据库导出。密钥采用 TRAE 服务端环境变量。先审查差异再合并或发布。

参考：[Taro 编译与运行](https://docs.taro.zone/docs/GETTING-STARTED)、[Taro 编译配置](https://docs.taro.zone/docs/config/)、[Taro 页面组件](https://docs.taro.zone/docs/react-page/)、[TRAE 导入项目](https://docs.coze.cn/guides_import_from_github)、[TRAE 环境变量](https://docs.coze.cn/guides_environment_variables)。TRAE 文档未明确原生微信小程序预览兼容矩阵；当前不兼容结论来自用户实际使用，Taro 版本与平台专用模板需 T0 验证。

## T1 实施记录（2026-12-26，当时状态）

当前已引入真实 TRAE 模板、三个路由、全局样式骨架、原有图标和本地业务数据层；保留模板平台能力与原生基线。25 项自动测试通过（其中 5 项直接针对迁移后的仓库与存储）。TypeScript、ESLint、H5、微信和 NestJS 构建均已通过；本地依赖安装受沙箱链接权限限制未能完整结束，实际使用已落盘依赖完成直接 CLI 构建。原生界面尚未迁移，干净安装与 TRAE 真实预览仍待验证。用户随后明确同意继续 T2，在线预览尚待验证。详情见开发进度。

## T2 实施记录（2026-12-26，当时状态）

用户确认直接 Taro 化 main，不保留独立迁移分支。首页、我的、口令弹窗、昵称、新建表单、年月选择、候选日历、快捷选择、未保存返回提醒及提交重试已迁移。原生文件暂作参考；T3 再迁移完整汇总与个人标注，包括每日备注。T2 预览需与原生界面对照，H5 浏览器返回键的未保存拦截尚未实现，页面内返回仍支持三选项提醒。昵称修改使用跨端自定义浮窗替代仅微信原生可编辑对话框。

T2 本地验证：27 项测试全绿，TypeScript、ESLint、H5 与微信构建通过。实际视觉及 TRAE 预览待验收；本地依赖安装限制如 T1 记录。

## T3 实施记录（2026-12-26，当时状态）

汇总、个人标注、备注浮窗、日期详情、发起人追加候选日期、草稿保存与返回保护均已迁移，保留规则、SVG 与原 UI。H5 桌面鼠标长按提供兼容处理，连续标注不逐次弹 toast。分享仍为本地模拟。31 项自动测试、TypeScript、ESLint、H5 及微信构建均通过。实际 TRAE 视觉、手势与端到端验收仍待验证。下一阶段 T4 完整业务回归并清理原生源码/测试依赖。

## T4 实施记录（2026-12-26）

Taro 单一业务源码已完成，原生目录与专用测试清理，历史基线及设计参考保留；21 项 Taro 自动测试全部通过，覆盖跨身份业务闭环、统计、备注、发起人追加日期和异常重试。TypeScript、ESLint、H5、微信、NestJS 直接 CLI 构建通过。实际本地 H5 新建→标注→鼠标长按备注→提交→汇总→刷新复验通过，未回答含备注不计为有空。保留原 demo sitemap 禁止索引设置。T4 仍需用户完成 TRAE 预览与微信模拟器/真机验收；干净依赖安装尚未验证。用户自行提交并推送，GitHub main 已同步（14ea04a）；旧原生 58 个源码文件、旧 npm 锁文件及原生专用测试均已从当前源码树移除，21 项 Taro 复查测试全部通过；保留 TRAE 模板、忽略的编译产物和 Stitch 参考，不重写 Git 历史。详细清理检查见开发进度。下一步先在 TRAE 导入并验收，再进入 T5，按 [TRAE接棒](TRAE接棒.md) 约束操作，在真实 TRAE 环境接入平台数据库与服务端身份。
