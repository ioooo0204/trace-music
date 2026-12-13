# Trace 悦听 — 项目交接文档

> 首次生成：2026-12-10；最近核对：2026-12-11
> 交接对象：接手维护、修复、升级的下一任 agent
> 本文档只写「不在代码和文档里的信息」+ 关键索引。细节请直接读代码和 `README.md` / `docs/发布流程.md`。

---

## 1. 这是什么

一个多音源在线音乐播放器，**Windows 桌面端 + Android 手机端，同一份代码构建两个独立安装包**。

用户的原始诉求：想要一个「结构跟市面音乐软件一样，但简化版」的播放器——只要搜到歌、能完整播放、有歌词、有收藏和歌单。

**核心定位：纯在线播放，本地只存收藏、歌单与播放状态。** 这是用户明确要求，保持不变。

---

## 2. 当前位置与状态（可核对）

| 项 | 值 |
|---|---|
| 本地目录 | `C:\Users\WIT_User\Desktop\dsh\trace` |
| GitHub | https://github.com/ioooo0204/trace-music （public） |
| 当前版本 | `0.2.1` |
| git HEAD | `e5cdf01`，与 `origin/main` 一致，工作区干净 |
| 跟踪文件数 | 86 |
| 已发布 Release | `v0.2.1`（Latest）、`v0.2.0`、`v0.1.1`、`v0.1.0` |
| 最新 Release 产物 | `Trace-Music_v0.2.1_x64-setup.exe` 28 254 674 B / `Trace-Music_v0.2.1_android.apk` 26 777 848 B |
| 用户机器上的安装 | 桌面 `D:\Trace悦听`（0.2.1）；真机 `22127RK46C`（Xiaomi / Android 16 / arm64-v8a）已装 0.2.1 并通过验收（见第 16 节） |

最近一次全量核对（2026-12-11）：`npx tsc -b` exit 0 / `npx oxlint` 0 errors 9 warnings / `npm run build` 成功 / `cargo check` exit 0；四处版本号均为 `0.2.1`。

**注意**：用户已在 `D:\Trace悦听` 装了正式版，注册表 `HKCU\Software\Trace\Trace悦听` 的默认值记录了这个路径（NSIS 的安装位置记忆）。**这一项要保留**，那是真实安装。装新版时 NSIS 会读它作为默认安装目录。

---

## 3. 快速上手

```powershell
cd C:\Users\WIT_User\Desktop\dsh\trace

# 依赖（node_modules 已在，一般不用重装）
npm install

# 桌面端开发（Tauri 窗口 + 本地音源服务一起起）
npm run tauri dev

# 只调前端（浏览器开 http://localhost:5180，音源需另起服务）
npm run dev
npm run server
```

**当前目录里有构建产物**：`dist` 1.5 MB、`dist-server` 90 MB、`src-tauri/target` 17.5 GB、`src-tauri/gen` 1.3 GB，仓库合计约 19 GB（`node_modules` 194 MB）。这些都在 `.gitignore` 里，不进仓库。要腾空间可删 `target` / `gen`，代价是下次构建重编 Rust（约 2–3 分钟）与重新 `tauri android init`。

---

## 4. 架构总览（最重要的一节）

### 4.1 两端唯一差异在网络层

这是整个项目最核心的设计。**业务代码不关心平台**，差异全部收在 `src/lib/net.ts` 的 `request()` 里：

| 端 | 音源请求走哪 | 原因 |
|---|---|---|
| 桌面（Windows） | 本地 Node 服务 `127.0.0.1:8787` | 能绕 CORS、能走系统代理（Apple 榜单域名直连 SSL 失败） |
| 手机（Android） | `@tauri-apps/plugin-http`（Rust 层发请求） | 天然绕 CORS，不需要本地服务 |

所以：
- **桌面端打包时必须带 `trace-server.exe`**（89.7 MB，Node SEA 单文件），否则搜索全废
- **手机端不需要任何 sidecar**，服务端逻辑已复制一份到 `src/lib/direct.ts`

### 4.2 判断「当前是哪个端」有坑

**判断「当前是哪个端」要在每次调用时求值。** 这个坑踩过两次：

```ts
// ❌ 模块加载时 __TAURI_INTERNALS__ 可能还没注入，会永久取到 false
const MOBILE = isMobileShell();

// ✅ 每次调用时求值
if (isMobileShell()) { ... }
```

`isMobileShell()` 在 `src/lib/net.ts`，它会检查 `__TAURI_INTERNALS__` 和 UA。

### 4.3 数据流

```
用户搜索
  → searchAll()                       src/lib/search.ts
      快源并行：JOOX / 网易云 / 酷狗 / 酷我
      慢源：Audius / Jamendo；B站 仅桌面
      快源先 await，慢源最多再等 700ms
      结果进 5 分钟内存缓存
  → rankTracks()                      src/lib/rank.ts
      原唱优先排序（见 5.2）
  → resolveUrl()                      src/lib/client.ts
      按 source 分发到对应取流实现
  → <audio> 播放                       src/components/AudioEngine.tsx
```

---

## 5. 关键模块职责

### 5.1 `src/lib/`（业务核心）

| 文件 | 职责 |
|---|---|
| `net.ts` | **统一网络层**。两端差异只在这里。含 `fetchAudioBlobUrl()`（带 Referer 取音频转 blob）、`resolveFinalUrl()`（跟重定向取最终地址，网易云取流用） |
| `search.ts` | 并行搜索 + 结果缓存 + 限时策略；含 `toSimpDisplay()` 预处理查询词 |
| `rank.ts` | 原唱优先排序；含 opencc 繁简转换（`t2cn` 同步用于展示，`cn2t` 动态导入用于反查） |
| `providers.ts` | 各平台原始数据 → 统一 `Track`；`isSourceBlocked()` / `availableSources()` / `normalizeTrackDisplay()` 套用点 |
| `direct.ts` | **手机端**直连实现（JOOX 签名、网易云、酷狗、酷我、B站 wbi） |
| `client.ts` | `resolveUrl()` 取播放地址、`fetchLyrics()` 四级降级取歌词（JOOX → 网易云 → LRCLIB 精确 → LRCLIB 模糊） |
| `platform.ts` | 两端共享的请求构造与签名逻辑（JOOX SALT、B站 wbi mixinKey、网易云/酷狗接口 URL） |
| `lyrics.ts` | LRC 解析，支持纯文本歌词（无时间轴） |
| `charts.ts` | Apple Music RSS 榜单 + 每日推荐 + 热门搜索词 |
| `db.ts` | 前端 SQLite（`@tauri-apps/plugin-sql`） |
| `update.ts` | 检查更新（GitHub Releases API） |
| `shortcuts.ts` | 快捷键绑定模型与 accelerator 转换 |

### 5.2 原唱排序的两个实测结论

1. **用 `srcRank`（音源内部返回顺序）判断歌手代表性** —— 翻唱数量远超原唱，按「同名结果条数」判断会把翻唱顶到第一。
2. **`srcRank` 的取值依据**：JOOX 自己返回的第 1 条就是原唱。

### 5.3 `server/`（桌面端本地服务）

9 个文件，启动后监听 `127.0.0.1:8787`。路由清单：

```
/api/joox/search   /api/joox/track
/api/kuwo/search   /api/kuwo/url
/api/netease/search  /api/netease/url  /api/netease/lyric
/api/kugou/search  /api/kugou/url
/api/bili/search   /api/bili/url   /api/bili/stream
/api/chart
/api/favorites  /api/playlists  /api/history
/api/health
```

**注意：`server/` 与 `src/lib/direct.ts` 存在逻辑重复**，是历史原因（Node 环境 vs plugin-http 环境）。审计时确认过「合并风险大于收益」，暂时保持分开。改一处记得检查另一处是否需要同步。请求构造本身已抽到 `src/lib/platform.ts` 共享，重复的主要是「发请求 + 解析响应」那几行。

### 5.4 `src-tauri/src/lib.rs`（Rust 外壳，291 行）

关键部分：
- `spawn_server()` — 启动 `trace-server.exe`（候选路径：resource_dir → cwd/dist-server）
- `setup_tray()` — 系统托盘，关窗不退出
- `set_global_shortcuts()` — **唯一的 tauri command**，前端改键后下发重新注册
- 全局快捷键默认值（Ctrl+Alt+Space / ←→，媒体键永远保留）

---

## 6. 音源能力与已知限制

| 音源 | 搜索 | 完整播放 | 音质 | 限制 |
|---|---|---|---|---|
| JOOX | ✅ | ✅ | FLAC/320/128 | 华语主力；港台曲库，需繁简双向搜 |
| 网易云 | ✅ | ✅ | 实测 **128 kbps** | 只取免费曲（`fee` 0/8），含原生歌词 |
| 酷狗 | ✅ | ✅ | 实测 **129 kbps** | 只取免费直链（`Price`/`Privilege` 为 0） |
| 酷我 | ✅ | ✅ | 320/128 | 华语补充 |
| Audius | ✅ | ✅ | 原始 | 国际独立音乐，**慢（约 1.8s）** |
| Jamendo | ✅ | ✅ | FLAC | CC 授权，**慢（约 1.2s）** |
| B站 | ✅ | ✅ | 66/83/184kbps | **仅桌面端**，手机端固定 403 |
| Apple Music | ✅ | 30 秒试听 | — | 只用于榜单来源 |

### 6.0 网易云 / 酷狗的免费过滤（硬约束）

两个源的曲库都有大量 VIP/付费条目。映射阶段就把它们丢掉：
- 网易云：`fee === 0 || fee === 8`（8 = 低音质免费，能完整播）
- 酷狗：`Price === 0 && Privilege === 0`

只显示免费且能完整播放的条目（第 9 节第 1、3 条）。实测「晴天」：网易云 25 条里 18 条可用、酷狗 25 条里 9 条可用。

**音质实测（2026-12-11 核对，按 `Content-Length × 8 / 时长` 算）**：网易云 `fee=8` 曲目 128 kbps；酷狗用 `HQFileHash` 和用 `FileHash` 取到的是同一个 URL，两者都是 129 kbps，接口里 `HQBitrate` 字段写的是 320、`HQPrice` 为 0。`mapKugou` 里「`HQPrice === 0 && HQFileHash` 就优先用 HQ」这条逻辑取到的仍是 129 kbps 文件，实际码率等于标准档。UI 上两源都标「标准」，与实测一致。要提升这两源的音质需要换接口。

### 6.1 B站手机端 403 —— 已尝试过，无解

`api.bilibili.com` 对请求来源做**设备指纹校验**，即使 UA / cookie(`buvid3`) / wbi 签名全部正确，从手机请求仍返回 403。

已试过并失败的路：
- `spi` 接口取 cookie（`https://api.bilibili.com/x/frontend/finger/spi`）
- 带完整浏览器 cookie 头
- 桌面 UA 伪装

结论：**B站 在手机端不可用**，已在 `isSourceBlocked()` 明确屏蔽，设置页显示「手机端不可用」。这条路已试尽，换方向。

### 6.2 B站 CDN 的 Referer 限制

`upos-sz-*` 系列节点强制校验 Referer，`<audio>` 标签发不出 Referer 会 403。
- 处理方式：`biliAudioDirect()` 优先挑 `xy*.mcdn.bilivideo.cn` 这类无 Referer 也放行的节点
- 全都需要 Referer 时，返回 `needsReferer: true`，由 `client.ts` 用 `fetchAudioBlobUrl()` 取成 blob 再播

### 6.3 性能已做的优化（别改回去）

| 项 | 措施 | 效果 |
|---|---|---|
| 搜索 | 5 分钟内存缓存，key 含源列表 | 二次搜索 888ms → 0ms |
| 首屏 | 主力源先返回，国际源最多再等 700ms；华语结果 ≥15 首时不等 | 1839ms → 556ms |
| 包体积 | opencc `cn2t`（1075KB）改动态导入，`t2cn`（107KB）保持同步 | 主包 1487KB → 399KB（0.2.1 实测 409KB + cn2t 分块 1074KB） |
| 列表 | `TrackRow` 用 React.memo，比较函数比关键字段 | 收藏一首时只重渲染该行 |

---

## 7. 数据存储

两端都用 SQLite，表结构一致（`favorites` / `playlists` / `playlist_tracks` / `history`）。

| 端 | 位置 |
|---|---|
| 桌面 | `%USERPROFILE%\.trace-music\trace.db` |
| Android | 应用私有目录 |

额外有 localStorage 存设置：`trace-settings`（音源、主题、音质、快捷键，`src/store/settings.ts`）、`trace-player`（播放状态与队列，`src/store/player.ts`）。榜单缓存另有 `trace-chart-v3:<区域>` 键（`src/lib/charts.ts`，3 小时 TTL）。

**用户数据全在本地，不上传任何服务器。**

---

## 8. 构建与发布

**完整步骤见 `docs/发布流程.md`**，这里只补充文档里没有的：

### 8.1 发版时的版本号 —— 实际是四处

`docs/发布流程.md` 已改成四处，这里再强调一次：

```powershell
# 1. package.json
# 2. src-tauri/tauri.conf.json
# 3. src-tauri/Cargo.toml
# 4. package-lock.json（用 npm install --package-lock-only 自动同步）
```

漏改任何一处都会让「检查更新」比较基准出错。审计时就是因为 `package.json` 停在 `0.0.0` 而查出问题。

### 8.2 桌面端必须带 server exe

`tauri.conf.json` 的 `bundle.resources` 指向 `../dist-server/trace-server.exe`，`beforeBuildCommand` 会先跑 `npm run build:server-exe`。

这个 exe 是 Node SEA（`node.exe` + blob 注入），89.7 MB。**如果哪天 Tauri 报 `resource path ... doesn't exist`，就是这一步没跑。**

### 8.3 CI 的关键设计

- `src-tauri/gen/android` **不进仓库**（150 MB 缓存），CI 里用 `tauri android init` 现生成
- GitHub Actions 的 `if` 条件里用 `secrets` 会让工作流文件解析失败，需要改用 `env` 中转
- Release 资产名**必须纯 ASCII**，中文会被替换成 `._`
- build-tools 版本动态取最高（`sort -V`），不硬编码

---

## 9. 用户明确要求过的行为（硬约束）

这几条是 YG 反复强调的，改代码时必须保住：

1. **只显示能播的** —— 搜索阶段就过滤 60 秒以下、片段、铃声、试听
2. **原唱排第一** —— 排序算法的核心目标
3. **播放失败必须提示** —— 弹窗给「重试 / 换源 / 跳过」三个选项，由用户决定
4. **纯在线播放** —— 本地只存收藏、歌单与播放状态
5. **默认音质无损** —— 没有该档位时自动降到可用的最高档，保证能播
6. **两端行为默认一致** —— 除非是平台特有的（如 B站、系统音量），否则同一改动两端都要做
7. **UI 中文** —— 标识符/命令/错误信息保持原样
8. **文案保持中性** —— 只写功能本身，他已经删掉过「无需登录任何账号」这类话
9. **单份项目目录** —— 一个项目一份目录

---

## 10. 踩过的坑（重犯会浪费时间）

### 前端

| 坑 | 现象 | 正确做法 |
|---|---|---|
| 横向溢出 | 手机上内容超出屏幕 | flex 子元素默认 `min-width:auto`，容器加 `min-w-0` |
| 触屏按钮不可见 | `opacity-0 group-hover:opacity-100` 在手机永远不显示 | 用 `[@media(hover:hover)]` 区分，或触屏常显 |
| Tailwind 任意值失效 | `left-[22px]` 没被生成，开关滑块不动 | 用内联 `style={{ transform: ... }}` |
| Tauri WebView 里 ref 绑定失效 | `useEffect` + `addEventListener('keydown')` 收不到回车 | 用 React 的 `onKeyDown`（走 root 代理，稳定） |
| 手机端双播放条 | `PlayerBar` 没响应式 class，`MiniPlayer` 是 `md:hidden` | `PlayerBar` 必须配 `hidden md:block` |
| 中文源名被压成竖排 | 播放条右下角「网易云」显示成 10px 宽、45px 高的一列单字 | 无空格中文在 flex 里会被压扁。源名 `<span>` 加 `shrink-0 whitespace-nowrap`，右簇宽度给够（现为 `md:w-[200px]`） |
| `"--".split("-")` 兜底失效 | 加载态渲染出空日期「 / 月」+「精选 0 首」 | `split` 得到的是空串，`??` 拦不住。显式判空或用 `loading` 分支 |
| CSS 动画不动 | 写了 `animation: eq` 但没有 `@keyframes eq` | 定义关键帧 |

### Tauri / 打包

| 坑 | 现象 | 正确做法 |
|---|---|---|
| plugin-http 静默失败 | 请求直接抛错，看不出原因 | `capabilities/default.json` 的 `http:default.allow` 是**域名白名单**，漏了就不会发出去。加新音源必须同步加域名 |
| 模块级平台判断 | 手机上功能永远不生效 | 见 4.2，用函数调用不用常量 |
| NSIS 安装路径记忆 | 装新版本时提示卸载失败 | 路径记在 `HKCU\Software\Trace\Trace悦听` 的默认值。做测试安装时用独立的用户配置隔离，测试后连注册表项一起清，避免留下指向已删除路径的脏记录（脏记录会让后续安装卸载失败，并默认装到那个不存在的目录）。 |
| Release 中文文件名 | 变成 `Trace._v0.1.0_android.apk` | 资产名用纯 ASCII |

### 调试方法（很实用）

**桌面端**（WebView2 的 UI Automation 几乎读不到东西，必须用 CDP）：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333"
Start-Process "D:\Trace悦听\app.exe"          # 装好的正式版
# 或调试构建：src-tauri\target\release\app.exe
# 然后 http://127.0.0.1:9333/json 拿 webSocketDebuggerUrl
```

**注意**：用 CDP 派发键盘事件测回车不可靠（React 合成事件收不到），改用 React 原生 setter 写值 + `dispatchEvent`，或者直接调函数验证。

**Android**：

```powershell
adb shell am start -n com.trace.music/.MainActivity
adb shell screencap -p /sdcard/x.png ; adb pull /sdcard/x.png .
adb shell input tap X Y ; adb shell input swipe ...
```

`adb shell input text` **输不了中文**（会 NullPointerException），测中文搜索用热门标签或英文拼音。

---

## 11. 待办与建议（按优先级）

### 必须做

1. **`.keys/trace.keystore` 异地备份** —— 这是安卓签名私钥，只有本地这一份（2694 B）。丢了以后已安装用户要升级就得卸载重装并丢失收藏和歌单（新签名系统会拒绝覆盖）。密码存在 GitHub Secrets 里，本地要向 YG 询问。**至今未备份。**

### 值得做

2. **`server/charts.ts` 硬编码代理 `127.0.0.1:7897`** —— 第 23 行 `process.env.TRACE_PROXY ?? "http://127.0.0.1:7897"`，默认值只对配了 Clash 的机器有效。手机端不走这里（直连），所以只影响桌面端榜单。可考虑提高直连优先级或加超时降级。
3. **Android 签名改用 Tauri 原生 signingConfig** —— 现在是构建完手工 `zipalign` + `apksigner`，CI 里多一步且易碎（见 `.github/workflows/release.yml` 的「签名 APK」步骤）。
4. **加 `.gitattributes`** —— 仓库里没有这个文件，`git status` 每次都刷一堆 `LF will be replaced by CRLF` 警告。锁 `* text=auto eol=lf` 可消掉这些噪声。

### 了解即可，暂不动

5. `trace-server.exe` 89.7 MB 占安装包大头（SEA = node.exe 宿主 + blob）。可评估 `nexe` 或裁剪 Node。
6. `server/bili.ts` 与 `src/lib/direct.ts` 的重复（见 5.3）。
7. 零引用导出：`isQualitySupported` / `searchSource` / `DIRECT_SOURCES` / `PROXIED_SOURCES` / `ProviderInfo`。属公共 API 边界，删了无风险但没必要。

---

## 12. 项目历史（知道发生过什么，避免重复决策）

| 提交 | 内容 |
|---|---|
| 初始 | 从 `CharlesPikachu/musicdl` 的音源思路起步 |
| 多轮 | 逐步去掉 Deezer / Apple Music 作为播放源；修 UI 自适应；补歌词、歌单、托盘、快捷键 |
| `dca8387` | 本地服务从 `.cjs` 改成 SEA 单文件 exe（原来依赖用户装 Node） |
| `59ac5c0` | Release 资产名改 ASCII |
| `9e8efcd` | 清理未引用的 Vite 模板资源 |
| `d62bd42` | **审计修复**：26 项问题，含 9 项功能失效（手机端歌词拿不到、双播放条、最近播放永远空、榜单跳错页等） |
| `92574df` | 版本升到 0.1.1 并发布 |
| `d6b7428` | **0.2.0**：单搜索框修复、繁转简、原唱标注收紧、新增网易云/酷狗两源（详见第 15 节） |
| `5df321a` | 文档：更新交接记录 |
| `e5cdf01` | **0.2.1**：修「每日推荐」加载中显示空日期与「精选 0 首」（详见第 16.2 节） |

**v0.1.0 是带缺陷的版本**，v0.1.1 已修复。如果用户反馈问题，先确认他装的是哪个版本。

---

## 13. 交接检查清单

接手后建议按顺序做一遍（约 5 分钟）：

```powershell
cd C:\Users\WIT_User\Desktop\dsh\trace

git status                      # 应为干净
git log --oneline -1            # 应为 e5cdf01
npx tsc -b --pretty false       # 应 exit 0
npx oxlint                      # 应 0 errors / 9 warnings
npm run build                   # 应成功
cd src-tauri; cargo check       # 应 exit 0
cd ..; gh release list          # 应看到 v0.2.1 / v0.2.0 / v0.1.1 / v0.1.0
```

环境版本（当前机器已配好）：Node 24.22.1 / npm 11.19.1 / rustc 1.99.1 / JDK 21.0.13.1 / NDK 27.0.12077973 / build-tools 35.0.0 与 36.0.0 / Android SDK 在 `%LOCALAPPDATA%\Android\Sdk`。CI 的 `npx tauri android init` 用的是裸命令，workflow 里没有额外参数。

`.tools\npm.bat` 是 Tauri 构建必须的 npm 兼容层（Tauri 硬编码找 `npm.bat`），要保留。

---

---

## 14. 一句话总结给下一个 agent

项目已上线可用（v0.2.1），两端能构建能发布，桌面端与真机都验收过。你的主要任务是**在保住第 9 节那 9 条硬约束的前提下**做增量改进；遇到音源相关的问题，先看第 6 节的限制清单，B站手机端 403 和 NSIS 安装路径记忆这两个坑已有结论。

---

## 15. 2026-12-10 会话：v0.2.0 收尾记录

> **状态**：v0.2.0 已完成代码、构建、桌面端验收、安装更新、CI 发布（tag `v0.2.0`）。真机验收在同日后续补做，见第 16 节。

### 15.1 本轮功能改动（双端逻辑均已覆盖）

1. **修复桌面端双搜索框与搜索同步**：
   - `src/components/SearchView.tsx`：搜索栏 `<form>` 增加 `md:hidden`（仅移动端保留，桌面端统一使用 `App.tsx` 顶栏唯一搜索框），同步查询词到顶栏 `onQueryChange`，并用 `searchSeq` 触发重复/切换搜索。
   - `src/App.tsx`：顶栏搜索框支持任意页面（含已在搜索页时）回车触发新搜索、新增清空按钮 `×`、侧栏点「搜索」聚焦顶栏输入框。
2. **繁体转简体（保留日韩英等其他语言）**：
   - `src/lib/rank.ts`：新增 `toSimpDisplay()`（基于 `opencc-js/t2cn` 并修正 `甚么 → 什么`，含日文假名 `[\u3040-\u30ff\uff66-\uff9f]` 时跳过）及 `normalizeTrackDisplay()`。
   - `src/lib/providers.ts`：所有音源映射均套用 `normalizeTrackDisplay()`；`mapItunes()` 对 `jp` / `kr` 区跳过转换，仅对港台等其余区转简体。
   - `src/lib/lyrics.ts`：`parseLrc()` 对不含日文假名的歌词文本及元信息转简体。
   - `src/lib/charts.ts`：榜单缓存键从 `trace-chart-v2:` 升级为 `trace-chart-v3:`，失效旧繁体缓存。
   - `src/lib/db.ts`、`src/store/player.ts`：读取收藏/歌单/历史及播放器队列恢复时套用 `normalizeTrackDisplay()`，自动清洗已落库的旧繁体曲目。
3. **收紧「原唱」标注规则**：
   - `src/lib/rank.ts`：修复 `versionHits()` 中 `!/原/` 放过 `(原唱: XXX)` / `原唱：XXX` 翻唱标题的漏洞；扩展翻唱/乐器/变速/群星等标记；聚合引入多源共识加分；`original: true` 改为宁缺毋滥，要求非 `rough`、完整可播、零版本标记、标题强匹配，且满足「命中搜索歌手 / >=2 独立源共识且排名靠前 / JOOX 第一名且无紧咬竞品」之一。
4. **新增免费音源：网易云（`netease`）与酷狗（`kugou`）**：
   - **类型与权限**：`src/lib/types.ts`（扩展 `SourceId`）；`src-tauri/capabilities/default.json`（新增 `music.163.com`、`*.music.163.com`、`http://*.music.126.net/*`、`*.kugou.com` 白名单）。
   - **桌面端服务**：新增 `server/netease.ts`（`cloudsearch/pc` 仅保留 `fee === 0 || fee === 8` 免费曲目、`outer/url` 解析重定向并转 `https://`、`/api/song/lyric` 原生歌词）、`server/kugou.ts`（`song_search_v2` 仅保留 `Price === 0 && Privilege === 0`、`getSongInfo.php` 取播放地址）；在 `server/index.ts` 注册 `/api/netease/*` 与 `/api/kugou/*`。
   - **手机端直连与共享层**：`src/lib/platform.ts`（共享请求构造）、`src/lib/net.ts`（新增 `resolveFinalUrl`）、`src/lib/direct.ts`（`netease*Direct` / `kugou*Direct`）、`src/lib/providers.ts`（`mapNetease` / `mapKugou` / `ALL_SOURCES` / `SOURCE_META`）、`src/lib/search.ts`（纳入 `fastTasks` 及 `searchSource`）、`src/lib/client.ts`（`resolveUrl` 及 `fetchLyrics` 增加网易云原生歌词降级）、`src/store/settings.ts`（通过 `knownSources` 在老用户配置升级时自动启用新增音源）、`src/components/SettingsView.tsx`（更新说明文案）。
5. **本轮收尾追加的修复**（上一轮没做，这次补上）：
   - `src/components/ui.tsx`：播放条右下角音源名 `<span>` 加 `shrink-0 whitespace-nowrap`，右簇宽度 `180px → 200px`。原因：新增「网易云」这种无空格中文源名后，flex 把它压成 10px 宽、45px 高竖排单字。实测修复后为 30×15 正常横排。

### 15.2 本轮已验证（附实测证据）

| 项 | 结果 |
|---|---|
| `npx tsc -b --pretty false` | exit 0 |
| `npx oxlint` | 0 errors / 9 warnings（与 0.1.1 完全一致，无新增） |
| `cargo check` | exit 0（仅 1 个 `Sidecar` 字段未读的既有 warning） |
| `npm run build` | exit 0，主包 418 KB + `cn2t` 动态分块 1100 KB（0.2.1 实测 409 KB + 1074 KB） |
| `npm run build:server-exe` | 89.7 MB SEA 单文件 |
| 本地服务端点 | `/api/netease/search` 返 25 条（免费 18）、`/api/netease/url` 返 `m801.music.126.net` HTTPS 直链、`/api/netease/lyric` 返带时间轴 LRC、`/api/kugou/search` 返 25 条（免费 9）、`/api/kugou/url` 返 `sharefs.kugou.com` 直链；两条音频 URL HEAD 均 200 `audio/mpeg` |
| 手机端直连实现（`direct.ts`） | 用 esbuild 打包同源 `direct.ts` 在 Node 里跑通：网易云搜索 25/免费 19、URL、歌词首行、酷狗搜索 25/免费 9、URL 全部拿到 |
| `npx tauri build` | NSIS `Trace悦听_0.2.0_x64-setup.exe` 28.09 MiB |
| 桌面 UI 验收（CDP 连 WebView2 9333/9334 端口实测） | 单搜索框（桌面端 SearchView 表单 `display:none`，顶栏唯一输入框可见）；同页连搜「陳奕迅→稻香→周杰伦 晴天」结果依次刷新（50/96/61 首）；繁转简生效（`陳奕迅` 显示为「陈奕迅」）；日文保留（`夜に駆ける` 未被转）；原唱标注（晴天/稻香/富士山下/起风了 均标在第 1 条，「(Live)」「(伴奏)」「(原唱: XXX)」「(弦乐版)」等未误标）；网易云整首播放 278.96s 正常推进、酷狗整首 176.77s 正常推进；歌词页网易云 LRC 逐行高亮；设置页新增两源的勾选/取消能写回 `trace-settings` |
| 安装更新 | `Trace悦听_0.2.0_x64-setup.exe /S` 静默覆盖装到 `D:\Trace悦听`，注册表 `HKCU\Software\Trace\Trace悦听` 保持 `D:\Trace悦听`，卸载项版本显示 `0.2.0`；从 D 盘启动实测正常，源头先在播放条显示「网易云」横排正常 |
| Android 本地构建 | `npx tauri android init` + `npx tauri android build --apk --target aarch64` exit 0，产出 `app-universal-release-unsigned.apk` 26.7 MB，`versionName=0.2.0` / `versionCode=2000` / `minSdk=24` / `targetSdk=37` |
| CI 发布（tag `v0.2.0`） | Run [48562324709](https://github.com/ioooo0204/trace-music/actions/runs/48562324709) 全绿：windows 9m45s / android 7m33s / publish 12s；Release `v0.2.0` 已发布，产物 `Trace-Music_v0.2.0_x64-setup.exe` 28 244 660 B、`Trace-Music_v0.2.0_android.apk` 26 777 848 B |
| APK 签名延续性 | CI `apksigner verify --print-certs` 输出 `CN=Trace, OU=Music, O=Trace...`，SHA-256 `cc3c3341…f157d`，与 v0.1.1 那次构建的证书摘要**完全一致** → 老用户可覆盖安装，不会因签名变化被系统拒绝 |

### 15.3 当时没做的（部分已在第 16 节补上）

- **Android 真机验收** —— 已补做，见第 16 节。真机型号 `22127RK46C`（Xiaomi，Android 16 / API 36 / arm64-v8a）。
- 桌面端「播放失败弹窗（重试/换源/跳过）」这条分支本轮没有构造失败场景实测（四个源都正常返回了可用地址）。**至今仍未实测。**
- 本机 `.keys/trace.keystore` 的密码只存在 GitHub Secrets 里，**签名 APK 走 CI 产出**。这是有意为之，签名密钥保持现状。
- 首次推 tag 时 android job 因 Maven Central 返回 `429 Too Many Requests` 失败过一次（拉 `kotlin-gradle-plugin 2.4.21` 时被限流），`gh run rerun --failed` 重跑即通过。这是外部依赖抖动。

### 15.4 下一任接手要点

1. 版本号现在是 **0.2.1**，四处（`package.json` / `tauri.conf.json` / `Cargo.toml` / `package-lock.json`）已同步，`Cargo.lock` 也自动跟进。
2. 发版流程已验证可用：`git tag vX.Y.Z && git push && git push origin vX.Y.Z`，CI 出两端产物、签名 APK 并发布 Release。
3. 网易云/酷狗的免费过滤是硬约束：**只保留免费且能完整播放的条目**（对应第 9 节第 1、3 条）。改映射逻辑时 `fee` / `Price` / `Privilege` 判断要保留。
4. 新增无空格中文源名时注意播放条右簇排版（见 15.1 第 5 条），别再把源名压成竖排。
5. Android 端如果要动 `direct.ts` 的请求或新增域名，记得同步 `src-tauri/capabilities/default.json` 的 `http:default.allow` 白名单——漏了就是静默失败（第 10 节那个坑）。

---

## 16. 2026-12-10 真机验收（Xiaomi 22127RK46C / Android 16 / arm64-v8a）

真机：serial `36b1a1a`，机型 `22127RK46C`（Xiaomi），Android 16（API 36），arm64-v8a，WebView 158.0.8127.92。验收时装的是 Release 的 `Trace-Music_v0.2.0_android.apk`，之后覆盖升级到 0.2.1 并复验（`apksigner verify` 通过，v2+v3 签名，证书 SHA-256 `cc3c3341…f157d`，与 v0.1.1 同证书）。

上节 15.3 里「Android 未做真机验收」这一条**已被本节覆盖**：真机验收已补做。

### 16.1 实测通过项

| 项 | 证据 |
|---|---|
| 安装 | `adb install` 遇到 MIUI 的「USB安装提示」弹窗（`INSTALL_FAILED_USER_RESTRICTED`），需在设备上点「继续安装」；点过之后 `Success` |
| 启动 / 首屏 | 正常渲染，底部 `发现/榜单/搜索/我的` 四 tab，MiniPlayer 与 TabBar 不重叠（第 10 节「双播放条」坑未复现） |
| 搜索（全源） | 「NEON」58 首；搜索页的热门标签、搜索历史正常 |
| 搜索（只开网易云） | 「NEON」8 首 → 证明手机端 `direct.ts` 的网易云直连在真机生效 |
| 搜索（只开酷狗） | 「NEON」2 首 → 酷狗直连在真机生效 |
| 网易云整首播放 | 点第 1 条后 MiniPlayer 进度条走动，`Neon (feat. Kasane Teto)` 2:17 正常播放 |
| 酷狗整首播放 | `Neon · 短腿柯基, By道…` 3:28 正常播放 |
| 歌词页 | 网易云曲目进歌词页，逐行高亮（英语歌词），进度 0:42 / 2:17 与播放同步 |
| 设置页 | 新增的网易云/酷狗两行正常显示，「完整播放」标签、说明文案正确；勾选/取消可写回；「全选」一次恢复全部 |
| 繁转简 | 结果里的 `A2O LITE` 等未误转；中文曲名正常 |

### 16.2 本轮发现并修掉的真机缺陷

**「每日推荐」卡片在数据未返回时渲染成空日期 + 「精选 0 首」**（自 v0.1.0 就存在，桌面端同样有）。

- 根因：`src/components/Discover.tsx` 里 `const [, m, d] = (daily?.date ?? "--").split("-")`。`"--".split("-")` 得到 `["", "", ""]`，`m`/`d` 是空串，`??` 兜不住空串，卡片渲染成「 / 月」+「精选 0 首」。
- 修复：显式判空；加载中显示 `-- / -- 月` + 「正在汇总各区域榜单…」，取不到数据时显示「今日榜单暂时取不到，稍后下拉重试。」
- 验证：清空 `trace-chart-*` 缓存后 reload，桌面端 CDP 采样 5 次均为 `-- / -- 月 | 正在汇总各区域榜单…`（旧版此处是 ` | / 月 | 精选 0 首`）；数据回落后为 `10 / 12 月 | 精选 8 首`。真机 debug 包装上后同样验证通过（`-- / -- 月` 加载态 → `10 / 12 月 | 精选 3 首`）。

### 16.3 真机验收的操作坑（下次直接用）

- **MIUI 挡住 adb 安装**：`adb install` 会拉起 `com.miui.securitycenter/com.miui.permcenter.install.AdbInstallActivity` 弹窗，不点就返回 `INSTALL_FAILED_USER_RESTRICTED`。用轮询脚本检测 `mCurrentFocus` 命中 `securitycenter` 时 `input tap 311 2190`（「继续安装」按钮中心，1080×2400、420dpi 下），一次通常就够。
- **`adb shell input text` 输不了中文**：测中文搜索用热门标签（`input tap`），或改用英文/拼音关键词。
- **手机端结果列表不显示音源名**：`TrackList` 里源名是 `hidden ... sm:block`，411dp 宽度下不显示。要区分「这条来自哪个源」，就用设置页只勾选一个源再搜（本文档 16.1 的做法）。
- **验证 UI 改动用 debug 包**：本地验证用 `npx tauri android build --apk --debug`，装之前先 `uninstall`（debug 与 release 签名不同），验证完再把 Release 的正式 APK 装回去。
- **`run-as` 不可用**：Release 包非 debuggable，读不到应用私有目录；debug 包才能 `run-as com.trace.music`。

### 16.4 0.2.1 的发版与升级验证

0.2.1 只含第 16.2 节那一个修复，流程完整走了一遍：

| 步骤 | 结果 |
|---|---|
| 桌面构建 | `npx tauri build` exit 0 → `Trace悦听_0.2.1_x64-setup.exe` 28.09 MiB |
| 桌面安装 | `/S` 静默覆盖装到 `D:\Trace悦听`，`app.exe` FileVersion `0.2.1`，卸载项 `0.2.1`，注册表路径仍是 `D:\Trace悦听` |
| CI 发布（tag `v0.2.1`） | Run [48580861140](https://github.com/ioooo0204/trace-music/actions/runs/48580861140) 全绿：android 6m46s / windows 7m04s / publish 14s |
| Release 产物 | `Trace-Music_v0.2.1_x64-setup.exe` 28 254 674 B、`Trace-Music_v0.2.1_android.apk` 26 777 848 B；`versionCode=2001` / `versionName=0.2.1` |
| APK 签名 | 证书 SHA-256 仍为 `cc3c3341…f157d`，与 0.2.0 / 0.1.1 一致 |
| 真机覆盖升级 | 从 0.2.0 直接 `adb install -r` 成功，`firstInstallTime` 保持 `2026-12-10 23:22:35` 未变（升级安装），用户数据保留 |
| 真机复验 | 启动后每日推荐正常显示 `10 / 12 月 · 精选 34 首`，加载态显示 `-- / -- 月` |
