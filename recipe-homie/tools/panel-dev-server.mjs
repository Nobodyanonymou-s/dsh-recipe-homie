/**
 * 面板离线开发服务器：不装 DSH，把同一份 /homie/api/* 挂在纯 node:http 上。
 *
 * 用途：curl / 浏览器直接看面板拿到的 JSON（形状与装进 DSH 后完全同一份实现）。
 * 不提供前端页面——面板是 React 组件，要在 DSH 的 Web GUI 里才画得出来。
 *
 * 跑法：
 *   node tools/panel-dev-server.mjs [--port 8792] [--data-dir <语料目录>]
 * 然后：
 *   curl http://127.0.0.1:8792/homie/api/bootstrap
 *   curl "http://127.0.0.1:8792/homie/api/search?q=%E9%B1%BC&limit=3"
 *   curl -X POST -H "content-type: application/json" -d '{"days":1}' http://127.0.0.1:8792/homie/api/plan
 */
import { createServer } from "node:http";
import { createPanelDeps, createPanelHandlers } from "../lib/index.js";

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const port = Number(readArg("port", "8792"));
const dataDir = readArg("data-dir", "");

const handlers = createPanelHandlers(createPanelDeps(dataDir ? { dataDir } : {}));
const paths = Object.keys(handlers);

const server = createServer((req, res) => {
  const path = (() => {
    try {
      return new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      return "/";
    }
  })();

  if (path === "/") {
    const body = JSON.stringify({ service: "recipe-homie panel api", endpoints: paths }, null, 2);
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(body);
    return;
  }

  const handler = handlers[path];
  if (!handler) {
    res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: `没有这条路由：${path}` }));
    return;
  }
  handler(req, res);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[panel-dev] http://127.0.0.1:${port}/`);
  for (const path of paths) console.log(`  ${path}`);
  console.log(`[panel-dev] 语料：${dataDir || "默认（配置为空时自动回退 data-sample）"}`);
});
