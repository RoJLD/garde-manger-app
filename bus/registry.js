// The bus contracts of this app: the topics it publishes, those it reads from another public app, and who reads them. Made for
// this public copy from a longer registry; the message schemas are unchanged.
export const REGISTRY_VERSION = 1;
export const MESSAGE_SCHEMA = {"type":"object","required":["event_id","type","source","ts","schema_version","ledger_bucket","data"],"properties":{"event_id":{"type":"string","format":"uuid7"},"type":{"type":"string","pattern":"^([a-z0-9][a-z0-9_-]{0,63})(/[a-z0-9][a-z0-9_-]{0,63})?$"},"source":{"type":"string","pattern":"^[a-z0-9][a-z0-9_-]{0,63}$"},"ts":{"type":"string","format":"utc"},"schema_version":{"type":"string","format":"semver"},"ledger_bucket":{"type":"string","enum":["perso","r_and_d","business","patrimoine"]},"data":{"type":"object"}}};
export const MESSAGE_1_SCHEMA = {"type":"object","required":["type","source","ts","version","data"],"properties":{"type":{"type":"string","minLength":1},"source":{"type":"string","pattern":"^[a-z0-9][a-z0-9_-]{0,63}$"},"ts":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,9})?(Z|[+-]\\d{2}:\\d{2})$"},"version":{"type":"integer","minimum":1},"data":{"type":"object"}}};
export const PARTIES = {"maison":{"kind":"app","ledger_bucket":"perso"},"plantes":{"kind":"app","ledger_bucket":"perso"},"garde-manger":{"kind":"app","ledger_bucket":"perso"},"focus":{"kind":"app","ledger_bucket":"perso"}};
export const TOPICS = [
  {"topic":"hub/maison/etat/presence","emitter":"maison","consumers":["plantes","focus","garde-manger"],"status":"decided","contract":2},
  {"topic":"hub/maison/anomalie","emitter":"maison","consumers":["garde-manger"],"status":"cited","contract":2},
  {"topic":"hub/garde-manger/etat/a_consommer","emitter":"garde-manger","consumers":[],"status":"decided","contract":2},
  {"topic":"hub/garde-manger/etat/courses","emitter":"garde-manger","consumers":["maison"],"status":"decided","contract":2},
  {"topic":"hub/garde-manger/achat","emitter":"garde-manger","consumers":[],"status":"cited","contract":2},
  {"topic":"hub/garde-manger/recolte","emitter":"garde-manger","consumers":[],"status":"cited","contract":2},
];
