"use strict";
/* 个人工作台前端：原生 JS，零框架、零构建。无侧边导航：卡片点击进详情，快捷操作进设置。 */

const invoke = (cmd, args) => {
  if (!window.__TAURI__) return Promise.reject(new Error("浏览器预览模式"));
  return window.__TAURI__.core.invoke(cmd, args || {});
};
const $ = (s) => document.querySelector(s);
// 界面语言（任务 #24）：默认中文，设置里可选英文，存 settings.ui_language。
// tr() 只译界面短语；esc() 在英文模式把用户数据的中文编码为实体，
// trHtml() 替换时不会误译用户标题/便签/项目名，浏览器显示仍为原文。
let uiLang = "zh";
const EN_DICT = (typeof window !== "undefined" && window.WB_EN) || {};
const EN_RE = new RegExp(Object.keys(EN_DICT).sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
function tr(s) {
  if (uiLang !== "en" || typeof s !== "string" || !s) return s;
  if (EN_DICT[s]) return EN_DICT[s];
  return s.replace(EN_RE, (m) => EN_DICT[m] || m);
}
const trHtml = tr;
const esc = (s) => {
  const out = String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return uiLang === "en"
    ? out.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, (c) => "&#x" + c.codePointAt(0).toString(16) + ";")
    : out;
};

function toast(msg) {
  const t = $("#toast");
  t.textContent = tr(msg);
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.hidden = true; }, 3200);
}
async function guard(fn) {
  try { return await fn(); } catch (e) { toast("出错：" + e); throw e; }
}
// settings 读写共用（原 20 处 invoke 散写）
const getSetting = (key) => invoke("get_setting", { key });
const setSetting = (key, value) => invoke("set_setting", { key, value });
async function getSettingJson(key, fallback) {
  try { const v = JSON.parse(await getSetting(key) || "null"); return v ?? fallback; }
  catch (_) { return fallback; }
}
const setSettingJson = (key, value) => setSetting(key, JSON.stringify(value));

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

// 静态骨架文案：启动时（动态渲染前）捕获原文，切换语言只改这些节点，
// 动态插入的用户数据不在捕获列表里，不会被误译。
const staticTextNodes = [];
const staticAttrs = [];
const STATIC_EXCLUDE = "#toast,#home-profile-name,#home-profile-title,#home-profile-email," +
  "#profile-name-view,#profile-title-view,#profile-email-view,#profile-bio-view,#db-path," +
  "#range-summary,#task-info,#global-opacity-value,#card-opacity-value,#appearance-opacity-value," +
  "#card-submit,.col-cards,#task-list,#range-list,#range-md,#weather-city-list," +
  "#weather-search-results,#card-fields,#card-form-error";
function captureStaticI18n() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (!/[\u3400-\u9fff]/.test(node.nodeValue)) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest(STATIC_EXCLUDE) || parent.closest("script,style,textarea,pre,code")) continue;
    if (parent.closest("#card-dialog h2")) continue;
    staticTextNodes.push([node, node.nodeValue]);
  }
  document.querySelectorAll("[title],[placeholder],[aria-label],[alt]").forEach((el) => {
    if (el.closest(STATIC_EXCLUDE)) return;
    for (const attr of ["title", "placeholder", "aria-label", "alt"]) {
      const v = el.getAttribute(attr);
      if (v && /[\u3400-\u9fff]/.test(v)) staticAttrs.push([el, attr, v]);
    }
  });
}
function applyStaticI18n() {
  for (const [node, orig] of staticTextNodes) {
    const m = orig.match(/^(\s*)([\s\S]*?)(\s*)$/);
    node.nodeValue = m[1] + tr(m[2]) + m[3];
  }
  for (const [el, attr, orig] of staticAttrs) el.setAttribute(attr, tr(orig));
  document.documentElement.lang = uiLang === "en" ? "en" : "zh-CN";
  document.title = "Personal Workbench";
  const sel = $("#ui-language");
  if (sel) sel.value = uiLang;
}
async function loadLanguage() {
  try {
    const v = await getSetting("ui_language");
    uiLang = v === "en" ? "en" : "zh";
  } catch (_) { uiLang = "zh"; }
  applyStaticI18n();
}
async function setLanguage(lang) {
  uiLang = lang === "en" ? "en" : "zh";
  try { await setSetting("ui_language", uiLang); } catch (_) {}
  applyStaticI18n();
  if (homeLayout) renderHomeCards();
  if (loaders[currentView]) await loaders[currentView]();
  else if (currentView === "home") await loadHome();
}

// ---------- 视图切换 ----------
let currentView = "home";
const loaders = {};
function showView(name) {
  currentView = name;
  document.querySelectorAll(".view").forEach((v) => { v.hidden = v.id !== "view-" + name; });
  if (typeof syncBgPreview === "function") syncBgPreview(); // 离开设置页释放背景预览解码
  if (loaders[name]) guard(loaders[name]);
}
document.querySelectorAll("[data-back]").forEach((b) =>
  b.addEventListener("click", () => showView("home")));

// ---------- 首页三栏卡片（参考图排版） ----------
// 左：固定个人信息卡 + 快捷操作/存储空间（同栏可拖）
// 中：本周任务列表（待完成/已完成分列）/日历/最近使用（同栏可拖）
// 右：日期天气/快捷入口（同栏可拖）
// 拖拽：Pointer Events 手写，整卡非交互区域按下、移动超阈值才算拖拽；顺序存 settings.home_layout_v2。
const HOME_COLS = {
  left: ["quick-actions", "storage"],
  mid: ["tasks", "calendar", "recent"],
  right: ["weather", "quick-entry"],
};
const CARD_DEFS = {
  "quick-actions": { title: "快捷操作", icon: "⚡", goto: null },
  "storage": { title: "存储空间", icon: "◔", goto: "settings" },
  "tasks": { title: "本周任务列表", icon: "☑", goto: "tasks" }, // 更多› 进任务页（改日期/关联）
  "calendar": { title: "日历", icon: "📅", goto: null },
  "recent": { title: "最近使用", icon: "◷", goto: null },
  "weather": { title: "", icon: "", goto: null },
  "quick-entry": { title: "快捷入口", icon: "▦", goto: null },
};
let homeLayout = null;
let customCards = [];
// 卡片外观：全局默认 + 每卡，存 settings.card_style_v1（大小功能已删除，旧 size 忽略）。
// 存储值 opacity=底色不透明度 alpha*100（10..100，兼容旧数据）；但滑杆展示「透明度」
// =100-opacity，越大越透明——旧版滑杆标透明度却越拉越不透明且预览被弹窗遮罩盖住，
// 用户感知为「没作用」。现滑杆方向与直觉一致 + 弹窗/设置内实时预览样卡。
// 透明度写 --card-alpha 并联动 --card-blur：越透明模糊越弱，背景透出越明显；文字保持不透明
let cardStyle = { globalOpacity: 85, cards: {} };
function clampOpacity(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(10, Math.round(n))) : fallback;
}
function blurForOpacity(opacity) { return Math.round(clampOpacity(opacity, 85) / 100 * 8); } // 上限 8px：14px 离屏缓冲过大，8px 毛玻璃观感接近
// 滑杆透明度(0..90，越大越透明) <-> 存储不透明度(10..100)
function transparencyOf(opacity) { return 100 - clampOpacity(opacity, 85); }
function opacityOfTransparency(t) { return clampOpacity(100 - Number(t), 85); }
// 预览样卡：把 alpha 写到预览元素，拉滑杆立刻肉眼可见（不依赖被遮罩盖住的真实卡片）
function paintOpacityPreview(el, opacity) {
  if (!el) return;
  el.style.setProperty("--preview-alpha", clampOpacity(opacity, 85) / 100);
  el.style.setProperty("--preview-blur", blurForOpacity(opacity) + "px");
}
function sanitizeCardStyle(raw) {
  const out = { globalOpacity: 85, cards: {} };
  if (!raw || typeof raw !== "object") return out;
  out.globalOpacity = clampOpacity(raw.globalOpacity, 85);
  for (const [id, st] of Object.entries(raw.cards || {})) {
    if (!st || typeof st !== "object") continue;
    const entry = {};
    if (st.opacity != null) entry.opacity = clampOpacity(st.opacity, out.globalOpacity);
    if (Object.keys(entry).length) out.cards[id] = entry;
  }
  return out;
}
async function loadCardStyle() {
  try { cardStyle = sanitizeCardStyle(await getSettingJson("card_style_v1", {})); }
  catch (_) { cardStyle = sanitizeCardStyle(cardStyle); }
  applyGlobalOpacity();
  return cardStyle;
}
async function saveCardStyle() {
  try { await setSettingJson("card_style_v1", cardStyle); return true; }
  catch (_) { return false; }
}
function applyGlobalOpacity() {
  document.documentElement.style.setProperty("--card-alpha", cardStyle.globalOpacity / 100);
  document.documentElement.style.setProperty("--card-blur", blurForOpacity(cardStyle.globalOpacity) + "px");
}
function applyCardStyle(el, id) {
  if (!el) return;
  const st = cardStyle.cards[id] || {};
  if (st.opacity != null) {
    el.style.setProperty("--card-alpha", st.opacity / 100);
    el.style.setProperty("--card-blur", blurForOpacity(st.opacity) + "px");
  } else {
    el.style.removeProperty("--card-alpha");
    el.style.removeProperty("--card-blur");
  }
}
function cardElById(id) {
  return id === "profile" ? $("#card-profile")
    : document.querySelector(`[data-card-id="${id}"]`);
}
const CUSTOM_ICONS = {apps:"▦",link:"🔗",folder:"📁",note:"📝",countdown:"⏳",clock:"🕐",weather:"🌤️",snippet:"✂️",todo:"☑"};
async function loadCustomCards() {
  try { customCards = await invoke("list_custom_cards"); } catch (_) { customCards = []; }
  return customCards;
}
// 布局合并（纯函数）：保留已保存位置；未知 id（如旧版 today 记录卡）过滤掉，
// tasks 卡位置保留并改名「本周任务列表」；缺失的内置/自定义卡按默认栏补齐。旧数据不丢。
function mergeHomeLayout(saved, homeCols, customs) {
  const builtin = Object.values(homeCols).flat();
  const allIds = new Set([...builtin, ...customs.map((c) => "custom-" + c.id)]);
  const layout = { left: [], mid: [], right: [] };
  const placed = new Set();
  for (const col of Object.keys(homeCols)) {
    const arr = saved && Array.isArray(saved[col]) ? saved[col] : [];
    for (const id of arr) {
      if (allIds.has(id) && !placed.has(id)) { layout[col].push(id); placed.add(id); }
    }
  }
  for (const [col, ids] of Object.entries(homeCols))
    for (const id of ids) if (!placed.has(id)) { layout[col].push(id); placed.add(id); }
  for (const c of customs) {
    const id = "custom-" + c.id;
    if (!placed.has(id)) { (layout[c.col] = layout[c.col] || []).push(id); placed.add(id); }
  }
  return layout;
}
async function loadHomeLayout() {
  // 三路独立 IPC 并行（旧版串行等待，首屏/每次刷新都叠加往返）
  const [, , saved] = await Promise.all([
    loadCustomCards(), loadCardStyle(),
    getSettingJson("home_layout_v2", {}).catch(() => ({})),
  ]);
  homeLayout = mergeHomeLayout(saved, HOME_COLS, customCards);
  return homeLayout;
}
async function saveHomeLayout() {
  try { await setSettingJson("home_layout_v2", homeLayout); }
  catch (_) { /* 浏览器预览无后端时仅本次会话生效 */ }
}
function avatarHtml(el, profile) {
  if (profile.avatar) el.innerHTML = trHtml(`<img alt="头像" src="${profile.avatar}">`);
  else el.textContent = (profile.name || "?").trim().charAt(0).toUpperCase() || "?";
}
async function loadProfileCard() {
  let p = { name: "", title: "", email: "", bio: "", avatar: "" };
  try { p = await invoke("get_profile"); } catch (_) {}
  avatarHtml($("#home-avatar"), p);
  $("#home-profile-name").textContent = p.name || tr("未设置姓名");
  $("#home-profile-title").textContent = p.title || tr("点击卡片完善个人信息");
  $("#home-profile-email").textContent = p.email || "";
  applyCardStyle($("#card-profile"), "profile");
  return p;
}
function homeCardEl(id) {
  const custom = id.startsWith("custom-") ? customCards.find((c) => "custom-" + c.id === id) : null;
  const def = custom ? { title: custom.title, icon: CUSTOM_ICONS[custom.kind] || "▦", goto: null } : CARD_DEFS[id];
  const el = document.createElement("article");
  el.className = "card home-card" + (id === "weather" ? " weather-card" : "");
  el.dataset.cardId = id;
  el.tabIndex = 0;
  if (id === "weather") {
    el.innerHTML = trHtml(`<button class="card-appearance weather-appearance" data-appearance="weather" title="卡片外观（透明度）" aria-label="调整日期天气卡外观">🎨</button><div class="weather-inner card-body"></div>`);
  } else {
    el.innerHTML = trHtml(`<div class="card-head"><span class="head-icon">${def.icon}</span><h2>${custom ? esc(def.title) : def.title}</h2>
      ${def.goto || id === "recent" ? `<button class="more-link" data-more="${id}">更多 ›</button>` : ""}
      <button class="card-appearance" data-appearance="${id}" title="卡片外观（透明度）" aria-label="${custom ? esc(tr("调整") + def.title + tr("卡外观")) : "调整" + def.title + "卡外观"}">🎨</button>
      ${custom ? `<button class="card-edit" data-edit-card="${custom.id}" title="编辑卡片" aria-label="编辑${esc(custom.title)}">✎</button><button class="card-del" data-del-card="${custom.id}" title="删除卡片" aria-label="删除${esc(custom.title)}卡片">×</button>` : ""}
      <button class="drag-handle" title="拖动调整顺序（或聚焦后 Alt+↑/↓）"
        aria-label="${custom ? esc(tr("拖动") + def.title + tr("卡片调整顺序")) : "拖动" + def.title + "卡片调整顺序"}">⠿</button></div>
      <div class="card-body"></div>`);
  }
  el.setAttribute("aria-label", (custom ? def.title : tr(def.title || "日期天气")) +
    (def.goto ? tr("，点击进入详情") : ""));
  el.addEventListener("click", (e) => {
    if (Date.now() < suppressClickUntil) return;
    if (e.target.closest("input,button,select,textarea,a,label,.pager")) return;
    if (def.goto) showView(def.goto);
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && def.goto && e.target === el) showView(def.goto);
  });
  const more = el.querySelector("[data-more]");
  if (more) more.addEventListener("click", () => {
    if (id === "recent") { document.querySelector('[data-card-id="quick-entry"]')?.scrollIntoView({ behavior: "smooth" }); toggleAppPicker(true); }
    else if (def.goto) showView(def.goto);
  });
  const handle = el.querySelector(".drag-handle");
  if (handle) handle.addEventListener("keydown", async (e) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    const col = Object.keys(HOME_COLS).find((c) => homeLayout[c].includes(id));
    const i = homeLayout[col].indexOf(id);
    const j = i + (e.key === "ArrowUp" ? -1 : 1);
    if (j < 0 || j >= homeLayout[col].length) return;
    [homeLayout[col][i], homeLayout[col][j]] = [homeLayout[col][j], homeLayout[col][i]];
    await saveHomeLayout(); renderHomeCards(); loadHome();
    document.querySelector(`[data-card-id="${id}"] .drag-handle`)?.focus();
  });
  applyCardStyle(el, id);
  el.querySelector("[data-appearance]")?.addEventListener("click", (e) => {
    e.stopPropagation(); openAppearance(id);
  });
  attachPointerDrag(el, id);
  return el;
}

// Pointer 拖拽：跨栏排序。move/up/cancel 挂 window（拖拽卡 pointer-events:none，
// 挂卡片自身在捕获失效时永远收不到松手——曾导致卡住）；Esc/blur/cancel 兜底清理。
let suppressClickUntil = 0;
let activeDrag = null; // { finish(commit) } 拖拽中禁止全量重渲染
let pendingRenderHome = false;
function attachPointerDrag(el, id) {
  el.addEventListener("pointerdown", (e) => {
    if (activeDrag) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.target.closest("input,select,textarea,a,label,.pager,.tile,.app-del,.recent-row,.task-check,.star-btn,.card-scroll,.note-area,.snippet-text")) return;
    if (e.target.closest("button") && !e.target.closest(".drag-handle")) return;
    const colEl = el.closest(".col-cards");
    if (!colEl) return;
    const pointerId = e.pointerId;
    const startX = e.clientX, startY = e.clientY;
    const rect = el.getBoundingClientRect();
    const origParent = colEl, origNext = el.nextElementSibling;
    let dragging = false, placeholder = null, finished = false;

    const cleanupDom = () => {
      el.classList.remove("dragging");
      el.style.width = el.style.left = el.style.top = "";
      document.body.classList.remove("card-dragging");
      if (placeholder) { placeholder.remove(); placeholder = null; }
    };
    const finish = (commit) => {
      if (finished) return;
      finished = true;
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKey, true);
      if (activeDrag && activeDrag.el === el) activeDrag = null;
      if (!dragging) {
        if (pendingRenderHome) { pendingRenderHome = false; renderHomeCards(); loadHome(); }
        return;
      }
      suppressClickUntil = Date.now() + 250;
      try {
        if (commit && placeholder && placeholder.isConnected) placeholder.replaceWith(el);
        else if (commit && !el.isConnected) origParent.appendChild(el);
        else if (!commit) {
          if (origNext && origNext.isConnected && origNext.parentElement === origParent)
            origParent.insertBefore(el, origNext);
          else origParent.appendChild(el);
        }
      } catch (_) {
        if (!el.isConnected) { try { origParent.appendChild(el); } catch (_) {} }
      } finally {
        cleanupDom();
      }
      if (commit) {
        document.querySelectorAll(".col-cards").forEach((c) => {
          homeLayout[c.dataset.col] = [...c.querySelectorAll(".home-card")]
            .map((x) => x.dataset.cardId).filter(Boolean);
        });
        saveHomeLayout();
        if (id.startsWith("custom-")) {
          const newCol = el.closest(".col-cards")?.dataset.col;
          const card = customCards.find((c) => "custom-" + c.id === id);
          if (card && newCol && card.col !== newCol) {
            card.col = newCol;
            invoke("set_custom_card_col", { id: card.id, col: newCol }).catch(() => {});
          }
        }
      }
      if (pendingRenderHome) { pendingRenderHome = false; renderHomeCards(); loadHome(); }
    };
    const onMove = (ev) => {
      if (ev.pointerId !== pointerId) return;
      try {
        if (!dragging) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
          dragging = true;
          placeholder = document.createElement("div");
          placeholder.className = "card home-card drag-placeholder";
          placeholder.style.height = rect.height + "px";
          el.after(placeholder);
          el.classList.add("dragging");
          document.body.classList.add("card-dragging");
          el.style.width = rect.width + "px";
          el.style.left = rect.left + "px";
          el.style.top = rect.top + "px";
          try { el.setPointerCapture(ev.pointerId); } catch (_) {}
        }
        ev.preventDefault();
        el.style.left = (rect.left + ev.clientX - startX) + "px";
        el.style.top = (rect.top + ev.clientY - startY) + "px";
        // 跨栏：按指针 x 找目标栏（最近的栏），栏内按 y 定落位；栏外松手也落最近栏
        let targetCol = colEl, best = Infinity;
        document.querySelectorAll(".col-cards").forEach((c) => {
          const r = c.getBoundingClientRect();
          const dx = ev.clientX < r.left ? r.left - ev.clientX : ev.clientX > r.right ? ev.clientX - r.right : 0;
          if (dx < best) { best = dx; targetCol = c; }
        });
        const siblings = [...targetCol.querySelectorAll(".home-card:not(.dragging):not(.drag-placeholder)")];
        let placed = false;
        for (const sib of siblings) {
          const r = sib.getBoundingClientRect();
          if (ev.clientY < r.top + r.height / 2) { targetCol.insertBefore(placeholder, sib); placed = true; break; }
        }
        if (!placed) targetCol.appendChild(placeholder);
      } catch (_) { finish(false); }
    };
    const onUp = (ev) => { if (ev.pointerId === pointerId) finish(true); };
    const onCancel = (ev) => { if (ev.pointerId === pointerId) finish(false); };
    const onBlur = () => finish(false);
    const onKey = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); finish(false); } };
    activeDrag = { el, finish };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKey, true);
  });
}
let clockTimers = [];
function renderHomeCards() {
  if (activeDrag) { pendingRenderHome = true; return; } // 拖拽中重渲染会销毁拖拽元素，延后到落位后
  clockTimers.forEach(clearInterval); clockTimers = [];
  for (const col of Object.keys(HOME_COLS)) {
    const wrap = document.querySelector(`.col-cards[data-col="${col}"]`);
    wrap.innerHTML = trHtml("");
    for (const id of homeLayout[col]) wrap.appendChild(homeCardEl(id));
  }
}
const cardBody = (id) => document.querySelector(`[data-card-id="${id}"] .card-body`);
const appInitial = (name) => esc((name || "?").trim().charAt(0).toUpperCase() || "?");
const TINTS = ["", "tint-green", "tint-orange", "tint-purple"];
function relTime(s) {
  if (!s) return "";
  const t = new Date(s.replace(" ", "T"));
  const diff = Date.now() - t.getTime();
  if (isNaN(diff)) return "";
  const m = Math.floor(diff / 60000);
  const en = typeof uiLang !== "undefined" && uiLang === "en";
  if (m < 1) return en ? "just now" : "刚刚";
  if (m < 60) return en ? `${m} min ago` : `${m}分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return en ? `${h} h ago` : `${h}小时前`;
  const d = Math.floor(h / 24);
  return d < 30 ? (en ? `${d} d ago` : `${d}天前`) : s.slice(0, 10);
}
function duePill(due) {
  if (!due) return "";
  const t = today(), tm = addDays(t, 1);
  if (due < t) return `<span class="due-pill overdue">已逾期</span>`;
  if (due === t) return `<span class="due-pill today">今天</span>`;
  if (due === tm) return `<span class="due-pill tomorrow">明天</span>`;
  const [, m, d] = due.split("-");
  return uiLang === "en"
    ? `<span class="due-pill">${Number(m)}/${Number(d)}</span>`
    : `<span class="due-pill">${Number(m)}月${Number(d)}日</span>`;
}

// ---------- 本周任务列表（纯函数，可注入日期测试） ----------
// 归属只看任务日期 due_date：当前周周一至周日；待完成/已完成分列，各按日期升序。
// 日期改下周即消失，下周一该周成为本周自动出现；勾选不改变归属周；
// 上周遗留未完成不滚入；无日期任务不进本周列表（任务页仍可见）。
function weekRangeOf(todayStr) {
  const d = new Date(todayStr + "T00:00:00");
  const monday = addDays(todayStr, -((d.getDay() + 6) % 7));
  return { start: monday, end: addDays(monday, 6) };
}
function splitWeekTasks(tasks, todayStr) {
  const { start, end } = weekRangeOf(todayStr);
  const inWeek = (tasks || []).filter((t) => t.due_date && t.due_date >= start && t.due_date <= end);
  const byDate = (a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id;
  return {
    start, end,
    pending: inWeek.filter((t) => !t.done).sort(byDate),
    done: inWeek.filter((t) => t.done).sort(byDate),
  };
}

// ---------- 任务可选关联（URL / 本地文件夹 / 备忘便签卡） ----------
// 创建非必填；已有任务可事后添加/修改/移除。便签卡删除后关联失效：
// 显示「已失效」可移除，删任务不误删便签卡（后端只存 link_kind/link_target）。
const TASK_LINK_KINDS = { url: "🔗 链接", folder: "📁 文件夹", note: "📝 便签" };
function noteCardById(id) {
  return customCards.find((c) => c.id === Number(id) && c.kind === "note") || null;
}
function taskLinkState(t) {
  if (!t || !t.link_kind || !t.link_target) return null;
  if (t.link_kind === "note") {
    const card = noteCardById(t.link_target);
    return card
      ? { kind: "note", target: t.link_target, label: `📝 ${card.title}`, stale: false }
      : { kind: "note", target: t.link_target, label: "📝 便签已失效", stale: true };
  }
  if (t.link_kind === "url") return { kind: "url", target: t.link_target, label: `🔗 ${t.link_target}`, stale: false };
  if (t.link_kind === "folder") return { kind: "folder", target: t.link_target, label: `📁 ${t.link_target}`, stale: false };
  return null;
}
function validateTaskLink(kind, target) {
  if (!kind) return { kind: null, target: null, error: "" };
  const v = String(target || "").trim();
  if (!v) return { error: "关联目标不能为空" };
  if (kind === "url" && !/^https?:\/\/\S{3,}$/.test(v))
    return { error: "关联链接须为 http:// 或 https:// 地址" };
  if (kind === "folder" && !(v.startsWith("/") || v.startsWith("~/")))
    return { error: "关联文件夹须为绝对路径（/ 或 ~/ 开头）" };
  if (kind === "note" && !noteCardById(v))
    return { error: "备忘便签卡不存在，请重新选择" };
  if (!TASK_LINK_KINDS[kind]) return { error: "关联类型无效" };
  return { kind, target: v, error: "" };
}
async function openTaskLink(t) {
  const st = taskLinkState(t);
  if (!st) return;
  if (st.stale) { toast("关联的便签卡已删除，可点 ✎ 移除或改选"); return; }
  if (st.kind === "url") await invoke("open_url", { url: st.target });
  else if (st.kind === "folder") await invoke("open_folder", { path: st.target });
  else {
    showView("home");
    setTimeout(() => {
      const el = document.querySelector(`[data-card-id="custom-${st.target}"]`);
      if (!el) { toast("便签卡不在首页布局中"); return; }
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("card-highlight");
      setTimeout(() => el.classList.remove("card-highlight"), 1800);
    }, 80);
  }
}
function taskLinkChip(t) {
  const st = taskLinkState(t);
  if (!st) return "";
  return `<button type="button" class="task-link-chip ${st.stale ? "stale" : ""}" data-task-link-open="${t.id}"
    title="${st.stale ? "关联已失效，点 ✎ 处理" : "打开关联：" + esc(st.target)}">${st.stale ? esc(tr(st.label)) : esc(st.label)}</button>`;
}
// 任务编辑表单（任务页与本周卡共用）：标题/备注/优先级/日期 + 可选关联增删改
function taskEditFormHtml(t) {
  const notes = customCards.filter((c) => c.kind === "note");
  const kind = t.link_kind || "";
  return `<form class="task-edit-form" data-task-edit-form="${t.id}">
    <input name="title" value="${esc(t.title)}" required aria-label="任务标题">
    <input name="notes" value="${esc(t.notes || "")}" placeholder="备注（可选）" aria-label="备注">
    <select name="priority" aria-label="优先级">
      ${[0, 1, 2].map((v) => `<option value="${v}" ${t.priority === v ? "selected" : ""}>${PRI[v]}优先级</option>`).join("")}
    </select>
    <input name="due_date" type="date" value="${esc(t.due_date || "")}" aria-label="任务日期">
    <select name="link_kind" aria-label="关联类型（可选）">
      <option value="" ${!kind ? "selected" : ""}>无关联</option>
      <option value="url" ${kind === "url" ? "selected" : ""}>🔗 链接 URL</option>
      <option value="folder" ${kind === "folder" ? "selected" : ""}>📁 本地文件夹</option>
      <option value="note" ${kind === "note" ? "selected" : ""}>📝 备忘便签卡</option>
    </select>
    <input name="link_target_text" value="${kind === "url" || kind === "folder" ? esc(t.link_target || "") : ""}"
      placeholder="https://… 或 /Users/…/文件夹" aria-label="关联链接或文件夹路径">
    <select name="link_target_note" aria-label="选择备忘便签卡">
      <option value="">选择便签卡…</option>
      ${notes.map((c) => `<option value="${c.id}" ${kind === "note" && String(t.link_target) === String(c.id) ? "selected" : ""}>📝 ${esc(c.title)}</option>`).join("")}
    </select>
    ${kind === "note" && !noteCardById(t.link_target)
      ? '<span class="sub task-link-stale-note">原关联便签已失效：改选一张或选「无关联」移除</span>' : ""}
    ${!notes.length ? '<span class="sub">还没有备忘便签卡，先在首页创建一张再关联</span>' : ""}
    <span class="form-actions"><button type="submit">保存</button>
    <button type="button" class="ghost" data-task-edit-cancel>取消</button></span>
  </form>`;
}
// 任务关联字段显隐/读取（新建与编辑表单共用）
function syncLinkFields(form) {
  const kind = form.elements.link_kind.value;
  form.elements.link_target_text.hidden = !(kind === "url" || kind === "folder");
  form.elements.link_target_note.hidden = kind !== "note";
}
function readTaskLink(fd) {
  const kind = fd.get("link_kind") || "";
  return validateTaskLink(kind, kind === "note" ? fd.get("link_target_note") : fd.get("link_target_text"));
}
function bindTaskEditForm(form, t, reload) {
  form.elements.link_kind.addEventListener("change", () => syncLinkFields(form));
  syncLinkFields(form);
  form.querySelector("[data-task-edit-cancel]").addEventListener("click", () => form.remove());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const v = readTaskLink(fd);
    if (v.error) { toast(v.error); return; }
    guard(async () => {
      await invoke("update_task", { id: t.id, title: fd.get("title"), notes: fd.get("notes") || "",
        priority: Number(fd.get("priority")), dueDate: fd.get("due_date") || today(), // 不选日期默认今天
        linkKind: v.kind, linkTarget: v.target });
      toast("任务已保存"); reload();
    });
  });
}
function toggleTaskEdit(rowEl, t, reload) {
  const host = rowEl.parentElement;
  const existing = host.querySelector(`[data-task-edit-form="${t.id}"]`);
  host.querySelectorAll(".task-edit-form").forEach((f) => f.remove());
  if (existing) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = trHtml(taskEditFormHtml(t));
  const form = wrap.firstElementChild;
  rowEl.after(form);
  bindTaskEditForm(form, t, reload);
  form.elements.title.focus();
}

let shortcutsCache = [];
async function openApp(id) {
  await invoke("open_shortcut", { id: Number(id) });
  loadHome(); // 刷新最近使用
}
function bindAppTiles(root) {
  root.querySelectorAll("[data-open-app]").forEach((b) =>
    b.addEventListener("click", () => guard(() => openApp(b.dataset.openApp))));
  root.querySelectorAll("[data-del-app]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("delete_shortcut", { id: Number(b.dataset.delApp) });
      toast("快捷方式已删除"); loadHome();
    })));
}

async function loadHome() {
  await loadHomeLayout();
  if (!document.querySelector("#col-mid .home-card")) renderHomeCards();
  renderWeatherCard();
  let h, bytes = 0;
  try {
    // 个人信息/本周任务/快捷方式/库大小四路并行，不再串行叠加 IPC 往返
    [h, shortcutsCache, bytes] = await Promise.all([
      invoke("home", { today: today() }),
      invoke("list_shortcuts"),
      invoke("db_size").catch(() => 0),
      loadProfileCard(),
    ]);
  } catch (_) {
    document.querySelectorAll(".col-cards .card-body").forEach((b) => {
      if (!b.closest('[data-card-id="weather"]'))
        b.innerHTML = trHtml('<p class="empty">浏览器预览模式：数据需在桌面应用中查看</p>');
    });
    return;
  }

  // 左：快捷操作（应用内动作）
  cardBody("quick-actions").innerHTML = trHtml(`<div class="tile-grid tile-grid-3">
    <button class="tile" data-act="new-task"><span class="tile-icon">＋</span><span class="tile-name">新建任务</span></button>
    <button class="tile tint-orange" data-act="range"><span class="tile-icon">▤</span><span class="tile-name">导出工作记录</span></button>
    <button class="tile tint-purple" data-act="settings"><span class="tile-icon">⚙</span><span class="tile-name">设置中心</span></button>
  </div>`);
  cardBody("quick-actions").querySelectorAll("[data-act]").forEach((b) =>
    b.addEventListener("click", () => {
      const act = b.dataset.act;
      if (act === "new-task") { showView("tasks"); setTimeout(() => document.querySelector('#task-form [name="title"]')?.focus(), 50); }
      else if (act === "range") showView("range");
      else showView("settings");
    }));


  // 左：存储空间（本地数据库真实大小，进度条以 100MB 为参考上限）
  const fmtBytes = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
  const pct = Math.min(100, bytes / (100 * 1048576) * 100);
  cardBody("storage").innerHTML = trHtml(`
    <div class="storage-bar"><div class="storage-fill" style="width:${pct.toFixed(2)}%"></div></div>
    <div class="sub">本地数据库 ${fmtBytes(bytes)} / 100 MB 参考上限</div>`);

  // 中：「本周任务列表」——当前周周一至周日任务，待完成/已完成分列，各按日期升序。
  // 点完成直接完成，不弹任何表单；后端自动生成关联记录供导出工作记录使用。
  const week = splitWeekTasks(h.week_tasks || [], today());
  const taskRow = (t) => `<div class="task-row" data-task-row="${t.id}">
    <button class="task-check ${t.done ? "done" : ""}" data-task-toggle="${t.id}" data-done="${t.done ? 1 : 0}"
      aria-label="${t.done ? "取消完成" : "完成"}：${esc(t.title)}">${t.done ? "✓" : ""}</button>
    <span class="task-main"><span class="task-title ${t.done ? "done-text" : ""}" title="${esc(t.title)}">${esc(t.title)}</span>${taskLinkChip(t)}</span>
    ${duePill(t.due_date)}
    <button class="star-btn ${t.priority === 2 ? "on" : ""}" data-task-star="${t.id}"
      title="星标（高优先级）" aria-label="切换星标：${esc(t.title)}">${t.priority === 2 ? "★" : "☆"}</button>
    <button class="task-edit-btn" data-task-edit="${t.id}" title="编辑任务/日期/关联" aria-label="编辑：${esc(t.title)}">✎</button>
  </div>`;
  const allTasks = [...week.pending, ...week.done];
  cardBody("tasks").innerHTML = trHtml(`
    <div class="week-range sub">${week.start.slice(5).replace("-", "/")}（周一）– ${week.end.slice(5).replace("-", "/")}（周日）</div>
    <div class="card-scroll week-scroll">
    <div class="today-zone" data-zone="week-pending">
      <div class="zone-head"><span>待完成</span><span class="sub">${week.pending.length} 条</span></div>
      ${week.pending.map(taskRow).join("") || '<p class="empty">本周暂无待完成任务</p>'}
    </div>
    <div class="today-zone" data-zone="week-done">
      <div class="zone-head"><span>已完成</span><span class="sub">${week.done.length} 条</span></div>
      ${week.done.map(taskRow).join("") || '<p class="empty">本周还没有已完成任务</p>'}
    </div>
    </div>
    <form class="quick-add" id="quick-task-form">
      <input name="title" placeholder="快速新建任务，回车添加" required aria-label="新任务标题">
      <input name="due_date" type="date" value="${today()}" aria-label="任务日期（默认今天）">
      <button type="submit">添加</button>
    </form>
    <p class="sub week-note">按任务日期归属本周；改到下周即不在此显示，下周一自动出现。无日期任务不在本周列表，在任务页查看。</p>`);
  $("#quick-task-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    guard(async () => {
      await invoke("add_task", { title: fd.get("title"), notes: "",
        priority: 1, dueDate: fd.get("due_date") || today(), linkKind: null, linkTarget: null });
      toast("任务已添加"); loadHome();
    });
  });
  cardBody("tasks").querySelectorAll("[data-task-toggle]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      const id = Number(b.dataset.taskToggle);
      if (b.dataset.done === "1") { // 取消完成照旧
        await invoke("set_task_done", { id, done: false });
      } else { // 直接完成：无项目/工时输入，自动关联记录保证导出不丢
        await invoke("complete_task", { id, date: today(), withRecord: true, project: "", hours: null });
        toast("已完成");
      }
      loadHome();
    })));
  cardBody("tasks").querySelectorAll("[data-task-star]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      const t = allTasks.find((x) => x.id === Number(b.dataset.taskStar));
      if (!t) return;
      await invoke("update_task", { id: t.id, title: t.title, notes: t.notes || "",
        priority: t.priority === 2 ? 1 : 2, dueDate: t.due_date || null,
        linkKind: t.link_kind || null, linkTarget: t.link_target || null });
      loadHome();
    })));
  cardBody("tasks").querySelectorAll("[data-task-link-open]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      const t = allTasks.find((x) => x.id === Number(b.dataset.taskLinkOpen));
      if (t) await openTaskLink(t);
    })));
  cardBody("tasks").querySelectorAll("[data-task-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const t = allTasks.find((x) => x.id === Number(b.dataset.taskEdit));
      if (t) toggleTaskEdit(b.closest("[data-task-row]"), t, loadHome);
    }));

  // 中：最近使用（最近打开的软件，真实 last_opened_at）
  const recent = shortcutsCache.filter((s) => s.last_opened_at)
    .sort((a, b) => b.last_opened_at.localeCompare(a.last_opened_at)).slice(0, 5);
  cardBody("recent").innerHTML = trHtml(recent.length ? `<div class="card-scroll recent-scroll">` + recent.map((sc, i) => `
    <button class="recent-row" data-open-app="${sc.id}" title="打开 ${esc(sc.name)}">
      <span class="recent-icon" style="background:${["linear-gradient(145deg,#3b82f6,#2563eb)","linear-gradient(145deg,#34d399,#059669)","linear-gradient(145deg,#fbbf24,#f59e0b)","linear-gradient(145deg,#a78bfa,#7c3aed)"][i % 4]}">${appInitial(sc.name)}</span>
      <span class="recent-name">${esc(sc.name)}</span>
      <span class="recent-time">${relTime(sc.last_opened_at)}</span>
    </button>`).join("") + `</div>`
    : '<p class="empty">打开过软件后，这里会显示最近使用</p>');

  // 右：快捷入口（全部软件 + 添加）
  renderQuickEntry();
  renderCalendarCard();
  renderCustomCards();
  bindAppTiles($("#view-home"));
}

function renderQuickEntry() {
  const body = cardBody("quick-entry");
  if (!body) return;
  body.innerHTML = trHtml(`${shortcutsCache.length ? `<div class="app-grid card-scroll">
    ${shortcutsCache.map((sc, i) => `
      <div class="tile-wrap">
        <button class="tile app-tile ${TINTS[i % 4]}" data-open-app="${sc.id}" title="打开 ${esc(sc.name)}（${esc(sc.path)}）" style="width:100%">
          <span class="tile-icon">${appInitial(sc.name)}</span><span class="tile-name" title="${esc(sc.name)}">${esc(sc.name)}</span>
        </button>
        <button class="app-del" data-del-app="${sc.id}" title="删除快捷方式" aria-label="删除${esc(sc.name)}快捷方式">×</button>
      </div>`).join("")}
  </div>` : '<p class="empty">还没有软件，点下面添加</p>'}
  <button class="card-add-btn" id="app-add-toggle">＋ 添加软件</button>
  <div id="app-picker" hidden>
    <input id="app-search" placeholder="搜索已安装软件…" style="width:100%;margin:10px 0 8px">
    <ul class="list app-list" id="app-installed"><li class="empty">正在扫描已安装软件…</li></ul>
    <form class="quick-add" id="app-manual-form">
      <input name="name" placeholder="名称" required aria-label="软件名称">
      <input name="path" placeholder="手动填路径，如 /Applications/Safari.app" required aria-label="软件路径">
      <button type="submit">添加</button>
    </form>
  </div>`);
  $("#app-add-toggle").addEventListener("click", () => toggleAppPicker());
  $("#app-search").addEventListener("input", (e) => renderInstalled(e.target.value));
  $("#app-manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    guard(async () => {
      await invoke("add_shortcut", { name: fd.get("name"), path: fd.get("path") });
      toast("软件已添加"); loadHome();
    });
  });
}
let installedCache = null;
async function toggleAppPicker(forceOpen) {
  const picker = $("#app-picker");
  if (!picker) return;
  picker.hidden = forceOpen ? false : !picker.hidden;
  if (picker.hidden) { // 关闭即释放已安装软件列表 DOM 与缓存，下次打开重扫
    const l = $("#app-installed"); if (l) l.innerHTML = trHtml("");
    installedCache = null;
    return;
  }
  if (!installedCache) {
    try { installedCache = await invoke("list_installed_apps"); }
    catch (_) { installedCache = []; }
  }
  renderInstalled("");
  $("#app-search")?.focus();
}
function renderInstalled(q) {
  const list = $("#app-installed");
  if (!list) return;
  const kw = q.trim().toLowerCase();
  const items = (installedCache || [])
    .filter((a) => !kw || a.name.toLowerCase().includes(kw)).slice(0, 100);
  list.innerHTML = trHtml(items.map((a) =>
    `<li><span class="grow">${esc(a.name)}</span><span class="sub app-path">${esc(a.path)}</span>
     <button class="ghost" data-add-app="${esc(a.path)}" data-add-name="${esc(a.name)}">添加</button></li>`).join("")
    || '<li class="empty">未找到已安装软件，可手动填路径添加</li>');
  list.querySelectorAll("[data-add-app]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("add_shortcut", { name: b.dataset.addName, path: b.dataset.addApp });
      toast("软件已添加"); loadHome();
    })));
}


// ---------- 自定义卡片 ----------
function parsePayload(c) { try { return JSON.parse(c.payload || "{}"); } catch (_) { return {}; } }
async function saveCustom(c, payload) {
  await invoke("update_custom_card", { id: c.id, title: c.title, payload: JSON.stringify(payload) });
  c.payload = JSON.stringify(payload);
}
// URL 卡片多链接：payload.links=[{name,url}]，payload.url 保留第一条兼容旧数据/旧版本。
// 旧单条卡（只有 url）迁移为列表第一条，名称默认显示域名。
function linkDomain(url) {
  try { return new URL(url).hostname || String(url || ""); }
  catch (_) { return String(url || "").replace(/^https?:\/\//i, "").split("/")[0]; }
}
function normalizeLinkItems(p) {
  const raw = p && Array.isArray(p.links) ? p.links : null;
  const items = (raw || []).map((it) => ({
    name: String(it?.name || "").trim().slice(0, 60),
    url: String(it?.url || "").trim(),
  })).filter((it) => /^https?:\/\/.+/i.test(it.url));
  if (items.length) return items;
  if (raw) return []; // 已是多链接格式且为空（删光了），不回退旧 url
  const legacy = String(p?.url || "").trim();
  return /^https?:\/\/.+/i.test(legacy) ? [{ name: "", url: legacy }] : [];
}
function linkPayload(items) {
  return { links: items, url: items[0]?.url || "" };
}
function renderLinkCard(c, body, p) {
  const items = normalizeLinkItems(p);
  let editing = null; // null=不编辑，-1=新增，>=0=编辑该条
  const draw = () => {
    const formHtml = editing === null ? "" : (() => {
      const cur = editing >= 0 ? items[editing] : { name: "", url: "" };
      const u = splitCardUrl(cur.url);
      return `<form class="link-form" data-link-form="1">
        <input name="name" placeholder="名称（可选，默认显示域名）" maxlength="60" value="${esc(cur.name)}">
        <span class="url-row"><select name="protocol" aria-label="协议">
          <option value="https" ${u.protocol === "https" ? "selected" : ""}>https://</option>
          <option value="http" ${u.protocol === "http" ? "selected" : ""}>http://</option></select>
          <input name="url" required placeholder="example.com" value="${esc(u.address)}"></span>
        <span class="form-actions"><button type="button" class="ghost" data-link-cancel="1">取消</button>
        <button>${editing >= 0 ? "保存" : "添加"}</button></span></form>`;
    })();
    body.innerHTML = trHtml(`
      ${items.length ? `<ul class="link-list card-scroll">${items.map((it, i) => `
        <li class="link-row">
          <button class="link-main" data-open-link="${i}" title="${esc(it.url)}">
            <span class="link-favicon">${esc((it.name || linkDomain(it.url) || "?").trim().charAt(0).toUpperCase() || "?")}</span>
            <span class="link-text"><span class="link-name" title="${esc(it.name || linkDomain(it.url))}">${esc(it.name || linkDomain(it.url))}</span>
            <span class="link-domain">${esc(linkDomain(it.url))}</span></span>
            <span class="link-arrow">↗</span></button>
          <span class="link-actions">
            <button data-link-up="${i}" title="上移" aria-label="上移" ${i === 0 ? "disabled" : ""}>↑</button>
            <button data-link-down="${i}" title="下移" aria-label="下移" ${i === items.length - 1 ? "disabled" : ""}>↓</button>
            <button data-link-edit="${i}" title="编辑" aria-label="编辑链接">✎</button>
            <button class="link-del" data-link-del="${i}" title="删除" aria-label="删除链接">×</button>
          </span></li>`).join("")}</ul>`
      : '<p class="empty">暂无链接，点下面添加第一条</p>'}
      ${formHtml}
      ${editing === null ? '<button class="link-add" data-link-add="1">＋ 添加链接</button>' : ""}`);
    const persist = async (next, msg) => {
      await saveCustom(c, linkPayload(next));
      items.splice(0, items.length, ...next);
      editing = null; draw(); if (msg) toast(msg);
    };
    body.querySelectorAll("[data-open-link]").forEach((b) =>
      b.addEventListener("click", () =>
        guard(() => invoke("open_url", { url: items[Number(b.dataset.openLink)].url }))));
    body.querySelector("[data-link-add]")?.addEventListener("click", () => { editing = -1; draw(); body.querySelector('.link-form input[name="name"]')?.focus(); });
    body.querySelectorAll("[data-link-edit]").forEach((b) =>
      b.addEventListener("click", () => { editing = Number(b.dataset.linkEdit); draw(); body.querySelector('.link-form input[name="name"]')?.focus(); }));
    body.querySelectorAll("[data-link-del]").forEach((b) =>
      b.addEventListener("click", () => guard(async () => {
        const next = items.filter((_, i) => i !== Number(b.dataset.linkDel));
        await persist(next, "链接已删除");
      })));
    const move = (i, j) => guard(async () => {
      const next = [...items];
      [next[i], next[j]] = [next[j], next[i]];
      await persist(next);
    });
    body.querySelectorAll("[data-link-up]").forEach((b) =>
      b.addEventListener("click", () => move(Number(b.dataset.linkUp), Number(b.dataset.linkUp) - 1)));
    body.querySelectorAll("[data-link-down]").forEach((b) =>
      b.addEventListener("click", () => move(Number(b.dataset.linkDown), Number(b.dataset.linkDown) + 1)));
    body.querySelector("[data-link-cancel]")?.addEventListener("click", () => { editing = null; draw(); });
    body.querySelector("[data-link-form]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const item = {
        name: String(fd.get("name") || "").trim().slice(0, 60),
        url: buildCardUrl(fd.get("protocol"), fd.get("url")),
      };
      if (!/^https?:\/\/.+/i.test(item.url) || item.url.length < 10) { toast("链接地址不完整"); return; }
      guard(async () => {
        const next = [...items];
        if (editing >= 0) next[editing] = item; else next.push(item);
        await persist(next, editing >= 0 ? "链接已保存" : "链接已添加");
      });
    });
  };
  draw();
}
function renderCustomCards() {
  document.querySelectorAll("[data-edit-card]").forEach((b) =>
    b.addEventListener("click", () => {
      const c = customCards.find((x) => x.id === Number(b.dataset.editCard));
      if (c) openEditCard(c);
    }));
  document.querySelectorAll("[data-del-card]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      const delId = "custom-" + b.dataset.delCard;
      await invoke("delete_custom_card", { id: Number(b.dataset.delCard) });
      customCards = customCards.filter((c) => "custom-" + c.id !== delId);
      delete cardStyle.cards[delId]; await saveCardStyle();
      for (const col of Object.keys(homeLayout || {}))
        homeLayout[col] = homeLayout[col].filter((x) => x !== delId);
      await saveHomeLayout();
      toast("卡片已删除");
      homeLayout = null; await loadHomeLayout(); renderHomeCards(); loadHome();
    })));
  for (const c of customCards) {
    const body = cardBody("custom-" + c.id);
    if (!body) continue;
    const p = parsePayload(c);
    if (c.kind === "apps") {
      const apps = shortcutsCache.filter((sc) => (p.shortcut_ids || []).includes(sc.id));
      body.innerHTML = trHtml(apps.length ? `<div class="app-grid card-scroll">${apps.map((sc,i)=>`
        <button class="tile app-tile ${TINTS[i%4]}" data-open-app="${sc.id}" title="打开 ${esc(sc.name)}"><span class="tile-icon">${appInitial(sc.name)}</span><span class="tile-name" title="${esc(sc.name)}">${esc(sc.name)}</span></button>`).join("")}</div>`
        : '<p class="empty">所选软件已不存在，在快捷入口重新添加</p>');
    } else if (c.kind === "link") {
      renderLinkCard(c, body, p);
    } else if (c.kind === "folder") {
      body.innerHTML = trHtml(`<button class="link-card-btn" data-open-folder="1" title="${esc(p.path||"")}"><span class="folder-path">📁 ${esc(p.path||"")}</span></button>`);
      body.querySelector("[data-open-folder]").addEventListener("click", () =>
        guard(() => invoke("open_folder", { path: p.path })));
    } else if (c.kind === "note") {
      body.innerHTML = trHtml(`<textarea class="note-area" rows="5" aria-label="备忘便签内容">${esc(p.text||"")}</textarea>
        <button class="ghost" data-save-note="1">保存便签</button>`);
      body.querySelector("[data-save-note]").addEventListener("click", () => guard(async () => {
        await saveCustom(c, { text: body.querySelector(".note-area").value }); toast("便签已保存");
      }));
    } else if (c.kind === "countdown") {
      const days = Math.round((new Date(p.date+"T00:00:00") - new Date(today()+"T00:00:00")) / 86400000);
      body.innerHTML = trHtml(`<div class="countdown-num">${days >= 0 ? days : -days}<span> 天</span></div>
        <div class="sub">${esc(p.date||"")} · ${days > 0 ? "还有" : days === 0 ? "就是今天" : "已过"}</div>`);
    } else if (c.kind === "clock") {
      body.innerHTML = trHtml(`<div class="clock-time">--:--:--</div><div class="sub">${esc(tr(p.city||""))} · ${esc(p.tz||"")}</div>`);
      const el = body.querySelector(".clock-time");
      const tick = () => { if (document.hidden || currentView !== "home") return; try { el.textContent = new Intl.DateTimeFormat(uiLang === "en" ? "en-GB" : "zh-CN",{timeZone:p.tz,hour12:false,hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date()); } catch(_) { el.textContent = tr("时区不合法"); } };
      tick(); clockTimers.push(setInterval(tick, 1000));
    } else if (c.kind === "weather") {
      const cacheKey = "custom_weather_" + c.id;
      body.innerHTML = trHtml(`<div class="weather-now"><span class="weather-temp" data-wtemp>--°C</span></div>
        <div class="sub">${esc(p.city||"")} · 点刷新获取</div>
        <button class="ghost" data-wrefresh="1">↻ 刷新天气</button>`);
      getSettingJson(cacheKey, null).then((w)=>{
        if (w) body.querySelector("[data-wtemp]").textContent = Math.round(w.temp)+"°C "+tr(WEATHER_DESC(w.code)[1])
          + (w.lo != null && w.hi != null ? ` · ${tr("今日")} ${Math.round(w.lo)}~${Math.round(w.hi)}°` : ""); }).catch(()=>{});
      body.querySelector("[data-wrefresh]").addEventListener("click", () => guard(async () => {
        const w = await fetchCityWeather({ name: p.city || "", lat: p.lat, lon: p.lon });
        if (!w) throw new Error("天气获取失败");
        await setSettingJson(cacheKey, w);
        body.querySelector("[data-wtemp]").textContent = Math.round(w.temp)+"°C "+tr(WEATHER_DESC(w.code)[1])
          + (w.lo != null && w.hi != null ? ` · ${tr("今日")} ${Math.round(w.lo)}~${Math.round(w.hi)}°` : "");
      }));
    } else if (c.kind === "snippet") {
      body.innerHTML = trHtml(`<pre class="snippet-text card-scroll">${esc(p.text||"")}</pre><button class="ghost" data-copy="1">点击复制</button>`);
      body.querySelector("[data-copy]").addEventListener("click", () => guard(async () => {
        await navigator.clipboard.writeText(p.text || ""); toast("已复制到剪贴板");
      }));
    } else if (c.kind === "todo") {
      const items = Array.isArray(p.items) ? p.items : [];
      body.innerHTML = trHtml(`<ul class="list card-scroll todo-scroll">${items.map((it,i)=>`<li>
        <input type="checkbox" data-todo-i="${i}" ${it.done?"checked":""}>
        <span class="grow todo-text ${it.done?"done-text":""}" title="${esc(it.text)}">${esc(it.text)}</span>
        <button class="ghost" data-todo-del="${i}">×</button></li>`).join("") || '<li class="empty">暂无待办</li>'}</ul>
        <form class="quick-add" data-todo-form="1"><input name="text" placeholder="新增待办，回车添加" required><button>添加</button></form>`);
      body.querySelectorAll("[data-todo-i]").forEach((cb)=>cb.addEventListener("change",()=>guard(async()=>{
        items[Number(cb.dataset.todoI)].done = cb.checked; await saveCustom(c,{items}); renderCustomCards();
      })));
      body.querySelectorAll("[data-todo-del]").forEach((b)=>b.addEventListener("click",()=>guard(async()=>{
        items.splice(Number(b.dataset.todoDel),1); await saveCustom(c,{items}); renderCustomCards();
      })));
      body.querySelector("[data-todo-form]").addEventListener("submit",(e)=>{e.preventDefault();
        const text=new FormData(e.target).get("text");
        guard(async()=>{ items.push({text:String(text),done:false}); await saveCustom(c,{items}); renderCustomCards(); });});
    }
  }
  bindAppTiles($("#view-home"));
}
const CLOCK_CITIES = [["上海","Asia/Shanghai"],["北京","Asia/Shanghai"],["东京","Asia/Tokyo"],
["新加坡","Asia/Singapore"],["伦敦","Europe/London"],["巴黎","Europe/Paris"],
["纽约","America/New_York"],["洛杉矶","America/Los_Angeles"],["悉尼","Australia/Sydney"],["迪拜","Asia/Dubai"]];
const CARD_FIELDS = {
  apps: () => shortcutsCache.length ? shortcutsCache.map((sc)=>
    `<label class="check-row"><input type="checkbox" name="shortcut_ids" value="${sc.id}"> ${esc(sc.name)}</label>`).join("")
    : '<p class="sub">还没有软件，先在快捷入口添加软件</p>',
  link: () => `<label>链接名称 <input name="link_name" maxlength="60" placeholder="可选，默认显示域名"></label>
    <label>链接地址 <span class="url-row"><select name="protocol" aria-label="协议"><option value="https" selected>https://</option><option value="http">http://</option></select><input name="url" required placeholder="example.com"></span></label>
    <p class="sub">创建后可在卡片内继续添加多条链接，一行一条。</p>`,
  folder: () => `<label>文件夹路径 <input name="path" required placeholder="/Users/你/Documents"></label>`,
  note: () => `<label>便签内容 <textarea name="text" required rows="4"></textarea></label>`,
  countdown: () => `<label>目标日期（默认 7 天后） <input name="date" type="date" value="${addDays(today(),7)}"></label>`,
  clock: () => `<label>城市 <select name="city_tz">${CLOCK_CITIES.map(([c,tz])=>`<option value="${esc(c)}|${tz}" ${tz==="Asia/Shanghai"?"selected":""}>${tr(c)} (${tz})</option>`).join("")}</select></label>`,
  weather: () => `<label>城市（搜索点选，不用填经纬度）
      <span class="url-row"><input id="card-weather-search" placeholder="输入城市名，如 北京">
      <button type="button" class="ghost" id="card-weather-search-btn">搜索</button></span></label>
    <p class="sub" id="card-weather-picked">尚未选择城市</p>
    <ul class="list" id="card-weather-results"></ul>`,
  snippet: () => `<label>文本内容 <textarea name="text" required rows="4"></textarea></label>`,
  todo: () => `<label>初始待办（一行一条，可空） <textarea name="items" rows="3"></textarea></label>`,
};
function splitCardUrl(url) {
  const m = String(url || "").match(/^(https?):\/\/(.*)$/i);
  return m ? { protocol: m[1].toLowerCase(), address: m[2] }
           : { protocol: "https", address: String(url || "") };
}
function buildCardUrl(protocol, address) {
  const p = protocol === "http" ? "http" : "https";
  const a = String(address || "").trim().replace(/^https?:\/\//i, "");
  return `${p}://${a}`;
}
let cardWeatherPick = null; // 自定义天气卡已选城市 {city,lat,lon}，坐标内部存储不展示输入
function showCardWeatherPick() {
  const el = $("#card-weather-picked");
  if (el) el.textContent = cardWeatherPick
    ? tr("已选：") + cardWeatherPick.city + tr("（可搜索更换）") : tr("尚未选择城市");
}
function bindCardWeatherSearch() {
  const btn = $("#card-weather-search-btn");
  if (!btn) return;
  btn.addEventListener("click", () => guard(async () => {
    const name = $("#card-weather-search").value.trim();
    const ul = $("#card-weather-results");
    if (!name) { toast("先输入城市名再搜索"); return; }
    ul.innerHTML = trHtml('<li class="empty">正在搜索…</li>');
    const { results, error } = await searchGeocoding(name);
    if (error) { ul.innerHTML = trHtml(`<li class="empty">${esc(tr(error))}</li>`); toast(error); return; }
    if (!results.length) {
      ul.innerHTML = trHtml('<li class="empty">没搜到这个城市，换个名称试试</li>');
      toast("没搜到这个城市，换个名称试试"); return;
    }
    ul.innerHTML = trHtml(results.map((r, i) => `<li>
      <span class="grow">${esc(r.label)}</span>
      <button type="button" class="ghost" data-card-weather-pick="${i}">选择</button></li>`).join(""));
    ul.querySelectorAll("[data-card-weather-pick]").forEach((b) =>
      b.addEventListener("click", () => {
        const r = results[Number(b.dataset.cardWeatherPick)];
        cardWeatherPick = { city: r.name, lat: r.lat, lon: r.lon };
        $("#card-weather-search").value = r.name;
        ul.innerHTML = trHtml(""); showCardWeatherPick();
      }));
  }));
}
function refreshCardFields() {
  const kind = $("#card-kind").value;
  cardWeatherPick = null;
  $("#card-fields").innerHTML = trHtml(CARD_FIELDS[kind]());
  $("#card-form-error").textContent = "";
  bindCardWeatherSearch();
}
let editingCardId = null;
$("#create-card-btn").addEventListener("click", () => {
  editingCardId = null; $("#card-form").reset(); $("#card-kind").disabled = false;
  $("#card-opacity").value = transparencyOf(cardStyle.globalOpacity);
  $("#card-opacity-value").textContent = $("#card-opacity").value + "%";
  paintOpacityPreview($("#card-opacity-preview"), cardStyle.globalOpacity);
  document.querySelector("#card-dialog h2").textContent = tr("创建卡片");
  $("#card-submit").textContent = tr("创建");
  refreshCardFields(); $("#card-dialog").showModal();
});
function openEditCard(c) {
  editingCardId = c.id;
  const form = $("#card-form"); form.reset();
  $("#card-kind").value = c.kind; $("#card-kind").disabled = true;
  form.elements.title.value = c.title; form.elements.col.value = c.col;
  document.querySelector("#card-dialog h2").textContent = tr("编辑卡片");
  $("#card-submit").textContent = tr("保存");
  refreshCardFields();
  const p = parsePayload(c);
  const set = (name, v) => { const el = form.elements[name]; if (el && v != null) el.value = v; };
  if (c.kind === "link") {
    const first = normalizeLinkItems(p)[0] || { name: "", url: "" };
    const u = splitCardUrl(first.url);
    set("link_name", first.name); set("protocol", u.protocol); set("url", u.address);
  }
  set("path", p.path); set("text", p.text); set("date", p.date);
  if (c.kind === "weather") {
    // 旧卡 city/lat/lon 原样保留：未重新搜索选择时不丢坐标
    const v = sanitizeWeatherCity({ name: p.city, lat: p.lat, lon: p.lon });
    if (v) {
      cardWeatherPick = { city: v.name, lat: v.lat, lon: v.lon };
      const inp = $("#card-weather-search"); if (inp) inp.value = v.name;
      showCardWeatherPick();
    }
  }
  if (c.kind === "clock") set("city_tz", `${p.city}|${p.tz}`);
  if (c.kind === "todo") set("items", (p.items||[]).map((i)=>i.text).join("\n"));
  if (c.kind === "apps") form.querySelectorAll('[name="shortcut_ids"]').forEach((cb)=>
    cb.checked = (p.shortcut_ids||[]).includes(Number(cb.value)));
  const st = cardStyle.cards["custom-" + c.id] || {};
  $("#card-opacity").value = transparencyOf(st.opacity ?? cardStyle.globalOpacity);
  $("#card-opacity-value").textContent = $("#card-opacity").value + "%";
  paintOpacityPreview($("#card-opacity-preview"), st.opacity ?? cardStyle.globalOpacity);
  $("#card-dialog").showModal();
}
$("#card-kind").addEventListener("change", refreshCardFields);
$("#card-opacity")?.addEventListener("input", (e) => {
  $("#card-opacity-value").textContent = e.target.value + "%";
  paintOpacityPreview($("#card-opacity-preview"), opacityOfTransparency(e.target.value));
});
$("#card-cancel").addEventListener("click", () => $("#card-dialog").close());
$("#card-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const kind = $("#card-kind").value; // 编辑时类型下拉 disabled，FormData 不含 disabled 控件，不能用 fd.get("kind")
  const DEFAULT_TITLES = {apps:"软件快捷方式",link:"网页链接",folder:"文件夹",note:"备忘便签",
    countdown:"倒计时",clock:"时钟",weather:"天气",snippet:"文本片段",todo:"迷你待办"};
  const title = String(fd.get("title")||"").trim() || DEFAULT_TITLES[kind] || "卡片";
  const col = fd.get("col");
  let payload = {};
  try {
    if (kind === "apps") payload = { shortcut_ids: fd.getAll("shortcut_ids").map(Number) };
    else if (kind === "link") {
      const first = { name: String(fd.get("link_name") || "").trim().slice(0, 60),
        url: buildCardUrl(fd.get("protocol"), fd.get("url")) };
      // 编辑卡片时弹窗只改第一条，其余链接保留不丢
      const rest = editingCardId
        ? normalizeLinkItems(parsePayload(customCards.find((x) => x.id === editingCardId) || {})).slice(1)
        : [];
      payload = linkPayload([first, ...rest]);
    }
    else if (kind === "folder") payload = { path: String(fd.get("path")).trim() };
    else if (kind === "note" || kind === "snippet") payload = { text: String(fd.get("text")) };
    else if (kind === "countdown") payload = { date: fd.get("date") || addDays(today(),7) };
    else if (kind === "clock") { const [city,tz] = String(fd.get("city_tz")||"上海|Asia/Shanghai").split("|");
      payload = { city, tz }; new Intl.DateTimeFormat("zh-CN",{timeZone:payload.tz}); }
    else if (kind === "weather") {
      if (!cardWeatherPick) { $("#card-form-error").textContent = tr("请先搜索并选择城市"); return; }
      payload = { ...cardWeatherPick };
    }
    else if (kind === "todo") payload = { items: String(fd.get("items")||"").split("\n").map((t)=>t.trim()).filter(Boolean).map((text)=>({text,done:false})) };
  } catch (_) { $("#card-form-error").textContent = tr("时区不合法，请填 IANA 时区如 Asia/Tokyo"); return; }
  guard(async () => {
    try {
      let styleCardId = editingCardId;
      if (editingCardId) {
        await invoke("update_custom_card", { id: editingCardId, title, payload: JSON.stringify(payload) });
        await invoke("set_custom_card_col", { id: editingCardId, col });
      } else {
        styleCardId = await invoke("add_custom_card", { kind, title, payload: JSON.stringify(payload), col });
      }
      cardStyle.cards["custom-" + styleCardId] = {
        opacity: opacityOfTransparency(fd.get("opacity")),
      };
      await saveCardStyle();
    } catch (err) { $("#card-form-error").textContent = tr(String(err)); return; }
    $("#card-dialog").close(); toast(editingCardId ? "卡片已保存" : "卡片已创建"); editingCardId = null;
    homeLayout = null; await loadHomeLayout(); renderHomeCards(); loadHome();
  });
});



// ---------- 卡片外观弹窗（透明度，内置卡+自定义卡+个人信息卡） ----------
let appearanceCardId = null;
function syncAppearanceLabels() {
  $("#appearance-opacity-value").textContent = $("#appearance-opacity").value + "%";
  $("#appearance-opacity").disabled = $("#appearance-follow").checked;
  const op = $("#appearance-follow").checked
    ? cardStyle.globalOpacity : opacityOfTransparency($("#appearance-opacity").value);
  paintOpacityPreview($("#appearance-preview"), op);
}
function previewAppearance() {
  const el = cardElById(appearanceCardId);
  if (!el) return;
  if ($("#appearance-follow").checked) {
    el.style.removeProperty("--card-alpha"); el.style.removeProperty("--card-blur");
  } else {
    const op = opacityOfTransparency($("#appearance-opacity").value);
    el.style.setProperty("--card-alpha", op / 100);
    el.style.setProperty("--card-blur", blurForOpacity(op) + "px");
  }
}
function openAppearance(id) {
  appearanceCardId = id;
  const st = cardStyle.cards[id] || {};
  $("#appearance-follow").checked = st.opacity == null;
  $("#appearance-opacity").value = transparencyOf(st.opacity ?? cardStyle.globalOpacity);
  syncAppearanceLabels();
  $("#appearance-dialog").showModal();
}
for (const id of ["appearance-opacity", "appearance-follow"])
  $("#" + id)?.addEventListener("input", () => { syncAppearanceLabels(); previewAppearance(); });
$("#appearance-cancel")?.addEventListener("click", () => {
  applyCardStyle(cardElById(appearanceCardId), appearanceCardId); // 撤销预览
  $("#appearance-dialog").close();
});
$("#appearance-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const id = appearanceCardId;
  const entry = {};
  if (!$("#appearance-follow").checked)
    entry.opacity = opacityOfTransparency($("#appearance-opacity").value);
  cardStyle.cards[id] = entry;
  guard(async () => {
    const saved = await saveCardStyle();
    applyCardStyle(cardElById(id), id);
    $("#appearance-dialog").close();
    toast(saved ? "卡片外观已保存" : "外观已应用，但保存失败（重启后恢复）");
  });
});
document.querySelector('[data-appearance="profile"]')?.addEventListener("click", (e) => {
  e.stopPropagation(); openAppearance("profile");
});

// ---------- 日历卡（中栏）：按日统计 创建/完成/未完成 ----------
let calCursor = null; // {y, m}
async function renderCalendarCard() {
  const body = cardBody("calendar");
  if (!body) return;
  const now = new Date();
  if (!calCursor) calCursor = { y: now.getFullYear(), m: now.getMonth() + 1 };
  const { y, m } = calCursor;
  let stats = {};
  try {
    const rows = await invoke("calendar_stats", { year: y, month: m });
    rows.forEach((r) => stats[r.date] = r);
  } catch (_) {}
  const first = new Date(y, m - 1, 1);
  const startPad = (first.getDay() + 6) % 7; // 周一为首列
  const daysInMonth = new Date(y, m, 0).getDate();
  let cells = "";
  for (let i = 0; i < startPad; i++) cells += '<div class="cal-cell empty-cell"></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${y}-${pad(m)}-${pad(d)}`;
    const st = stats[date];
    cells += `<button class="cal-cell ${date === today() ? "cal-today" : ""}" data-cal-date="${date}"
      title="${date}：创建 ${st?.created||0} · 完成 ${st?.completed||0} · 未完成 ${st?.pending||0}">
      <span class="cal-day">${d}</span>
      <span class="cal-nums ${st ? "" : "cal-nums-zero"}"><i class="n-created">${st?.created||0}</i><i class="n-done">${st?.completed||0}</i><i class="n-pending">${st?.pending||0}</i></span>
    </button>`;
  }
  body.innerHTML = trHtml(`
    <div class="cal-head">
      <button class="ghost" data-cal-prev="1">‹</button>
      <strong>${uiLang === "en" ? `${y}-${pad(m)}` : `${y}年${m}月`}</strong>
      <button class="ghost" data-cal-next="1">›</button>
      <span class="sub">每格：<i class="n-created">创建</i> <i class="n-done">完成</i> <i class="n-pending">未完成</i></span>
    </div>
    <div class="cal-week">${(uiLang === "en" ? ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]
      : ["一","二","三","四","五","六","日"]).map((d) => `<span>${d}</span>`).join("")}</div>
    <div class="cal-grid">${cells}</div>
    <div class="cal-detail" id="cal-detail"><p class="sub">点日期看当天任务（按创建/完成/截止日期归集）</p></div>`);
  body.querySelector("[data-cal-prev]").addEventListener("click", () => {
    calCursor = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 }; renderCalendarCard();
  });
  body.querySelector("[data-cal-next]").addEventListener("click", () => {
    calCursor = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 }; renderCalendarCard();
  });
  body.querySelectorAll("[data-cal-date]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      const date = b.dataset.calDate;
      const tasks = await invoke("tasks_on_date", { date });
      $("#cal-detail").innerHTML = trHtml(`<strong>${date}</strong>` + (tasks.length
        ? `<ul class="list">${tasks.map((t)=>`<li><span class="grow ${t.done?"done-text":""}">${esc(t.title)}</span><span class="sub">${t.done?"已完成":"未完成"}</span></li>`).join("")}</ul>`
        : '<p class="sub">当天没有任务</p>'));
    })));
}

// ---------- 日期天气卡（真实日期+农历；天气手动刷新+缓存） ----------
const LUNAR_INFO = [0x04bd8,0x04ae0,0x0a570,0x054d5,0x0d260,0x0d950,0x16554,0x056a0,0x09ad0,0x055d2,
0x04ae0,0x0a5b6,0x0a4d0,0x0d250,0x1d255,0x0b540,0x0d6a0,0x0ada2,0x095b0,0x14977,0x04970,0x0a4b0,
0x0b4b5,0x06a50,0x06d40,0x1ab54,0x02b60,0x09570,0x052f2,0x04970,0x06566,0x0d4a0,0x0ea50,0x06e95,
0x05ad0,0x02b60,0x186e3,0x092e0,0x1c8d7,0x0c950,0x0d4a0,0x1d8a6,0x0b550,0x056a0,0x1a5b4,0x025d0,
0x092d0,0x0d2b2,0x0a950,0x0b557,0x06ca0,0x0b550,0x15355,0x04da0,0x0a5b0,0x14573,0x052b0,0x0a9a8,
0x0e950,0x06aa0,0x0aea6,0x0ab50,0x04b60,0x0aae4,0x0a570,0x05260,0x0f263,0x0d950,0x05b57,0x056a0,
0x096d0,0x04dd5,0x04ad0,0x0a4d0,0x0d4d4,0x0d250,0x0d558,0x0b540,0x0b6a0,0x195a6,0x095b0,0x049b0,
0x0a974,0x0a4b0,0x0b27a,0x06a50,0x06d40,0x0af46,0x0ab60,0x09570,0x04af5,0x04970,0x064b0,0x074a3,
0x0ea50,0x06b58,0x055c0,0x0ab60,0x096d5,0x092e0,0x0c960,0x0d954,0x0d4a0,0x0da50,0x07552,0x056a0,
0x0abb7,0x025d0,0x092d0,0x0cab5,0x0a950,0x0b4a0,0x0baa4,0x0ad50,0x055d9,0x04ba0,0x0a5b0,0x15176,
0x052b0,0x0a930,0x07954,0x06aa0,0x0ad50,0x05b52,0x04b60,0x0a6e6,0x0a4e0,0x0d260,0x0ea65,0x0d530,
0x05aa0,0x076a3,0x096d0,0x04afb,0x04ad0,0x0a4d0,0x1d0b6,0x0d250,0x0d520,0x0dd45,0x0b5a0,0x056d0,
0x055b2,0x049b0,0x0a577,0x0a4b0,0x0aa50,0x1b255,0x06d20,0x0ada0];
function lunarText(date) {
  // 农历查表算法（1900-2100），基准 1900-01-31 为农历正月初一
  const base = Date.UTC(1900, 0, 31);
  let offset = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - base) / 86400000);
  if (offset < 0) return "";
  let year = 1900, yearDays = 0;
  const leapMonth = (y) => LUNAR_INFO[y - 1900] & 0xf;
  const leapDays = (y) => leapMonth(y) ? ((LUNAR_INFO[y - 1900] & 0x10000) ? 30 : 29) : 0;
  const monthDays = (y, m) => (LUNAR_INFO[y - 1900] & (0x10000 >> m)) ? 30 : 29;
  const totalDays = (y) => {
    let sum = 348;
    for (let i = 0x8000; i > 0x8; i >>= 1) sum += (LUNAR_INFO[y - 1900] & i) ? 1 : 0;
    return sum + leapDays(y);
  };
  while (year < 2100 && offset >= (yearDays = totalDays(year))) { offset -= yearDays; year++; }
  const leap = leapMonth(year);
  let month = 1, isLeap = false;
  while (month <= 12) {
    let md = isLeap ? leapDays(year) : monthDays(year, month);
    if (offset < md) break;
    offset -= md;
    if (leap && month === leap && !isLeap) { isLeap = true; }
    else { if (isLeap) isLeap = false; month++; }
  }
  const months = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
  const dayNames = ["初一","初二","初三","初四","初五","初六","初七","初八","初九","初十",
    "十一","十二","十三","十四","十五","十六","十七","十八","十九","二十",
    "廿一","廿二","廿三","廿四","廿五","廿六","廿七","廿八","廿九","三十"];
  if (typeof uiLang !== "undefined" && uiLang === "en")
    return `Lunar ${isLeap ? "leap " : ""}${month}/${offset + 1}`;
  return `农历${isLeap ? "闰" : ""}${months[month - 1]}月${dayNames[offset]}`;
}
const WEATHER_DESC = (code) =>
  code === 0 ? ["☀️", "晴"] : code <= 2 ? ["🌤️", "多云"] : code === 3 ? ["☁️", "阴"] :
  code === 45 || code === 48 ? ["🌫️", "雾"] : code >= 51 && code <= 57 ? ["🌦️", "毛毛雨"] :
  code >= 61 && code <= 67 ? ["🌧️", "雨"] : code >= 71 && code <= 77 ? ["🌨️", "雪"] :
  code >= 80 && code <= 82 ? ["🌦️", "阵雨"] : code >= 85 ? ["⛈️", "雷阵雨"] : ["🌡️", "未知"];
// 预报响应解析（纯函数）：当前温度/天气 + 今日/明日高低温；daily 缺失时高低温为 null 不编造
function parseCityForecast(data, name) {
  if (!data?.current || typeof data.current.temperature_2m !== "number") return null;
  const d = data.daily || {};
  const num = (arr, i) => Array.isArray(arr) && typeof arr[i] === "number" ? arr[i] : null;
  return { name, temp: data.current.temperature_2m, code: data.current.weather_code,
    lo: num(d.temperature_2m_min, 0), hi: num(d.temperature_2m_max, 0),
    tomorrowLo: num(d.temperature_2m_min, 1), tomorrowHi: num(d.temperature_2m_max, 1),
    tomorrowCode: num(d.weather_code, 1) };
}
// 多城市行模型（纯函数）：每城一行同时显示；单城无数据只标记该行失败，不影响其他城市
function weatherCityRows(cities, items) {
  const byName = new Map((items || []).map((i) => [i.name, i]));
  return (cities || []).map((c) => {
    const i = byName.get(c.name);
    const ok = !!i && typeof i.temp === "number";
    const [icon, desc] = ok ? WEATHER_DESC(i.code) : ["🌡️", "未获取"];
    const range = (lo, hi) => lo != null && hi != null ? `${Math.round(lo)}~${Math.round(hi)}°` : "";
    const todayRange = ok ? range(i.lo, i.hi) : "";
    const tomorrowRange = ok ? range(i.tomorrowLo, i.tomorrowHi) : "";
    return { name: c.name, ok, icon, desc, temp: ok ? Math.round(i.temp) : null,
      forecast: [todayRange && `今日 ${todayRange}`, tomorrowRange && `明 ${tomorrowRange}`]
        .filter(Boolean).join(" · ") };
  });
}
// 多城市天气：settings.weather_cities_v1 存 [{name,lat,lon}]；旧单城市 weather_city/lat/lon
// 在新键不存在时迁移为列表第一项（新键存在哪怕为空数组也不再迁移，用户删光就是删光）。
const WEATHER_CITIES_MAX = 8;
function sanitizeWeatherCity(c) {
  if (!c || typeof c !== "object") return null;
  const name = String(c.name || "").trim().slice(0, 40);
  const lat = Number(c.lat), lon = Number(c.lon);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { name, lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000 };
}
function sanitizeWeatherCities(raw, legacy) {
  const src = Array.isArray(raw) ? raw : (legacy ? [legacy] : []);
  const out = [], seen = new Set();
  for (const c of src) {
    const v = sanitizeWeatherCity(c);
    if (!v) continue;
    const key = `${v.name}|${v.lat}|${v.lon}`;
    if (seen.has(key)) continue;
    seen.add(key); out.push(v);
    if (out.length >= WEATHER_CITIES_MAX) break;
  }
  return out;
}
function addWeatherCity(list, city) {
  const v = sanitizeWeatherCity(city);
  if (!v) return { list, error: "该城市数据不合法，换一个试试" };
  if (list.some((c) => c.name === v.name && c.lat === v.lat && c.lon === v.lon))
    return { list, error: "该城市已在列表中" };
  if (list.length >= WEATHER_CITIES_MAX) return { list, error: `最多 ${WEATHER_CITIES_MAX} 个城市` };
  return { list: [...list, v], error: "" };
}
function removeWeatherCity(list, index) {
  return list.filter((_, i) => i !== index);
}
// Open-Meteo 地名搜索响应解析（纯函数）：只保留坐标合法的结果，坐标仅内部存储不展示输入
function parseGeocodingResults(data) {
  const results = Array.isArray(data?.results) ? data.results : [];
  const out = [];
  for (const r of results) {
    const v = sanitizeWeatherCity({ name: r?.name, lat: r?.latitude, lon: r?.longitude });
    if (!v) continue;
    const label = [v.name, r.admin1, r.country].filter(Boolean).join(" · ");
    out.push({ ...v, label });
    if (out.length >= 5) break;
  }
  return out;
}
// 地名搜索（设置多城市与自定义天气卡共用）：只在用户点搜索时请求
async function searchGeocoding(name) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=${uiLang === "en" ? "en" : "zh"}&format=json`;
  try {
    const r = await fetch(url);
    if (!r.ok) return { results: [], error: "城市搜索失败，请检查网络后重试" };
    return { results: parseGeocodingResults(await r.json()), error: "" };
  } catch (_) {
    return { results: [], error: "城市搜索失败，请检查网络后重试" };
  }
}
let weatherCities = null;
let weatherCacheMem = undefined; // undefined=未加载；刷新/删城时失效
async function loadWeatherCities() {
  if (weatherCities !== null) return weatherCities; // 内存缓存，设置页增删走 save 同步
  let raw = null;
  try { raw = await getSetting("weather_cities_v1"); } catch (_) {}
  if (raw != null) {
    try { weatherCities = sanitizeWeatherCities(JSON.parse(raw)); }
    catch (_) { weatherCities = []; }
    return weatherCities;
  }
  let legacy = { name: "上海", lat: 31.2304, lon: 121.4737 };
  try {
    legacy = { name: (await getSetting("weather_city")) || "上海",
      lat: parseFloat(await getSetting("weather_lat")) || 31.2304,
      lon: parseFloat(await getSetting("weather_lon")) || 121.4737 };
  } catch (_) {}
  weatherCities = sanitizeWeatherCities(null, legacy);
  await saveWeatherCities(); // 迁移落盘，旧键保留兼容
  return weatherCities;
}
async function saveWeatherCities() {
  weatherCacheMem = undefined;
  try {
    await setSettingJson("weather_cities_v1", weatherCities);
    const first = weatherCities[0]; // 同步旧单城市键，降级旧版不丢
    if (first) {
      await setSetting("weather_city", first.name);
      await setSetting("weather_lat", String(first.lat));
      await setSetting("weather_lon", String(first.lon));
    }
  } catch (_) {}
}
async function loadWeatherCache() {
  if (weatherCacheMem !== undefined) return weatherCacheMem;
  try {
    const v2 = await getSettingJson("weather_cache_v2", null);
    if (v2 && Array.isArray(v2.items)) return weatherCacheMem = v2;
    const old = await getSettingJson("weather_cache", null);
    if (old && typeof old.temp === "number" && weatherCities?.[0])
      return weatherCacheMem = { at: old.at || "", items: [{ name: weatherCities[0].name, temp: old.temp, code: old.code }] };
  } catch (_) {}
  return weatherCacheMem = null;
}
async function renderWeatherCard() {
  const body = cardBody("weather");
  if (!body) return;
  const now = new Date();
  const week = (uiLang === "en"
    ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"])[now.getDay()];
  await loadWeatherCities();
  const cache = await loadWeatherCache();
  const rows = weatherCityRows(weatherCities, cache?.items || []);
  body.innerHTML = trHtml(`
    <div class="weather-head">
      <div><span class="weather-date">${uiLang === "en"
        ? `${now.getMonth() + 1}/${now.getDate()}`
        : `${now.getMonth() + 1}月${now.getDate()}日`}</span>
      <span class="weather-sub">${week} · ${lunarText(now)}</span></div>
      <button class="weather-refresh" id="weather-refresh" title="刷新全部城市天气">↻ 刷新</button>
    </div>
    ${rows.length ? `<ul class="weather-cities card-scroll">${rows.map((r, i) => `
      <li class="weather-row" title="${esc(r.name)}">
        <span class="wc-icon">${r.icon}</span>
        <span class="wc-main"><span class="wc-name" title="${esc(r.name)}">${esc(r.name)}</span>
        <span class="wc-desc">${r.desc}${r.forecast ? ` · ${r.forecast}` : ""}</span></span>
        ${r.ok ? `<span class="wc-temp">${r.temp}°C</span>`
          : `<button class="wc-retry" data-weather-retry="${i}" title="只重试${esc(r.name)}">重试</button>`}
      </li>`).join("")}</ul>`
    : '<p class="empty weather-empty">未设置城市，去设置里搜索添加</p>'}
    <div class="weather-updated sub">${cache?.at ? `${relTime(cache.at)}更新 · ${rows.length} 个城市同时显示` : "点刷新获取各城市天气"}</div>`);
  $("#weather-refresh").addEventListener("click", () => guard(() => refreshWeather()));
  body.querySelectorAll("[data-weather-retry]").forEach((b) =>
    b.addEventListener("click", () => guard(() => refreshWeather(Number(b.dataset.weatherRetry)))));
}
async function fetchCityWeather(c) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}` +
    `&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code&forecast_days=2&timezone=auto`;
  for (let i = 0; i < 2; i++) { // 每城有限重试 1 次，单城失败不拖垮全卡
    try {
      const r = await fetch(url);
      if (r.ok) {
        const item = parseCityForecast(await r.json(), c.name);
        if (item) return item;
      }
    } catch (_) {}
  }
  return null;
}
async function refreshWeather(onlyIndex = null) {
  await loadWeatherCities();
  if (!weatherCities.length) { toast("先在设置里添加天气城市"); return; }
  const targets = onlyIndex == null ? weatherCities
    : weatherCities[onlyIndex] ? [weatherCities[onlyIndex]] : [];
  if (!targets.length) return;
  const old = await loadWeatherCache();
  const merged = new Map((old?.items || [])
    .filter((i) => weatherCities.some((c) => c.name === i.name)).map((i) => [i.name, i]));
  const fetched = await Promise.all(targets.map(fetchCityWeather));
  let okCount = 0;
  fetched.forEach((item) => { if (item) { merged.set(item.name, item); okCount++; } });
  if (!okCount) {
    toast(onlyIndex == null ? "天气获取失败，稍后再试" : `${targets[0].name}天气获取失败，稍后再试`);
    renderWeatherCard(); return;
  }
  const cache = { at: fmt(new Date()) + " " + pad(new Date().getHours()) + ":" + pad(new Date().getMinutes()) + ":00",
    items: weatherCities.map((c) => merged.get(c.name)).filter((i) => i && typeof i.temp === "number") };
  weatherCacheMem = cache;
  try { await setSettingJson("weather_cache_v2", cache); } catch (_) {}
  toast(onlyIndex == null ? `已更新 ${okCount}/${weatherCities.length} 个城市天气`
    : `${targets[0].name}天气已更新`);
  renderWeatherCard();
}

function bindTaskCheckboxes(root, reload) {
  root.querySelectorAll("[data-task-done]").forEach((cb) =>
    cb.addEventListener("change", () => guard(async () => {
      const id = Number(cb.dataset.taskDone);
      if (cb.checked) // 直接完成，无工时流程；自动关联记录供导出
        await invoke("complete_task", { id, date: today(), withRecord: true, project: "", hours: null });
      else
        await invoke("set_task_done", { id, done: false });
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
  if (profileAvatarData.length > 160_000) { // 旧版原图头像一次性缩小迁移，数据不丢
    try {
      const blob = await (await fetch(profileAvatarData)).blob();
      const small = await downsampleAvatar(blob);
      if (small.length < profileAvatarData.length) {
        profileAvatarData = small; p.avatar = small;
        await invoke("set_profile", { profile: p });
      }
    } catch (_) { /* 缩小失败保留原头像 */ }
  }
  avatarHtml($("#profile-avatar"), p);
  $("#profile-name-view").textContent = p.name || tr("未设置姓名");
  $("#profile-title-view").textContent = p.title || "";
  $("#profile-email-view").textContent = p.email || "";
  $("#profile-bio-view").textContent = p.bio || "";
  const form = $("#profile-form");
  form.elements.name.value = p.name || "";
  form.elements.title.value = p.title || "";
  form.elements.email.value = p.email || "";
  form.elements.bio.value = p.bio || "";
}
const AVATAR_MAX_EDGE = 256; // 头像只显示 84px，下采样到 256 足够清晰，避免原图常驻解码
async function downsampleAvatar(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (_) { bmp = await createImageBitmap(file); }
  const scale = Math.min(1, AVATAR_MAX_EDGE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas.toDataURL("image/jpeg", 0.85);
}
$("#profile-form").elements.avatar_file.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) { toast("头像图片太大了，请选 8MB 以内的"); e.target.value = ""; return; }
  guard(async () => {
    profileAvatarData = await downsampleAvatar(file);
    avatarHtml($("#profile-avatar"), { avatar: profileAvatarData, name: "" });
    toast("头像已选择，点保存生效");
  });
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
  const dueInput = $("#task-form").elements.due_date;
  if (!dueInput.value) dueInput.value = today(); // 添加任务默认今天，不选也按今天
  const f = $("#task-filter").value;
  // 自定义卡与任务列表并行拉取
  const [, p] = await Promise.all([
    loadCustomCards(), // 关联便签下拉/失效判断需要最新卡片列表
    invoke("list_tasks", {
      done: f === "" ? null : f === "1",
      query: $("#task-query").value, page: taskPage, pageSize: 20,
    }),
  ]);
  syncTaskFormLinkFields();
  $("#task-list").innerHTML = trHtml(p.items.map((t) => `<li data-task-row="${t.id}">
    <input type="checkbox" data-task-done="${t.id}" ${t.done ? "checked" : ""}>
    <span class="grow ${t.done ? "done-text" : ""}">${esc(t.title)}
      ${t.notes ? `<span class="sub">— ${esc(t.notes)}</span>` : ""} ${taskLinkChip(t)}</span>
    ${priTag(t.priority)}${t.due_date ? `<span class="sub">日期 ${esc(t.due_date)}</span>` : '<span class="sub">无日期</span>'}
    <button class="ghost" data-task-edit="${t.id}" title="编辑任务/日期/关联">✎ 编辑</button>
    <button class="danger" data-task-del="${t.id}">删除</button></li>`).join("")
    || '<li class="empty">暂无任务</li>');
  $("#task-list").querySelectorAll("[data-task-link-open]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      const t = p.items.find((x) => x.id === Number(b.dataset.taskLinkOpen));
      if (t) await openTaskLink(t);
    })));
  $("#task-list").querySelectorAll("[data-task-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const t = p.items.find((x) => x.id === Number(b.dataset.taskEdit));
      if (t) toggleTaskEdit(b.closest("[data-task-row]"), t, loadTasks);
    }));
  const pages = Math.max(1, Math.ceil(p.total / p.page_size));
  $("#task-info").textContent = uiLang === "en"
    ? `Page ${p.page} / ${pages}, ${p.total} total`
    : `第 ${p.page} / ${pages} 页，共 ${p.total} 条`;
  bindTaskCheckboxes($("#task-list"), loadTasks);
  $("#task-list").querySelectorAll("[data-task-del]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      await invoke("delete_task", { id: Number(b.dataset.taskDel) }); loadTasks();
    })));
}
function syncTaskFormLinkFields() {
  const form = $("#task-form");
  if (!form) return;
  syncLinkFields(form);
  const noteSel = form.elements.link_target_note;
  const notes = customCards.filter((c) => c.kind === "note");
  const cur = noteSel.value;
  noteSel.innerHTML = trHtml('<option value="">选择便签卡…</option>' +
    notes.map((c) => `<option value="${c.id}">📝 ${esc(c.title)}</option>`).join(""));
  noteSel.value = [...noteSel.options].some((o) => o.value === cur) ? cur : "";
}
$("#task-form").elements.link_kind.addEventListener("change", syncTaskFormLinkFields);
$("#task-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const v = readTaskLink(fd); // 关联可选：不选直接保存
  if (v.error) { toast(v.error); return; }
  guard(async () => {
    await invoke("add_task", {
      title: fd.get("title"), notes: fd.get("notes") || "",
      priority: Number(fd.get("priority")), dueDate: fd.get("due_date") || null,
      linkKind: v.kind, linkTarget: v.target,
    });
    e.target.reset(); syncTaskFormLinkFields();
    taskPage = 1; loadTasks(); toast("任务已添加");
  });
});
$("#task-filter").addEventListener("change", () => { taskPage = 1; guard(loadTasks); });
let taskQueryTimer = null;
$("#task-query").addEventListener("input", () => { // 输入防抖，避免每键一次 IPC+查询
  taskPage = 1;
  clearTimeout(taskQueryTimer);
  taskQueryTimer = setTimeout(() => guard(loadTasks), 150);
});
$("#task-prev").addEventListener("click", () => { if (taskPage > 1) { taskPage--; guard(loadTasks); } });
$("#task-next").addEventListener("click", () => { taskPage++; guard(loadTasks); });
loaders.tasks = loadTasks;

// ---------- 导出工作记录（自选日期区间/状态/项目筛选导出） ----------
// 快捷区间（纯函数）：today=今天，week=本周一至周日，month=本月首末日
function rangePreset(preset, todayStr) {
  const d = new Date(todayStr + "T00:00:00");
  if (preset === "week") {
    const monday = addDays(todayStr, -((d.getDay() + 6) % 7));
    return { start: monday, end: addDays(monday, 6) };
  }
  if (preset === "month") {
    const first = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
    const last = fmt(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    return { start: first, end: last };
  }
  return { start: todayStr, end: todayStr };
}
let rangeMarkdown = "";
function rangeParams() {
  return {
    start: $("#range-start").value, end: $("#range-end").value,
    status: $("#range-status").value, project: $("#range-project").value,
    lang: uiLang,
  };
}
async function loadRange() {
  if (!$("#range-start").value) {
    const w = rangePreset("week", today());
    $("#range-start").value = w.start;
    $("#range-end").value = w.end;
  }
  // 项目下拉与区间报告并行拉取
  const [projects, r] = await Promise.all([
    invoke("list_projects").catch(() => []),
    invoke("range_report", rangeParams()),
  ]);
  try {
    const sel = $("#range-project");
    const cur = sel.value;
    sel.innerHTML = trHtml('<option value="">全部项目</option><option value="__none__">未分类</option>' +
      projects.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join(""));
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
  } catch (_) {}
  rangeMarkdown = r.markdown;
  $("#range-summary").textContent = uiLang === "en"
    ? `${r.start} ~ ${r.end} · ${r.record_count} records (done ${r.done_count} / in progress ${r.doing_count})` +
      ` · ${r.pending_task_count} pending tasks · ${r.total_hours.toFixed(1)} hours total`
    : `${r.start} ~ ${r.end} · 记录 ${r.record_count} 条（已完成 ${r.done_count} / 进行中 ${r.doing_count}）` +
      ` · 未完成任务 ${r.pending_task_count} 条 · 共 ${r.total_hours.toFixed(1)} 小时`;
  $("#range-list").innerHTML = trHtml(r.entries.map((e) => `<li>
    <span class="sub">${esc(e.date)}</span>
    <span class="tag">${e.project ? esc(e.project) : tr("未分类")}</span>
    <span class="grow">${esc(e.title)}</span>
    <span class="sub">${e.hours == null ? "任务" : e.hours + "h"} · ${
      e.status === "done" ? "已完成" : e.status === "doing" ? "进行中" : "未完成"}</span></li>`).join("")
    || '<li class="empty">该区间暂无符合条件的工作记录</li>');
  $("#range-md").textContent = r.markdown;
}
document.querySelectorAll("[data-range-preset]").forEach((b) =>
  b.addEventListener("click", () => {
    const r = rangePreset(b.dataset.rangePreset, today());
    $("#range-start").value = r.start;
    $("#range-end").value = r.end;
    guard(loadRange);
  }));
$("#range-generate").addEventListener("click", () => guard(loadRange));
$("#range-status").addEventListener("change", () => guard(loadRange));
$("#range-project").addEventListener("change", () => guard(loadRange));
$("#range-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(rangeMarkdown); toast("工作记录已复制"); }
  catch (_) { toast("复制失败，请手动选中文本"); }
});
$("#range-export").addEventListener("click", () => guard(async () => {
  const path = await invoke("export_range", rangeParams());
  toast("已导出：" + path);
}));
loaders.range = loadRange;

// ---------- 设置 ----------
function renderWeatherCityList() {
  const ul = $("#weather-city-list");
  if (!ul) return;
  ul.innerHTML = trHtml((weatherCities || []).map((c, i) => `<li>
    <span class="grow" title="${esc(c.name)}">${esc(c.name)}</span>
    <span class="sub">${uiLang === "en" ? `Row ${i + 1}` : `第 ${i + 1} 行`}</span>
    <button type="button" class="ghost" data-weather-del="${i}" aria-label="删除${esc(c.name)}">删除</button></li>`).join("")
    || '<li class="empty">还没有城市，在下面搜索添加</li>');
  ul.querySelectorAll("[data-weather-del]").forEach((b) =>
    b.addEventListener("click", () => guard(async () => {
      weatherCities = removeWeatherCity(weatherCities, Number(b.dataset.weatherDel));
      await saveWeatherCities(); renderWeatherCityList(); renderWeatherCard(); toast("城市已删除");
    })));
}
async function loadSettings() {
  try {
    const [dbPath] = await Promise.all([
      invoke("db_path"), loadWeatherCities(), loadCardStyle(),
    ]);
    $("#db-path").textContent = dbPath;
    const langSel = $("#ui-language");
    if (langSel) langSel.value = uiLang;
    renderWeatherCityList();
    $("#global-opacity").value = transparencyOf(cardStyle.globalOpacity);
    $("#global-opacity-value").textContent = $("#global-opacity").value + "%";
    paintOpacityPreview($("#global-opacity-preview"), cardStyle.globalOpacity);
  } catch (_) {}
}
$("#weather-form").addEventListener("submit", (e) => {
  e.preventDefault();
  guard(async () => {
    const name = e.target.elements.city.value.trim();
    const ul = $("#weather-search-results");
    if (!name) { toast("先输入城市名再搜索"); return; }
    ul.innerHTML = trHtml('<li class="empty">正在搜索…</li>');
    const { results, error } = await searchGeocoding(name);
    if (error) {
      ul.innerHTML = trHtml(`<li class="empty">${esc(tr(error))}</li>`);
      toast(error);
      return;
    }
    if (!results.length) {
      ul.innerHTML = trHtml('<li class="empty">没搜到这个城市，换个名称试试</li>');
      toast("没搜到这个城市，换个名称试试");
      return;
    }
    ul.innerHTML = trHtml(results.map((r, i) => `<li>
      <span class="grow">${esc(r.label)}</span>
      <button type="button" class="ghost" data-weather-pick="${i}">添加</button></li>`).join(""));
    ul.querySelectorAll("[data-weather-pick]").forEach((b) =>
      b.addEventListener("click", () => guard(async () => {
        await loadWeatherCities();
        const r = addWeatherCity(weatherCities, results[Number(b.dataset.weatherPick)]);
        if (r.error) { toast(r.error); return; }
        weatherCities = r.list;
        await saveWeatherCities(); renderWeatherCityList();
        e.target.reset(); ul.innerHTML = trHtml("");
        renderWeatherCard(); toast("城市已添加，回首页点刷新");
      })));
  });
});
loaders.settings = loadSettings;
$("#ui-language")?.addEventListener("change", (e) => guard(async () => {
  await setLanguage(e.target.value);
  toast("界面语言已保存");
}));
$("#global-opacity")?.addEventListener("input", (e) => {
  cardStyle.globalOpacity = opacityOfTransparency(e.target.value);
  $("#global-opacity-value").textContent = e.target.value + "%";
  applyGlobalOpacity(); // 实时预览，松手保存
  paintOpacityPreview($("#global-opacity-preview"), cardStyle.globalOpacity);
});
$("#global-opacity")?.addEventListener("change", () => guard(async () => {
  const saved = await saveCardStyle();
  toast(saved ? "全局透明度已保存" : "透明度已应用，但保存失败（重启后恢复）");
}));

// ---------- 启动 ----------
captureStaticI18n();
window.addEventListener("DOMContentLoaded", async () => {
  await Promise.all([loadLanguage(), loadBackground()]);
  showView("home");
});

// ---------- 背景图 ----------
let currentBgObjectUrl = ""; let currentBgDisplayUrl = ""; // 背景图 Blob URL：CSS 与预览共用同一份解码，不再常驻多 MB dataUrl 字符串
async function bgDisplayUrl(dataUrl) {
  if (!dataUrl) return "";
  if (!dataUrl.startsWith("data:")) return dataUrl;
  try {
    const blob = await (await fetch(dataUrl)).blob();
    return URL.createObjectURL(blob);
  } catch (_) { return dataUrl; } // 转换失败回退原 dataUrl，功能不丢
}
async function applyBackground(dataUrl) {
  const body = document.body;
  const url = await bgDisplayUrl(dataUrl);
  if (currentBgObjectUrl && currentBgObjectUrl !== url) URL.revokeObjectURL(currentBgObjectUrl);
  currentBgObjectUrl = url.startsWith("blob:") ? url : "";
  currentBgDisplayUrl = url;
  if (url) {
    body.classList.add("has-bg");
    // 不用 background 简写：WKWebView 对多层简写里 position/size/attachment 的解析不可靠，
    // 曾导致背景图不缩放不居中。逐项设置，cover 按比例铺满裁切、center 居中，窗口缩放自动适配。
    body.style.backgroundImage =
      `linear-gradient(rgba(232,242,253,.18),rgba(232,242,253,.18)), url("${url}")`;
    body.style.backgroundSize = "cover, cover";
    body.style.backgroundPosition = "center center, center center";
    body.style.backgroundRepeat = "no-repeat, no-repeat";
    body.style.backgroundAttachment = "fixed, fixed";
  } else {
    body.classList.remove("has-bg");
    body.style.backgroundImage = body.style.backgroundSize = body.style.backgroundPosition =
      body.style.backgroundRepeat = body.style.backgroundAttachment = "";
  }
  syncBgPreview();
}
// 预览图只在设置页可见时挂载（与背景共用 Blob URL 同一份解码），离开设置页释放
function syncBgPreview() {
  const prev = $("#bg-preview");
  if (!prev) return;
  const show = currentView === "settings" && !!currentBgDisplayUrl;
  const src = show ? currentBgDisplayUrl : "";
  if (prev.getAttribute("src") !== src) prev.src = src;
  prev.style.display = show ? "block" : "none";
}
async function loadBackground() {
  try { applyBackground(await getSetting("bg_image")); } catch (_) {}
}
const BG_MAX_EDGE = 2560; // 最长边上限，提高清晰度（旧 1920）
const BG_QUALITY = 0.92; // JPEG 质量（旧 0.82）
const BG_MAX_DATAURL = 4_500_000; // settings 存储上限约 4.5M 字符，超限自适应降质/缩放
function bgScale(w, h, edge) { return Math.min(1, edge / Math.max(w, h)); }
async function handleBgFile(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { toast("图片太大了，请选 20MB 以内的"); return; }
  // 按 EXIF 方向解码，竖拍照片不会横躺/偏移；不支持该选项的环境回退默认解码
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (_) { bmp = await createImageBitmap(file); }
  // 优先 2560/0.92 保清晰；超存储上限才逐级降质、再降边长，并明确告知
  let dataUrl = "", reduced = false;
  for (const edge of [BG_MAX_EDGE, 2240, 1920]) {
    const scale = bgScale(bmp.width, bmp.height, edge);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    for (const q of [BG_QUALITY, 0.88, 0.84, 0.8]) {
      dataUrl = canvas.toDataURL("image/jpeg", q);
      if (dataUrl.length <= BG_MAX_DATAURL) { reduced = edge !== BG_MAX_EDGE || q !== BG_QUALITY; break; }
    }
    if (dataUrl.length <= BG_MAX_DATAURL) break;
  }
  bmp.close?.(); // 释放原图解码位图，不等 GC
  if (dataUrl.length > BG_MAX_DATAURL) { toast("压缩后仍过大，换一张图试试"); return; }
  await setSetting("bg_image", dataUrl);
  applyBackground(dataUrl); // 直接替换旧图并预览
  toast(reduced ? "背景图已更换（图片较大，已自适应压缩）" : "背景图已更换");
}
for (const id of ["bg-file", "bg-file-home"])
  $("#" + id)?.addEventListener("change", (e) => guard(async () => {
    const file = e.target.files[0];
    e.target.value = ""; // 清空以便再次选同一张图也能触发 change
    await handleBgFile(file);
  }));
$("#bg-change-btn")?.addEventListener("click", () => $("#bg-file-home")?.click());
$("#bg-remove")?.addEventListener("click", () => guard(async () => {
  await setSetting("bg_image", "");
  applyBackground("");
  toast("已恢复默认背景");
}));
