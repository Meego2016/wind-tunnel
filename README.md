# 风洞实验室 · 交互式风洞模拟器

基于 D2Q9 格子玻尔兹曼方法（LBM）的二维可视化风洞。同一套原生 HTML / CSS / JavaScript 核心同时服务 Web / PWA（含 iOS 主屏幕）、Windows 桌面（Electron）、Android 与 iOS（Capacitor），Web 端无第三方依赖、可离线打开。

**在线使用：https://meego2016.github.io/wind-tunnel/**

## 功能

- 8 种测试模型：NACA 2412 翼型、矩形平板、椭圆、水滴、圆柱、方形、菱形、汽车
- 翼型与平板支持 -8°–+16° 攻角
- 速度热力图与 15 条烟流示踪线
- 风速 8–36 m/s；实时估算升力系数 `C_L` 与阻力系数 `C_D`
- 暂停 / 继续（空格）、重置流场、移动端自适应布局
- PWA：可添加到 iOS 主屏幕全屏运行，Service Worker 缓存核心资源供离线使用

## 在线版与 iOS（PWA）

在线地址：**https://meego2016.github.io/wind-tunnel/**（GitHub Pages，由 `main` 分支根目录静态发布）。

iPhone / iPad 当前通过网页方式上线，无需签名或 Mac：

1. 使用 Safari 打开上面的链接；
2. 点击「分享」→「添加到主屏幕」；
3. 从主屏幕图标启动后以独立全屏窗口运行，状态栏与应用背景融合，断网后也能从缓存加载。

新增部署步骤：在仓库 Settings → Pages 中确认 Source 为 `main` 分支的 `/ (root)`；根目录 `.nojekyll` 让 Pages 直接按静态文件发布。修改网页资源后，若需刷新缓存，请递增 `sw.js` 中的 `CACHE` 版本号。

## 发布包

下载页：**https://github.com/Meego2016/wind-tunnel/releases/latest**

GitHub Releases 附带：

- `wind-tunnel-web-v<version>.zip`：可直接托管的 Web/PWA 静态站点包（含 `manifest.webmanifest`、`sw.js` 与图标）
- `wind-tunnel-desktop-win32-x64-v<version>.zip`：Windows x64 桌面版，解压后运行 `WindTunnel.exe`
- GitHub 自动生成的源码 zip / tar.gz

Android APK 与原生 iOS 包需在对应原生工具链中构建（见下文），当前 release 不包含。

## Web 版

直接双击打开 `index.html`；或在本目录启动静态服务：

```bash
python -m http.server 8000
```

然后访问 `http://localhost:8000/`。

## 桌面版（Electron）

需要 Node.js 22+。`npm run desktop` 会先同步共享 Web 资源到 `www/`，再确保 Electron 运行时已下载，最后启动应用。

```bash
npm install
npm run desktop        # 启动桌面应用
npm run desktop:pack   # 打包 Windows x64 便携目录到 dist/WindTunnel-win32-x64/
```

Electron 45 的 npm 包不再在安装时自动下载运行时，`desktop` / `desktop:pack` 脚本会先执行 `install-electron`。国内网络可先设置镜像再运行：

```bash
# PowerShell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"; npm run desktop
```

桌面主进程在 `desktop/main.cjs`，只加载本地 `www/index.html`，启用 `contextIsolation`、`sandbox`，禁止页面导航与新窗口。

## Android 版（Capacitor）

`android/` 是已同步 Web 资源的 Android Studio 工程（applicationId `com.meego2016.windtunnel`，minSdk 26，compileSdk / targetSdk 37，Gradle 9.8.2）。构建需要 Node.js、JDK 21 和带 SDK 37 的 Android Studio。

```bash
npm install
npm run android    # 同步 Web 资源并打开 Android Studio
```

或使用命令行（需配置 `ANDROID_HOME`）：

```bash
cd android
./gradlew assembleDebug     # Windows: .\gradlew.bat assembleDebug
```

APK 输出：`android/app/build/outputs/apk/debug/app-debug.apk`。

## iOS 原生工程（后续）

当前 iOS 通过上面的 PWA 方式上线。`ios/` 保留 Capacitor 9 的 Xcode 工程（最低 iOS 16，使用 Swift Package Manager），供后续打包原生 IPA 或上架 App Store 使用，需要 macOS + Xcode。Windows 上 `cap sync ios` 会因无法创建符号链接而失败。

```bash
npm install
npm run ios    # macOS：同步 Web 资源并打开 Xcode
```

首次在真机运行时，在 Xcode 的 Signing & Capabilities 中选择开发团队。修改 Web 代码后重新执行 `npm run ios`（或 `npm run cap:sync` 同步全部平台）。

## 项目结构

- 根目录 `index.html`、`styles.css`、`app.js`、`solver.js`：Web 核心，也是各平台的唯一代码源，同时直接作为 GitHub Pages 站点
- `manifest.webmanifest`、`sw.js`、`.nojekyll`、`assets/`：PWA 配置、离线缓存、应用图标（含 180 / 192 / 512 尺寸）
- `scripts/prepare-web.mjs`：把 Web 核心复制到 `www/`（Electron 与 Capacitor 共用）
- `desktop/main.cjs`：Electron 主进程
- `android/`、`ios/`：Capacitor 原生工程
- `capacitor.config.json`：应用 ID、名称与 `webDir`
- `www/`、`dist/`、`node_modules/` 以及 Capacitor 复制的 `public/` 资源均为生成产物，已忽略

## 自检

```bash
npm test    # 即 node solver.test.cjs
```

覆盖 8 种模型几何（无对角漏流）、参考长度、翼型与平板正负攻角升力方向、圆柱/椭圆/水滴/菱形零升力与阻力范围，以及最大风速下的稳定性；不包含自动化界面测试。

## 说明

二维、不可压、低雷诺数定性演示；升阻力系数为实时估算，非工程定标数据。帧时间持续偏高时，程序会自动把每帧求解子步数从 5 降到 3 以优先保持帧率，重置流场后恢复。

## 许可

本项目采用 [MIT License](LICENSE)，Copyright (c) 2026 Meego2016。
