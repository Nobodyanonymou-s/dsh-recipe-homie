/**
 * 桌宠对话 → 教学：把桌宠聊天框里的「教我做 X / 下一步 / 糊了 / 做完了」接到本插件的教学引擎上。
 *
 * 走的是 dsh-pet 自己暴露的钩子（`petApi7340.memory.register({id, recall})`），**不改它的配置、
 * 不碰它的文件**：`recall` 在它调用模型之前拿到 `{system, history, userText}`，返回 `{system, userText}`
 * 覆盖本轮输入；原话仍由它自己写进 memory.json，历史与配图逻辑都不受影响。
 *
 * 不匹配指令时返回 `undefined`，桌宠照旧它的女仆闲聊。
 */

/** 给 dsh-pet 的 recall 钩子返回值：只覆盖本轮模型输入，不接管内存。 */
export interface PetRecallPatch {
  system?: string;
  userText?: string;
}

/** 教学引擎入口（复用 cook_teach 的 execute，同一份课程状态）。 */
export type TeachRunner = (args: any) => Promise<any>;

export interface PetChatDeps {
  /** cook_teach 的 execute。 */
  teach: TeachRunner;
  /** 当前在上的课（null = 没课）。 */
  current: () => any;
}

/** recall 的运行计数：`GET /homie/api/pet` 里回出去，查「桌宠对话怎么没接上」用。 */
export interface PetChatStats {
  /** recall 被叫了几次。 */
  calls: number;
  /** 命中指令几次。 */
  hits: number;
  /** 最近一次命中：start / next / note / finish。 */
  lastKind: string | null;
  /** 最近一次命中的时刻。 */
  lastAt: number | null;
  /** 最近一次处理失败的原因（菜没找到、没课…）。 */
  lastError: string | null;
}

export interface PetChat {
  recall(input: { petId?: string; system?: string; history?: unknown[]; userText?: string }): Promise<PetRecallPatch | undefined>;
  readonly stats: PetChatStats;
}

const norm = (value: unknown): string => String(value ?? "").replace(/[\s　]+/g, " ").trim();

/** 「教我做 X」：教/叫/带我、我想做、我要学……结尾允许「吧/呗/怎么做」。 */
const START_PATTERNS: RegExp[] = [
  /^(?:请|麻烦)?(?:教|叫|带)我(?:做|学做|学|来做)?\s*[「《"“]?([^」》"”\s]{1,20}?)[」》"”]?\s*(?:吧|呗|好吗|可以吗|行吗|怎么做|的做法)?[。！!？?]*$/,
  /^(?:请|麻烦)?(?:我)?(?:想|要)(?:做|学做|学)\s*[「《"“]?([^」》"”\s]{1,20}?)[」》"”]?\s*(?:吧|呗|好吗)?[。！!？?]*$/,
];
const NEXT_PATTERN = /^(?:下一步|继续(?:吧|教|讲)?|接下来|然后呢?|好了|做好了|弄好了|弄完了|可以下一步了)[。！!？?]*$/;
const FINISH_PATTERN = /^(?:完课|结课|不学了|学完了|做完了|收工|这顿做完了)\s*[，,、 ]*(好吃|还行|一般|难吃|以后别做|别再做了)?[。！!？?]*$/;
/** 「以后别做了」「不做了」单独说，也算收尾（评价 never）。 */
const NEVER_PATTERN = /^(?:以后别做|别再做|不做了|算了吧)[了]?[。！!？?]*$/;
const VERDICTS: Record<string, "loved" | "ok" | "never"> = {
  好吃: "loved",
  还行: "ok",
  一般: "ok",
  难吃: "never",
  以后别做: "never",
  别再做了: "never",
};
const NOTE_PATTERN = /(盐|咸|淡|糊|焦|没熟|不熟|夹生|太油|油了|辣|苦|腥|太干|太硬|太柴|汤少了|水多了)/;

/** auto 模式首次接通时的上线问候（只说一次，落标记文件）。不提右键菜单/聊天框——auto 下它们默认关。 */
export const GREET_LINE = "菜谱台上线啦～想学做菜就在对话里说「教我做 X」，我一步一步念给你听～";

/**
 * 碎碎念里提一道菜的说法：桌宠口吻（「我想吃…」「听起来很美味」「你帮我尝尝…」），
 * 不是助手口吻（「要不要来道 X？」那种）。只发文字、不配图。
 */
const NUDGE_LINES: ((title: string) => string)[] = [
  (title) => `我想吃「${title}」……`,
  (title) => `「${title}」听起来很美味`,
  (title) => `你帮我尝尝「${title}」嘛`,
  (title) => `我今天有点想吃「${title}」`,
  (title) => `「${title}」闻起来好香……`,
  (title) => `要是我现在能吃到「${title}」就好了`,
];

/**
 * 按 roll（0~1，默认随机）挑一句碎碎念式提菜。
 * @param title - 菜名。
 * @param roll - 0~1 的随机数；传固定值便于测试复现。
 */
export function nudgeLine(title: string, roll: number = Math.random()): string {
  const index = Math.min(NUDGE_LINES.length - 1, Math.max(0, Math.floor(roll * NUDGE_LINES.length)));
  return NUDGE_LINES[index]!(title);
}

/**
 * 从桌宠聊天里认出教学指令。返回 null = 不是指令（交还给桌宠自己的对话）。
 * @param raw - 用户原话。
 */
export function matchPetCommand(raw: string): { kind: "start"; dish: string } | { kind: "next" } | { kind: "note" } | { kind: "finish"; verdict?: "loved" | "ok" | "never" } | null {
  const text = norm(raw);
  if (!text || text.length > 40) return null;
  for (const re of START_PATTERNS) {
    const m = re.exec(text);
    if (m?.[1]) {
      const dish = m[1].trim();
      // 「教我怎么做」「我想做点什么」这种没菜名的，不算指令
      if (dish.length < 2) continue;
      if (/^(?:菜|做菜|饭|什么|啥)$/.test(dish)) continue;
      if (/^(?:点|些)?什么/.test(dish)) continue;
      if (/^(?:怎么|如何|怎样)/.test(dish)) continue;
      return { kind: "start", dish };
    }
  }
  if (NEXT_PATTERN.test(text)) return { kind: "next" };
  if (NEVER_PATTERN.test(text)) return { kind: "finish", verdict: "never" };
  const done = FINISH_PATTERN.exec(text);
  if (done) return { kind: "finish", verdict: done[1] ? VERDICTS[done[1]] : undefined };
  if (text.length <= 12 && NOTE_PATTERN.test(text)) return { kind: "note" };
  return null;
}

/** 本轮教学指令（追加进 system）：让桌宠按这一步讲，别自己编菜。 */
function tutorialBlock(card: any): string {
  if (!card) return "";
  const coach = card.coach ?? {};
  const lines = [
    "【菜谱台 · 本轮教学】",
    `主人正在跟你学做「${card.title}」，当前第 ${card.stepNo}/${card.total} 步。`,
    "请用你自己的语气把这一步讲给主人，规则：",
    "1. 保留做法里的用量、火候与先后顺序；",
    "2. 补一句为什么、怎么判断做好了；",
    "3. 结尾问一句「弄好了就回我：下一步」；",
    "4. 不推荐别的菜、不加表情包、别说你是 AI。",
    "",
    `做法：${card.stepText ?? ""}`,
    coach.why ? `为什么：${coach.why}` : "",
    coach.signal ? `怎么判断：${coach.signal}` : "",
    coach.watch ? `注意：${coach.watch}` : "",
    coach.ask ? `可以反问：${coach.ask}` : "",
  ].filter((line) => line !== "");
  return lines.join("\n");
}

/**
 * 建一个「桌宠对话 → 教学」的 recall 实现。
 * @param deps - 教学入口 + 当前课查询。
 * @returns recall（可直接交给 petApi7340.memory.register）与统计。
 */
export function createPetChat(deps: PetChatDeps): PetChat {
  const stats: PetChatStats = { calls: 0, hits: 0, lastKind: null, lastAt: null, lastError: null };
  const reply = (kind: string, system: string, instruction: string): PetRecallPatch => {
    stats.hits += 1;
    stats.lastKind = kind;
    stats.lastAt = Date.now();
    return {
      system: `${system}\n\n${instruction}`,
      userText: "（按上面【菜谱台】的本轮指令回答主人，别偏离。）",
    };
  };
  const miss = (kind: string, system: string, instruction: string): PetRecallPatch => {
    stats.lastError = kind;
    return reply(kind, system, instruction);
  };

  return {
    stats,
    async recall(input): Promise<PetRecallPatch | undefined> {
      stats.calls += 1;
      const system = String(input?.system ?? "");
      const raw = String(input?.userText ?? "");
      const cmd = matchPetCommand(raw);
      if (!cmd) return undefined;
      // 只有「开课」能在没课时接；下一步 / 补救 / 收尾必须真的在上课，
      // 否则「咸了」「做完了」这种日常话也会被我们抢走（桌宠的闲聊归它自己）。
      if (cmd.kind !== "start" && !deps.current()) return undefined;
      try {
        if (cmd.kind === "start") {
          const r = await deps.teach({ action: "start", recipe_id: cmd.dish, mode: "beginner" });
          if (!r || r.ok === false) {
            return miss("start-miss", system, [
              "【菜谱台 · 本轮教学】",
              `主人想学「${cmd.dish}」，但这个菜谱库里没找到。`,
              "请用你的语气告诉他没找到（别用搜索不到之类的技术说法），",
              "并请他把菜名说得更具体一点（比如「干蒸鲤鱼」「清氽丸子」）；不要自己编做法。",
            ].join("\n"));
          }
          return reply("start", system, tutorialBlock(r.card));
        }
        if (cmd.kind === "next") {
          const r = await deps.teach({ action: "next" });
          if (!r || r.ok === false) {
            return miss("next-miss", system, [
              "【菜谱台 · 本轮教学】",
              "主人说「下一步」，但现在没有正在上的课。",
              "请用你的语气问他今天想学哪道菜（说一句「教我做 X」就行）。",
            ].join("\n"));
          }
          if (r.card?.phase === "done") {
            return reply("next-done", system, [
              "【菜谱台 · 本轮收尾】",
              `「${r.card.title}」最后一步已经讲完了。`,
              "请夸主人一句，并问他这顿怎么样：好吃 / 还行 / 以后别做。",
            ].join("\n"));
          }
          return reply("next", system, tutorialBlock(r.card));
        }
        if (cmd.kind === "note") {
          const r = await deps.teach({ action: "note", text: raw });
          if (!r || r.ok === false) {
            return miss("note-miss", system, [
              "【菜谱台 · 本轮提示】",
              "主人在说做菜时遇到的问题，但现在没有正在上的课。",
              "请用你的语气问一句他是不是在说哪道菜，或者让他先说「教我做 X」。",
            ].join("\n"));
          }
          return reply("note", system, [
            "【菜谱台 · 补救】",
            `主人反馈：${raw}`,
            `给主人的补救：${r.card?.advice ?? ""}`,
            "",
            "请用你的语气把这条补救讲清楚（保留关键动作），说完问一句「要不要继续下一步」。",
          ].join("\n"));
        }
        const r = await deps.teach({ action: "finish", ...(cmd.verdict ? { verdict: cmd.verdict } : {}) });
        if (!r || r.ok === false) {
          return miss("finish-miss", system, [
            "【菜谱台 · 本轮收尾】",
            "主人说做完了，但现在没有正在上的课。",
            "请用你的语气说一句「这轮先记着」，问他下次想学哪道。",
          ].join("\n"));
        }
        return reply("finish", system, [
          "【菜谱台 · 收尾】",
          `这一课「${r.card?.title ?? "这道菜"}」结束了，主人的评价已经记下。`,
          "请用你的语气收个尾（一句夸奖 + 一句下次见），不要长。",
        ].join("\n"));
      } catch (error) {
        stats.lastError = String(error);
        return undefined;
      }
    },
  };
}
