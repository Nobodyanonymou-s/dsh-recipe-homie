/**
 * 桌宠对话 → 教学：指令识别 + recall 补丁的单测（离线，不碰真桌宠）。
 *
 * 跑法：node tools/pet-chat-test.mjs
 */
import assert from "node:assert/strict";
import { matchPetCommand, createPetChat, nudgeLine } from "../lib/index.js";

const results = [];
function check(label, fn) {
  try {
    fn();
    results.push({ ok: true, label });
  } catch (error) {
    results.push({ ok: false, label, detail: String(error?.message ?? error) });
  }
}
const eq = (actual, expected, label) => check(label, () => assert.deepEqual(actual, expected));

// ───────── 指令识别 ─────────
check("「教我做干蒸鲤鱼」→ start", () => assert.deepEqual(matchPetCommand("教我做干蒸鲤鱼"), { kind: "start", dish: "干蒸鲤鱼" }));
check("「叫我做清氽丸子」（打错字也认）→ start", () => assert.deepEqual(matchPetCommand("叫我做清氽丸子"), { kind: "start", dish: "清氽丸子" }));
check("「我想做龙井虾仁」→ start", () => assert.deepEqual(matchPetCommand("我想做龙井虾仁"), { kind: "start", dish: "龙井虾仁" }));
check("「教我做开水白菜吧」→ start", () => assert.deepEqual(matchPetCommand("教我做开水白菜吧"), { kind: "start", dish: "开水白菜" }));
check("「教我怎么做」不算指令", () => assert.equal(matchPetCommand("教我怎么做"), null));
check("「我想做点什么」不算指令", () => assert.equal(matchPetCommand("我想做点什么"), null));
check("「教我」不算指令", () => assert.equal(matchPetCommand("教我"), null));
check("「下一步」→ next", () => assert.deepEqual(matchPetCommand("下一步"), { kind: "next" }));
check("「继续吧」→ next", () => assert.deepEqual(matchPetCommand("继续吧"), { kind: "next" }));
check("「做完了」→ finish（无评价）", () => {
  const r = matchPetCommand("做完了");
  assert.equal(r?.kind, "finish");
  assert.equal(r?.verdict, undefined);
});
check("「完课，好吃」→ finish loved", () => assert.deepEqual(matchPetCommand("完课，好吃"), { kind: "finish", verdict: "loved" }));
check("「以后别做了」→ finish never", () => assert.deepEqual(matchPetCommand("以后别做了"), { kind: "finish", verdict: "never" }));
check("「咸了」→ note", () => assert.deepEqual(matchPetCommand("咸了"), { kind: "note" }));
check("「你好」不是指令", () => assert.equal(matchPetCommand("你好"), null));
check("「我明天吃什么好」不是指令", () => assert.equal(matchPetCommand("我明天吃什么好"), null));
check("长句不抢（>40 字）", () => assert.equal(matchPetCommand("教我做" + "红烧肉".repeat(20)), null));

// ───────── 碎碎念提菜的说法（桌宠口吻）─────────
check("碎碎念 roll=0 →「我想吃…」", () => assert.equal(nudgeLine("清氽丸子", 0), "我想吃「清氽丸子」……"));
check("碎碎念 roll=0.99 → 最后一条", () => {
  const line = nudgeLine("清氽丸子", 0.99);
  assert.match(line, /清氽丸子/);
  assert.match(line, /就好了/);
});
check("碎碎念全部是桌宠口吻（第一人称/尝/美味/香），不是助手口吻", () => {
  const seen = [];
  for (let i = 0; i < 6; i += 1) seen.push(nudgeLine("清氽丸子", i / 6));
  assert.equal(new Set(seen).size, 6, `六条应各不相同：${JSON.stringify(seen)}`);
  for (const line of seen) {
    assert.match(line, /清氽丸子/);
    assert.match(line, /我|尝|美味|香/);
    assert.ok(!/吗？$/.test(line), `不该是助手式问句：${line}`);
    assert.ok(line.length <= 30, `太长：${line}`);
  }
});

// ───────── recall 补丁 ─────────
const card = {
  kind: "lesson",
  phase: "start",
  title: "清氽丸子",
  recipeId: "山东-019",
  stepNo: 1,
  total: 2,
  stepText: "将猪肉洗净剁成肉泥，放入碗内，对入少量水、鸡蛋清，顺方向搅匀。",
  coach: { do: "剁肉泥", why: "顺一个方向搅才上劲", signal: "肉馅发黏、能立住", watch: "别一次加太多水", ask: "要不要我多说一句手感？" },
};
const calls = [];
const fakeTeach = async (args) => {
  calls.push(args);
  if (args.action === "start") {
    if (args.recipe_id === "没这菜") return { ok: false, text: "没找到这道菜" };
    return { ok: true, text: "第一步…", card };
  }
  if (args.action === "next") return { ok: true, text: "最后一步", card: { ...card, phase: "done", stepNo: 2 } };
  if (args.action === "note") return { ok: true, text: "补救", card: { ...card, advice: "少加一点水，再搅两分钟" } };
  if (args.action === "finish") return { ok: true, text: "收尾", card: { ...card, phase: "done" } };
  return { ok: false, text: "?" };
};
const activeLesson = () => ({ title: "清氽丸子", recipeId: "山东-019", steps: ["a", "b"], stepIndex: 0 });
const chat = createPetChat({ teach: fakeTeach, current: activeLesson });

check("非指令：不 patch", async () => {});
eq(await chat.recall({ system: "你是女仆", userText: "你好" }), undefined, "非指令不 patch");
check("非指令也计数：calls=1、hits=0", () => {
  assert.equal(chat.stats.calls, 1);
  assert.equal(chat.stats.hits, 0);
});

const started = await chat.recall({ system: "你是女仆", userText: "教我做清氽丸子" });
check("start：system 带本轮教学 + 保留原 system", () => {
  assert.match(started.system, /^你是女仆/);
  assert.match(started.system, /【菜谱台 · 本轮教学】/);
  assert.match(started.system, /清氽丸子/);
  assert.match(started.system, /肉泥/);
  assert.match(started.userText, /菜谱台/);
});
eq(calls.at(-1), { action: "start", recipe_id: "清氽丸子", mode: "beginner" }, "start 透传菜名");

const miss = await chat.recall({ system: "你是女仆", userText: "教我做没这菜" });
check("start 失败：让桌宠说没找到，不编做法", () => {
  assert.match(miss.system, /没找到/);
  assert.match(miss.system, /不要自己编做法/);
  assert.equal(chat.stats.lastError, "start-miss");
});

const nextDone = await chat.recall({ system: "你是女仆", userText: "下一步" });
check("next 到末步：转收尾问评价", () => assert.match(nextDone.system, /最后一步已经讲完/));

const note = await chat.recall({ system: "你是女仆", userText: "咸了" });
check("note：带补救 + 保留原话", () => {
  assert.match(note.system, /补救/);
  assert.match(note.system, /少加一点水/);
  assert.match(note.system, /咸了/);
});

await chat.recall({ system: "你是女仆", userText: "完课，以后别做" });
eq(calls.at(-1), { action: "finish", verdict: "never" }, "finish 带评价透传");

const noLesson = createPetChat({ teach: async () => ({ ok: false, text: "现在没有正在上的课" }), current: () => null });
eq(await noLesson.recall({ system: "s", userText: "下一步" }), undefined, "没课时「下一步」不抢（交还桌宠）");
eq(await noLesson.recall({ system: "s", userText: "咸了" }), undefined, "没课时「咸了」不抢");
eq(await noLesson.recall({ system: "s", userText: "做完了" }), undefined, "没课时「做完了」不抢");
check("没课时统计仍是 0 命中", () => assert.equal(noLesson.stats.hits, 0));

const boom = createPetChat({ teach: async () => { throw new Error("boom"); }, current: activeLesson });
eq(await boom.recall({ system: "s", userText: "下一步" }), undefined, "教学抛错时不 patch（桌宠照旧）");
check("抛错记 lastError", () => assert.match(boom.stats.lastError, /boom/));
check("stats 计数", () => {
  assert.equal(chat.stats.hits >= 4, true);
  assert.equal(chat.stats.lastKind, "finish");
});

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.detail ? `  — ${r.detail}` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exitCode = failed ? 1 : 0;
