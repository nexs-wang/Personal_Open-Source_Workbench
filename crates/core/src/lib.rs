//! 个人工作台核心层：纯业务逻辑 + SQLite 数据访问。
//! 不依赖 Tauri，可独立测试。日期使用 `YYYY-MM-DD` 字符串，
//! 周计算用民用历算法自实现，避免引入日期库。

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;

pub type Result<T> = std::result::Result<T, String>;

fn db_err(e: rusqlite::Error) -> String {
    e.to_string()
}

// ---------- 日期工具（Howard Hinnant 民用历算法） ----------

/// (y,m,d) -> 自 1970-01-01 起的天数
pub fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = ((m + 9) % 12) as i64;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// 天数 -> (y,m,d)
pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub fn parse_date(s: &str) -> Result<i64> {
    let p: Vec<&str> = s.split('-').collect();
    if p.len() != 3 {
        return Err(format!("日期格式应为 YYYY-MM-DD: {s}"));
    }
    let y: i64 = p[0].parse().map_err(|_| "年份无效")?;
    let m: u32 = p[1].parse().map_err(|_| "月份无效")?;
    let d: u32 = p[2].parse().map_err(|_| "日期无效")?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return Err("日期超出范围".into());
    }
    Ok(days_from_civil(y, m, d))
}

pub fn fmt_date(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// 星期：0=周一 … 6=周日（1970-01-01 是周四）
pub fn weekday_mon0(days: i64) -> i64 {
    (days + 3).rem_euclid(7)
}

/// 某日期所在周的周一
pub fn monday_of(date: &str) -> Result<String> {
    let days = parse_date(date)?;
    Ok(fmt_date(days - weekday_mon0(days)))
}

pub fn add_days(date: &str, n: i64) -> Result<String> {
    Ok(fmt_date(parse_date(date)? + n))
}

// ---------- 数据模型 ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub id: i64,
    pub title: String,
    pub notes: String,
    pub priority: i64, // 0 低 1 中 2 高
    pub done: bool,
    pub due_date: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkRecord {
    pub id: i64,
    pub date: String,
    pub project: String,
    pub hours: f64,
    pub status: String, // done | doing
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Page<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FeedItem {
    pub kind: String, // task | record
    pub id: i64,
    pub title: String,
    pub detail: String,
    pub date: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct HomeData {
    pub pending_tasks: Vec<Task>,
    pub done_tasks: Vec<Task>,
    pub today_records: Vec<WorkRecord>,
    pub feed: Page<FeedItem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WeeklyReport {
    pub monday: String,
    pub sunday: String,
    pub total_hours: f64,
    pub record_count: i64,
    pub done_count: i64,
    pub doing_count: i64,
    pub markdown: String,
}

// ---------- 存储层 ----------

pub struct Store {
    conn: Mutex<Connection>,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS tasks(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 1,
  done INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_done_updated ON tasks(done, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
CREATE TABLE IF NOT EXISTS records(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  project TEXT NOT NULL DEFAULT '',
  hours REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'done',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_records_date ON records(date DESC, id DESC);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
";

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(path).map_err(db_err)?;
        conn.execute_batch(SCHEMA).map_err(db_err)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    pub fn open_memory() -> Result<Self> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        conn.execute_batch(SCHEMA).map_err(db_err)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ----- 任务 -----
    pub fn add_task(&self, title: &str, notes: &str, priority: i64, due_date: Option<&str>) -> Result<i64> {
        let title = title.trim();
        if title.is_empty() {
            return Err("任务标题不能为空".into());
        }
        if let Some(d) = due_date {
            parse_date(d)?;
        }
        let conn = self.lock();
        conn.execute(
            "INSERT INTO tasks(title,notes,priority,due_date) VALUES(?1,?2,?3,?4)",
            params![title, notes, priority.clamp(0, 2), due_date],
        )
        .map_err(db_err)?;
        Ok(conn.last_insert_rowid())
    }

    pub fn update_task(&self, id: i64, title: &str, notes: &str, priority: i64, due_date: Option<&str>) -> Result<()> {
        if title.trim().is_empty() {
            return Err("任务标题不能为空".into());
        }
        if let Some(d) = due_date {
            parse_date(d)?;
        }
        let n = self.lock().execute(
            "UPDATE tasks SET title=?1,notes=?2,priority=?3,due_date=?4,updated_at=datetime('now','localtime') WHERE id=?5",
            params![title.trim(), notes, priority.clamp(0, 2), due_date, id],
        ).map_err(db_err)?;
        if n == 0 { Err("任务不存在".into()) } else { Ok(()) }
    }

    pub fn set_task_done(&self, id: i64, done: bool) -> Result<()> {
        let n = self.lock().execute(
            "UPDATE tasks SET done=?1,updated_at=datetime('now','localtime') WHERE id=?2",
            params![done as i64, id],
        ).map_err(db_err)?;
        if n == 0 { Err("任务不存在".into()) } else { Ok(()) }
    }

    pub fn delete_task(&self, id: i64) -> Result<()> {
        self.lock().execute("DELETE FROM tasks WHERE id=?1", params![id]).map_err(db_err)?;
        Ok(())
    }

    fn query_tasks(&self, where_sql: &str, args: &[&dyn rusqlite::ToSql], limit: i64, offset: i64) -> Result<Vec<Task>> {
        let conn = self.lock();
        let sql = format!(
            "SELECT id,title,notes,priority,done,due_date,created_at,updated_at FROM tasks {where_sql} \
             ORDER BY done ASC, priority DESC, COALESCE(due_date,'9999-12-31') ASC, updated_at DESC LIMIT ? OFFSET ?"
        );
        let mut stmt = conn.prepare(&sql).map_err(db_err)?;
        let mut all: Vec<&dyn rusqlite::ToSql> = args.to_vec();
        all.push(&limit);
        all.push(&offset);
        let rows = stmt.query_map(all.as_slice(), |r| {
            Ok(Task {
                id: r.get(0)?, title: r.get(1)?, notes: r.get(2)?, priority: r.get(3)?,
                done: r.get::<_, i64>(4)? != 0, due_date: r.get(5)?,
                created_at: r.get(6)?, updated_at: r.get(7)?,
            })
        }).map_err(db_err)?;
        rows.collect::<std::result::Result<_, _>>().map_err(db_err)
    }

    /// 分页任务列表；done=None 表示全部，query 为标题/备注关键词
    pub fn list_tasks(&self, done: Option<bool>, query: &str, page: i64, page_size: i64) -> Result<Page<Task>> {
        let page = page.max(1);
        let page_size = page_size.clamp(1, 100);
        let like = format!("%{}%", query.trim());
        let (where_sql, total) = {
            let conn = self.lock();
            let (w, t) = match done {
                Some(d) => {
                    let t: i64 = conn.query_row(
                        "SELECT COUNT(*) FROM tasks WHERE done=?1 AND (title LIKE ?2 OR notes LIKE ?2)",
                        params![d as i64, like], |r| r.get(0)).map_err(db_err)?;
                    ("WHERE done=? AND (title LIKE ? OR notes LIKE ?)", t)
                }
                None => {
                    let t: i64 = conn.query_row(
                        "SELECT COUNT(*) FROM tasks WHERE title LIKE ?1 OR notes LIKE ?1",
                        params![like], |r| r.get(0)).map_err(db_err)?;
                    ("WHERE title LIKE ? OR notes LIKE ?", t)
                }
            };
            (w, t)
        };
        let items = match done {
            Some(d) => {
                let dv = d as i64;
                self.query_tasks(where_sql, &[&dv, &like, &like], page_size, (page - 1) * page_size)?
            }
            None => self.query_tasks(where_sql, &[&like, &like], page_size, (page - 1) * page_size)?,
        };
        Ok(Page { items, total, page, page_size })
    }

    // ----- 工作记录 -----
    pub fn add_record(&self, date: &str, project: &str, hours: f64, status: &str, content: &str) -> Result<i64> {
        parse_date(date)?;
        if content.trim().is_empty() {
            return Err("工作内容不能为空".into());
        }
        let status = if status == "doing" { "doing" } else { "done" };
        let conn = self.lock();
        conn.execute(
            "INSERT INTO records(date,project,hours,status,content) VALUES(?1,?2,?3,?4,?5)",
            params![date, project.trim(), hours.max(0.0), status, content.trim()],
        ).map_err(db_err)?;
        Ok(conn.last_insert_rowid())
    }

    pub fn update_record(&self, id: i64, date: &str, project: &str, hours: f64, status: &str, content: &str) -> Result<()> {
        parse_date(date)?;
        if content.trim().is_empty() {
            return Err("工作内容不能为空".into());
        }
        let status = if status == "doing" { "doing" } else { "done" };
        let n = self.lock().execute(
            "UPDATE records SET date=?1,project=?2,hours=?3,status=?4,content=?5 WHERE id=?6",
            params![date, project.trim(), hours.max(0.0), status, content.trim(), id],
        ).map_err(db_err)?;
        if n == 0 { Err("记录不存在".into()) } else { Ok(()) }
    }

    pub fn delete_record(&self, id: i64) -> Result<()> {
        self.lock().execute("DELETE FROM records WHERE id=?1", params![id]).map_err(db_err)?;
        Ok(())
    }

    fn query_records(&self, where_sql: &str, args: &[&dyn rusqlite::ToSql], limit: i64, offset: i64) -> Result<Vec<WorkRecord>> {
        let conn = self.lock();
        let sql = format!(
            "SELECT id,date,project,hours,status,content,created_at FROM records {where_sql} \
             ORDER BY date DESC, id DESC LIMIT ? OFFSET ?"
        );
        let mut stmt = conn.prepare(&sql).map_err(db_err)?;
        let mut all: Vec<&dyn rusqlite::ToSql> = args.to_vec();
        all.push(&limit);
        all.push(&offset);
        let rows = stmt.query_map(all.as_slice(), |r| {
            Ok(WorkRecord {
                id: r.get(0)?, date: r.get(1)?, project: r.get(2)?, hours: r.get(3)?,
                status: r.get(4)?, content: r.get(5)?, created_at: r.get(6)?,
            })
        }).map_err(db_err)?;
        rows.collect::<std::result::Result<_, _>>().map_err(db_err)
    }

    pub fn list_records(&self, query: &str, page: i64, page_size: i64) -> Result<Page<WorkRecord>> {
        let page = page.max(1);
        let page_size = page_size.clamp(1, 100);
        let like = format!("%{}%", query.trim());
        let total: i64 = self.lock().query_row(
            "SELECT COUNT(*) FROM records WHERE content LIKE ?1 OR project LIKE ?1",
            params![like], |r| r.get(0)).map_err(db_err)?;
        let items = self.query_records(
            "WHERE content LIKE ? OR project LIKE ?", &[&like, &like],
            page_size, (page - 1) * page_size)?;
        Ok(Page { items, total, page, page_size })
    }

    pub fn records_between(&self, from: &str, to: &str) -> Result<Vec<WorkRecord>> {
        parse_date(from)?;
        parse_date(to)?;
        self.query_records("WHERE date>=? AND date<=?", &[&from, &to], 10000, 0)
            .map(|mut v| { v.reverse(); v })
    }

    pub fn tasks_due_between(&self, from: &str, to: &str) -> Result<Vec<Task>> {
        parse_date(from)?;
        parse_date(to)?;
        self.query_tasks("WHERE due_date>=? AND due_date<=?", &[&from, &to], 10000, 0)
    }

    // ----- 首页 / 信息流 -----
    pub fn home(&self, today: &str, feed_page: i64, feed_size: i64) -> Result<HomeData> {
        parse_date(today)?;
        let pending_tasks = self.query_tasks("WHERE done=0", &[], 5, 0)?;
        let done_tasks = self.query_tasks("WHERE done=1", &[], 5, 0)?;
        let today_records = self.query_records("WHERE date=?", &[&today], 50, 0)?;
        let feed_page = feed_page.max(1);
        let feed_size = feed_size.clamp(1, 50);
        let conn = self.lock();
        let total: i64 = conn.query_row(
            "SELECT (SELECT COUNT(*) FROM tasks)+(SELECT COUNT(*) FROM records)", [], |r| r.get(0),
        ).map_err(db_err)?;
        let mut stmt = conn.prepare(
            "SELECT kind,id,title,detail,dt FROM (
               SELECT 'record' AS kind, id, content AS title,
                      project || ' · ' || hours || 'h · ' || status AS detail, date AS dt, created_at AS ts FROM records
               UNION ALL
               SELECT 'task', id, title,
                      CASE done WHEN 1 THEN '已完成' ELSE '待完成' END, substr(updated_at,1,10), updated_at FROM tasks
             ) ORDER BY ts DESC, id DESC LIMIT ?1 OFFSET ?2",
        ).map_err(db_err)?;
        let rows = stmt.query_map(params![feed_size, (feed_page - 1) * feed_size], |r| {
            Ok(FeedItem { kind: r.get(0)?, id: r.get(1)?, title: r.get(2)?, detail: r.get(3)?, date: r.get(4)? })
        }).map_err(db_err)?;
        let items = rows.collect::<std::result::Result<_, _>>().map_err(db_err)?;
        Ok(HomeData {
            pending_tasks, done_tasks, today_records,
            feed: Page { items, total, page: feed_page, page_size: feed_size },
        })
    }

    // ----- 周报 -----
    pub fn weekly_report(&self, any_date_in_week: &str) -> Result<WeeklyReport> {
        let monday = monday_of(any_date_in_week)?;
        let sunday = add_days(&monday, 6)?;
        let records = self.records_between(&monday, &sunday)?;
        let total_hours: f64 = records.iter().map(|r| r.hours).sum();
        let done_count = records.iter().filter(|r| r.status == "done").count() as i64;
        let doing_count = records.len() as i64 - done_count;

        let mut by_project: BTreeMap<String, (f64, i64)> = BTreeMap::new();
        for r in &records {
            let key = if r.project.is_empty() { "未分类".to_string() } else { r.project.clone() };
            let e = by_project.entry(key).or_default();
            e.0 += r.hours;
            e.1 += 1;
        }
        let mut projects: Vec<_> = by_project.into_iter().collect();
        projects.sort_by(|a, b| b.1.0.partial_cmp(&a.1.0).unwrap_or(std::cmp::Ordering::Equal));

        let mut md = format!("# 周报（{monday} ~ {sunday}）\n\n");
        if records.is_empty() {
            md.push_str("本周暂无工作记录。\n");
        } else {
            md.push_str(&format!(
                "- 工作记录：{} 条（已完成 {} / 进行中 {}）\n- 总工时：{:.1} 小时\n\n## 项目投入\n\n",
                records.len(), done_count, doing_count, total_hours
            ));
            for (name, (hours, count)) in &projects {
                let pct = if total_hours > 0.0 { hours / total_hours * 100.0 } else { 0.0 };
                md.push_str(&format!("- {name}：{hours:.1} 小时（{pct:.0}%），{count} 条\n"));
            }
            md.push_str("\n## 每日明细\n");
            let mut cur = String::new();
            for r in &records {
                if r.date != cur {
                    cur = r.date.clone();
                    md.push_str(&format!("\n### {cur}\n\n"));
                }
                let mark = if r.status == "done" { "已完成" } else { "进行中" };
                let proj = if r.project.is_empty() { String::new() } else { format!("[{}] ", r.project) };
                md.push_str(&format!("- {proj}{}（{:.1}h，{mark}）\n", r.content, r.hours));
            }
        }
        Ok(WeeklyReport {
            monday, sunday, total_hours,
            record_count: records.len() as i64, done_count, doing_count, markdown: md,
        })
    }

    // ----- 设置 -----
    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let conn = self.lock();
        let mut stmt = conn.prepare("SELECT value FROM settings WHERE key=?1").map_err(db_err)?;
        let mut rows = stmt.query(params![key]).map_err(db_err)?;
        match rows.next().map_err(db_err)? {
            Some(row) => Ok(Some(row.get(0).map_err(db_err)?)),
            None => Ok(None),
        }
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.lock().execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
            params![key, value],
        ).map_err(db_err)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn date_roundtrip_and_monday() {
        // 2026-12-25 是周五，周一为 2026-12-21
        assert_eq!(monday_of("2026-12-25").unwrap(), "2026-12-21");
        assert_eq!(monday_of("2026-12-21").unwrap(), "2026-12-21");
        assert_eq!(monday_of("2026-12-27").unwrap(), "2026-12-21");
        assert_eq!(add_days("2026-12-31", 1).unwrap(), "2027-01-01");
        assert_eq!(fmt_date(parse_date("2024-02-29").unwrap()), "2024-02-29");
        assert!(parse_date("2026/12/25").is_err());
    }

    #[test]
    fn task_pagination_and_done_filter() {
        let s = Store::open_memory().unwrap();
        for i in 0..25 {
            s.add_task(&format!("任务{i}"), "", 1, None).unwrap();
        }
        let p1 = s.list_tasks(Some(false), "", 1, 10).unwrap();
        assert_eq!(p1.total, 25);
        assert_eq!(p1.items.len(), 10);
        let p3 = s.list_tasks(Some(false), "", 3, 10).unwrap();
        assert_eq!(p3.items.len(), 5);
        s.set_task_done(p1.items[0].id, true).unwrap();
        assert_eq!(s.list_tasks(Some(false), "", 1, 10).unwrap().total, 24);
        assert_eq!(s.list_tasks(Some(true), "", 1, 10).unwrap().total, 1);
        assert_eq!(s.list_tasks(None, "任务2", 1, 50).unwrap().total, 6); // 任务2,20..24
    }

    #[test]
    fn weekly_report_aggregates() {
        let s = Store::open_memory().unwrap();
        s.add_record("2026-12-21", "项目A", 3.0, "done", "写需求文档").unwrap();
        s.add_record("2026-12-23", "项目A", 2.5, "doing", "联调接口").unwrap();
        s.add_record("2026-12-24", "工具", 4.0, "done", "写周报工具").unwrap();
        s.add_record("2026-12-28", "项目A", 9.0, "done", "下周的事").unwrap(); // 下周一，应排除
        let r = s.weekly_report("2026-12-25").unwrap();
        assert_eq!(r.monday, "2026-12-21");
        assert_eq!(r.sunday, "2026-12-27");
        assert_eq!(r.record_count, 3);
        assert!((r.total_hours - 9.5).abs() < 1e-9);
        assert_eq!(r.done_count, 2);
        assert_eq!(r.doing_count, 1);
        assert!(r.markdown.contains("项目A：5.5 小时（58%）"));
        assert!(!r.markdown.contains("下周的事"));
    }

    #[test]
    fn home_limits_and_feed_pagination() {
        let s = Store::open_memory().unwrap();
        for i in 0..8 {
            s.add_task(&format!("待办{i}"), "", 1, None).unwrap();
        }
        s.add_record("2026-12-24", "项目A", 1.0, "done", "今日工作").unwrap();
        let h = s.home("2026-12-24", 1, 5).unwrap();
        assert_eq!(h.pending_tasks.len(), 5);
        assert_eq!(h.today_records.len(), 1);
        assert_eq!(h.feed.total, 9);
        assert_eq!(h.feed.items.len(), 5);
        assert_eq!(s.home("2026-12-24", 2, 5).unwrap().feed.items.len(), 4);
    }

    #[test]
    fn settings_roundtrip() {
        let s = Store::open_memory().unwrap();
        assert_eq!(s.get_setting("city").unwrap(), None);
        s.set_setting("city", "上海").unwrap();
        s.set_setting("city", "北京").unwrap();
        assert_eq!(s.get_setting("city").unwrap().as_deref(), Some("北京"));
    }
}
