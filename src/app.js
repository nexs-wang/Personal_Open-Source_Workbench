"use strict";
/* 个人工作台前端：原生 JS，零框架、零构建。无侧边导航：卡片点击进详情，底部栏进设置。 */

const invoke = (cmd, args) => {
  if (!window.__TAURI__) return Promise.reject(new Error("浏览器预览模式"));
  return window.__TAURI__.core.invoke(cmd, args || {});
};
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
  if (name !== currentView) runCleanups(currentView);
  currentView = name;
  document.querySelectorAll(".view").forEach((v) => { v.hidden = v.id !== "view-" + name; });
  if (loaders[name]) guard(loaders[name]);
}
document.querySelectorAll("[data-back]").forEach((b) =>
  b.addEventListener("click", () => showView("home")));
$("#settings-btn").addEventListener("click", () => showView("settings"));

// ---------- 首页：固定个人信息卡 + 可拖拽模块卡 ----------
// 拖拽：Pointer Events 手写（HTML5 draggable 在 Tauri WebView 里失效，上一版拖不动）。
// 整卡非交互区域按下、移动超阈值才算拖拽；否则算点击。顺序存 settings.home_card_order。
const HOME_CARDS = [
  { id: "tasks", title: "任务", goto: "tasks" },
  { id: "today", title: "今日工作记录", goto: "records" },
  { id: "apps", title: "软件", goto: null },
];
let homeOrder = null;
async function loadHomeOrder() {
  if (homeOrder) return homeOrder;
  let saved = [];
  try { saved = JSON.parse(await invoke("get_setting", { key: "home_card_order" }) || "[]"); } catch (_) {}
  const ids = HOME_CARDS.map((c) => c.id);
  homeOrder = [...saved.filter((id) => ids.includes(id)),
               ...ids.filter((id) => !saved.includes(id))];
  return homeOrder;
}
async function saveHomeOrder() {
  try { await invoke("set_setting", { key: "home_card_order", value: JSON.stringify(homeOrder) }); }
  catch (_) { /* 浏览器预览无后端时仅本次会话生效 */ }
}
function avatarHtml(el, profile) {
  if (profile.avatar) el.innerHTML = `<img alt="头像" src="${profile.avatar}">`;
  else el.textContent = (profile.name || "?").trim().charAt(0).toUpperCase() || "?";
}
async function loadProfileCard() {
  let p = { name: "", title: "", email: "", bio: "", avatar: "" };
  try { p = await invoke("get_profile"); } catch (_) {}
  avatarHtml($("#home-avatar"), p);
  $("#home-profile-name").textContent = p.name || "未设置姓名";
  $("#home-profile-title").textContent = p.title || "点击卡片完善个人信息";
  $("#home-profile-email").textContent = p.email || "";
  return p;
}
function homeCardEl(def) {
  const el = document.createElement("article");
  el.className = "card home-card" + (def.wide ? " wide" : "");
  el.dataset.cardId = def.id;
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", def.title + (def.goto ? "，点击进入详情" : ""));
  el.innerHTML = `<div class="card-head"><h2>${def.title}</h2>
    <button class="drag-handle" title="拖动调整顺序（或聚焦后 Alt+←/→）"
      aria-label="拖动${def.title}卡片调整顺序">⠿</button></div>
    <div class="card-body"></div>`;
  // 点击卡片进详情：交互元素（输入/按钮/勾选/分页/手柄）不触发
  el.addEventListener("click", (e) => {
    if (Date.now() < suppressClickUntil) return; // 刚拖拽完，吞掉这次点击
    if (!def.goto) return;
    if (e.target.closest("input,button,select,textarea,a,label,.pager")) return;
    showView(def.goto);
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && def.goto && e.target === el) showView(def.goto);
  });
  const handle = el.querySelector(".drag-handle");
  handle.addEventListener("keydown", async (e) => {
    if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const i = homeOrder.indexOf(def.id);
    const j = i + (e.key === "ArrowLeft" ? -1 : 1);
    if (j < 0 || j >= homeOrder.length) return;
    [homeOrder[i], homeOrder[j]] = [homeOrder[j], homeOrder[i]];
    await saveHomeOrder(); renderHomeCards(); loadHome();
    document.querySelector(`[data-card-id="${def.id}"] .drag-handle`)?.focus();
  });
  attachPointerDrag(el, def);
  return el;
}

// ---------- Pointer Events 拖拽 ----------
// 按下记录起点；移动 >6px 才进入拖拽：原位留占位框，卡片 fixed 跟随指针，
// 指针移到哪张卡上占位就换到哪；松手落位并保存顺序。交互元素上不启动。
let suppressClickUntil = 0;
function attachPointerDrag(el, def) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.target.closest("input,select,textarea,a,label,.pager,.app-tile,.app-del")) return;
    // 按钮默认不拖，但拖拽手柄本身可以
    if (e.target.closest("button") && !e.target.closest(".drag-handle")) return;
    const startX = e.clientX, startY = e.clientY;
    const rect = el.getBoundingClientRect();
    let dragging = false, placeholder = null;
    const onMove = (ev) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        dragging = true;
        placeholder = document.createElement("div");
        placeholder.className = "card home-card drag-placeholder";
        placeholder.style.height = rect.height + "px";
        el.after(placeholder);
        el.classList.add("dragging");
        el.style.width = rect.width + "px";
        el.style.left = rect.left + "px";
        el.style.top = rect.top + "px";
        try { el.setPointerCapture(ev.pointerId); } catch (_) {}
      }
      ev.preventDefault();
      el.style.left = (rect.left + ev.clientX - startX) + "px";
      el.style.top = (rect.top + ev.clientY - startY) + "px";
      // 找指针下（中心判定）的其它卡片，移动占位
      const wrap = $("#home-cards");
      const siblings = [...wrap.querySelectorAll(".home-card:not(.dragging):not(.drag-placeholder)")];
      let placed = false;
      for (const sib of siblings) {
        const r = sib.getBoundingClientRect();
        // 行优先：指针在该行上方，或同一行内在卡片中心左侧 => 插到它前面
        const before = ev.clientY < r.top ||
          (ev.clientY <= r.bottom && ev.clientX < r.left + r.width / 2);
        if (before) { wrap.insertBefore(placeholder, sib); placed = true; break; }
      }
      if (!placed) wrap.appendChild(placeholder);
    };
    const onUp = async () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      if (!dragging) return;
      suppressClickUntil = Date.now() + 250;
      placeholder.replaceWith(el);
      el.classList.remove("dragging");
      el.style.width = el.style.left = el.style.top = "";
      homeOrder = [...$("#home-cards").querySelectorAll(".home-card")]
        .map((c) => c.dataset.cardId).filter(Boolean);
      await saveHomeOrder();
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  });
}
function renderHomeCards() {
  const wrap = $("#home-cards");
  wrap.innerHTML = "";
  for (const id of homeOrder) {
    const def = HOME_CARDS.find((c) => c.id === id);
    if (def) wrap.appendChild(homeCardEl(def));
  }
}
const cardBody = (id) => document.querySelector(`[data-card-id="${id}"] .card-body`);
async function loadHome() {
  $("#home-date").textContent = today();
  await loadHomeOrder();
  if (!$("#home-cards").children.length) renderHomeCards();
  await loadProfileCard();
  let h;
  try {
    h = await invoke("home", { today: today(), feedPage: 1, feedSize: 1 });
  } catch (_) {
    // 无 Tauri 后端（浏览器预览）：卡片结构照常显示，不白屏
    document.querySelectorAll("#home-cards .card-body").forEach((b) =>
      b.innerHTML = '<p class="empty">浏览器预览模式：数据需在桌面应用中查看</p>');
    return;
  }
  const taskLi = (t) => `<li><input type="checkbox" data-task-done="${t.id}" ${t.done ? "checked" : ""}>
    <span class="grow ${t.done ? "done-text" : ""}">${esc(t.title)}</span>${priTag(t.priority)}
    ${t.due_date ? `<span class="sub">截止 ${esc(t.due_date)}</span>` : ""}</li>`;
  // 任务卡：卡内快速新建 + 待完成/已完成分区（排序：截止升序在前，无截止按创建时间倒序）
  cardBody("tasks").innerHTML = `
    <form class="quick-add" id="quick-task-form">
      <input name="title" placeholder="快速新建任务，回车添加" required aria-label="新任务标题">
      <input name="due_date" type="date" aria-label="截止日期（可选）">
      <button type="submit">添加</button>
    </form>
    <div class="card-section">待完成（按截止时间排序）</div>
    <ul class="list">${h.pending_tasks.map(taskLi).join("") || '<li class="empty">暂无待完成任务</li>'}</ul>
    <div class="card-section">已完成</div>
    <ul class="list">${h.done_tasks.map(taskLi).join("") || '<li class="empty">暂无已完成任务</li>'}</ul>
    <div class="sub" style="margin-top:8px">点击卡片查看全部任务</div>`;
  $("#quick-task-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    guard(async () => {
      await invoke("add_task", { title: fd.get("title"), notes: "",
        priority: 1, dueDate: fd.get("due_date") || null });
      toast("任务已添加"); loadHome();
    });
  });
  cardBody("today").innerHTML = `<ul class="list">${h.today_records.map((r) =>
    `<li><span class="tag">${esc(r.project || "未分类")}</span><span class="grow">${esc(r.content)}</span>
     <span class="sub">${r.hours}h · ${r.status === "done" ? "已完成" : "进行中"}</span></li>`).join("")
    || '<li class="empty">今天还没有记录，点击卡片去添加</li>'}</ul>`;
  bindTaskCheckboxes($("#view-home"), loadHome);
  await loadAppsCard();
}

// ---------- 软件快捷方式卡 ----------
let installedCache = null;
async function loadAppsCard() {
  const body = cardBody("apps");
  if (!body) return;
  let shortcuts = [];
  try { shortcuts = await invoke("list_shortcuts"); } catch (_) {}
  body.innerHTML = `
    <div class="app-grid">${shortcuts.map((sc) => `
      <div class="app-item">
        <button class="app-tile" data-open-app="${sc.id}" title="打开 ${esc(sc.name)}（${esc(sc.path)}）">
          <span class="app-icon">${esc((sc.name || "?").trim().charAt(0).toUpperCase())}</span>
          <span class="app-name">${esc(sc.name)}</span>
        </button>
        <button class="app-del" data-del-app="${sc.id}" title="删除快捷方式" aria-label="删除${esc(sc.name)}快捷方式">×</button>
      </div>`).join("") || '<p class="empty">还没有软件，点下面「添加软件」</p>'}
    </div>
    <div class="toolbar" style="margin:10px 0 0">
      <button class="ghost" id="app-add-toggle">＋ 添加软件</button>
    </div>
    <div id="app-picker" hidden>
      <input id="app-search" placeholder="搜索已安装软件…" style="width:100%;margin:8px 0">
      <ul class="list app-list" id="app-installed"><li class="empty">正在扫描已安装软件…</li></ul>
      <form class="quick-add" id="app-manual-form" style="margin-top:10px">
        <input name="name" placeholder="名称" required aria-label="软件名称">
        <input name="path" placeholder="手动填路径，如 /Applications/Safari.app" required aria-label="软件路径">
        <button type="submit">添加</button>
      </form>
    </div>`;
  body.querySelectorAll("[data-open-app]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("open_shortcut", { id: Number(b.dataset.openApp) });
    })));
  body.querySelectorAll("[data-del-app]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("delete_shortcut", { id: Number(b.dataset.delApp) });
      toast("快捷方式已删除"); loadAppsCard();
    })));
  $("#app-add-toggle").addEventListener("click", async () => {
    const picker = $("#app-picker");
    picker.hidden = !picker.hidden;
    if (picker.hidden) return;
    if (!installedCache) {
      try { installedCache = await invoke("list_installed_apps"); }
      catch (_) { installedCache = []; }
    }
    renderInstalled("");
    $("#app-search").focus();
  });
  $("#app-search").addEventListener("input", (e) => renderInstalled(e.target.value));
  $("#app-manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    guard(async () => {
      await invoke("add_shortcut", { name: fd.get("name"), path: fd.get("path") });
      toast("软件已添加"); loadAppsCard();
    });
  });
}
function renderInstalled(q) {
  const list = $("#app-installed");
  if (!list) return;
  const kw = q.trim().toLowerCase();
  const items = (installedCache || [])
    .filter((a) => !kw || a.name.toLowerCase().includes(kw)).slice(0, 100);
  list.innerHTML = items.map((a) =>
    `<li><span class="grow">${esc(a.name)}</span><span class="sub app-path">${esc(a.path)}</span>
     <button class="ghost" data-add-app="${esc(a.path)}" data-add-name="${esc(a.name)}">添加</button></li>`).join("")
    || '<li class="empty">未找到已安装软件，可手动填路径添加</li>';
  list.querySelectorAll("[data-add-app]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("add_shortcut", { name: b.dataset.addName, path: b.dataset.addApp });
      toast("软件已添加"); loadAppsCard();
    })));
}
function bindTaskCheckboxes(root, reload) {
  root.querySelectorAll("[data-task-done]").forEach((cb) =>
    cb.addEventListener("change", () => guard(async () => {
      await invoke("set_task_done", { id: Number(cb.dataset.taskDone), done: cb.checked });
      reload();
    })));
}
loaders.home = loadHome;
// 固定个人信息卡：点击进详情（不可拖拽）
$("#card-profile").addEventListener("click", () => showView("profile"));
$("#card-profile").addEventListener("keydown", (e) => {
  if (e.key === "Enter") showView("profile");
});

// ---------- 个人信息详情 / 编辑 ----------
let profileAvatarData = "";
async function loadProfile() {
  let p = { name: "", title: "", email: "", bio: "", avatar: "" };
  try { p = await invoke("get_profile"); } catch (_) {}
  profileAvatarData = p.avatar || "";
  avatarHtml($("#profile-avatar"), p);
  $("#profile-name-view").textContent = p.name || "未设置姓名";
  $("#profile-title-view").textContent = p.title || "";
  $("#profile-email-view").textContent = p.email || "";
  $("#profile-bio-view").textContent = p.bio || "";
  const form = $("#profile-form");
  form.elements.name.value = p.name || "";
  form.elements.title.value = p.title || "";
  form.elements.email.value = p.email || "";
  form.elements.bio.value = p.bio || "";
}
$("#profile-form").elements.avatar_file.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 512 * 1024) { toast("头像不能超过 512KB"); e.target.value = ""; return; }
  const reader = new FileReader();
  reader.onload = () => {
    profileAvatarData = String(reader.result);
    avatarHtml($("#profile-avatar"), { avatar: profileAvatarData, name: "" });
    toast("头像已选择，点保存生效");
  };
  reader.readAsDataURL(file);
});
$("#profile-avatar-clear").addEventListener("click", () => {
  profileAvatarData = "";
  $("#profile-form").elements.avatar_file.value = "";
  avatarHtml($("#profile-avatar"), { avatar: "", name: $("#profile-form").elements.name.value });
  toast("头像已移除，点保存生效");
});
$("#profile-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  guard(async () => {
    await invoke("set_profile", { profile: {
      name: fd.get("name") || "", title: fd.get("title") || "",
      email: fd.get("email") || "", bio: fd.get("bio") || "",
      avatar: profileAvatarData,
    }});
    toast("个人信息已保存"); loadProfile();
  });
});
loaders.profile = loadProfile;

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
$("#goto-weekly").addEventListener("click", () => showView("weekly"));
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

// ---------- 设置 ----------
async function loadSettings() {
  try { $("#db-path").textContent = await invoke("db_path"); } catch (_) {}
}
loaders.settings = loadSettings;

// ---------- 启动：周五自动跳周报 ----------
window.addEventListener("DOMContentLoaded", () => {
  const isFriday = new Date().getDay() === 5;
  showView(isFriday ? "weekly" : "home");
  if (isFriday) toast("今天是周五，本周周报已自动生成");
});
