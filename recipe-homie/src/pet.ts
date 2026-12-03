/**
 * 桌宠联动：在学做菜的关键节点让桌宠动一下 / 说一句。
 *
 * 目前适配三个公开接口：
 *   1. `dsh-pet`（PC2005-cloud，npm 包 `dsh-pet`，社区最流行的一版）：
 *      挂在本机 DSH Web 服务的 `/dsh-pet-7340` 前缀下；存在性探针 `GET /state`（JSON 且带 pets 才算通）。
 *      说话走 `POST /broadcast`（可带语音）→（可选 `POST /anim`），不抢锁。
 *      还支持注册右键菜单项 `POST /menu/item` 与长轮询 `GET /menu/events`。
 *   2. `dsh-dafeiyu-pet`（lilulj，独立桌宠）：本机控制口 `POST /play`，body `{ clip, text? }`。
 *   3. `fishpet`（ygc06）：只有情绪/陪伴服务，没有「说一句」入口，不做驱动。
 *
 * 三条硬规则：可选（没开 / 没探到全静默）、尽力而为（短超时、失败进负缓存、只 warn 一次）、不阻塞
 * （调用方 `void bridge.say(...)`，教学不等桌宠）。
 */
import { existsSync, readFileSync } from "node:fs";

/** 教学节点 → 动作名（`dsh-pet` 里是动画池名字，`dafeiyu` 里是 clip 名；空 = 不播）。 */
export interface PetActions {
  start: string;
  step: string;
  done: string;
  note: string;
}

export type PetMode = "off" | "on" | "auto";
export type PetKind = "auto" | "dshpet" | "dafeiyu";

/** 桌宠桥配置（Cordis Config 的 `pet` 段 + pet.json 合并后的原始输入）。 */
export interface PetConfig {
  /** 三态：true 强开 / false 关 / 不写 = auto（同 profile 有 dsh-pet 就开）。 */
  enabled?: boolean;
  kind: PetKind;
  baseUrl: string;
  petId: string;
  /** 显示面：web / desktop / both / any。`any` 跟随桌宠当前显示模式（但 any/both 下 speak 不出声）。 */
  surface: string;
  timeoutMs: number;
  speak: boolean;
  actions: PetActions;
  /** 右键菜单项文字；"" = 不注册。 */
  menuLabel: string;
  /** 桌宠聊天框里的教学指令接到教学引擎（dsh-pet 的 memory recall 钩子）。 */
  chat: boolean;
  /** 主会话里干活时桌宠跟一句。 */
  react: boolean;
  /** 每隔多少分钟提一句库里的菜（0 = 不提）。 */
  nudgeMinutes: number;
  /** auto 模式首次接通时说一句上线问候（落标记文件，只说一次）。 */
  greet: boolean;
}

/** 随模式变的默认：auto = 零配置上线只开「跟一句」+「碎碎念」，菜单/聊天框要显式开；on = 全功能（今天的默认）。 */
export const PET_AUTO_DEFAULTS: Pick<PetConfig, "menuLabel" | "chat" | "react" | "nudgeMinutes" | "greet"> = {
  menuLabel: "", chat: false, react: true, nudgeMinutes: 45, greet: true,
};
export const PET_ON_DEFAULTS: Pick<PetConfig, "menuLabel" | "chat" | "react" | "nudgeMinutes" | "greet"> = {
  menuLabel: "学做菜", chat: true, react: true, nudgeMinutes: 45, greet: true,
};

export function petModeOf(enabled: unknown): PetMode {
  if (enabled === false) return "off";
  if (enabled === true) return "on";
  return "auto";
}

/** 解析后的配置：每个键都有值（`enabled` 已折进 `mode`）。显式写的键永远优先于模式默认。 */
export type ResolvedPetConfig = Omit<Required<PetConfig>, "enabled"> & { mode: PetMode };

export function resolvePetConfig(raw: Partial<PetConfig> | undefined, mode: PetMode): ResolvedPetConfig {
  const r = raw ?? {};
  const d = mode === "auto" ? PET_AUTO_DEFAULTS : PET_ON_DEFAULTS;
  return {
    mode,
    kind: r.kind === "dshpet" || r.kind === "dafeiyu" ? r.kind : "auto",
    baseUrl: String(r.baseUrl ?? ""),
    petId: String(r.petId || "main"),
    surface: String(r.surface || "any"),
    timeoutMs: Math.min(5000, Math.max(100, Number(r.timeoutMs) || 1200)),
    speak: r.speak !== false,
    actions: {
      start: String(r.actions?.start ?? ""),
      step: String(r.actions?.step ?? ""),
      done: String(r.actions?.done ?? ""),
      note: String(r.actions?.note ?? ""),
    },
    menuLabel: typeof r.menuLabel === "string" ? r.menuLabel : d.menuLabel,
    chat: typeof r.chat === "boolean" ? r.chat : d.chat,
    react: typeof r.react === "boolean" ? r.react : d.react,
    nudgeMinutes: typeof r.nudgeMinutes === "number" && Number.isFinite(r.nudgeMinutes) ? r.nudgeMinutes : d.nudgeMinutes,
    greet: typeof r.greet === "boolean" ? r.greet : d.greet,
  };
}

/** 探测闸门：auto 模式下「dsh-pet 在不在」的判定。service = dsh-pet 在宿主上 provide 的 petApi7340；loader = 条目 dsh-pet 已加载且未禁用。 */
export interface PetGate {
  service(): boolean;
  loader(): boolean;
  open(): boolean;
  petEntry(): { id: string; name: string; disabled: boolean; state: number | null } | null;
}

export function createPetGate(get: ((name: string) => unknown) | undefined, kind: PetKind): PetGate {
  const service = (): boolean => {
    try {
      return Boolean(get?.("petApi7340"));
    } catch {
      return false;
    }
  };
  const petEntry = (): ReturnType<PetGate["petEntry"]> => {
    try {
      const loader = get?.("loader") as any;
      if (typeof loader?.entries !== "function") return null;
      const entries = loader.entries();
      const list: any[] = [];
      const push = (e: unknown) => {
        if (e && typeof e === "object" && !Array.isArray(e)) list.push(e);
      };
      if (Array.isArray(entries)) entries.forEach(push);
      else if (entries && typeof (entries as any)[Symbol.iterator] === "function") for (const e of entries as Iterable<unknown>) push(e);
      for (const entry of list) {
        const o = entry?.options;
        if (!o || (o.name !== "dsh-pet" && o.id !== "dsh-pet")) continue;
        const state = typeof entry.fiber?.state === "number" ? entry.fiber.state : null;
        const disabled = entry.disabled === true || o.disabled === true || (state !== null && state !== 2);
        return { id: String(o.id ?? o.name), name: String(o.name ?? ""), disabled, state };
      }
      return null;
    } catch {
      return null;
    }
  };
  const loader = (): boolean => {
    const entry = petEntry();
    return Boolean(entry && !entry.disabled);
  };
  // 显式写了 kind: dafeiyu 也是意图：没有 dsh-pet 服务也该开。
  const open = (): boolean => kind === "dafeiyu" || service() || loader();
  return { service, loader, open, petEntry };
}

/** dsh-pet `GET /state` 的合法形状：`{counter, sections, pets:{<id>:{…}}}`。pets 可以是空对象（渲染端还没上报）。 */
export function looksLikePetState(value: unknown): value is { pets: Record<string, unknown> } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const pets = (value as any).pets;
  return Boolean(pets) && typeof pets === "object" && !Array.isArray(pets);
}

export type PetEvent = keyof PetActions;

/** 桥的运行计数：`GET /homie/api/pet` 里直接回出去，专门用来查「点了没反应」。 */
export interface PetStats {
  /** 长轮询发了几次。 */
  polls: number;
  /** 长轮询收到几次点击（去重后）。 */
  clicks: number;
  /** 最近一次收到点击的时刻（ms）。 */
  lastEventAt: number | null;
  /** 最近一次轮询异常（断网/超时/桌宠重启）。 */
  lastError: string | null;
  /** 最近一次写气泡的结果（dsh-pet 的失败也是 200 + `{ok:false, reason}`）。 */
  lastBroadcast: { ok: boolean; reason: string | null; at: number } | null;
}

/** 探测台账，`GET /homie/api/pet` 直接回出去。 */
export interface PetProbeInfo {
  attempts: number;
  lastAt: number | null;
  ok: boolean | null;
  /** ok | non-json | bad-shape | http-<status> | error | null（还没探过） */
  reason: string | null;
  /** 负缓存到期时刻（ms）：在此之前不再重探。 */
  nextAt: number;
  /** /state 报上来的 pet id 列表。 */
  petIds: string[];
}

export interface PetBridge {
  /** Web 宿主就绪后告诉桥本机 origin；`dsh-pet` 的基址由它推出。 */
  setOrigin(origin: string): void;
  /** 探测一次；结果缓存在 alive 上。 */
  probe(): Promise<boolean>;
  /** 播一个动作（dshpet 走 /anim，dafeiyu 走 /play）。 */
  play(action: string, text?: string): Promise<boolean>;
  /** 按教学节点说一句（气泡；dshpet 可带语音）。 */
  say(event: PetEvent, text?: string): Promise<boolean>;
  /** 在右键菜单注册第三方项（仅 dshpet）。 */
  registerMenu(labels: string[]): Promise<boolean>;
  /** 长轮询右键菜单点击；返回停止函数（仅 dshpet）。 */
  pollMenu(onClick: (label: string) => void): () => void;
  /** 当前判定到的驱动种类。 */
  readonly driver: PetKind | null;
  /** 最近一次探测结论（null = 还没探测过）。 */
  readonly alive: boolean | null;
  /** 运行计数，给诊断接口用。 */
  readonly stats: PetStats;
  /** 实际使用的 pet id（配置的不在 /state 列表里时回退到第一只）。 */
  readonly petIdResolved: string;
  readonly probeInfo: PetProbeInfo;
}

const trimBase = (value: string): string => value.replace(/\/+$/, "");

/**
 * 读 `<stateDir>/pet.json`（dataDir 上一级）：给「插件管理页没有配置表单」的情况留后门。
 * 文件不存在 / 读坏 / 不是对象 → 返回空对象，不抛。
 * @param file - pet.json 的绝对路径。
 * @returns 覆盖插件配置的 pet 字段（含可选的 actions 子对象）。
 */
export function readPetConfigFile(file: string): Partial<PetConfig> {
  try {
    if (!file || !existsSync(file)) return {};
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Partial<PetConfig> : {};
  } catch {
    return {};
  }
}

/**
 * 建一个桌宠桥。
 * @param config - pet 配置段（可为空）。
 * @param logger - 可选日志（只打 warn）。
 * @param active - 可选的开关闸门，每次动作前现读；不传则看 `config.enabled`。
 * @returns 桥实例；关掉时所有方法返回 false。
 */
export function createPetBridge(
  config: Partial<PetConfig> | undefined,
  logger?: { warn?: (message: string) => void },
  active?: () => boolean,
): PetBridge {
  // 开关每次现读：auto 模式下门（dsh-pet 服务 / loader）可能晚到，也可能被撤走。
  const isActive = (): boolean => (active ? active() === true : config?.enabled === true);
  const kind: PetKind = config?.kind === "dshpet" || config?.kind === "dafeiyu" ? config.kind : "auto";
  const petId = String(config?.petId || "main");
  // 实测：lock / broadcast / anim 都要求 surface；`any` 跟随桌宠当前显示模式（web/desktop 都行）。
  const surface = String(config?.surface || "any");
  const timeoutMs = Math.min(5000, Math.max(100, Number(config?.timeoutMs) || 1200));
  const speak = config?.speak !== false;
  const actions: PetActions = {
    start: String(config?.actions?.start ?? ""),
    step: String(config?.actions?.step ?? ""),
    done: String(config?.actions?.done ?? ""),
    note: String(config?.actions?.note ?? ""),
  };
  const explicitBase = trimBase(String(config?.baseUrl || ""));
  let origin = "";
  let detected: PetKind | null = kind === "auto" ? null : kind;
  let alive: boolean | null = null;
  let warned = false;
  let menuTimer: ReturnType<typeof setTimeout> | null = null;
  let menuStop = false;
  let menuLabels: string[] = [];
  let lastRegisterAt = 0;
  const stats: PetStats = { polls: 0, clicks: 0, lastEventAt: null, lastError: null, lastBroadcast: null };
  // 探测台账 + 负缓存：失败后 1s 起翻倍、封顶 30s 内不再重探（教学每一步都会 say，不能每步吃一次超时）。
  const PROBE_BACKOFF_BASE_MS = 1000;
  const PROBE_BACKOFF_MAX_MS = 30000;
  let probeFails = 0;
  let nextProbeAt = 0;
  let stateVerified = false;
  let petIds: string[] = [];
  let menuAbort: AbortController | null = null;
  const probeInfo: PetProbeInfo = { attempts: 0, lastAt: null, ok: null, reason: null, nextAt: 0, petIds: [] };

  const dshPetBase = (): string => explicitBase || (origin ? `${origin}/dsh-pet-7340` : "");

  const request = async (url: string, init?: RequestInit, timeoutOverride?: number, abort?: AbortSignal): Promise<Response> => {
    const ms = Math.max(100, Number(timeoutOverride) || timeoutMs);
    let signal: AbortSignal | undefined;
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      const timeoutSignal = AbortSignal.timeout(ms);
      signal = abort && typeof (AbortSignal as any).any === "function" ? (AbortSignal as any).any([timeoutSignal, abort]) : timeoutSignal;
    }
    return fetch(url, { ...init, signal });
  };

  const postJson = (url: string, body: any): Promise<Response> =>
    request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });

  const readPetState = async (response: Response): Promise<{ pets: Record<string, unknown> } | null> => {
    if (typeof (response as any).json !== "function") return null;
    const body = await response.json().catch(() => null);
    return looksLikePetState(body) ? body : null;
  };

  /** 选驱动：显式指定就直接用；auto 先探 dsh-pet 再探 dafeiyu。/state 必须是 JSON 且带 pets 对象才算通
   *  （宿主 SPA fallback 会给 200 HTML，只看状态码会误判）；失败进负缓存，不每次重探。 */
  const resolveDriver = async (): Promise<PetKind | null> => {
    if (detected) return detected;
    if (Date.now() < nextProbeAt) return null;
    const dshBase = dshPetBase();
    if (dshBase) {
      try {
        const response = await request(`${dshBase}/state`);
        probeInfo.attempts += 1;
        probeInfo.lastAt = Date.now();
        let body: any = null;
        let parseFailed = false;
        if (response.ok) {
          if (typeof (response as any).json !== "function") parseFailed = true;
          else {
            try {
              body = await response.json();
            } catch {
              parseFailed = true;
            }
          }
        }
        if (response.ok && looksLikePetState(body)) {
          petIds = Object.keys(body.pets);
          stateVerified = true;
          probeFails = 0;
          nextProbeAt = 0;
          probeInfo.ok = true;
          probeInfo.reason = "ok";
          probeInfo.nextAt = 0;
          probeInfo.petIds = [...petIds];
          detected = "dshpet";
          alive = true;
          return detected;
        }
        probeInfo.ok = false;
        probeInfo.reason = !response.ok ? `http-${response.status}` : parseFailed ? "non-json" : "bad-shape";
      } catch (error) {
        probeInfo.attempts += 1;
        probeInfo.lastAt = Date.now();
        probeInfo.ok = false;
        probeInfo.reason = "error";
        stats.lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      }
    }
    if (explicitBase) {
      try {
        const response = await request(`${explicitBase}/health`);
        if (response.ok) {
          detected = "dafeiyu";
          alive = true;
          return detected;
        }
      } catch {
        // 没有 dafeiyu
      }
    }
    // 基址还没到（webServer 未就绪）不算失败：既不计数也不告警。
    if (!dshBase && !explicitBase) {
      alive = null;
      return null;
    }
    alive = false;
    probeFails += 1;
    nextProbeAt = Date.now() + Math.min(PROBE_BACKOFF_MAX_MS, PROBE_BACKOFF_BASE_MS * 2 ** (probeFails - 1));
    probeInfo.nextAt = nextProbeAt;
    if (!warned) {
      warned = true;
      logger?.warn?.(`[recipe-homie] 没找到桌宠控制口（${dshBase || explicitBase}），教学照常、联动跳过。`);
    }
    return null;
  };

  /** 配置的 petId 不在 /state 报上来的列表里 → 用第一只（多开时按配置指定，别乱猜）。 */
  const effectivePetId = (): string => (petIds.length && !petIds.includes(petId) ? (petIds[0] ?? petId) : petId);

  /** dsh-pet：写气泡（可念）→ 可选动画。每一步失败都静默收场。
   *  注意它的失败也是 HTTP 200 + `{ok:false, reason}`，必须解 JSON 看 `ok`，不能只看 HTTP 状态。
   *
   *  **不抢锁**：`/lock` 是「这只桌宠正被占用」的冻结信号（渲染端会把宠物定住、挡住用户点它/聊天）。
   *  实测抢锁再广播会让气泡刷新的同时把宠物按死——教学提示不该付这个代价。没锁时 `/broadcast`
   *  本来就直接放行；真被别人占着（用户正在对话/玩小游戏）只会回 `lock-required`，我们跳过就好。 */
  const dshPetSay = async (text: string, animation?: string): Promise<boolean> => {
    const base = dshPetBase();
    if (!base) return false;
    const petQuery = `pet=${encodeURIComponent(effectivePetId())}&surface=${encodeURIComponent(surface)}`;
    try {
      const broadcast = await postJson(`${base}/broadcast?${petQuery}`, { text, speak });
      const payload: any = await broadcast.json().catch(() => null);
      const ok = broadcast.ok === true && payload?.ok === true;
      stats.lastBroadcast = { ok, reason: typeof payload?.reason === "string" ? payload.reason : null, at: Date.now() };
      // 它按自己的配置校验 pet id：说不认识就作废本次探测结论，5 秒后重新读 /state（首探可能早于渲染端上报）。
      if (!ok && payload?.reason === "unknown-pet") {
        detected = null;
        stateVerified = false;
        probeFails = 0;
        nextProbeAt = Date.now() + 5000;
        probeInfo.nextAt = nextProbeAt;
      }
      // 点播动画参数名是 `name`（实测）；失败只影响动作，不影响已经说出口的话。
      if (animation && ok) await postJson(`${base}/anim?${petQuery}`, { name: animation }).catch(() => null);
      alive = ok;
      return ok;
    } catch {
      alive = false;
      return false;
    }
  };

  /** dafeiyu：POST /play { clip, text? }，不认 text 就退回只发 clip。 */
  const dafeiYuPlay = async (clip: string, text?: string): Promise<boolean> => {
    if (!explicitBase || !clip) return false;
    const body = text && text.trim() ? { clip, text: text.trim() } : { clip };
    try {
      let response = await postJson(`${explicitBase}/play`, body);
      if (!response.ok && body.text !== undefined) response = await postJson(`${explicitBase}/play`, { clip });
      alive = response.ok;
      return response.ok;
    } catch {
      alive = false;
      return false;
    }
  };

  const probe = async (): Promise<boolean> => {
    if (!isActive()) return false;
    const driver = await resolveDriver();
    if (!driver) return false;
    // 显式 kind 时 detected 是预置的、没真探过：补一次 /state 确认控制口真的通。
    if (driver !== "dshpet" || stateVerified) return true;
    try {
      const response = await request(`${dshPetBase()}/state`);
      const state = response.ok ? await readPetState(response) : null;
      if (!state) {
        alive = false;
        return false;
      }
      petIds = Object.keys(state.pets);
      stateVerified = true;
      probeInfo.petIds = [...petIds];
      alive = true;
      return true;
    } catch {
      alive = false;
      return false;
    }
  };

  const play = async (action: string, text?: string): Promise<boolean> => {
    if (!isActive() || !action) return false;
    const driver = await resolveDriver();
    if (driver === "dshpet") return dshPetSay(text || "", action);
    if (driver === "dafeiyu") return dafeiYuPlay(action, text);
    return false;
  };

  /** 注册右键菜单（`POST /menu/item`）。菜单项只活在 dsh-pet 进程内存里，它重启就没了。 */
  const doRegisterMenu = async (labels: string[]): Promise<boolean> => {
    if (!isActive() || !labels.length) return false;
    menuLabels = labels;
    lastRegisterAt = Date.now();
    const driver = await resolveDriver();
    if (driver !== "dshpet") return false;
    const base = dshPetBase();
    if (!base) return false;
    try {
      const response = await postJson(`${base}/menu/item`, {
        owner: "recipe-homie",
        labels,
        target: "both",
      });
      const payload: any = await response.json().catch(() => null);
      // dsh-pet 成功回 `{ok:true}`；非 JSON 的 200 HTML 不能算成功。
      const ok = response.ok === true && payload?.ok === true;
      alive = ok;
      return ok;
    } catch {
      alive = false;
      return false;
    }
  };

  return {
    setOrigin(next: string): void {
      origin = trimBase(String(next || ""));
    },
    probe,
    play,
    say(event: PetEvent, text?: string): Promise<boolean> {
      if (!isActive()) return Promise.resolve(false);
      return (async () => {
        const driver = await resolveDriver();
        const line = String(text ?? "").trim();
        if (driver === "dshpet") {
          if (!line) return false;
          return dshPetSay(line, actions[event] || undefined);
        }
        if (driver === "dafeiyu") {
          const clip = actions[event];
          if (!clip) return false;
          return dafeiYuPlay(clip, line);
        }
        return false;
      })();
    },
    registerMenu: doRegisterMenu,
    pollMenu(onClick: (label: string) => void): () => void {
      // 没注册过菜单项就没东西可等：不轮询，也不占用服务端的 waiter。
      if (!menuLabels.length) return () => {};
      menuStop = false;
      // 同一项 3 秒内只认一次：菜单标记理论上取走即清（`poll` 返回后置 null），但宿主/渲染端
      // 一拍没对上就可能连着报同一次点击；教学提示重复播是肉眼可见的故障，这里兜一道。
      const lastClick = new Map<string, number>();
      const loop = async (): Promise<void> => {
        if (menuStop) return;
        const base = dshPetBase();
        if (!base) return;
        let delayMs = 200;
        try {
          stats.polls += 1;
          // 长轮询**必须活过服务端的等待**：它的 wait 上限是 10s（超出按 10s 算）。客户端超时
          // 若沿用普通请求那 1.2s，会在服务端仍挂着 waiter 时掐断连接——之后到来的点击就被这个
          // 「僵尸 waiter」吃掉、回给已经死掉的 socket，用户看到的就是「点了菜单没反应」。
          menuAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
          const response = await request(`${base}/menu/events?owner=recipe-homie&wait=9000`, undefined, 15000, menuAbort?.signal);
          const payload: any = await response.json().catch(() => null);
          // 契约：`{ ok:true, events: { 标签: petId|null } }`；owner 没注册是
          // `{ ok:false, reason:"unknown-owner" }`（HTTP 200）——**不能**把这种对象的键当标签。
          if (payload?.ok === true && payload.events && typeof payload.events === "object") {
            const now = Date.now();
            for (const [label, clickedBy] of Object.entries(payload.events as Record<string, unknown>)) {
              if (typeof clickedBy !== "string" || !clickedBy) continue;
              if (now - (lastClick.get(label) ?? 0) < 3000) continue;
              lastClick.set(label, now);
              stats.lastEventAt = now;
              stats.clicks += 1;
              onClick(label);
            }
          } else {
            // 没注册（宿主刚起 / 桌宠重启过）：放慢到 3 秒，别 1 秒一次猛敲门；
            // 顺手补一次注册——dsh-pet 重启后菜单项就没了，不补的话入口永远消失。
            delayMs = 3000;
            if (typeof payload?.reason === "string") stats.lastError = payload.reason;
            if (payload?.reason === "unknown-owner" && menuLabels.length && Date.now() - lastRegisterAt > 3000) {
              void doRegisterMenu(menuLabels);
            }
          }
        } catch (error) {
          // 桌宠重启/没开：等下一轮
          stats.lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
          delayMs = 3000;
        }
        if (menuStop) return;
        menuTimer = setTimeout(() => { void loop(); }, delayMs);
        // 别让长轮询的定时器把宿主进程吊住（测试/无桌面环境时尤其明显）。
        menuTimer.unref?.();
      };
      void loop();
      return () => {
        menuStop = true;
        if (menuTimer) clearTimeout(menuTimer);
        menuAbort?.abort();
      };
    },
    get stats() {
      return stats;
    },
    get driver() {
      return detected;
    },
    get alive() {
      return alive;
    },
    get petIdResolved() {
      return effectivePetId();
    },
    get probeInfo() {
      return { ...probeInfo, petIds: [...probeInfo.petIds] };
    },
  };
}
