/**
 * 侧栏面板的 HTTP 层（宿主半）。
 *
 * 浏览器半的全局面板通过**同源** `/homie/api/*` 取数据；这里只做协议：路由、JSON、
 * 跨站拒绝、错误映射。业务实现由 index.ts 注入（deps）——面板调用的是工具同一份
 * execute，所以「面板看到的口径」和「工具看到的口径」不会漂移。
 *
 * 挂在宿主已有的 ctx.webServer 上：不新起进程、不新占端口。headless 宿主没有这个
 * 服务，注册静默跳过，工具照常工作。
 */

/** 面板要用的业务入口；由 index.ts 注入，保证与工具同源。 */
export interface PanelDeps {
  /** 首屏：画像摘要、库统计、可用维度、最近一次计划。 */
  bootstrap(): any;
  /** 检索：与 recipe_search 同一份 execute。 */
  search(args: any): any;
  /** 单道菜详情：与 recipe_get 同一份 execute。 */
  recipe(args: any): any;
  /** 排菜单：与 plan_week 同一份 execute（会落 last-plan.json）。 */
  plan(args: any): any;
  /** 摇一桌：与 menu_shuffle 同一份 execute。 */
  shuffle(args: any): any;
  /** 给三道候选：与 recommend 同一份 execute。 */
  recommend(args: any): any;
  /** 互动教学：与 cook_teach 同一份 execute（action=start/next/note/ask/finish/status）。 */
  teach(args: any): any;
  /** 桌宠诊断：为什么没连上（配置来源、driver、alive、菜单注册结果）。 */
  pet(): any;
}

/** 面板路由表。路径是宿主的 exact 路由，不和 SPA 的 fallback 抢。 */
export const PANEL_PATHS = {
  bootstrap: "/homie/api/bootstrap",
  search: "/homie/api/search",
  recipe: "/homie/api/recipe",
  plan: "/homie/api/plan",
  shuffle: "/homie/api/shuffle",
  recommend: "/homie/api/recommend",
  teachStatus: "/homie/api/teach/status",
  teachStart: "/homie/api/teach/start",
  teachNext: "/homie/api/teach/next",
  teachNote: "/homie/api/teach/note",
  teachFinish: "/homie/api/teach/finish",
  pet: "/homie/api/pet",
} as const;

const MAX_BODY_BYTES = 256 * 1024;

function sendJson(res: any, status: number, payload: any): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/** 读 JSON 请求体；超过上限直接拒绝，避免面板误传整库。 */
async function readJsonBody(req: any): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("请求体过大"), { status: 413 });
    chunks.push(chunk);
  }
  if (size === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("请求体不是合法 JSON"), { status: 400 });
  }
}

/**
 * 跨站保护：只在浏览器带了 Origin 且其 host 与 Host 头不一致时拒绝。
 * 同源请求（带不带 Origin 都算）一律放行，避免误伤 DSH 自己的页面。
 */
function isCrossSite(req: any): boolean {
  const origin = req?.headers?.origin;
  if (typeof origin !== "string" || origin === "" || origin === "null") return false;
  const host = req?.headers?.host;
  if (typeof host !== "string" || host === "") return false;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

/** 把 handler 包成「永远给一个 JSON 响应」：面板拿到的错误必须是可读的，不能是断连接。 */
function claim(handler: (req: any, res: any) => unknown) {
  return (req: any, res: any): void => {
    Promise.resolve()
      .then(() => handler(req, res))
      .catch((error: any) => {
        const status = Number.isInteger(error?.status) ? error.status : 500;
        try {
          sendJson(res, status, { ok: false, error: String(error?.message ?? error) });
        } catch {
          // 响应头已经发出去了，忽略
        }
      });
  };
}

function queryOf(req: any): URLSearchParams {
  try {
    return new URL(String(req?.url ?? "/"), "http://127.0.0.1").searchParams;
  } catch {
    return new URLSearchParams();
  }
}

function intParam(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === null || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function strParam(params: URLSearchParams, key: string): string | undefined {
  const raw = params.get(key);
  return raw === null || raw === "" ? undefined : raw;
}

/** 路由 → handler。全部返回 { ok, data } 或 { ok:false, error }，客户端只认这一种形状。 */
export function createPanelHandlers(deps: PanelDeps): Record<string, (req: any, res: any) => void> {
  const bootstrap = claim(async (_req, res) => {
    return sendJson(res, 200, { ok: true, data: await deps.bootstrap() });
  });

  const search = claim(async (req, res) => {
    if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "只接受 GET" });
    const params = queryOf(req);
    const data = await deps.search({
      q: strParam(params, "q"),
      ingredients: (strParam(params, "ingredients") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      cuisine: strParam(params, "cuisine"),
      chapter: strParam(params, "chapter"),
      method: strParam(params, "method"),
      flavor: strParam(params, "flavor"),
      match: strParam(params, "match"),
      skillTier: strParam(params, "skillTier"),
      intent: strParam(params, "intent"),
      minProtein: intParam(params, "minProtein"),
      maxKcal: intParam(params, "maxKcal"),
      limit: intParam(params, "limit") ?? 12,
    });
    return sendJson(res, 200, { ok: true, data });
  });

  const recipe = claim(async (req, res) => {
    if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "只接受 GET" });
    const params = queryOf(req);
    const data = await deps.recipe({ id: strParam(params, "id"), title: strParam(params, "title") });
    // 工具的 execute 用 { found:false, hint } 表达「没找到」：面板把它当 404 提示，不冒充成功。
    if (!data || data.found === false) {
      return sendJson(res, 404, { ok: false, error: data?.hint?.text ?? "没找到这道菜" });
    }
    return sendJson(res, 200, { ok: true, data });
  });

  const post = (fn: (body: any) => any) => claim(async (req, res) => {
    if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "只接受 POST" });
    if (isCrossSite(req)) return sendJson(res, 403, { ok: false, error: "跨站请求被拒绝" });
    const body = await readJsonBody(req);
    return sendJson(res, 200, { ok: true, data: await fn(body ?? {}) });
  });

  const teachStatus = claim(async (req, res) => {
    if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "只接受 GET" });
    return sendJson(res, 200, { ok: true, data: await deps.teach({ action: "status" }) });
  });

  const petStatus = claim(async (req, res) => {
    if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "只接受 GET" });
    return sendJson(res, 200, { ok: true, data: await deps.pet() });
  });

  return {
    [PANEL_PATHS.bootstrap]: bootstrap,
    [PANEL_PATHS.search]: search,
    [PANEL_PATHS.recipe]: recipe,
    [PANEL_PATHS.plan]: post((body) => deps.plan(body)),
    [PANEL_PATHS.shuffle]: post((body) => deps.shuffle(body)),
    [PANEL_PATHS.recommend]: post((body) => deps.recommend(body)),
    [PANEL_PATHS.teachStatus]: teachStatus,
    [PANEL_PATHS.pet]: petStatus,
    [PANEL_PATHS.teachStart]: post((body) => deps.teach({ action: "start", ...(body ?? {}) })),
    [PANEL_PATHS.teachNext]: post(() => deps.teach({ action: "next" })),
    [PANEL_PATHS.teachNote]: post((body) => deps.teach({ action: "note", text: body?.text })),
    [PANEL_PATHS.teachFinish]: post((body) => deps.teach({ action: "finish", verdict: body?.verdict })),
  };
}

/**
 * 把面板路由挂到宿主已有的 webServer 上。
 *
 * 关键：webServer 是**可选**服务——headless profile 没有它；即便在 Web 宿主上，
 * apply 执行时它也可能还没被 provide。所以不能在 apply 里 `ctx.get('webServer')` 取一次：
 * 取不到就永久跳过（0.9.0 的真实 bug）。改用 cordis 的 `ctx.inject(['webServer'], cb)`
 * 开一个子上下文：服务就绪时注册，服务撤走时子上下文连带路由一起销毁。
 */
export function registerPanelRoutes(ctx: any, deps: PanelDeps): void {
  const install = (webCtx: any): void => {
    const webServer = webCtx?.webServer;
    if (!webServer || typeof webServer.register !== "function") return;
    const handlers = createPanelHandlers(deps);
    for (const [path, handler] of Object.entries(handlers)) {
      try {
        webCtx.effect(
          () => webServer.register({ kind: "exact", path, handler }),
          `recipe-homie.panel(${path})`,
        );
      } catch {
        // 单条路由冲突不影响其余路由，也不影响工具。
      }
    }
  };

  if (ctx && typeof ctx.inject === "function") {
    try {
      ctx.inject(["webServer"], install);
      return;
    } catch {
      // 没有子上下文能力（旧宿主/测试）：退回同步尝试一次。
    }
  }
  try {
    const webServer = typeof ctx?.get === "function" ? ctx.get("webServer") : undefined;
    if (webServer && typeof webServer.register === "function") {
      install({ webServer, effect: ctx.effect.bind(ctx) });
    }
  } catch {
    // 取不到就当没有 Web 宿主：工具照常工作。
  }
}
