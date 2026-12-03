/**
 * 面板路由的「可选服务」时序测试：用真的 cordis（不是假 ctx）验证
 * `webServer` 比插件 apply 晚就绪时，路由仍然会注册上。
 *
 * 0.9.0 的真实 bug：apply 里 `ctx.get('webServer')` 取一次，取不到就永久跳过，
 * 装到 Web 宿主上 /homie/api/* 全 404。这里把两种时序都钉住。
 *
 * 0.12.0：桌宠三态门 + 首次问候。enabled 不写 = auto（门 = 宿主上 provide 的
 * petApi7340 服务，或 loader 里已加载的 dsh-pet 条目）；true = on 强开全功能
 * （菜单「学做菜」+ 聊天钩子 + 跟一句 + 碎碎念）；false = off。auto 只开
 * 「跟一句」+「碎碎念」，首次接通说一句上线问候（pet-greeted 标记，只说一次）。
 *
 * 跑法：node tools/panel-inject-test.mjs
 */
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Context } from "@deepseek-ai/cordis";
import { apply, inject, name, GREET_LINE } from "../lib/index.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));   // recipe-homie/
// 沙箱禁写系统 Temp：临时目录建在项目内（_tmp*/ 已被 .gitignore 忽略）。
const TMP = mkdtempSync(join(ROOT, "_tmp-inject-"));
mkdirSync(join(TMP, "data"));
for (const f of ["recipes.processed.jsonl", "presets.json"]) copyFileSync(join(ROOT, "data-sample", f), join(TMP, "data", f));
const MARKER = join(TMP, "pet-greeted");
const PET_JSON = join(TMP, "pet.json");
const DATA_DIR = join(TMP, "data");   // dataDir 的上一级就是 stateDir === TMP：pet.json / pet-greeted 都落这里

const results = [];
const check = (label, fn) => {
  try {
    fn();
    results.push({ label, ok: true });
  } catch (error) {
    results.push({ label, ok: false, detail: String(error && error.message ? error.message : error) });
  }
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 调面板路由（照 panel-smoke 的写法）：不走 HTTP，直接打 handler。 */
function callRoute(routes, path) {
  const handler = routes.get(path);
  assert.ok(handler, `没有注册 ${path}`);
  const req = Readable.from([]);
  req.method = "GET";
  req.url = path;
  req.headers = { host: "127.0.0.1:51000" };
  return new Promise((resolve, reject) => {
    const res = {
      status: 0,
      payload: null,
      writeHead(status) { this.status = status; },
      end(text) {
        try {
          this.payload = text ? JSON.parse(text) : null;
          resolve(this);
        } catch (e) {
          reject(e);
        }
      },
    };
    handler(req, res);
  });
}
const petStatus = (routes) => callRoute(routes, "/homie/api/pet").then((r) => r.payload.data);

const petApiService = (chatHooks) => ({ memory: { register: (def) => { chatHooks.push(def); return () => {}; } } });

/** 最小宿主：tools 必选；webServer / petApi7340 / loader 可选、可指定先后。config 显式传，不再依赖仓库里的 pet.json。 */
async function boot({ petConfig, petJson, loader, webServerFirst = true, service, serviceFirst = false, port = 51000 } = {}) {
  const app = new Context();
  const routes = new Map();
  const tools = [];
  const chatHooks = [];
  const webServer = {
    port,
    getOrigin: () => `http://127.0.0.1:${port}`,
    register(route) {
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    },
  };
  if (petJson !== undefined) writeFileSync(PET_JSON, JSON.stringify(petJson));
  else rmSync(PET_JSON, { force: true });
  if (webServerFirst) app.reflect.provide("webServer", webServer);
  if (serviceFirst) app.reflect.provide("petApi7340", petApiService(chatHooks));
  if (loader) app.reflect.provide("loader", { entries: () => loader });
  app.plugin({ name, inject, apply }, { dataDir: DATA_DIR, pet: petConfig ?? {} });
  app.reflect.provide("tools", { register: (t) => { tools.push(t); return () => {}; } });
  await flush();
  if (!webServerFirst) {
    app.reflect.provide("webServer", webServer);
    await flush();
  }
  if (service && !serviceFirst) {
    app.reflect.provide("petApi7340", petApiService(chatHooks));
    await flush();
  }
  return { app, routes, tools, chatHooks };
}

// ---- fetch 桩：一个可配置的桩工厂，记录到 calls（{ url, body }），每个用例前新建。 ----
// scope：只记录 / 只按规则应答带这个子串（用例自己的 port）的请求。前面用例的 app 还活着，
// 它们的长轮询循环会继续打到新桩上——不按端口圈定的话，「零请求」断言会被旧 app 的轮询污染。
const realFetch = globalThis.fetch;
function stubFetch(handlers = {}, scope = "") {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const inScope = !scope || href.includes(scope);
    if (!inScope) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    calls.push({ url: href, body });
    for (const [key, handler] of Object.entries(handlers)) {
      if (href.includes(key)) return typeof handler === "function" ? handler(href, body) : handler;
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  return calls;
}
const OK_STATE = { ok: true, status: 200, json: async () => ({ counter: 1, sections: {}, pets: { main: {} } }) };
const OK = { ok: true, status: 200, json: async () => ({ ok: true }) };
const NOT_FOUND = { ok: false, status: 404, json: async () => ({ ok: false, reason: "not-found" }) };
const count = (calls, key) => calls.filter((c) => c.url.includes(key)).length;
const greetBroadcasts = (calls) => calls.filter((c) => c.url.includes("/broadcast") && c.body?.text === GREET_LINE);
/** 「跟一句」：找菜之后说的那句（不是问候）。 */
const reactBroadcasts = (calls) =>
  calls.filter((c) => c.url.includes("/broadcast") && c.body?.text !== GREET_LINE && /^找到 \d+ 道/.test(c.body?.text ?? ""));

/* ------------------------- A. 原有路由时序（config 显式 { dataDir }） ------------------------- */

rmSync(MARKER, { force: true });
const lateCalls = stubFetch({ "/": NOT_FOUND }, ":51000");
const late = await boot({ webServerFirst: false, port: 51000 });
check("webServer 晚到：12 条路由仍然注册上（0.9.0 在这里失败）", () => assert.equal(late.routes.size, 12));
check("晚到场景下工具照常注册", () => assert.equal(late.tools.length, 11));

const earlyCalls = stubFetch({ "/": NOT_FOUND }, ":51001");
const early = await boot({ webServerFirst: true, port: 51001 });
check("webServer 先到：12 条路由同样注册", () => assert.equal(early.routes.size, 12));
check("没有 dsh-pet（无服务、无 loader）：一个请求都不发", () => {
  assert.equal(lateCalls.length, 0, `晚到场景发了 ${lateCalls.length} 个请求`);
  assert.equal(earlyCalls.length, 0, `先到场景发了 ${earlyCalls.length} 个请求`);
});

/* ----------------------------------- P1 无 dsh-pet ----------------------------------- */

const p1status = await petStatus(late.routes);
check("auto 模式门没开：enabled=false、gate 双 false、menu=null、greeted=none", () => {
  assert.equal(p1status.mode, "auto");
  assert.equal(p1status.enabled, false);
  assert.equal(p1status.gate.service, false);
  assert.equal(p1status.gate.loader, false);
  assert.equal(p1status.menu, null);
  assert.equal(p1status.greeted, "none");
  assert.equal(p1status.configSource, "auto");
  assert.equal(p1status.config.menuLabel, "");
  assert.equal(p1status.config.chat, false);
  assert.equal(p1status.config.react, true);
  assert.equal(p1status.config.nudgeMinutes, 45);
  assert.equal(p1status.config.greet, true);
});

/* ------------------------------- P2 服务晚到 → 问候一次 ------------------------------- */

rmSync(MARKER, { force: true });
let calls = stubFetch({ "/state": OK_STATE, "/broadcast": OK, "/menu/item": OK, "/menu/events": OK }, ":51002");
const p2 = await boot({ service: true, port: 51002 });
await delay(120);
const p2status = await petStatus(p2.routes);
check("petApi7340 晚到：门开，探一次 /state", () => {
  assert.ok(count(calls, "/state") >= 1, `calls=${calls.map((c) => c.url).join(",")}`);
  assert.equal(p2status.driver, "dshpet");
  assert.equal(p2status.probe.ok, true);
});
check("首次接通：桌宠说一句上线问候，且只说一次", () => assert.equal(greetBroadcasts(calls).length, 1));
check("auto 默认不注册右键菜单、不轮询", () => {
  assert.equal(count(calls, "/menu/item"), 0);
  assert.equal(count(calls, "/menu/events"), 0);
  assert.equal(p2status.menu, null);
});
check("auto 默认不挂聊天钩子", () => {
  assert.equal(p2.chatHooks.length, 0);
  assert.equal(p2status.chatHook, null);
});
check("问候成功后落标记", () => {
  assert.ok(existsSync(MARKER), "标记文件没写出来");
  assert.equal(p2status.greeted, "said");
});
check("状态：mode=auto、enabled=true、gate.service=true", () => {
  assert.equal(p2status.mode, "auto");
  assert.equal(p2status.enabled, true);
  assert.equal(p2status.gate.service, true);
});

/* --------------------------- P2b 同一 stateDir 二次启动不再问候 --------------------------- */

// 不删标记：P2 已经写过 pet-greeted。
calls = stubFetch({ "/state": OK_STATE, "/broadcast": OK, "/menu/item": OK, "/menu/events": OK }, ":51003");
const p2b = await boot({ service: true, port: 51003 });
await delay(120);
const p2bstatus = await petStatus(p2b.routes);
check("标记在：二次启动 0 次问候", () => {
  assert.equal(greetBroadcasts(calls).length, 0);
  assert.equal(p2bstatus.greeted, "said");
});

/* ------------------------------------- P3 跟一句 ------------------------------------- */

rmSync(MARKER, { force: true });
calls = stubFetch({ "/state": OK_STATE, "/broadcast": OK }, ":51003");
const searchTool = p2b.tools.find((t) => t.name === "recipe_search");
await searchTool.execute({ q: "鸡" });
await delay(50);
let reacts = reactBroadcasts(calls);
if (!reacts.length) {
  // 样例语料搜「鸡」零命中导致没跟句 → 换个词再试一次；两者都零命中才算失败。
  await searchTool.execute({ q: "肉" });
  await delay(50);
  reacts = reactBroadcasts(calls);
}
check("主会话里找菜：桌宠跟一句（不是问候）", () => {
  assert.ok(reacts.length, `broadcast 文本：${calls.filter((c) => c.url.includes("/broadcast")).map((c) => c.body?.text).join(" | ") || "（没有 /broadcast）"}`);
});

/* ------------------------------ P4 显式 enabled:true = 全功能 ------------------------------ */

rmSync(MARKER, { force: true });
calls = stubFetch({ "/state": OK_STATE, "/menu/item": OK, "/menu/events": OK, "/broadcast": OK }, ":51004");
const p4 = await boot({ petConfig: { enabled: true }, service: true, port: 51004 });
await delay(120);
const p4status = await petStatus(p4.routes);
check("on 模式：注册右键菜单「学做菜」并开始长轮询", () => {
  const menuCall = calls.find((c) => c.url.includes("/menu/item"));
  assert.equal(menuCall?.body?.labels?.[0], "学做菜", JSON.stringify(menuCall?.body));
  assert.ok(count(calls, "/menu/events") >= 1, `轮询次数=${count(calls, "/menu/events")}`);
  assert.equal(p4status.menu.registered, true, JSON.stringify(p4status.menu));
  assert.equal(p4status.menu.polling, true);
});
check("on 模式：聊天钩子挂上（id=recipe-homie，带 recall）", () => {
  assert.equal(p4.chatHooks.length, 1, `register 调了 ${p4.chatHooks.length} 次`);
  assert.equal(p4.chatHooks[0].id, "recipe-homie");
  assert.equal(typeof p4.chatHooks[0].recall, "function");
  assert.equal(p4status.chatHook.registered, true);
});
check("on 模式：不问候（老用户不需要引导）", () => {
  assert.equal(greetBroadcasts(calls).length, 0);
  assert.equal(p4status.greeted, "skipped");
  assert.equal(p4status.mode, "on");
  assert.equal(p4status.config.menuLabel, "学做菜");
  assert.equal(p4status.config.chat, true);
});
const untouched = await p4.chatHooks[0].recall({ system: "你是女仆", userText: "你好" });
check("非教学话术不改写（桌宠照旧闲聊）", () => assert.equal(untouched, undefined));

/* ---------------------------------- P5 显式 enabled:false ---------------------------------- */

rmSync(MARKER, { force: true });
calls = stubFetch({ "/state": OK_STATE }, ":51005");
const p5 = await boot({ petConfig: { enabled: false }, service: true, port: 51005 });
await delay(80);
const p5status = await petStatus(p5.routes);
check("off 模式：服务在也零请求、不挂钩子", () => {
  assert.equal(calls.length, 0, `发了 ${calls.length} 个请求`);
  assert.equal(p5.chatHooks.length, 0);
  assert.equal(p5status.mode, "off");
  assert.equal(p5status.enabled, false);
});

/* ------------------------------------- P6 loader 开门 ------------------------------------- */

rmSync(MARKER, { force: true });
calls = stubFetch({ "/state": OK_STATE, "/broadcast": OK }, ":51006");
const p6 = await boot({ loader: [{ options: { id: "dsh-pet", name: "dsh-pet" }, fiber: { state: 2 } }], port: 51006 });
// 只靠 loader 开门时，门在 apply 尾部的 sync() 就开了——比 webServer 的 inject 回调（给 origin）更早，
// 第一次问候探不到控制口，按 greet 的退避梯（2s 起）等 origin 到了再补一次。所以这里要等过 2s。
await delay(2500);
const p6status = await petStatus(p6.routes);
check("只有 loader 里有 dsh-pet（服务没到）：门也开、问候一次", () => {
  assert.equal(p6status.gate.loader, true);
  assert.equal(p6status.gate.service, false);
  assert.equal(p6status.enabled, true);
  assert.equal(greetBroadcasts(calls).length, 1);
  assert.equal(p6status.gate.petEntry.id, "dsh-pet");
});

rmSync(MARKER, { force: true });
calls = stubFetch({ "/state": OK_STATE, "/broadcast": OK }, ":51007");
const p6b = await boot({ loader: [{ options: { id: "dsh-pet", name: "dsh-pet" }, disabled: true }], port: 51007 });
const p6bstatus = await petStatus(p6b.routes);
check("loader 里的 dsh-pet 被禁用：门关、零请求", () => {
  assert.equal(calls.length, 0, `发了 ${calls.length} 个请求`);
  assert.equal(p6bstatus.gate.loader, false);
  assert.equal(p6bstatus.enabled, false);
});

/* --------------------------- P7 菜单注册退避（0.10.5 真机故障） --------------------------- */

rmSync(MARKER, { force: true });
let menuMisses = 1;
calls = stubFetch({
  "/menu/item": () => {
    if (menuMisses > 0) {
      menuMisses -= 1;
      return NOT_FOUND;
    }
    return OK;
  },
  "/menu/events": OK,
  "/state": OK_STATE,
}, ":51008");
const p7 = await boot({ petConfig: { enabled: true }, port: 51008 });
check("dsh-pet 第一次 /menu/item 404 时注册失败（等重试）", () => {
  const tries = calls.filter((c) => c.url.includes("/menu/item")).length;
  assert.equal(tries, 1, `尝试次数=${tries}（应正好 1 次失败）`);
  assert.equal(menuMisses, 0, "第一次 /menu/item 没有被消费");
});
await delay(1400);
check("1 秒后退避重试：菜单注册成功", () => {
  const tries = calls.filter((c) => c.url.includes("/menu/item")).length;
  assert.ok(tries >= 2, `尝试次数=${tries}：${calls.map((c) => c.url).join(",")}`);
});

/* ------------------------------------ P8 on + menuLabel:"" ------------------------------------ */

rmSync(MARKER, { force: true });
calls = stubFetch({ "/state": OK_STATE, "/menu/item": OK, "/menu/events": OK }, ":51009");
const p8 = await boot({ petConfig: { enabled: true, menuLabel: "" }, service: true, port: 51009 });
await delay(80);
const p8status = await petStatus(p8.routes);
check("menuLabel 为空：不注册菜单也不轮询", () => {
  assert.equal(count(calls, "/menu/item"), 0, `calls=${calls.map((c) => c.url).join(",")}`);
  assert.equal(count(calls, "/menu/events"), 0);
  assert.equal(p8status.menu, null);
});

globalThis.fetch = realFetch;
try {
  rmSync(TMP, { recursive: true, force: true });
} catch {}

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.detail ? `  — ${r.detail}` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exitCode = failed ? 1 : 0;
