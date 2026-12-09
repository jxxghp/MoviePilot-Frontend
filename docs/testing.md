# 单元测试架构

MoviePilot-Frontend 使用 Vitest 运行单元测试和组件测试，使用 jsdom 提供 DOM 环境。测试代码参与 TypeScript 类型检查，但不作为生产构建入口。

## 音乐全局开关回归

`MUSIC_ENABLE` 缺省为开启，只在显式关闭时隐藏音乐能力。复用系统设置、搜索、推荐、路由与媒体来源的现有 spec，覆盖关闭后隐藏音乐设置和入口、阻止管理员直达音乐页面、保留影视来源与已保存音乐偏好，以及重开恢复。媒体模块过滤后为空时整组隐藏。

后端支持 `MUSIC_SITE_ACCESS_ENABLE` 时，关闭音乐后仍可单独保留站点签到与账号状态刷新。该选项默认关闭，保存时保留音乐关闭状态；旧后端不展示或提交未知字段。

布局和保存流程还需在桌面及手机宽度的真实浏览器验证：进入“设定 → 高级设置 → 媒体”，切换并保存，检查歌词和识别设置、导航及直达链接；确认隐藏配置没有被清空，切换过程没有音乐 API 请求或控制台异常。

## 测试类型

- 单元测试覆盖纯函数、store、composable、路由规则和独立模块的输入、输出及副作用。
- 组件测试挂载 Vue 组件或页面，覆盖 props、emits、用户交互、可见 DOM、Router、Pinia、HTTP 请求和生命周期清理。
- PWA、Service Worker、模块联邦远程入口、真实布局、拖拽和浏览器原生能力由真实浏览器验证，不由 jsdom 测试单独证明。

## 目录结构

业务 spec 与源码共置在对应责任域的 `__tests__/` 目录中，文件名与被测源码保持一致并使用 `*.spec.ts`：

```text
src/
├── pages/
│   ├── discover/
│   │   ├── index.vue
│   │   └── __tests__/index.spec.ts
│   └── music/
│       ├── index.vue
│       └── __tests__/index.spec.ts
├── stores/
│   ├── auth.ts
│   └── __tests__/auth.spec.ts
├── utils/
│   ├── permission.ts
│   └── __tests__/permission.spec.ts
└── views/dashboard/
    ├── MediaRecommend.vue
    └── __tests__/MediaRecommend.spec.ts
```

跨业务 spec 复用的测试设施位于 `tests/`：

```text
tests/
├── setup.ts
└── support/
    ├── render.ts
    ├── factories/
    └── msw/
        ├── server.ts
        └── handlers/
```

- `tests/setup.ts` 注册 DOM matcher、MSW 生命周期、浏览器 API stub 和每例清理逻辑。
- `tests/support/render.ts` 提供带 Vuetify、i18n、Router 和 Pinia 的标准渲染入口。
- `tests/support/factories/` 按业务对象提供最小有效测试数据工厂。
- `tests/support/msw/handlers/` 按业务域定义 HTTP handler；`server.ts` 只负责 MSW server 实例。
- `tests/support/msw/response.ts` 显式构造主程序普通 API 的成功或业务失败 envelope。
- spec 通过 `@tests/*` 访问共享测试设施，通过 `@/*` 访问生产源码。

## 工具职责

- Vitest 提供 runner、断言、mock、fake timers 和覆盖率执行入口。
- Vue Test Utils 用于 Vue 特有的 props、emits、slots 和局部组件控制。
- Testing Library、jest-dom 和 user-event 用于按角色、可访问名称和用户操作验证可见行为。
- MSW 在 HTTP 边界拦截真实 API 客户端请求。未声明请求会使测试失败，测试不得访问真实后端或外网。
- `@pinia/testing` 用于依赖 store 的组件测试；store 自身使用真实 `createPinia()` 测试。

## 编写规范

- 一个 spec 对应一个主要源码文件；测试名称描述可观察行为或业务规则。
- 组件测试断言可见 DOM、emits、路由、请求和持久化结果，不读取组件私有状态或私有方法。
- 纯逻辑优先直接调用；依赖生命周期、provide 或 inject 的 composable 通过宿主组件挂载。
- HTTP handler 和 factory 按业务域拆分，不建立包含所有接口或所有数据字段的全局万能 mock。
- 只在与当前断言无关或无法由 jsdom 正确执行时 stub 子组件、浏览器能力或第三方重型组件。
- 每个用例保持独立，不依赖文件执行顺序；timer、mock、storage、DOM 和未完成请求由全局 setup 恢复。
- 不使用大面积快照或覆盖率占位用例。

## HTTP 响应夹具

主程序普通 API 使用固定的 `{ success, message, data }` envelope。MSW handler 必须通过
`apiJson(data)` 或 `apiFailureJson(message, data)` 显式声明成功或业务失败，不得在全局 setup 中改写
`HttpResponse.json()`、自动包装裸数据或补齐缺失字段。这样测试夹具与当前后端协议不一致时会直接失败，
不会由兼容层掩盖。

HTTP 4xx/5xx 的原始错误体、插件自定义端点和其他明确不使用主程序 envelope 的协议继续直接调用
`HttpResponse.json()`。是否使用 envelope 由端点契约决定，不根据状态码或载荷形状自动猜测。

## 测试性能

- 根据逐文件和逐用例耗时日志识别热点，不按文件行数或用例数量机械拆分。
- 业务测试可以对与断言无关的第三方重型 UI 边界使用局部 test double，但必须保留 props、emits、
  `v-model`、可访问名称及被测业务使用的值类型；不得以直接赋值组件私有状态替代用户交互。
- 优先减少动画、布局、定位和重复挂载等 jsdom 无法证明的成本。真实组件集成仍由代表性组件测试或浏览器回归负责。
- 优化前后使用同一命令和 reporter 比较 focused 文件与热点用例；只有保持断言和业务契约后取得稳定收益才保留优化。

## 新增测试

1. 先查已有入口、输入和失败路径，优先扩充现有用例或参数表。确需新文件时，业务测试在被测源码所在目录的 `__tests__/` 中创建同名 `*.spec.ts`；工具链配置契约测试放在 `tests/config/`。
2. 纯函数、store 和无渲染模块直接使用 Vitest；Vue 组件使用标准渲染入口。
3. 需要 HTTP 请求时，在 `tests/support/msw/handlers/<domain>.ts` 增加对应 handler。
   主程序普通 API 响应使用 `apiJson()` / `apiFailureJson()`；只有明确的非 envelope 协议才直接使用
   `HttpResponse.json()`。
4. 需要结构化业务数据时，在 `tests/support/factories/` 增加最小工厂。
5. 核心覆盖范围发生变化时，同步更新 `vite.config.ts` 的 `coverage.include`。
6. 提交前按影响面运行测试、类型检查、lint 和生产构建；覆盖率报告按需本地执行。

## 测试维护与退役

- 每个 spec 有明确的主要源码 owner。回归测试归回所属组件、store 或 composable，不按 issue、审查批次持续增加补充文件；跨模块流程由一个明确的业务入口负责。
- 单文件辅助函数就地保留，确有跨文件消费者的工厂、handler 和替身才提取到同域 support 或 `tests/support/`。禁止静态导入、重新导出或字面量动态加载其他 `.spec` / `.test` 入口，ESLint 随现有 lint 门禁检查。
- 每次修改测试都审查相邻覆盖：入口、输入、前置状态与 mock 相同且断言被完整包含时合并；不同权限、异步时序、取消、平台及失败路径不能只因名称或函数体相近而删除。
- 功能或组件明确下线时同步移除专属测试、fixture、handler、快照和无消费者的 support。删除重复测试说明保留的等价覆盖；撤销行为则说明已下线的契约。公开 SDK、会话隔离和安全边界不能仅因年代久远退役。
- 优先断言用户可见行为、请求、路由和持久化结果。不为文档标题、自然语言措辞或私有变量名追加精确字符串检查；公开协议、机器执行配置与稳定安全约束继续保留契约验证。
- 删除或合并后检查受影响文件的收集项、行为及相关分支覆盖；共享 setup、render 或全局 handler 改动运行全量。不得新增 skip、放宽基线或削弱断言来换取通过。

PR 的测试维护栏记录新增风险、复用的既有覆盖、合并/退役或保留依据，以及实际验证结果；
未涉及测试时注明不适用，不要求每个 PR 都新增或删除用例。测试规范只维护长期约定，
具体缺陷复现写入所属用例、issue 或 PR，不持续向本文追加修复流水账。

每月由相关模块维护者根据成功 CI 的逐文件/逐用例耗时和失败记录审查热点、偶发失败、
重复挂载及过期 fixture，将清理纳入对应业务变更或独立维护 PR。比较执行成本和行为覆盖，
不规定增删比例、数量上限或删除配额，也不为每条文字规则另建一个契约测试。

## 配置边界

Vitest 收集 `src/**/__tests__/**/*.spec.ts` 和 `tests/config/**/*.spec.ts`。测试模式保留 Vue、Vue JSX、Vuetify、自动导入、自动组件和 i18n 插件，并禁用 PWA、模块联邦和 top-level-await 构建插件。配置契约测试随全量测试执行，但不加入业务源码覆盖率统计范围。

当前核心覆盖范围在 `vite.config.ts` 的 `coverage.include` 中显式维护，覆盖率报告写入 `coverage/`。覆盖率配置保留给本地质量分析，不作为 GitHub Actions 的单元测试门禁。

## 命令与 CI

```sh
yarn test          # watch 模式
yarn test:run      # 默认并行四个 shard 单次运行
yarn test:run --serial # 单进程运行，适合排查顺序或共享状态问题
yarn test:coverage # 单次运行并检查覆盖率
yarn test:lint-config # 聚焦执行 ESLint 配置契约测试
yarn typecheck
yarn lint
yarn build
```

`yarn test:run` 默认并行执行四个 Vitest shard，本地全量测试和 CI 使用同一个入口。传入 `--shard=1/4` 之类的显式分片参数时只执行对应 shard；`yarn test:run --serial` 强制单进程运行。传入测试文件或名称过滤条件时自动使用单进程，避免聚焦测试因文件数不足而无法分片。

`Frontend Tests` 工作流使用 Node 24 LTS 和 frozen lockfile，在面向 `v3` 的 Pull Request、推送到 `v3` 和手动触发时运行。`lint` 与 `typecheck` job 分别执行全仓只读 ESLint 和类型检查，并与四个 Vitest shard 并行运行。单元测试 matrix 通过统一入口执行，成功用例的标准输出默认静默，失败详情仍保留。CI 不要求覆盖率达标；覆盖率可按需在本地运行 `yarn test:coverage`。变更文件格式检查依赖 Pull Request 的 base/head SHA，因此只在 Pull Request 事件运行。

Pull Request 始终执行完整门禁；所有检查成功后，`CI proof` job 将实际测试的模拟合并提交 SHA 记录在 job 名称中。合并后的 push 先执行轻量 `reuse` 检查：只有对应 PR 的同一工作流最新运行成功、模拟合并提交基于本次 push 前的目标分支、PR head 一致且代码树完全相同，才跳过重复的 lint、typecheck 和单元测试。该判定同时适用于 merge、squash 和 rebase 后代码相同的合并；直接 push、手动触发、强制推送、目标分支变化、证明缺失或 GitHub API 查询失败均继续执行全量检查。首次上线前的旧 PR 没有 `CI proof`，合并后也会补跑全量。`build.yml` 的构建发布触发规则保持独立。

Prettier 和 Node 兼容范围按[前端代码质量工具链演进](code-quality.md)继续渐进接入，新增测试代码不得引入新的 lint 或格式问题。
