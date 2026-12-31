# MoviePilot-Frontend

_中文 | [English](README_EN.md)_

[MoviePilot](https://github.com/jxxghp/MoviePilot) 的前端项目，最低支持 Node.js `20.19`，推荐使用 Node.js `24`。

## 特性

- 基于 Vue 3 和 Vuetify 3 构建的现代化界面
- 使用 Vite 作为构建工具，提供快速的开发体验
- 支持多语言（中文/英文）
- 完整的插件系统支持，包括远程组件动态加载

## 开发部署

### 推荐的IDE设置

[VSCode](https://code.visualstudio.com/) + [Volar](https://marketplace.visualstudio.com/items?itemName=johnsoncodehk.volar) (并禁用 Vetur).

### 配置Vite

请参阅 [Vite 配置参考](https://vitejs.dev/config/).

### 依赖安装

```sh
yarn
```

### 开发运行

```sh
yarn dev
```

### 编译打包

```sh
yarn build
```

### 发布记录

GitHub Actions 发布时自动生成原始 changelog 列表，保留提交标题、链接及真实 GitHub `@作者`，
仅过滤 Merge 和自动发布快照，不分类、不总结，不生成其它章节。
同版本重打包原位更新 Release 和 `dist.zip`。用户功能说明由后端 Release 维护。
生成器为 `scripts/release_notes.py`，离线契约用例为 `scripts/test_release_notes.py`。

### Web 媒体播放

仪表板最近入库、继续观看和媒体详情页的在线播放共用 MP Web 播放器，
复用 App 的媒体服务器详情、取流、字幕和播放进度接口，不按服务器品牌限制入口。
播放及选集始终携带 MoviePilot 中的服务器配置名；媒体库目录卡片用于浏览目录。
浏览器通过 MP 的媒体代理获取内容，适用于 HTTPS、反向代理和子路径部署。
浏览器优先直放可解码的原画。对于不支持的封装、视频或默认音轨，以及原画解码失败的情况，
播放器会尝试同一版本的兼容转码，也可在「版本」中手动切换。Safari 使用原生 HLS。
外部媒体服务器需要能提供时长和支持 Range 的原片，MP 需要有可用的 FFmpeg 编码器。
MP 按需生成 480p / 720p 自适应 H.264 和 AAC 分片。内建库沿用分库的「允许按需转码」设置。

### 单元测试

```sh
yarn test:run
yarn test:coverage
```

测试文件组织、共享测试设施、HTTP mock、覆盖率门禁和新增用例规范见[单元测试架构](docs/testing.md)。

ESLint、Prettier、Node 兼容范围及渐进式 CI 门禁见[前端代码质量工具链演进](docs/code-quality.md)。

### 静态运行

1. 使用 `nginx` 等Web服务器托管 `dist` 静态文件，nginx配置参考 `public/nginx.conf`。

2. 使用 `node` 命令直接运行`service.js`，默认监听 `3000` 端口，设置环境变量 `NGINX_PORT` 来调整运行端口。

```shell
node dist/service.js
```

### 模块联邦功能

MoviePilot 现已支持模块联邦（Module Federation）功能，允许插件开发者创建可动态加载的远程组件，实现更丰富的插件用户界面。

- [模块联邦开发指南](docs/module-federation-guide.md) - 如何开发远程组件插件
- [插件前端 SDK v1](docs/plugin-frontend-sdk.md) - 宿主能力、公开类型与原生订阅管理
- [模块联邦问题排查指南](docs/federation-troubleshooting.md) - 常见问题和解决方案
- [插件远程组件示例](examples/plugin-component/) - 开发插件组件的完整示例项目
