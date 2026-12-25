//! Tauri 命令层：薄封装 workbench-core，不含业务逻辑。
//! 数据全本地 SQLite，无账号、无遥测、无后台任务。

use std::path::PathBuf;
use tauri::{Manager, State};
use workbench_core::{HomeData, Page, Profile, Shortcut, CustomCard, DayTaskStat, RangeReport, Store, Task, WorkRecord};

struct AppState {
    store: Store,
    db_path: PathBuf,
}

type CmdResult<T> = Result<T, String>;

#[tauri::command]
fn home(state: State<AppState>, today: String, feed_page: i64, feed_size: i64) -> CmdResult<HomeData> {
    state.store.home(&today, feed_page, feed_size)
}

#[tauri::command]
fn list_tasks(state: State<AppState>, done: Option<bool>, query: String, page: i64, page_size: i64) -> CmdResult<Page<Task>> {
    state.store.list_tasks(done, &query, page, page_size)
}

#[tauri::command]
fn add_task(state: State<AppState>, title: String, notes: String, priority: i64, due_date: Option<String>,
            link_kind: Option<String>, link_target: Option<String>) -> CmdResult<i64> {
    state.store.add_task_with_link(&title, &notes, priority, due_date.as_deref(),
        link_kind.as_deref(), link_target.as_deref())
}

#[tauri::command]
fn update_task(state: State<AppState>, id: i64, title: String, notes: String, priority: i64, due_date: Option<String>,
               link_kind: Option<String>, link_target: Option<String>) -> CmdResult<()> {
    state.store.update_task_with_link(id, &title, &notes, priority, due_date.as_deref(),
        link_kind.as_deref(), link_target.as_deref())
}

#[tauri::command]
fn set_task_done(state: State<AppState>, id: i64, done: bool) -> CmdResult<()> {
    state.store.set_task_done(id, done)
}

#[tauri::command]
fn delete_task(state: State<AppState>, id: i64) -> CmdResult<()> {
    state.store.delete_task(id)
}

#[tauri::command]
fn list_records(state: State<AppState>, query: String, page: i64, page_size: i64) -> CmdResult<Page<WorkRecord>> {
    state.store.list_records(&query, page, page_size)
}

#[tauri::command]
fn add_record(state: State<AppState>, date: String, project: String, hours: f64, status: String, content: String) -> CmdResult<i64> {
    state.store.add_record(&date, &project, hours, &status, &content)
}

#[tauri::command]
fn update_record(state: State<AppState>, id: i64, date: String, project: String, hours: f64, status: String, content: String) -> CmdResult<()> {
    state.store.update_record(id, &date, &project, hours, &status, &content)
}

#[tauri::command]
fn delete_record(state: State<AppState>, id: i64) -> CmdResult<()> {
    state.store.delete_record(id)
}

/// 勾选完成任务，可选生成关联记录（工时可跳过，task_id 幂等）
#[tauri::command]
fn complete_task(state: State<AppState>, id: i64, date: String, with_record: bool,
                 project: String, hours: Option<f64>) -> CmdResult<Option<i64>> {
    state.store.complete_task(id, &date, with_record, &project, hours)
}

/// 自选日期区间工作记录（状态/项目筛选，替代周报）
#[tauri::command]
fn range_report(state: State<AppState>, start: String, end: String,
                status: String, project: String) -> CmdResult<RangeReport> {
    state.store.range_report(&start, &end, &status, &project)
}

#[tauri::command]
fn list_projects(state: State<AppState>) -> CmdResult<Vec<String>> {
    state.store.list_projects()
}

/// 日历月视图数据：只查当月范围
#[tauri::command]
fn calendar_month(state: State<AppState>, from: String, to: String) -> CmdResult<serde_json::Value> {
    Ok(serde_json::json!({
        "records": state.store.records_between(&from, &to)?,
        "tasks": state.store.tasks_due_between(&from, &to)?,
    }))
}

#[tauri::command]
fn get_setting(state: State<AppState>, key: String) -> CmdResult<Option<String>> {
    state.store.get_setting(&key)
}

#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> CmdResult<()> {
    state.store.set_setting(&key, &value)
}

#[tauri::command]
fn get_profile(state: State<AppState>) -> CmdResult<Profile> {
    state.store.get_profile()
}

#[tauri::command]
fn set_profile(state: State<AppState>, profile: Profile) -> CmdResult<()> {
    state.store.set_profile(&profile)
}

#[tauri::command]
fn db_path(state: State<AppState>) -> String {
    state.db_path.display().to_string()
}

/// 导出区间工作记录 Markdown 到系统下载目录，返回文件路径
#[tauri::command]
fn export_range(app: tauri::AppHandle, state: State<AppState>, start: String, end: String,
                status: String, project: String) -> CmdResult<String> {
    let report = state.store.range_report(&start, &end, &status, &project)?;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let path = dir.join(format!("工作记录-{}-{}.md", report.start, report.end));
    std::fs::write(&path, &report.markdown).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}


// ----- 软件快捷方式 -----
#[derive(serde::Serialize)]
struct InstalledApp {
    name: String,
    path: String,
}

fn scan_dir_apps(dir: &std::path::Path, ext: &str, out: &mut Vec<InstalledApp>, depth: u32) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let path = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') { continue; }
        if path.extension().map(|x| x == ext).unwrap_or(false) {
            let display = name.trim_end_matches(&format!(".{ext}")).to_string();
            out.push(InstalledApp { name: display, path: path.display().to_string() });
        } else if depth > 0 && path.is_dir() {
            scan_dir_apps(&path, ext, out, depth - 1);
        }
    }
}

/// 列出已安装软件：macOS 扫 .app；Windows 扫开始菜单 .lnk；Linux 扫 .desktop
#[tauri::command]
fn list_installed_apps() -> Vec<InstalledApp> {
    let mut out = Vec::new();
    #[allow(unused_variables)]
    let home = std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    {
        scan_dir_apps(std::path::Path::new("/Applications"), "app", &mut out, 1);
        scan_dir_apps(std::path::Path::new("/System/Applications"), "app", &mut out, 1);
        if let Some(h) = &home { scan_dir_apps(&h.join("Applications"), "app", &mut out, 1); }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(pd) = std::env::var_os("ProgramData") {
            scan_dir_apps(&PathBuf::from(pd).join(r"Microsoft\Windows\Start Menu\Programs"), "lnk", &mut out, 3);
        }
        if let Some(ad) = std::env::var_os("APPDATA") {
            scan_dir_apps(&PathBuf::from(ad).join(r"Microsoft\Windows\Start Menu\Programs"), "lnk", &mut out, 3);
        }
    }
    #[cfg(target_os = "linux")]
    {
        scan_dir_apps(std::path::Path::new("/usr/share/applications"), "desktop", &mut out, 0);
        if let Some(h) = &home { scan_dir_apps(&h.join(".local/share/applications"), "desktop", &mut out, 0); }
        // .desktop 用文件名作显示名不够友好，尝试读 Name=
        for app in out.iter_mut() {
            if let Ok(text) = std::fs::read_to_string(&app.path) {
                for line in text.lines() {
                    if let Some(n) = line.strip_prefix("Name=") { app.name = n.trim().to_string(); break; }
                }
            }
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out.dedup_by(|a, b| a.path == b.path);
    out
}

#[tauri::command]
fn list_shortcuts(state: State<AppState>) -> CmdResult<Vec<Shortcut>> {
    state.store.list_shortcuts()
}

#[tauri::command]
fn add_shortcut(state: State<AppState>, name: String, path: String) -> CmdResult<i64> {
    // 手动填写的路径也校验存在，避免加进无效/伪造路径
    if !std::path::Path::new(path.trim()).exists() {
        return Err(format!("路径不存在：{}", path.trim()));
    }
    state.store.add_shortcut(&name, &path)
}

#[tauri::command]
fn delete_shortcut(state: State<AppState>, id: i64) -> CmdResult<()> {
    state.store.delete_shortcut(id)
}

/// 打开快捷方式指向的软件。只按 id 查库中路径，参数数组传参，不拼 shell。
#[tauri::command]
fn open_shortcut(state: State<AppState>, id: i64) -> CmdResult<()> {
    let sc = state.store.get_shortcut(id)?;
    let path = std::path::Path::new(&sc.path);
    if !path.exists() {
        return Err(format!("软件不存在或已被移动：{}", sc.path));
    }
    #[cfg(target_os = "macos")]
    let mut cmd = { let mut c = std::process::Command::new("open"); c.arg(&sc.path); c };
    #[cfg(target_os = "windows")]
    let mut cmd = {
        // 路径经环境变量传递，脚本为固定字符串，避免 cmd 引号注入
        let mut c = std::process::Command::new("powershell");
        c.args(["-NoProfile", "-Command", "Start-Process -FilePath $env:WORKBENCH_APP_PATH"])
            .env("WORKBENCH_APP_PATH", &sc.path);
        c
    };
    #[cfg(target_os = "linux")]
    let mut cmd = { let mut c = std::process::Command::new("gio"); c.args(["open", &sc.path]); c };
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    return Err("当前平台不支持打开软件".into());
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        cmd.spawn().map_err(|e| format!("打开失败：{e}"))?;
        let _ = state.store.mark_shortcut_opened(id);
        Ok(())
    }
}


#[tauri::command]
fn list_custom_cards(state: State<AppState>) -> CmdResult<Vec<CustomCard>> { state.store.list_custom_cards() }
#[tauri::command]
fn add_custom_card(state: State<AppState>, kind: String, title: String, payload: String, col: String) -> CmdResult<i64> {
    if kind=="folder" {
        let v: serde_json::Value = serde_json::from_str(&payload).map_err(|_| "数据格式错误".to_string())?;
        let path = v.get("path").and_then(|x|x.as_str()).unwrap_or("");
        if !std::path::Path::new(path).exists() { return Err(format!("路径不存在：{path}")); }
    }
    state.store.add_custom_card(&kind,&title,&payload,&col)
}
#[tauri::command]
fn update_custom_card(state: State<AppState>, id: i64, title: String, payload: String) -> CmdResult<()> {
    state.store.update_custom_card(id,&title,&payload)
}
#[tauri::command]
fn set_custom_card_col(state: State<AppState>, id: i64, col: String) -> CmdResult<()> {
    state.store.set_custom_card_col(id,&col)
}
#[tauri::command]
fn delete_custom_card(state: State<AppState>, id: i64) -> CmdResult<()> { state.store.delete_custom_card(id) }
fn open_external(target: &str) -> CmdResult<()> {
    #[cfg(target_os="macos")]
    let mut cmd={let mut c=std::process::Command::new("open");c.arg(target);c};
    #[cfg(target_os="windows")]
    let mut cmd={let mut c=std::process::Command::new("powershell");c.args(["-NoProfile","-Command","Start-Process -FilePath $env:WORKBENCH_TARGET"]).env("WORKBENCH_TARGET",target);c};
    #[cfg(target_os="linux")]
    let mut cmd={let mut c=std::process::Command::new("gio");c.args(["open",target]);c};
    #[cfg(not(any(target_os="macos",target_os="windows",target_os="linux")))]
    return Err("当前平台不支持打开".into());
    #[cfg(any(target_os="macos",target_os="windows",target_os="linux"))]
    { cmd.spawn().map_err(|e|format!("打开失败：{e}"))?; Ok(()) }
}
#[tauri::command]
fn open_url(url: String) -> CmdResult<()> {
    let u=url.trim();
    if !(u.starts_with("https://")||u.starts_with("http://")) { return Err("只允许 http/https 链接".into()); }
    open_external(u)
}
#[tauri::command]
fn open_folder(path: String) -> CmdResult<()> {
    if !std::path::Path::new(path.trim()).exists() { return Err(format!("路径不存在：{}",path.trim())); }
    open_external(path.trim())
}


#[tauri::command]
fn calendar_stats(state: State<AppState>, year: i64, month: u32) -> CmdResult<Vec<DayTaskStat>> {
    state.store.calendar_stats(year, month)
}
#[tauri::command]
fn tasks_on_date(state: State<AppState>, date: String) -> CmdResult<Vec<Task>> {
    state.store.tasks_on_date(&date)
}

/// 本地数据库真实占用字节数（主文件 + WAL + SHM）
#[tauri::command]
fn db_size(state: State<AppState>) -> u64 {
    let mut total = 0u64;
    for suffix in ["", "-wal", "-shm"] {
        let p = format!("{}{}", state.db_path.display(), suffix);
        if let Ok(m) = std::fs::metadata(&p) { total += m.len(); }
    }
    total
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db_path = dir.join("workbench.db");
            let store = Store::open(&db_path).map_err(std::io::Error::other)?;
            app.manage(AppState { store, db_path });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            home,
            list_tasks,
            add_task,
            update_task,
            set_task_done,
            delete_task,
            list_records,
            add_record,
            update_record,
            delete_record,
            complete_task,
            range_report,
            list_projects,
            calendar_month,
            get_setting,
            set_setting,
            db_path,
            get_profile,
            set_profile,
            export_range,
            list_installed_apps,
            list_shortcuts,
            add_shortcut,
            delete_shortcut,
            open_shortcut,
            db_size,
            list_custom_cards,
            add_custom_card,
            update_custom_card,
            delete_custom_card,
            set_custom_card_col,
            open_url,
            open_folder,
            calendar_stats,
            tasks_on_date
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
