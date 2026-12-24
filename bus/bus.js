// The hub's bus contract 2 (hub-apps docs/bus.md, contracts/README.md, ADR-040 and ADR-045): topics, the message,
// the registry of topics, who may publish and read what. Plain ES module, no dependency, the same file in a page, a
// Node server and the hub's bridge (hub-apps bus/). An app keeps working without the bus: nothing here opens a
// connection (see node.js and web.js for that). Messages of contract 1 are still read (`decode`), never published.
import { MESSAGE_1_SCHEMA, MESSAGE_SCHEMA, PARTIES, TOPICS } from './registry.js';
import { validate as check } from './schema.js';

/** @typedef {{event_id: string, type: string, source: string, ts: string, schema_version: string,
 *   ledger_bucket: 'perso'|'r_and_d'|'business'|'patrimoine', data: Record<string, unknown>}} Message */

export const CONTRACT = 2; // what this kit publishes; it reads 1 and 2
export const BUCKETS = ['perso', 'r_and_d', 'business', 'patrimoine'];

const SEG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HOLE = /^<[a-z][a-z0-9_-]*>$/;

/** A topic segment: lowercase letters, digits, `-` and `_`, at most 64 characters, never `+`, `#` or `/`. */
export const isSegment = s => typeof s === 'string' && SEG.test(s);

/** A readable name as a segment: « Salle de bain » → `salle-de-bain`. Empty when nothing is left. */
export function slug(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
}

function need(...segs) {
  for (const s of segs) if (!isSegment(s)) throw new TypeError(`bus: not a topic segment: ${JSON.stringify(s)}`);
}
const RESERVED = new Set(['etat', 'intention']);

/** `hub/<app>/<evenement>`: what just happened, not retained. */
export function eventTopic(app, evenement) {
  need(app, evenement);
  if (RESERVED.has(evenement)) throw new TypeError(`bus: « ${evenement} » is a reserved segment, not an event`);
  return `hub/${app}/${evenement}`;
}
/** `hub/<app>/etat/<sujet>`: the last known state, retained. */
export function stateTopic(app, sujet) { need(app, sujet); return `hub/${app}/etat/${sujet}`; }
/** `hub/<app>/intention/<action>`: a request to the app or the layer that owns the action, which accepts or refuses. */
export function intentionTopic(app, action) { need(app, action); return `hub/${app}/intention/${action}`; }
/** `maison/<piece>/<zone>/<mesure>`: a measurement, retained. */
export function mesureTopic(piece, zone, mesure) { need(piece, zone, mesure); return `maison/${piece}/${zone}/${mesure}`; }
/** `maison/<piece>/<appareil>/etat` (retained) or `/set` (a command, never an app's). */
export function appareilTopic(piece, appareil, action) {
  need(piece, appareil);
  if (action !== 'etat' && action !== 'set') throw new TypeError('bus: an appliance topic ends in etat or set');
  return `maison/${piece}/${appareil}/${action}`;
}

const RETAINED = new Set(['state', 'cockpit', 'measure', 'appliance_state', 'telemetry', 'lab_state']);
const COMMANDS = new Set(['appliance_command', 'lab_command']);
const KIND = { event: 'event', state: 'state', cockpit: 'state', measure: 'mesure', appliance_state: 'appareil', appliance_command: 'appareil' };

/**
 * What a topic is, or null when it is outside the contract. `family` is contract 2's; `kind` keeps contract 1's
 * names (event, state, mesure, appareil) for the four families it had.
 */
export function parseTopic(topic, { holes = false } = {}) {
  const p = String(topic).split('/');
  if (!p.every(s => isSegment(s) || (holes && HOLE.test(s)))) return null;
  let t = null;
  if (p[0] === 'hub') {
    if (p.length === 3 && !RESERVED.has(p[2])) t = { family: 'event', app: p[1], name: p[2] };
    else if (p.length === 4 && p[2] === 'etat') t = { family: p[3] === 'cockpit' ? 'cockpit' : 'state', app: p[1], name: p[3] };
    else if (p.length === 4 && p[2] === 'intention') t = { family: 'intention', app: p[1], name: p[3] };
  } else if (p[0] === 'etl' && p.length === 3) t = { family: 'etl', domain: p[1], name: p[2] };
  else if (p[0] === 'maison' && p.length === 4) {
    if (p[3] === 'etat' || p[3] === 'set') t = { family: p[3] === 'etat' ? 'appliance_state' : 'appliance_command', piece: p[1], appareil: p[2], action: p[3] };
    else t = { family: 'measure', piece: p[1], zone: p[2], mesure: p[3] };
  } else if (p[0] === 'labo' && p.length === 4) {
    if (p[3] === 'etat' || p[3] === 'set') t = { family: p[3] === 'etat' ? 'lab_state' : 'lab_command', labo: p[1], banc: p[2], action: p[3] };
    else t = { family: 'telemetry', labo: p[1], banc: p[2], mesure: p[3] };
  }
  if (t && KIND[t.family]) t.kind = KIND[t.family];
  return t;
}

/** MQTT filter matching: `+` one segment, `#` the rest (and the parent itself). */
export function matches(filter, topic) {
  const f = String(filter).split('/'), t = String(topic).split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return i === f.length - 1;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

const filterOf = entryTopic => String(entryTopic).split('/').map(s => (HOLE.test(s) ? '+' : s)).join('/');
const literals = t => String(t).split('/').filter(s => !HOLE.test(s)).length;

/** The registry's entry for a topic: itself, or the most literal pattern that covers it. Null when it has none. */
export function entryOf(topic) {
  const exact = TOPICS.find(e => e.topic === topic);
  if (exact) return exact;
  return TOPICS.filter(e => e.topic.includes('<') && matches(filterOf(e.topic), topic)).sort((a, b) => literals(b.topic) - literals(a.topic))[0] ?? null;
}

/** States, measurements and telemetry are retained (a late subscriber gets the last one); events, intentions and commands are not. */
export function retained(topic) {
  const t = parseTopic(topic);
  return !!t && RETAINED.has(t.family);
}

/** The type a hub message carries: the topic after `hub/<app>/` (`soif`, `etat/tournee`, `intention/absence`); for a
 * `maison/` or `labo/` topic, its last segment (`temp`, `etat`, `set`). */
export function typeOf(topic) {
  const t = parseTopic(topic);
  if (!t) return null;
  const p = String(topic).split('/');
  return t.app !== undefined ? p.slice(2).join('/') : p[p.length - 1];
}

const hex = (n, len) => n.toString(16).padStart(len, '0');

/** A UUIDv7 (RFC 9562): 48 bits of Unix milliseconds, then random bits; sortable by time. */
export function uuid7(now = Date.now(), random = globalThis.crypto.getRandomValues(new Uint8Array(10))) {
  const r = [...random].map(b => hex(b, 2)).join('');
  const time = hex(Math.floor(now), 12).slice(-12);
  const variant = (0x8 | (parseInt(r[3], 16) & 0x3)).toString(16);
  return `${time.slice(0, 8)}-${time.slice(8)}-7${r.slice(0, 3)}-${variant}${r.slice(4, 7)}-${r.slice(8, 20)}`;
}

/**
 * A contract 2 message. `ledgerBucket` defaults to the publishing app's compartment in the registry, `schemaVersion`
 * to the type's in the registry (`1.0.0` when it has none yet), `ts` to now, `eventId` to a new UUIDv7.
 */
export function envelope(source, type, data = {}, { ledgerBucket, schemaVersion, eventId, ts = new Date() } = {}) {
  const e = entryOf(`hub/${source}/${type}`);
  return {
    event_id: eventId ?? uuid7(),
    type, source,
    ts: (ts instanceof Date ? ts : new Date(ts)).toISOString(),
    schema_version: schemaVersion ?? e?.schema_version ?? '1.0.0',
    ledger_bucket: ledgerBucket ?? PARTIES[source]?.ledger_bucket ?? 'perso',
    data,
  };
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const major = v => String(v).split('.')[0];

/** Which contract a decoded message follows: 2 when it carries an event id or a schema version, 1 when an integer version, else 0. */
export function contractOf(msg) {
  if (!isObj(msg)) return 0;
  if ('event_id' in msg || 'schema_version' in msg || 'ledger_bucket' in msg) return 2;
  return Number.isInteger(msg.version) ? 1 : 0;
}

/**
 * Checks a message, and against its topic when given: the envelope, the type and source the topic asks for, and the
 * data against the registry's schema for that type. A topic the registry lacks is reported as `known: false`, not as
 * an error: a reader accepts what it does not know, a publisher is stopped by `canPublish` and `send`.
 * @returns {{ok: boolean, errors: string[], contract: number, known: boolean}}
 */
export function validate(msg, topic) {
  const contract = contractOf(msg);
  if (!isObj(msg)) return { ok: false, errors: ['not a JSON object'], contract, known: false };
  const errors = check(contract === 1 ? MESSAGE_1_SCHEMA : MESSAGE_SCHEMA, msg);
  let known = false;
  if (topic !== undefined) {
    const t = parseTopic(topic);
    if (!t) errors.push(`topic: outside the contract (${topic})`);
    else {
      if (typeof msg.type === 'string' && msg.type !== typeOf(topic)) errors.push(`type: ${JSON.stringify(typeOf(topic))} on this topic`);
      if (t.app !== undefined && typeof msg.source === 'string' && msg.source !== t.app) errors.push(`source: ${t.app} on this topic`);
      const e = entryOf(topic);
      known = !!e;
      if (e?.data && isObj(msg.data)) {
        const same = contract === 1 ? msg.version === Number(major(e.schema_version)) : major(msg.schema_version) === major(e.schema_version);
        if (same) errors.push(...check(e.data, msg.data, e.data, 'data'));
      }
    }
  }
  return { ok: errors.length === 0, errors, contract, known };
}

/** The payload text of a message. */
export const encode = msg => JSON.stringify(msg);

/** A payload (string, Buffer or Uint8Array) back to a message, with its checks and the contract it follows. */
export function decode(payload, topic) {
  let text = payload;
  if (typeof text !== 'string') text = new TextDecoder().decode(payload);
  let msg;
  try { msg = JSON.parse(text); } catch { return { msg: null, ok: false, errors: ['not JSON'], contract: 0, known: false }; }
  return { msg, ...validate(msg, topic) };
}

/**
 * The environment variable an app server reads its own broker password from, `HUB_BUS_PASSWORD_<ID>`: the id upper-cased
 * with `-` as `_` (`envies` → `HUB_BUS_PASSWORD_ENVIES`). The bridge's stays `HUB_BUS_PASSWORD`.
 */
export function passwordVar(app) { need(app); return `HUB_BUS_PASSWORD_${app.toUpperCase().replace(/-/g, '_')}`; }

/** The topics an app may publish on: `hub/<app>/#` always, plus its manifest's `bus.publishes` grants. */
export function grantsOf(app, extra = []) { need(app); return [`hub/${app}/#`, ...extra]; }

/**
 * Whether an identity may publish on a topic: inside the contract, under one of its grants, and never a command
 * (`.../set`) unless it is the hardware layer (`layer: 'hardware'`: the home automation, a lab's bench). An app sends
 * an intention instead.
 */
export function canPublish(app, topic, extra = [], { layer = 'app' } = {}) {
  const t = parseTopic(topic);
  if (!t || String(topic).includes('+') || String(topic).includes('#')) return false;
  if (COMMANDS.has(t.family) && layer !== 'hardware') return false;
  return grantsOf(app, extra).some(g => matches(g, topic));
}

/** The filters an identity may read: its own prefix, what the registry lists it as a consumer of, and its manifest's `bus.reads`. */
export function readsOf(app, extra = []) {
  need(app);
  const listed = TOPICS.filter(e => e.status !== 'retired' && (e.consumers ?? []).includes(app)).map(e => filterOf(e.topic));
  return [...new Set([`hub/${app}/#`, ...listed, ...extra])];
}

// Whether every topic a filter can match is also matched by a grant.
function within(filter, grant) {
  const f = String(filter).split('/'), g = String(grant).split('/');
  for (let i = 0; i < g.length; i++) {
    if (g[i] === '#') return true;
    if (i >= f.length || f[i] === '#') return false;
    if (g[i] !== '+' && (f[i] === '+' || f[i] !== g[i])) return false;
  }
  return f.length === g.length;
}

/** Whether an identity may subscribe to a filter: the filter stays within one of the filters it may read. */
export function canRead(app, filter, extra = []) {
  return readsOf(app, extra).some(g => within(filter, g));
}

/** Why a publish would be refused before the broker, or null: the registry is closed for publishers. */
export function refusal(app, topic, extra = [], opts = {}) {
  if (!canPublish(app, topic, extra, opts)) {
    const t = parseTopic(topic);
    if (t && COMMANDS.has(t.family)) return `${app} may not publish the command ${topic}: an app sends an intention`;
    return `${app} may not publish on ${topic}`;
  }
  const e = entryOf(topic);
  if (!e) return `${topic} is not in the registry (hub-apps contracts/topics.json)`;
  if (e.status === 'retired') return `${topic} is retired${e.replaced_by ? `: ${e.replaced_by} replaces it` : ''}`;
  return null;
}
