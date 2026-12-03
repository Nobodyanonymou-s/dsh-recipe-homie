/**
 * 互动教学 + 桌宠桥：不装 DSH、不开浏览器，真跑状态机与规则。
 *
 * 覆盖：
 *   1. 教学卡：技法词命中（焯水/炸/勾芡）、反问轮换、没命中回退通用；
 *   2. 补救：咸/糊/没熟/太油 各给一句可执行建议；
 *   3. 课程状态：开课 → next → 最后一步 done → note → finish 落历史；quick 只取前 4 步；
 *   4. 桌宠桥：dsh-pet 契约（锁→气泡→动画→释放、origin 推导、右键菜单）、dafeiyu 的 /play、关掉全静默；
 *   5. 桌宠 auto 模式：三态开关、配置解析（模式默认 + 显式键优先）、探测门、/state 形状校验、
 *      负缓存退避、petId 回退、unknown-pet 作废重探。
 *
 * 跑法：node tools/teach-test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, unlinkSync, readFileSync } from "node:fs";
import { coachForStep, rescueFor, startLesson, advanceLesson, currentLesson, noteLesson, finishLesson } from "../src/teach.ts";
import { petModeOf, resolvePetConfig, createPetGate, createPetBridge, readPetConfigFile } from "../src/pet.ts";
import { GREET_LINE } from "../src/pet-chat.ts";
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
    // pollMenu 现在只轮询注册过的标签（没标签不占服务端 waiter），所以先注册再开轮询。
    assert.equal(await ghost.registerMenu(["学做菜"]), true);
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
    assert.equal(await idle.registerMenu(["学做菜"]), true);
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
    assert.equal(await slow.registerMenu(["学做菜"]), true);
    calls.length = 0; // 注册请求不计入下面的 calls[0] 断言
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

// ───────── 桌宠 auto 模式：三态开关 / 配置解析 / 探测门 / 负缓存 ─────────
const petAutoResults = [];
/** 每个用例一条：cond 为真记 PASS，否则 FAIL。 */
const ok = (label, cond) => {
  petAutoResults.push({ ok: cond === true, label, ...(cond === true ? {} : { detail: "断言失败" }) });
};
/** 极简 Response 桩：`{ ok, status, json }`；请求 URL 记进 calls，未命中路由回 `{ok:true}`。 */
const stubFetch = (routes) => async (url, init) => {
  const href = String(url);
  calls.push({ url: href, method: init?.method ?? "GET" });
  const hit = routes.find(([part]) => href.includes(part));
  return hit ? hit[1] : { ok: true, status: 200, json: async () => ({ ok: true }) };
};
const autoBridge = (logger, petId = "main") => {
  const b = createPetBridge({ kind: "auto", petId, surface: "any" }, logger, () => true);
  b.setOrigin("http://127.0.0.1:51234");
  return b;
};

const petAuto = async () => {
  globalThis.fetch = stubFetch([]);
  try {
    // 1) 三态开关：false 关 / true 开 / 其余（含不写）= auto
    calls.length = 0;
    ok("petModeOf：false→off，true→on，其余→auto",
      petModeOf(false) === "off" && petModeOf(true) === "on"
      && petModeOf(undefined) === "auto" && petModeOf(null) === "auto"
      && petModeOf("yes") === "auto" && petModeOf(0) === "auto");

    // 2) auto 模式默认：只开「跟一句」+「碎碎念」+上线问候，菜单/聊天框默认关
    calls.length = 0;
    const autoCfg = resolvePetConfig({}, "auto");
    ok("resolvePetConfig：auto 默认只开跟一句+碎碎念",
      autoCfg.menuLabel === "" && autoCfg.chat === false && autoCfg.react === true
      && autoCfg.nudgeMinutes === 45 && autoCfg.greet === true && autoCfg.kind === "auto"
      && autoCfg.petId === "main" && autoCfg.surface === "any" && autoCfg.timeoutMs === 1200
      && autoCfg.speak === true && typeof GREET_LINE === "string" && GREET_LINE.length > 0);

    // 3) on 模式 = 全功能（今天的默认）；显式写的键永远赢过模式默认（写 "" 也算写）
    calls.length = 0;
    ok("resolvePetConfig：on 全功能，显式键优先",
      resolvePetConfig({}, "on").menuLabel === "学做菜" && resolvePetConfig({}, "on").chat === true
      && resolvePetConfig({ menuLabel: "" }, "on").menuLabel === ""
      && resolvePetConfig({ nudgeMinutes: 0 }, "auto").nudgeMinutes === 0
      && resolvePetConfig({ chat: false }, "on").chat === false
      && resolvePetConfig({ petId: "mimi" }, "auto").petId === "mimi");

    // 4) 探测闸门：dsh-pet 服务在 / loader 条目已加载 / 什么都没有 / dafeiyu 意图
    calls.length = 0;
    const entry = { options: { id: "dsh-pet", name: "dsh-pet" }, fiber: { state: 2 } };
    const gateLoader = createPetGate((n) => (n === "loader" ? { entries: () => [entry] } : undefined), "auto");
    const gateDisabled = createPetGate(
      (n) => (n === "loader" ? { entries: () => [{ options: { id: "dsh-pet", name: "dsh-pet", disabled: true }, fiber: { state: 2 } }] } : undefined),
      "auto",
    );
    // cordis 的 entries 里可能混着 `[callback, runtime]` 这种数组元素，不能当成条目对象
    const gateMixed = createPetGate(
      (n) => (n === "loader" ? { entries: () => [entry, ["cb", "runtime"]] } : undefined),
      "auto",
    );
    let mixedThrew = false;
    try { gateMixed.loader(); gateMixed.petEntry(); } catch { mixedThrew = true; }
    ok("createPetGate：服务 / loader 条目 / 都没有",
      createPetGate((n) => (n === "petApi7340" ? {} : undefined), "auto").open() === true
      && gateLoader.loader() === true && gateLoader.open() === true && gateLoader.petEntry()?.disabled === false
      && gateDisabled.loader() === false
      && createPetGate(undefined, "auto").open() === false
      && createPetGate(undefined, "dafeiyu").open() === true
      && mixedThrew === false);

    // 5) 门关着（active=false）：全静默——零请求、零告警、探测台账不涨
    calls.length = 0;
    const warns5 = [];
    const offGate = createPetBridge(
      { kind: "auto", petId: "main", surface: "any" },
      { warn: (m) => warns5.push(m) },
      () => false,
    );
    offGate.setOrigin("http://127.0.0.1:51234");
    ok("门关着：全静默、零请求、零告警",
      (await offGate.probe()) === false
      && (await offGate.say("note", "hi")) === false
      && (await offGate.play("x")) === false
      && (await offGate.registerMenu(["学做菜"])) === false
      && typeof offGate.pollMenu(() => {}) === "function"
      && calls.length === 0 && warns5.length === 0 && offGate.probeInfo.attempts === 0);

    // 6) /state 回 200 HTML（宿主 SPA fallback）：只看状态码会误判成通了；失败进负缓存、只告警一次
    calls.length = 0;
    const warns6 = [];
    globalThis.fetch = stubFetch([
      ["/state", { ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token <"); } }],
    ]);
    const htmlBridge = autoBridge({ warn: (m) => warns6.push(m) });
    const htmlFirst = await htmlBridge.say("note", "hi");
    const htmlSecond = await htmlBridge.say("note", "hi");
    ok("/state 回 200 HTML：不算通、只告警一次、负缓存不重探",
      htmlFirst === false && htmlBridge.driver === null && htmlBridge.alive === false
      && htmlBridge.probeInfo.reason === "non-json" && htmlBridge.probeInfo.attempts === 1
      && warns6.length === 1 && htmlSecond === false && calls.length === 1
      && htmlBridge.probeInfo.nextAt > Date.now());

    // 7) /state 是 JSON 但没有 pets 对象：也算不通（bad-shape）
    calls.length = 0;
    globalThis.fetch = stubFetch([
      ["/state", { ok: true, status: 200, json: async () => ({ ok: true }) }],
    ]);
    const badShape = autoBridge({ warn: () => {} });
    const badShapeSay = await badShape.say("note", "hi");
    ok("/state 回 {ok:true} 没 pets：bad-shape",
      badShapeSay === false && badShape.driver === null && badShape.probeInfo.reason === "bad-shape");

    // 8) pets 为空对象（渲染端还没上报）：算通；广播用配置的 petId，别乱猜
    calls.length = 0;
    globalThis.fetch = stubFetch([
      ["/state", { ok: true, status: 200, json: async () => ({ counter: 1, sections: {}, pets: {} }) }],
      ["/broadcast", { ok: true, status: 200, json: async () => ({ ok: true }) }],
    ]);
    const emptyPets = autoBridge({ warn: () => {} });
    const emptySay = await emptyPets.say("note", "hi");
    const emptyUrl = calls.find((c) => c.url.includes("/broadcast"))?.url ?? "";
    ok("/state pets 为空对象：算通，广播用配置的 main",
      emptySay === true && emptyUrl.includes("pet=main&surface=any")
      && JSON.stringify(emptyPets.probeInfo.petIds) === "[]"
      && emptyPets.petIdResolved === "main" && emptyPets.driver === "dshpet");

    // 9) 配置的 petId 不在 /state 列表里 → 回退第一只；在列表里 → 按配置用
    calls.length = 0;
    let petState = { counter: 1, sections: {}, pets: { fish: {} } };
    globalThis.fetch = stubFetch([
      ["/state", { ok: true, status: 200, json: async () => petState }],
      ["/broadcast", { ok: true, status: 200, json: async () => ({ ok: true }) }],
    ]);
    const ghostPet = autoBridge({ warn: () => {} }, "ghost");
    const ghostSay = await ghostPet.say("note", "hi");
    const ghostUrl = calls.find((c) => c.url.includes("/broadcast"))?.url ?? "";
    calls.length = 0;
    petState = { counter: 2, sections: {}, pets: { main: {}, fish: {} } };
    const namedPet = autoBridge({ warn: () => {} }, "main");
    const namedSay = await namedPet.say("note", "hi");
    const namedUrl = calls.find((c) => c.url.includes("/broadcast"))?.url ?? "";
    ok("配置的 petId 不在列表里：回退到第一只",
      ghostSay === true && ghostUrl.includes("pet=fish") && ghostPet.petIdResolved === "fish"
      && namedSay === true && namedUrl.includes("pet=main"));

    // 10) 负缓存到期后要重新探（1s 起翻倍；+31s 一定过了 404 那一轮的 1s）
    calls.length = 0;
    globalThis.fetch = stubFetch([
      ["/state", { ok: false, status: 404, json: async () => ({}) }],
    ]);
    const backoff = autoBridge({ warn: () => {} });
    const backoffFirst = await backoff.say("note", "hi");
    const afterFirst = calls.length;
    const realNow = Date.now;
    Date.now = () => realNow() + 31_000;
    let backoffSecond;
    try {
      backoffSecond = await backoff.say("note", "hi");
    } finally {
      Date.now = realNow;
    }
    ok("负缓存过期后重探",
      backoffFirst === false && afterFirst === 1 && backoffSecond === false && calls.length === 2);

    // 11) /menu/item 回 200 非 JSON：payload 解不出来就不算注册成功；没注册过的桥不轮询
    calls.length = 0;
    globalThis.fetch = stubFetch([
      ["/state", { ok: true, status: 200, json: async () => ({ counter: 1, sections: {}, pets: {} }) }],
      ["/menu/item", { ok: true, status: 200, json: async () => { throw new Error("html"); } }],
    ]);
    const menuHtml = autoBridge({ warn: () => {} });
    const menuRegister = await menuHtml.registerMenu(["学做菜"]);
    const noLabel = autoBridge({ warn: () => {} });
    const stopNoLabel = noLabel.pollMenu(() => {});
    await sleep(50);
    stopNoLabel();
    const pollCalls = calls.filter((c) => c.url.includes("/menu/events")).length;
    ok("/menu/item 回 200 非 JSON：注册不算成功；没标签不轮询", menuRegister === false && pollCalls === 0);

    // 12) 广播回 unknown-pet（pet id 校验失败）：作废本次探测结论，5 秒后重新读 /state
    calls.length = 0;
    globalThis.fetch = stubFetch([
      ["/state", { ok: true, status: 200, json: async () => ({ counter: 1, sections: {}, pets: { main: {} } }) }],
      ["/broadcast", { ok: true, status: 200, json: async () => ({ ok: false, reason: "unknown-pet" }) }],
    ]);
    const unknownPet = autoBridge({ warn: () => {} }, "main");
    const unknownSay = await unknownPet.say("note", "hi");
    ok("广播回 unknown-pet：作废探测、5 秒后重探",
      unknownSay === false && unknownPet.driver === null
      && unknownPet.probeInfo.nextAt >= Date.now() + 4000);
  } catch (error) {
    petAutoResults.push({ ok: false, label: "桌宠 auto 模式", detail: String(error) });
  } finally {
    globalThis.fetch = originalFetch;
  }
};

await pet();
results.push(...petResults);

await petAuto();
results.push(...petAutoResults);

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.detail ? `  — ${r.detail}` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exitCode = failed ? 1 : 0;
