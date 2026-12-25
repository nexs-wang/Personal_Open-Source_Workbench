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
    pub link_kind: Option<String>, // 可选关联：url | folder | note（备忘便签卡 id 存 link_target）
    pub link_target: Option<String>,
    pub done_at: Option<String>,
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
    pub task_id: Option<i64>, // 完成转记录的来源任务（幂等键），手动记录为 None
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
    pub week_tasks: Vec<Task>, // 本周（周一至周日）按 due_date 的全部任务，含已完成
    pub week_start: String,
    pub week_end: String,
    pub feed: Page<FeedItem>,
}

/// 个人信息（存 settings 表 profile_* 键；头像为 data URL，≤512KB）
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Profile {
    pub name: String,
    pub title: String,
    pub email: String,
    pub bio: String,
    pub avatar: String, // data:image/...;base64,... 或空
}

/// 软件快捷方式：点击在工作台直接打开已安装软件
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Shortcut {
    pub id: i64,
    pub name: String,
    pub path: String,
    pub created_at: String,
    pub last_opened_at: Option<String>,
    pub open_count: i64,
}

/// 用户自定义卡片：kind 决定 payload(JSON) 结构
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomCard {
    pub id: i64,
    pub kind: String,
    pub title: String,
    pub payload: String,
    pub col: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DayTaskStat { pub date:String, pub created:i64, pub completed:i64, pub pending:i64 }

/// 日期区间工作记录汇总（替代旧周报：区间/状态/项目均由用户自选）
#[derive(Debug, Clone, Serialize)]
pub struct RangeEntry {
    pub date: String,
    pub kind: String,   // record | task
    pub title: String,
    pub project: String,
    pub hours: Option<f64>, // 任务无工时
    pub status: String, // done | doing | pending
}

#[derive(Debug, Clone, Serialize)]
pub struct RangeReport {
    pub start: String,
    pub end: String,
    pub status: String,  // done | pending | all
    pub project: String, // 空=全部项目；__none__=未分类
    pub total_hours: f64,
    pub record_count: i64,
    pub done_count: i64,
    pub doing_count: i64,
    pub pending_task_count: i64,
    pub entries: Vec<RangeEntry>,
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
  link_kind TEXT,
  link_target TEXT,
  done_at TEXT,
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
  task_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_records_date ON records(date DESC, id DESC);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shortcuts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_opened_at TEXT,
  open_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS custom_cards(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  col TEXT NOT NULL DEFAULT 'left',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA cache_size=-512; -- 页缓存上限 512KB（默认 2MB），本地小库足够，省内存
";

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(path).map_err(db_err)?;
        conn.execute_batch(SCHEMA).map_err(db_err)?;
        Self::migrate(&conn)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    pub fn open_memory() -> Result<Self> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        conn.execute_batch(SCHEMA).map_err(db_err)?;
        Self::migrate(&conn)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    /// 旧库迁移：补列（已存在则跳过），旧数据原样保留
    fn migrate(conn: &Connection) -> Result<()> {
        fn cols(conn: &Connection, table: &str) -> Result<Vec<String>> {
            let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})")).map_err(db_err)?;
            let v: Vec<String> = stmt.query_map([], |r| r.get::<_, String>(1))
                .map_err(db_err)?.collect::<std::result::Result<_, _>>().map_err(db_err)?;
            Ok(v)
        }
        let sc = cols(conn, "shortcuts")?;
        if !sc.iter().any(|c| c == "last_opened_at") {
            conn.execute("ALTER TABLE shortcuts ADD COLUMN last_opened_at TEXT", []).map_err(db_err)?;
        }
        if !sc.iter().any(|c| c == "open_count") {
            conn.execute("ALTER TABLE shortcuts ADD COLUMN open_count INTEGER NOT NULL DEFAULT 0", []).map_err(db_err)?;
        }
        if !cols(conn, "tasks")?.iter().any(|c| c == "done_at") {
            conn.execute("ALTER TABLE tasks ADD COLUMN done_at TEXT", []).map_err(db_err)?;
            // 旧已完成任务以 updated_at 近似完成时间，日历口径不丢
            conn.execute("UPDATE tasks SET done_at=updated_at WHERE done=1 AND done_at IS NULL", [])
                .map_err(db_err)?;
        }
        let tc = cols(conn, "tasks")?;
        if !tc.iter().any(|c| c == "link_kind") {
            conn.execute("ALTER TABLE tasks ADD COLUMN link_kind TEXT", []).map_err(db_err)?;
        }
        if !tc.iter().any(|c| c == "link_target") {
            conn.execute("ALTER TABLE tasks ADD COLUMN link_target TEXT", []).map_err(db_err)?;
        }
        if !cols(conn, "records")?.iter().any(|c| c == "task_id") {
            conn.execute("ALTER TABLE records ADD COLUMN task_id INTEGER", []).map_err(db_err)?;
        }
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_records_task_id ON records(task_id) WHERE task_id IS NOT NULL",
            []).map_err(db_err)?;
        Ok(())
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ----- 任务 -----
    /// 校验可选关联（parse, don't validate）：空 kind 表示无关联，返回 (None, None)。
    /// url 须 http/https；folder 须绝对路径或 ~/ 开头；note 须指向存在的备忘便签卡。
    fn parse_task_link(conn: &Connection, kind: Option<&str>, target: Option<&str>)
        -> Result<(Option<String>, Option<String>)> {
        let kind = kind.map(str::trim).filter(|k| !k.is_empty());
        let Some(kind) = kind else { return Ok((None, None)) };
        let target = target.map(str::trim).filter(|t| !t.is_empty())
            .ok_or("关联目标不能为空")?;
        if target.chars().count() > 1000 {
            return Err("关联目标过长".into());
        }
        match kind {
            "url" => {
                if !(target.starts_with("https://") || target.starts_with("http://"))
                    || target.len() < 10 || target.contains(char::is_whitespace) {
                    return Err("关联链接须为 http:// 或 https:// 地址".into());
                }
            }
            "folder" => {
                if !(target.starts_with('/') || target.starts_with("~/")) {
                    return Err("关联文件夹须为绝对路径（/ 或 ~/ 开头）".into());
                }
            }
            "note" => {
                let id: i64 = target.parse().map_err(|_| "备忘便签卡 id 无效")?;
                let n: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM custom_cards WHERE id=?1 AND kind='note'",
                    params![id], |r| r.get(0)).map_err(db_err)?;
                if n == 0 {
                    return Err("备忘便签卡不存在，请重新选择".into());
                }
            }
            _ => return Err("关联类型无效".into()),
        }
        Ok((Some(kind.to_string()), Some(target.to_string())))
    }

    pub fn add_task(&self, title: &str, notes: &str, priority: i64, due_date: Option<&str>) -> Result<i64> {
        self.add_task_with_link(title, notes, priority, due_date, None, None)
    }

    pub fn add_task_with_link(&self, title: &str, notes: &str, priority: i64, due_date: Option<&str>,
                              link_kind: Option<&str>, link_target: Option<&str>) -> Result<i64> {
        let title = title.trim();
        if title.is_empty() {
            return Err("任务标题不能为空".into());
        }
        if let Some(d) = due_date {
            parse_date(d)?;
        }
        let conn = self.lock();
        let (lk, lt) = Self::parse_task_link(&conn, link_kind, link_target)?;
        conn.execute(
            "INSERT INTO tasks(title,notes,priority,due_date,link_kind,link_target) VALUES(?1,?2,?3,?4,?5,?6)",
            params![title, notes, priority.clamp(0, 2), due_date, lk, lt],
        )
        .map_err(db_err)?;
        Ok(conn.last_insert_rowid())
    }

    pub fn update_task(&self, id: i64, title: &str, notes: &str, priority: i64, due_date: Option<&str>) -> Result<()> {
        // 旧签名保留关联不变（星标等局部更新不丢关联）
        let cur = self.query_tasks("WHERE id=?", &[&id], 1, 0)?;
        let cur = cur.first().ok_or("任务不存在")?;
        self.update_task_with_link(id, title, notes, priority, due_date,
            cur.link_kind.as_deref(), cur.link_target.as_deref())
    }

    pub fn update_task_with_link(&self, id: i64, title: &str, notes: &str, priority: i64, due_date: Option<&str>,
                                 link_kind: Option<&str>, link_target: Option<&str>) -> Result<()> {
        if title.trim().is_empty() {
            return Err("任务标题不能为空".into());
        }
        if let Some(d) = due_date {
            parse_date(d)?;
        }
        let conn = self.lock();
        // 失效便签关联（卡已删）允许原样保留或移除，只拦新指向不存在的卡：
        // 若与现有值相同则跳过存在性校验，避免改个标题都被失效关联卡住。
        let existing: Option<(Option<String>, Option<String>)> = conn.query_row(
            "SELECT link_kind,link_target FROM tasks WHERE id=?1", params![id],
            |r| Ok((r.get(0)?, r.get(1)?))).ok();
        let unchanged = existing.as_ref().map(|(k, t)| {
            k.as_deref() == link_kind.map(str::trim).filter(|x| !x.is_empty())
                && t.as_deref() == link_target.map(str::trim).filter(|x| !x.is_empty())
        }).unwrap_or(false);
        let (lk, lt) = if unchanged {
            (link_kind.map(|k| k.trim().to_string()), link_target.map(|t| t.trim().to_string()))
        } else {
            Self::parse_task_link(&conn, link_kind, link_target)?
        };
        let n = conn.execute(
            "UPDATE tasks SET title=?1,notes=?2,priority=?3,due_date=?4,link_kind=?5,link_target=?6,updated_at=datetime('now','localtime') WHERE id=?7",
            params![title.trim(), notes, priority.clamp(0, 2), due_date, lk, lt, id],
        ).map_err(db_err)?;
        if n == 0 { Err("任务不存在".into()) } else { Ok(()) }
    }

    pub fn set_task_done(&self, id: i64, done: bool) -> Result<()> {
        // done_at 只在未完成->完成时写入；取消完成清空
        let n = self.lock().execute(
            "UPDATE tasks SET done=?1,
               done_at=CASE WHEN ?1=1 AND done=0 THEN datetime('now','localtime')
                            WHEN ?1=0 THEN NULL ELSE done_at END,
               updated_at=datetime('now','localtime') WHERE id=?2",
            params![done as i64, id],
        ).map_err(db_err)?;
        if n == 0 { Err("任务不存在".into()) } else { Ok(()) }
    }

    /// 点完成直接完成：前端无项目/工时流程，with_record=true 自动生成关联记录供导出，
    /// 以 task_id 为幂等键 upsert，取消再勾选只更新同一条。工时可为 None（记 0h）。
    /// 返回生成的记录 id（跳过时 None）。
    pub fn complete_task(&self, id: i64, date: &str, with_record: bool,
                         project: &str, hours: Option<f64>) -> Result<Option<i64>> {
        parse_date(date)?;
        let hours = hours.unwrap_or(0.0);
        if !hours.is_finite() || hours < 0.0 {
            return Err("工时不能为负数".into());
        }
        let mut conn = self.lock();
        let title: String = conn.query_row("SELECT title FROM tasks WHERE id=?1", params![id], |r| r.get(0))
            .map_err(|_| "任务不存在".to_string())?;
        let tx = conn.transaction().map_err(db_err)?;
        tx.execute(
            "UPDATE tasks SET done=1,
               done_at=CASE WHEN done=0 THEN datetime('now','localtime') ELSE done_at END,
               updated_at=datetime('now','localtime') WHERE id=?1",
            params![id]).map_err(db_err)?;
        let record_id = if with_record {
            tx.execute(
                "INSERT INTO records(date,project,hours,status,content,task_id)
                 VALUES(?1,?2,?3,'done',?4,?5)
                 ON CONFLICT(task_id) WHERE task_id IS NOT NULL DO UPDATE SET
                   date=excluded.date, project=excluded.project, hours=excluded.hours,
                   status='done', content=excluded.content",
                params![date, project.trim(), hours, title, id]).map_err(db_err)?;
            Some(tx.query_row("SELECT id FROM records WHERE task_id=?1", params![id], |r| r.get(0))
                .map_err(db_err)?)
        } else { None };
        tx.commit().map_err(db_err)?;
        Ok(record_id)
    }

    pub fn delete_task(&self, id: i64) -> Result<()> {
        self.lock().execute("DELETE FROM tasks WHERE id=?1", params![id]).map_err(db_err)?;
        Ok(())
    }

    fn query_tasks(&self, where_sql: &str, args: &[&dyn rusqlite::ToSql], limit: i64, offset: i64) -> Result<Vec<Task>> {
        let conn = self.lock();
        let sql = format!(
            "SELECT id,title,notes,priority,done,due_date,link_kind,link_target,done_at,created_at,updated_at FROM tasks {where_sql} \
             ORDER BY done ASC, (due_date IS NULL) ASC, due_date ASC, created_at DESC, id DESC LIMIT ? OFFSET ?"
        );
        let mut stmt = conn.prepare(&sql).map_err(db_err)?;
        let mut all: Vec<&dyn rusqlite::ToSql> = args.to_vec();
        all.push(&limit);
        all.push(&offset);
        let rows = stmt.query_map(all.as_slice(), |r| {
            Ok(Task {
                id: r.get(0)?, title: r.get(1)?, notes: r.get(2)?, priority: r.get(3)?,
                done: r.get::<_, i64>(4)? != 0, due_date: r.get(5)?,
                link_kind: r.get(6)?, link_target: r.get(7)?, done_at: r.get(8)?,
                created_at: r.get(9)?, updated_at: r.get(10)?,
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
            "SELECT id,date,project,hours,status,content,task_id,created_at FROM records {where_sql} \
             ORDER BY date DESC, id DESC LIMIT ? OFFSET ?"
        );
        let mut stmt = conn.prepare(&sql).map_err(db_err)?;
        let mut all: Vec<&dyn rusqlite::ToSql> = args.to_vec();
        all.push(&limit);
        all.push(&offset);
        let rows = stmt.query_map(all.as_slice(), |r| {
            Ok(WorkRecord {
                id: r.get(0)?, date: r.get(1)?, project: r.get(2)?, hours: r.get(3)?,
                status: r.get(4)?, content: r.get(5)?, task_id: r.get(6)?, created_at: r.get(7)?,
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
        let done_tasks = self.query_tasks("WHERE done=1 AND substr(done_at,1,10)=?", &[&today], 5, 0)?;
        let today_records = self.query_records("WHERE date=?", &[&today], 50, 0)?;
        // 本周任务列表：归属只看 due_date（周一至周日），勾选完成不改变归属周；
        // 无日期/上周遗留/下周任务不进本周，下周一自动进入新一周。
        let week_start = monday_of(today)?;
        let week_end = add_days(&week_start, 6)?;
        let week_tasks = self.query_tasks(
            "WHERE due_date>=? AND due_date<=?", &[&week_start, &week_end], 500, 0)?;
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
            pending_tasks, done_tasks, today_records, week_tasks, week_start, week_end,
            feed: Page { items, total, page: feed_page, page_size: feed_size },
        })
    }

    // ----- 日期区间工作记录（替代周报） -----

    /// 已有项目名（非空、去重排序），供区间页项目筛选下拉
    pub fn list_projects(&self) -> Result<Vec<String>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT DISTINCT project FROM records WHERE project<>'' ORDER BY project ASC").map_err(db_err)?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0)).map_err(db_err)?;
        rows.collect::<std::result::Result<_, _>>().map_err(db_err)
    }

    /// 自选日期区间生成工作记录。状态映射（口径）：
    /// done=区间内 records done + 完成日在区间内且无关联记录的已完成任务（导出不丢已完成）；
    /// pending=records doing + 截止日在区间内未勾选任务；all=两者都取。
    /// 任务取消完成後其关联记录失效，不再计入。项目筛选只作用于记录（任务无项目）：
    /// project 非空时任务不纳入；project="__none__" 表示未分类（project=''）。总工时只算记录。
    pub fn range_report(&self, start: &str, end: &str, status: &str, project: &str) -> Result<RangeReport> {
        if parse_date(start)? > parse_date(end)? {
            return Err("开始日期不能晚于结束日期".into());
        }
        let status = match status {
            "done" => "done",
            "pending" | "doing" => "pending",
            "all" | "" => "all",
            _ => return Err("状态筛选不合法".into()),
        };
        let project = project.trim();
        let mut records = self.records_between(start, end)?;
        // 取消完成的任务，其自动关联记录失效，不计入导出（任务本身按未完成口径出现）
        if records.iter().any(|r| r.task_id.is_some()) {
            let pending_ids: std::collections::HashSet<i64> = self
                .query_tasks("WHERE done=0", &[], 10000, 0)?
                .iter().map(|t| t.id).collect();
            records.retain(|r| r.task_id.map_or(true, |tid| !pending_ids.contains(&tid)));
        }
        records.retain(|r| {
            let status_ok = match status {
                "done" => r.status == "done",
                "pending" => r.status == "doing",
                _ => true,
            };
            let project_ok = if project.is_empty() { true }
                else if project == "__none__" { r.project.is_empty() }
                else { r.project == project };
            status_ok && project_ok
        });
        // 未完成任务无项目：选了具体项目（含未分类）时不纳入，避免口径含糊
        let pending_tasks = if status != "done" && project.is_empty() {
            self.query_tasks("WHERE done=0 AND due_date>=? AND due_date<=?",
                             &[&start, &end], 10000, 0)?
        } else { Vec::new() };
        // 已完成但无关联记录的任务（旧版跳过记录/直接勾选）：按完成日纳入导出，不丢已完成
        let done_tasks = if status != "pending" && project.is_empty() {
            self.query_tasks(
                "WHERE done=1 AND substr(done_at,1,10)>=? AND substr(done_at,1,10)<=? \
                 AND NOT EXISTS (SELECT 1 FROM records WHERE records.task_id=tasks.id)",
                &[&start, &end], 10000, 0)?
        } else { Vec::new() };

        let total_hours: f64 = records.iter().map(|r| r.hours).sum();
        let done_count = records.iter().filter(|r| r.status == "done").count() as i64
            + done_tasks.len() as i64;
        let doing_count = records.len() as i64
            - records.iter().filter(|r| r.status == "done").count() as i64;
        let record_count = records.len() as i64 + done_tasks.len() as i64;

        let mut entries: Vec<RangeEntry> = records.iter().map(|r| RangeEntry {
            date: r.date.clone(), kind: "record".into(), title: r.content.clone(),
            project: r.project.clone(), hours: Some(r.hours), status: r.status.clone(),
        }).collect();
        entries.extend(pending_tasks.iter().map(|t| RangeEntry {
            date: t.due_date.clone().unwrap_or_default(), kind: "task".into(),
            title: t.title.clone(), project: String::new(), hours: None, status: "pending".into(),
        }));
        entries.extend(done_tasks.iter().map(|t| RangeEntry {
            date: t.done_at.clone().unwrap_or_default().chars().take(10).collect(),
            kind: "task".into(), title: t.title.clone(), project: String::new(),
            hours: None, status: "done".into(),
        }));
        entries.sort_by(|a, b| a.date.cmp(&b.date).then(a.kind.cmp(&b.kind)));

        let mut by_project: BTreeMap<String, (f64, i64)> = BTreeMap::new();
        for r in &records {
            let key = if r.project.is_empty() { "未分类".to_string() } else { r.project.clone() };
            let e = by_project.entry(key).or_default();
            e.0 += r.hours;
            e.1 += 1;
        }
        let mut projects: Vec<_> = by_project.into_iter().collect();
        projects.sort_by(|a, b| b.1.0.partial_cmp(&a.1.0).unwrap_or(std::cmp::Ordering::Equal));

        let status_label = match status { "done" => "已完成", "pending" => "未完成", _ => "全部" };
        let mut md = format!("# 工作记录（{start} ~ {end}）\n\n");
        md.push_str(&format!(
            "- 筛选：{status_label}{}\n- 工作记录：{} 条（已完成 {} / 进行中 {}）\n- 未完成任务：{} 条\n- 总工时：{:.1} 小时\n",
            if project.is_empty() { String::new() }
            else if project == "__none__" { " · 项目：未分类".to_string() }
            else { format!(" · 项目：{project}") },
            record_count, done_count, doing_count, pending_tasks.len(), total_hours));
        if entries.is_empty() {
            md.push_str("\n该区间暂无符合条件的工作记录。\n");
        } else {
            if !projects.is_empty() {
                md.push_str("\n## 项目投入\n\n");
                for (name, (hours, count)) in &projects {
                    let pct = if total_hours > 0.0 { hours / total_hours * 100.0 } else { 0.0 };
                    md.push_str(&format!("- {name}：{hours:.1} 小时（{pct:.0}%），{count} 条\n"));
                }
            }
            md.push_str("\n## 明细\n");
            let mut cur = String::new();
            for e in &entries {
                if e.date != cur {
                    cur = e.date.clone();
                    md.push_str(&format!("\n### {cur}\n\n"));
                }
                let mark = match e.status.as_str() {
                    "done" => "已完成", "doing" => "进行中", _ => "未完成",
                };
                let proj = if e.project.is_empty() { String::new() } else { format!("[{}] ", e.project) };
                match e.hours {
                    Some(h) => md.push_str(&format!("- {proj}{}（{:.1}h，{mark}）\n", e.title, h)),
                    None if e.status == "done" =>
                        md.push_str(&format!("- {proj}{}（任务，{mark}）\n", e.title)),
                    None => md.push_str(&format!("- {proj}{}（任务，截止 {}，{mark}）\n", e.title, e.date)),
                }
            }
        }
        Ok(RangeReport {
            start: start.to_string(), end: end.to_string(),
            status: status.to_string(), project: project.to_string(),
            total_hours, record_count,
            done_count, doing_count, pending_task_count: pending_tasks.len() as i64,
            entries, markdown: md,
        })
    }

    // ----- 软件快捷方式 -----
    pub fn validate_shortcut(name: &str, path: &str) -> Result<(String, String)> {
        let name = name.trim();
        let path = path.trim();
        if name.is_empty() || name.chars().count() > 100 {
            return Err("软件名称不能为空且不超过 100 字".into());
        }
        if path.is_empty() || path.chars().count() > 1024
            || path.contains('\0') || path.contains('\n') || path.contains('\r') {
            return Err("软件路径无效".into());
        }
        Ok((name.to_string(), path.to_string()))
    }

    pub fn list_shortcuts(&self) -> Result<Vec<Shortcut>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT id,name,path,created_at,last_opened_at,open_count FROM shortcuts ORDER BY id ASC").map_err(db_err)?;
        let rows = stmt.query_map([], |r| Ok(Shortcut {
            id: r.get(0)?, name: r.get(1)?, path: r.get(2)?, created_at: r.get(3)?,
            last_opened_at: r.get(4)?, open_count: r.get(5)?,
        })).map_err(db_err)?;
        rows.collect::<std::result::Result<_, _>>().map_err(db_err)
    }

    pub fn add_shortcut(&self, name: &str, path: &str) -> Result<i64> {
        let (name, path) = Self::validate_shortcut(name, path)?;
        let conn = self.lock();
        conn.execute("INSERT INTO shortcuts(name,path) VALUES(?1,?2)", params![name, path])
            .map_err(|e| if e.to_string().contains("UNIQUE") {
                "这个软件已经添加过了".to_string()
            } else { db_err(e) })?;
        Ok(conn.last_insert_rowid())
    }

    pub fn delete_shortcut(&self, id: i64) -> Result<()> {
        self.lock().execute("DELETE FROM shortcuts WHERE id=?1", params![id]).map_err(db_err)?;
        Ok(())
    }

    pub fn get_shortcut(&self, id: i64) -> Result<Shortcut> {
        self.lock().query_row(
            "SELECT id,name,path,created_at,last_opened_at,open_count FROM shortcuts WHERE id=?1", params![id],
            |r| Ok(Shortcut { id: r.get(0)?, name: r.get(1)?, path: r.get(2)?, created_at: r.get(3)?, last_opened_at: r.get(4)?, open_count: r.get(5)? }),
        ).map_err(|_| "快捷方式不存在".to_string())
    }

    /// 记录一次打开（最近使用/常用工具排序依据）
    pub fn mark_shortcut_opened(&self, id: i64) -> Result<()> {
        let n = self.lock().execute(
            "UPDATE shortcuts SET last_opened_at=datetime('now','localtime'), open_count=open_count+1 WHERE id=?1",
            params![id]).map_err(db_err)?;
        if n == 0 { return Err("快捷方式不存在".into()); }
        Ok(())
    }

    // ----- 设置 -----

    // ----- 自定义卡片 -----
    pub fn validate_custom_card(kind: &str, title: &str, payload: &str, col: &str) -> Result<(String,String,String,String)> {
        const KINDS: [&str;9] = ["apps","link","folder","note","countdown","clock","weather","snippet","todo"];
        if !KINDS.contains(&kind) { return Err(format!("不支持的卡片类型：{kind}")); }
        let title = title.trim();
        if title.is_empty() || title.chars().count() > 60 { return Err("卡片标题不能为空且不超过 60 字".into()); }
        if !["left","mid","right"].contains(&col) { return Err("卡片栏位不合法".into()); }
        if payload.len() > 20000 { return Err("卡片内容过大".into()); }
        let v: serde_json::Value = serde_json::from_str(payload).map_err(|_| "卡片数据格式错误".to_string())?;
        let obj = v.as_object().ok_or("卡片数据格式错误")?;
        let get_str = |k:&str| obj.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        match kind {
            "link" => {
                // 多链接格式 links=[{name,url}]（可为空，删光后卡内可再添加）；
                // 无 links 时兼容旧单条格式 {url}。
                let valid_url = |u:&str| (u.starts_with("https://")||u.starts_with("http://")) && u.len()>=10;
                if let Some(links) = obj.get("links") {
                    let arr = links.as_array().ok_or("链接清单格式错误")?;
                    if arr.len() > 50 { return Err("链接数量不能超过 50 条".into()); }
                    for it in arr {
                        let o = it.as_object().ok_or("链接清单格式错误")?;
                        let name = o.get("name").and_then(|x|x.as_str()).unwrap_or("").trim();
                        if name.chars().count() > 60 { return Err("链接名称不能超过 60 字".into()); }
                        let u = o.get("url").and_then(|x|x.as_str()).unwrap_or("").trim();
                        if !valid_url(u) { return Err("链接必须是 http/https 地址".into()); }
                    }
                } else if !valid_url(&get_str("url")) {
                    return Err("链接必须是 http/https 地址".into());
                }
            }
            "folder" => { if get_str("path").is_empty() { return Err("文件夹路径不能为空".into()); } }
            "countdown" => { parse_date(&get_str("date"))?; }
            "clock" => { if get_str("tz").is_empty() { return Err("时区不能为空".into()); } }
            "weather" => {
                let lat=obj.get("lat").and_then(|x|x.as_f64()).ok_or("纬度不合法")?;
                let lon=obj.get("lon").and_then(|x|x.as_f64()).ok_or("经度不合法")?;
                if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) { return Err("经纬度超出范围".into()); }
            }
            "note"|"snippet" => { if get_str("text").is_empty() { return Err("文本不能为空".into()); } }
            "todo" => { if !obj.get("items").map(|x|x.is_array()).unwrap_or(false) { return Err("待办清单格式错误".into()); } }
            "apps" => { if !obj.get("shortcut_ids").map(|x|x.is_array()).unwrap_or(false) { return Err("软件清单格式错误".into()); } }
            _ => {}
        }
        Ok((kind.to_string(), title.to_string(), payload.to_string(), col.to_string()))
    }
    pub fn list_custom_cards(&self) -> Result<Vec<CustomCard>> {
        let conn = self.lock();
        let mut stmt = conn.prepare("SELECT id,kind,title,payload,col,created_at FROM custom_cards ORDER BY id ASC").map_err(db_err)?;
        let rows = stmt.query_map([], |r| Ok(CustomCard{ id:r.get(0)?, kind:r.get(1)?, title:r.get(2)?, payload:r.get(3)?, col:r.get(4)?, created_at:r.get(5)? })).map_err(db_err)?;
        rows.collect::<std::result::Result<_,_>>().map_err(db_err)
    }
    pub fn add_custom_card(&self, kind:&str, title:&str, payload:&str, col:&str) -> Result<i64> {
        let (kind,title,payload,col)=Self::validate_custom_card(kind,title,payload,col)?;
        let conn=self.lock();
        conn.execute("INSERT INTO custom_cards(kind,title,payload,col) VALUES(?1,?2,?3,?4)", params![kind,title,payload,col]).map_err(db_err)?;
        Ok(conn.last_insert_rowid())
    }
    pub fn update_custom_card(&self, id:i64, title:&str, payload:&str) -> Result<()> {
        let conn=self.lock();
        let kind: String = conn.query_row("SELECT kind FROM custom_cards WHERE id=?1", params![id], |r|r.get(0))
            .map_err(|_| "卡片不存在".to_string())?;
        let col: String = conn.query_row("SELECT col FROM custom_cards WHERE id=?1", params![id], |r|r.get(0)).map_err(db_err)?;
        let (_,title,payload,_)=Self::validate_custom_card(&kind,title,payload,&col)?;
        conn.execute("UPDATE custom_cards SET title=?1,payload=?2 WHERE id=?3", params![title,payload,id]).map_err(db_err)?;
        Ok(())
    }
    pub fn set_custom_card_col(&self, id:i64, col:&str) -> Result<()> {
        if !["left","mid","right"].contains(&col) { return Err("卡片栏位不合法".into()); }
        let n=self.lock().execute("UPDATE custom_cards SET col=?1 WHERE id=?2", params![col,id]).map_err(db_err)?;
        if n==0 { return Err("卡片不存在".into()); }
        Ok(())
    }
    pub fn delete_custom_card(&self, id:i64) -> Result<()> {
        self.lock().execute("DELETE FROM custom_cards WHERE id=?1", params![id]).map_err(db_err)?;
        Ok(())
    }


    /// 日历月统计：created=当天创建数，completed=当天完成数(done_at)，pending=当天创建且未完成数
    pub fn calendar_stats(&self, year:i64, month:u32) -> Result<Vec<DayTaskStat>> {
        if !(1..=12).contains(&month) { return Err("月份不合法".into()); }
        let prefix = format!("{year:04}-{month:02}");
        let conn=self.lock();
        let mut stmt=conn.prepare(
          "SELECT d, SUM(created), SUM(completed), SUM(pending) FROM (
             SELECT substr(created_at,1,10) d, 1 created, 0 completed, CASE WHEN done=0 THEN 1 ELSE 0 END pending FROM tasks
             UNION ALL
             SELECT substr(done_at,1,10) d, 0, 1, 0 FROM tasks WHERE done=1 AND done_at IS NOT NULL
           ) WHERE substr(d,1,7)=?1 GROUP BY d ORDER BY d").map_err(db_err)?;
        let rows=stmt.query_map(params![prefix],|r|Ok(DayTaskStat{date:r.get(0)?,created:r.get(1)?,completed:r.get(2)?,pending:r.get(3)?})).map_err(db_err)?;
        rows.collect::<std::result::Result<_,_>>().map_err(db_err)
    }
    pub fn tasks_on_date(&self, date:&str) -> Result<Vec<Task>> {
        parse_date(date)?;
        let conn=self.lock();
        let mut stmt=conn.prepare(
          "SELECT id,title,notes,priority,done,due_date,link_kind,link_target,done_at,created_at,updated_at FROM tasks
           WHERE substr(created_at,1,10)=?1 OR due_date=?1 OR (done=1 AND substr(done_at,1,10)=?1)
           ORDER BY done ASC, id DESC LIMIT 100").map_err(db_err)?;
        let rows=stmt.query_map(params![date],|r|Ok(Task{id:r.get(0)?,title:r.get(1)?,notes:r.get(2)?,priority:r.get(3)?,done:r.get::<_,i64>(4)?!=0,due_date:r.get(5)?,link_kind:r.get(6)?,link_target:r.get(7)?,done_at:r.get(8)?,created_at:r.get(9)?,updated_at:r.get(10)?})).map_err(db_err)?;
        rows.collect::<std::result::Result<_,_>>().map_err(db_err)
    }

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

    // ----- 个人信息 -----
    pub fn get_profile(&self) -> Result<Profile> {
        let g = |k: &str| self.get_setting(k).map(|v| v.unwrap_or_default());
        Ok(Profile {
            name: g("profile_name")?,
            title: g("profile_title")?,
            email: g("profile_email")?,
            bio: g("profile_bio")?,
            avatar: g("profile_avatar")?,
        })
    }

    pub fn set_profile(&self, p: &Profile) -> Result<()> {
        if p.name.chars().count() > 50 || p.title.chars().count() > 100
            || p.email.chars().count() > 200 || p.bio.chars().count() > 500 {
            return Err("个人信息字段过长".into());
        }
        if !p.avatar.is_empty() {
            let ok_mime = ["data:image/png;base64,", "data:image/jpeg;base64,",
                           "data:image/webp;base64,", "data:image/gif;base64,"]
                .iter().any(|m| p.avatar.starts_with(m));
            if !ok_mime {
                return Err("头像必须是 PNG/JPEG/WebP/GIF 图片".into());
            }
            // base64 长度约 4/3 原始字节；上限 512KB
            if p.avatar.len() > 512 * 1024 * 4 / 3 + 64 {
                return Err("头像不能超过 512KB".into());
            }
        }
        self.set_setting("profile_name", p.name.trim())?;
        self.set_setting("profile_title", p.title.trim())?;
        self.set_setting("profile_email", p.email.trim())?;
        self.set_setting("profile_bio", p.bio.trim())?;
        self.set_setting("profile_avatar", &p.avatar)?;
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
    fn range_report_status_mapping_and_bounds() {
        let s = Store::open_memory().unwrap();
        s.add_record("2026-12-21", "项目A", 3.0, "done", "写需求文档").unwrap(); // 起始日（含）
        s.add_record("2026-12-23", "项目A", 2.5, "doing", "联调接口").unwrap();
        s.add_record("2026-12-27", "工具", 4.0, "done", "区间末日工作").unwrap(); // 结束日（含）
        s.add_record("2026-12-28", "项目A", 9.0, "done", "区间外").unwrap();
        s.add_record("2026-12-20", "项目A", 9.0, "done", "区间前").unwrap();
        s.add_task("区间内未完成", "", 1, Some("2026-12-25")).unwrap();
        s.add_task("区间外未完成", "", 1, Some("2026-12-30")).unwrap();
        let done_task = s.add_task("已勾选任务不进未完成", "", 1, Some("2026-12-25")).unwrap();
        s.set_task_done(done_task, true).unwrap();
        // 无关联记录的已完成任务按完成日纳入导出（固定完成日，避免依赖运行日期）
        s.lock().execute("UPDATE tasks SET done_at='2026-12-25 10:00:00' WHERE id=?1",
            rusqlite::params![done_task]).unwrap();

        // 全部：done 记录 + doing 记录 + 已完成任务 + 区间内未完成任务；边界含起止日
        let all = s.range_report("2026-12-21", "2026-12-27", "all", "").unwrap();
        assert_eq!(all.record_count, 4);
        assert_eq!(all.done_count, 3);
        assert!(all.markdown.contains("已勾选任务不进未完成（任务，已完成）"));
        assert_eq!(all.doing_count, 1);
        assert_eq!(all.pending_task_count, 1);
        assert!((all.total_hours - 9.5).abs() < 1e-9);
        assert!(all.markdown.contains("项目A：5.5 小时（58%）"));
        assert!(all.markdown.contains("区间内未完成"));
        assert!(!all.markdown.contains("区间外"));
        assert!(!all.markdown.contains("区间前"));

        // 已完成：records done + 无关联记录的已完成任务
        let done = s.range_report("2026-12-21", "2026-12-27", "done", "").unwrap();
        assert_eq!((done.record_count, done.done_count, done.pending_task_count), (3, 3, 0));
        assert!((done.total_hours - 7.0).abs() < 1e-9);

        // 未完成：records doing + 截止日在区间内未勾选任务
        let pending = s.range_report("2026-12-21", "2026-12-27", "pending", "").unwrap();
        assert_eq!((pending.record_count, pending.doing_count, pending.pending_task_count), (1, 1, 1));
        assert!((pending.total_hours - 2.5).abs() < 1e-9);

        // 项目筛选：只取该项目记录；任务无项目，筛选时不纳入
        let proj = s.range_report("2026-12-21", "2026-12-27", "all", "项目A").unwrap();
        assert_eq!((proj.record_count, proj.pending_task_count), (2, 0));
        assert!((proj.total_hours - 5.5).abs() < 1e-9);
        assert_eq!(s.list_projects().unwrap(), vec!["工具".to_string(), "项目A".to_string()]);

        // 空区间与非法参数
        let empty = s.range_report("2027-01-01", "2027-01-31", "all", "").unwrap();
        assert_eq!((empty.record_count, empty.pending_task_count), (0, 0));
        assert!(empty.markdown.contains("暂无符合条件"));
        assert!(s.range_report("2026-12-27", "2026-12-21", "all", "").is_err());
        assert!(s.range_report("2026-12-21", "2026-12-27", "nope", "").is_err());
    }

    #[test]
    fn range_export_auto_record_and_uncheck_stale() {
        // 点完成自动关联记录（0h）进导出；取消完成後关联记录失效，只按未完成出现一次
        let s = Store::open_memory().unwrap();
        let t = s.add_task("直接完成导出", "", 1, Some("2026-12-25")).unwrap();
        s.complete_task(t, "2026-12-25", true, "", None).unwrap();
        let r = s.range_report("2026-12-21", "2026-12-27", "done", "").unwrap();
        assert_eq!((r.record_count, r.done_count), (1, 1));
        assert!(r.markdown.contains("直接完成导出"));
        s.set_task_done(t, false).unwrap();
        let r2 = s.range_report("2026-12-21", "2026-12-27", "all", "").unwrap();
        assert_eq!((r2.record_count, r2.done_count, r2.pending_task_count), (0, 0, 1));
        assert_eq!(r2.markdown.matches("直接完成导出").count(), 1);
    }

    #[test]
    fn complete_task_record_idempotent_and_skip() {
        let s = Store::open_memory().unwrap();
        // 跳过：只完成不生成记录，done_at 写入
        let t1 = s.add_task("跳过工时", "", 1, None).unwrap();
        assert_eq!(s.complete_task(t1, "2026-12-25", false, "", None).unwrap(), None);
        let got = &s.list_tasks(Some(true), "跳过工时", 1, 10).unwrap().items[0];
        assert!(got.done && got.done_at.is_some());
        assert_eq!(s.list_records("", 1, 10).unwrap().total, 0);
        // 取消完成清空 done_at
        s.set_task_done(t1, false).unwrap();
        assert!(s.list_tasks(Some(false), "跳过工时", 1, 10).unwrap().items[0].done_at.is_none());

        // 完成并记录（工时可空记 0h）；取消再勾选只更新同一条，不重复
        let t2 = s.add_task("写方案", "", 2, Some("2026-12-25")).unwrap();
        let rid = s.complete_task(t2, "2026-12-25", true, "项目A", None).unwrap().unwrap();
        let recs = s.list_records("", 1, 10).unwrap();
        assert_eq!(recs.total, 1);
        assert_eq!(recs.items[0].task_id, Some(t2));
        assert_eq!(recs.items[0].hours, 0.0);
        s.set_task_done(t2, false).unwrap();
        let rid2 = s.complete_task(t2, "2026-12-26", true, "项目B", Some(2.5)).unwrap().unwrap();
        assert_eq!(rid, rid2);
        let recs = s.list_records("", 1, 10).unwrap();
        assert_eq!(recs.total, 1);
        assert_eq!((recs.items[0].date.as_str(), recs.items[0].project.as_str()), ("2026-12-26", "项目B"));
        assert!((recs.items[0].hours - 2.5).abs() < 1e-9);
        // 生成的记录可被区间已完成取到
        let r = s.range_report("2026-12-26", "2026-12-26", "done", "").unwrap();
        assert_eq!(r.done_count, 1);
        assert!(s.complete_task(99999, "2026-12-25", true, "", Some(1.0)).is_err());
        assert!(s.complete_task(t2, "2026-12-25", true, "", Some(-1.0)).is_err());
    }

    #[test]
    fn migrate_old_schema_keeps_data() {
        // 构造旧版表结构（无 done_at/task_id），打开后自动补列且数据不丢
        let dir = std::env::temp_dir().join(format!("workbench-migrate-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("old.db");
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute_batch(
                "CREATE TABLE tasks(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,
                   notes TEXT NOT NULL DEFAULT '',priority INTEGER NOT NULL DEFAULT 1,
                   done INTEGER NOT NULL DEFAULT 0,due_date TEXT,
                   created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
                   updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
                 CREATE TABLE records(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT NOT NULL,
                   project TEXT NOT NULL DEFAULT '',hours REAL NOT NULL DEFAULT 0,
                   status TEXT NOT NULL DEFAULT 'done',content TEXT NOT NULL,
                   created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
                 INSERT INTO tasks(title,done,updated_at) VALUES('旧已完成',1,'2026-12-20 10:00:00');
                 INSERT INTO tasks(title,done) VALUES('旧待办',0);
                 INSERT INTO records(date,project,hours,status,content)
                   VALUES('2026-12-20','项目A',2.0,'done','旧记录');",
            ).unwrap();
        }
        let s = Store::open(&db).unwrap();
        let done = s.list_tasks(Some(true), "", 1, 10).unwrap();
        assert_eq!(done.total, 1);
        assert_eq!(done.items[0].done_at.as_deref(), Some("2026-12-20 10:00:00")); // updated_at 回填
        assert_eq!(s.list_tasks(Some(false), "", 1, 10).unwrap().total, 1);
        let recs = s.list_records("", 1, 10).unwrap();
        assert_eq!(recs.total, 1);
        assert_eq!(recs.items[0].task_id, None);
        // 迁移后完成转记录可用
        let t = s.list_tasks(Some(false), "", 1, 10).unwrap().items[0].id;
        assert!(s.complete_task(t, "2026-12-25", true, "项目A", Some(1.0)).unwrap().is_some());
        drop(s);
        let _ = std::fs::remove_dir_all(&dir);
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
    fn task_time_ordering() {
        // 规则：待完成在前；有截止的按截止升序；无截止的按创建时间倒序（新在前）；已完成殿后
        let s = Store::open_memory().unwrap();
        let no_due_old = s.add_task("无截止旧", "", 1, None).unwrap();
        let due_late = s.add_task("截止晚", "", 1, Some("2026-12-30")).unwrap();
        let due_early = s.add_task("截止早", "", 1, Some("2026-12-25")).unwrap();
        let no_due_new = s.add_task("无截止新", "", 1, None).unwrap();
        let done = s.add_task("已完成", "", 1, Some("2026-12-20")).unwrap();
        s.set_task_done(done, true).unwrap();
        let ids: Vec<i64> = s.list_tasks(None, "", 1, 10).unwrap().items.iter().map(|t| t.id).collect();
        assert_eq!(ids, vec![due_early, due_late, no_due_new, no_due_old, done]);
    }

    #[test]
    fn profile_roundtrip_and_avatar_limit() {
        let s = Store::open_memory().unwrap();
        assert_eq!(s.get_profile().unwrap().name, "");
        let p = Profile { name: " yehan ".into(), title: "开发者".into(),
            email: "a@b.c".into(), bio: "你好".into(),
            avatar: "data:image/png;base64,iVBORw0KGgo=".into() };
        s.set_profile(&p).unwrap();
        let got = s.get_profile().unwrap();
        assert_eq!(got.name, "yehan");
        assert_eq!(got.title, "开发者");
        assert!(got.avatar.starts_with("data:image/png"));
        let big = Profile { avatar: format!("data:image/png;base64,{}", "A".repeat(800_000)), ..p.clone() };
        assert!(s.set_profile(&big).is_err());
        let bad = Profile { avatar: "https://example.com/a.png".into(), ..p };
        assert!(s.set_profile(&bad).is_err());
    }



    #[test]
    fn calendar_stats_counts() {
        let s=Store::open_memory().unwrap();
        let a=s.add_task("a","",1,None).unwrap();
        s.add_task("b","",1,None).unwrap();
        s.set_task_done(a,true).unwrap();
        let now=s.list_tasks(None,"",1,10).unwrap().items[0].created_at.clone();
        let (y,m)=(now[0..4].parse::<i64>().unwrap(), now[5..7].parse::<u32>().unwrap());
        let stats=s.calendar_stats(y,m).unwrap();
        let today=&stats[stats.len()-1];
        assert_eq!((today.created,today.completed,today.pending),(2,1,1));
        assert_eq!(s.tasks_on_date(&now[0..10]).unwrap().len(),2);
        assert!(s.calendar_stats(y,13).is_err());
    }
    #[test]
    fn custom_cards_crud_and_validation() {
        let s = Store::open_memory().unwrap();
        let id = s.add_custom_card("link","文档","{\"url\":\"https://example.com\"}","left").unwrap();
        assert_eq!(s.list_custom_cards().unwrap().len(),1);
        assert!(s.add_custom_card("link","坏","{\"url\":\"javascript:alert(1)\"}","left").is_err());
        assert!(s.add_custom_card("countdown","日","{\"date\":\"2026-13-01\"}","mid").is_err());
        assert!(s.add_custom_card("weather","天","{\"lat\":999,\"lon\":0}","right").is_err());
        assert!(s.add_custom_card("nope","x","{}","left").is_err());
        s.update_custom_card(id,"新标题","{\"url\":\"https://example.org\"}").unwrap();
        assert_eq!(s.list_custom_cards().unwrap()[0].title,"新标题");
        // 多链接格式：多条命名链接、删光为空、坏链接/超长名称拒绝
        s.update_custom_card(id,"链接集","{\"links\":[{\"name\":\"文档\",\"url\":\"https://example.com\"},{\"name\":\"\",\"url\":\"http://example.org/a\"}],\"url\":\"https://example.com\"}").unwrap();
        assert!(s.list_custom_cards().unwrap()[0].payload.contains("\"links\""));
        s.update_custom_card(id,"链接集","{\"links\":[],\"url\":\"\"}").unwrap();
        assert!(s.add_custom_card("link","坏","{\"links\":[{\"name\":\"x\",\"url\":\"javascript:alert(1)\"}]}","left").is_err());
        let long_name = "x".repeat(61);
        assert!(s.add_custom_card("link","坏",&format!("{{\"links\":[{{\"name\":\"{long_name}\",\"url\":\"https://example.com\"}}]}}"),"left").is_err());
        s.set_custom_card_col(id,"right").unwrap();
        assert_eq!(s.list_custom_cards().unwrap()[0].col,"right");
        assert!(s.set_custom_card_col(id,"nope").is_err());
        s.delete_custom_card(id).unwrap();
        assert!(s.list_custom_cards().unwrap().is_empty());
    }
    #[test]
    fn shortcuts_crud_and_validation() {
        let s = Store::open_memory().unwrap();
        assert!(s.list_shortcuts().unwrap().is_empty());
        let id = s.add_shortcut(" Safari ", "/Applications/Safari.app").unwrap();
        s.add_shortcut("微信", "/Applications/WeChat.app").unwrap();
        let list = s.list_shortcuts().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "Safari");
        assert_eq!(s.get_shortcut(id).unwrap().path, "/Applications/Safari.app");
        // 重复路径拒绝
        assert!(s.add_shortcut("Safari2", "/Applications/Safari.app").is_err());
        // 校验：空名/空路径/换行注入
        assert!(s.add_shortcut("", "/Applications/X.app").is_err());
        assert!(s.add_shortcut("X", "").is_err());
        assert!(s.add_shortcut("X", "/Applications/X.app\nrm -rf /").is_err());
        // 打开记录：last_opened_at 与 open_count
        assert_eq!(s.get_shortcut(id).unwrap().open_count, 0);
        assert!(s.get_shortcut(id).unwrap().last_opened_at.is_none());
        s.mark_shortcut_opened(id).unwrap();
        s.mark_shortcut_opened(id).unwrap();
        let opened = s.get_shortcut(id).unwrap();
        assert_eq!(opened.open_count, 2);
        assert!(opened.last_opened_at.is_some());
        assert!(s.mark_shortcut_opened(99999).is_err());
        s.delete_shortcut(id).unwrap();
        assert_eq!(s.list_shortcuts().unwrap().len(), 1);
        assert!(s.get_shortcut(id).is_err());
    }

    #[test]
    fn settings_roundtrip() {
        let s = Store::open_memory().unwrap();
        assert_eq!(s.get_setting("city").unwrap(), None);
        s.set_setting("city", "上海").unwrap();
        s.set_setting("city", "北京").unwrap();
        assert_eq!(s.get_setting("city").unwrap().as_deref(), Some("北京"));
    }

    #[test]
    fn week_tasks_boundaries_sorting_and_belonging() {
        // 2026-12-21 周一 .. 12-27 周日；12-28 下周一
        let s = Store::open_memory().unwrap();
        s.add_task("上周遗留", "", 1, Some("2026-12-20")).unwrap();
        let mon = s.add_task("周一任务", "", 1, Some("2026-12-21")).unwrap();
        s.add_task("周日任务", "", 1, Some("2026-12-27")).unwrap();
        let next = s.add_task("下周任务", "", 1, Some("2026-12-28")).unwrap();
        s.add_task("无日期任务", "", 1, None).unwrap();
        s.add_task("周三任务", "", 1, Some("2026-12-23")).unwrap();
        // 周五视角与周日视角同一周；排序按 due_date 升序
        for today in ["2026-12-21", "2026-12-25", "2026-12-27"] {
            let h = s.home(today, 1, 1).unwrap();
            assert_eq!(h.week_start, "2026-12-21");
            assert_eq!(h.week_end, "2026-12-27");
            let titles: Vec<&str> = h.week_tasks.iter().map(|t| t.title.as_str()).collect();
            assert_eq!(titles, ["周一任务", "周三任务", "周日任务"], "today={today}");
        }
        // 勾选完成不改变归属周
        s.set_task_done(mon, true).unwrap();
        let h = s.home("2026-12-25", 1, 1).unwrap();
        assert!(h.week_tasks.iter().any(|t| t.id == mon && t.done));
        // 日期改到下周即消失；下周一自动出现；改回本周立刻显示
        s.update_task(mon, "周一任务", "", 1, Some("2026-12-29")).unwrap();
        assert!(!s.home("2026-12-25", 1, 1).unwrap().week_tasks.iter().any(|t| t.id == mon));
        let h2 = s.home("2026-12-28", 1, 1).unwrap(); // 下周一
        assert_eq!(h2.week_start, "2026-12-28");
        assert!(h2.week_tasks.iter().any(|t| t.id == next));
        assert!(h2.week_tasks.iter().any(|t| t.id == mon));
        s.update_task(mon, "周一任务", "", 1, Some("2026-12-26")).unwrap();
        assert!(s.home("2026-12-25", 1, 1).unwrap().week_tasks.iter().any(|t| t.id == mon));
    }

    #[test]
    fn task_link_optional_crud_validation_and_stale_note() {
        let s = Store::open_memory().unwrap();
        // 创建非必填：无关联直接保存
        let plain = s.add_task_with_link("无关联", "", 1, None, None, None).unwrap();
        assert!(s.list_tasks(None, "无关联", 1, 10).unwrap().items[0].link_kind.is_none());
        // URL / 文件夹关联
        let u = s.add_task_with_link("看文档", "", 1, None, Some("url"), Some("https://example.com/a")).unwrap();
        let f = s.add_task_with_link("开文件夹", "", 1, None, Some("folder"), Some("/Users/me/proj")).unwrap();
        // 非法关联拒绝
        assert!(s.add_task_with_link("x", "", 1, None, Some("url"), Some("javascript:alert(1)")).is_err());
        assert!(s.add_task_with_link("x", "", 1, None, Some("folder"), Some("relative/path")).is_err());
        assert!(s.add_task_with_link("x", "", 1, None, Some("note"), Some("99999")).is_err());
        assert!(s.add_task_with_link("x", "", 1, None, Some("bogus"), Some("y")).is_err());
        // 便签卡关联：事后添加 -> 修改 -> 移除
        let note = s.add_custom_card("note", "备忘", "{\"text\":\"hi\"}", "left").unwrap();
        s.update_task_with_link(plain, "无关联", "", 1, None, Some("note"), Some(&note.to_string())).unwrap();
        let t = &s.list_tasks(None, "无关联", 1, 10).unwrap().items[0];
        assert_eq!(t.link_kind.as_deref(), Some("note"));
        assert_eq!(t.link_target.as_deref(), Some(note.to_string().as_str()));
        // 旧签名 update（星标）不丢关联
        s.update_task(plain, "无关联", "", 2, None).unwrap();
        assert_eq!(s.list_tasks(None, "无关联", 1, 10).unwrap().items[0].link_kind.as_deref(), Some("note"));
        // 删任务不误删便签卡
        s.delete_task(u).unwrap();
        assert!(s.list_custom_cards().unwrap().iter().any(|c| c.id == note));
        // 便签卡删除后关联失效：原样保留可改标题，也可移除；新指向已删卡拒绝
        s.delete_custom_card(note).unwrap();
        s.update_task_with_link(plain, "改标题", "", 1, None, Some("note"), Some(&note.to_string())).unwrap();
        assert!(s.add_task_with_link("y", "", 1, None, Some("note"), Some(&note.to_string())).is_err());
        s.update_task_with_link(plain, "改标题", "", 1, None, None, None).unwrap();
        assert!(s.list_tasks(None, "改标题", 1, 10).unwrap().items[0].link_kind.is_none());
        let _ = f;
    }
}
