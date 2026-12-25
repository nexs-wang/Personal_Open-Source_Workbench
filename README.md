# 个人工作台（Personal Open-Source Workbench）

[![build](https://github.com/nexs-wang/Personal_Open-Source_Workbench/actions/workflows/build.yml/badge.svg)](https://github.com/nexs-wang/Personal_Open-Source_Workbench/actions/workflows/build.yml)

一款小巧、低内存、低 CPU 的个人工作台桌面应用：记录每天的工作、管任务、按自选日期区间生成工作记录汇总。

- **技术栈**：Tauri 2 + 系统 WebView（不捆绑浏览器内核），前端原生 HTML/CSS/JS（零框架、零构建工具），Rust 核心逻辑，SQLite 本地数据库。
- **数据全本地**：无账号、无遥测、无后台守护、无开机自启、无常驻连接。
- **优先平台**：macOS 桌面端（CI 在 `macos-latest` 上构建 `.app` / `.dmg`）；Windows / Linux 可用同一套代码构建。

## 功能

| 模块 | 说明 |
|---|---|
| 首页 | 无侧边导航，浅蓝毛玻璃**三栏卡片**排版（CSS 渐变背景、无图片资源）。左栏：固定个人信息卡（圆形头像/在线绿点/波浪装饰，点击进详情编辑）、快捷操作（新建任务/写记录/区间记录/设置中心（可更换本地背景图：首页右下角「🖼 换背景」或设置页更换，最长边 2560px/JPEG 0.92 高质量压缩存本地（超存储上限自适应降质并提示）、cover 居中、直接替换旧图预览、可移除恢复默认渐变，重启保留；旧背景需重新上传才会变清晰；全局卡片透明度滑杆））、存储空间（本地数据库真实大小，进度条以 100MB 为参考上限）；中栏：「今日」一卡双区（上区待办/下区今日已记录）、日历（月视图，每格显示当天任务 创建/完成/未完成 数，口径：创建=当天创建、完成=当天完成、未完成=当天创建且未完成；可切换月份，点日期看当天任务）、最近使用（最近打开的软件+相对时间）；右栏：日期天气（公历+星期+农历查表算法，多城市天气：设置页可添加/删除多个城市并搜索地名填充经纬度，旧单城市自动迁移为第一项；第一个城市大字显示、其余逐行列出，Open-Meteo 手动刷新+缓存、默认不自动刷新，无数据占位不编造）、快捷入口（全部软件+添加）。卡片按住拖动跨栏排序（Pointer Events，移动超 6px 才算拖拽，拖到栏外松手落最近栏，Esc/窗口失焦取消复位；键盘 Alt+↑/↓），顺序存 SQLite `settings.home_layout_v2`；设置入口在左栏快捷操作的「设置中心」 |
| 「今日」卡片（一卡双区） | 上区待办：圆形勾选框、日期胶囊（今天/明天/具体日期/已逾期）、星标=高优先级、卡内快速新建（标题+可选截止日期）；勾选完成时行内展开项目/工时表单，「完成并记录」生成关联工作记录（工时可不填记 0h，以任务 id 幂等，取消再勾选只更新同一条），「只完成不记录」跳过。下区今日已记录：默认展开、可折叠（状态持久化），含快速记一条（内容/项目/工时）。旧版「今日任务+今日工作记录」两卡布局自动迁移为单卡，旧数据不丢；「更多 ›」进区间记录页 |
| 软件快捷方式 | 首页「快捷入口」卡添加已安装软件（扫描列表选择或手动填路径，校验存在），点击直接打开，悬停 × 删除；打开会记录 `last_opened_at`/`open_count`（shortcuts 表，旧库自动迁移），驱动「最近使用」。打开按 id 查库路径、参数数组传参不拼 shell。图标暂用首字占位 |
| 任务 | 增删、完成/未完成、优先级、截止日期、关键词搜索、分页历史 |
| 每日工作记录 | 日期、项目、工时、状态（已完成/进行中）、内容；历史搜索分页；页内可进区间记录 |
| 区间工作记录 | 自选日期区间生成汇总（快捷：今天/本周/本月/自定义起止），按状态筛选（已完成=区间内已完成记录；未完成=进行中记录+截止日在区间内未勾选任务；全部）与项目筛选（选项目时只统计该项目记录，任务无项目不纳入；含「未分类」），汇总总工时（只算记录）、完成数、项目占比与每日明细；Markdown 复制/导出到下载目录。入口：快捷操作「区间记录」、工作记录页、「今日」卡「更多 ›」 |
| 自定义卡片 | 左栏底部「＋ 创建卡片」可选类型创建：软件快捷方式卡（自选软件子集，点击打开）、网页链接卡（多链接列表：一张卡多条可命名链接，一行一条，名称为主域名为辅，点击系统浏览器打开；卡内可添加/编辑/删除/上下调序，协议下拉默认 https://、可切 http://，后端 http/https 校验，旧单条链接卡自动迁移为列表第一条）、文件夹卡（路径校验，Finder/资源管理器打开）、备忘便签卡（可编辑保存）、倒计时卡（默认 7 天后，剩余/已过天数）、时钟卡（默认上海，常用城市下拉选择自动同步该城市时间）、天气卡（城市经纬度，Open-Meteo 手动刷新+缓存）、文本片段卡（点击复制）、迷你待办卡（勾选增删）。卡片右上 ✎ 可编辑标题/内容保存；创建时选所在栏（左/中/右），之后可跨栏拖拽移动（内置卡也可跨栏，个人信息卡固定左上），位置持久化，卡片右上 × 删除，存 SQLite `custom_cards` 表，重启保留。**卡片外观**：每张卡（内置卡、自定义卡、个人信息卡）右上角 🎨 可单独调透明度（10%–100%，只影响底色并联动模糊、数值越小背景透出越明显，文字保持不透明；可跟随全局默认，设置页有全局滑杆）；创建/编辑自定义卡时也可设透明度；卡片统一默认尺寸（大小调整功能已删除，旧 size 设置忽略）；外观按卡片存 SQLite `settings.card_style_v1`，跨栏拖拽与重启保留 |
| 设置 | 左栏快捷操作「设置中心」进入；显示数据库路径、多城市天气、背景图、全局透明度 |

已移除：侧边导航栏、小工具/动态信息流首页卡片、周报功能（周五自动跳转与周报入口一并去掉，改为自选日期区间工作记录；相关历史数据保留在库中不删）。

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
| 区间记录聚合（5000 条记录） | 见 perf 示例（原周报聚合 7.98 ms） |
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
