"use strict";
/* 个人工作台前端：原生 JS，零框架、零构建。
   小工具按需初始化；页面不可见时暂停非必要定时器（第十二章 12.4/12.6）。 */

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.hidden = true; }, 3200);
}
async function guard(fn) {
  try { return await fn(); } catch (e) { toast("出错：" + e); throw e; }
}

const pad = (n) => String(n).padStart(2, "0");
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => fmt(new Date());
const addDays = (dateStr, n) => {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + n);
  return fmt(d);
};
const PRI = ["低", "中", "高"];
const priTag = (p) => `<span class="tag ${p === 2 ? "high" : p === 0 ? "low" : ""}">${PRI[p]}优先级</span>`;

// ---------- 视图切换：离开视图时清理其定时器 ----------
let currentView = "home";
const viewCleanups = {}; // view -> [fn]
function onCleanup(view, fn) { (viewCleanups[view] ||= []).push(fn); }
function runCleanups(view) {
  (viewCleanups[view] || []).forEach((fn) => { try { fn(); } catch (_) {} });
  viewCleanups[view] = [];
}
const loaders = {};
function showView(name) {
  if (name !== currentView) { runCleanups(currentView); if (currentView === "widgets") cleanupWidgets(); }
  currentView = name;
  document.querySelectorAll(".view").forEach((v) => { v.hidden = v.id !== "view-" + name; });
  document.querySelectorAll("#nav button").forEach((b) =>
    b.classList.toggle("active", b.dataset.view === name));
  if (loaders[name]) guard(loaders[name]);
}
document.querySelectorAll("#nav button").forEach((b) =>
  b.addEventListener("click", () => showView(b.dataset.view)));

// ---------- 首页 ----------
let feedPage = 1;
async function loadHome() {
  $("#home-date").textContent = today();
  const h = await invoke("home", { today: today(), feedPage, feedSize: 10 });
  const taskLi = (t) => `<li><input type="checkbox" data-task-done="${t.id}" ${t.done ? "checked" : ""}>
    <span class="grow ${t.done ? "done-text" : ""}">${esc(t.title)}</span>${priTag(t.priority)}
    ${t.due_date ? `<span class="sub">${esc(t.due_date)}</span>` : ""}</li>`;
  $("#home-pending").innerHTML = h.pending_tasks.map(taskLi).join("") || '<li class="empty">暂无待完成任务</li>';
  $("#home-done").innerHTML = h.done_tasks.map(taskLi).join("") || '<li class="empty">暂无已完成任务</li>';
  $("#home-today").innerHTML = h.today_records.map((r) =>
    `<li><span class="tag">${esc(r.project || "未分类")}</span><span class="grow">${esc(r.content)}</span>
     <span class="sub">${r.hours}h · ${r.status === "done" ? "已完成" : "进行中"}</span></li>`).join("")
    || '<li class="empty">今天还没有记录，去「工作记录」添加</li>';
  $("#home-feed").innerHTML = h.feed.items.map((f) =>
    `<li><span class="tag">${f.kind === "task" ? "任务" : "记录"}</span>
     <span class="grow">${esc(f.title)}</span><span class="sub">${esc(f.detail)} · ${esc(f.date)}</span></li>`).join("")
    || '<li class="empty">暂无动态</li>';
  const pages = Math.max(1, Math.ceil(h.feed.total / h.feed.page_size));
  $("#feed-info").textContent = `第 ${h.feed.page} / ${pages} 页，共 ${h.feed.total} 条`;
  bindTaskCheckboxes($("#view-home"), loadHome);
}
function bindTaskCheckboxes(root, reload) {
  root.querySelectorAll("[data-task-done]").forEach((cb) =>
    cb.addEventListener("change", () => guard(async () => {
      await invoke("set_task_done", { id: Number(cb.dataset.taskDone), done: cb.checked });
      reload();
    })));
}
$("#feed-prev").addEventListener("click", () => { if (feedPage > 1) { feedPage--; guard(loadHome); } });
$("#feed-next").addEventListener("click", () => { feedPage++; guard(loadHome); });
loaders.home = loadHome;

// ---------- 任务 ----------
let taskPage = 1;
async function loadTasks() {
  const f = $("#task-filter").value;
  const p = await invoke("list_tasks", {
    done: f === "" ? null : f === "1",
    query: $("#task-query").value, page: taskPage, pageSize: 20,
  });
  $("#task-list").innerHTML = p.items.map((t) => `<li>
    <input type="checkbox" data-task-done="${t.id}" ${t.done ? "checked" : ""}>
    <span class="grow ${t.done ? "done-text" : ""}">${esc(t.title)}
      ${t.notes ? `<span class="sub">— ${esc(t.notes)}</span>` : ""}</span>
    ${priTag(t.priority)}${t.due_date ? `<span class="sub">截止 ${esc(t.due_date)}</span>` : ""}
    <button class="danger" data-task-del="${t.id}">删除</button></li>`).join("")
    || '<li class="empty">暂无任务</li>';
  const pages = Math.max(1, Math.ceil(p.total / p.page_size));
  $("#task-info").textContent = `第 ${p.page} / ${pages} 页，共 ${p.total} 条`;
  bindTaskCheckboxes($("#task-list"), loadTasks);
  $("#task-list").querySelectorAll("[data-task-del]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("delete_task", { id: Number(b.dataset.taskDel) }); loadTasks();
    })));
}
$("#task-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  guard(async () => {
    await invoke("add_task", {
      title: fd.get("title"), notes: fd.get("notes") || "",
      priority: Number(fd.get("priority")), dueDate: fd.get("due_date") || null,
    });
    e.target.reset(); taskPage = 1; loadTasks(); toast("任务已添加");
  });
});
$("#task-filter").addEventListener("change", () => { taskPage = 1; guard(loadTasks); });
$("#task-query").addEventListener("input", () => { taskPage = 1; guard(loadTasks); });
$("#task-prev").addEventListener("click", () => { if (taskPage > 1) { taskPage--; guard(loadTasks); } });
$("#task-next").addEventListener("click", () => { taskPage++; guard(loadTasks); });
loaders.tasks = loadTasks;

// ---------- 工作记录 ----------
let recordPage = 1;
async function loadRecords() {
  const p = await invoke("list_records", {
    query: $("#record-query").value, page: recordPage, pageSize: 20,
  });
  $("#record-list").innerHTML = p.items.map((r) => `<li>
    <span class="sub">${esc(r.date)}</span><span class="tag">${esc(r.project || "未分类")}</span>
    <span class="grow">${esc(r.content)}</span>
    <span class="sub">${r.hours}h · ${r.status === "done" ? "已完成" : "进行中"}</span>
    <button class="danger" data-rec-del="${r.id}">删除</button></li>`).join("")
    || '<li class="empty">暂无记录</li>';
  const pages = Math.max(1, Math.ceil(p.total / p.page_size));
  $("#record-info").textContent = `第 ${p.page} / ${pages} 页，共 ${p.total} 条`;
  $("#record-list").querySelectorAll("[data-rec-del]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("delete_record", { id: Number(b.dataset.recDel) }); loadRecords();
    })));
}
$("#record-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  guard(async () => {
    await invoke("add_record", {
      date: fd.get("date"), project: fd.get("project") || "",
      hours: Number(fd.get("hours")) || 0, status: fd.get("status"), content: fd.get("content"),
    });
    e.target.querySelector('[name="content"]').value = "";
    recordPage = 1; loadRecords(); toast("记录已添加");
  });
});
$("#record-query").addEventListener("input", () => { recordPage = 1; guard(loadRecords); });
$("#record-prev").addEventListener("click", () => { if (recordPage > 1) { recordPage--; guard(loadRecords); } });
$("#record-next").addEventListener("click", () => { recordPage++; guard(loadRecords); });
loaders.records = () => {
  const dateInput = document.querySelector('#record-form [name="date"]');
  if (!dateInput.value) dateInput.value = today();
  return loadRecords();
};

// ---------- 周报 ----------
let weekAnchor = today();
let weekMarkdown = "";
async function loadWeekly() {
  const r = await invoke("weekly_report", { date: weekAnchor });
  weekAnchor = r.monday;
  weekMarkdown = r.markdown;
  $("#weekly-range").textContent = `${r.monday} ~ ${r.sunday} · 共 ${r.total_hours.toFixed(1)} 小时`;
  $("#weekly-md").textContent = r.markdown;
}
$("#week-prev").addEventListener("click", () => { weekAnchor = addDays(weekAnchor, -7); guard(loadWeekly); });
$("#week-next").addEventListener("click", () => { weekAnchor = addDays(weekAnchor, 7); guard(loadWeekly); });
$("#week-this").addEventListener("click", () => { weekAnchor = today(); guard(loadWeekly); });
$("#week-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(weekMarkdown); toast("周报已复制"); }
  catch (_) { toast("复制失败，请手动选中文本"); }
});
$("#week-export").addEventListener("click", () => guard(async () => {
  const path = await invoke("export_weekly", { date: weekAnchor });
  toast("已导出：" + path);
}));
loaders.weekly = loadWeekly;

// ---------- 日历（只加载当前月） ----------
let calCursor = new Date(); calCursor.setDate(1);
let calData = { records: [], tasks: [] };
async function loadCalendar() {
  const y = calCursor.getFullYear(), m = calCursor.getMonth();
  $("#cal-title").textContent = `${y} 年 ${m + 1} 月`;
  const first = new Date(y, m, 1);
  const startOffset = (first.getDay() + 6) % 7; // 周一为首列
  const gridStart = new Date(y, m, 1 - startOffset);
  const gridEnd = new Date(gridStart); gridEnd.setDate(gridEnd.getDate() + 41);
  calData = await invoke("calendar_month", { from: fmt(gridStart), to: fmt(gridEnd) });
  const recCount = {}, taskCount = {};
  calData.records.forEach((r) => { recCount[r.date] = (recCount[r.date] || 0) + 1; });
  calData.tasks.forEach((t) => { if (t.due_date) taskCount[t.due_date] = (taskCount[t.due_date] || 0) + 1; });
  let html = ["一", "二", "三", "四", "五", "六", "日"].map((d) => `<div class="cal-head">周${d}</div>`).join("");
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart); d.setDate(d.getDate() + i);
    const ds = fmt(d);
    const marks = [];
    if (recCount[ds]) marks.push(`记录 ${recCount[ds]}`);
    if (taskCount[ds]) marks.push(`截止 ${taskCount[ds]}`);
    html += `<button class="cal-cell ${d.getMonth() !== m ? "other" : ""} ${ds === today() ? "today" : ""}" data-date="${ds}">
      ${d.getDate()}${marks.map((x) => `<span class="dot">${x}</span>`).join("")}</button>`;
  }
  $("#cal-grid").innerHTML = html;
  $("#cal-grid").querySelectorAll("[data-date]").forEach((c) =>
    c.addEventListener("click", () => showCalDay(c.dataset.date)));
}
function showCalDay(ds) {
  $("#cal-day-title").textContent = ds + " 的条目";
  const recs = calData.records.filter((r) => r.date === ds);
  const tasks = calData.tasks.filter((t) => t.due_date === ds);
  $("#cal-day").innerHTML =
    recs.map((r) => `<li><span class="tag">${esc(r.project || "未分类")}</span><span class="grow">${esc(r.content)}</span><span class="sub">${r.hours}h</span></li>`).join("") +
    tasks.map((t) => `<li><span class="tag">任务截止</span><span class="grow ${t.done ? "done-text" : ""}">${esc(t.title)}</span></li>`).join("")
    || '<li class="empty">当天无记录与截止任务</li>';
}
$("#cal-prev").addEventListener("click", () => { calCursor.setMonth(calCursor.getMonth() - 1); guard(loadCalendar); });
$("#cal-next").addEventListener("click", () => { calCursor.setMonth(calCursor.getMonth() + 1); guard(loadCalendar); });
loaders.calendar = loadCalendar;

// ---------- 设置 ----------
const SETTING_KEYS = ["city", "lat", "lon", "weather_interval", "rss", "news_interval"];
async function loadSettings() {
  const form = $("#settings-form");
  for (const k of SETTING_KEYS) {
    const v = await invoke("get_setting", { key: k });
    if (v !== null && form.elements[k]) form.elements[k].value = v;
  }
  $("#db-path").textContent = await invoke("db_path");
}
async function getSettings() {
  const out = {};
  for (const k of SETTING_KEYS) out[k] = await invoke("get_setting", { key: k });
  return out;
}
$("#settings-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  guard(async () => {
    for (const k of SETTING_KEYS) await invoke("set_setting", { key: k, value: String(fd.get(k) ?? "") });
    toast("设置已保存");
  });
});
loaders.settings = loadSettings;

// ---------- 小工具（按需初始化 / 移除清理 / 不可见暂停） ----------
const WIDGET_DEFS = {
  clock: { name: "时钟", mount(el) {
    el.innerHTML = '<div class="clock">--:--:--</div><div class="sub"></div>';
    const tick = () => {
      if (document.hidden) return; // 不可见时不刷新
      const d = new Date();
      el.querySelector(".clock").textContent =
        `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      el.querySelector(".sub").textContent =
        `${fmt(d)} 周${"日一二三四五六"[d.getDay()]}`;
    };
    tick();
    const timer = setInterval(tick, 1000); // 全应用唯一秒级定时器
    return () => clearInterval(timer);
  } },
  weather: { name: "天气", mount(el) {
    el.innerHTML = '<div class="w-body">加载中…</div><div class="toolbar" style="margin:10px 0 0"><button class="ghost w-refresh">手动刷新</button><span class="sub w-note"></span></div>';
    let timer = null, aborted = false;
    const load = async (force) => {
      const s = await getSettings();
      const lat = parseFloat(s.lat) || 31.2304, lon = parseFloat(s.lon) || 121.4737;
      const cacheKey = "weather-cache";
      const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (!force && cached && Date.now() - cached.at < 30 * 60 * 1000) {
        render(cached.data, s.city || "上海", true); return;
      }
      // 有限重试：最多 2 次
      for (let attempt = 0; attempt < 2 && !aborted; attempt++) {
        try {
          const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
            "&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto";
          const res = await fetch(url);
          if (!res.ok) throw new Error("HTTP " + res.status);
          const data = await res.json();
          localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), data }));
          render(data, s.city || "上海", false);
          schedule(s);
          return;
        } catch (e) {
          if (attempt === 1) {
            el.querySelector(".w-body").textContent = "天气获取失败：" + e.message + "（可手动重试）";
            if (cached) render(cached.data, s.city || "上海", true);
          }
        }
      }
    };
    const render = (data, city, fromCache) => {
      const c = data.current || {};
      el.querySelector(".w-body").innerHTML =
        `<div class="clock">${c.temperature_2m ?? "-"}°C</div>
         <div class="sub">${esc(city)} · 湿度 ${c.relative_humidity_2m ?? "-"}% · 风速 ${c.wind_speed_10m ?? "-"} km/h</div>`;
      el.querySelector(".w-note").textContent = fromCache ? "缓存数据" : "刚刚更新";
    };
    const schedule = (s) => {
      clearInterval(timer); timer = null;
      const mins = parseInt(s.weather_interval || "0", 10);
      if (mins > 0) timer = setInterval(() => { if (!document.hidden) load(true); }, mins * 60 * 1000);
    };
    el.querySelector(".w-refresh").addEventListener("click", () => load(true));
    load(false);
    return () => { aborted = true; clearInterval(timer); };
  } },
  news: { name: "新闻 RSS", mount(el) {
    el.innerHTML = '<ul class="list n-body"><li class="empty">加载中…</li></ul><div class="toolbar" style="margin:10px 0 0"><button class="ghost n-refresh">手动刷新</button><span class="sub n-note"></span></div>';
    let timer = null, aborted = false;
    const load = async (force) => {
      const s = await getSettings();
      const rss = (s.rss || "").trim();
      if (!rss) {
        el.querySelector(".n-body").innerHTML = '<li class="empty">未配置 RSS 源，去「设置」填写</li>';
        return;
      }
      const cacheKey = "news-cache:" + rss;
      const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (!force && cached && Date.now() - cached.at < 30 * 60 * 1000) {
        render(cached.items, true); schedule(s); return;
      }
      for (let attempt = 0; attempt < 2 && !aborted; attempt++) {
        try {
          const res = await fetch(rss);
          if (!res.ok) throw new Error("HTTP " + res.status);
          const text = await res.text();
          const doc = new DOMParser().parseFromString(text, "text/xml");
          const items = [...doc.querySelectorAll("item, entry")].slice(0, 10).map((it) => ({
            title: it.querySelector("title")?.textContent || "(无标题)",
            link: it.querySelector("link")?.textContent || it.querySelector("link")?.getAttribute("href") || "",
          }));
          localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), items }));
          render(items, false);
          schedule(s);
          return;
        } catch (e) {
          if (attempt === 1) {
            el.querySelector(".n-body").innerHTML =
              `<li class="empty">新闻获取失败：${esc(e.message)}（部分 RSS 源不支持跨域）</li>`;
            if (cached) render(cached.items, true);
          }
        }
      }
    };
    const render = (items, fromCache) => {
      el.querySelector(".n-body").innerHTML = items.map((i) =>
        `<li><span class="grow">${esc(i.title)}</span></li>`).join("") || '<li class="empty">暂无条目</li>';
      el.querySelector(".n-note").textContent = fromCache ? "缓存数据" : "刚刚更新";
    };
    const schedule = (s) => {
      clearInterval(timer); timer = null;
      const mins = parseInt(s.news_interval || "0", 10);
      if (mins > 0) timer = setInterval(() => { if (!document.hidden) load(true); }, mins * 60 * 1000);
    };
    el.querySelector(".n-refresh").addEventListener("click", () => load(true));
    load(false);
    return () => { aborted = true; clearInterval(timer); };
  } },
};

let enabledWidgets = null; // null=未加载；未添加的小工具不初始化
const widgetCleanups = {};
async function loadWidgets() {
  if (enabledWidgets === null) {
    const raw = await invoke("get_setting", { key: "widgets" });
    enabledWidgets = raw ? JSON.parse(raw) : ["clock"];
  }
  renderWidgetPicker();
  renderWidgets();
}
function renderWidgetPicker() {
  $("#widget-picker").innerHTML = Object.entries(WIDGET_DEFS).map(([key, def]) =>
    `<button class="${enabledWidgets.includes(key) ? "" : "ghost"}" data-widget-toggle="${key}">
       ${enabledWidgets.includes(key) ? "移除" : "添加"}${def.name}</button>`).join("");
  $("#widget-picker").querySelectorAll("[data-widget-toggle]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      const key = b.dataset.widgetToggle;
      enabledWidgets = enabledWidgets.includes(key)
        ? enabledWidgets.filter((k) => k !== key)
        : [...enabledWidgets, key];
      await invoke("set_setting", { key: "widgets", value: JSON.stringify(enabledWidgets) });
      renderWidgetPicker(); renderWidgets();
    })));
}
function renderWidgets() {
  // 先清理已移除/重渲染的小工具定时器与订阅
  Object.keys(widgetCleanups).forEach((k) => { widgetCleanups[k](); delete widgetCleanups[k]; });
  const area = $("#widget-area");
  area.innerHTML = enabledWidgets.length ? "" :
    '<div class="card"><p class="empty">尚未添加小工具。未添加的小工具不会加载、不占资源。</p></div>';
  for (const key of enabledWidgets) {
    const def = WIDGET_DEFS[key];
    if (!def) continue;
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<h2>${def.name}</h2><div class="w-slot"></div>`;
    area.appendChild(card);
    widgetCleanups[key] = def.mount(card.querySelector(".w-slot")) || (() => {});
  }
}
// 离开小工具页：暂停全部小工具（清理定时器），回来时按需重新初始化
function cleanupWidgets() {
  Object.keys(widgetCleanups).forEach((k) => { widgetCleanups[k](); delete widgetCleanups[k]; });
}
loaders.widgets = loadWidgets;

// 页面不可见时不做任何轮询：时钟/天气/新闻的 tick 均检查 document.hidden（见上）

// ---------- 启动：周五自动跳周报 ----------
window.addEventListener("DOMContentLoaded", () => {
  const isFriday = new Date().getDay() === 5;
  showView(isFriday ? "weekly" : "home");
  if (isFriday) toast("今天是周五，本周周报已自动生成");
});
