/**
 * 互动教学 + 桌宠桥：不装 DSH、不开浏览器，真跑状态机与规则。
 *
 * 覆盖：
 *   1. 教学卡：技法词命中（焯水/炸/勾芡）、反问轮换、没命中回退通用；
 *   2. 补救：咸/糊/没熟/太油 各给一句可执行建议；
 *   3. 课程状态：开课 → next → 最后一步 done → note → finish 落历史；quick 只取前 4 步；
 *   4. 桌宠桥：dsh-pet 契约（锁→气泡→动画→释放、origin 推导、右键菜单）、dafeiyu 的 /play、关掉全静默。
 *
 * 跑法：node tools/teach-test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, unlinkSync, readFileSync } from "node:fs";
import { coachForStep, rescueFor, startLesson, advanceLesson, currentLesson, noteLesson, finishLesson } from "../src/teach.ts";
import { createPetBridge, readPetConfigFile } from "../src/pet.ts";
import { writeFileSync } from "node:fs";

const results = [];
const check = (label, fn) => {
  try {
    fn();
    results.push({ label, ok: true });
  } catch (error) {
    results.push({ label, ok: false, detail: String(error && error.message ? error.message : error) });
  }
};

// ───────── 教学卡 ─────────
check("焯水步骤给判断信号", () => {
  const card = coachForStep("锅内放水，置旺火上烧开，把芹菜段放锅内抄一下，随即捞出。", 0);
  assert.ok(card.do.length > 0 && card.signal.length > 0 && card.watch.length > 0);
  assert.equal(typeof card.ask, "string");
});
check("炸物步骤提醒油温与分批", () => {
  const card = coachForStep("炒锅置旺火上，舀入熟猪油，烧至八成热时，倒入鳝块拨散，炸约二分钟捞出。", 1);
  assert.ok(/油温|分批/.test(card.do + card.why), card.do);
});
check("勾芡步骤提醒先化开", () => {
  const card = coachForStep("用湿淀粉调稀勾芡，淋上熟猪油即成。", 2);
  assert.ok(/淀粉先用水调开/.test(card.do), card.do);
});
check("没命中技法也有通用提示", () => {
  const card = coachForStep("将盘子擦干净备用。", 0);
  assert.ok(card.do && card.why && card.signal && card.watch && card.ask);
});
check("反问句随步骤轮换", () => {
  assert.notEqual(coachForStep("把盐放进锅里。", 0).ask, coachForStep("把盐放进锅里。", 1).ask);
});

// ───────── 补救 ─────────
check("咸了给减盐建议", () => assert.ok(/糖|水|饭/.test(rescueFor("有点咸") ?? "")));
check("糊了先关火别刮锅", () => assert.ok(/关火/.test(rescueFor("糊了") ?? "")));
check("没熟给加盖焖", () => assert.ok(/焖|加水/.test(rescueFor("里面没熟") ?? "")));
check("正常话不硬编建议", () => assert.equal(rescueFor("挺好的"), null));

// ───────── 课程状态 ─────────
const FILE = ".teach-test-lessons.json";
if (existsSync(FILE)) unlinkSync(FILE);
const recipe = {
  id: "测试-001",
  title: "测试炒蛋",
  minutes: 10,
  servingsBase: 2,
  ingredients: [{ name: "鸡蛋", amount: "3 个" }, { name: "盐", amount: "少许" }],
  steps: ["鸡蛋打散加盐。", "炒锅烧热放油，油热后倒入蛋液。", "翻炒到凝固即可出锅。"],
};
const deps = { file: FILE, recipe: (id) => (id === "测试-001" ? recipe : null) };

check("开课：首步 + 备料 + 落盘", () => {
  const r = startLesson(deps, "测试-001");
  assert.ok(!("error" in r));
  assert.equal(r.lesson.stepIndex, 0);
  assert.equal(r.lesson.steps.length, 3);
  assert.equal(r.lesson.prep.length, 2);
  assert.ok(r.card.do.length > 0);
  assert.ok(currentLesson(deps));
});

check("next 推进；最后一步给 done", () => {
  const r1 = advanceLesson(deps);
  assert.ok(!("error" in r1) && !r1.done && r1.lesson.stepIndex === 1);
  const r2 = advanceLesson(deps);
  assert.ok(!("error" in r2) && !r2.done && r2.lesson.stepIndex === 2);
  const r3 = advanceLesson(deps);
  assert.ok(!("error" in r3) && r3.done === true);
});

check("note 记反馈并给补救", () => {
  const r = noteLesson(deps, "有点咸");
  assert.ok(!("error" in r));
  assert.ok(r.advice && /糖|水|饭/.test(r.advice));
  assert.equal(r.lesson.notes.length, 1);
});

check("finish 落到历史并清空当前课", () => {
  const r = finishLesson(deps, "ok");
  assert.ok(!("error" in r));
  assert.equal(r.total, 3);
  assert.equal(currentLesson(deps), null);
  assert.equal(JSON.parse(readFileSync(FILE, "utf8")).history.length, 1);
});

check("没有课时的错误是给模型看的", () => {
  const r = advanceLesson(deps);
  assert.ok("error" in r && /没有正在上的课/.test(r.error));
});

check("quick 模式只取前 4 步", () => {
  const long = { ...recipe, id: "测试-002", steps: ["1", "2", "3", "4", "5", "6"] };
  const r = startLesson({ file: FILE, recipe: (id) => (id === "测试-002" ? long : null) }, "测试-002", "quick");
  assert.ok(!("error" in r));
  assert.equal(r.lesson.steps.length, 4);
  finishLesson(deps);
});

check("查不到菜谱给可执行的错误", () => {
  const r = startLesson(deps, "不存在的菜");
  assert.ok("error" in r && /没找到菜谱/.test(r.error));
});

if (existsSync(FILE)) unlinkSync(FILE);

// ───────── pet.json 文件配置（无插件表单时的后门） ─────────
check("pet.json：文件配置能读出来", () => {
  const file = ".teach-test-pet.json";
  writeFileSync(file, JSON.stringify({ enabled: true, kind: "dshpet", petId: "main", surface: "any" }), "utf8");
  const parsed = readPetConfigFile(file);
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.kind, "dshpet");
  assert.equal(parsed.surface, "any");
  unlinkSync(file);
});
check("pet.json：不存在/读坏都退空对象", () => {
  assert.deepEqual(readPetConfigFile(".no-such-pet.json"), {});
  const bad = ".teach-test-bad.json";
  writeFileSync(bad, "{ not json", "utf8");
  assert.deepEqual(readPetConfigFile(bad), {});
  unlinkSync(bad);
});

// ───────── 桌宠桥 ─────────
const calls = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const json = (value) => ({ ok: true, status: 200, json: async () => value });
/** dsh-pet 契约：/state 探测、/broadcast 写气泡、/anim 点播（**不抢锁**）、/menu/item 注册、/menu/events 长轮询。 */
const dshPetFetch = async (url, init) => {
  const href = String(url);
  calls.push({ url: href, body: init?.body ? JSON.parse(String(init.body)) : null, method: init?.method ?? "GET" });
  if (href.includes("/broadcast")) return json({ ok: true });
  if (href.includes("/anim")) return json({ ok: true });
  if (href.includes("/menu/item")) return json({ ok: true });
  if (href.includes("/menu/events")) return json({ ok: true, events: { "学做菜": "main" } });
  return json({ sections: {} });
};
const originalFetch = globalThis.fetch;
const petResults = [];

const pet = async () => {
  globalThis.fetch = dshPetFetch;
  try {
    // 1) 关掉 = 全静默
    calls.length = 0;
    const off = createPetBridge({ enabled: false, kind: "dshpet", petId: "main" });
    assert.equal(await off.play("waving"), false);
    assert.equal(await off.say("start", "hi"), false);
    assert.equal(calls.length, 0, "关掉时不应发请求");
    petResults.push({ ok: true, label: "桌宠关掉时全静默（返回 false，不发请求）" });

    // 2) dsh-pet：/broadcast（带 speak）→ /anim；不抢锁（抢锁会把桌宠冻住、挡住用户对话）
    calls.length = 0;
    const dsh = createPetBridge({
      enabled: true,
      kind: "dshpet",
      baseUrl: "http://127.0.0.1:51000/dsh-pet-7340",
      petId: "main",
      timeoutMs: 500,
      actions: { start: "工作状态-思考冒泡", step: "", done: "", note: "" },
      speak: true,
    });
    assert.equal(await dsh.say("start", "开始学做冰糖元蹄"), true);
    const paths = calls.map((c) => c.url.split("/dsh-pet-7340")[1]?.split("?")[0]);
    assert.deepEqual(paths, ["/broadcast", "/anim"]);
    assert.ok(!calls.some((c) => c.url.includes("/lock")), "不该抢锁");
    assert.ok(calls.find((c) => c.url.includes("/broadcast"))?.url.includes("surface=any"), "broadcast 要带 surface");
    assert.deepEqual(calls.find((c) => c.url.includes("/broadcast")).body, { text: "开始学做冰糖元蹄", speak: true });
    assert.deepEqual(calls.find((c) => c.url.includes("/anim")).body, { name: "工作状态-思考冒泡" });
    petResults.push({ ok: true, label: "dsh-pet：直接写气泡（带语音）→ 点播动作，不抢锁" });

    // 3) setOrigin 后自动推出 /dsh-pet-7340
    calls.length = 0;
    const auto = createPetBridge({ enabled: true, kind: "dshpet", timeoutMs: 500 });
    auto.setOrigin("http://127.0.0.1:51234");
    assert.equal(await auto.say("step", "油温到了就下锅"), true);
    assert.ok(calls.every((c) => c.url.startsWith("http://127.0.0.1:51234/dsh-pet-7340")), JSON.stringify(calls.map((c) => c.url)));
    petResults.push({ ok: true, label: "dsh-pet：由 webServer origin 推出 /dsh-pet-7340" });

    // 4) dafeiyu：POST /play（带 text，失败退回只发 clip）
    calls.length = 0;
    let first = true;
    globalThis.fetch = async (url, init) => {
      const href = String(url);
      calls.push({ url: href, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (href.endsWith("/play") && first) { first = false; return { ok: false, status: 500 }; }
      return { ok: true, status: 200 };
    };
    const dafeiNoClip = createPetBridge({ enabled: true, kind: "dafeiyu", baseUrl: "http://127.0.0.1:7799", timeoutMs: 500 });
    assert.equal(await dafeiNoClip.say("start", "开始学做冰糖元蹄"), false, "没配 clip 的节点静默");
    const dafei = createPetBridge({
      enabled: true, kind: "dafeiyu", baseUrl: "http://127.0.0.1:7799", timeoutMs: 500,
      actions: { start: "ext_hello", step: "", done: "", note: "" },
    });
    assert.equal(await dafei.say("start", "开锅了"), true);
    assert.deepEqual(calls.at(-1).body, { clip: "ext_hello" });
    petResults.push({ ok: true, label: "dafeiyu：POST /play（带 text，失败退回只发 clip）" });

    // 5) 右键菜单：注册 + 长轮询点击（契约：{ ok:true, events:{ 标签: petId|null } }）
    calls.length = 0;
    globalThis.fetch = dshPetFetch;
    const menu = createPetBridge({ enabled: true, kind: "dshpet", baseUrl: "http://127.0.0.1:51000/dsh-pet-7340", timeoutMs: 500 });
    assert.equal(await menu.registerMenu(["学做菜"]), true);
    assert.deepEqual(calls.find((c) => c.url.includes("/menu/item")).body, {
      owner: "recipe-homie", labels: ["学做菜"], target: "both",
    });
    let clicked = null;
    let stop = menu.pollMenu((label) => { clicked = label; });
    await sleep(120);
    stop();
    assert.equal(clicked, "学做菜");
    petResults.push({ ok: true, label: "dsh-pet：右键菜单注册 + 点击长轮询" });

    // 5b) 未注册的 owner（{ok:false, reason:"unknown-owner"}）不是点击。
    //     0.10.5 真机故障：把对象的键当标签 → 每秒播一次同一句，桌宠被刷屏、用户没法对话。
    calls.length = 0;
    globalThis.fetch = async (url) => {
      const href = String(url);
      calls.push({ url: href, body: null });
      if (href.includes("/menu/events")) return json({ ok: false, reason: "unknown-owner", message: "这个 owner 没有注册，重新注册即可" });
      return json({ ok: true });
    };
    const ghost = createPetBridge({ enabled: true, kind: "dshpet", baseUrl: "http://127.0.0.1:51000/dsh-pet-7340", timeoutMs: 500 });
    const ghostSeen = [];
    stop = ghost.pollMenu((label) => ghostSeen.push(label));
    await sleep(150);
    stop();
    assert.deepEqual(ghostSeen, [], `unknown-owner 触发了点击：${JSON.stringify(ghostSeen)}`);
    petResults.push({ ok: true, label: "dsh-pet：unknown-owner 不当成点击（刷屏回归）" });

    // 5c) 标记被取走后回 null：也不算点击
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.includes("/menu/events")) return json({ ok: true, events: { "学做菜": null } });
      return json({ ok: true });
    };
    const idle = createPetBridge({ enabled: true, kind: "dshpet", baseUrl: "http://127.0.0.1:51000/dsh-pet-7340", timeoutMs: 500 });
    const idleSeen = [];
    stop = idle.pollMenu((label) => idleSeen.push(label));
    await sleep(150);
    stop();
    assert.deepEqual(idleSeen, [], "null 标记触发了点击");
    petResults.push({ ok: true, label: "dsh-pet：null 标记不算点击" });

    // 5d) 桌宠重启后 owner 丢了：长轮询看到 unknown-owner 要补一次注册，否则入口永远消失。
    calls.length = 0;
    globalThis.fetch = async (url, init) => {
      const href = String(url);
      calls.push({ url: href, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (href.includes("/menu/events")) return json({ ok: false, reason: "unknown-owner" });
      return json({ ok: true });
    };
    const heal = createPetBridge({ enabled: true, kind: "dshpet", baseUrl: "http://127.0.0.1:51000/dsh-pet-7340", timeoutMs: 500 });
    assert.equal(await heal.registerMenu(["学做菜"]), true);
    const realNow = Date.now;
    Date.now = () => realNow() + 10_000; // 模拟「上次注册已经过去很久」
    try {
      stop = heal.pollMenu(() => {});
      await sleep(200);
      stop();
    } finally {
      Date.now = realNow;
    }
    assert.ok(calls.filter((c) => c.url.includes("/menu/item")).length >= 2,
      `补注册没发生：${calls.map((c) => c.url).join(",")}`);
    petResults.push({ ok: true, label: "dsh-pet：桌宠重启（unknown-owner）后自动补注册菜单" });

    // 5e) 长轮询要活过服务端的等待。mock 一个 2s 才吐出点击的桌宠：客户端若沿用普通请求的
    //     1.2s 超时，会在服务端仍挂着 waiter 时掐断 —— 之后到达的点击被「僵尸 waiter」吃掉，
    //     用户看到的就是「点了学做菜没反应」（0.10.6 真机故障）。
    calls.length = 0;
    globalThis.fetch = async (url, init) => {
      const href = String(url);
      calls.push({ url: href, body: null });
      if (href.includes("/menu/events")) {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(json({ ok: true, events: { "学做菜": "main" } })), 2000);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          });
        });
      }
      return json({ ok: true });
    };
    const slow = createPetBridge({ enabled: true, kind: "dshpet", baseUrl: "http://127.0.0.1:51000/dsh-pet-7340", timeoutMs: 500 });
    const slowSeen = [];
    stop = slow.pollMenu((label) => slowSeen.push(label));
    await sleep(2600);
    stop();
    assert.deepEqual(slowSeen, ["学做菜"], `2s 的长轮询被提前掐断，点击丢失：${JSON.stringify(slowSeen)}`);
    assert.ok(calls[0]?.url.includes("wait=9000"), `wait 要在服务端上限（10s）内：${calls[0]?.url}`);
    assert.equal(slow.stats.clicks, 1, `stats.clicks=${slow.stats.clicks}`);
    petResults.push({ ok: true, label: "dsh-pet：长轮询活过服务端等待（点击不再被僵尸 waiter 吃掉）" });
  } catch (error) {
    petResults.push({ ok: false, label: "桌宠桥行为", detail: String(error) });
  } finally {
    globalThis.fetch = originalFetch;
  }
};

await pet();
results.push(...petResults);

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.detail ? `  — ${r.detail}` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exitCode = failed ? 1 : 0;
