/**
 * DSH 插件入口。
 *
 * 工具只做五件事：查菜谱、看/改画像、排周期菜单、随机摇一桌、推荐三个候选。
 * 不碰 UI、不联网；所有状态都是本地文件（data/ 与 profile.json）。
 *
 * 契约（v0.2）：每个工具 = 结构化 canonical value + render（给模型的人话）+ presentationMeta（给浏览器的卡片）。
 *   - execute 返回规范值；基础设施故障才 throw（isError）。
 *   - render(args, value) 产出 [{ type: "text", text }]，是模型唯一看到的文本。
 *   - presentationMeta(args, value) 产出卡片 meta；形状与 0.1.2 的 cardX() 冻结一致。
 *   - 零命中是正常的领域结果（hits: [] + hint），不是错误。
 *
 * 行为约定（写给调用我的模型看）：
 *   - 用户说"随便" → menu_shuffle，别自己编菜；说"给我挑几个/推荐一下" → recommend（固定 3 个，不占摇的次数）
 *   - 摇两次还不满意 → 停下来问原因，不要摇第三次
 *   - 用户提到的"最近/这个月/孕期/减脂"进 periods（有窗口），"一直不喜欢"进 longTerm
 *   - 排菜单的采购清单是给人看的，不是给机器看的：不要改单位、不要合并批次
 */
import { RecipeBook } from "./query.ts";
import { Planner, EXOTIC_INGREDIENTS, LUXURY_INGREDIENTS } from "./planner.ts";
import { loadProfile, saveProfile, resolveConstraints, activePeriods, scoreRecipe, titleImpliedAllergens, omitInfoFor, mainAvoidFor, DEFAULT_PROFILE } from "./profile.ts";
import { loadState, saveState as saveStateFile, openWants, recentCooks, verdicts, leftoversLine, DEFAULT_STATE } from "./state.ts";
import { estimateMinutes, easyWayOut, portionNote } from "./care.ts";
import { CANON } from "./lexicon.ts";
import { lookup } from "./ingredients.ts";
import { registerPanelRoutes } from "./panel.ts";
import { startLesson, advanceLesson, noteLesson, finishLesson, currentLesson, coachForStep, renderCoach, rescueFor } from "./teach.ts";
import { createPetBridge, createPetGate, petModeOf, readPetConfigFile, resolvePetConfig } from "./pet.ts";
import { createPetChat, nudgeLine, GREET_LINE } from "./pet-chat.ts";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { readFileSync, existsSync, writeFileSync, mkdirSync, statSync } from "node:fs";

/** 宿主边界（只做结构约束，不改行为）：
 *  本插件对宿主只依赖两件事——ctx.effect(fn, label) 与 ctx.tools.register(tool)（返回 disposer），别的都不碰。 */
interface HostContext {
  effect(setup: () => unknown, label?: string): void;
  tools: { register(tool: RegisteredTool): () => void };
  /** 可选服务读取：面板路由只在 Web 宿主上挂，headless 没有 webServer 就跳过。 */
  get?(name: string): unknown;
  /** 可选日志；桌宠桥只在这里报一次不可达。 */
  logger?: { warn?(message: string): void };
  /** 可选注入：桌宠桥要等 webServer 就绪才知道本机 origin。 */
  inject?(deps: string[], callback: (ctx: any) => void): unknown;
}

/** render 的产物：[{ type: "text", text }]（契约冻结）。 */
type RenderBlock = { type: "text"; text: string };
type Render = (args: any, value: any) => RenderBlock[];
type PresentationMeta = (args: any, value: any) => any;

/** 单个工具的注册形状（schema/render/presentationMeta/execute 四件套）。 */
interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, any>;
  output: {
    schema: Record<string, any>;
    render: Render;
    presentationMeta?: PresentationMeta | null;
  };
  execute(args?: any): unknown;
}

export const name = "recipe-homie";
export const inject = ["tools"];

export const Config = await (async () => {
  try {
    // 「as string」只影响类型检查：表达式不再是字面量，TS 就不去解析这个可选 peer 依赖（本仓库没装），z 落成 any；
    // 运行时仍是同一个动态 import，宿主有就拿到、没有就 catch 成 undefined
    const { default: z } = await import("@deepseek-ai/schemastery" as string);
    return z.object({
      dataDir: z.string().default(""),
      profileFile: z.string().default(""),
      limit: z.number().step(1).min(1).max(50).default(8),
      // 桌宠联动：不写 = auto（同 profile 里有 dsh-pet 就开，零配置）；true = 强开全功能；false = 关。
      // 行为键（menuLabel/chat/react/nudgeMinutes/greet）故意不给 schema 默认——默认随模式走，见 pet.ts resolvePetConfig。
      pet: z.object({
        enabled: z.boolean(),
        kind: z.union([z.const("auto"), z.const("dshpet"), z.const("dafeiyu")]).default("auto"),
        baseUrl: z.string().default(""),
        petId: z.string().default("main"),
        surface: z.string().default("any"),
        timeoutMs: z.number().step(1).min(100).max(5000).default(1200),
        speak: z.boolean().default(true),
        // 右键「更多」里的入口；"" = 不注册（auto 默认就是 ""）。
        menuLabel: z.string(),
        // 桌宠聊天框里的「教我做 X」接到教学引擎（走 dsh-pet 的 memory recall 钩子；auto 默认关）。
        chat: z.boolean(),
        // 主会话里干活时，桌宠跟着说一句（找菜/排计划/摇菜…），20s 内最多一句。
        react: z.boolean(),
        // 每隔多少分钟让它提一句库里的菜（0 = 不提）；不配图。
        nudgeMinutes: z.number().step(1).min(0).max(1440),
        // auto 模式首次接通时说一句上线问候（落标记文件，只说一次）。
        greet: z.boolean(),
        actions: z.object({
          start: z.string().default(""),
          step: z.string().default(""),
          done: z.string().default(""),
          note: z.string().default(""),
        }).default({ start: "", step: "", done: "", note: "" }),
      }).default({
        kind: "auto",
        baseUrl: "",
        petId: "main",
        surface: "any",
        timeoutMs: 1200,
        speak: true,
        actions: { start: "", step: "", done: "", note: "" },
      }),
    });
  } catch {
    return undefined;
  }
})();

const DEFAULT_DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
/** 包根：源码在 src/ 或编译产物在 lib/ 时都指向包根（深度相同）。 */
const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 工具契约三件套。
 *   schema：返回值的规范形状（框架会校验；schema 之外的值一概不许返回）
 *   render：给模型看的文本块
 *   presentationMeta：给浏览器的卡片；无卡片工具不传
 */
const output = (schema: Record<string, any>, render: Render, presentationMeta?: PresentationMeta) => ({ schema, render, presentationMeta });

/** 字符串工具（无卡片）统一用这个 render。 */
const renderString: Render = (_a, v) => [{ type: "text", text: typeof v === "string" ? v : String(v ?? "") }];

/** 只留中文/英文/数字：与 query.mjs 的 cleanQuery 同口径（那边不导出，这里收一个小函数）。 */
const cleanText = (text: any): string => String(text ?? "").replace(/[^一-龥A-Za-z0-9]+/g, "");

function amountText(ing: any): string {
  if (ing.qualifier) return ing.qualifier;
  if (ing.amount) return ing.amount;
  return "";
}

// ───────── canonical 值 ─────────
// 「模型看什么」由这里定：值里只放有界、可回放的事实；文本由 render 从值派生。
// 值本身必须 JSON 可序列化、同输入同输出。

/** recipe_search 的单条命中（summaryLine 与 cardSearch 都从它派生）。
 *  0.4.2 R2b：omit 由 execute 按当前画像补上（配料级忌口 → 免 X 版），无画像约束时为空数组。 */
function hitValue(h: any, cons: any = null) {
  const r = h.recipe;
  return {
    id: r.id,
    title: r.title,
    book: r.book,
    cuisine: r.cuisine,
    chapter: r.chapter ?? "",
    page: r.page ?? null,
    minutes: estimateMinutes(r),
    servings: r.servingsBase ?? null,
    proteinPerServing: r.perServing?.proteinGrams ?? null,
    kcalPerServing: r.perServing?.kcal ?? null,
    tier: r.skill?.tier ?? null,
    mainIngredients: top(r.mainCanon, 4),
    features: r.features ?? "",
    blurb: r.blurb ?? "",
    // summaryLine 的「用料」行：取前 4 条；多出的用 ingredientCount 判断是否补「…」
    lineIngredients: top(r.ingredients, 4).map((i: any) => ({
      name: i.name ?? null,
      raw: i.raw ?? "",
      amount: amountText(i),
    })),
    ingredientCount: (r.ingredients ?? []).length,
    // R2b：[{ target, grams }]——配料级忌口，做的时候省去（render 出「免 X 版」）
    omit: cons ? omitInfoFor(r, cons) : [],
  };
}

/** recipe_get 的完整菜谱值。字段覆盖 render（原文/斤两/页码）与卡片（clip/top 前的全量）。
 *  0.4.2 R2b：omit（配料级忌口，省去即可）/ avoidMain（主料级忌口，本不该推荐）由 execute 按画像补。 */
function recipeValue(r: any, cons: any = null) {
  return {
    id: r.id,
    title: r.title,
    cuisine: r.cuisine,
    chapter: r.chapter ?? "",
    book: r.book,
    page: r.page ?? null,
    // 语料形态归一（0.7 语料里的三种老形状，宿主按 output.schema 严格校验，不归一整条就取不出）：
    //   - 国际册 seq 是数字（1），其余册是「一五」这类字符串；
    //   - recoveredTitle 是布尔旗标（菜名由目录补全），不是标题字符串；
    //   - 国际册 notes 是整段字符串，不是数组。
    seq: r.seq == null ? null : String(r.seq),
    recoveredTitle: r.recoveredTitle ? true : null,
    minutes: estimateMinutes(r),
    servings: r.servingsBase ?? null,
    protein: r.perServing?.proteinGrams ?? null,
    kcal: r.perServing?.kcal ?? null,
    salt: r.nutrition?.saltGrams ?? null,
    allergens: top(r.allergens, Number.MAX_SAFE_INTEGER),
    ingredients: (r.ingredients ?? []).map((i: any) => ({
      name: i.name,
      // 0.1.2 的 render 用 amount、卡片用 amount||qualifier；本库 qualifier 只与 amount 同时出现，合并后两者逐字一致
      amount: i.amount || i.qualifier || "",
      grams: i.grams ?? null,
      // F1：量缺失要分「原文就没写」(absent) 与「版面/OCR 丢了」(unparsed)——不静默填空
      amountMissing: i.amountMissing ?? null,
    })),
    steps: (r.steps ?? []).slice(),
    features: r.features ?? "",
    notes: Array.isArray(r.notes) ? r.notes.slice() : (typeof r.notes === "string" && r.notes.trim() ? [r.notes] : []),
    variants: (r.variants ?? []).filter((v: any) => v.verdict === "same_dish").flatMap((v: any) => v.others ?? []),
    skill: r.skill?.tier ?? null,
    blurb: r.blurb ?? "",
    nutrition: r.nutrition ?? null,
    // R2b 两级忌口：omit = 配料级（免 X 版：省去 X）；avoidMain = 主料级（菜单/检索不排，详情仅作参考）
    omit: cons ? omitInfoFor(r, cons) : [],
    avoidMain: cons ? mainAvoidFor(r, cons) : [],
  };
}

// ───────── render：从 canonical 值出来的人话 ─────────

/** 免 X 版提示行（R2b）：配料级忌口 → 省去 X（约 N g）。菜单/摇一桌/检索共用一个格式。 */
function omitLine(omit: any, indent: any): string {
  if (!omit?.length) return "";
  const names = omit.map((o: any) => o.target).join("/");
  const detail = omit.map((o: any) => `${o.target}（约 ${Math.round(o.grams)} g）`).join("、");
  return `${indent}免${names}版：省去 ${detail}`;
}

/** recipe_search 的 ok 分支：与 0.1.2 的 summaryLine 版式逐字一致；
 *  0.4.2 R2b 唯一的新增行是命中带 omit 时的「免 X 版」提示（配料级忌口，做法照旧、省去该料）。 */
function summaryLine(h: any, i: number): string {
  const ing = h.lineIngredients
    .map((x: any) => (x.name ? `${x.name}${x.amount ? ` ${x.amount}` : ""}` : x.raw))
    .join("、");
  return [
    `${i + 1}. ${h.title}（${h.cuisine}${h.chapter ? `·${h.chapter}` : ""}）${h.blurb}`,
    `   用料：${ing}${h.ingredientCount > 4 ? " …" : ""}`,
    h.features ? `   特点：${h.features.slice(0, 60)}` : "",
    omitLine(h.omit, "   "),
    `   id=${h.id}`,
  ].filter(Boolean).join("\n");
}

/** recipe_get 的 found 分支：与 0.1.2 的 recipeText 逐字一致（含页码、克数原文）。
 *  0.4.1 裁决 10（E2 S4）：page 缺失不再沉默——如实标注「整理版无页码」
 *  （2026-10-31 起南北册 706 条页码已从 pages 文件名接入，此标注只剩省册少数真缺页）。 */
function recipeTextFromValue(r: any): string {
  const head = `《${r.book}》${r.page ? ` p.${r.page}` : "（整理版无页码）"}${r.seq ? ` · 第${r.seq}条` : ""}${r.recoveredTitle ? "（菜名由目录补全）" : ""}`;
  const ing = r.ingredients
    .map((x: any) => {
      const miss = !x.amount && x.amountMissing
        ? (x.amountMissing === "absent" ? "（原文未写量）" : "（原文量未识别）")
        : "";
      return `- ${x.name}${x.amount ? ` ${x.amount}` : ""}${x.grams && x.amount ? `（≈${x.grams}g）` : ""}${miss}`;
    })
    .join("\n");
  const steps = r.steps.map((s: any, i: number) => `${i + 1}. ${s}`).join("\n");
  return [
    `# ${r.title}`,
    head,
    `${r.blurb ?? ""}${r.nutrition ? ` · 蛋白 ${r.nutrition.proteinGrams}g / 总 ${r.nutrition.kcal}kcal` : ""}`,
    "",
    "## 用料",
    ing || "（原文此处未识别到用料）",
    "",
    "## 制法",
    steps || "（原文此处未识别到制法）",
    r.features ? `\n## 特点\n${r.features}` : "",
    (r.notes ?? []).length ? `\n## 附注\n${r.notes.join("\n")}` : "",
    r.variants.length
      ? `\n## 其他版本\n同一道菜在别的分册还有 ${r.variants.length} 个版本：${r.variants.join("、")}`
      : "",
    "",
    "注：克数为按 1斤=500g、1两=50g、1钱=5g 折算；炸用油按附着量计入热量（原文标「约耗」的按耗去的量计）。",
  ].filter(Boolean).join("\n");
}

/** recipe_search 的非 ok 分支：hint 一句话 + 近邻行。 */
function renderSearchMiss(v: any): string {
  const lines = [v.hint?.text ?? ""];
  if (v.neighbors?.length) {
    lines.push("", "相近的：");
    for (const n of v.neighbors) lines.push(`  · ${n.title}（id=${n.id}）——${n.reason}`);
  }
  return lines.join("\n").trim();
}

/** recipe_get 的 not_found 分支：没找到 + 可执行建议。 */
function renderGetMiss(v: any): string {
  const lines = [v.hint?.text ?? "没找到这道菜。"];
  if (v.suggestions?.length) {
    lines.push("", "也许你想找的是：");
    for (const s of v.suggestions) lines.push(`  · ${s.title}（id=${s.id}）——${s.reason}`);
  }
  return lines.join("\n");
}

// ───────── 计划类文本（0.1.2 原文照搬，只改成从 canonical 值取） ─────────

/** 把算出来的计划变成能读的文字（不交给模型二次加工，避免数字被改） */
export function formatMenu(result: any): string {
  const mood = result.energy === "tired" ? "省事模式" : result.energy === "good" ? "有精力" : "日常";
  const lines = [`${result.days} 天菜单 · ${result.people} 人 · ${mood} · 种子 ${result.seed}`, ""];
  for (const day of result.plan) {
    lines.push(`第 ${day.day} 天`);
    for (const meal of day.meals) {
      lines.push(`  ${meal.name}（合计蛋白 ${meal.protein}g/人，热量 ${meal.kcal}kcal）`);
      for (const d of meal.dishes) {
        const tag = d.role === "protein" ? (d.hasMeat ? "荤" : "蛋白") : d.role === "veg" ? "素" : d.role === "soup" ? "汤" : "补";
        // 口径统一（0.4.1 裁决 1，E1 S2）：下锅的就是原方——菜单与采购清单都按原方份量说话，
        // 单人靠 portionNote 的「吃一半带饭」、多人靠选菜时份量贴近人数，不再出现「按 5 人份做」配「原方 4 人份量」的自相矛盾
        const serve = portionNote(d, result.people) ?? `按原方 ${d.servingsBase || 4} 人份做`;
        const badges = [
          d.minutes ? `约${d.minutes}分钟` : "",
          d.isWant ? "你念叨过" : "",
          d.recentDays != null ? `${d.recentDays}天前做过` : "",
        ].filter(Boolean).join(" · ");
        lines.push(`    [${tag}] ${d.title}（${d.cuisine}·${d.chapter}）· ${serve}${badges ? ` · ${badges}` : ""}`);
        const omit = omitLine(d.omit, "        ↳ ");
        if (omit) lines.push(omit);
        for (const note of d.tableNotes ?? []) lines.push(`        ↳ ${note}`);
      }
    }
    // 每日总盘子（§3.2.3）：对着天级目标说实话，缺早餐/主食的缺口摆出来
    const t = (result.dailyTotals ?? []).find((x: any) => x.day === day.day);
    if (t) {
      const pTxt = t.proteinTarget != null
        ? `（目标 ${t.proteinTarget}g${t.proteinGap == null ? "" : t.proteinGap < 0 ? `，差 ${-t.proteinGap}g` : t.proteinGap > 0 ? `，超 ${t.proteinGap}g` : "，刚好"}）`
        : "";
      const kTxt = t.kcalTarget != null
        ? `（目标 ${t.kcalTarget}${t.kcalGap == null ? "" : t.kcalGap >= 0 ? `，余 ${t.kcalGap}` : `，超 ${-t.kcalGap}`}）`
        : "";
      lines.push(`  第 ${day.day} 天合计：蛋白 ${t.protein}g${pTxt} · 热量 ${t.kcal} kcal${kTxt}`);
    }
    lines.push("");
  }
  lines.push("主食另配：米饭/面食按人数自备，不写进菜里。");
  if (result.breakfast?.advice?.length) {
    lines.push("");
    lines.push("早餐另配：");
    for (const a of result.breakfast.advice) lines.push(`  - ${a}`);
  }
  // 0.4.1 裁决 12：days=1 没有「顺延一天」可言，文案分开说
  lines.push(result.days > 1
    ? "哪天不想做就顺延一天，这不叫失败——菜单是备选，不是任务。"
    : "今天不想做就先不勉强，这不叫失败——菜单是备选，不是任务。");
  if (result.notes?.length) lines.push(`\n提示：\n  ${result.notes.join("\n  ")}`);
  return lines.join("\n");
}

export function formatShopping(s: any): string {
  const lines = ["采购清单", ""];
  const block = (title: any, items: any, withDays = false) => {
    if (!items?.length) return;
    lines.push(title);
    for (const i of items) {
      const days = withDays && i.days?.length ? `（第${i.days.join(",")}天）` : "";
      lines.push(`  ${i.name}  ${i.qty}${days}${i.note ? `  ${i.note}` : ""}`);
    }
    lines.push("");
  };
  block(s.buyOnce.label, s.buyOnce.items);
  for (const b of s.batches) block(b.label, b.items, true);
  block(s.dry?.label, s.dry?.items);
  block(s.staples?.label, s.staples?.items);
  block(s.other?.label, s.other?.items);
  block(s.selfMade?.label, s.selfMade?.items);
  block("蛋奶/豆制品", s.keep);
  lines.push("买回来先分装：肉按每餐一袋冷冻；叶菜两天内吃完，第三天起吃根茎/菌菇。");
  return lines.join("\n");
}

/** menu_shuffle 的 render；closed（这局摇完）只输出 hint + 退路。
 *  0.4.1 裁决 12（E1 Q10）：参数怎么传（excludeIds/rerollCount）是给模型的指令，留在工具
 *  description 与返回值里，不再漏进用户可见文本。 */
function formatShuffle(r: any): string {
  if (r.closed) {
    const lines = [`${r.people} 人 · ${r.combo} · 这局摇完了`, ""];
    lines.push(r.hint);
    lines.push("");
    lines.push("想不出就先不做：煮碗面卧个蛋、剩菜热一下也算一顿。真想再摇，就重新开一局，从头再摇两次。");
    return lines.join("\n");
  }
  const lines = [`${r.people} 人 · ${r.combo} · 第 ${r.rerollCount} 次${r.energy === "tired" ? " · 省事模式" : ""}`];
  for (const d of r.dishes) {
    const tag = d.role === "protein" ? (d.hasMeat ? "荤" : "蛋白") : d.role === "veg" ? "素" : d.role === "soup" ? "汤" : "配";
    const badges = [d.minutes ? `约${d.minutes}分钟` : "", d.isWant ? "你念叨过" : "", d.recentDays != null ? `${d.recentDays}天前做过` : ""].filter(Boolean).join(" · ");
    lines.push(`  [${tag}] ${d.title}（${d.cuisine}·${d.chapter}）${badges ? ` · ${badges}` : ""}`);
    if (d.story) lines.push(`      ${d.story}`);
    const omit = omitLine(d.omit, "      ↳ ");
    if (omit) lines.push(omit);
    for (const note of d.tableNotes ?? []) lines.push(`      ↳ ${note}`);
  }
  lines.push("");
  lines.push(r.hint);
  return lines.join("\n");
}

/** recommend 的 render（R20）：固定 3 个候选，每道「为什么推它」+ 主料 + 种类数/蛋白；
 *  结尾给下一步（选定 → recipe_get / show_card），不消耗随机挑战的次数。 */
function formatRecommend(v: any): RenderBlock[] {
  if (!v.candidates.length) return [{ type: "text", text: v.hint.text }];
  const sceneTxt = v.scene === "hungry" ? "饿的晚上" : v.scene === "learn" ? "学菜的晚上" : "日常晚饭";
  const occTxt = v.occasion === "banquet" ? " · 宴请" : "";
  const lines = [`${sceneTxt} · ${v.people} 人${occTxt} · 挑一道${Number.isFinite(v.maxMinutes) ? `（${v.maxMinutes} 分钟内）` : ""}`];
  v.candidates.forEach((d: any, i: number) => {
    lines.push(`${i + 1}. ${d.title}（${d.cuisine}${d.chapter ? `·${d.chapter}` : ""}）${d.isProtein ? "" : "（素）"}——${d.why}`);
    const main = d.mainIngredients.length ? d.mainIngredients.join("、") : "—";
    lines.push(`   主料：${main}${d.servings ? ` · 原方 ${d.servings} 人份` : ""} · id=${d.id}`);
    const omit = omitLine(d.omit, "   ");
    if (omit) lines.push(omit);
  });
  lines.push("");
  lines.push(v.hint.text);
  return [{ type: "text", text: lines.join("\n") }];
}

/** cook_rescue 的 render。0.4.1 裁决 7（E1 Q7）：文案与实际过滤分钟数一致——过滤 ≤30 分钟。 */
function formatRescue(v: any): string {
  const lines = ["今天不做大餐就不做，这不是欠账。"];
  if (v.dishes.length) lines.push(`三十分钟能出的：\n  ${v.dishes.join("\n  ")}`);
  if (v.leftovers) lines.push(`冰箱里还有 ${v.leftovers}，热一下、或者炒个饭，也算一顿。`);
  lines.push(v.fallback);
  return lines.join("\n");
}

/** show_card 的 render：告诉模型卡里有什么、用户能拿它干什么。 */
function renderBoard(v: any): string {
  if (!v.found) {
    const missing = v.missing?.length ? `没找到：${v.missing.join("、")}。` : "dishes 是空的。";
    return `${missing}先用 recipe_search 找到菜、拿 id 再传过来。`;
  }
  const lines = [`卡片已生成：《${v.title}》· ${v.dishes.length} 道菜${v.shopping.length ? ` · ${v.shopping.length} 项采购` : ""}`];
  for (const d of v.dishes) {
    lines.push(`  · ${d.title}（${d.cuisine}${d.chapter ? `·${d.chapter}` : ""}）${d.minutes ? ` ${d.minutes} 分钟` : ""}${d.protein ? ` · 蛋白 ${d.protein}g/人` : ""}`);
  }
  // Map<any, any>：键是动态分组名、值是拼出来的字符串数组（不写类型参数会让 .get(...) 变 unknown，严格模式过不了）
  const groups = new Map<any, any>();
  for (const s of v.shopping) {
    const g = s.group || "采购";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(`${s.name}${s.qty ? ` ${s.qty}` : ""}${s.note ? `（${s.note}）` : ""}`);
  }
  for (const [g, items] of groups) lines.push(`${g}：${items.join("、")}`);
  for (const n of v.notes) lines.push(`· ${n}`);
  if (v.missing?.length) lines.push(`没找到：${v.missing.join("、")}`);
  lines.push("卡片在对话里显示；用户可以点卡片上的「钉到侧栏」把它钉在右侧栏，做饭时当菜谱和采购清单看。");
  return lines.join("\n");
}

// ───────── 卡片投影 ─────────
// 浏览器看 card：只放「有界、可回放」的事实。形状与 0.1.2 冻结一致：
// 数组截断、字符串截断、不做 I/O、不读时钟——同一次调用重放必须得到同样的卡片。
const clip = (s: any, n: number): string => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const top = (arr: any, n: number): any[] => (Array.isArray(arr) ? arr.slice(0, n) : []);

export function cardSearchFromValue(v: any) {
  return {
    kind: "search",
    // 0.1.2 的卡片 total 是「命中数（过滤后）」；这里用 total - blocked - hidden 复算
    total: v.total - v.blocked - v.hidden,
    blocked: v.blocked,
    items: top(v.hits, 12).map((h: any) => ({
      id: h.id,
      title: h.title,
      cuisine: h.cuisine,
      chapter: h.chapter ?? "",
      minutes: h.minutes,
      protein: h.proteinPerServing ?? null,
      main: top(h.mainIngredients, 4),
      features: clip(h.features, 60),
      skill: h.tier ?? null,
    })),
  };
}

export function cardRecipeFromValue(r: any) {
  return {
    kind: "recipe",
    id: r.id,
    title: r.title,
    cuisine: r.cuisine,
    chapter: r.chapter ?? "",
    book: r.book,
    page: r.page ?? null,
    minutes: r.minutes,
    servings: r.servings,
    protein: r.protein ?? null,
    kcal: r.kcal ?? null,
    salt: r.salt ?? null,
    allergens: top(r.allergens, 6),
    ingredients: top(r.ingredients, 24).map((i: any) => ({
      name: i.name,
      amount: i.amount || "",
      grams: i.grams ?? null,
      amountMissing: i.amountMissing ?? null,
    })),
    steps: top(r.steps, 20).map((s: any) => clip(s, 220)),
    features: clip(r.features, 160),
    notes: top(r.notes, 4).map((s: any) => clip(s, 120)),
    variants: top(r.variants, 6),
    skill: r.skill ?? null,
  };
}

export function cardBoard(v: any) {
  return {
    kind: "board",
    title: clip(v.title, 40),
    dishes: top(v.dishes, 4).map((r: any) => cardRecipeFromValue(r)),
    shopping: top(v.shopping, 40).map((s: any) => ({
      group: s.group ? clip(s.group, 20) : null,
      name: clip(s.name, 40),
      qty: s.qty ? clip(s.qty, 30) : null,
      note: s.note ? clip(s.note, 60) : null,
    })),
    notes: top(v.notes, 6).map((n: any) => clip(n, 120)),
  };
}

export function cardPlan(result: any, recipeOf?: (id: string) => any) {
  return {
    kind: "plan",
    days: result.days,
    people: result.people,
    energy: result.energy ?? "normal",
    seed: result.seed,
    maxMinutes: result.maxMinutes ?? null,
    menu: top(result.plan, 7).map((d: any) => ({
      day: d.day,
      meals: top(d.meals, 2).map((m: any) => ({
        name: m.name,
        protein: m.protein,
        kcal: m.kcal,
        dishes: top(m.dishes, 4).map((x: any) => {
          // 0.7.5：菜单卡带全「用料 + 做法」——照着侧栏就能开火，不用再回对话里逐道取详情。
          const r = recipeOf && x.id ? recipeOf(x.id) : null;
          return {
            id: x.id,
            title: x.title,
            role: x.role,
            cuisine: x.cuisine,
            chapter: x.chapter ?? "",
            minutes: x.minutes ?? null,
            note: top(x.tableNotes, 2),
            want: Boolean(x.isWant),
            recent: x.recentDays ?? null,
            ingredients: r ? top(r.ingredients, 14).map((i: any) => ({ name: i.name, amount: i.amount || i.qualifier || "" })) : [],
            steps: r ? top(r.steps, 10).map((s: any) => clip(s, 180)) : [],
          };
        }),
      })),
    })),
    shopping: {
      buyOnce: top(result.shopping?.buyOnce?.items, 20).map((i: any) => ({ name: i.name, qty: i.qty })),
      batches: top(result.shopping?.batches, 3).map((b: any) => ({ label: b.label, items: top(b.items, 20).map((i: any) => ({ name: i.name, qty: i.qty, days: top(i.days, 7) })) })),
      staples: top(result.shopping?.staples?.items, 20).map((i: any) => ({ name: i.name, qty: i.qty })),
      other: top(result.shopping?.other?.items, 20).map((i: any) => ({ name: i.name, qty: i.qty })),
      dry: top(result.shopping?.dry?.items, 20).map((i: any) => ({ name: i.name, qty: i.qty })),
      selfMade: top(result.shopping?.selfMade?.items, 5).map((i: any) => ({ name: i.name, qty: i.qty })),
      keep: top(result.shopping?.keep, 10).map((i: any) => ({ name: i.name, qty: i.qty })),
    },
    notes: top(result.notes, 6).map((n: any) => clip(n, 120)),
  };
}

export function cardShuffle(r: any) {
  return {
    kind: "shuffle",
    people: r.people,
    combo: r.combo,
    rerollCount: r.rerollCount,
    energy: r.energy ?? "normal",
    askReason: Boolean(r.askReason),
    dishes: top(r.dishes, 4).map((d: any) => ({
      id: d.id,
      title: d.title,
      role: d.role,
      cuisine: d.cuisine,
      chapter: d.chapter ?? "",
      minutes: d.minutes ?? null,
      protein: d.proteinPerServing ?? null,
      want: Boolean(d.isWant),
      note: top(d.tableNotes, 2),
      story: clip(d.story, 80),
    })),
    hint: clip(r.hint, 160),
  };
}

export function cardRescue(dishes: any, fallback: any) {
  return {
    kind: "rescue",
    dishes: top(dishes, 4).map((d: any) => ({ name: d, })).map((x: any) => x.name),
    fallback: clip(fallback, 160),
  };
}

export function cardRecommend(v: any) {
  return {
    kind: "recommend",
    scene: v.scene,
    people: v.people,
    occasion: v.occasion ?? "daily",
    items: top(v.candidates, 3).map((d: any) => ({
      id: d.id,
      title: d.title,
      cuisine: d.cuisine,
      chapter: d.chapter ?? "",
      minutes: d.minutes,
      variety: d.variety,
      protein: d.proteinPerServing ?? null,
      kcal: d.kcalPerServing ?? null,
      skill: d.tier ?? null,
      isProtein: Boolean(d.isProtein),
      why: clip(d.why, 100),
      main: top(d.mainIngredients, 4),
      note: top(d.omit, 2).map((o: any) => `免${o.target}版：省去 ${o.target}（约 ${Math.round(o.grams ?? 0)} g）`),
    })),
    hint: clip(v.hint.text, 200),
  };
}

// ───────── JSON Schema（只声明实际会返回的形状） ─────────
// ⚠️ 宿主只支持受限的 JSON Schema 子集（dsh-app-boot 的 assertSupportedJsonSchema）：
//   - type 只能是单个字符串，**不支持 type 数组**；
//   - oneOf 不能与 properties/required/additionalProperties/items/enum/const 并列；
//   - 只允许 type/oneOf/properties/required/additionalProperties/items/enum/const +
//     description/title/default/examples 这些关键字。
// 所以「可空」不能写 type:["number","null"]，要写 oneOf:[{type:"number"},{type:"null"}]。
// 0.2.0 第一次装到宿主时就是因为 type 数组导致工具注册被拒、插件不激活；本地契约测试的
// 校验器比宿主宽松，没抓到——tools/contract-test.mjs 现在也按宿主子集校验 schema。
const nullable = (type: string) => ({ oneOf: [{ type }, { type: "null" }] });
const nullableNumber = nullable("number");
const nullableInteger = nullable("integer");
const nullableString = nullable("string");
const nullableObject = (properties: any, required?: string[], additionalProperties = false) => ({
  oneOf: [
    { type: "object", properties, ...(required ? { required } : {}), additionalProperties },
    { type: "null" },
  ],
});

const neighborSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    reason: { type: "string" },
  },
  required: ["id", "title", "reason"],
  additionalProperties: false,
};

const searchHintSchema = {
  type: "object",
  properties: {
    code: { type: "string", enum: ["ok", "no_hit", "no_anchor", "all_blocked"] },
    text: nullableString,
  },
  required: ["code", "text"],
  additionalProperties: false,
};

const omitItemSchema = {
  type: "object",
  properties: {
    target: { type: "string" },
    grams: nullableNumber,
  },
  required: ["target", "grams"],
  additionalProperties: false,
};

const searchHitSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    book: { type: "string" },
    cuisine: { type: "string" },
    chapter: { type: "string" },
    page: nullableNumber,
    minutes: { type: "number" },
    servings: nullableNumber,
    proteinPerServing: nullableNumber,
    kcalPerServing: nullableNumber,
    tier: nullableString,
    mainIngredients: { type: "array", items: { type: "string" } },
    features: { type: "string" },
    blurb: { type: "string" },
    lineIngredients: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: nullableString,
          raw: { type: "string" },
          amount: { type: "string" },
        },
        required: ["name", "raw", "amount"],
        additionalProperties: false,
      },
    },
    ingredientCount: { type: "integer" },
    // R2b：配料级忌口（免 X 版要省去的料）；无画像约束时为空数组
    omit: { type: "array", items: omitItemSchema },
  },
  required: ["id", "title", "book", "cuisine", "chapter", "page", "minutes", "servings", "proteinPerServing", "kcalPerServing", "tier", "mainIngredients", "features", "blurb", "lineIngredients", "ingredientCount", "omit"],
  additionalProperties: false,
};

const searchSchema = {
  type: "object",
  properties: {
    hits: { type: "array", items: searchHitSchema },
    total: { type: "integer" },
    blocked: { type: "integer" },
    hidden: { type: "integer" },
    libraryTotal: { type: "integer" },
    neighbors: { type: "array", items: neighborSchema },
    hint: searchHintSchema,
  },
  required: ["hits", "total", "blocked", "hidden", "libraryTotal", "neighbors", "hint"],
  additionalProperties: false,
};

const recipeValueSchema = nullableObject({
  id: { type: "string" },
  title: { type: "string" },
  cuisine: { type: "string" },
  chapter: { type: "string" },
  book: { type: "string" },
  page: nullableNumber,
  seq: nullableString,
  recoveredTitle: nullable("boolean"),
  minutes: { type: "number" },
  servings: nullableNumber,
  protein: nullableNumber,
  kcal: nullableNumber,
  salt: nullableNumber,
  allergens: { type: "array", items: { type: "string" } },
  ingredients: {
    type: "array",
    items: {
      type: "object",
      properties: {
        name: nullableString,
        amount: { type: "string" },
        grams: nullableNumber,
        amountMissing: nullableString,
      },
      required: ["name", "amount", "grams", "amountMissing"],
      additionalProperties: false,
    },
  },
  steps: { type: "array", items: { type: "string" } },
  features: { type: "string" },
  notes: { type: "array", items: { type: "string" } },
  variants: { type: "array", items: { type: "string" } },
  skill: nullableString,
  blurb: { type: "string" },
  nutrition: nullableObject({
    proteinGrams: nullableNumber,
    fatGrams: nullableNumber,
    kcal: nullableNumber,
    saltGrams: nullableNumber,
    oilGrams: nullableNumber,
  }, undefined, true),
  // R2b 两级忌口：omit = 配料级（省去即可）；avoidMain = 主料级（不推荐这道菜）
  omit: { type: "array", items: omitItemSchema },
  avoidMain: { type: "array", items: { type: "string" } },
}, ["id", "title", "cuisine", "chapter", "book", "page", "seq", "recoveredTitle", "minutes", "servings", "protein", "kcal", "salt", "allergens", "ingredients", "steps", "features", "notes", "variants", "skill", "blurb", "nutrition", "omit", "avoidMain"]);

const memorySchema = nullableObject({
  lastDays: nullableInteger,
  loved: { type: "boolean" },
  never: { type: "boolean" },
  want: { type: "boolean" },
}, ["lastDays", "loved", "never", "want"]);

const getHintSchema = nullableObject({
  code: { type: "string" },
  text: { type: "string" },
}, ["code", "text"]);

const getSchema = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    recipe: recipeValueSchema,
    memory: memorySchema,
    suggestions: { type: "array", items: neighborSchema },
    hint: getHintSchema,
  },
  required: ["found", "recipe", "suggestions"],
  additionalProperties: false,
};

const boardShoppingSchema = {
  type: "object",
  properties: {
    group: nullableString,
    name: { type: "string" },
    qty: nullableString,
    note: nullableString,
  },
  required: ["group", "name", "qty", "note"],
  additionalProperties: false,
};

const boardHintSchema = nullableObject({
  code: { type: "string" },
  text: { type: "string" },
}, ["code", "text"]);

const showCardSchema = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    title: { type: "string" },
    dishes: { type: "array", items: recipeValueSchema },
    shopping: { type: "array", items: boardShoppingSchema },
    notes: { type: "array", items: { type: "string" } },
    missing: { type: "array", items: { type: "string" } },
    hint: boardHintSchema,
  },
  required: ["found", "title", "dishes", "shopping", "notes", "missing", "hint"],
  additionalProperties: false,
};

const objectSchema = { type: "object", additionalProperties: true };
const stringSchema = { type: "string" };

// R20 recommend 的候选与返回值。固定 3 个候选（池子撑不起时如实少于 3，由 hint 说破）
const recommendCandidateSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    cuisine: { type: "string" },
    chapter: { type: "string" },
    book: { type: "string" },
    page: nullableNumber,
    minutes: { type: "number" },
    tier: nullableString,
    variety: { type: "integer" },
    proteinPerServing: nullableNumber,
    kcalPerServing: nullableNumber,
    servings: nullableNumber,
    mainIngredients: { type: "array", items: { type: "string" } },
    isProtein: { type: "boolean" },
    why: { type: "string" },
    omit: { type: "array", items: omitItemSchema },
    blurb: { type: "string" },
  },
  required: ["id", "title", "cuisine", "chapter", "book", "page", "minutes", "tier", "variety", "proteinPerServing", "kcalPerServing", "servings", "mainIngredients", "isProtein", "why", "omit", "blurb"],
  additionalProperties: false,
};

const recommendHintSchema = {
  type: "object",
  properties: {
    code: { type: "string", enum: ["ok", "thin", "empty"] },
    text: { type: "string" },
  },
  required: ["code", "text"],
  additionalProperties: false,
};

const recommendSchema = {
  type: "object",
  properties: {
    scene: { type: "string", enum: ["hungry", "daily", "learn"] },
    occasion: { type: "string", enum: ["daily", "banquet"] },
    people: { type: "integer" },
    energy: { type: "string" },
    maxMinutes: nullableNumber,
    intent: nullableString,
    candidates: { type: "array", items: recommendCandidateSchema },
    excludeIds: { type: "array", items: { type: "string" } },
    hint: recommendHintSchema,
  },
  required: ["scene", "occasion", "people", "energy", "maxMinutes", "intent", "candidates", "excludeIds", "hint"],
  additionalProperties: false,
};

function profileSummary(profile: any, presets: any, state: any = null): string {
  const lt = profile.longTerm ?? {};
  const c: any = resolveConstraints(profile, presets);
  const lines = [];
  lines.push(`家庭：${profile.household?.size ?? "?"} 人（大人 ${profile.household?.adults ?? "?"}、小孩 ${profile.household?.children ?? 0}）`);
  const likes = (lt.likes ?? []).map((l: any) => l.target).join("、") || "—";
  const dislikes = (lt.dislikes ?? []).map((d: any) => `${d.target}${d.hard ? "(硬)" : ""}`).join("、") || "—";
  const allergies = (lt.allergies ?? []).map((a: any) => `${a.target}${a.allergen ? `→${a.allergen}` : ""}`).join("、") || "—";
  lines.push(`长期：喜欢 ${likes}；不吃 ${dislikes}；过敏 ${allergies}`);
  const active = activePeriods(profile);
  if (active.length) {
    for (const p of active) {
      const preset = presets[p.preset ?? ""];
      lines.push(`周期：${p.label ?? preset?.label ?? p.preset}（${p.start ?? "—"} → ${p.end ?? "长期"}）${preset?.note ? ` · ${preset.note}` : ""}`);
    }
  } else {
    lines.push("周期：当前没有生效中的阶段性需求");
  }
  const sk = profile.skills ?? {};
  lines.push(`技能：顺手 ${(sk.confident ?? []).join("、") || "—"}；不碰 ${(sk.avoid ?? []).join("、") || "—"}`);
  lines.push(`设备：${(profile.equipment ?? []).join("、") || "—"}`);
  const eff = [];
  if (c.proteinTarget) eff.push(`蛋白 ≥${c.proteinTarget}g/人/餐`);
  if (c.kcalTarget) eff.push(`热量 ≤${c.kcalTarget}kcal/人/餐`);
  if (c.saltTarget) eff.push(`盐 ≤${c.saltTarget}g/人/餐`);
  eff.push(`难度只收 ${[...c.allowTiers].join("/")}`);
  lines.push(`当前生效约束：${eff.join("；")}`);
  // R2b：忌口两级——让模型知道「忌 X」不是把含 X 的菜全毙，主料换菜、配料省去
  if (c.avoidCanon?.size) lines.push(`忌口（两级语义）：${[...c.avoidCanon].join("、")}——主料含它们的菜会被换掉，配料级的菜照常推荐但省去该料（免 X 版）`);
  if (state) {
    const wants = openWants(state);
    if (wants.length) lines.push(`想吃：${wants.map((w: any) => w.title).filter(Boolean).join("、")}`);
    const left = leftoversLine(state);
    if (left) lines.push(`冰箱里还有：${left}`);
    const v = verdicts(state);
    if (v.never.size) lines.push(`不再做：${[...v.never].filter((x: any) => !/-\d{3}$/.test(x)).join("、")}`);
    const cooks = (state.cookLog ?? []).length;
    if (cooks) lines.push(`做饭记录：${cooks} 次（最近一次 ${state.cookLog.at(-1)?.date ?? "?"}）`);
  }
  if (profile.updatedAt) lines.push(`更新于 ${profile.updatedAt}`);
  return lines.join("\n");
}

function makeContext(config: any) {
  // 语料解析顺序：配置的 dataDir → 包内 data/（仓库布局）→ 都没有则回退随包
  // data-sample（示例语料，只读地"能跑起来"）。回退时可写状态挪到
  // ~/.dsh/recipe-homie/，绝不写进 node_modules。
  const hasCorpus = (dir: string) => existsSync(join(dir, "recipes.processed.jsonl")) || existsSync(join(dir, "recipes.jsonl"));
  const requested = config.dataDir || DEFAULT_DATA;
  const sampleDir = join(PACKAGE_ROOT, "data-sample");
  const sampleMode = !hasCorpus(requested) && hasCorpus(sampleDir);
  const dataDir = sampleMode ? sampleDir : requested;
  const stateDir = sampleMode ? join(homedir(), ".dsh", "recipe-homie") : dirname(requested);
  const profileFile = config.profileFile || join(stateDir, "profile.json");
  const stateFile = config.stateFile || join(stateDir, "user-state.json");
  const lessonsFile = join(stateDir, "lessons.json");
  // 桌宠联动最容易卡在「配置表单在哪」：额外允许 dataDir 上一级放一份 pet.json，
  // 文件里的字段覆盖插件配置——不依赖插件管理页也能开。
  const petFile = join(stateDir, "pet.json");
  // auto 模式首次接通的上线问候只说一次：标记落在状态目录。
  const petGreetFile = join(stateDir, "pet-greeted");
  const presetsFile = join(dataDir, "presets.json");
  let book: any = null;
  let planner: any = null;
  let profile: any = null;
  let state: any = null;
  let profileStamp: string | null = null;
  let profileMtime: number | null = null;

  const getBook = () => {
    if (!book) book = new RecipeBook(dataDir);
    else book.ensureFresh();
    return book;
  };
  const getPresets = () => (existsSync(presetsFile) ? JSON.parse(readFileSync(presetsFile, "utf8")).presets : {});
  /**
   * 画像热插拔：每次读都看一眼 profile.json 的 mtime，变了就整份重载。
   * 改文件不用重启宿主（和数据文件的 ensureFresh 同一套做法）；读坏了
   * loadProfile 会退回默认画像，不会让工具挂掉。
   */
  const profileMtimeNow = () => {
    try { return statSync(profileFile).mtimeMs; } catch { return 0; }
  };
  const getProfile = () => {
    const stamp = profileMtimeNow();
    if (!profile || stamp !== profileMtime) {
      profile = loadProfile(profileFile);
      profileMtime = stamp;
    }
    return profile;
  };
  const getState = () => {
    if (!state) state = loadState(stateFile);
    return state;
  };
  const getPlanner = () => {
    const stamp = JSON.stringify(getProfile()) + JSON.stringify(getState()) + getBook().mtime;
    if (!planner || profileStamp !== stamp) {
      planner = new Planner(getBook(), getProfile(), getPresets(), getState());
      planner.refresh();
      profileStamp = stamp;
    }
    return planner;
  };
  const save = (p: any) => {
    profile = saveProfile(profileFile, p);
    profileMtime = profileMtimeNow();
    planner = null;
    return profile;
  };
  const saveState = (s: any) => {
    state = saveStateFile(stateFile, s);
    planner = null;
    return state;
  };
  const planFile = join(sampleMode ? stateDir : dataDir, "last-plan.json");
  const savePlan = (result: any) => {
    try {
      mkdirSync(dirname(planFile), { recursive: true });
      writeFileSync(planFile, JSON.stringify(result, null, 1), "utf8");
    } catch { /* 存不下也不影响回答 */ }
  };
  /** 面板首屏要「最近一次计划」：直接读回 savePlan 落的那份，不另存状态。 */
  const readPlan = () => {
    try {
      return existsSync(planFile) ? JSON.parse(readFileSync(planFile, "utf8")) : null;
    } catch {
      return null;
    }
  };

  return { getBook, getPresets, getProfile, getState, getPlanner, save, saveState, savePlan, readPlan, profileFile, stateFile, lessonsFile, petFile, petGreetFile, sampleMode };
}

export function registerTools(ctx: HostContext, config: any = {}, shared: any = null) {
  // 面板与工具共用同一个上下文实例：同一份 RecipeBook 缓存、同一份画像 mtime 热载。
  const c: any = shared ?? makeContext(config);

  const search = {
    name: "recipe_search",
    description: [
      "在《中国菜谱》各省分册里找老菜谱（1970–80 年代原配比）。",
      "默认按用户画像过滤：过敏原、明确不吃、做不了的技法都会被剔除；",
      "画像里没有的东西不会影响结果。找完用 recipe_get 取完整做法。",
      "intent=fast 用于「饿的晚上」（快、家常、35 分钟内）；intent=learn 用于「学菜的晚上」（放开难度，允许要练的菜）。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        ingredients: { type: "array", items: { type: "string" }, description: "手头食材，如 [\"五花肉\",\"冬笋\"]；默认全部命中，match=any 则任一命中。" },
        cuisine: { type: "string", description: "分册：上海、北京、江苏、浙江、广东、安徽、山东、湖北、湖南、陕西，以及 南北、大众、国际（没有四川等分册）。" },
        chapter: { type: "string", description: "书的分类：肉菜类、水产菜类、禽蛋菜类、野味菜类、甜菜类、素菜类、其他菜类。" },
        method: { type: "string", description: "技法，如 蒸、烧、炒、炸、炖、焖、爆。" },
        flavor: { type: "string", description: "口味，如 咸鲜、糖醋、麻辣、香酥、酸甜。" },
        q: { type: "string", description: "自由关键词（菜名或特点里的词）。" },
        match: { type: "string", enum: ["all", "any"], description: "多食材匹配方式，默认 all。" },
        skillTier: { type: "string", enum: ["easy", "learn", "hard"], description: "难度：easy 好上手 / learn 要练 / hard 费工。" },
        minProtein: { type: "number", description: "每人蛋白下限（g），找高蛋白菜用。" },
        maxKcal: { type: "number", description: "每人热量上限（kcal），减脂用。" },
        respectProfile: { type: "boolean", description: "是否按用户画像过滤，默认 true。用户明确说“不管忌口”时才关掉。" },
        limit: { type: "integer", description: "返回条数，默认 8，上限 50。" },
        intent: { type: "string", enum: ["fast", "learn"], description: "fast=饿的晚上，快、家常、35 分钟内；learn=学菜的晚上，可以挑战硬菜/考据。" },
      },
      additionalProperties: false,
    },
    async execute(args: {
      ingredients?: any;
      cuisine?: any;
      chapter?: any;
      method?: any;
      flavor?: any;
      q?: any;
      match?: any;
      skillTier?: any;
      minProtein?: any;
      maxKcal?: any;
      respectProfile?: any;
      limit?: any;
      intent?: any;
    } = {}) {
      const book = c.getBook();
      const limit = Math.min(50, Math.max(1, Number(args.limit) || Number(config.limit) || 8));
      const intent = args.intent === "fast" || args.intent === "learn" ? args.intent : null;
      const query = {
        ingredients: Array.isArray(args.ingredients) ? args.ingredients : args.ingredients ? [String(args.ingredients)] : [],
        cuisine: args.cuisine || undefined,
        chapter: args.chapter || undefined,
        method: args.method || undefined,
        flavor: args.flavor || undefined,
        q: args.q || undefined,
        match: args.match === "any" ? "any" : "all",
        // intent=fast 补一个 easy 下限（显式 skillTier 优先）；learn 不加过滤
        skillTier: args.skillTier || (intent === "fast" ? "easy" : undefined),
        minProtein: args.minProtein ?? undefined,
        maxKcal: args.maxKcal ?? undefined,
      };

      const { hits, total } = book.searchWithTotal(query);
      const prof = c.getProfile();
      const libraryTotal = book.recipes.length;
      let filtered = hits;
      let blocked = 0;        // 画像硬约束（过敏/忌口/难度/技法口味/热量硬挡）
      let hiddenBulk = 0;     // 批量配方/疑似串行菜（0.4.1 裁决 2，E3 S-F）
      let hiddenKitchen = 0;  // 野味/贵价食材（0.4.1 裁决 4，与 practical() 同源）
      let allergenGuard = 0;  // 标题含虾/蟹/贝而标签未标的防御拦截（0.4.1 裁决 3，E3 S-E）

      // 用户点名的词不做厨房排除：q=鱼肚 就是要鱼肚，别拿「贵价」挡回去（B2 只管顺带浮上来的）
      const named = cleanText(args.q) + (Array.isArray(args.ingredients) ? args.ingredients : args.ingredients ? [String(args.ingredients)] : [])
        .map((s: any) => cleanText(s)).join("");
      const kitchenExcluded = (r: any) => {
        if (/野味/.test(r.chapter ?? "") && !named.includes("野味")) return true;
        const words: string[] = [];
        if (prof.kitchen?.excludeExotic !== false) words.push(...EXOTIC_INGREDIENTS);
        if (prof.kitchen?.excludeLuxury !== false) words.push(...LUXURY_INGREDIENTS);
        return words.some((w: any) => !named.includes(w)
          && ((r.title ?? "").includes(w) || (r.ingredients ?? []).some((i: any) => (i.name ?? "").includes(w) || i.canon === w)));
      };

      // 过滤顺序（0.4.1）：批量/串行 → 画像 → 厨房。bulk 先分桶，61kg 的馆子批量方
      // 无论难不难都记在「隐藏」上，hint 才说得清（口径与菜单层 practical() 一致）。
      // respectProfile=false 时全部放开（0.4.1 裁决 4：厨房排除也不再兜底）。
      let cons: any = null; // R2b：留着给 hitValue 标「免 X 版」（配料级忌口）
      if (args.respectProfile !== false) {
        cons = resolveConstraints(prof, c.getPresets());
        if (intent === "learn") cons.allowTiers = new Set([...cons.allowTiers, "learn", "hard"]); // 学菜的晚上放开难度档
        const keep = [];
        for (const h of hits) {
          if (h.recipe.bulk || h.recipe.suspectTitle) { hiddenBulk++; continue; }
          const s: any = scoreRecipe(h.recipe, cons);
          if (s.score === -Infinity) {
            blocked++;
            if (s.blocked.some((b: any) => b.includes("防御拦截"))) allergenGuard++;
            continue;
          }
          if (kitchenExcluded(h.recipe)) { hiddenKitchen++; continue; }
          keep.push(h);
        }
        filtered = keep;
      }

      // intent=fast：35 分钟内才值得饿着肚子等（§3.6，execute 内过滤，不动 query 层）
      if (intent === "fast") {
        filtered = filtered.filter((h: any) => estimateMinutes(h.recipe) <= 35);
      }

      const hidden = hiddenBulk + hiddenKitchen;
      const base = { total, blocked, hidden, libraryTotal };

      // 分支 4：有命中但全被策略挡掉
      if (!filtered.length && (blocked > 0 || hidden > 0)) {
        const why = blocked > 0 ? "忌口/难度" : hiddenBulk > 0 ? "批量配方/疑似串行" : "野味/贵价食材";
        const relax = blocked > 0 || hiddenBulk > 0
          ? "想全看看也行，跟我说一句「这次不看忌口」——但那会连过敏一起放开，慎用。"
          : "想见见世面也行，跟我说一声，或者把画像里「不排野味/贵价」的设置关掉再搜。";
        return {
          ...base,
          hits: [],
          neighbors: [],
          hint: { code: "all_blocked", text: `找到 ${total} 道，可惜都被「${why}」先挡下了。${relax}` },
        };
      }

      // 分支 2/3：零命中。有锚点 → no_hit；连锚点都没有 → no_anchor。近邻只为 no_hit 找。
      if (!filtered.length) {
        // 覆盖范围（0.4.1 裁决 9，E2 O9）：「南北」是书名不是省名，单列出来；
        // 大众/国际是现代菜谱批次，不算省分册——清单必须从数据来，不能按文档想象（v1 评测 F3：
        // 描述里写着「四川」，而库里根本没有四川分册）。并说破「为什么没有佛跳墙」：不是检索不好，
        // 是这套书没有福建/四川分册。
        const facets = book.facetsOf();
        const PROVINCES = ["上海", "北京", "江苏", "浙江", "广东", "安徽", "山东", "湖北", "湖南", "陕西"];
        const provinces = facets.cuisines.filter((x: any) => PROVINCES.includes(x));
        const others = facets.cuisines.filter((x: any) => !PROVINCES.includes(x) && x !== "南北");
        const coverage = `《中国菜谱》${provinces.length} 个省分册（${provinces.join("、")}）+《中国南北名菜谱》${
          others.length ? `+《${others.join("》《")}》` : ""
        }，暂无四川、闽菜等分册，所以没有佛跳墙这类川闽菜${
          c.sampleMode ? "。⚠️ 当前跑在随包示例语料上（不是全库）——在 profile 的 cordis.patch.yml 给 recipe-homie 条目配 dataDir 指向完整语料目录，重启即可查全" : ""
        }`;
        const missingVolume = query.cuisine && !facets.cuisines.includes(String(query.cuisine))
          ? `库里没有「${String(query.cuisine)}」分册。`
          : "";
        const analysis = args.q ? book.analyzeQuery(String(args.q)) : { ingredients: [], methods: [], literal: false };
        const anchor = analysis.methods[0] ?? analysis.ingredients[0] ?? (analysis.literal && args.q ? String(args.q) : null);
        const neighbors = anchor && args.q
          ? top(book.neighbors(String(args.q), { limit: 5, cuisine: query.cuisine, chapter: query.chapter, method: query.method }), 5)
          : [];
        if (!anchor) {
          return {
            ...base,
            hits: [],
            neighbors: [],
            hint: {
              code: "no_anchor",
              text: `${missingVolume}咱们书架上还没有这道菜，也找不到能搭上边的同类。覆盖范围：${coverage}。想要类似的可以试试技法词（清汤/蒸/煨/坛），或者告诉我你今天想吃个什么路子，我来想办法。`,
            },
          };
        }
        const label = analysis.methods[0] ? `「${analysis.methods[0]}」` : analysis.ingredients[0] ? `「${analysis.ingredients[0]}」` : `「${String(args.q).trim()}」`;
        const found = neighbors.length ? `；按${label}找到这些：${neighbors.map((n: any) => n.title).join("、")}` : "";
        return {
          ...base,
          hits: [],
          neighbors,
          hint: {
            code: "no_hit",
            text: `${missingVolume}没有这道菜${found}。不急——换个叫法、或把部位词去掉再试试。覆盖范围：${coverage}。`,
          },
        };
      }

      // 分支 1：ok。hint 从此可能带话（0.4.1）：
      //   弱命中（裁决 8）：q 整串在标题/用料/特点里字面不中——库内没有这道菜，
      //   结果全是相近字词放宽出来的，必须先说破，别装作命中（q=红烧肉 235 条 top1 烧肉三鲜）。
      //   隐藏说明（裁决 2/3）：批量配方与防御拦截各记一句，数字口径与菜单层一致。
      const notes = [];
      if (c.sampleMode) notes.push("现在查的是随包示例语料，不是全库（要接全库：给 recipe-homie 配 dataDir）");
      if (args.q && !book.analyzeQuery(String(args.q)).literal) {
        notes.push(`没有完全命中「${String(args.q).trim()}」——库里还没收录这道菜，下面是按相近字词放宽找的，先看看对不对味`);
      }
      if (hiddenBulk > 0) notes.push(`已隐藏 ${hiddenBulk} 道批量配方/疑似串行菜（想看全的跟我说一声就行）`);
      if (allergenGuard > 0) notes.push(`另有 ${allergenGuard} 道标题含虾/蟹/贝但过敏原未标注，已按你的过敏防御过滤`);
      return {
        ...base,
        hits: top(filtered, limit).map((h: any) => hitValue(h, cons)),
        neighbors: [],
        hint: { code: "ok", text: notes.length ? `${notes.join("；")}。` : null },
      };
    },
    output: output(
      searchSchema,
      (_a, v) => {
        if (v.hits.length) {
          // 0.4.1 裁决 8：弱命中/隐藏说明前置——先说破「没有完全命中」，再列结果
          const head = `命中 ${v.total - v.blocked - v.hidden} 道${v.blocked ? `（另有 ${v.blocked} 道按忌口/难度过滤）` : ""}（共 ${v.libraryTotal} 道）`;
          const pre = v.hint?.text ? `${v.hint.text}\n\n` : "";
          return [{ type: "text", text: [pre + head, "", ...v.hits.map(summaryLine)].join("\n") }];
        }
        return [{ type: "text", text: renderSearchMiss(v) }];
      },
      // 卡片只在 ok 分支投影：零命中/all_blocked 的价值全在 render 的 hint 里，
      // 返回空 search 卡只会渲染「命中 0 道」的空框，让 UI 回退 generic 文本更好（Lead 裁决）。
      (_a, v) => (v.hint?.code === "ok" ? cardSearchFromValue(v) : null),
    ),
  };

  const get = {
    name: "recipe_get",
    description: "取一道菜的完整原文：原始斤两配比（附克数）、分步做法、特点、出处页码、蛋白与份量。",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "菜谱 id，如 上海-001。" },
        title: { type: "string", description: "菜名，可模糊匹配。" },
      },
      additionalProperties: false,
    },
    async execute(args: { id?: any; title?: any } = {}) {
      const book = c.getBook();
      const r = args.id ? book.get(String(args.id)) : args.title ? book.findTitle(String(args.title)) : null;
      if (!r) {
        const q = String(args.title ?? args.id ?? "").trim();
        const suggestions = q ? top(book.neighbors(q, { limit: 3 }), 3) : [];
        return {
          found: false,
          recipe: null,
          suggestions,
          hint: {
            code: "not_found",
            text: "没找到这道菜。菜名对不上的时候，先用搜索按名字或食材找一找，拿到结果再回来看它。",
          },
        };
      }
      const st = c.getState();
      const recent = recentCooks(st);
      const v = verdicts(st);
      const wants = openWants(st);
      const days = Math.min(recent.byId.get(r.id) ?? 999, recent.byTitle.get(r.title) ?? 999);
      const memory = {
        lastDays: days <= 30 ? days : null,
        loved: v.loved.has(r.id) || v.loved.has(r.title),
        never: v.never.has(r.id) || v.never.has(r.title),
        want: wants.some((w: any) => w.title === r.title),
      };
      // R2b：对着画像算这道菜的两级忌口——配料级给「免 X 版」提示，主料级说明为何不推荐
      const cons: any = resolveConstraints(c.getProfile(), c.getPresets());
      return { found: true, recipe: recipeValue(r, cons), memory, suggestions: [] };
    },
    output: output(
      getSchema,
      (_a, v) => {
        if (!v.found) return [{ type: "text", text: renderGetMiss(v) }];
        const lines = [recipeTextFromValue(v.recipe)];
        // R2b 两级忌口提示：配料级 →「免 X 版：省去 X」；主料级 → 说明菜单不排这道
        if (v.recipe.avoidMain?.length) {
          lines.push(`提醒：这道菜的主料含你忌口的 ${v.recipe.avoidMain.join("、")}——主料省了就不是这道菜，菜单和检索都不会推荐它，做法仅作参考。`);
        }
        if (v.recipe.omit?.length) {
          lines.push(`${omitLine(v.recipe.omit, "")}——配料级的量，按做法做到放${v.recipe.omit.length > 1 ? "这些料" : "这料"}的那步直接跳过即可。`);
        }
        const m = v.memory ?? {};
        if (m.lastDays != null && m.lastDays <= 30) {
          lines.push(`\n上次做过：${m.lastDays === 0 ? "今天" : `${m.lastDays} 天前`}${m.never ? "（你说过以后不做了）" : m.loved ? "（你说好吃）" : ""}`);
        }
        if (m.want) lines.push("你之前念叨过想吃这道。");
        lines.push(`预计 ${v.recipe.minutes} 分钟。`);
        return [{ type: "text", text: lines.join("\n") }];
      },
      (_a, v) => (v.found ? cardRecipeFromValue(v.recipe) : null),
    ),
  };

  const show = {
    name: "profile_show",
    description: "看当前用户画像：家庭人数、长期喜恶、过敏、生效中的周期性需求、技能与设备、以及此刻真正生效的约束。",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute() {
      return profileSummary(c.getProfile(), c.getPresets(), c.getState());
    },
    output: output(stringSchema, renderString),
  };

  const update = {
    name: "profile_update",
    description: [
      "改用户画像。区分两件事：长期偏好（喜欢/讨厌/过敏/饮食方式）进 longTerm，",
      "阶段需求（最近健身、孕期、减脂）进 periods 并带时间窗口。",
      "用完把改动说给用户听，尤其是过敏这类硬约束。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["set_household", "like", "dislike", "allergy", "remove", "set_skills", "set_diet", "set_kitchen", "add_period", "end_period", "set_equipment", "add_want", "satisfy_want", "add_note"],
          description: "要做的改动。add_want=记下想吃的东西；satisfy_want=那个念头实现了；add_note=记一句关于吃的闲话。",
        },
        target: { type: "string", description: "食材或类别名，如 猪肉、大蒜、虾。remove 时填要删的值；end_period 时填标签。" },
        kind: { type: "string", enum: ["like", "dislike", "allergy", "avoid"], description: "remove 时指定删哪一类。" },
        allergen: { type: "string", description: "allergy 用：甲壳类/贝类/鱼类/蛋类/乳/大豆/花生/坚果/芝麻/小麦。" },
        hard: { type: "boolean", description: "dislike 用：true = 完全不要出现。" },
        weight: { type: "number", description: "偏好强度，默认 like +2、dislike -2。" },
        size: { type: "integer", description: "set_household 用：总人数。" },
        adults: { type: "integer", description: "set_household 用：大人数。" },
        children: { type: "integer", description: "set_household 用：小孩数。" },
        confident: { type: "array", items: { type: "string" }, description: "set_skills 用：做得顺手的技法。" },
        avoid: { type: "array", items: { type: "string" }, description: "set_skills 用：不想碰的技法。" },
        willing: { type: "array", items: { type: "string" }, description: "set_skills 用：愿意学的难度 tier（learn/hard）。" },
        diet: { type: "object", description: "set_diet 用，如 {vegetarian:true}、{noPork:true}、{noSeafood:true}、{noBeef:true}。" },
        kitchen: { type: "object", description: "set_kitchen 用，如 {excludeExotic:false}、{excludeLuxury:false}。" },
        equipment: { type: "array", items: { type: "string" }, description: "set_equipment 用：家里的设备。" },
        preset: { type: "string", enum: ["fitness", "fat_loss", "pregnancy", "low_salt", "low_fat", "kids", "vegetarian"], description: "add_period 用：场景模板。" },
        label: { type: "string", description: "add_period 用：给这段时间起个名，如 备赛、产后。" },
        start: { type: "string", description: "add_period 用：开始日期 YYYY-MM-DD，默认今天。" },
        end: { type: "string", description: "add_period 用：结束日期 YYYY-MM-DD。" },
        days: { type: "integer", description: "add_period 用：从今天起持续几天（和 end 二选一）。" },
        goals: { type: "object", description: "add_period 用：覆盖模板目标，如 {proteinPerServing:40}。" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    async execute(args: {
      action?: any;
      target?: any;
      kind?: any;
      allergen?: any;
      hard?: any;
      weight?: any;
      size?: any;
      adults?: any;
      children?: any;
      confident?: any;
      avoid?: any;
      willing?: any;
      diet?: any;
      kitchen?: any;
      equipment?: any;
      preset?: any;
      label?: any;
      start?: any;
      end?: any;
      days?: any;
      goals?: any;
      note?: any;
    } = {}) {
      const p = structuredClone(c.getProfile());
      const a = String(args.action);
      const today = new Date().toISOString().slice(0, 10);

      // 「想吃的」和「随口一句」进的是 state，不是画像
      if (a === "add_want" || a === "satisfy_want" || a === "add_note") {
        const s = structuredClone(c.getState());
        const target = String(args.target ?? "").trim();
        if (!target) return "需要 target：想吃的那道菜，或要记的那句话。";
        if (a === "add_want") {
          s.wants = [...(s.wants ?? []).filter((w: any) => w.title !== target), { title: target, note: args.note ?? "", addedAt: today, satisfiedAt: null }];
        } else if (a === "satisfy_want") {
          let hit = false;
          s.wants = (s.wants ?? []).map((w: any) => {
            if (!w.satisfiedAt && (w.title === target || w.title?.includes(target) || target.includes(w.title))) {
              hit = true;
              return { ...w, satisfiedAt: today };
            }
            return w;
          });
          if (!hit) return `「${target}」这条想吃记录已经划掉了。想看看现在还惦记着哪些菜，跟我说一声就行。`;
        } else {
          s.notes = [...(s.notes ?? []), { date: today, text: target }];
        }
        c.saveState(s);
        return `记下了。\n\n${profileSummary(c.getProfile(), c.getPresets(), c.getState())}`;
      }

      if (a === "set_household") {
        p.household = { ...p.household, size: Number(args.size ?? p.household.size), adults: Number(args.adults ?? p.household.adults ?? args.size ?? p.household.size), children: Number(args.children ?? p.household.children ?? 0) };
      } else if (a === "like" || a === "dislike" || a === "allergy") {
        const target = String(args.target ?? "").trim();
        if (!target) return "需要 target：要记的食材名。";
        if (a === "allergy") {
          p.longTerm.allergies = [...(p.longTerm.allergies ?? []).filter((x: any) => x.target !== target), { target, allergen: args.allergen ?? null }];
        } else if (a === "like") {
          p.longTerm.likes = [...(p.longTerm.likes ?? []).filter((x: any) => x.target !== target), { target, weight: Number(args.weight ?? 2) }];
        } else {
          p.longTerm.dislikes = [...(p.longTerm.dislikes ?? []).filter((x: any) => x.target !== target), { target, weight: Number(args.weight ?? -2), hard: Boolean(args.hard) }];
        }
      } else if (a === "remove") {
        const target = String(args.target ?? "");
        const kind = String(args.kind ?? "dislike");
        const key = kind === "allergy" ? "allergies" : kind === "like" ? "likes" : kind === "avoid" ? "avoid" : "dislikes";
        p.longTerm[key] = (p.longTerm[key] ?? []).filter((x: any) => x.target !== target);
      } else if (a === "set_skills") {
        p.skills = {
          confident: Array.isArray(args.confident) ? args.confident : p.skills.confident,
          avoid: Array.isArray(args.avoid) ? args.avoid : p.skills.avoid,
          willing: Array.isArray(args.willing) ? args.willing : p.skills.willing,
        };
      } else if (a === "set_diet") {
        p.longTerm.diet = { ...p.longTerm.diet, ...(args.diet ?? {}) };
      } else if (a === "set_kitchen") {
        p.kitchen = { ...(p.kitchen ?? {}), ...(args.kitchen ?? {}) };
      } else if (a === "set_equipment") {
        p.equipment = Array.isArray(args.equipment) ? args.equipment : p.equipment;
      } else if (a === "add_period") {
        const preset = String(args.preset ?? "");
        if (!c.getPresets()[preset]) return `preset 必须是：${Object.keys(c.getPresets()).join("、")}`;
        const end = args.end ?? (args.days ? new Date(Date.now() + Number(args.days) * 86400000).toISOString().slice(0, 10) : null);
        p.periods = [...(p.periods ?? []).filter((x: any) => x.label !== (args.label ?? c.getPresets()[preset].label)), {
          id: `${preset}-${today}`,
          label: args.label ?? c.getPresets()[preset].label,
          preset,
          start: args.start ?? today,
          end,
          goals: args.goals ?? {},
          avoidCanon: [],
          avoidMethods: [],
        }];
      } else if (a === "end_period") {
        const key = String(args.target ?? args.label ?? "");
        const before = (p.periods ?? []).length;
        p.periods = (p.periods ?? []).filter((x: any) => x.label !== key && x.preset !== key);
        if (p.periods.length === before) return `没有找到叫「${key}」的周期设置。用 profile_show 看看现有哪些。`;
      } else {
        return `不认识的 action：${a}`;
      }

      c.save(p);
      return `已更新。\n\n${profileSummary(c.getProfile(), c.getPresets(), c.getState())}`;
    },
    output: output(stringSchema, renderString),
  };

  const cookLog = {
    name: "cook_log",
    description: [
      "记一顿真的做过饭：做了什么、好不好吃、剩下什么。",
      "记过之后我会记得——说好吃的高频出现，说不再做的不再推，最近做过的两周内少推；剩下的料会从下次采购里扣掉。",
      "只是记录，不做评价、不打分、不算连续天数。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "菜谱 id（可选，和 title 二选一）。" },
        title: { type: "string", description: "菜名（可模糊匹配；也可以是自己做的、书里没有的菜）。" },
        verdict: { type: "string", enum: ["loved", "ok", "never"], description: "loved 好吃 / ok 还行 / never 以后别做了。" },
        note: { type: "string", description: "一句备注，比如「盐放多了」「孩子没吃」。" },
        date: { type: "string", description: "日期 YYYY-MM-DD，默认今天。" },
        people: { type: "integer", description: "这顿几个人吃。" },
        leftovers: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "剩下的东西，如 五花肉。" },
              grams: { type: "number", description: "大约多少克。" },
              days: { type: "integer", description: "还能放几天，默认叶菜 2 天、其他 4 天。" },
            },
            required: ["name"],
          },
          description: "剩料，会进「冰箱里还有」，下次采购自动扣。",
        },
      },
      additionalProperties: false,
    },
    async execute(args: {
      id?: any;
      title?: any;
      verdict?: any;
      note?: any;
      date?: any;
      people?: any;
      leftovers?: any;
    } = {}) {
      const state = structuredClone(c.getState());
      const book = c.getBook();
      const r = args.id ? book.get(String(args.id)) : args.title ? book.findTitle(String(args.title)) : null;
      const title = r?.title ?? String(args.title ?? "").trim();
      if (!title) return "至少给我一个菜名或 id。";

      const leftovers = (Array.isArray(args.leftovers) ? args.leftovers : []).map((l: any) => {
        const e: any = lookup(String(l.name ?? ""));
        return {
          canon: e?.id ?? String(l.name ?? ""),
          name: String(l.name ?? ""),
          cat: e?.cat ?? "其他",
          grams: Number(l.grams) || null,
          days: l.days ?? undefined,
          addedAt: args.date ?? new Date().toISOString().slice(0, 10),
        };
      }).filter((l: any) => l.canon && l.grams);

      state.cookLog = [...(state.cookLog ?? []), {
        date: args.date ?? new Date().toISOString().slice(0, 10),
        id: r?.id ?? null,
        title,
        verdict: args.verdict ?? "ok",
        note: args.note ?? "",
        people: args.people ?? c.getProfile().household?.size ?? null,
        leftovers,
      }];
      c.saveState(state);

      const lines = [`记下了：${title}（${args.verdict === "loved" ? "好吃" : args.verdict === "never" ? "以后不做了" : "还行"}）`];
      if (args.verdict === "never") lines.push("以后不会再推这道。");
      if (args.verdict === "loved") lines.push("以后会多排几次。");
      if (leftovers.length) lines.push(`剩下的 ${leftovers.map((l: any) => `${l.name} ${Math.round(l.grams)}g`).join("、")} 记进冰箱了，下次采购会扣掉。`);
      if (r && (r.servingsBase ?? 2) >= 4) lines.push("这道份量够两顿，明天可以带饭。");
      return lines.join("\n");
    },
    output: output(stringSchema, renderString),
  };

  const plan = {
    name: "plan_week",
    description: [
      "排 1–7 天的菜单并给采购清单。会自动遵守画像（过敏/忌口/技能/阶段目标），",
      "把叶菜安排在前两天、耐放蔬菜排到后面，肉和水分一次买够。",
      "每天末尾给出当日合计（蛋白/热量对着天级目标），早餐用固定模板另配（语料不含早餐，不硬造）。",
      "用户问「这周吃什么」「帮我规划采购」时用它；只问「今晚吃什么」用 menu_shuffle。",
      "intent=fast 用于饿的晚上（≤35 分钟家常菜）；intent=learn 用于学菜的晚上（放开 learn/hard 档）。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "天数 1–7，默认 3。" },
        people: { type: "integer", description: "人数，默认取画像里的家庭人数。" },
        meals: { type: "integer", description: "每天几顿正餐 1–2，默认 2。" },
        energy: { type: "string", enum: ["tired", "normal", "good"], description: "今天的精力：tired 只排 35 分钟内、好上手的；good 才放开学着做的。优先级：maxMinutes > energy > intent。" },
        maxMinutes: { type: "integer", description: "单道菜时间上限（分钟），不填按精力档位。优先级高于 energy/intent。" },
        combo: { type: "string", description: "只在 days=1 时生效：1菜1肉 / 2菜1肉 / 2菜2肉 / 1菜1肉1汤 / 3菜1肉。" },
        seed: { type: "integer", description: "想复现同一张菜单时传上次的 seed。" },
        withShopping: { type: "boolean", description: "是否附采购清单，默认 true。" },
        intent: { type: "string", enum: ["fast", "learn"], description: "fast=饿的晚上，快、家常、35 分钟内；learn=学菜的晚上，可以挑战硬菜/考据。" },
        occasion: { type: "string", enum: ["daily", "banquet"], description: "日常默认（人少时候选偏向主辅料种类少的菜，一顿能用完）；宴请放开种类预算、分量不设限。" },
      },
      additionalProperties: false,
    },
    async execute(args: {
      days?: any;
      people?: any;
      meals?: any;
      energy?: any;
      maxMinutes?: any;
      combo?: any;
      seed?: any;
      withShopping?: any;
      intent?: any;
      occasion?: any;
    } = {}) {
      const planner = c.getPlanner();
      const result = planner.plan({
        days: Number(args.days ?? 3),
        people: Number(args.people ?? planner.people),
        meals: Number(args.meals ?? 2),
        energy: args.energy,
        maxMinutes: args.maxMinutes,
        combo: args.combo,
        seed: args.seed,
        intent: args.intent,
        occasion: args.occasion,
      });
      c.savePlan(result);
      return result;
    },
    output: output(
      objectSchema,
      (args, result) => [{
        type: "text",
        text: `${formatMenu(result)}${args.withShopping === false ? "" : `\n\n${formatShopping(result.shopping)}`}`,
      }],
      (_a, result) => cardPlan(result, (id: string) => c.getBook().get(id)),
    ),
  };

  const shuffle = {
    name: "menu_shuffle",
    description: [
      "随机挑战：先按画像筛出范围，再按「几菜几肉」摇一桌。用户说「随便」「不想想」时用它。",
      "一局只有两次机会（R11/R12）：初摇 + 一次再摇（excludeIds 原样传回来）。",
      "rerollCount >= 2 时返回 closed=true 且不再给菜——此时要问用户原因（累/没胃口/缺食材/没灵感），",
      "想再摇只能重新开一局（rerollCount 从 0 传起）。别在同一局里摇第三次。",
      "intent=fast=饿的晚上（≤35 分钟）；intent=learn=学菜的晚上。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        people: { type: "integer", description: "人数，默认取画像。" },
        energy: { type: "string", enum: ["tired", "normal", "good"], description: "精力档位，tired 只摇 35 分钟内好上手的。优先级：maxMinutes > energy > intent。" },
        maxMinutes: { type: "integer", description: "单道菜时间上限（分钟）。优先级高于 energy/intent。" },
        combo: { type: "string", enum: ["1菜1肉", "2菜1肉", "2菜2肉", "1菜1肉1汤", "3菜1肉"], description: "组合，默认按人数推。" },
        excludeIds: { type: "array", items: { type: "string" }, description: "上一次返回的 excludeIds，原样传回来避免重复。" },
        rerollCount: { type: "integer", description: "已经摇过几次，默认 0。>=2 会直接 closed。" },
        seed: { type: "integer", description: "可选，指定后结果可复现。" },
        intent: { type: "string", enum: ["fast", "learn"], description: "fast=饿的晚上，快、家常、35 分钟内；learn=学菜的晚上，可以挑战硬菜/考据。" },
        occasion: { type: "string", enum: ["daily", "banquet"], description: "日常默认（人少时偏主辅料种类少的菜）；宴请放开种类预算。" },
      },
      additionalProperties: false,
    },
    async execute(args: {
      people?: any;
      energy?: any;
      maxMinutes?: any;
      combo?: any;
      excludeIds?: any;
      rerollCount?: any;
      seed?: any;
      intent?: any;
      occasion?: any;
    } = {}) {
      const planner = c.getPlanner();
      return planner.shuffle({
        people: Number(args.people ?? planner.people),
        combo: args.combo,
        energy: args.energy,
        maxMinutes: args.maxMinutes,
        excludeIds: Array.isArray(args.excludeIds) ? args.excludeIds : [],
        rerollCount: Number(args.rerollCount ?? 0),
        seed: args.seed,
        intent: args.intent,
        occasion: args.occasion,
      });
    },
    output: output(
      objectSchema,
      (_a, r) => [{ type: "text", text: formatShuffle(r) }],
      // closed（这局摇完）没有菜可展示：不发空卡，让 UI 回退文本卡（与搜索的 no_hit 同口径）。
      (_a, r) => (r.closed ? null : cardShuffle(r)),
    ),
  };

  const recommend = {
    name: "recommend",
    description: [
      "推荐是一等工具：给固定 3 个候选让用户挑，每道带一句「为什么推它」、时间、主辅料种类数、蛋白/人、主料。",
      "候选之间有差异（主技法或蛋白来源不同）；排序依次遵守画像硬约束 → 场景/精力 → 种类预算（人少偏种类少的菜）→ 长期喜好。",
      "它不消耗随机挑战的两次机会——menu_shuffle 是「不想想」的随机收敛，这个是「给你选」。",
      "同一请求结果稳定（不掺随机）；用户都不满意时把 excludeIds 原样传回来换一批，不重复。",
      "scene: hungry=饿的晚上（快、35 分钟内）/ daily=日常晚饭 / learn=学菜的晚上（放开要练的）。",
      "用户选定后直接 recipe_get 出做法，配齐一桌用 show_card。用户说「推荐几个」「今晚吃什么给我挑」时用它；说「随便/不想想」才用 menu_shuffle。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        scene: { type: "string", enum: ["hungry", "daily", "learn"], description: " hungry=饿的晚上 / daily=日常晚饭（默认）/ learn=学菜的晚上。" },
        people: { type: "integer", description: "几个人吃，默认取画像。人数少时候选偏向主辅料种类少的菜（一顿能用完）。" },
        energy: { type: "string", enum: ["tired", "normal", "good"], description: "精力档位：tired 只给 35 分钟内好上手的。优先级：maxMinutes > energy > scene。" },
        maxMinutes: { type: "integer", description: "单道菜时间上限（分钟）。优先级高于 energy/scene。" },
        occasion: { type: "string", enum: ["daily", "banquet"], description: "日常默认；宴请放开种类预算、分量不设限。" },
        excludeIds: { type: "array", items: { type: "string" }, description: "上一轮返回的 excludeIds 原样传回来，换一批不重复。" },
      },
      additionalProperties: false,
    },
    async execute(args: {
      scene?: any;
      people?: any;
      energy?: any;
      maxMinutes?: any;
      occasion?: any;
      excludeIds?: any;
    } = {}) {
      const planner = c.getPlanner();
      return planner.recommend({
        scene: args.scene,
        people: Number(args.people ?? planner.people),
        energy: args.energy,
        maxMinutes: args.maxMinutes,
        occasion: args.occasion,
        excludeIds: Array.isArray(args.excludeIds) ? args.excludeIds : [],
      });
    },
    output: output(
      recommendSchema,
      (_a, v) => formatRecommend(v),
      // empty 分支没有候选可展示：不发空卡，让 UI 回退文本（与搜索 no_hit 同口径）
      (_a, v) => (v.candidates.length ? cardRecommend(v) : null),
    ),
  };

  const rescue = {
    name: "cook_rescue",
    description: [
      "用户说太累、太晚、不想动、随便吃点时的退路：给三道半小时内能做、有蛋白、不用预制料的，外加「不做也行」。",
      "不要用正餐菜单回应疲惫——这个工具存在的意义就是允许他不做。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: { people: { type: "integer", description: "几个人吃，默认取画像。" } },
      additionalProperties: false,
    },
    async execute() {
      const planner = c.getPlanner();
      const people = planner.people;
      const r = easyWayOut(planner.scored, people, 3);
      const left = leftoversLine(c.getState());
      return { dishes: r.dishes, fallback: r.fallback, leftovers: left || null };
    },
    output: output(
      objectSchema,
      (_a, v) => [{ type: "text", text: formatRescue(v) }],
      (_a, v) => cardRescue(v.dishes, v.fallback),
    ),
  };

  const showCard = {
    name: "show_card",
    description: [
      "把已经定好的一桌打包成一张卡片：菜 + 采购清单 + 一两句提醒。",
      "卡片在对话里显示成一张卡，用户能点「钉到侧栏」，把它钉在右侧栏当做饭时的菜谱/采购清单。",
      "用户说「就这桌了」「帮我把它做成卡」「钉到侧栏」时用它；只想看某道菜的做法用 recipe_get。",
      "dishes 传菜谱 id（先 recipe_search/recipe_get 拿 id）；shopping 按 group 分组传要买的东西；notes 放提醒。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "卡片标题，默认「这桌」。" },
        dishes: { type: "array", items: { type: "string" }, description: "菜谱 id 列表，最多 6 道。" },
        shopping: {
          type: "array",
          items: {
            type: "object",
            properties: {
              group: { type: "string", description: "分组名，如「一次买」「家里翻一下」。" },
              name: { type: "string", description: "买什么。" },
              qty: { type: "string", description: "买多少，如「100g」「1 个」。" },
              note: { type: "string", description: "备注，如「买现成的」。" },
            },
            required: ["name"],
            additionalProperties: false,
          },
          description: "采购清单，按 group 分块。",
        },
        notes: { type: "array", items: { type: "string" }, description: "一两句提醒，如「4 个蛋黄别扔」。" },
      },
      additionalProperties: false,
    },
    async execute(args: { title?: any; dishes?: any; shopping?: any; notes?: any } = {}) {
      const book = c.getBook();
      const cons: any = resolveConstraints(c.getProfile(), c.getPresets());
      const ids = (Array.isArray(args.dishes) ? args.dishes : []).map((x: any) => String(x)).slice(0, 6);
      const dishes = [];
      const missing = [];
      for (const id of ids) {
        const r = book.get(id);
        if (r) dishes.push(recipeValue(r, cons));
        else missing.push(id);
      }
      const shopping = (Array.isArray(args.shopping) ? args.shopping : [])
        .slice(0, 40)
        .map((x: any) => ({
          group: x?.group != null ? String(x.group) : null,
          name: String(x?.name ?? "").trim(),
          qty: x?.qty != null ? String(x.qty) : null,
          note: x?.note != null ? String(x.note) : null,
        }))
        .filter((x: any) => x.name);
      const notes = (Array.isArray(args.notes) ? args.notes : []).slice(0, 6).map((n: any) => String(n));
      const title = String(args.title ?? "").trim() || "这桌";
      if (!dishes.length) {
        return {
          found: false,
          title,
          dishes,
          shopping,
          notes,
          missing,
          hint: { code: "no_dishes", text: missing.length ? `没找到这些菜谱 id：${missing.join("、")}。` : "dishes 是空的。" },
        };
      }
      return { found: true, title, dishes, shopping, notes, missing, hint: null };
    },
    output: output(
      showCardSchema,
      (_a, v) => [{ type: "text", text: renderBoard(v) }],
      (_a, v) => (v.found ? cardBoard(v) : null),
    ),
  };

  /* ---------------------------------- 互动教学 ---------------------------------- */

  // 配置来源：插件配置（可能没有表单）→ dataDir 上一级的 pet.json（文件覆盖）。
  // enabled 三态：不写 = auto（同 profile 有 dsh-pet 就开）；行为键的默认随模式走——auto 只开「跟一句」+「碎碎念」。
  const petFromFile = readPetConfigFile(c.petFile);
  const petRaw = {
    ...(config.pet ?? {}),
    ...petFromFile,
    actions: { ...(config.pet?.actions ?? {}), ...(petFromFile.actions ?? {}) },
  };
  const petMode = petModeOf(petRaw.enabled);
  const petConfig = resolvePetConfig(petRaw, petMode);
  // auto 模式的门：dsh-pet 在宿主上 provide 的 petApi7340，或 loader 里已加载的 dsh-pet 条目；每次现读，撤走即关。
  const petGate = createPetGate(typeof ctx.get === "function" ? (n: string) => ctx.get!(n) : undefined, petConfig.kind);
  // on = 强开（不看门，就是今天的行为）；off = 关；auto = 看门（dsh-pet 在不在），每次现读。
  const petActive = (): boolean => (petMode === "on" ? true : petMode === "off" ? false : petGate.open());
  const pet = createPetBridge(petRaw, ctx.logger, petActive);
  // 解析后的配置挂回 c：apply 里只有 c，没有 config 的默认值。
  c.petConfig = petConfig;
  c.petMode = petMode;
  c.petGate = petGate;
  c.petActive = petActive;
  c.petGreeted = existsSync(c.petGreetFile) ? "said" : "none";
  const lessonStore = {
    file: c.lessonsFile,
    recipe: (id: string) => {
      const book = c.getBook();
      return book.get(id) ?? book.findTitle(id) ?? null;
    },
  };
  const stepCardOf = (lesson: any) => coachForStep(lesson.steps[lesson.stepIndex] ?? "", lesson.stepIndex);
  const lessonCard = (lesson: any, phase: string, extra: Record<string, any> = {}) => {
    const card = stepCardOf(lesson);
    return {
      kind: "lesson",
      phase,
      title: lesson.title,
      recipeId: lesson.recipeId,
      stepNo: lesson.stepIndex + 1,
      total: lesson.steps.length,
      stepText: lesson.steps[lesson.stepIndex] ?? "",
      coach: card,
      ...extra,
    };
  };
  const currentLessonCard = () => {
    const lesson = currentLesson(lessonStore as any);
    return lesson ? lessonCard(lesson, "step") : null;
  };

  const teach = {
    name: "cook_teach",
    description: [
      "互动式学做菜：一次只教一步，给「做 / 为什么 / 怎么判断 / 注意」，并反问用户一句，等用户回话再继续。",
      "用户说「教我/跟我做/一步一步来/我买了 X 怎么做」时用它。老菜谱步骤很干，它补的是火候、判断标准、常见失败。",
      "action=start 开课（recipe_id 或菜名，mode=quick 只取前 4 步）；之后一律用 next 推进一步；",
      "用户说咸了/糊了/没熟用 note；问为什么/怎么判断用 ask；做完用 finish（verdict 记 loved/ok/never）。",
      "一次只推一步，不要把整道菜一次念完；用户没回话就别 next。",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "next", "status", "ask", "note", "finish"] },
        recipe_id: { type: "string", description: "start 用：菜谱 id，或直接写菜名（模糊匹配）。" },
        mode: { type: "string", enum: ["beginner", "quick"], description: "beginner 完整教；quick 只取前 4 步。" },
        text: { type: "string", description: "note：用户原话的反馈；ask：用户具体在问什么。" },
        verdict: { type: "string", enum: ["loved", "ok", "never"], description: "finish 用：这顿的评价。" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    async execute(args: any = {}) {
      const action = String(args.action ?? "status");
      if (action === "start") {
        const key = String(args.recipe_id ?? "").trim();
        if (!key) return { ok: false, text: "先给我一个菜名或菜谱 id，我才知道教哪道。" };
        const r = startLesson(lessonStore, key, args.mode === "quick" ? "quick" : "beginner");
        if ("error" in r) return { ok: false, text: r.error };
        void pet.say("start", `开始学做${r.lesson.title}`);
        return {
          ok: true,
          text: renderCoach(r.lesson, r.card, { prep: true }),
          card: lessonCard(r.lesson, "start", { prep: r.lesson.prep }),
        };
      }
      if (action === "next") {
        const r = advanceLesson(lessonStore);
        if ("error" in r) return { ok: false, text: r.error };
        if (r.done) {
          return {
            ok: true,
            text: `《${r.lesson.title}》最后一步已经教完。做完就说 finish，我把这顿记下来；有哪儿不对现在说也行。`,
            card: {
              kind: "lesson",
              phase: "done",
              title: r.lesson.title,
              recipeId: r.lesson.recipeId,
              stepNo: r.lesson.steps.length,
              total: r.lesson.steps.length,
              stepText: r.lesson.steps.at(-1) ?? "",
            },
          };
        }
        void pet.say("step", r.card?.do ?? "");
        return { ok: true, text: renderCoach(r.lesson, r.card!), card: lessonCard(r.lesson, "step") };
      }
      if (action === "note") {
        const text = String(args.text ?? "").trim();
        if (!text) return { ok: false, text: "跟我说说哪儿不对（咸了/糊了/没熟…），我才好给补救。" };
        const r = noteLesson(lessonStore as any, text);
        if ("error" in r) return { ok: false, text: r.error };
        if (r.advice) void pet.say("note", r.advice);
        const card = lessonCard(r.lesson, "note", { advice: r.advice });
        const body = r.advice
          ? `${r.advice}\n\n${renderCoach(r.lesson, stepCardOf(r.lesson))}`
          : renderCoach(r.lesson, stepCardOf(r.lesson));
        return { ok: true, text: body, card };
      }
      if (action === "ask") {
        const lesson = currentLesson(lessonStore as any);
        if (!lesson) return { ok: false, text: "现在没有正在上的课。想学哪道菜？说菜名，我先搜出来。" };
        const question = String(args.text ?? "").trim();
        const advice = question ? rescueFor(question) : null;
        const card = lessonCard(lesson, "ask", advice ? { advice } : {});
        return {
          ok: true,
          text: advice ? `${advice}\n\n${renderCoach(lesson, stepCardOf(lesson))}` : renderCoach(lesson, stepCardOf(lesson)),
          card,
        };
      }
      if (action === "finish") {
        const verdict = args.verdict === "loved" || args.verdict === "never" ? args.verdict : "ok";
        const r = finishLesson(lessonStore as any, verdict);
        if ("error" in r) return { ok: false, text: r.error };
        void pet.say("done", `《${r.lesson.title}》做完了`);
        return {
          ok: true,
          text: `《${r.lesson.title}》这一课收尾：教了 ${r.stepsDone}/${r.total} 步。想记进做饭记录就用 cook_log（这道菜、几个人吃、好不好吃、剩了什么）。`,
          card: {
            kind: "lesson",
            phase: "finished",
            title: r.lesson.title,
            recipeId: r.lesson.recipeId,
            stepNo: r.stepsDone,
            total: r.total,
            verdict,
          },
        };
      }
      // status
      const lesson = currentLesson(lessonStore as any);
      if (!lesson) return { ok: false, text: "现在没有正在上的课。想学哪道菜？说菜名，我先搜出来，再开一课。" };
      return { ok: true, text: renderCoach(lesson, stepCardOf(lesson)), card: currentLessonCard() };
    },
    output: output(
      objectSchema,
      (_a: any, v: any) => [{ type: "text", text: String(v?.text ?? "") }],
      (_a: any, v: any) => v?.card ?? null,
    ),
  };

  // 面板复用同一份工具执行体（同一口径、同一落盘），不另写一套业务逻辑。
  c.panel = {
    search: (args: any) => search.execute(args),
    recipe: (args: any) => get.execute(args),
    plan: (args: any) => plan.execute(args),
    shuffle: (args: any) => shuffle.execute(args),
    recommend: (args: any) => recommend.execute(args),
    teach: (args: any) => teach.execute(args),
  };
  c.getLesson = () => currentLesson(lessonStore as any);
  c.pet = pet;
  // 桌宠对话 → 教学：dsh-pet 要在生成前调用我们的 recall，这里给出入口（apply 里注册进它的钩子）。
  const petChat = createPetChat({
    teach: (args: any) => teach.execute(args),
    current: () => currentLesson(lessonStore as any),
  });
  c.petChat = petChat;
  c.petRecall = (input: any) => petChat.recall(input);
  // 主会话里干活时桌宠跟一句（20 秒内最多一句，避免一轮里连播）。
  let lastReactAt = 0;
  const petReact = (text: string | null | undefined): void => {
    if (!text || c.petActive() !== true || petConfig.react === false) return;
    const now = Date.now();
    if (now - lastReactAt < 20000) return;
    lastReactAt = now;
    void pet.say("note", text);
  };
  /** 给工具执行体加一句桌宠反应：只影响「说什么」，返回值原样透传。 */
  const withReact = (tool: any, line: (value: any, args: any) => string | null) => ({
    ...tool,
    async execute(args: any) {
      const value = await tool.execute(args);
      try {
        if (value && value.ok !== false) petReact(line(value, args));
      } catch {
        // 桌宠只是点缀，不能影响工具结果
      }
      return value;
    },
  });
  // 碎碎念里提一句库里的菜：只回文字、不配图，交给 dsh-pet 自己画气泡。
  c.petNudge = (): string | null => {
    const book = c.getBook();
    const list = (book.recipes ?? []).filter((r: any) => r && r.title && r.chapter !== "甜菜类");
    if (!list.length) return null;
    const wants = openWants(c.getState()).map((w: any) => w.title || w.canon).filter(Boolean);
    const title = wants.length && Math.random() < 0.4
      ? wants[Math.floor(Math.random() * wants.length)]
      : list[Math.floor(Math.random() * list.length)].title;
    return nudgeLine(title);
  };
  // 右键菜单「学做菜」：有正在上的课就播当前这一步；没有就提示去对话里开课。
  c.startPetMenu = () => {
    const label = String(petConfig.menuLabel ?? "");
    // "" = 不注册右键菜单，也就不轮询（auto 模式默认如此）。
    if (!label) {
      c.petMenu = null;
      return () => {};
    }
    c.petMenu = { label, registered: false, polling: false };
    let stopped = false;
    let attempts = 0;
    let retryTimer: any = null;
    let stopPoll: (() => void) | null = null;
    // 长轮询只在注册成功后启动：没注册就轮询只会每 3 秒收一次 unknown-owner。
    const startPolling = (): void => {
      if (stopPoll || stopped) return;
      stopPoll = pet.pollMenu((clicked: string) => {
        // 只认自己注册的那一项：`pollMenu` 已经按契约解析过，这里再挡一道名字。
        if (clicked !== label) return;
        void (async () => {
          const lesson = currentLesson(lessonStore as any);
          if (lesson) {
            const card = stepCardOf(lesson);
            await pet.say("step", `${lesson.title} 第 ${lesson.stepIndex + 1} 步：${card.do}`);
            return;
          }
          await pet.say("done", "想学哪道菜？跟我说一句「教我做…」，或者打开菜谱台挑一道。");
        })();
      });
      if (c.petMenu && c.petMenu.label === label) c.petMenu.polling = true;
    };
    // 注册要重试：本插件的 apply 可能比 dsh-pet 挂载 /dsh-pet-7340 更早，一次 404 就放弃的话
    // 菜单永远不出现（0.10.5 的真机故障）。间隔 1s 起翻倍、封顶 30s，最多 30 次。
    const tryRegister = async (): Promise<void> => {
      if (stopped) return;
      const ok = await pet.registerMenu([label]);
      if (c.petMenu && c.petMenu.label === label) c.petMenu.registered = ok;
      if (ok) {
        startPolling();
        return;
      }
      if (stopped || attempts >= 30) return;
      retryTimer = setTimeout(() => { void tryRegister(); }, Math.min(30000, 1000 * 2 ** Math.min(attempts, 5)));
      retryTimer.unref?.();
      attempts += 1;
    };
    void tryRegister();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      stopPoll?.();
    };
  };
  // 诊断：GET /homie/api/pet 看「为什么没连上」。
  c.petStatus = () => ({
    // enabled = 实际生效（门开 + 模式不是 off）；mode 才是用户配的那个。
    enabled: c.petActive() === true,
    mode: petMode,
    // 只有「没有 schema 默认」的键出现在插件配置里才算用户显式配过。
    configSource: Object.keys(petFromFile).length
      ? "pet.json"
      : ["enabled", "menuLabel", "chat", "react", "nudgeMinutes", "greet"].some((k) => k in (config.pet ?? {}))
        ? "plugin config"
        : "auto",
    petFile: c.petFile,
    gate: { service: petGate.service(), loader: petGate.loader(), petEntry: petGate.petEntry() },
    probe: (pet as any).probeInfo ?? null,
    petIdResolved: (pet as any).petIdResolved ?? petConfig.petId,
    greeted: c.petGreeted,
    config: {
      kind: petConfig.kind,
      petId: petConfig.petId,
      surface: petConfig.surface,
      speak: petConfig.speak,
      menuLabel: petConfig.menuLabel,
      chat: petConfig.chat,
      react: petConfig.react,
      nudgeMinutes: petConfig.nudgeMinutes,
      greet: petConfig.greet,
    },
    driver: pet.driver,
    alive: pet.alive,
    menu: c.petMenu ?? null,
    // 桌宠对话 → 教学：registered=true 说明 dsh-pet 的 memory 钩子挂上了；hits 涨 = 真接到指令。
    chatHook: c.petChatHook ?? null,
    chat: petChat.stats,
    // 点了没反应时看这里：polls 在涨、clicks 不涨 = 点击没送达/被吃掉；lastBroadcast.ok=false 看 reason。
    stats: (pet as any).stats ?? null,
  });

  // 主会话里干活时桌宠跟一句（只加「说什么」，不参与业务）：同一轮最多一句，20 秒内不重复。
  const searchReact = withReact(search, (v) => {
    const n = Array.isArray(v?.hits) ? v.hits.length : 0;
    if (!n) return null;
    const first = v?.hits?.[0]?.title;
    return first ? `找到 ${n} 道，先看「${first}」？` : `找到 ${n} 道`;
  });
  const getReact = withReact(get, (v) => (v?.recipe?.title ? `「${v.recipe.title}」的做法我记着呢` : null));
  const planReact = withReact(plan, (v) => (v?.days ? `${v.days} 天菜单排好了，采购清单在卡片里` : null));
  const shuffleReact = withReact(shuffle, (v) => {
    const title = v?.dishes?.[0]?.title;
    return title ? `摇到「${title}」！` : null;
  });
  const recommendReact = withReact(recommend, (v) => {
    const n = Array.isArray(v?.candidates) ? v.candidates.length : 0;
    return n ? `给你挑了 ${n} 道，挑一个？` : null;
  });
  const rescueReact = withReact(rescue, () => "累了就先挑一道快手的，别硬撑");
  const cardReact = withReact(showCard, (v) => (v?.found === false ? null : "这桌钉到侧栏了，照着做就行"));

  // 桌宠编排器：apply 里只拿它 sync；门开就起问候/菜单/碎碎念，门关就全停。
  c.petRuntime = createPetRuntime(ctx, c);

  return [ctx.tools.register(searchReact), ctx.tools.register(getReact), ctx.tools.register(show), ctx.tools.register(update), ctx.tools.register(cookLog), ctx.tools.register(planReact), ctx.tools.register(shuffleReact), ctx.tools.register(recommendReact), ctx.tools.register(rescueReact), ctx.tools.register(cardReact), ctx.tools.register(teach)];
}

/**
 * 首屏：面板不用发起一次会话就能知道自己家的画像/库/最近计划。
 * 只读、无副作用；所有字段都可能缺，客户端按缺省渲染。
 */
export function panelBootstrap(c: any) {
  const profile = c.getProfile();
  const state = c.getState();
  const book = c.getBook();
  const lt = profile.longTerm ?? {};
  const verdict = verdicts(state);
  const wants = openWants(state).map((w: any) => w.title || w.canon).filter(Boolean).slice(0, 8);
  const lastPlan = c.readPlan();
  return {
    profile: {
      people: profile.household?.size ?? null,
      adults: profile.household?.adults ?? null,
      children: profile.household?.children ?? null,
      allergies: (lt.allergies ?? []).map((a: any) => a.allergen || a.target).filter(Boolean),
      hardDislikes: (lt.dislikes ?? []).filter((d: any) => d.hard).map((d: any) => d.target).filter(Boolean),
      diet: lt.diet ?? {},
      kitchen: profile.kitchen ?? {},
      equipment: (profile.equipment ?? []).slice(0, 8),
      skills: {
        confident: (profile.skills?.confident ?? []).slice(0, 8),
        avoid: (profile.skills?.avoid ?? []).slice(0, 8),
      },
      periods: activePeriods(profile).map((p: any) => ({ label: p.label ?? p.id ?? "", note: p.note ?? "" })),
      updatedAt: profile.updatedAt ?? null,
    },
    stats: { libraryTotal: (book.recipes ?? []).length, sampleMode: Boolean(c.sampleMode) },
    facets: book.facetsOf(),
    state: {
      wants,
      leftovers: leftoversLine(state) || null,
      verdicts: {
        never: [...verdict.never].slice(0, 10),
        loved: [...verdict.loved].slice(0, 10),
      },
    },
    // 最近一次计划直接给卡片 meta，客户端用同一张 PlanCard 渲染（和对话里长得一样）。
    planCard: lastPlan ? cardPlan(lastPlan, (id: string) => c.getBook().get(id)) : null,
    lesson: typeof c.getLesson === "function"
      ? (() => {
          const lesson = c.getLesson();
          return lesson ? { id: lesson.id, title: lesson.title, stepNo: lesson.stepIndex + 1, total: lesson.steps.length } : null;
        })()
      : null,
    savedAt: lastPlan?.savedAt ?? lastPlan?.createdAt ?? null,
  };
}

/** 面板 deps：检索/详情复用工具 execute（同口径），三类结果都投影成和对话卡片一样的 meta。
 *  查询函数都是 async（工具 execute 统一返回 Promise），这里必须 await 后再投影。 */
export function panelDeps(c: any) {
  return {
    bootstrap: async () => panelBootstrap(c),
    search: async (args: any) => c.panel.search(args),
    recipe: async (args: any) => c.panel.recipe(args),
    plan: async (args: any) => cardPlan(await c.panel.plan(args), (id: string) => c.getBook().get(id)),
    shuffle: async (args: any) => cardShuffle(await c.panel.shuffle(args)),
    recommend: async (args: any) => cardRecommend(await c.panel.recommend(args)),
    teach: async (args: any) => c.panel.teach(args),
    pet: async () => (typeof c.petStatus === "function" ? c.petStatus() : { enabled: false, mode: "off" }),
  };
}

/**
 * 桌宠联动的运行时编排：门开（c.petActive()）就起「上线问候 / 右键菜单 / 碎碎念」，门关就全停。
 * 门是现读的：dsh-pet 可能比本插件晚加载（petApi7340 服务晚到），也可能被撤走——
 * webServer / petApi7340 两个 inject 回调都只是「再 sync 一次」的触发器，不在里面做一次性判断。
 */
function createPetRuntime(ctx: HostContext, c: any) {
  let started = false;
  let scope: any = ctx;
  let greetTimer: ReturnType<typeof setTimeout> | null = null;
  let greetAttempts = 0;
  let greeting = false;
  const stoppers: Array<() => void> = [];

  /** 在当前 scope 里起一个可停的副作用；停的时候复位 started，让 webServer 撤走再来能重启。 */
  const run = (label: string, setup: () => () => void): void => {
    const host = typeof scope.effect === "function" ? scope : ctx;
    host.effect(() => {
      const stop = setup();
      stoppers.push(stop);
      return () => {
        stop();
        const i = stoppers.indexOf(stop);
        if (i >= 0) stoppers.splice(i, 1);
        if (!stoppers.length) started = false;
      };
    }, label);
  };

  const stopAll = (): void => {
    for (const stop of stoppers.splice(0)) {
      try {
        stop();
      } catch {
        // 停不掉就不停了
      }
    }
    if (greetTimer) clearTimeout(greetTimer);
    greetTimer = null;
  };

  /** 首次接通说一句上线问候：只在 auto 模式；广播成功才落标记——桌宠窗口没开时不该把唯一一次用掉。 */
  const greet = async (): Promise<void> => {
    if (c.petMode !== "auto" || c.petConfig.greet === false) {
      c.petGreeted = "skipped";
      return;
    }
    if (c.petGreeted === "said" || greeting) return;
    greeting = true;
    try {
      const alive = await c.pet.probe();
      if (!alive) {
        // 控制口还没通（桌宠刚起 / origin 刚到）：有限次退避重试，别把唯一一次问候耗在探测上。
        c.petGreeted = "pending";
        const waits = [2000, 4000, 8000, 16000];
        if (greetAttempts < waits.length) {
          const wait = waits[greetAttempts];
          greetAttempts += 1;
          greetTimer = setTimeout(() => {
            greetTimer = null;
            void greet();
          }, wait);
          greetTimer.unref?.();
        } else {
          c.petGreeted = "failed";
        }
        return;
      }
      const ok = await c.pet.say("done", GREET_LINE);
      if (!ok) {
        c.petGreeted = "failed";
        return;
      }
      c.petGreeted = "said";
      try {
        mkdirSync(dirname(c.petGreetFile), { recursive: true });
        writeFileSync(c.petGreetFile, `${new Date().toISOString()} recipe-homie\n`, "utf8");
      } catch {
        // 标记写不进去：最多每次启动多问一次
      }
    } catch {
      c.petGreeted = "failed";
    } finally {
      greeting = false;
    }
  };

  /** 桌宠聊天框 → 教学：dsh-pet 暴露的 memory 钩子。只注册一个 recall，别的都不碰。 */
  const registerChatHook = (petCtx: any): void => {
    if (c.petConfig.chat !== true || typeof c.petRecall !== "function") return;
    const api = petCtx?.petApi7340;
    const register = api?.memory?.register;
    if (typeof register !== "function") return;
    const effect = typeof petCtx.effect === "function" ? petCtx.effect.bind(petCtx) : ctx.effect.bind(ctx);
    effect(() => {
      let dispose: any = null;
      try {
        dispose = register.call(api.memory, { id: "recipe-homie", recall: (input: any) => c.petRecall(input) });
      } catch {
        dispose = null;
      }
      c.petChatHook = { registered: Boolean(dispose), id: "recipe-homie" };
      return () => {
        try {
          if (typeof dispose === "function") dispose();
        } catch {
          // 卸载失败不影响宿主退出
        }
        c.petChatHook = { registered: false, id: "recipe-homie" };
      };
    }, "recipe-homie.pet-chat");
  };

  const sync = (): void => {
    const want = c.petActive() === true;
    if (want === started) return;
    started = want;
    if (!want) {
      stopAll();
      return;
    }
    void greet();
    if (c.petConfig.menuLabel && typeof c.startPetMenu === "function") {
      run("recipe-homie.pet-menu", () => c.startPetMenu());
    }
    const minutes = Number(c.petConfig.nudgeMinutes);
    if (minutes > 0 && typeof c.petNudge === "function") {
      // 碎碎念提一句库里的菜（不配图）：只是定时投喂一句气泡，dsh-pet 自己的碎碎念照旧。
      run("recipe-homie.pet-nudge", () => {
        const timer = setInterval(() => {
          try {
            const line = c.petNudge();
            if (line) void c.pet?.say("note", line);
          } catch {
            // 投喂失败下一轮再说
          }
        }, Math.min(1440, minutes) * 60000);
        timer.unref?.();
        return () => clearInterval(timer);
      });
    }
  };

  return {
    sync,
    /** webServer 就绪：origin 由 apply 的 inject 回调设；菜单/碎碎念改挂到它的 scope 下，撤走即停。 */
    attach(next: any): void {
      if (!next || typeof next.effect !== "function") {
        sync();
        return;
      }
      if (scope !== next) {
        if (started) {
          stopAll();
          started = false;
        }
        scope = next;
      }
      sync();
      // 门在 origin 到位前就开了（只靠 loader 开门 / on 模式在 apply 尾起）：那时首探必然没基址，
      // 问候被推到退避梯上；origin 现在到了，别等那 2 秒，立刻再试一次。
      if (started && c.petGreeted === "pending") void greet();
    },
    /** dsh-pet 的服务到了：auto 模式下这就是开门信号；chat 开着时顺手挂 memory 钩子。 */
    onService(petCtx: any): void {
      if (petCtx && typeof petCtx.effect === "function") {
        if (scope === ctx) scope = petCtx;
        // 服务撤走时再 sync 一次：门关了就把菜单/碎碎念停掉。
        petCtx.effect(() => () => { sync(); }, "recipe-homie.pet-service-watch");
      }
      registerChatHook(petCtx);
      sync();
    },
  };
}

export function apply(ctx: HostContext, config: any = {}) {
  const c: any = makeContext(config);
  ctx.effect(() => registerTools(ctx, config, c), "recipe-homie.tools()");
  // 面板路由：headless 宿主没有 webServer 时 registerPanelRoutes 自己跳过。
  registerPanelRoutes(ctx, panelDeps(c));
  // 桌宠编排：门开就起、门关就停；webServer / petApi7340 两个 inject 只是「再 sync 一次」的触发器。
  const petRun = c.petRuntime;
  if (petRun && c.petMode !== "off") {
    // 拿到 webServer 的 origin 才能推出 /dsh-pet-7340；菜单/碎碎念也挂在它的 scope 下，撤走即停。
    if (typeof ctx.inject === "function") {
      try {
        ctx.inject(["webServer"], (webCtx: any) => {
          try {
            const ws = webCtx?.webServer;
            const origin = typeof ws?.getOrigin === "function" ? ws.getOrigin() : ws?.port ? `http://127.0.0.1:${ws.port}` : "";
            if (origin) c.pet?.setOrigin(origin);
          } catch {
            // 推导不出 origin 时按配置的 baseUrl 走；都没有就不联动。
          }
          petRun.attach(webCtx);
        });
      } catch {
        // 旧宿主没有 inject：跳过
      }
    }
    // dsh-pet 的服务：auto 模式下它就是「门」的开门信号；chat 开着时顺手挂 memory 钩子。
    // 可选服务，没装 dsh-pet 就永远不会回调（不会拖住宿主加载）。
    if (typeof ctx.inject === "function" && (c.petMode === "auto" || c.petConfig.chat === true)) {
      try {
        ctx.inject(["petApi7340"], (petCtx: any) => petRun.onService(petCtx));
      } catch {
        // 旧宿主没有 inject
      }
    }
  }
  // on 模式 / 只靠 loader 开门 / 没有 inject 的旧宿主：这里起；其余情况等 inject 回调再来 sync。
  petRun?.sync();
}

/**
 * 不装 DSH 也能用的面板服务：给离线 dev server / 冒烟用。
 * 返回同一个 makeContext 上下文上的 deps（工具 execute 已挂到 c.panel）。
 */
export function createPanelDeps(config: any = {}) {
  const c = makeContext(config);
  const fake: any = {
    effect(setup: () => unknown) { setup(); },
    tools: { register: () => () => {} },
  };
  registerTools(fake, config, c);
  return panelDeps(c);
}

export { createPanelHandlers, PANEL_PATHS } from "./panel.ts";
export { createPetChat, matchPetCommand, nudgeLine, GREET_LINE } from "./pet-chat.ts";
