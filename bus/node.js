// The bus for an app's Node server (hub-apps docs/bus.md), contract 2: publish under its own prefix, subscribe to
// what the registry lists for it, read states, handle each event once. Off when HUB_BUS_URL is not set or the `mqtt`
// package is not installed: every call then does nothing and says so, so the app keeps working without the bus.
// The password: opts.password, else the app's own HUB_BUS_PASSWORD_<ID> (passwordVar in bus.js: HUB_BUS_PASSWORD_ENVIES
// for envies), else HUB_BUS_PASSWORD, the bridge's, kept for a machine that has not set the app's own yet.
// The broker's ACL is the real guard; the checks here fail early and say why.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { canRead, decode, encode, envelope, eventTopic, intentionTopic, matches, passwordVar, refusal, retained, stateTopic, validate } from './bus.js';
import { createRegister } from './dedupe.js';

/** A register of handled event ids kept in a file (one id per line), for a consumer that must not handle an event
 * twice across restarts. */
export function fileRegister(path, { max = 5000 } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  return createRegister({
    max,
    load: () => (existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).slice(-max) : []),
    save: eventId => appendFileSync(path, eventId + '\n', 'utf8'),
  });
}

/**
 * @param {{app: string, url?: string, username?: string, password?: string, grants?: string[], reads?: string[],
 *   layer?: 'app'|'hardware', register?: {seen: (id: string) => boolean}, mqtt?: {connect: Function},
 *   log?: (line: string) => void}} opts
 * `grants`: the manifest's `bus.publishes` (Maison: `maison/#`); `reads`: its `bus.reads`; `layer: 'hardware'` only for
 * the home-automation or lab layer, the one identity that publishes commands; `register`: where handled event ids
 * are kept (in memory by default, `fileRegister(path)` to survive a restart); `mqtt`: the module, for tests.
 */
export async function connectBus(opts) {
  const { app, grants = [], reads = [], layer = 'app', log = () => {} } = opts;
  const url = opts.url ?? process.env.HUB_BUS_URL;
  const off = why => ({
    enabled: false, why, duplicates: 0,
    async publish() { return false; }, async setState() { return false; }, async intend() { return false; }, async send() { return false; },
    subscribe() { return () => {}; }, state() { return null; }, async close() {},
  });
  if (!url) return off('HUB_BUS_URL is not set');
  let mqtt = opts.mqtt;
  if (!mqtt) {
    try { mqtt = await import('mqtt'); } catch { return off('the mqtt package is not installed'); }
  }
  const client = (mqtt.connect ?? mqtt.default?.connect)(url, {
    username: opts.username ?? process.env.HUB_BUS_USER ?? app,
    password: opts.password ?? process.env[passwordVar(app)] ?? process.env.HUB_BUS_PASSWORD,
    clientId: `${app}-${Math.random().toString(36).slice(2, 10)}`,
    reconnectPeriod: 5000, connectTimeout: 5000,
  });
  const handlers = new Set();
  const register = opts.register ?? createRegister();
  const states = new Map(); // the last message of each retained topic this client received
  let duplicates = 0;
  client.on('error', e => log(`bus: ${e.message}`));
  client.on('message', (topic, payload, packet) => {
    const isRetained = !!packet?.retain;
    if (payload.length === 0) { states.delete(topic); return; } // an empty retained payload clears a state
    const d = decode(payload, topic);
    if (retained(topic) && d.ok) states.set(topic, d.msg);
    // an event already handled is dropped; a retained delivery is the current state and is always handed over
    const again = d.contract === 2 && typeof d.msg?.event_id === 'string' && register.seen(d.msg.event_id);
    if (again && !isRetained) { duplicates++; return; }
    for (const h of handlers) if (matches(h.filter, topic)) {
      try { h.fn({ topic, msg: d.msg, ok: d.ok, errors: d.errors, contract: d.contract, known: d.known, retained: isRetained, seen: again }); } catch (e) { log(`bus: handler: ${e.message}`); }
    }
  });

  /** Publishes a full message on any topic the app holds. Resolves true once the broker took it (QoS 1). */
  function send(topic, msg) {
    const no = refusal(app, topic, grants, { layer });
    if (no) return Promise.reject(new Error(`bus: ${no}`));
    const v = validate(msg, topic);
    if (v.contract !== 2) return Promise.reject(new Error('bus: this kit publishes contract 2 messages (event_id, schema_version, ledger_bucket)'));
    if (!v.ok) return Promise.reject(new Error(`bus: ${v.errors.join('; ')}`));
    return new Promise(ok => client.publish(topic, encode(msg), { qos: 1, retain: retained(topic) }, e => ok(!e)));
  }
  return {
    enabled: true, why: '',
    get connected() { return client.connected; },
    /** How many deliveries were dropped because their event id was already handled. */
    get duplicates() { return duplicates; },
    /** `hub/<app>/<evenement>`. */
    publish: (evenement, data = {}, o = {}) => send(eventTopic(app, evenement), envelope(app, evenement, data, o)),
    /** `hub/<app>/etat/<sujet>`, retained. */
    setState: (sujet, data = {}, o = {}) => send(stateTopic(app, sujet), envelope(app, `etat/${sujet}`, data, o)),
    /** `hub/<app>/intention/<action>`: a request another app or the hardware layer accepts or refuses. */
    intend: (action, data = {}, o = {}) => send(intentionTopic(app, action), envelope(app, `intention/${action}`, data, o)),
    send,
    /**
     * Calls fn({topic, msg, ok, errors, contract, known, retained, seen}) for each message under the filter, once per
     * event id; returns the unsubscribe. Throws when the registry and the manifest do not let the app read the filter.
     */
    subscribe(filter, fn) {
      if (!canRead(app, filter, reads)) throw new Error(`bus: ${app} may not read ${filter}: the registry does not list it as a consumer (hub-apps contracts/topics.json), nor its manifest's bus.reads`);
      const h = { filter, fn };
      handlers.add(h);
      client.subscribe(filter, { qos: 1 });
      return () => { handlers.delete(h); if (![...handlers].some(x => x.filter === filter)) client.unsubscribe(filter); };
    },
    /** The last message this client received on a retained topic, or null. */
    state: topic => states.get(topic) ?? null,
    close: () => new Promise(ok => client.end(false, {}, () => ok())),
  };
}
