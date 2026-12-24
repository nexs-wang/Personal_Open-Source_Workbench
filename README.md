# 个人工作台（Personal Open-Source Workbench）

[![build](https://github.com/nexs-wang/Personal_Open-Source_Workbench/actions/workflows/build.yml/badge.svg)](https://github.com/nexs-wang/Personal_Open-Source_Workbench/actions/workflows/build.yml)

一款小巧、低内存、低 CPU 的个人工作台桌面应用：记录每天的工作、管任务、每周五自动生成周报。

- **技术栈**：Tauri 2 + 系统 WebView（不捆绑浏览器内核），前端原生 HTML/CSS/JS（零框架、零构建工具），Rust 核心逻辑，SQLite 本地数据库。
- **数据全本地**：无账号、无遥测、无后台守护、无开机自启、无常驻连接。
- **优先平台**：macOS 桌面端（CI 在 `macos-latest` 上构建 `.app` / `.dmg`）；Windows / Linux 可用同一套代码构建。

## 功能

| 模块 | 说明 |
|---|---|
| 首页 | 无侧边导航。左上角固定个人信息卡（头像/姓名/职位/邮箱，点击进详情编辑，头像上传 ≤512KB 存本地）；任务、今日工作记录、软件三张可拖拽卡片——按住卡片（非输入框/按钮处）拖动调整顺序（Pointer Events 实现，移动超 6px 才算拖拽、否则算点击；键盘聚焦 ⠿ 后 Alt+←/→），顺序存 SQLite `settings.home_card_order`；点击卡片进入对应详情页，详情页左上角返回首页；**设置在窗口底部固定栏** |
| 任务卡片 | 卡内快速新建（输入标题、可选截止日期，回车添加，不跳转）；待完成/已完成分区展示各最近 5 条；排序规则：待完成在前，有截止时间的按截止时间升序，无截止的按创建时间倒序（新在前），已完成殿后（任务列表页同规则） |
| 软件快捷方式 | 首页「软件」卡：添加已安装软件后点击图标直接打开（相当于桌面快捷键），悬停点 × 删除。添加方式：点「＋ 添加软件」从已安装列表搜索选择（macOS 扫描 `/Applications`、`~/Applications`、`/System/Applications` 的 .app；Windows 扫描开始菜单 .lnk；Linux 扫描 .desktop 并读 Name），或手动填名称+路径（校验路径存在）。快捷方式存 SQLite `shortcuts` 表；打开时按 id 查库中路径、参数数组传参（macOS `open`、Windows PowerShell `Start-Process` 经环境变量传路径、Linux `gio open`），不拼 shell。图标暂用首字占位 |
| 任务 | 增删、完成/未完成、优先级、截止日期、关键词搜索、分页历史 |
| 每日工作记录 | 日期、项目、工时、状态（已完成/进行中）、内容；历史搜索分页；页内可进周报 |
| 周报 | 周一至周日自动统计：总工时、项目占比、完成/进行中、每日明细；Markdown 复制/导出到下载目录；**周五打开应用自动跳到周报页**（也可从工作记录页进入） |
| 设置 | 窗口底部固定栏进入；显示数据库路径 |

已移除：侧边导航栏、周报/日历/小工具/动态信息流首页卡片（日历与小工具页面一并移除，相关设置数据保留在库中不删；周报功能保留，入口在工作记录页与周五自动打开）。

## 架构

```
crates/core/     纯业务逻辑 + SQLite 数据层（不依赖 Tauri，可独立 cargo test）
src-tauri/       Tauri 2 命令层（薄封装 core）+ 窗口/打包配置
src/             前端静态文件（index.html / styles.css / app.js），无构建步骤
scripts/         图标生成（仓库不提交二进制）、macOS 性能测量脚本
.github/         CI：core 测试 + macOS 构建
```

日期计算（周一、跨月）用民用历算法自实现，不引入日期库。SQLite 启用 WAL、常用查询建索引、列表一律分页、只查必要字段。

## 依赖清单（每个依赖的用途）

| 依赖 | 用途 | 备注 |
|---|---|---|
| `tauri` 2 / `tauri-build` 2 | 桌面外壳、系统 WebView、命令桥、打包 | 不捆绑浏览器内核，体积远小于 Electron |
| `rusqlite`（bundled） | SQLite 本地数据库 | 静态链接 SQLite，无系统依赖 |
| `serde` / `serde_json` | Rust ↔ 前端数据序列化 | Tauri 命令的必需件 |
| 前端依赖 | **无** | 原生 HTML/CSS/JS，系统字体，Unicode 图标，无状态管理/图表库 |

Release 构建启用 `opt-level=3`、`lto=true`、`strip=true`、`codegen-units=1`、`panic="abort"`。

## 构建方法

前置：安装 Rust（https://rustup.rs）。各平台 Tauri 系统依赖见 https://tauri.app/start/prerequisites/ 。

```bash
# 生成图标（仓库不提交二进制图标）
python3 scripts/make_icons.py

# 安装 Tauri CLI（一次性）
cargo install tauri-cli --version "^2" --locked

# 开发运行
cargo tauri dev

# 正式构建（macOS 产出 .app 与 .dmg）
cargo tauri build --bundles app,dmg

# 只跑核心逻辑测试（不需要 GUI 环境）
cargo test -p workbench-core
```

Windows：`cargo tauri build --bundles nsis`；Linux：`cargo tauri build --bundles deb,appimage`（需先装 webkit2gtk 等系统库）。

### 未签名应用说明（macOS）

CI 构建的 `.app` / `.dmg` **未做 Apple 签名与公证**。首次打开若被 Gatekeeper 拦截：

- 在 Finder 里右键应用 →「打开」→ 再点「打开」；或
- 终端执行 `xattr -dr com.apple.quarantine "/Applications/个人工作台.app"` 去掉隔离属性。

## 性能预算与实测

设计预算（目标，非保证）：空闲内存 ≤60 MiB、常规使用 ≤100 MiB、冷启动 ≤2 秒、空闲 CPU <1%。

### 已实测（Linux 开发环境，2026-12-24）

`cargo run --release -p workbench-core --example perf`，5000 任务 + 5000 记录：

| 项目 | 实测 |
|---|---|
| 打开数据库 + 建表 | 1.57 ms |
| 写入 5000 任务 + 5000 记录 | 319.6 ms |
| 首页查询（1 万条数据） | 6.41 ms |
| 任务分页搜索 | 1.72 ms |
| 周报聚合（5000 条记录） | 7.98 ms |
| 数据库文件（1 万条） | 1108 KiB |
| core 示例二进制（release，strip） | 2.2 MiB |
| 前端静态资源总计 | 约 30 KiB |

### 待真机实测（macOS）

以下指标在本开发环境无法测量，**不编造数字**，需在 Mac 上用 `scripts/measure-macos.sh` 实测后回填：

- [ ] 冷启动到界面可操作耗时（目标 ≤2 秒）
- [ ] 空闲内存：主进程 + WebView 进程总 RSS（目标 ≤60 MiB）
- [ ] 常规使用内存（目标 ≤100 MiB）
- [ ] 空闲 CPU 平均占用（目标 <1%）
- [ ] `.app` / `.dmg` 体积

测量方法：`bash scripts/measure-macos.sh "/Applications/个人工作台.app"`，并用活动监视器复核 WebView 进程与 1 分钟 CPU 平均值。

## 数据位置

SQLite 数据库位于系统应用数据目录下的 `workbench.db`（macOS：`~/Library/Application Support/com.nexs-wang.personal-workbench/`），应用内「设置」页会显示完整路径。备份即拷贝该文件。

## 已知限制

- 任务/记录暂无编辑入口（数据层已支持 `update_task` / `update_record`，UI 待补）。
- 软件快捷方式图标为首字占位，暂不读取应用真实图标；Windows/Linux 扫描与打开为尽力实现，未在真机验证（macOS 为优先平台）。
- iOS / Android 未构建：Tauri 2 工程结构可扩展，但需对应平台工具链与签名，后续再做。
- 应用未签名（见上）。

构建产物在 GitHub Actions 的 macOS 构建 artifact（`personal-workbench-macos`）中下载。

## 许可证

MIT，见 [LICENSE](LICENSE)。
