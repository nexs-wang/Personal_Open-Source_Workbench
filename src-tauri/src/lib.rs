//! Tauri 命令层：薄封装 workbench-core，不含业务逻辑。
//! 数据全本地 SQLite，无账号、无遥测、无后台任务。

use std::path::PathBuf;
use tauri::{Manager, State};
use workbench_core::{HomeData, Page, Profile, Store, Task, WeeklyReport, WorkRecord};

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
fn add_task(state: State<AppState>, title: String, notes: String, priority: i64, due_date: Option<String>) -> CmdResult<i64> {
    state.store.add_task(&title, &notes, priority, due_date.as_deref())
}

#[tauri::command]
fn update_task(state: State<AppState>, id: i64, title: String, notes: String, priority: i64, due_date: Option<String>) -> CmdResult<()> {
    state.store.update_task(id, &title, &notes, priority, due_date.as_deref())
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

#[tauri::command]
fn weekly_report(state: State<AppState>, date: String) -> CmdResult<WeeklyReport> {
    state.store.weekly_report(&date)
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

/// 导出周报 Markdown 到系统下载目录，返回文件路径
#[tauri::command]
fn export_weekly(app: tauri::AppHandle, state: State<AppState>, date: String) -> CmdResult<String> {
    let report = state.store.weekly_report(&date)?;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let path = dir.join(format!("周报-{}.md", report.monday));
    std::fs::write(&path, &report.markdown).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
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
            weekly_report,
            calendar_month,
            get_setting,
            set_setting,
            db_path,
            get_profile,
            set_profile,
            export_weekly
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
