/**
 * 面板宿主半冒烟：不开浏览器、不装 DSH，用假 ctx 捕获 webServer 路由，直接打 handler。
 *
 * 验证目标：
 *   1. 插件在 Web 宿主上挂出 6 条 /homie/api/* 路由，且不影响工具注册；
 *   2. bootstrap / search / recipe / plan / shuffle / recommend 的返回形状；
 *   3. 错误路径：recipe 未找到 404、非 GET 405、跨站 POST 403。
 *
 * 跑法：node tools/panel-smoke.mjs
 */
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { apply } from "../lib/index.js";

const routes = new Map();
const toolNames = [];
const ctx = {
  effect(setup) {
    setup();
  },
  tools: {
    register(tool) {
      toolNames.push(tool.name);
      return () => {};
    },
  },
  get(name) {
    if (name !== "webServer") return undefined;
    return {
      register(route) {
        assert.equal(route.kind, "exact", "面板路由必须是 exact");
        routes.set(route.path, route.handler);
        return () => {};
      },
    };
  },
};

apply(ctx, {});

assert.equal(toolNames.length, 11, `工具数量应为 11，实际 ${toolNames.length}`);
assert.equal(routes.size, 12, `面板路由应为 12 条，实际 ${routes.size}`);

function call(path, { method = "GET", query = "", body, origin } = {}) {
  const handler = routes.get(path);
  assert.ok(handler, `没有注册 ${path}`);
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), "utf8")]);
  req.method = method;
  req.url = path + query;
  req.headers = { host: "127.0.0.1:4321", ...(origin ? { origin } : {}) };
  return new Promise((resolve, reject) => {
    const res = {
      status: 0,
      headers: null,
      payload: null,
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
      },
      end(text) {
        try {
          this.payload = text ? JSON.parse(text) : null;
          resolve(this);
        } catch (error) {
          reject(error);
        }
      },
    };
    handler(req, res);
  });
}

const results = [];
const check = (name, fn) => {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, detail: String(error && error.message ? error.message : error) });
  }
};

const boot = await call("/homie/api/bootstrap");
check("bootstrap 200 且 ok", () => {
  assert.equal(boot.status, 200);
  assert.equal(boot.payload.ok, true);
  assert.ok(boot.payload.data.stats.libraryTotal > 0, "库应有菜谱");
  assert.ok(Array.isArray(boot.payload.data.facets.cuisines));
  assert.ok("people" in boot.payload.data.profile);
});

const search = await call("/homie/api/search", { query: "?q=鱼&limit=5" });
check("search 命中并给出可点列表", () => {
  assert.equal(search.status, 200);
  const data = search.payload.data;
  assert.ok(data.total >= 1);
  assert.ok(Array.isArray(data.hits) && data.hits.length > 0);
  assert.ok(data.hits.length <= 12);
  assert.ok(data.hits[0].id && data.hits[0].title);
});

const first = search.payload.data.hits[0];
const recipe = await call("/homie/api/recipe", { query: `?id=${encodeURIComponent(first.id)}` });
check("recipe 返回完整做法", () => {
  assert.equal(recipe.status, 200);
  assert.equal(recipe.payload.data.found, true);
  assert.equal(recipe.payload.data.recipe.id, first.id);
  assert.ok(Array.isArray(recipe.payload.data.recipe.ingredients));
  assert.ok(Array.isArray(recipe.payload.data.recipe.steps));
});

const missing = await call("/homie/api/recipe", { query: "?id=NO-SUCH-000" });
check("不存在的菜 404", () => {
  assert.equal(missing.status, 404);
  assert.equal(missing.payload.ok, false);
});

const pet = await call("/homie/api/pet");
check("pet 诊断路由：给出配置来源与连接状态", () => {
  assert.equal(pet.status, 200);
  const data = pet.payload.data;
  assert.equal(typeof data.enabled, "boolean");
  assert.ok("driver" in data && "alive" in data && "config" in data);
  assert.ok("mode" in data && "gate" in data && "greeted" in data);
});

const plan = await call("/homie/api/plan", { method: "POST", body: { days: 1 } });
check("plan 返回与对话卡片同形的 meta", () => {
  assert.equal(plan.status, 200);
  const meta = plan.payload.data;
  assert.equal(meta.kind, "plan");
  assert.equal(meta.menu.length, 1);
  assert.ok(meta.menu[0].meals.length >= 1);
  assert.ok(meta.shopping && typeof meta.shopping === "object");
});

const shuffle = await call("/homie/api/shuffle", { method: "POST", body: {} });
check("shuffle 返回摇桌 meta", () => {
  assert.equal(shuffle.status, 200);
  assert.equal(shuffle.payload.data.kind, "shuffle");
});

const recommend = await call("/homie/api/recommend", { method: "POST", body: { scene: "daily" } });
check("recommend 返回候选 meta", () => {
  assert.equal(recommend.status, 200);
  assert.equal(recommend.payload.data.kind, "recommend");
  assert.ok(Array.isArray(recommend.payload.data.items));
});

const crossSite = await call("/homie/api/plan", {
  method: "POST",
  body: { days: 1 },
  origin: "https://evil.example",
});
check("跨站 POST 403", () => {
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.payload.ok, false);
});

const sameOrigin = await call("/homie/api/plan", {
  method: "POST",
  body: { days: 1 },
  origin: "http://127.0.0.1:4321",
});
check("同源 POST 放行", () => {
  assert.equal(sameOrigin.status, 200);
  assert.equal(sameOrigin.payload.ok, true);
});

const wrongMethod = await call("/homie/api/plan", { method: "GET" });
check("非 POST 405", () => {
  assert.equal(wrongMethod.status, 405);
});

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  — ${r.detail}` : ""}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
process.exitCode = failed ? 1 : 0;
