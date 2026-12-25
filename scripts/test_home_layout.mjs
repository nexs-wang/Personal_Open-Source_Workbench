// 回归测试：删卡后布局清理 + 跨栏布局恢复（纯逻辑模拟，与 app.js loadHomeLayout 同规则）
import assert from "node:assert";
const HOME_COLS = { left:["quick-actions","storage"], mid:["tasks","calendar","recent"], right:["weather","quick-entry"] };
function buildLayout(saved, customCards) {
  const builtin = Object.values(HOME_COLS).flat();
  const allIds = new Set([...builtin, ...customCards.map(c=>"custom-"+c.id)]);
  const layout = {left:[],mid:[],right:[]}; const placed = new Set();
  for (const col of Object.keys(HOME_COLS))
    for (const id of (Array.isArray(saved[col])?saved[col]:[]))
      if (allIds.has(id) && !placed.has(id)) { layout[col].push(id); placed.add(id); }
  for (const [col,ids] of Object.entries(HOME_COLS))
    for (const id of ids) if (!placed.has(id)) { layout[col].push(id); placed.add(id); }
  for (const c of customCards) { const id="custom-"+c.id;
    if (!placed.has(id)) { layout[c.col].push(id); placed.add(id); } }
  return layout;
}
// 跨栏保存后重启恢复：任务卡拖到右栏、自定义卡在中栏
let layout = buildLayout({left:["storage"],mid:["custom-1"],right:["tasks","weather"]},
  [{id:1,col:"left"}]);
assert.ok(layout.right.includes("tasks")); assert.ok(layout.mid.includes("custom-1"));
// 删卡后残留引用被清理，不报错
layout = buildLayout({left:["custom-99","quick-actions"],mid:[],right:[]}, []);
assert.ok(!layout.left.includes("custom-99")); assert.ok(layout.left.includes("quick-actions"));
// 删卡流程顺序：必须先 loadHomeLayout 再 render（旧 bug: homeLayout=null 直接 render 抛错）
let homeLayout = null;
assert.throws(() => { for (const col of Object.keys(HOME_COLS)) homeLayout[col]; });
homeLayout = buildLayout({}, []); // 修复后顺序
for (const col of Object.keys(HOME_COLS)) assert.ok(Array.isArray(homeLayout[col]));
console.log("home layout regression tests passed");
