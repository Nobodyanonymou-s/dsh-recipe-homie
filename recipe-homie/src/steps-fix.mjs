/**
 * 语料整理：剥掉 OCR 残留标记、把「借做法」引用展开成真实步骤。
 *
 * 只处理两类（实测 4576 道里 61 道带标签、12 道借做法）：
 *   1. 步骤/附注尾部粘着版面 HTML（`…即可供食。<div align="center">`）；
 *   2. 步骤里写「制作方法与《X》相同」「鳝鱼出骨方法与《炖鳝酥》相同」：
 *      - 整道借 → 用被引菜的步骤替换这句引用（原文补充句保留在后面）；
 *      - 只借一步（出骨/去骨）→ 把被引菜里对应的出骨步骤并进来，替换掉那半句引用；
 *      - 指代不明（「与此相同」「同上」）→ 不动，那是原文在讲同类菜，不是缺做法。
 *
 * 这条 logic 由 `tools/fix-steps.mjs`（修现有语料）与 `integrate.mjs`（重建时写盘前）共用，
 * 保证「跑一次修好的」和「重建出来的」同一口径。运行时不再做这一步。
 */

/** 剥掉 HTML 标签与常见实体，压平空白。 */
export function stripMarkup(value) {
  let text = String(value ?? "");
  if (!text) return "";
  text = text.replace(/<[^>]{0,200}>/g, " ");
  text = text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    const table = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    return table[body.toLowerCase()] ?? match;
  });
  return text.replace(/\s+/g, " ").trim();
}

/** 整道菜借做法，必须出现在句首。 */
const WHOLE_REF = /^(?:制作|烹调|操作)?方法?与\s*[《“"「]?(.+?)[》”"」]?\s*相同\s*[。.，,；;]?/;
/** 只借一步：「鳝鱼出骨方法与《X》相同」「将鳝鱼出骨（方法与《X》相同）」。 */
const PARTIAL_REF = /([^。；;]*?)方法\s*与\s*[《“"「]?(.+?)[》”"」]?\s*相同/;
/** 指代不明，保持原样。 */
const SELF_REF = /与此相同|同上|同前|依此法|照此法/;
/** 目标菜里找「出骨那一步」用的关键词。 */
const DEBONE = /出骨|去骨|拆骨|剔骨/;

/** 引用里常带动作说明（`“鸡包鱼翅”整鸡去骨`）：取引号内/开头的菜名。 */
function refTitleOf(raw) {
  const cut = String(raw ?? "").split(/[》”"」]/)[0] ?? "";
  return cut.replace(/[《“"「]/g, "").trim();
}

function findByTitle(byTitle, rawTitle) {
  const title = refTitleOf(rawTitle);
  if (!title) return null;
  if (byTitle.has(title)) return byTitle.get(title);
  // 引用里常把菜名和动作连写；退一步做包含匹配（库小，O(n) 无所谓）
  for (const [key, recipe] of byTitle) {
    if (key.startsWith(title) || title.startsWith(key)) return recipe;
  }
  return null;
}

/** 被引菜里「出骨」那一步；把开头的「整鸭出骨：」标签剥掉，避免拼出「整鸡出骨：整鸭出骨：…」。 */
function stripDeboneLabel(step) {
  return String(step ?? "").replace(/^整?[鸡鸭鱼肉鳝鸡]*出骨[:：]\s*/, "").trim();
}

function deboneStepOf(recipe, allowFirst = false) {
  const steps = recipe?.steps ?? [];
  const keyword = steps.find((s) => DEBONE.test(String(s)));
  // 有的书把出骨写进行文里（「沿脊骨划下成整条鳝肉」），没有关键词：出骨类引用退到第一步。
  const picked = keyword ?? (allowFirst ? steps[0] : undefined);
  return picked === undefined ? null : stripDeboneLabel(picked);
}

/** 「鳝鱼出骨」「将鳝鱼出骨（」「…洗去粘液，出骨（」→ 「出骨」。 */
function normalizePart(part) {
  const segment = String(part ?? "")
    .replace(/[（(]/g, "")
    .split(/[，,、：:]/)
    .pop() ?? "";
  return segment.replace(/^将/, "").replace(/的方法?$/, "").trim();
}

/**
 * 修一份全库：剥标记、展开借做法。
 * @param {Array<Record<string, any>>} records - recipes 记录（会被原地修改）
 * @returns {{tagged: number, whole: number, partial: number, unresolved: Array<{id: string, title: string, ref: string}>}}
 */
export function fixCorpus(records) {
  const report = { tagged: 0, whole: 0, partial: 0, unresolved: [] };

  // 1) 剥标记（步骤 / 附注 / 特点）
  for (const r of records) {
    const before = JSON.stringify([r.steps, r.notes, r.features]);
    r.steps = (Array.isArray(r.steps) ? r.steps : []).map(stripMarkup).filter(Boolean);
    const notes = Array.isArray(r.notes) ? r.notes : typeof r.notes === "string" && r.notes.trim() ? [r.notes] : [];
    r.notes = notes.map((n) => stripMarkup(typeof n === "string" ? n : n?.text ?? "")).filter(Boolean);
    if (typeof r.features === "string") r.features = stripMarkup(r.features);
    if (JSON.stringify([r.steps, r.notes, r.features]) !== before) report.tagged++;
  }

  const byTitle = new Map();
  for (const r of records) if (r.title && !byTitle.has(r.title)) byTitle.set(r.title, r);

  const addNote = (r, note) => {
    const notes = Array.isArray(r.notes) ? r.notes : (r.notes = []);
    if (!notes.includes(note)) notes.push(note);
  };

  // 2) 整道借做法：被引菜步骤直接并进来（先做，后面只借一步的引用可能指向这些菜）
  for (const r of records) {
    const steps = r.steps ?? [];
    const at = steps.findIndex((s) => WHOLE_REF.test(String(s)));
    if (at < 0) continue;
    const step = String(steps[at]);
    const match = WHOLE_REF.exec(step);
    const rest = step.slice(match[0].length).trim();
    const target = findByTitle(byTitle, match[1]);
    if (!target || target === r) {
      report.unresolved.push({ id: r.id, title: r.title, ref: match[1] });
      continue;
    }
    const merged = [...target.steps, ...(rest ? [rest] : [])];
    r.steps = [...steps.slice(0, at), ...merged, ...steps.slice(at + 1)];
    addNote(r, `做法同《${target.title}》（原文只写了引用，步骤已并入）。`);
    report.whole++;
  }

  // 3) 只借一步：把被引菜里对应的出骨步骤并进来，替换掉半句引用
  // 跑两遍：被引菜自己也可能是引用（南北册抄江苏册的「鸡包鱼翅」），第二遍才拿得到真步骤。
  for (let pass = 0; pass < 2; pass++) {
    let fixedAny = false;
    for (const r of records) {
      const steps = r.steps ?? [];
      let changed = false;
      const next = [];
      const expanded = new Set();
      // 已经展开过的（附注里留了痕迹）不再动，保证「跑两次」不重复追加。
      const doneParts = new Set(
        (r.notes ?? [])
          .map((n) => String(n).match(/^「(.+?)」这一步做法同/)?.[1])
          .filter(Boolean),
      );
      for (const rawStep of steps) {
        const step = String(rawStep);
        if (SELF_REF.test(step)) {
          next.push(step);
          continue;
        }
        const match = PARTIAL_REF.exec(step);
        if (!match) {
          next.push(step);
          continue;
        }
        const part = normalizePart(match[1]) || "出骨";
        if (doneParts.has(part)) {
          next.push(step);
          continue;
        }
        // 同一道菜里重复抄了两次同一句引用（江苏-145）：只展开一次，第二句丢掉。
        if (expanded.has(part)) {
          changed = true;
          continue;
        }
        expanded.add(part);
        const target = findByTitle(byTitle, match[2]);
        const debone = deboneStepOf(target, DEBONE.test(part));
        if (!debone) {
          report.unresolved.push({ id: r.id, title: r.title, ref: match[2] });
          next.push(step);
          continue;
        }
        // 引用之外的字都是这道菜自己的内容，不能丢：
        //   prefix = 同行引用前半句（如「将野鸭…。然后将鸭、野鸭、」）；
        //   rest   = 引用之后（「）。分别洗净…」）。
        const prefix = step.slice(0, match.index).trim();
        const rest = step
          .slice(match.index + match[0].length)
          .replace(/^[）)。.，,、；;\s]+/, "")
          .trim();
        // 第二遍会再看到「引用夹在长句里、原句保留」的那种 step：已经并过就不再并。
        if (next.some((s) => String(s).startsWith(`${part}：`))) {
          next.push(step);
          continue;
        }
        if (prefix) {
          // 引用夹在长句里：原句保留，另起一步给出被借做法，避免把前半句拼坏。
          next.push(step);
          next.push(`${part}：${debone}`);
        } else {
          next.push(`${part}：${debone}${rest ? ` ${rest}` : ""}`);
        }
        addNote(r, `「${part}」这一步做法同《${target.title}》，已并入该菜的出骨步骤。`);
        changed = true;
        fixedAny = true;
        report.partial++;
      }
      if (changed) {
        // 同一句重复（江苏-145 有两行一模一样的引用）时只留一份
        r.steps = [...new Set(next)];
      }
    }
    if (!fixedAny) break;
  }

  return report;
}
