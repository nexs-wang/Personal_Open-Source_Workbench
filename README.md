# Personal Workbench（个人工作台）

[中文](README.md) | [English](README.en.md)

一款小巧的个人工作台桌面应用：管本周任务、记工作、看天气、放常用软件和链接。数据全部存在本机，无账号、无遥测。

> 下载：v0.1.1 三端安装包已发布在 [GitHub Releases](https://github.com/nexs-wang/Personal_Open-Source_Workbench/releases/tag/v0.1.1)，请从该 Release 下载对应平台的安装包。

## 安装

### macOS

1. 下载 macOS 包：若下载的是 `.dmg`，直接双击打开；若下载的是 `.zip`，先解压，再双击打开里面的 `.dmg`。把「Personal Workbench」拖到「应用程序」；不要直接运行解压出来的 App。
2. 应用只有 ad-hoc 签名，未做 Apple 开发者签名与公证，首次打开会被 Gatekeeper 拦截，按顺序任选一种放行（只需做一次）：
   - 在 Finder 里右键（或 Control+点按）「Personal Workbench」→「打开」→ 弹窗里再点「打开」。
   - 若右键菜单没有「打开」或仍被拦截（macOS 15 及更新版本常见）：先双击打开一次被拦截后，进「系统设置」→「隐私与安全性」，在页面下方找到「Personal Workbench」被阻止的提示，点「仍要打开」→ 输入密码确认 → 再点「打开」。
   - 或在拖到「应用程序」后，在终端执行下面命令去掉隔离标记再正常双击打开：
     ```bash
     xattr -dr com.apple.quarantine "/Applications/Personal Workbench.app"
     ```

### Windows

下载 NSIS 安装包 `.exe`，双击按提示安装。未签名时 SmartScreen 可能提示，选择「更多信息」→「仍要运行」。

### Linux

下载 `.deb` 后安装：

```bash
sudo apt install ./personal-workbench_0.1.1_amd64.deb
```

> Windows / Linux 包已通过 CI 构建，尚未真机验证；遇到问题欢迎提 Issue。

## 使用教程

### 首页卡片

- 首页是三栏卡片：个人信息、快捷操作、本周任务列表、日历、最近使用、日期天气、快捷入口等。
- 按住卡片拖动可以跨栏排序，顺序自动保存，重启保留。
- 每张卡右上角 🎨 可以单独调透明度（数值越大越透明，文字保持清晰），也可以跟随全局设置。
- 左栏底部「＋ 创建卡片」可以添加自定义卡：软件组、网页链接（多条可命名链接）、文件夹、备忘便签、倒计时、时钟、天气、文本片段、迷你待办。

### 本周任务

- 「本周任务列表」显示本周一至周日的任务，分待完成 / 已完成，按日期排序。
- 快速新建任务默认日期为今天；任务日期改到下周后会从本周列表消失，下周一自动出现。
- 点圆形勾选框直接完成，不用填工时。
- 任务可以可选关联链接、本地文件夹或备忘便签卡，创建时不填也可以，之后随时添加、修改、移除。
- 任务页可以搜索、编辑、删除任务。

### 天气与多城市

- 在「设置中心」搜索城市名，点选即可添加，不用填经纬度；可以添加多个城市。
- 首页天气卡同时显示每个城市的当前温度和今日 / 明日高低温，城市多时卡内滚动。
- 点刷新按钮更新天气（手动刷新，平时显示缓存）。

### 背景与透明度

- 首页右下角「🖼 换背景」或设置页可以更换背景图，自动居中铺满，可移除恢复默认。
- 设置页有全局透明度滑杆，拉动时有实时预览。

### 快捷入口

- 「快捷入口」卡添加常用软件，点击直接打开；软件多了自动网格排布、卡内滚动。
- 「最近使用」会显示最近打开的软件。

### 导出工作记录

- 快捷操作「导出工作记录」：选择日期区间（今天 / 本周 / 本月 / 自定义）和状态筛选，生成汇总。
- 可以复制 Markdown，或导出为文件保存。

### 设置

- 「设置中心」里可以管理多城市天气、背景图、全局透明度，并查看数据库路径。
- 界面语言可在设置里选中文 / English（默认中文）；只切换界面文案，你的任务、便签等数据不会被翻译。应用名已改为英文 Personal Workbench，数据目录不变，升级不丢数据。

## 数据存储

所有数据保存在本机 SQLite 数据库 `workbench.db`（设置页显示完整路径；macOS 在 `~/Library/Application Support/com.nexs-wang.personal-workbench/`）。备份就是拷贝这个文件；卸载应用不会自动删除数据。

## 本地开发

应用图标（`src-tauri/icons/` 下的 PNG）已提交进仓库，干净克隆后无需先生成图标，装好 Rust 与 Tauri CLI 即可直接运行：

```bash
git clone https://github.com/nexs-wang/Personal_Open-Source_Workbench.git
cd Personal_Open-Source_Workbench
cargo install tauri-cli --version "^2" --locked   # 首次需要
cargo tauri dev
```

改图标设计时运行 `python3 scripts/make_icons.py` 重新生成，并把新 PNG 一起提交。

## 许可证

MIT，见 [LICENSE](LICENSE)。
