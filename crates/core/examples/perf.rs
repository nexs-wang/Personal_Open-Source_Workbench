//! 性能实测（任务 #24）：cargo run --release -p workbench-core --example perf
//! 同环境同数据基线/复测：固定种子数据，每项多次取中位数（µs）。
//! 种子：20000 任务（500 本周、1000 已完成带关联记录、其余下月未完成）
//!      + 4000 普通记录（本周区间内）+ 设置/快捷方式/自定义卡各若干。
//! 冷启动口径：重开已建库 + 首页查询（操作系统页缓存为热的，标注为 warm-cache）。
use std::time::{Duration, Instant};
use workbench_core::Store;

fn median(mut v: Vec<Duration>) -> Duration {
    v.sort();
    v[v.len() / 2]
}
fn bench<T>(name: &str, reps: usize, mut f: impl FnMut(usize) -> T) {
    // 预热 3 次不计
    for i in 0..3 { std::hint::black_box(f(i)); }
    let mut times = Vec::with_capacity(reps);
    for i in 0..reps {
        let t = Instant::now();
        std::hint::black_box(f(i));
        times.push(t.elapsed());
    }
    println!("{name}: median {:.1} µs (n={reps})", median(times).as_secs_f64() * 1e6);
}

fn main() {
    let dir = std::env::temp_dir().join("workbench-perf24");
    let _ = std::fs::remove_dir_all(&dir);
    let db = dir.join("perf.db");
    let t = Instant::now();
    let s = Store::open(&db).unwrap();
    println!("首次打开+建表: {:?}", t.elapsed());

    let t = Instant::now();
    for i in 0..500 {
        let day = 21 + (i % 7);
        s.add_task(&format!("本周任务{i}"), "备注", (i % 3) as i64,
                   Some(&format!("2026-12-{day}"))).unwrap();
    }
    let mut done_ids = Vec::new();
    for i in 0..1000 {
        let id = s.add_task(&format!("已完成任务{i}"), "", 1, Some("2026-12-23")).unwrap();
        done_ids.push(id);
    }
    for id in &done_ids {
        s.complete_task(*id, "2026-12-23", true, "", None).unwrap();
    }
    for i in 0..18500 {
        s.add_task(&format!("下月任务{i}"), "", (i % 3) as i64, Some("2027-01-15")).unwrap();
    }
    for i in 0..4000 {
        let day = 21 + (i % 7);
        s.add_record(&format!("2026-12-{day}"), "项目A", 1.5, "done",
                     &format!("工作{i}")).unwrap();
    }
    for i in 0..20 {
        s.add_shortcut(&format!("软件{i}"), &format!("/Applications/App{i}.app")).unwrap();
        s.add_custom_card("note", &format!("便签{i}"), "{\"text\":\"x\"}", "left").unwrap();
    }
    s.set_setting("home_layout_v2", "{}").unwrap();
    s.set_setting("card_style_v1", "{}").unwrap();
    println!("种子写入 20000 任务 + 5000 记录: {:?}", t.elapsed());
    println!("数据库文件大小: {} KiB", std::fs::metadata(&db).unwrap().len() / 1024);

    // 冷启动（warm-cache）：重开库 + 首页
    bench("cold_open+home", 21, |_| {
        let s2 = Store::open(&db).unwrap();
        s2.home("2026-12-24").unwrap().week_tasks.len()
    });
    bench("home", 51, |_| s.home("2026-12-24").unwrap().week_tasks.len());
    bench("calendar_stats", 51, |_| s.calendar_stats(2026, 12).unwrap().len());
    bench("list_tasks_empty_query", 51, |_| s.list_tasks(None, "", 1, 20).unwrap().total);
    bench("list_tasks_search", 51, |_| s.list_tasks(Some(false), "任务49", 1, 20).unwrap().total);
    bench("list_shortcuts", 51, |_| s.list_shortcuts().unwrap().len());
    bench("list_custom_cards", 51, |_| s.list_custom_cards().unwrap().len());
    bench("get_setting", 51, |_| s.get_setting("home_layout_v2").unwrap().map(|v| v.len()));
    bench("range_report_export", 21, |_| {
        s.range_report("2026-12-21", "2026-12-27", "all", "").unwrap().markdown.len()
    });
    // 任务操作：每次用新任务，避免重复完成同一条
    let mut add_ids = Vec::new();
    bench("add_task", 101, |i| {
        let id = s.add_task(&format!("操作任务{i}"), "", 1, Some("2026-12-24")).unwrap();
        add_ids.push(id);
        id
    });
    bench("update_task", 101, |i| {
        let id = add_ids[i % add_ids.len()];
        s.update_task(id, "操作任务改", "", 2, Some("2026-12-24")).unwrap()
    });
    let mut complete_ids = Vec::new();
    for i in 0..104 {
        complete_ids.push(s.add_task(&format!("待完成{i}"), "", 1, Some("2026-12-24")).unwrap());
    }
    bench("complete_task", 101, |i| {
        s.complete_task(complete_ids[i], "2026-12-24", true, "", None).unwrap()
    });
}
