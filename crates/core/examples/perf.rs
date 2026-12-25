//! 性能实测：cargo run --release -p workbench-core --example perf
use std::time::Instant;
use workbench_core::Store;

fn main() {
    let dir = std::env::temp_dir().join("workbench-perf");
    let _ = std::fs::remove_dir_all(&dir);
    let db = dir.join("perf.db");
    let t = Instant::now();
    let s = Store::open(&db).unwrap();
    println!("打开数据库+建表: {:?}", t.elapsed());

    let t = Instant::now();
    for i in 0..5000 {
        s.add_task(&format!("任务{i}"), "", (i % 3) as i64, Some("2026-12-25")).unwrap();
    }
    for i in 0..5000 {
        let day = 21 + (i % 7);
        s.add_record(&format!("2026-12-{day}"), "项目A", 1.5, "done", &format!("工作{i}")).unwrap();
    }
    println!("写入 5000 任务 + 5000 记录: {:?}", t.elapsed());

    let t = Instant::now();
    let h = s.home("2026-12-24", 1, 10).unwrap();
    println!("首页查询(1万条数据): {:?} (feed total={})", t.elapsed(), h.feed.total);

    let t = Instant::now();
    let p = s.list_tasks(Some(false), "任务49", 1, 20).unwrap();
    println!("任务分页搜索: {:?} (命中 {})", t.elapsed(), p.total);

    let t = Instant::now();
    let r = s.range_report("2026-12-21", "2026-12-27", "all", "").unwrap();
    println!("区间记录聚合(5000条): {:?} (总工时 {})", t.elapsed(), r.total_hours);

    let size = std::fs::metadata(&db).unwrap().len();
    println!("数据库文件大小: {} KiB", size / 1024);
}
