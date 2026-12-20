# 00012 · 春日影滑动变阻器

基于 **Web Audio API + Signalsmith Stretch (WASM/AudioWorklet)** 的本地单曲互动网页程序。播放 CRYCHIC《春日影》的 P6 至 P10 五条独立音轨，拖动五位成员的 Q 版大头头像或全队五色樱花，实时进行**定速变调**（保持原速、节拍和歌曲时长不变），并联动 MV 画面、樱花绽放、角色七档表情以及「上一步」动作/声音回放。

## 功能特性

- **五轨独立实时定速变调**：严格使用 P6（人声）、P7（贝斯）、P8（鼓）、P9（吉他）、P10（键盘）五条独立音轨，绝不使用整首合奏混音代替，也绝不改变播放速率。
- **个人 + 全队叠加**：五个成员滑块与一个全队滑块各为 `−12` 至 `+12` 半音连续变化（仅中点 `±0.25` 吸附为零），实际偏移 `s = p + g`（`−24` 至 `+24` 半音），每轨只按合计值做一次变调。
- **夸张人声变声**：P6 人声关闭共振峰补偿（`formantCompensation: false`），共振峰随音高自然同向移动，升调更尖细、降调更粗沉，相加为零时还原原声。
- **MV 同步与静音保护**：本地无损去音轨重封装 MV（1920 × 1080 H.264，保留完整 16:9 原画与上下中日文歌词），宽区两侧由同帧低分辨率 `<canvas>` 柔和模糊填充；按音频真实听感时间映射 `MV 时间 = 音频时间 + 0.9849 秒`，视频提前结束约 1.50 秒时定格最后可见帧等待尾音播完。
- **播放控制与「上一步」**：支持播放/暂停、进度拖动、副歌 1（81.45s）与副歌 2（211.95s）一键跳转；鼠标依次拖动、手机双指并发拖动重叠合并、点击「上一步」按原节奏重演动作与声音、回放中途任一拖动立即无缝接管。
- **三端布局与视觉联动**：采用春日樱花（视觉方向 A）风格，支持电脑端三层纵排、手机竖屏（方案 B：五竖一横）、手机横屏（左影音右五竖一横），旋屏保留播放进度与全部参数。
- **角色头像滑钮与樱花**：五位成员共 35 张 Q 版七档表情头像直接作为可拖动滑钮，姓名旁樱花按个人偏移绽放，表情按实际偏移 `s` 切换；全队滑钮采用五色樱花（顺时针对应灯/爽世/立希/睦/祥子）。

## 环境要求

- **Node.js** 20 及以上（本机验证版本：`v26.15.0`）
- **npm** 10 及以上
- **ffmpeg**（仅在重新运行 `npm run prepare:media` 生成去音轨快启 MV 时需要）
- **浏览器**：支持 Web Audio API / AudioWorklet / WebAssembly 的现代桌面或移动浏览器（需通过 `http://127.0.0.1`、`http://localhost` 或 HTTPS 等安全上下文访问）

## 快速启动（支持中文与空格路径）

请在 PowerShell 或终端中进入本目录：

```powershell
cd "E:\叶智帝文化有限公司\02-产品研发部\00012-春日影变阻器\春日影变阻器 内容\web"
```

1. 安装依赖（如已存在 `node_modules` 可跳过）：

```powershell
npm install
```

2. 准备白名单本地媒体（首次或原始音视频变更时运行；会保留原始素材不做修改）：

```powershell
npm run prepare:media
```

3. 启动本地开发服务器：

```powershell
npm run dev
```

4. 执行类型检查与生产构建：

```powershell
npm run build
```

5. 启动生产构建本地预览（默认地址 `http://127.0.0.1:4173`）：

```powershell
npm run preview
```

6. 运行核心逻辑单元测试（Vitest）：

```powershell
npm run test
```

## 目录结构

```text
web/
├── public/
│   ├── assets/
│   │   ├── avatars/<member>/<expr>.png   # 35 张 192×192 运行时圆形头像
│   │   └── team-sakura.svg               # 全队五色樱花矢量滑钮
│   ├── media/                            # 白名单运行时音视频（由 prepare-media.mjs 生成）
│   │   ├── p6-vocal.m4a
│   │   ├── p7-bass.m4a
│   │   ├── p8-drums.m4a
│   │   ├── p9-guitar.m4a
│   │   ├── p10-keyboard.m4a
│   │   └── haruhikage-mv.mp4             # 无损去音轨 +faststart MV
│   └── vendor/
│       └── SignalsmithStretch.mjs        # 未混淆的官方 AudioWorklet/WASM 变调模块
├── scripts/
│   ├── prepare-media.mjs                 # 白名单复制与 MV 无损去音轨封装脚本
│   ├── process_avatars.py                # 35 张头像自动对齐、圆框合成与 5×7 总览生成
│   └── verify_e2e.py                     # Chromium 全量验收与三端截图脚本
├── src/
│   ├── audio/FiveTrackEngine.ts          # 五轨实时定速变调引擎（AudioBufferSourceNode -> Worklet）
│   ├── components/                       # MV 舞台、控制条、滑块、樱花图标、加载遮罩
│   ├── core/                             # 常量、变调/阈值/同步数学、操作记录与双指合并状态机
│   │   └── __tests__/core.test.ts        # 单元测试
│   ├── styles/app.css                    # 视觉方向 A 与电脑/竖屏/横屏响应式样式
│   ├── App.tsx
│   └── main.tsx
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
└── vite.config.ts
```

## 白名单媒体映射

| 运行时文件 | 原始素材（未修改） | 说明 |
| --- | --- | --- |
| `public/media/p6-vocal.m4a` | `../五轨合奏/P6-人声.m4a` | 高松灯 · 人声（AAC 48kHz 双声道） |
| `public/media/p7-bass.m4a` | `../五轨合奏/P7-贝斯.m4a` | 长崎爽世 · 贝斯（AAC 48kHz 双声道） |
| `public/media/p8-drums.m4a` | `../五轨合奏/P8-鼓.m4a` | 椎名立希 · 鼓（AAC 48kHz 双声道） |
| `public/media/p9-guitar.m4a` | `../五轨合奏/P9-吉他.m4a` | 若叶睦 · 吉他（AAC 48kHz 双声道） |
| `public/media/p10-keyboard.m4a` | `../五轨合奏/P10-键盘.m4a` | 丰川祥子 · 键盘（AAC 48kHz 双声道） |
| `public/media/haruhikage-mv.mp4` | `../春日影-MV-BV1sbUYBpEGd.mp4` | 无损拷贝视频流并移除音轨（`-c:v copy -an -movflags +faststart`） |

> 旧整曲、早期双轨、合奏 FLAC 及音色试听 MP3 均**未**进入网页运行时资源与构建产物。

## 工程默认值与音频架构说明

- **音频链路**：`5 × [AudioBufferSourceNode(playbackRate=1) → SignalsmithStretch(live-input, default, splitComputation=true) → GainNode(1.0)] → masterMixGain(0.68) → DynamicsCompressorNode(-2dB, 12:1 防削波) → fadeGain → AnalyserNode → destination`。
- **延迟对齐**：零偏移（`semitones = 0`）轨仍经过相同的 `SignalsmithStretch` 处理链，保证与变调轨完全同延迟基准；`getHeardAudioTime()` 补偿 `workletLatency (~0.12s)` 与设备 `outputLatency`。
- **中线吸附阈值**：`±0.25` 半音（仅中点附近吸附为 `0`，其余位置连续变化不分档）。
- **MV 同步偏移**：`+0.9849` 秒（只应用一次）；视频末段提前结束时定格最后可见帧等待五轨尾音结束。
- **副歌跳转点**：副歌 1 为 `81.45` 秒（01:21），副歌 2 为 `211.95` 秒（03:31），已留起唱提前量。
- **调试与故障测试参数**：访问 `?simulateFail=p6` 可模拟首次加载 P6 失败以验收错误提示与「重试加载」链路（默认关闭）。

## 第三方依赖与许可

| 依赖 | 版本 | 许可 | 用途 |
| --- | --- | --- | --- |
| `react` | `^19.0.0` | MIT | 界面框架 |
| `react-dom` | `^19.0.0` | MIT | 浏览器 DOM 渲染 |
| `signalsmith-stretch` | `1.3.2` | MIT | 多复音实时定速变调 WASM / AudioWorklet 引擎（Geraint Luff） |
| `vite` | `^6.1.0` | MIT | 开发服务器与生产构建 |
| `@vitejs/plugin-react` | `^4.3.4` | MIT | Vite React 插件 |
| `typescript` | `^5.7.2` | Apache-2.0 | 类型检查与编译 |
| `vitest` | `^3.0.5` | MIT | 单元测试框架 |

## 边界与许可提示

本项目仅限本地开发、运行与验收。歌曲、分轨音轨、MV 视频与角色相关素材的公开发布授权尚未核实，请勿未经授权公开部署、推送远程仓库或对外分发。
