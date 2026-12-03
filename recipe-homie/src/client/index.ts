/**
 * Browser half. Normal ES TypeScript module: tsdown compiles it (format cjs,
 * platform browser, react left external) and re-wraps the body into the
 * classic-script shape DSH requires — `window.__ModuleLoader__.load({ id,
 * factory: (require) => ... })` with a module/exports shim. React therefore
 * stays a runtime `require("react")` resolved by the host shell; nothing else
 * from node_modules is imported.
 *
 * Seven keyed tool views plus the right-sidebar tab. Each view reads only the
 * persisted result metadata that the host's `output.presentationMeta` produced
 * — no fetch, no parsing of the model-visible text. Malformed or missing
 * metadata renders a generic row, so a replay from an older session never
 * breaks. The presentationMeta card shapes are a frozen contract.
 */
import React from "react";

/** createElement is kept loose on purpose: props are untyped host data. */
const h: (...args: any[]) => any = React.createElement;

const T = {
  zh: {
    ingredients: "用料",
    steps: "做法",
    notes: "附注",
    minutes: "分钟",
    servings: "人份",
    protein: "蛋白",
    kcal: "kcal",
    perPerson: "/人",
    source: "出处",
    variants: "其他版本",
    allergens: "注意",
    matched: "命中",
    blocked: "道按忌口过滤",
    shopping: "采购清单",
    buyOnce: "一次买够",
    pantry: "家里常备（按用量备）",
    other: "其他调料（没有的再买）",
    dry: "粮油干货",
    selfMade: "自家熬",
    keep: "蛋奶/豆制品",
    menu: "菜单",
    shuffleHint: "再摇一次",
    fallback: "或者不做",
    want: "你念叨过",
    recent: "天前做过",
    generic: "结果",
    empty: "没有可显示的结构化结果，展开原始输出。",
    day: "第",
    dayEnd: "天",
    pick: "挑一道",
    kinds: "样主辅料",
    veg: "素",
    pin: "钉到侧栏",
    boardEmptyTitle: "还没有结果",
    boardEmpty: "对话里一出结果（菜单、这桌、推荐、菜卡）就会出现在这里。",
    boardRecipes: "最近取的菜",
    boardHint: "摇一桌",
    panelTitle: "菜谱台",
    panelBack: "← 返回会话",
    panelHome: "首页",
    panelFind: "找菜",
    panelPlan: "排计划",
    panelSearchPlaceholder: "食材、菜名、技法…",
    panelGo: "搜",
    panelBusy: "处理中…",
    panelRetry: "重试",
    panelOffline: "连不上菜谱台的数据接口",
    panelEmpty: "还没有结果",
    panelEmptyHint: "搜一道菜，或者摇一桌。",
    panelDays: "天数",
    panelEnergy: "精力",
    panelTired: "累",
    panelNormal: "正常",
    panelGood: "有劲",
    panelGenerate: "排菜单",
    panelShuffle: "摇一桌",
    panelRecommend: "挑三道",
    panelDetailBack: "← 回结果",
    panelProfile: "画像",
    panelLibrary: "库存",
    panelWants: "想吃的",
    panelLeftovers: "冰箱剩料",
    panelSaved: "已保存，下次打开还在",
    panelLoading: "加载中…",
    panelFast: "快",
    panelLearn: "学",
    panelAny: "都行",
    panelPeople: "人",
    panelLibCount: "道",
    panelSampleWarn: "示例语料（不是全库）",
    panelNoAllergy: "没有过敏忌口",
    panelFound: "命中",
    panelBlocked: "道按忌口挡下",
    lessonDo: "做",
    lessonWhy: "为什么",
    lessonSignal: "怎么判断好了",
    lessonWatch: "注意",
    lessonAsk: "跟我说一句",
    lessonPrep: "先备料",
    lessonStep: "第",
    lessonOf: "/",
    lessonDone: "这一课收尾",
    lessonAdvice: "补救",
  },
  en: {
    ingredients: "Ingredients",
    steps: "Method",
    notes: "Notes",
    minutes: "min",
    servings: "servings",
    protein: "protein",
    kcal: "kcal",
    perPerson: "/person",
    source: "Source",
    variants: "Other versions",
    allergens: "Careful",
    matched: "matched",
    blocked: "filtered by your restrictions",
    shopping: "Shopping list",
    buyOnce: "Buy once",
    pantry: "Pantry (by usage)",
    other: "Other seasonings",
    dry: "Dry goods",
    selfMade: "Make at home",
    keep: "Dairy / tofu",
    menu: "Menu",
    shuffleHint: "Reroll",
    fallback: "or skip cooking",
    want: "you asked for this",
    recent: "days ago",
    generic: "Result",
    empty: "No structured result; expand the raw output.",
    day: "Day ",
    dayEnd: "",
    pick: "Pick one",
    kinds: " kinds",
    veg: "veg",
    pin: "Pin to sidebar",
    boardEmptyTitle: "Nothing here yet",
    boardEmpty: "Menus, tables, picks and recipe cards appear here as soon as the conversation produces one.",
    boardRecipes: "Recent recipes",
    boardHint: "Table",
    panelTitle: "Recipe desk",
    panelBack: "← Back to chat",
    panelHome: "Home",
    panelFind: "Find",
    panelPlan: "Plan",
    panelSearchPlaceholder: "Ingredient, dish, method…",
    panelGo: "Go",
    panelBusy: "Working…",
    panelRetry: "Retry",
    panelOffline: "Cannot reach the recipe desk API",
    panelEmpty: "Nothing yet",
    panelEmptyHint: "Search a dish, or roll a table.",
    panelDays: "Days",
    panelEnergy: "Energy",
    panelTired: "Tired",
    panelNormal: "Normal",
    panelGood: "Good",
    panelGenerate: "Plan",
    panelShuffle: "Roll",
    panelRecommend: "Pick 3",
    panelDetailBack: "← Back",
    panelProfile: "Profile",
    panelLibrary: "Library",
    panelWants: "Wanted",
    panelLeftovers: "Leftovers",
    panelSaved: "Saved for next time",
    panelLoading: "Loading…",
    panelFast: "Fast",
    panelLearn: "Learn",
    panelAny: "Any",
    panelPeople: "people",
    panelLibCount: "dishes",
    panelSampleWarn: "sample corpus (not the full library)",
    panelNoAllergy: "no allergies on file",
    panelFound: "found",
    panelBlocked: "filtered by your restrictions",
    lessonDo: "Do",
    lessonWhy: "Why",
    lessonSignal: "How to tell it's done",
    lessonWatch: "Watch out",
    lessonAsk: "Tell me one thing",
    lessonPrep: "Prep first",
    lessonStep: "Step ",
    lessonOf: "/",
    lessonDone: "Lesson wrapped",
    lessonAdvice: "Fix",
  },
};

/** 中英文案同形：键集合一致，值都是字符串。 */
type Strings = (typeof T)["zh"];

/** 一条结果卡的 presentationMeta。字段完全由宿主产出，这里只做防御性读取。 */
type Meta = Record<string, any>;

/** 右侧栏「菜谱」页签从会话日志派生出的只读快照。 */
type BoardState = {
  /** 本会话最近一张结构化结果卡（决定页签主视图）。 */
  latest: Meta | null;
  board: Meta | null;
  plan: Meta | null;
  recommend: Meta | null;
  shuffle: Meta | null;
  recipes: Meta[];
};

const C = {
  card: { border: "0.5px solid var(--dsw-alias-border-l4, rgba(127,127,127,0.28))", borderRadius: "var(--dsw-radius-md, 12px)", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "10px", background: "var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))" },
  head: { display: "flex", alignItems: "baseline", gap: "8px", flexWrap: "wrap" },
  title: { fontSize: "15px", fontWeight: 600, color: "var(--dsw-alias-label-primary, inherit)" },
  sub: { fontSize: "12px", color: "var(--dsw-alias-label-secondary, rgba(127,127,127,0.9))" },
  caption: { fontSize: "12px", color: "var(--dsw-alias-label-caption, rgba(127,127,127,0.8))" },
  chips: { display: "flex", gap: "6px", flexWrap: "wrap" },
  chip: { fontSize: "11px", padding: "1px 7px", borderRadius: "999px", border: "0.5px solid var(--dsw-alias-border-l4, rgba(127,127,127,0.28))", color: "var(--dsw-alias-label-secondary, inherit)" },
  warn: { fontSize: "11px", padding: "1px 7px", borderRadius: "999px", color: "#b54708", border: "0.5px solid #f79009" },
  section: { display: "flex", flexDirection: "column", gap: "6px" },
  label: { fontSize: "12px", fontWeight: 600, color: "var(--dsw-alias-label-secondary, inherit)" },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: "2px 14px", fontSize: "13px" },
  ing: { display: "flex", justifyContent: "space-between", gap: "8px", borderBottom: "0.5px dotted var(--dsw-alias-border-l3, rgba(127,127,127,0.22))", padding: "2px 0" },
  grams: { color: "var(--dsw-alias-label-caption, rgba(127,127,127,0.8))", fontSize: "12px" },
  ol: { margin: 0, paddingLeft: "18px", fontSize: "13px", lineHeight: 1.7 },
  prose: { margin: 0, fontSize: "13px", lineHeight: 1.7, color: "var(--dsw-alias-label-secondary, inherit)" },
  row: { display: "flex", gap: "10px", alignItems: "baseline", padding: "5px 0", borderTop: "0.5px solid var(--dsw-alias-border-l3, rgba(127,127,127,0.18))" },
  role: { fontSize: "11px", minWidth: "28px", color: "var(--dsw-alias-label-caption, rgba(127,127,127,0.8))" },
  day: { fontSize: "13px", fontWeight: 600, marginTop: "4px" },
  meal: { fontSize: "12px", color: "var(--dsw-alias-label-secondary, inherit)" },
  dish: { fontSize: "13px", lineHeight: 1.6 },
  dishSummary: { cursor: "pointer", fontSize: "13px", lineHeight: 1.6 },
  details: { fontSize: "13px" },
  summary: { cursor: "pointer", fontSize: "12px", fontWeight: 600, color: "var(--dsw-alias-label-secondary, inherit)" },
  pin: { fontSize: "11px", padding: "1px 8px", borderRadius: "999px", border: "0.5px solid var(--dsw-alias-border-l4, rgba(127,127,127,0.28))", background: "transparent", color: "var(--dsw-alias-label-secondary, inherit)", cursor: "pointer", font: "inherit" },
  board: { display: "flex", flexDirection: "column", gap: "10px", padding: "10px 12px", overflowY: "auto", height: "100%" },
};

// ───────── 侧栏样式表 ─────────
// 一段注入到 <head> 的样式，只在侧栏页签内用 class 生效（工具卡仍用上面的内联表）。
// 现代 web 做法：容器查询按「面板宽度」自适应（侧栏窄、停靠宽是两种形态），
// 焦点用 :focus-visible、滚动容器 overscroll-behavior: contain + scrollbar-gutter: stable。
const STYLE_ID = "dsh-recipe-homie-styles";
const CSS = `
.rh-scroll{container-type:inline-size;display:flex;flex-direction:column;gap:10px;block-size:100%;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;padding:12px}
.rh-stack{display:flex;flex-direction:column;gap:10px}
.rh-card{border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.28));border-radius:var(--dsw-radius-md,12px);padding:12px 14px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06))}
.rh-card h2,.rh-card h3{margin:0;font-size:15px;font-weight:650;color:var(--dsw-alias-label-primary,inherit);line-height:1.35}
.rh-card h3{font-size:14px}
.rh-sub{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary,rgba(127,127,127,.9))}
.rh-chips{display:flex;flex-wrap:wrap;gap:6px}
.rh-chip{font-size:11px;padding:1px 7px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.28));color:var(--dsw-alias-label-secondary,inherit)}
.rh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:2px 14px;font-size:13px}
@container (inline-size < 380px){.rh-grid{grid-template-columns:1fr 1fr}}
@container (inline-size < 300px){.rh-grid{grid-template-columns:1fr}}
.rh-ing{display:flex;justify-content:space-between;gap:8px;border-bottom:.5px dotted var(--dsw-alias-border-l3,rgba(127,127,127,.22));padding:2px 0}
.rh-ing b{font-weight:400}
.rh-ing span{font-size:12px;color:var(--dsw-alias-label-caption,rgba(127,127,127,.8));text-align:end}
.rh-label{font-size:12px;font-weight:650;color:var(--dsw-alias-label-secondary,inherit)}
.rh-days{display:flex;flex-direction:column;gap:10px}
.rh-day{border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.28));border-radius:var(--dsw-radius-md,12px);padding:10px 12px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06))}
.rh-day-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:14px;font-weight:650}
.rh-day-h span{font-size:12px;font-weight:400;color:var(--dsw-alias-label-caption,rgba(127,127,127,.8))}
.rh-meals{display:flex;flex-direction:column;gap:8px}
@container (inline-size > 560px){.rh-meals{display:grid;grid-template-columns:1fr 1fr;gap:10px}}
.rh-meal{display:flex;flex-direction:column;gap:4px;padding-block-start:6px;border-top:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.18))}
.rh-meal:first-child{border-top:0;padding-block-start:0}
.rh-meal-h{display:flex;justify-content:space-between;gap:8px;font-size:12px;font-weight:650;color:var(--dsw-alias-label-secondary,inherit)}
.rh-meal-h span{font-weight:400;color:var(--dsw-alias-label-caption,rgba(127,127,127,.8))}
.rh-dish{font-size:13px;line-height:1.55}
.rh-ol{margin:6px 0 0;padding-inline-start:18px;font-size:13px;line-height:1.7}
.rh-details>summary{display:flex;flex-direction:column;gap:1px;cursor:pointer}
.rh-details>summary:focus-visible{outline:2px solid var(--dsw-alias-accent-primary,#4a7d3f);outline-offset:2px;border-radius:4px}
.rh-meta{display:block;font-size:11.5px;color:var(--dsw-alias-label-caption,rgba(127,127,127,.8))}
.rh-omit{font-size:11.5px;color:#b54708}
.rh-note{font-size:12.5px;color:var(--dsw-alias-label-secondary,rgba(127,127,127,.9));line-height:1.65;margin:0}
.rh-list{display:flex;flex-direction:column;gap:4px}
.rh-shop-item{display:flex;justify-content:space-between;gap:10px;border-bottom:.5px dotted var(--dsw-alias-border-l3,rgba(127,127,127,.22));padding:2px 0;font-size:13px}
.rh-shop-item span{font-size:12px;color:var(--dsw-alias-label-caption,rgba(127,127,127,.8));text-align:end}
.rh-btn{font:inherit;font-size:11px;min-block-size:24px;min-inline-size:24px;padding:2px 9px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.28));background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}
.rh-btn:focus-visible{outline:2px solid var(--dsw-alias-accent-primary,#4a7d3f);outline-offset:2px}
.rh-details summary{cursor:pointer;font-size:12px;font-weight:650;color:var(--dsw-alias-label-secondary,inherit)}
.rh-details summary:focus-visible{outline:2px solid var(--dsw-alias-accent-primary,#4a7d3f);outline-offset:2px}
.rh-empty{display:flex;flex:1;flex-direction:column;gap:6px;align-items:center;justify-content:center;text-align:center;padding:24px 8px}
.rh-empty .rh-label{font-size:14px}

/* 左侧栏全局面板：容器查询按主区宽度自适应（窄=单列，宽=两列），
   不依赖视口单位，面板被拖宽/收窄都不重排宿主。 */
.rh-panel{display:flex;flex-direction:column;flex:1 1 auto;min-block-size:0;isolation:isolate}
.rh-panel-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-block-end:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.22));position:sticky;inset-block-start:0;z-index:1;background:var(--dsw-alias-bg-layer-1,inherit)}
.rh-panel-title{margin:0;font-size:15px;font-weight:650;color:var(--dsw-alias-label-primary,inherit)}
.rh-tabs{display:flex;gap:4px;margin-inline-start:auto}
.rh-tab{font:inherit;font-size:12px;min-block-size:28px;padding:2px 10px;border-radius:999px;border:.5px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}
.rh-tab[aria-pressed="true"]{border-color:var(--dsw-alias-border-l4,rgba(127,127,127,.28));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,inherit);font-weight:650}
.rh-tab:focus-visible,.rh-input:focus-visible,.rh-row:focus-visible{outline:2px solid var(--dsw-alias-accent-primary,#4a7d3f);outline-offset:2px}
.rh-panel-body{flex:1 1 auto;min-block-size:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;padding:12px;display:flex;flex-direction:column;gap:10px;container-type:inline-size}
.rh-status{margin:0;font-size:12px;color:var(--dsw-alias-label-caption,rgba(127,127,127,.8))}
.rh-err{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12.5px;color:#b54708;border:.5px solid #f79009;border-radius:var(--dsw-radius-md,12px);padding:8px 10px;background:rgba(247,144,9,.08)}
.rh-searchbar{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.rh-input{flex:1 1 12rem;min-block-size:32px;padding:4px 12px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.28));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:13px}
.rh-seg{display:flex;gap:4px}
.rh-rows{display:flex;flex-direction:column}
@container (inline-size > 620px){.rh-rows{display:grid;grid-template-columns:1fr 1fr;column-gap:18px;align-items:start}}
.rh-row{display:flex;flex-direction:column;gap:2px;width:100%;text-align:start;padding:8px 6px;border:0;border-block-start:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.18));background:transparent;color:inherit;font:inherit;cursor:pointer}
.rh-row:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06))}
.rh-row-t{font-size:13.5px;font-weight:600;line-height:1.4}
.rh-row-m{font-size:11.5px;color:var(--dsw-alias-label-caption,rgba(127,127,127,.8));line-height:1.5}
`;

/** 注入一次样式；测试环境没有 document 时静默跳过。 */
export function injectStyles(): void {
  try {
    if (typeof document === "undefined" || !document.head) return;
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = CSS;
    document.head.appendChild(el);
  } catch { /* 没有 DOM 就只影响观感，不影响数据 */ }
}

function lang(props: any): Strings {
  const l = props && props.locale ? String(props.locale) : "";
  return l.toLowerCase().startsWith("en") ? T.en : T.zh;
}

/** Result metadata is the only input; anything else is a generic row. */
function cardOf(props: any): Meta | null {
  const block = props && props.block;
  if (!block || props.phase !== "result") return null;
  const meta = block.meta;
  return meta && typeof meta === "object" && typeof meta.kind === "string" ? meta : null;
}

/** Text a card can show when the host gave it nothing structured. */
function rawText(block: any): string {
  const content = block && block.content;
  if (!Array.isArray(content)) return "";
  return content.map((item: any) => (item && item.type === "text" ? item.text : "")).filter(Boolean).join("\n");
}

export function Generic(props: any) {
  const t = lang(props);
  const block = props.block;
  const text = rawText(block) || (t.empty);
  return h("div", { style: C.card },
    h("div", { style: C.head },
      h("span", { style: C.title }, props.toolName || t.generic),
      h("span", { style: C.sub }, props.phase === "result" ? "" : "…")),
    h("pre", { style: { ...C.prose, whiteSpace: "pre-wrap", margin: 0 } }, text));
}

function Chip({ text, warn }: { text: any; warn?: any }) {
  return h("span", { style: warn ? C.warn : C.chip }, text);
}

function Ingredients({ items, t }: { items: any; t: Strings }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  // F1：原文没写量 / 版面把量丢了，卡片上如实说「原文未标」，不显示成空白
  const amountOf = (i: any) => i.amount
    || (i.amountMissing === "absent" ? "原文未写量" : i.amountMissing === "unparsed" ? "原文量未识别" : "");
  return h("section", { style: C.section },
    h("div", { style: C.label }, t.ingredients),
    h("div", { style: C.grid },
      items.map((i: any, n: number) => h("div", { key: n, style: C.ing },
        h("span", null, i.name),
        h("span", { style: C.grams }, [amountOf(i), i.grams ? `${i.grams}g` : ""].filter(Boolean).join(" · "))))));
}

function Steps({ items, t }: { items: any; t: Strings }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return h("section", { style: C.section },
    h("div", { style: C.label }, t.steps),
    h("ol", { style: C.ol }, items.map((s: any, n: number) => h("li", { key: n }, s))));
}

function PinButton({ onPin, t }: { onPin: any; t: Strings }) {
  return h("button", { type: "button", style: C.pin, onClick: () => { try { onPin(); } catch {} } }, t.pin);
}

/** recipe_get */
export function RecipeCard(props: any) {
  const meta = cardOf(props);
  if (!meta || meta.kind !== "recipe" || typeof meta.title !== "string" || !Array.isArray(meta.ingredients)) return h(Generic, props);
  const t = lang(props);
  return h("article", { style: C.card, "data-tool": "recipe_get" },
    h("div", { style: C.head },
      h("span", { style: C.title }, meta.title),
      h("span", { style: C.sub }, [meta.cuisine, meta.chapter].filter(Boolean).join(" · ")),
      typeof props.onPin === "function" ? h(PinButton, { onPin: props.onPin, t }) : null),
    h("div", { style: C.chips },
      meta.minutes ? h(Chip, { text: `${meta.minutes} ${t.minutes}` }) : null,
      meta.servings ? h(Chip, { text: `${meta.servings} ${t.servings}` }) : null,
      meta.protein ? h(Chip, { text: `${t.protein} ${meta.protein}g${t.perPerson}` }) : null,
      meta.kcal ? h(Chip, { text: `${meta.kcal} ${t.kcal}` }) : null,
      meta.page ? h(Chip, { text: `${t.source} p.${meta.page}` }) : null,
      (meta.allergens || []).map((a: any, n: number) => h(Chip, { key: n, text: a, warn: true }))),
    h(Ingredients, { items: meta.ingredients, t }),
    h(Steps, { items: meta.steps, t }),
    meta.features ? h("p", { style: C.prose }, meta.features) : null,
    (meta.notes || []).length ? h("p", { style: C.caption }, meta.notes.join(" · ")) : null,
    (meta.variants || []).length ? h("div", { style: C.caption }, `${t.variants}：${meta.variants.join("、")}`) : null);
}

/** recipe_search */
export function SearchCard(props: any) {
  const meta = cardOf(props);
  if (!meta || meta.kind !== "search" || !Array.isArray(meta.items)) return h(Generic, props);
  const t = lang(props);
  const head = `${t.matched} ${meta.total}${meta.blocked ? ` · ${meta.blocked} ${t.blocked}` : ""}`;
  return h("div", { style: C.card, "data-tool": "recipe_search" },
    h("div", { style: C.caption }, head),
    (meta.items || []).map((r: any, n: number) => h("div", { key: n, style: C.row },
      h("span", { style: C.role }, r.skill === "easy" ? "易" : r.skill === "hard" ? "难" : "练"),
      h("div", { style: { display: "flex", flexDirection: "column", gap: "1px", flex: 1 } },
        h("span", { style: C.dish }, r.title),
        h("span", { style: C.caption }, [r.cuisine, r.chapter, r.minutes ? `${r.minutes}${t.minutes}` : "", r.protein ? `${r.protein}g` : ""].filter(Boolean).join(" · ")),
        r.features ? h("span", { style: C.caption }, r.features) : null))));
}

/** plan_week */
function MenuDay({ d, t }: { d: any; t: Strings }) {
  const meals = (d.meals || []).map((m: any, i: number) => {
    const dishes = (m.dishes || []).map((x: any) => {
      const badge = [x.minutes ? `${x.minutes}${t.minutes}` : "", x.want ? t.want : "", x.recent != null ? `${x.recent}${t.recent}` : ""].filter(Boolean).join(" · ");
      const notes = (x.note || []).map((note: any, k: number) => h("div", { key: k, style: C.caption }, `↳ ${note}`));
      const ings = Array.isArray(x.ingredients) ? x.ingredients : [];
      const steps = Array.isArray(x.steps) ? x.steps : [];
      if (!ings.length && !steps.length) {
        return h("div", { key: x.id, style: C.dish }, `· ${x.title}`, badge ? h("span", { style: C.caption }, `  ${badge}`) : null, notes);
      }
      // 0.7.5：每道菜点开就是完整「用料 + 做法」，照着卡片能直接开火
      return h("details", { key: x.id, style: C.dish },
        h("summary", { style: C.dishSummary }, `· ${x.title}`, badge ? h("span", { style: C.caption }, `  ${badge}`) : null),
        h("div", { style: { display: "flex", flexDirection: "column", gap: "6px", padding: "4px 0 2px 14px" } },
          ings.length ? h("section", { style: C.section },
            h("div", { style: C.label }, t.ingredients),
            h("div", { style: C.grid }, ings.map((g: any, k: number) => h("div", { key: k, style: C.ing },
              h("span", null, g.name), h("span", { style: C.grams }, g.amount || ""))))) : null,
          steps.length ? h("section", { style: C.section },
            h("div", { style: C.label }, t.steps),
            h("ol", { style: C.ol }, steps.map((s: any, k: number) => h("li", { key: k }, s)))) : null,
          notes));
    });
    return h("div", { key: i },
      h("div", { style: C.meal }, `${m.name} · ${t.protein} ${m.protein}g${t.perPerson} · ${m.kcal}${t.kcal}`),
      dishes);
  });
  return h("div", null, h("div", { style: C.day }, `${t.day}${d.day}${t.dayEnd}`), meals);
}

function ShopBlock({ title, items, t }: { title: any; items: any; t: Strings }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return h("div", null,
    h("div", { style: C.label }, title),
    items.map((i: any, n: number) => h("div", { key: n, style: C.ing }, h("span", null, i.name), h("span", { style: C.grams }, i.qty))));
}

export function PlanCard(props: any) {
  const meta = cardOf(props);
  if (!meta || meta.kind !== "plan" || !Array.isArray(meta.menu)) return h(Generic, props);
  const t = lang(props);
  const s = meta.shopping || {};
  const head = h("div", { style: C.head },
    h("span", { style: C.title }, `${meta.days} ${t.dayEnd || "天"} · ${meta.people} ${t.servings}`),
    h("span", { style: C.sub }, meta.energy === "tired" ? "省事模式" : meta.energy === "good" ? "有精力" : ""));
  const days = h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
    (meta.menu || []).map((d: any) => h(MenuDay, { key: d.day, d, t })));
  const batches = (s.batches || []).map((b: any, i: number) => h(ShopBlock, { key: i, title: b.label, items: b.items, t }));
  const details = h("details", { style: C.details },
    h("summary", { style: C.summary }, `${t.shopping} · ${(s.buyOnce || []).length} ${t.buyOnce}`),
    h("div", { style: { display: "flex", flexDirection: "column", gap: "6px", marginTop: "6px" } },
      h(ShopBlock, { title: t.buyOnce, items: s.buyOnce, t }),
      batches,
      h(ShopBlock, { title: t.dry, items: s.dry, t }),
      h(ShopBlock, { title: t.pantry, items: s.staples, t }),
      h(ShopBlock, { title: t.other, items: s.other, t }),
      h(ShopBlock, { title: t.selfMade, items: s.selfMade, t }),
      h(ShopBlock, { title: t.keep, items: s.keep, t })));
  const notes = h("div", { style: C.caption }, (meta.notes || []).map((n: any, i: number) => h("div", { key: i }, n)));
  return h("div", { style: C.card, "data-tool": "plan_week" }, head, days, details, notes);
}

/** menu_shuffle */
export function ShuffleCard(props: any) {
  const meta = cardOf(props);
  if (!meta || meta.kind !== "shuffle" || !Array.isArray(meta.dishes)) return h(Generic, props);
  const t = lang(props);
  return h("div", { style: C.card, "data-tool": "menu_shuffle" },
    h("div", { style: C.head },
      h("span", { style: C.title }, `${meta.people} ${t.servings} · ${meta.combo}`),
      h("span", { style: C.sub }, `${t.shuffleHint} ${meta.rerollCount}`),
      typeof props.onPin === "function" ? h(PinButton, { onPin: props.onPin, t }) : null),
    (meta.dishes || []).map((d: any) => h("div", { key: d.id, style: C.dish },
      `· ${d.title}`,
      h("span", { style: C.caption }, [d.cuisine, d.minutes ? `${d.minutes}${t.minutes}` : "", d.protein ? `${d.protein}g${t.perPerson}` : "", d.want ? t.want : ""].filter(Boolean).join(" · ")),
      d.story ? h("div", { style: C.caption }, d.story) : null,
      (d.note || []).map((note: any, k: number) => h("div", { key: k, style: C.caption }, `↳ ${note}`)))),
    meta.askReason ? h("div", { style: { ...C.caption, color: "#b54708" } }, meta.hint) : h("div", { style: C.caption }, meta.hint));
}

/** recommend */
function RecommendCard(props: any) {
  const meta = cardOf(props);
  if (!meta || meta.kind !== "recommend" || !Array.isArray(meta.items)) return h(Generic, props);
  const t = lang(props);
  const sceneTxt = meta.scene === "hungry" ? "饿的晚上" : meta.scene === "learn" ? "学菜的晚上" : "日常晚饭";
  return h("div", { style: C.card, "data-tool": "recommend" },
    h("div", { style: C.head },
      h("span", { style: C.title }, `${sceneTxt} · ${t.pick}`),
      h("span", { style: C.sub }, `${meta.people} ${t.servings}${meta.occasion === "banquet" ? " · 宴请" : ""}`)),
    (meta.items || []).map((d: any) => h("div", { key: d.id, style: C.row },
      h("span", { style: C.role }, d.skill === "easy" ? "易" : d.skill === "hard" ? "难" : d.skill === "learn" ? "练" : ""),
      h("div", { style: { display: "flex", flexDirection: "column", gap: "1px", flex: 1 } },
        h("span", { style: C.dish }, d.title, d.isProtein ? null : `（${t.veg ?? "素"}）`),
        h("span", { style: C.caption }, [d.cuisine, d.chapter, d.minutes ? `${d.minutes}${t.minutes}` : "", d.variety ? `${d.variety}${t.kinds}` : "", d.protein ? `${t.protein} ${Math.round(d.protein)}g${t.perPerson}` : ""].filter(Boolean).join(" · ")),
        d.why ? h("span", { style: C.caption }, d.why) : null,
        (d.note || []).map((n: any, k: number) => h("div", { key: k, style: C.caption }, `↳ ${n}`))))),
    h("div", { style: C.caption }, meta.hint));
}

/** cook_rescue */
export function RescueCard(props: any) {
  const meta = cardOf(props);
  if (!meta || meta.kind !== "rescue" || !Array.isArray(meta.dishes)) return h(Generic, props);
  const t = lang(props);
  return h("div", { style: C.card, "data-tool": "cook_rescue" },
    h("div", { style: C.caption }, meta.fallback ? t.fallback : ""),
    (meta.dishes || []).map((d: any, i: number) => h("div", { key: i, style: C.dish }, `· ${d}`)),
    h("div", { style: C.caption }, meta.fallback || ""));
}

// ───────── 右侧栏「这桌」页签 ─────────
// 页签内容不单独存：全部从会话日志里派生（tool/result 事件上的 presentationMeta），
// 所以刷新、重开、换设备后页签照样有东西，也不用客户端存储。

/** 本会话出过的卡：最新一张（决定主视图）+ 各类最新一张 + 最近取过的菜谱详情。 */
export function boardFromWindow(entries: any): BoardState {
  let latest: Meta | null = null;
  let plan: Meta | null = null;
  let recommend: Meta | null = null;
  let shuffle: Meta | null = null;
  let board: Meta | null = null;
  const recipes: Meta[] = [];
  const seen = new Set<string>();
  const CARD_KINDS = new Set(["board", "plan", "recommend", "shuffle", "recipe", "search", "rescue"]);
  for (const entry of entries || []) {
    if (!entry || entry.type !== "event") continue;
    const ev = entry.event;
    if (!ev || ev.type !== "tool/result") continue;
    const meta = ev.data && ev.data.meta;
    if (!meta || typeof meta.kind !== "string") continue;
    if (CARD_KINDS.has(meta.kind)) latest = meta;
    if (meta.kind === "board" && Array.isArray(meta.dishes)) board = meta;
    else if (meta.kind === "plan" && Array.isArray(meta.menu)) plan = meta;
    else if (meta.kind === "recommend" && Array.isArray(meta.items)) recommend = meta;
    else if (meta.kind === "shuffle" && Array.isArray(meta.dishes)) shuffle = meta;
    else if (meta.kind === "recipe" && typeof meta.id === "string" && !seen.has(meta.id)) {
      seen.add(meta.id);
      recipes.push(meta);
    }
  }
  return { latest, board, plan, recommend, shuffle, recipes: recipes.slice(-4).reverse() };
}

const EMPTY_BOARD: BoardState = { latest: null, board: null, plan: null, recommend: null, shuffle: null, recipes: [] };

/** 只读快照源：没人订阅就不挂事件流，内容没变就不通知。 */
export function createBoardStore(source: any) {
  let snapshot: BoardState | null = null;
  let digest = "";
  const listeners = new Set<() => void>();
  let off: (() => void) | undefined;
  const compute = (): boolean => {
    try {
      const next = boardFromWindow(source.getSnapshot().entries);
      const key = JSON.stringify(next);
      if (key === digest) return false;
      digest = key;
      snapshot = next;
      return true;
    } catch {
      return false;
    }
  };
  const getSnapshot = (): BoardState => {
    if (snapshot === null) compute();
    return snapshot || EMPTY_BOARD;
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    if (listeners.size === 1) {
      compute();
      try {
        off = source.subscribe(() => {
          if (!compute()) return;
          for (const fn of [...listeners]) {
            try { fn(); } catch {}
          }
        });
      } catch {
        off = undefined;
      }
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0 || !off) return;
      try { off(); } catch {}
      off = undefined;
    };
  };
  return { getSnapshot, subscribe };
}

/** 页签里的一张菜卡：和对话里的 recipe 卡同款版式，但独立于工具调用存在。 */
export function BoardDish({ meta, t }: { meta: Meta; t: Strings }) {
  const chips = [
    meta.minutes ? `${meta.minutes} ${t.minutes}` : "",
    meta.servings ? `${meta.servings} ${t.servings}` : "",
    meta.protein ? `${t.protein} ${meta.protein}g${t.perPerson}` : "",
    meta.kcal ? `${meta.kcal} ${t.kcal}` : "",
    meta.page ? `${t.source} p.${meta.page}` : "",
  ].filter(Boolean);
  return h("article", { style: C.card, "data-board-dish": meta.id },
    h("div", { style: C.head },
      h("span", { style: C.title }, meta.title),
      h("span", { style: C.sub }, [meta.cuisine, meta.chapter].filter(Boolean).join(" · "))),
    chips.length ? h("div", { style: C.chips }, chips.map((c: any, n: number) => h(Chip, { key: n, text: c }))) : null,
    h(Ingredients, { items: meta.ingredients, t }),
    h(Steps, { items: meta.steps, t }),
    meta.features ? h("p", { style: C.prose }, meta.features) : null,
    (meta.notes || []).length ? h("p", { style: C.caption }, meta.notes.join(" · ")) : null);
}

/** 一张「这桌」板书：标题 + 菜卡 + 采购 + 提醒。对话里的 show_card 和侧栏页签共用。 */
function BoardView({ meta, t, onPin }: { meta: Meta; t: Strings; onPin: any }) {
  const dishes = Array.isArray(meta.dishes) ? meta.dishes : [];
  const shopping = Array.isArray(meta.shopping) ? meta.shopping : [];
  const groups: string[] = [];
  const byGroup = new Map<string, any>();
  for (const s of shopping) {
    const g = s.group || t.shopping;
    if (!byGroup.has(g)) {
      byGroup.set(g, []);
      groups.push(g);
    }
    byGroup.get(g).push(s);
  }
  return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
    h("div", { style: C.card, "data-tool": "show_card" },
      h("div", { style: C.head },
        h("span", { style: C.title }, meta.title || t.boardRecipes),
        h("span", { style: C.sub }, `${dishes.length} 道菜${shopping.length ? ` · ${shopping.length} 项采购` : ""}`),
        typeof onPin === "function" ? h(PinButton, { onPin, t }) : null)),
    dishes.map((d: any) => h(BoardDish, { key: d.id || d.title, meta: d, t })),
    groups.length
      ? h("div", { style: C.card },
          h("div", { style: C.label }, t.shopping),
          groups.map((g: string) => h("section", { key: g, style: C.section },
            h("div", { style: C.caption }, g),
            byGroup.get(g).map((s: any, n: number) => h("label", { key: n, style: { ...C.ing, cursor: "pointer" } },
              h("span", null,
                h("input", { type: "checkbox", style: { marginRight: "6px" } }),
                `${s.name}${s.qty ? `  ${s.qty}` : ""}`),
              s.note ? h("span", { style: C.grams }, s.note) : null)))))
      : null,
    (meta.notes || []).length
      ? h("div", { style: C.card },
          h("ul", { style: { ...C.prose, margin: 0, paddingLeft: "18px" } },
            meta.notes.map((n: any, i: number) => h("li", { key: i }, n))))
      : null);
}

/** 页签里的一天：几种吃法按容器宽度排，宽面板（停靠 Sidebar）自动两列。 */
function PlanDay({ day, t }: { day: any; t: Strings }) {
  const meals = Array.isArray(day.meals) ? day.meals : [];
  const protein = meals.reduce((n: number, m: any) => n + (Number(m.protein) || 0), 0);
  const kcal = meals.reduce((n: number, m: any) => n + (Number(m.kcal) || 0), 0);
  const dish = (d: any) => {
    const meta = [d.cuisine, d.chapter, d.minutes ? `${d.minutes} ${t.minutes}` : "", d.want ? t.want : "", d.recent != null ? `${d.recent}${t.recent}` : ""].filter(Boolean).join(" · ");
    const ings = Array.isArray(d.ingredients) ? d.ingredients : [];
    const steps = Array.isArray(d.steps) ? d.steps : [];
    const notes = (d.note || []).map((note: any, k: number) => h("span", { key: k, className: "rh-omit" }, `↳ ${note}`));
    if (!ings.length && !steps.length) {
      return h("div", { key: d.id || d.title, className: "rh-dish" }, d.title, meta ? h("span", { className: "rh-meta" }, meta) : null, notes);
    }
    // 点开就是完整用料与做法——侧栏里照着能做
    return h("details", { key: d.id || d.title, className: "rh-dish rh-details" },
      h("summary", null, d.title, meta ? h("span", { className: "rh-meta" }, meta) : null),
      ings.length ? h("div", { className: "rh-grid", style: { marginBlockStart: "4px" } },
        ings.map((g: any, k: number) => h("div", { key: k, className: "rh-ing" }, h("b", null, g.name), h("span", null, g.amount || "")))) : null,
      steps.length ? h("ol", { className: "rh-ol" }, steps.map((s: any, k: number) => h("li", { key: k }, s))) : null,
      notes);
  };
  return h("section", { className: "rh-day" },
    h("div", { className: "rh-day-h" },
      h("h3", null, `${t.day}${day.day}${t.dayEnd}`),
      h("span", null, `${t.protein} ${Math.round(protein)}g${t.perPerson} · ${Math.round(kcal)} ${t.kcal}`)),
    h("div", { className: "rh-meals" }, meals.map((m: any, i: number) => h("div", { key: i, className: "rh-meal" },
      h("div", { className: "rh-meal-h" },
        h("span", null, m.name),
        h("span", null, `${Math.round(Number(m.protein) || 0)}g${t.perPerson} · ${Math.round(Number(m.kcal) || 0)} ${t.kcal}`)),
      (m.dishes || []).map((d: any) => dish(d))))));
}

/** 页签里的多天菜单：每天一块，采购清单折叠。 */
function PlanView({ meta, t }: { meta: Meta; t: Strings }) {
  const s = meta.shopping || {};
  const itemsOf = (v: any): any[] => (Array.isArray(v) ? v : v && Array.isArray(v.items) ? v.items : []);
  const groups = [
    { label: t.buyOnce, items: itemsOf(s.buyOnce) },
    ...(Array.isArray(s.batches) ? s.batches.map((b: any) => ({ label: b.label, items: itemsOf(b.items) })) : []),
    { label: t.dry, items: itemsOf(s.dry) },
    { label: t.pantry, items: itemsOf(s.staples) },
    { label: t.other, items: itemsOf(s.other) },
    { label: t.selfMade, items: itemsOf(s.selfMade) },
    { label: t.keep, items: itemsOf(s.keep) },
  ].filter((g) => g.items.length > 0);
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  const energy = meta.energy === "tired" ? "省事模式" : meta.energy === "good" ? "有精力" : "";
  return h("div", { className: "rh-stack" },
    h("header", { className: "rh-card" },
      h("h2", null, `${meta.days} 天菜单`),
      h("p", { className: "rh-sub" }, [`${meta.people} ${t.servings}`, energy, meta.startDate ? `从 ${meta.startDate} 起` : ""].filter(Boolean).join(" · "))),
    h("div", { className: "rh-days" }, (meta.menu || []).map((d: any) => h(PlanDay, { key: d.day, day: d, t }))),
    groups.length
      ? h("details", { className: "rh-card rh-details" },
          h("summary", null, `${t.shopping}（${count} 项）`),
          h("div", { className: "rh-stack", style: { marginBlockStart: "8px" } },
            groups.map((g) => h("div", { key: g.label, className: "rh-stack" },
              h("div", { className: "rh-label" }, g.label),
              h("div", { className: "rh-list" }, g.items.map((i: any, n: number) => h("div", { key: n, className: "rh-shop-item" },
                h("span", null, i.name),
                h("span", null, [i.qty, i.note].filter(Boolean).join(" · ")))))))))
      : null,
    (meta.notes || []).length
      ? h("div", { className: "rh-card" }, h("div", { className: "rh-label" }, t.notes), (meta.notes || []).map((n: any, i: number) => h("p", { key: i, className: "rh-note" }, n)))
      : null);
}

/** 页签里的推荐：三个候选 + 为什么。 */
function RecommendView({ meta, t }: { meta: Meta; t: Strings }) {
  const scene = meta.scene === "hungry" ? "饿的晚上" : meta.scene === "learn" ? "学菜的晚上" : "日常晚饭";
  return h("div", { className: "rh-card" },
    h("h2", null, scene),
    h("p", { className: "rh-sub" }, `${meta.people} ${t.servings}`),
    h("div", { className: "rh-list" }, (meta.items || []).map((d: any) => h("div", { key: d.id, className: "rh-dish" },
      d.title,
      h("span", { className: "rh-meta" }, [d.cuisine, d.chapter, d.minutes ? `${d.minutes} ${t.minutes}` : "", d.variety ? `${d.variety}${t.kinds}` : "", d.protein ? `${t.protein} ${Math.round(d.protein)}g${t.perPerson}` : ""].filter(Boolean).join(" · ")),
      d.why ? h("span", { className: "rh-meta" }, d.why) : null,
      (d.note || []).map((n: any, k: number) => h("span", { key: k, className: "rh-omit" }, `↳ ${n}`))))),
    meta.hint ? h("p", { className: "rh-note" }, meta.hint) : null);
}

/** 页签里的摇桌结果。 */
function ShuffleView({ meta, t }: { meta: Meta; t: Strings }) {
  return h("div", { className: "rh-card" },
    h("h2", null, `${meta.people} ${t.servings} · ${meta.combo}`),
    h("p", { className: "rh-sub" }, `${t.shuffleHint} ${meta.rerollCount ?? 0}`),
    h("div", { className: "rh-list" }, (meta.dishes || []).map((d: any) => h("div", { key: d.id || d.title, className: "rh-dish" },
      d.title,
      h("span", { className: "rh-meta" }, [d.cuisine, d.chapter, d.minutes ? `${d.minutes} ${t.minutes}` : "", d.protein ? `${d.protein}g${t.perPerson}` : ""].filter(Boolean).join(" · ")),
      d.story ? h("span", { className: "rh-meta" }, d.story) : null,
      (d.note || []).map((n: any, k: number) => h("span", { key: k, className: "rh-omit" }, `↳ ${n}`))))),
    meta.hint ? h("p", { className: "rh-note" }, meta.hint) : null);
}

/** 页签里的检索结果。 */
function SearchView({ meta, t }: { meta: Meta; t: Strings }) {
  return h("div", { className: "rh-card" },
    h("h2", null, `${t.matched} ${meta.total}${meta.blocked ? ` · ${meta.blocked} ${t.blocked}` : ""}`),
    h("div", { className: "rh-list" }, (meta.items || []).map((r: any, n: number) => h("div", { key: n, className: "rh-dish" },
      r.title,
      h("span", { className: "rh-meta" }, [r.cuisine, r.chapter, r.minutes ? `${r.minutes}${t.minutes}` : "", r.protein ? `${r.protein}g` : ""].filter(Boolean).join(" · ")),
      r.features ? h("span", { className: "rh-meta" }, r.features) : null))));
}

/** 页签里的退路。 */
function RescueView({ meta, t }: { meta: Meta; t: Strings }) {
  return h("div", { className: "rh-card" },
    h("h2", null, t.fallback),
    h("div", { className: "rh-list" }, (meta.dishes || []).map((d: any, i: number) => h("div", { key: i, className: "rh-dish" }, `· ${d}`))),
    meta.fallback ? h("p", { className: "rh-note" }, meta.fallback) : null);
}


// 任何结构化结果出现时自动打开侧栏页签；同一结果（callId）只弹一次，
// 用 localStorage 记住，刷新/重开、翻历史都不会反复弹。
const AUTO_KEY = "dsh-recipe-homie:board-auto-opened";
const autoOpened = new Set<string>();
function boardAlreadyAutoOpened(callId: string | undefined): boolean {
  if (!callId || autoOpened.has(callId)) return true;
  try {
    const raw = window.localStorage.getItem(AUTO_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (Array.isArray(list) && list.includes(callId)) return true;
  } catch {}
  return false;
}
function rememberBoardAutoOpen(callId: string): void {
  autoOpened.add(callId);
  try {
    const raw = window.localStorage.getItem(AUTO_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const next = [...new Set([...Array.isArray(list) ? list : [], callId])].slice(-50);
    window.localStorage.setItem(AUTO_KEY, JSON.stringify(next));
  } catch {}
}

/** show_card 的 toolview：同一张板书，带上「钉到侧栏」。 */
function ShowCardView(props: any) {
  const meta = cardOf(props);
  if (!meta || meta.kind !== "board") return h(Generic, props);
  const t = lang(props);
  return h(BoardView, { meta, t, onPin: props.onPin });
}

/** 右侧栏「菜谱」页签主体：按本会话最新一张结果卡决定主视图。 */
export function BoardTab(props: any) {
  const t = lang(props);
  const store = props.store || { getSnapshot: () => EMPTY_BOARD, subscribe: () => () => {} };
  const snapshot = React.useSyncExternalStore
    ? React.useSyncExternalStore(store.subscribe, store.getSnapshot)
    : store.getSnapshot();
  const latest: Meta | null = snapshot.latest;
  const frame = (child: any) => h("div", { className: "rh-scroll" }, child);
  if (!latest) {
    return frame(h("div", { className: "rh-empty" },
      h("p", { className: "rh-label" }, t.boardEmptyTitle),
      h("p", { className: "rh-note" }, t.boardEmpty)));
  }
  if (latest.kind === "board") return frame(h(BoardView, { meta: latest, t }));
  if (latest.kind === "plan") return frame(h(PlanView, { meta: latest, t }));
  if (latest.kind === "recommend") return frame(h(RecommendView, { meta: latest, t }));
  if (latest.kind === "shuffle") return frame(h(ShuffleView, { meta: latest, t }));
  if (latest.kind === "search") return frame(h(SearchView, { meta: latest, t }));
  if (latest.kind === "rescue") return frame(h(RescueView, { meta: latest, t }));
  const recipes = snapshot.recipes || [];
  if (recipes.length) return frame(h("div", { className: "rh-stack" }, recipes.map((r: any) => h(BoardDish, { key: r.id, meta: r, t }))));
  return frame(h("div", { className: "rh-empty" }, h("p", { className: "rh-note" }, t.boardEmpty)));
}

// ───────── 左侧栏全局面板「菜谱台」 ─────────
// 与右侧栏页签的分工：页签是「当前会话派生结果」的只读视图；面板是跨会话的工作台。
// 面板是 root scope（拿不到 sessionId），所以数据自己走同源 /homie/api/*：
// 路由挂在宿主已有的 webServer 上，同一进程，不是另起服务。

const PANEL_ID = "dsh-recipe-homie-panel";
const API_BASE = "/homie/api";

/** 面板的统一取数口：只认 { ok, data | error }，其余一律当错误。 */
async function apiJson(path: string, init?: any): Promise<any> {
  if (typeof fetch !== "function") throw new Error("this runtime has no fetch");
  const response = await fetch(`${API_BASE}${path}`, init);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.ok !== true) {
    throw new Error((payload && payload.error) || `HTTP ${response.status}`);
  }
  return payload.data;
}

function apiGet(path: string, params?: Record<string, any>): Promise<any> {
  const entries = Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== "");
  const qs = entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}` : "";
  return apiJson(`${path}${qs}`, { headers: { accept: "application/json" } });
}

function apiPost(path: string, body: any): Promise<any> {
  return apiJson(path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body ?? {}),
  });
}

/** 侧栏「面板」列表里的图标：一口锅，选中时加深。 */
function PanelIcon({ size, active }: any) {
  const s = typeof size === "number" ? size : 18;
  return h("svg", {
    width: s, height: s, viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false",
    style: { display: "block" },
  },
    h("path", { d: "M4 10.5h16v2.5a5.5 5.5 0 0 1-5.5 5.5h-5A5.5 5.5 0 0 1 4 13Z", fill: "none", stroke: "currentColor", strokeWidth: 1.6 }),
    h("path", { d: "M8 10.5c0-2 1.8-3.7 4-3.7s4 1.7 4 3.7", fill: "none", stroke: "currentColor", strokeWidth: 1.6 }),
    h("path", { d: "M2.5 10.5h19", stroke: "currentColor", strokeWidth: 1.6, opacity: active ? 1 : 0.55 }));
}

function PanelChips({ items }: any) {
  const list = (Array.isArray(items) ? items : []).filter(Boolean);
  if (!list.length) return null;
  return h("div", { className: "rh-chips" }, list.map((x: any, i: number) => h("span", { key: i, className: "rh-chip" }, String(x))));
}

/** 宿主给的是卡片 meta（与对话卡片同形），直接用同一套 view 画。 */
function PanelMetaView({ meta, t }: any) {
  if (!meta || typeof meta.kind !== "string") return null;
  if (meta.kind === "plan") return h(PlanView, { meta, t });
  if (meta.kind === "recommend") return h(RecommendView, { meta, t });
  if (meta.kind === "shuffle") return h(ShuffleView, { meta, t });
  if (meta.kind === "board") return h(BoardView, { meta, t });
  return null;
}

/** 单道菜详情：用料 + 做法 + 记忆（上次做过/念叨过）。 */
function PanelRecipeView({ data, t, onBack }: any) {
  const r = data && data.recipe;
  if (!r) return null;
  const memory = data.memory || {};
  const meta = [
    r.cuisine, r.chapter,
    r.minutes ? `${r.minutes}${t.minutes}` : "",
    r.servings ? `${r.servings}${t.servings}` : "",
    r.protein ? `${t.protein} ${r.protein}g${t.perPerson}` : "",
    r.kcal ? `${r.kcal} ${t.kcal}` : "",
    r.page ? `${t.source} p.${r.page}` : "",
  ].filter(Boolean);
  const past = memory.lastDays != null && memory.lastDays <= 30
    ? (memory.lastDays === 0 ? "今天做过" : `${memory.lastDays} ${t.recent}`)
    : "";
  return h("div", { className: "rh-stack" },
    h("div", { className: "rh-chips" },
      h("button", { type: "button", className: "rh-btn", onClick: onBack }, t.panelDetailBack)),
    h("article", { className: "rh-card" },
      h("h2", null, r.title),
      meta.length ? h("p", { className: "rh-sub" }, meta.join(" · ")) : null,
      (r.allergens || []).length ? h(PanelChips, { items: r.allergens.map((a: any) => `⚠ ${a}`) }) : null,
      past ? h("p", { className: "rh-note" }, past) : null,
      memory.want ? h("p", { className: "rh-note" }, t.want) : null,
      h(Ingredients, { items: r.ingredients, t }),
      h(Steps, { items: r.steps, t }),
      r.features ? h("p", { className: "rh-note" }, r.features) : null,
      (r.notes || []).length
        ? h("div", { className: "rh-stack" },
            h("div", { className: "rh-label" }, t.notes),
            (r.notes || []).slice(0, 6).map((n: any, i: number) => h("p", { key: i, className: "rh-note" }, n)))
        : null,
      (r.variants || []).length ? h("p", { className: "rh-note" }, `${t.variants}：${r.variants.join("、")}`) : null));
}

const PANEL_TABS: Array<[string, string]> = [["home", "panelHome"], ["find", "panelFind"], ["plan", "panelPlan"]];

/** 全局面板主体。root scope：没有会话绑定，所有数据来自 /homie/api/*。 */
export function PanelPage(props: any) {
  const t = lang(props);
  const [view, setView] = React.useState("home");
  const [boot, setBoot] = React.useState<any>(null);
  const [error, setError] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [intent, setIntent] = React.useState("any");
  const [found, setFound] = React.useState<any>(null);
  const [detail, setDetail] = React.useState<any>(null);
  const [plan, setPlan] = React.useState<any>(null);
  const [meta, setMeta] = React.useState<any>(null);
  const [days, setDays] = React.useState(3);
  const [energy, setEnergy] = React.useState("normal");

  /** 统一执行器：串行、错误上屏、状态进 live region。 */
  const run = async (fn: () => Promise<any>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus(t.panelBusy);
    try {
      await fn();
      setStatus("");
    } catch (e: any) {
      setStatus("");
      setError(`${t.panelOffline}：${e && e.message ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  React.useEffect(() => {
    let live = true;
    apiGet("/bootstrap")
      .then((data: any) => { if (live) setBoot(data); })
      .catch((e: any) => { if (live) setError(`${t.panelOffline}：${e && e.message ? e.message : String(e)}`); });
    return () => { live = false; };
  }, []);

  const runSearch = () => run(async () => {
    const data = await apiGet("/search", { q: query, intent: intent === "any" ? undefined : intent, limit: 12 });
    setFound(data);
    setDetail(null);
    setMeta(null);
    setPlan(null);
  });

  const openRecipe = (id: string) => run(async () => {
    setDetail(await apiGet("/recipe", { id }));
  });

  const rollShuffle = () => run(async () => {
    setMeta(await apiPost("/shuffle", { people: boot?.profile?.people ?? undefined, energy, intent: intent === "any" ? undefined : intent }));
    setPlan(null);
  });

  const pickThree = () => run(async () => {
    setMeta(await apiPost("/recommend", {
      scene: energy === "tired" ? "hungry" : "daily",
      people: boot?.profile?.people ?? undefined,
      energy,
    }));
    setPlan(null);
  });

  const makePlan = () => run(async () => {
    setPlan(await apiPost("/plan", { days, energy, people: boot?.profile?.people ?? undefined }));
    setMeta(null);
  });

  const tabBar = h("div", { className: "rh-tabs", role: "group", "aria-label": t.panelTitle },
    PANEL_TABS.map(([key, labelKey]) => h("button", {
      key,
      type: "button",
      className: "rh-tab",
      "aria-pressed": view === key,
      onClick: () => setView(key),
    }, (t as any)[labelKey])));

  const header = h("header", { className: "rh-panel-h" },
    typeof props.onExit === "function"
      ? h("button", { type: "button", className: "rh-btn", onClick: () => { try { props.onExit(); } catch {} } }, t.panelBack)
      : null,
    h("h2", { className: "rh-panel-title" }, t.panelTitle),
    tabBar);

  const homeView = () => {
    if (!boot) return h("p", { className: "rh-note" }, error ? "" : t.panelLoading);
    const p = boot.profile || {};
    const chips = [
      p.people ? `${p.people} ${t.panelPeople}` : "",
      ...(p.periods || []).map((x: any) => x && x.label),
      ...(p.allergies || []).map((a: any) => `⚠ ${a}`),
      ...(p.hardDislikes || []).map((a: any) => `✕ ${a}`),
      p.diet?.vegetarian ? "素" : "",
      p.diet?.noPork ? "不吃猪" : "",
      p.diet?.noSeafood ? "不吃海鲜" : "",
      p.diet?.noBeef ? "不吃牛" : "",
      p.diet?.halal ? "清真" : "",
    ].filter(Boolean);
    return h("div", { className: "rh-stack" },
      h("section", { className: "rh-card" },
        h("h2", null, t.panelProfile),
        chips.length ? h(PanelChips, { items: chips }) : h("p", { className: "rh-note" }, t.panelNoAllergy),
        h("p", { className: "rh-note" },
          `${t.panelLibrary}：${boot.stats?.libraryTotal ?? 0} ${t.panelLibCount}${boot.stats?.sampleMode ? ` · ${t.panelSampleWarn}` : ""}`),
        (boot.state?.wants || []).length ? h("p", { className: "rh-note" }, `${t.panelWants}：${boot.state.wants.join("、")}`) : null,
        boot.state?.leftovers ? h("p", { className: "rh-note" }, `${t.panelLeftovers}：${boot.state.leftovers}`) : null),
      h("div", { className: "rh-seg", role: "group", "aria-label": t.panelHome },
        h("button", { type: "button", className: "rh-btn", onClick: rollShuffle, disabled: busy }, t.panelShuffle),
        h("button", { type: "button", className: "rh-btn", onClick: pickThree, disabled: busy }, t.panelRecommend),
        h("button", { type: "button", className: "rh-btn", onClick: makePlan, disabled: busy }, t.panelGenerate)),
      meta ? h(PanelMetaView, { meta, t }) : null,
      plan ? h("div", { className: "rh-stack" },
        h(PanelMetaView, { meta: plan, t }),
        h("p", { className: "rh-note" }, t.panelSaved)) : null,
      !plan && boot.planCard ? h("section", { className: "rh-stack" },
        h("p", { className: "rh-label" }, t.panelSaved),
        h(PanelMetaView, { meta: boot.planCard, t })) : null);
  };

  const findView = () => {
    if (detail) return h(PanelRecipeView, { data: detail, t, onBack: () => setDetail(null) });
    const hits = (found && found.hits) || [];
    return h("div", { className: "rh-stack" },
      h("form", {
        className: "rh-searchbar",
        onSubmit: (e: any) => { if (e && typeof e.preventDefault === "function") e.preventDefault(); runSearch(); },
      },
        h("input", {
          className: "rh-input",
          type: "search",
          value: query,
          placeholder: t.panelSearchPlaceholder,
          "aria-label": t.panelSearchPlaceholder,
          onInput: (e: any) => setQuery(e && e.target ? e.target.value : ""),
          onChange: (e: any) => setQuery(e && e.target ? e.target.value : ""),
        }),
        h("button", { type: "submit", className: "rh-btn", disabled: busy }, t.panelGo)),
      h("div", { className: "rh-seg", role: "group", "aria-label": t.panelEnergy },
        [["any", t.panelAny], ["fast", t.panelFast], ["learn", t.panelLearn]].map(([key, label]) => h("button", {
          key: key as string,
          type: "button",
          className: "rh-tab",
          "aria-pressed": intent === key,
          onClick: () => setIntent(key as string),
        }, label as string))),
      found
        ? (hits.length
          ? h("div", { className: "rh-rows" }, hits.map((x: any) => h("button", {
              key: x.id,
              type: "button",
              className: "rh-row",
              onClick: () => openRecipe(x.id),
            },
              h("span", { className: "rh-row-t" }, x.title),
              h("span", { className: "rh-row-m" }, [
                x.cuisine, x.chapter,
                x.minutes ? `${x.minutes}${t.minutes}` : "",
                x.proteinPerServing ? `${x.proteinPerServing}g` : "",
                x.tier === "easy" ? "易" : x.tier === "hard" ? "难" : x.tier ? "练" : "",
              ].filter(Boolean).join(" · ")),
              x.features ? h("span", { className: "rh-row-m" }, String(x.features).slice(0, 56)) : null)))
          : h("div", { className: "rh-empty" },
              h("p", { className: "rh-label" }, t.panelEmpty),
              h("p", { className: "rh-note" }, (found.hint && found.hint.text) || t.panelEmptyHint)))
        : h("div", { className: "rh-empty" },
            h("p", { className: "rh-label" }, t.panelEmpty),
            h("p", { className: "rh-note" }, t.panelEmptyHint)),
      found && (found.total || found.blocked || found.hidden)
        ? h("p", { className: "rh-note" }, `${t.panelFound} ${found.total ?? 0}${found.blocked ? ` · ${found.blocked} ${t.panelBlocked}` : ""}${found.hidden ? ` · 隐藏 ${found.hidden}` : ""}`)
        : null,
      found && found.hint && found.hint.text && hits.length ? h("p", { className: "rh-note" }, found.hint.text) : null);
  };

  const planView = () => h("div", { className: "rh-stack" },
    h("div", { className: "rh-seg", role: "group", "aria-label": t.panelDays },
      [1, 3, 7].map((n) => h("button", {
        key: n,
        type: "button",
        className: "rh-tab",
        "aria-pressed": days === n,
        onClick: () => setDays(n),
      }, `${n} ${t.panelDays}`))),
    h("div", { className: "rh-seg", role: "group", "aria-label": t.panelEnergy },
      [["tired", t.panelTired], ["normal", t.panelNormal], ["good", t.panelGood]].map(([key, label]) => h("button", {
        key: key as string,
        type: "button",
        className: "rh-tab",
        "aria-pressed": energy === key,
        onClick: () => setEnergy(key as string),
      }, label as string))),
    h("div", { className: "rh-chips" },
      h("button", { type: "button", className: "rh-btn", onClick: makePlan, disabled: busy }, t.panelGenerate)),
    plan ? h("div", { className: "rh-stack" },
      h(PanelMetaView, { meta: plan, t }),
      h("p", { className: "rh-note" }, t.panelSaved)) : null);

  return h("div", { className: "rh-panel" },
    header,
    h("div", { className: "rh-panel-body" },
      h("p", { className: "rh-status", role: "status", "aria-live": "polite" }, status || ""),
      error
        ? h("div", { className: "rh-err", role: "alert" },
            h("span", null, error),
            h("button", { type: "button", className: "rh-btn", onClick: () => run(async () => { setBoot(await apiGet("/bootstrap")); }) }, t.panelRetry))
        : null,
      view === "home" ? homeView() : view === "find" ? findView() : planView()));
}

/** cook_teach：一步一张教学卡（做 / 为什么 / 怎么判断 / 注意 + 反问 + 备料 / 补救）。 */
export function LessonCard(props: any) {
  const meta = cardOf(props) as any;
  if (!meta || meta.kind !== "lesson") return h(Generic, props);
  const t = lang(props);
  const coach = meta.coach || {};
  const row = (label: string, text: any) => (text
    ? h("div", { style: C.row },
        h("span", { style: C.role }, label),
        h("div", { style: { flex: 1, fontSize: "13px", lineHeight: 1.6 } }, String(text)))
    : null);
  const prep = Array.isArray(meta.prep) ? meta.prep : [];
  const finished = meta.phase === "finished";
  return h("article", { style: C.card, "data-tool": "cook_teach" },
    h("div", { style: C.head },
      h("span", { style: C.title }, `《${meta.title}》`),
      h("span", { style: C.sub }, meta.total
        ? `${t.lessonStep}${meta.stepNo ?? 0}${t.lessonOf}${meta.total}`
        : t.lessonDone)),
    finished
      ? h("p", { style: C.prose }, `${t.lessonDone}：${meta.stepNo}/${meta.total}`)
      : null,
    prep.length
      ? h("section", { style: C.section },
          h("div", { style: C.label }, t.lessonPrep),
          h("div", { style: C.grid }, prep.map((i: any, n: number) => h("div", { key: n, style: C.ing },
            h("span", null, i.name), h("span", { style: C.grams }, i.amount || "")))))
      : null,
    meta.stepText && !finished ? h("p", { style: { ...C.prose, fontWeight: 600 } }, meta.stepText) : null,
    row(t.lessonDo, coach.do),
    row(t.lessonWhy, coach.why),
    row(t.lessonSignal, coach.signal),
    row(t.lessonWatch, coach.watch),
    meta.advice ? h("p", { style: { ...C.prose, color: "#b54708" } }, `${t.lessonAdvice}：${meta.advice}`) : null,
    row(t.lessonAsk, coach.ask));
}

const BOARD_TAB_ID = "dsh-recipe-homie-board";
const BOARD_KIND = "recipe-homie-board";

const VIEWS: Array<[string, (props: any) => any]> = [
  ["recipe_get", RecipeCard],
  ["recipe_search", SearchCard],
  ["plan_week", PlanCard],
  ["menu_shuffle", ShuffleCard],
  ["recommend", RecommendCard],
  ["cook_rescue", RescueCard],
  ["show_card", ShowCardView],
  ["cook_teach", LessonCard],
];

// 右侧栏服务不是可选的：没就绪就等（cordis 的 inject 会挂起），
// 否则 apply 先跑时 get 拿到 undefined，页签静默注册不上。
export const inject = ["slots", "sidebarRightTabs", "sidebarRight"];

export function apply(ctx: any): void {
  injectStyles();
  const service = (name: string): any => {
    try {
      return ctx && typeof ctx.get === "function" ? ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  };
  // 全局面板：左侧栏「面板」列表一行 + main 槽整页。layout 惰性取，
  // 宿主没有 layout（或拿不到）时「返回会话」按钮整块不渲染，面板本身照常能用。
  const exitPanel = () => {
    const layout = service("layout");
    try {
      if (layout && typeof layout.selectPanel === "function") layout.selectPanel(null);
    } catch {}
  };
  try {
    ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
      name: "sidebar.panellist",
      id: PANEL_ID,
      order: 12,
      label: "菜谱台",
    }, PanelIcon));
  } catch {}
  try {
    ctx.slots.inject("main", () => ctx.slots.register({
      name: "main",
      key: PANEL_ID,
      inject: () => ({ onExit: exitPanel }),
    }, PanelPage));
  } catch {}

  const openBoard = () => {
    const sidebar = service("sidebarRight");
    if (sidebar && typeof sidebar.openTab === "function") sidebar.openTab(BOARD_KIND);
  };
  /** 任何结构化结果出现时弹一次；同一张卡只弹一次（翻历史、刷新都不重复）。 */
  const autoOpenBoard = (callId: string) => {
    if (!callId || boardAlreadyAutoOpened(callId)) return;
    rememberBoardAutoOpen(callId);
    openBoard();
  };
  // 页签类型：宿主组态没带右侧栏时跳过，不影响对话里的卡。
  const tabTypes = service("sidebarRightTabs");
  if (tabTypes && typeof tabTypes.register === "function") {
    ctx.effect(
      () => tabTypes.register({ id: BOARD_TAB_ID, kind: BOARD_KIND, title: () => "菜谱" }),
      "recipe-homie:board-tab",
    );
  }
  ctx.effect(
    () => ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register({
      name: "sidebar.right.pane.tab",
      key: BOARD_TAB_ID,
      inject: (sessionId: any) => {
        const sessions = service("sessions");
        let source: any;
        try {
          source = sessions && typeof sessions.binding === "function" ? sessions.binding(sessionId).eventSource : undefined;
        } catch {
          source = undefined;
        }
        return {
          store: source
            ? createBoardStore(source)
            : { getSnapshot: () => EMPTY_BOARD, subscribe: () => () => {} },
        };
      },
    }, BoardTab)),
    "recipe-homie:board-view",
  );
  for (const [key, View] of VIEWS) {
    // 任何工具卡出结果都自动展开侧栏（callId 去重）；「钉到侧栏」手动按钮照旧。
    const Pinned = (props: any) => {
      const effect = React.useEffect;
      if (typeof effect === "function") {
        effect(() => {
          if (props.phase !== "result") return;
          if (!cardOf(props)) return;
          autoOpenBoard(props.callId);
        }, [props.phase, props.callId]);
      }
      return h(View, { ...props, onPin: openBoard });
    };
    ctx.effect(
      () => ctx.slots.inject("tool.call.toolview", () => ctx.slots.register({ name: "tool.call.toolview", key }, Pinned)),
      `recipe-homie:toolview:${key}`,
    );
  }
}
