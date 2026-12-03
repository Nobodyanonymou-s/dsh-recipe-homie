/**
 * 桌宠联动：在学做菜的关键节点让桌宠动一下 / 说一句。
 *
 * 目前适配三个公开接口：
 *   1. `dsh-pet`（PC2005-cloud，npm 包 `dsh-pet`，社区最流行的一版）：
 *      挂在本机 DSH Web 服务的 `/dsh-pet-7340` 前缀下；
 *      流程 = `POST /lock` 拿锁 → `POST /broadcast` 写气泡（可念）→（可选 `POST /anim`）→ `POST /lock/release`。
 *      还支持注册右键菜单项 `POST /menu/item` 与长轮询 `GET /menu/events`。
 *   2. `dsh-dafeiyu-pet`（lilulj，独立桌宠）：本机控制口 `POST /play`，body `{ clip, text? }`。
 *   3. `fishpet`（ygc06）：只有情绪/陪伴服务，没有「说一句」入口，不做驱动。
 *
 * 三条硬规则：可选（没开/没装全静默）、尽力而为（短超时、失败不重试、只 warn 一次）、不阻塞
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

export type PetKind = "auto" | "dshpet" | "dafeiyu";

/** 桌宠桥配置（Cordis Config 的 `pet` 段）。 */
export interface PetConfig {
  enabled: boolean;
  kind: PetKind;
  baseUrl: string;
  petId: string;
  /** 显示面：web / desktop / both / any。`any` 跟着桌宠当前显示模式走。 */
  surface: string;
  timeoutMs: number;
  speak: boolean;
  actions: PetActions;
  menuLabel: string;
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
 * @returns 桥实例；关掉时所有方法返回 false。
 */
export function createPetBridge(config: Partial<PetConfig> | undefined, logger?: { warn?: (message: string) => void }): PetBridge {
  const enabled = config?.enabled === true;
  const kind: PetKind = config?.kind === "dshpet" || config?.kind === "dafeiyu" ? config.kind : "auto";
  const petId = String(config?.petId || "main");
  // 实测：lock / broadcast / anim 都要求 surface；`any` 跟随桌宠当前显示模式（web/desktop 都行）。
  const surface = String(config?.surface || "any");
  const timeoutMs = Math.min(5000, Math.max(100, Number(config?.timeoutMs) || 1200));
  const speak = config?.speak !== false;
  const menuLabel = String(config?.menuLabel || "学做菜");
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

  const dshPetBase = (): string => explicitBase || (origin ? `${origin}/dsh-pet-7340` : "");

  const request = async (url: string, init?: RequestInit, timeoutOverride?: number): Promise<Response> => {
    const ms = Math.max(100, Number(timeoutOverride) || timeoutMs);
    const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(ms)
      : undefined;
    return fetch(url, { ...init, signal });
  };

  const postJson = (url: string, body: any): Promise<Response> =>
    request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });

  /** 选驱动：显式指定就直接用；auto 先探 dsh-pet 再探 dafeiyu。 */
  const resolveDriver = async (): Promise<PetKind | null> => {
    if (detected) return detected;
    const dshBase = dshPetBase();
    if (dshBase) {
      try {
        const response = await request(`${dshBase}/state`);
        if (response.ok) {
          detected = "dshpet";
          alive = true;
          return detected;
        }
      } catch {
        // 继续探下一个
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
        // 没有桌宠
      }
    }
    alive = false;
    if (!warned) {
      warned = true;
      logger?.warn?.(`[recipe-homie] 没找到桌宠控制口（${dshBase || explicitBase || "未配置"}），教学照常、联动跳过。`);
    }
    return null;
  };

  /** dsh-pet：写气泡（可念）→ 可选动画。每一步失败都静默收场。
   *  注意它的失败也是 HTTP 200 + `{ok:false, reason}`，必须解 JSON 看 `ok`，不能只看 HTTP 状态。
   *
   *  **不抢锁**：`/lock` 是「这只桌宠正被占用」的冻结信号（渲染端会把宠物定住、挡住用户点它/聊天）。
   *  实测抢锁再广播会让气泡刷新的同时把宠物按死——教学提示不该付这个代价。没锁时 `/broadcast`
   *  本来就直接放行；真被别人占着（用户正在对话/玩小游戏）只会回 `lock-required`，我们跳过就好。 */
  const dshPetSay = async (text: string, animation?: string): Promise<boolean> => {
    const base = dshPetBase();
    if (!base) return false;
    const petQuery = `pet=${encodeURIComponent(petId)}&surface=${encodeURIComponent(surface)}`;
    try {
      const broadcast = await postJson(`${base}/broadcast?${petQuery}`, { text, speak });
      const payload: any = await broadcast.json().catch(() => null);
      const ok = broadcast.ok === true && payload?.ok === true;
      stats.lastBroadcast = { ok, reason: typeof payload?.reason === "string" ? payload.reason : null, at: Date.now() };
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
    if (!enabled) return false;
    const driver = await resolveDriver();
    if (!driver) return false;
    try {
      const response = driver === "dshpet"
        ? await request(`${dshPetBase()}/state`)
        : await request(`${trimBase(explicitBase)}/health`);
      alive = response.ok;
      return alive;
    } catch {
      alive = false;
      return false;
    }
  };

  const play = async (action: string, text?: string): Promise<boolean> => {
    if (!enabled || !action) return false;
    const driver = await resolveDriver();
    if (driver === "dshpet") return dshPetSay(text || "", action);
    if (driver === "dafeiyu") return dafeiYuPlay(action, text);
    return false;
  };

  /** 注册右键菜单（`POST /menu/item`）。菜单项只活在 dsh-pet 进程内存里，它重启就没了。 */
  const doRegisterMenu = async (labels: string[]): Promise<boolean> => {
    if (!enabled || !labels.length) return false;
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
      const ok = response.ok === true && payload?.ok !== false;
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
      if (!enabled) return Promise.resolve(false);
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
          const response = await request(`${base}/menu/events?owner=recipe-homie&wait=9000`, undefined, 15000);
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
  };
}
