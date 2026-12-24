// Garde-manger on the hub's bus (hub-apps docs/bus.md, contract 2; SPEC §6) through the kit's client (bus/node.js),
// as the identity « garde-manger »: it publishes its two retained states (src/core/bus.ts) at start, after each change
// of the household's data (debounced), and every hour (« à consommer d'abord » moves with the day). Without HUB_BUS_URL
// (or the mqtt package) it is off and says why; Garde-manger works the same, nothing is published.
// The password: HUB_BUS_PASSWORD_GARDE_MANGER (hub.ps1 launch sets it from the brain's vault, hub-bus-garde-manger),
// else HUB_BUS_PASSWORD; the kit's client reads them.
import { coursesData, COURSES_STATE, firstData, FIRST_STATE, type CoursesData, type FirstData } from "../core/bus.ts";

/** The kit's client as Garde-manger uses it (bus/node.js), typed here: the kit's files are the kit's. */
interface KitBus {
  enabled: boolean;
  why: string;
  connected?: boolean;
  setState(sujet: string, data: Record<string, unknown>): Promise<boolean>;
  close(): Promise<void>;
}
type ConnectBus = (opts: Record<string, unknown>) => Promise<KitBus>;

/** The kit's client from the sources (src/bus/ → bus/); the bundled server names its own. */
export const KIT_BUS = new URL("../../bus/node.js", import.meta.url).href;

async function kitConnect(url: string): Promise<ConnectBus> {
  return ((await import(url)) as { connectBus: ConnectBus }).connectBus;
}

export interface BusStatus {
  available: boolean;
  connected: boolean;
  why: string;
  /** When each state was last published, or null. */
  publie: { courses: string | null; a_consommer: string | null };
}

export interface StatesLink {
  status(): BusStatus;
  /** Something changed: publish again soon (debounced). */
  changed(): void;
  /** Publishes both states now; answers whether both went out. */
  publish(): Promise<boolean>;
  close(): Promise<void>;
}

export interface StatesSource {
  courses(now: Date): Promise<CoursesData>;
  aConsommer(now: Date): Promise<FirstData>;
}

/** What the store gives the bus: the week's list and « à consommer d'abord », as data version 1. */
export function storeSource(deps: {
  list: { weekOf(asked?: string): string; view(semaine: string): Promise<Parameters<typeof coursesData>[0]> };
  stock: { today(): string; firstToEat(): Promise<Parameters<typeof firstData>[0]> };
}): StatesSource {
  return {
    courses: async (now) => coursesData(await deps.list.view(deps.list.weekOf()), now),
    aConsommer: async (now) => firstData(await deps.stock.firstToEat(), deps.stock.today(), now),
  };
}

export async function connectStates({
  env = process.env,
  mqtt,
  log = () => {},
  source,
  now = () => new Date(),
  debounceMs = 1000,
  everyMs = 3_600_000,
  kitBus = KIT_BUS,
}: {
  env?: Record<string, string | undefined>;
  mqtt?: { connect: (...args: unknown[]) => unknown };
  log?: (line: string) => void;
  source: StatesSource;
  now?: () => Date;
  debounceMs?: number;
  everyMs?: number;
  kitBus?: string;
}): Promise<StatesLink> {
  const bus = await (await kitConnect(kitBus))({
    app: "garde-manger",
    ...(env.HUB_BUS_URL && { url: env.HUB_BUS_URL }),
    ...(env.HUB_BUS_USER && { username: env.HUB_BUS_USER }),
    ...((env.HUB_BUS_PASSWORD_GARDE_MANGER || env.HUB_BUS_PASSWORD) && { password: env.HUB_BUS_PASSWORD_GARDE_MANGER || env.HUB_BUS_PASSWORD }),
    ...(mqtt && { mqtt }),
    log,
  });
  const publie: BusStatus["publie"] = { courses: null, a_consommer: null };

  const one = async (sujet: string, key: keyof BusStatus["publie"], data: () => Promise<CoursesData | FirstData>) => {
    try {
      const ok = await bus.setState(sujet, (await data()) as unknown as Record<string, unknown>);
      if (ok) publie[key] = now().toISOString();
      return ok;
    } catch (e) {
      log(`garde-manger bus: ${sujet} not published: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };
  const publish = async () => {
    if (!bus.enabled || closed) return false;
    const at = now();
    const [a, b] = await Promise.all([one(COURSES_STATE, "courses", () => source.courses(at)), one(FIRST_STATE, "a_consommer", () => source.aConsommer(at))]);
    return a && b;
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let hourly: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  if (bus.enabled) {
    // not awaited: while the broker is away mqtt.js holds a QoS 1 publication, and the app's start must not wait
    void publish();
    hourly = setInterval(() => void publish(), everyMs);
    hourly.unref?.();
  }

  return {
    status: () => ({ available: bus.enabled, connected: bus.enabled && Boolean(bus.connected), why: bus.why, publie: { ...publie } }),
    changed() {
      if (!bus.enabled || closed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void publish();
      }, debounceMs);
    },
    publish,
    close: async () => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (hourly) clearInterval(hourly);
      await bus.close();
    },
  };
}
