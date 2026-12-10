# Trace 悦听

一个干净、够用的音乐播放器。聚合多个音源，不登录、不下载、不存本地音频，打开就能听。

Windows 桌面端 + Android 手机端，同一份代码构建两个独立安装包。

## 特点

- **在线播放**：不保留本地下载的音乐，点开即听
- **多音源聚合**：JOOX、网易云、酷狗、酷我、Audius、Jamendo 并行搜索，同一首歌跨平台合并
- **原唱优先**：搜索结果按「是不是原唱」排序，翻唱、伴奏、片段排在后面
- **只显示能播的**：搜索阶段就过滤掉 60 秒以下的片段、铃声、试听
- **繁转简**：港台曲库的繁体歌名歌手自动转简体，日文、韩文、英文保留原样
- **每日推荐**：聚合 Apple Music 各区域榜单，每天更新，不需要登录任何账号
- **完整播放**：不是 30 秒试听，是整首歌
- **音质可选**：有损/高品/无损三档，这首歌没有该档位就自动降到可用的最高档
- **歌词**：多源补齐（JOOX 原生 → 网易云原生 → LRCLIB 精确 → LRCLIB 模糊），支持逐行高亮、滑动调进度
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

- `Trace-Music_v0.2.0_x64-setup.exe` — Windows 安装包
- `Trace-Music_v0.2.0_android.apk` — Android 安装包

## 开发

### 环境

- Node.js 22+
- Rust 1.80+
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
| JOOX | ✅ | ✅ | FLAC / 320 / 128 | 华语主力，含无损 |
| 网易云 | ✅ | ✅ | 128 mp3 | 只取免费曲目（`fee` 0/8），含原生歌词 |
| 酷狗 | ✅ | ✅ | 128 mp3 | 只取免费直链（`Price`/`Privilege` 为 0） |
| 酷我 | ✅ | ✅ | 320 / 128 mp3 | 华语补充 |
| Audius | ✅ | ✅ | 原始 | 国际独立音乐 |
| Jamendo | ✅ | ✅ | FLAC | CC 授权音乐 |
| B站 | ✅ | ✅ | 一般 | 仅桌面端（手机端受限 403） |
| Apple Music | ✅ | 30 秒试听 | — | 仅用于榜单来源 |

网易云和酷狗的曲库里有大量 VIP/付费曲目，这两源在映射阶段就把它们过滤掉了（宁可少显示，也不给一个点了播不出来的结果）。

B站 在手机端不可用：`api.bilibili.com` 对手机请求做设备指纹校验，即使 UA、cookie、wbi 签名全部正确也返回 403。桌面端走本地服务才能通过。

## 检查更新

应用内点「设置 → 检查更新」，从 GitHub Releases 取最新版本号比对：

- **Windows**：下载 `.exe` 安装包到临时目录后自动启动安装程序
- **Android**：交给系统浏览器下载，安装需手动确认（系统限制，无法静默安装）

## 数据存放

所有数据只在本地，不上传任何服务器：

- **Windows**：`%USERPROFILE%\.trace-music\trace.db`
- **Android**：应用私有目录

包含：收藏、歌单、最近播放、搜索历史、设置。

## 致谢

音源接口的早期探索参考了 [musicdl](https://github.com/CharlesPikachu/musicdl)。

## 许可

MIT
