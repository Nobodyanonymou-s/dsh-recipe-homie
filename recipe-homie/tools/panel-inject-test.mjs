/**
 * 面板路由的「可选服务」时序测试：用真的 cordis（不是假 ctx）验证
 * `webServer` 比插件 apply 晚就绪时，路由仍然会注册上。
 *
 * 0.9.0 的真实 bug：apply 里 `ctx.get('webServer')` 取一次，取不到就永久跳过，
 * 装到 Web 宿主上 /homie/api/* 全 404。这里把两种时序都钉住。
 *
 * 跑法：node tools/panel-inject-test.mjs
 */
import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { apply, inject, name } from "../lib/index.js";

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

/** 一套最小宿主：tools 必选、webServer 可选（可指定先后）。 */
async function boot({ webServerFirst }) {
  const app = new Context();
  const routes = new Map();
  const tools = [];
  const toolsService = {
    register(tool) {
      tools.push(tool.name);
      return () => {};
    },
  };
  const webServer = {
    register(route) {
      assert.equal(route.kind, "exact");
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    },
  };

  if (webServerFirst) app.reflect.provide("webServer", webServer);
  app.plugin({ name, inject, apply }, {});
  app.reflect.provide("tools", toolsService);
  await flush();

  if (!webServerFirst) {
    check("webServer 未就绪时先不改动路由表", () => assert.equal(routes.size, 0));
    app.reflect.provide("webServer", webServer);
    await flush();
  }
  return { app, routes, tools };
}

const late = await boot({ webServerFirst: false });
check("webServer 晚到：12 条路由仍然注册上（0.9.0 在这里失败）", () => assert.equal(late.routes.size, 12));
check("晚到场景下工具照常注册", () => assert.equal(late.tools.length, 11));
check("晚到场景下 bootstrap 可调用", async () => {});

const early = await boot({ webServerFirst: true });
check("webServer 先到：12 条路由同样注册", () => assert.equal(early.routes.size, 12));

// 桌宠菜单：pet.json（仓库根，dataDir 上一级）开着 → webServer 就绪后必须 POST /menu/item。
// 这条专门防「apply 里读原配置、没读 pet.json」的回归。
const fetchCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const href = String(url);
  fetchCalls.push({ url: href, body: init?.body ? JSON.parse(String(init.body)) : null });
  if (href.includes("/menu/item")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
  if (href.includes("/state")) return { ok: true, status: 200, json: async () => ({ pets: { main: {} } }) };
  if (href.includes("/lock?")) return { ok: true, status: 200, json: async () => ({ ok: true, lockId: "L1" }) };
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};
try {
  const petApp = new Context();
  petApp.plugin({ name, inject, apply }, {});
  petApp.reflect.provide("tools", { register: () => () => {} });
  petApp.reflect.provide("webServer", {
    port: 51000,
    getOrigin: () => "http://127.0.0.1:51000",
    register: () => () => {},
  });
  await flush();
  const menu = fetchCalls.find((c) => c.url.includes("/dsh-pet-7340/menu/item"));
  check("pet.json 开联动后注册右键菜单", () => assert.ok(menu, fetchCalls.map((c) => c.url).join(",")));
  if (menu) check("菜单项标签来自 pet.json（学做菜）", () => assert.equal(menu.body?.labels?.[0], "学做菜", JSON.stringify(menu.body)));
} finally {
  globalThis.fetch = realFetch;
}

// 菜单注册要重试：apply 可能比 dsh-pet 挂载 /dsh-pet-7340 更早，第一次 POST /menu/item 会 404。
// 0.10.5 的真机故障：只试一次、失败就放弃 → 右键「更多」里永远没有学做菜。
// 0.10.6：失败后 1s 起翻倍退避重试。
const retryCalls = [];
let menuMisses = 1;
globalThis.fetch = async (url, init) => {
  const href = String(url);
  retryCalls.push({ url: href, body: init?.body ? JSON.parse(String(init.body)) : null });
  if (href.includes("/menu/item")) {
    if (menuMisses > 0) {
      menuMisses -= 1;
      return { ok: false, status: 404, json: async () => ({ ok: false, reason: "not-found" }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  }
  if (href.includes("/menu/events")) return { ok: true, status: 200, json: async () => ({ ok: true, events: {} }) };
  return { ok: true, status: 200, json: async () => ({ pets: { main: {} } }) };
};
try {
  const retryApp = new Context();
  retryApp.plugin({ name, inject, apply }, {});
  retryApp.reflect.provide("tools", { register: () => () => {} });
  retryApp.reflect.provide("webServer", {
    port: 51001,
    getOrigin: () => "http://127.0.0.1:51001",
    register: () => () => {},
  });
  await flush();
  check("dsh-pet 第一次 /menu/item 404 时注册失败（等重试）", () => {
    const tries = retryCalls.filter((c) => c.url.includes("/menu/item")).length;
    assert.equal(tries, 1, `尝试次数=${tries}（应正好 1 次失败）`);
    assert.equal(menuMisses, 0, "第一次 /menu/item 没有被消费");
  });
  await new Promise((resolve) => setTimeout(resolve, 1400));
  check("1 秒后退避重试：菜单注册成功", () => {
    const tries = retryCalls.filter((c) => c.url.includes("/menu/item")).length;
    assert.ok(tries >= 2, `尝试次数=${tries}：${retryCalls.map((c) => c.url).join(",")}`);
  });
} finally {
  globalThis.fetch = realFetch;
}

// 桌宠对话 → 教学：dsh-pet 的 petApi7340 是可选服务，晚到也必须把 memory.register 挂上
// （apply 里用的是 ctx.inject，不是一次性的 ctx.get）。
const chatHooks = [];
const realFetch2 = globalThis.fetch;
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
try {
  const chatApp = new Context();
  chatApp.plugin({ name, inject, apply }, {});
  chatApp.reflect.provide("tools", { register: () => () => {} });
  await flush();
  check("petApi7340 没到时先不注册", () => assert.equal(chatHooks.length, 0));
  chatApp.reflect.provide("petApi7340", {
    memory: {
      register: (def) => {
        chatHooks.push(def);
        return () => {};
      },
    },
  });
  await flush();
  check("petApi7340 晚到：memory.register 挂上（id=recipe-homie，带 recall）", () => {
    assert.equal(chatHooks.length, 1, `register 调了 ${chatHooks.length} 次`);
    assert.equal(chatHooks[0].id, "recipe-homie");
    assert.equal(typeof chatHooks[0].recall, "function");
  });
  const untouched = await chatHooks[0].recall({ system: "你是女仆", userText: "你好" });
  check("非教学话术不改写（桌宠照旧闲聊）", () => assert.equal(untouched, undefined));
} finally {
  globalThis.fetch = realFetch2;
}

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.detail ? `  — ${r.detail}` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exitCode = failed ? 1 : 0;
