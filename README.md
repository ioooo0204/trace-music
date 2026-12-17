# Trace 悦听

一个干净、够用的音乐播放器。聚合公开免费音源，无需登录，不保存本地音频。平台可能限制某些录音，具体以实际播放为准。

Windows 桌面端 + Android 手机端，同一份代码构建两个独立安装包。

## 特点

- **在线播放**：点开即听，本地只存收藏、歌单与播放状态
- **多平台聚合**：桌面可选 9 个在线音源和 3 个发行目录，Android 少一个 B站。按平台分批展示，失败时可以重试。
- **查原唱**：对照多个平台的歌名、艺人、版本、时长与排名，给出有证据的候选。点击「查原唱」可从翻唱标题回查发行记录。
- **整首和目录分开**：过滤已知不可播歌曲、试听和不足 60 秒的片段。目录结果只打开原平台，不加入播放队列。
- **繁转简**：港台曲库的繁体歌名歌手自动转简体，日文、韩文、英文保留原样
- **每日推荐**：聚合 Apple Music 各区域榜单，每天更新，不需要登录任何账号
- **榜单匹配**：点播和连续播放都尝试找同版录音。找不到时提示缺少整首音源，避免播放试听片段或同名翻唱。
- **音质偏好**：可选档位取决于歌曲和平台。平台只提供单一地址时按实际返回的音频播放。
- **歌词**：多源补齐（网易云原生 → LRCLIB 精确 → LRCLIB 模糊），支持逐行高亮、滑动调进度
- **播放模式**：列表循环 / 单曲循环 / 随机播放 / 顺序播放
- **收藏与歌单**：本地 SQLite 存储，支持新建、重命名、排序、删除
- **系统托盘 + 全局快捷键**：窗口最小化、游戏全屏时也能控制播放，快捷键可自定义

## 界面

- 发现（每日推荐）
- 排行榜（6 个区域热歌榜）
- 搜索（搜索历史 + 动态热门搜索）
- 我的音乐（我喜欢的、最近播放、我的歌单）
- 设置（音源、音质、主题、快捷键、检查更新）

## 运行要求

| 端 | 要求 |
|---|---|
| Windows | Windows 10 及以上，WebView2 运行时（安装包会自动装） |
| Android | Android 8.0 及以上，arm64-v8a |

## 下载

到 [Releases](https://github.com/ioooo0204/trace-music/releases) 拿最新版本：

- `Trace-Music_v0.4.1_x64-setup.exe` — Windows 安装包
- `Trace-Music_v0.4.1_android.apk` — Android 安装包

## 开发

### 环境

- Node.js 22+
- Rust 1.92+
- Windows 需要 VS Build Tools（C++ 桌面开发）
- Android 需要 JDK 21、Android SDK、NDK 27

### 本地跑起来

```bash
# 安装依赖
npm install

# 桌面端开发（同时起本地音源服务）
npm run tauri dev

# 只跑前端（浏览器里调试，音源走 127.0.0.1:8787）
npm run dev
npm run server
```

`npm run server` 会直接用 Node 跑 `server/index.ts`（需要 Node 22+，内置的
`node:sqlite` 才能用），监听 `127.0.0.1:8787`。

### 本地检查

```bash
npm test
npm run lint
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
```

### 构建

```bash
# Windows 安装包 → src-tauri/target/release/bundle/nsis/
npm run tauri build

# Android APK → src-tauri/gen/android/app/build/outputs/apk/
npx tauri android build --apk --target aarch64
```

## 架构

```
trace/
├─ src/                     前端（React + TypeScript）
│  ├─ components/           UI 组件
│  ├─ lib/                  音源适配、搜索、排序、歌词、更新
│  │  ├─ providers.ts       各平台数据映射
│  │  ├─ discoveryRequest.ts  共享检索地址和地区选择
│  │  ├─ discovery.ts       发行目录与公开录音适配
│  │  ├─ direct.ts          手机端直连实现
│  │  ├─ net.ts             统一网络层（两端差异只在这里）
│  │  ├─ search.ts          并行搜索 + 合并排序
│  │  ├─ rank.ts            原唱优先排序算法
│  │  ├─ lyrics.ts          LRC 解析
│  │  ├─ charts.ts          榜单与每日推荐
│  │  └─ update.ts          检查更新
│  ├─ store/                zustand 状态（播放器、音乐库、设置）
│  └─ hooks/                媒体键等
├─ server/                  本地音源服务（Node，桌面端 sidecar）
└─ src-tauri/               Tauri 外壳（Rust）
```

**两端差异只有一处**：桌面端音源请求走本地 Node 服务（`127.0.0.1:8787`，能绕 CORS、走系统代理）；手机端走 `@tauri-apps/plugin-http`（Rust 层发请求，天然绕过 CORS）。业务代码不关心这个区别。

## 音源说明

| 音源 | 搜索 | 完整播放 | 音质 | 备注 |
|---|---|---|---|---|
| Internet Archive | 可选 | 可选 | 开放许可 | 手动选择单曲 MP3 |
| Musopen 开放录音 | ✅ | ✅ | 公有领域 | 原站优先，云端备用 |
| 网易云 | ✅ | ✅ | 128 mp3 | 只取免费曲目（`fee` 0/8），含原生歌词 |
| 酷狗 | ✅ | ✅ | 128 mp3 | 展开合辑和其他发行版本，仅尝试免费记录（`Price`/`Privilege` 为 0） |
| 酷我 | ✅ | ✅ | 平台提供 | 华语补充 |
| Audius | ✅ | ✅ | 原始 | 国际独立音乐 |
| Jamendo | ✅ | ✅ | FLAC | CC 授权音乐 |
| B站 | ✅ | ✅ | 一般 | 仅桌面端（手机端受限 403） |
| hearthis.at | ✅ | ✅ | 平台提供 | 独立作品和 DJ 录音，平台可能限流 |
| 维基共享 | ✅ | ✅ | 原录音 | 开放录音，列表附署名页与授权信息 |
| QQ 音乐 | ✅ | — | — | 华语发行目录和平台 MV 链接 |
| Apple Music | ✅ | — | — | 多地区发行目录和榜单 |
| Deezer | ✅ | — | — | 国际发行目录 |

原唱候选是检索推断。多平台同时收录同一翻唱、艺人有不同译名或曲名有多个版本时，仍可能误判或漏判。曲库随地区和平台变化，在线歌曲的实际可播性要在取流时确认。详见 [0.4.1 升级说明](docs/upgrade-0.4.1.md)。

平台明确标为付费或下架的录音不参与自动播放。酷狗署名可用于查找原唱。Android 端暂不支持 B站。平台 MV 在外部打开，能否观看以原平台为准。

## 检查更新

应用内点「设置 → 检查更新」，从 GitHub Releases 取最新版本号比对：

- **Windows**：下载 `.exe` 安装包到临时目录后自动启动安装程序
- **Android**：交给系统浏览器下载，安装由系统弹窗确认

## 数据存放

收藏和歌单保存在本地。启用的平台会收到搜索词，匹配原唱和榜单时也会按歌名与艺人补查。

- **Windows**：`%USERPROFILE%\.trace-music\trace.db`
- **Android**：应用私有目录

SQLite 保存收藏、歌单和最近播放。搜索历史、队列、设置和榜单缓存由 WebView 本地保存。

## 致谢

音源接口的早期探索参考了 [musicdl](https://github.com/CharlesPikachu/musicdl)。

## 许可

MIT
