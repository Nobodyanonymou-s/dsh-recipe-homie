/**
 * 互动式学做菜：把 1970s 菜谱的干步骤，拆成「一步一句 + 为什么 + 怎么判断 + 常见失败 + 反问你一句」的教学卡。
 *
 * 设计口径：
 *   - 状态落盘（<stateDir>/lessons.json），跨轮次、跨会话都在；agent 每步读一次 `cook_teach`，
 *     不再靠模型记上下文；
 *   - 卡片文本是**规则生成**的（技法词表），不依赖模型，保证同样的步骤给同样的提示；
 *   - 一次只推进一步：教学的重点是让用户停在灶台前跟着做，而不是一次读十条；
 *   - 用户说「咸了/糊了/没熟」这类反馈时给一条可执行的补救，而不是重讲一遍。
 *
 * 数据（菜谱）来自 book；运行时只读。落盘只写课程状态，不碰语料。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** 一个步骤的教学卡。 */
export interface CoachCard {
  /** 这一步具体做什么（口语一句）。 */
  do: string;
  /** 为什么要这么做。 */
  why: string;
  /** 怎么判断「好了」。 */
  signal: string;
  /** 最容易失败在哪。 */
  watch: string;
  /** 反问用户一句，确认节奏。 */
  ask: string;
}

/** 一道菜开始时的备料清单。 */
export interface PrepItem {
  name: string;
  amount: string;
}

/** 一节课的持久化状态。 */
export interface Lesson {
  id: string;
  recipeId: string;
  title: string;
  minutes: number | null;
  servings: number | null;
  mode: "beginner" | "quick";
  startedAt: string;
  updatedAt: string;
  stepIndex: number;
  /** 开课时的步骤快照：语料热重载也不影响正在上的这节课。 */
  steps: string[];
  prep: PrepItem[];
  notes: Array<{ at: string; text: string; advice: string | null }>;
  doneAt?: string;
  verdict?: "loved" | "ok" | "never" | null;
}

interface LessonFile {
  version: number;
  current: Lesson | null;
  history: Lesson[];
}

const FILE_VERSION = 1;
const MAX_HISTORY = 20;

/** 教学知识：一条技法词 → 四段提示。按数组顺序匹配，越具体越靠前。 */
interface Hint {
  test: RegExp;
  do: string;
  why: string;
  signal: string;
  watch: string;
}

const HINTS: Hint[] = [
  {
    test: /(勾芡|着芡|湿淀粉|水淀粉|淀粉调稀)/,
    do: "淀粉先用水调开，一手倒一手推锅，别一次全倒进去。",
    why: "勾芡是让汤汁能挂在食材上；淀粉不先化开会结块。",
    signal: "汤汁从稀变稠、能挂住勺背，食材表面发亮就好了。",
    watch: "火大又倒太快会结疙瘩；芡汁太厚会糊嘴。",
  },
  {
    test: /(上浆|挂糊|蛋清.*(拌|搅)|浆上)/,
    do: "蛋清、淀粉、盐按顺序抓匀，抓到食材发黏、看不见干粉。",
    why: "浆糊是保护层，锁水又让口感嫩；抓不匀会一块滑一块柴。",
    signal: "手抓起来挂得住、盆底没有干粉，静置一会儿更稳。",
    watch: "水太多会脱浆，下锅就散。",
  },
  {
    test: /(炸|旺油|八成热|七成热|六成热|成热时.*放入)/,
    do: "油先烧到有轻微青烟/筷子周围冒小泡，再分批下锅，别一次挤满。",
    why: "油温决定是「炸熟」还是「吸油」；一次下太多，油温骤降就炸不透。",
    signal: "下锅立刻起密集的泡、声音脆；颜色由浅黄转金黄就该捞。",
    watch: "油温不够会含油发软；过高外焦里生；带水的食材下锅会爆油。",
  },
  {
    test: /(焯|汆|烫|抄一下|飞水|过水)/,
    do: "水大开再下锅，水量要够，动作快，别盖盖焖着。",
    why: "焯水的目的是定型、去腥或断生，水不开就变成「泡」，颜色和口感都塌。",
    signal: "叶菜变深绿、根茎断生但还脆；肉类表面变白、血沫浮起。",
    watch: "时间一长就过熟发黄；水少下锅会降温，等于没焯。",
  },
  {
    test: /(蒸|上笼|笼屉)/,
    do: "先把水烧开再上笼，中途尽量不揭盖；要熟透就一次性给够时间。",
    why: "蒸汽稳定才叫蒸；中途揭盖温度掉下去，中间容易夹生。",
    signal: "筷子能轻松扎透最厚处、没有血水；蒸蛋晃起来中心微微颤。",
    watch: "火太猛会把蛋蒸出蜂窝；时间不够中间是稀的。",
  },
  {
    test: /(炖|焖|煨|沙锅|砂锅)/,
    do: "大火烧开后立刻转小火，让汤面保持「微微冒泡」，盖盖焖着。",
    why: "小火才炖得酥而不散；大火翻滚会把肉煮柴、汤煮浑。",
    signal: "筷子能插进去、骨肉一拨就分开；汤汁收到浓稠。",
    watch: "中途频繁开盖、加水会打断温度；水一次加够，要加就加热水。",
  },
  {
    test: /(爆香|葱姜|葱结|姜片.*煸|炸香)/,
    do: "小火下葱姜，出香味就行，别等变色。",
    why: "葱姜是去腥起香的底味；炸焦了会发苦，整锅都救不回来。",
    signal: "闻到明显的葱姜香、边缘微微起泡。",
    watch: "油太热一下去就糊；糊了宁可倒掉重来，别硬用。",
  },
  {
    test: /(收汁|收稠|汁稠|汤汁收)/,
    do: "开大火，晃锅别用铲子猛翻，看到汁能裹住食材就关火。",
    why: "收汁是让味道浓缩挂在菜上；收过头会咸、发苦。",
    signal: "锅底汁少、勺背一划能露出锅底，食材油亮。",
    watch: "糖多的菜特别容易焦，最后几十秒要盯着。",
  },
  {
    test: /(腌制|拌渍|拌和|腌|抓匀)/,
    do: "调料先混匀再下去抓，抓到表面发黏，给 5–10 分钟让它吃进去。",
    why: "盐先入底味、让肉质紧一点；现拌现做外面咸里面淡。",
    signal: "食材表面湿润发黏、盆底没有多余汤汁。",
    watch: "盐一次放多就没法回头，先少放。",
  },
  {
    test: /(切|剁|片|丝|块|段|丁)/,
    do: "先把刀和案板摆稳，切得厚薄一致，再按步骤要求的大小来。",
    why: "大小一致才能同时熟；厚薄不均，薄的烂了厚的还生。",
    signal: "抓一把看，块/片大小差不多。",
    watch: "圆的东西先切一刀出平面再切，别让它滚。",
  },
  {
    test: /(淋|浇|明油|香油|起锅)/,
    do: "关火后再淋油/浇汁，用余温把香味带出来。",
    why: "香油和明油一遇高温就失香；关火后淋才留得住。",
    signal: "表面有一层薄亮的油光。",
    watch: "别在滚油里倒香油，会苦。",
  },
  {
    test: /(炒|煸|翻)/,
    do: "锅先烧热再下油，食材分批下，先别急着翻，等一面定型再动。",
    why: "锅不够热会粘；一直翻温度上不来，出水变成煮。",
    signal: "边缘微微焦黄、锅里声音从「沙沙」变「滋滋」。",
    watch: "一次下太多会降温出水；水分没控干下锅会炸油。",
  },
];

const ASKS = [
  "这步做完了吗？火候看着怎么样，跟我说一句。",
  "手上到哪一步了？有拿不准的直接问。",
  "这个状态对上了吗？没对上就说，我帮你调。",
  "先别急着下一步，你看颜色/香味像不像我说的那样？",
];

const GENERIC: Omit<Hint, "test"> = {
  do: "按这句话做完再往下，别跳步。",
  why: "老菜谱的步骤短，但前后顺序是有道理的。",
  signal: "做到步骤里说的状态（颜色、声音、软硬）再往下。",
  watch: "拿不准就停下来问，别硬着头皮做。",
};

/** 从步骤文本挑一条提示；没命中就用通用。 */
function hintFor(text: string): Omit<Hint, "test"> {
  for (const hint of HINTS) if (hint.test.test(text)) return hint;
  return GENERIC;
}

/** 一步一句：长步骤拆成前半句做，后半句留到下一次。 */
function firstClause(text: string): string {
  const trimmed = text.trim();
  const cut = trimmed.search(/[。；;]/);
  if (cut > 6 && cut < trimmed.length - 1) return trimmed.slice(0, cut).trim();
  return trimmed;
}

/**
 * 生成一张教学卡。
 * @param step - 菜谱原文的一步。
 * @param index - 第几步（0 起），只用于轮换反问句。
 * @returns 四段提示 + 反问。
 */
export function coachForStep(step: string, index = 0): CoachCard {
  const hint = hintFor(step);
  return {
    do: `${firstClause(step)}${hint.do && !firstClause(step).includes(hint.do) ? ` ${hint.do}` : ""}`,
    why: hint.why,
    signal: hint.signal,
    watch: hint.watch,
    ask: ASKS[index % ASKS.length]!,
  };
}

/** 用户说「咸了/糊了/没熟」时的补救；返回一句可执行的话。 */
export function rescueFor(text: string): string | null {
  const t = String(text ?? "");
  if (/(咸|齁)/.test(t)) return "咸了别再补盐：加半勺糖、少半碗水，或者多配一口饭/面；后面的菜酱油减半。";
  if (/(淡|没味)/.test(t)) return "淡了分两次补盐，边尝边加；汤菜可以收一点汁把味道提上来。";
  if (/(糊|焦|苦)/.test(t)) return "先关火，别拿铲子刮锅底（糊味会散到整锅）；能换锅就换，换不了就把上层盛出来。";
  if (/(太油|油腻)/.test(t)) return "撇掉表面浮油，加一点醋或配个清爽的凉菜；下一顿少放油。";
  if (/(没熟|夹生|生的|咬不动)/.test(t)) return "加两勺热水、盖盖转小火再焖 3–5 分钟；肉类的再切小块一点回锅。";
  if (/(火大|冒烟|油温高)/.test(t)) return "立刻关火或离火，等油温降下来再下食材；已经冒烟的油别用了。";
  if (/(辣|麻)/.test(t)) return "加一点糖或牛奶/椰浆压辣；下一顿少放辣椒。";
  if (/(孩子|老人)/.test(t)) return "先分出一份不加辣不重盐的，再给剩下的调味；切小块一点更安全。";
  if (/(时间|来不及|赶)/.test(t)) return "改成大火快做：能蒸的蒸、能切薄就切薄；后面的步骤别追求完整，先让一顿饭落地。";
  return null;
}

// ───────── 课程状态（落盘） ─────────

function readFile(file: string): LessonFile {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object") {
      return {
        version: FILE_VERSION,
        current: parsed.current ?? null,
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : [],
      };
    }
  } catch {
    // 读坏就重开，不把课程当成长期数据
  }
  return { version: FILE_VERSION, current: null, history: [] };
}

function writeFile(file: string, data: LessonFile): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data, null, 1), "utf8");
  } catch {
    // 落盘失败不影响这一轮教学：课程退化成单轮
  }
}

/** 开课时要查菜谱；传入 getter 避免模块 import 循环。 */
export interface TeachDeps {
  /** 课程状态文件。 */
  file: string;
  /** 按 id 取菜谱（返回记录或 null）。 */
  recipe: (id: string) => any;
  /** 家人口味/忌口摘要，用在开场一句。 */
  profileNote?: () => string | null;
}

/** 开一课。 */
export function startLesson(deps: TeachDeps, recipeId: string, mode: "beginner" | "quick" = "beginner"): { lesson: Lesson; card: CoachCard } | { error: string } {
  const r = deps.recipe(recipeId);
  if (!r) return { error: `没找到菜谱 ${recipeId}：先用 recipe_search 拿 id，或者直接报菜名。` };
  const steps = (Array.isArray(r.steps) ? r.steps : []).map((s: any) => String(s)).filter(Boolean);
  if (!steps.length) return { error: `《${r.title}》没有步骤，换一道或直接讲给你听。` };
  const lesson: Lesson = {
    id: `lesson-${Date.now().toString(36)}`,
    recipeId: String(r.id),
    title: String(r.title),
    minutes: r.minutes ?? null,
    servings: r.servingsBase ?? null,
    mode,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    stepIndex: 0,
    steps: mode === "quick" ? steps.slice(0, 4) : steps,
    prep: (Array.isArray(r.ingredients) ? r.ingredients : []).slice(0, 14).map((i: any) => ({
      name: String(i.name ?? ""),
      amount: String(i.amount || i.qualifier || (i.grams ? `${i.grams}g` : "")),
    })),
    notes: [],
  };
  const data = readFile(deps.file);
  data.current = lesson;
  writeFile(deps.file, data);
  return { lesson, card: coachForStep(lesson.steps[0]!, 0) };
}

/** 当前课程（没有就 null）。 */
export function currentLesson(deps: TeachDeps): Lesson | null {
  return readFile(deps.file).current;
}

/** 前进一步；已到最后一步时不自动结束，提示结束。 */
export function advanceLesson(deps: TeachDeps, lessonId?: string): { lesson: Lesson; card: CoachCard | null; done: boolean } | { error: string } {
  const data = readFile(deps.file);
  const lesson = data.current;
  if (!lesson) return { error: "现在没有正在上的课。想学哪道菜？说菜名或先搜一下。" };
  if (lessonId && lesson.id !== lessonId) return { error: `课程 id 对不上（当前是 ${lesson.id}）。` };
  const nextIndex = lesson.stepIndex + 1;
  if (nextIndex >= lesson.steps.length) {
    return { lesson, card: null, done: true };
  }
  lesson.stepIndex = nextIndex;
  lesson.updatedAt = new Date().toISOString();
  data.current = lesson;
  writeFile(deps.file, data);
  return { lesson, card: coachForStep(lesson.steps[nextIndex]!, nextIndex), done: false };
}

/** 记用户的一句反馈，并给补救建议。 */
export function noteLesson(deps: TeachDeps, text: string): { lesson: Lesson; advice: string | null } | { error: string } {
  const data = readFile(deps.file);
  const lesson = data.current;
  if (!lesson) return { error: "现在没有正在上的课。" };
  const advice = rescueFor(text);
  lesson.notes.push({ at: new Date().toISOString(), text: String(text).slice(0, 200), advice });
  lesson.updatedAt = new Date().toISOString();
  data.current = lesson;
  writeFile(deps.file, data);
  return { lesson, advice };
}

/** 结束一课，落到历史里。 */
export function finishLesson(deps: TeachDeps, verdict?: Lesson["verdict"]): { lesson: Lesson; stepsDone: number; total: number } | { error: string } {
  const data = readFile(deps.file);
  const lesson = data.current;
  if (!lesson) return { error: "现在没有正在上的课。" };
  lesson.doneAt = new Date().toISOString();
  lesson.verdict = verdict ?? null;
  lesson.updatedAt = lesson.doneAt;
  data.current = null;
  data.history = [lesson, ...data.history].slice(0, MAX_HISTORY);
  writeFile(deps.file, data);
  return { lesson, stepsDone: lesson.stepIndex + 1, total: lesson.steps.length };
}

/** 给模型看的这一步文本。 */
export function renderCoach(lesson: Lesson, card: CoachCard, extra?: { advice?: string | null; prep?: boolean }): string {
  const total = lesson.steps.length;
  const no = lesson.stepIndex + 1;
  const lines = [
    `《${lesson.title}》第 ${no}/${total} 步${lesson.minutes ? `（预计 ${lesson.minutes} 分钟）` : ""}`,
    `原文：${lesson.steps[lesson.stepIndex]}`,
    "",
    `做：${card.do}`,
    `为什么：${card.why}`,
    `怎么判断好了：${card.signal}`,
    `注意：${card.watch}`,
  ];
  if (extra?.prep) {
    lines.push("", `先备料（${lesson.prep.length} 样）：`);
    for (const item of lesson.prep) lines.push(`  · ${item.name}${item.amount ? ` ${item.amount}` : ""}`);
  }
  if (extra?.advice) lines.push("", `补救：${extra.advice}`);
  lines.push("", `问我一句：${card.ask}`);
  return lines.join("\n");
}
