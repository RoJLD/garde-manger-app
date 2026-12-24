// A small JSON Schema validator for the hub's contracts (contracts/README.md): the subset the schemas of this folder
// use, with no dependency, so the same code can run in a page, a Node server and the checks. A keyword outside the
// subset is refused when a schema is loaded, never ignored: a schema that silently checks less than it says is worse
// than none.

const ANNOTATIONS = new Set(['$schema', '$id', 'title', 'description', 'examples', 'default', '$comment']);
const KEYWORDS = new Set([
  '$defs', '$ref', 'type', 'enum', 'const', 'pattern', 'format', 'minLength', 'maxLength', 'minimum', 'maximum',
  'required', 'properties', 'additionalProperties', 'items', 'minItems', 'maxItems',
]);
const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The formats the subset knows. `utc` is an ISO 8601 instant ending in Z; `day` a calendar day. */
export const FORMATS = {
  utc: v => UTC.test(v) && !Number.isNaN(Date.parse(v)),
  day: v => DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)),
  uuid7: v => UUID7.test(v),
  semver: v => SEMVER.test(v),
};

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

/** Refuses a schema that uses a keyword, a type or a format outside the subset. Returns the schema. */
export function assertSupported(schema, where = '#') {
  if (!isObj(schema)) throw new TypeError(`schema ${where}: an object is expected`);
  for (const k of Object.keys(schema)) {
    if (!ANNOTATIONS.has(k) && !KEYWORDS.has(k)) throw new TypeError(`schema ${where}: keyword « ${k} » is outside the subset`);
  }
  for (const t of [].concat(schema.type ?? [])) {
    if (!TYPES.has(t)) throw new TypeError(`schema ${where}: type « ${t} » is unknown`);
  }
  if (schema.format !== undefined && !FORMATS[schema.format]) throw new TypeError(`schema ${where}: format « ${schema.format} » is unknown`);
  if (schema.pattern !== undefined) new RegExp(schema.pattern);
  if (schema.$ref !== undefined && !/^#\/\$defs\/[A-Za-z0-9_]+$/.test(schema.$ref)) {
    throw new TypeError(`schema ${where}: $ref « ${schema.$ref} » is not a local #/$defs/<name>`);
  }
  for (const [k, s] of Object.entries(schema.$defs ?? {})) assertSupported(s, `${where}/$defs/${k}`);
  for (const [k, s] of Object.entries(schema.properties ?? {})) assertSupported(s, `${where}/properties/${k}`);
  if (isObj(schema.additionalProperties)) assertSupported(schema.additionalProperties, `${where}/additionalProperties`);
  if (schema.items !== undefined) assertSupported(schema.items, `${where}/items`);
  return schema;
}

/** Checks a value against a schema of the subset. @returns {string[]} the errors, each with its path; empty when valid */
export function validate(schema, value, root = schema, path = '') {
  const at = path || '(root)';
  if (schema.$ref !== undefined) {
    const def = root.$defs?.[schema.$ref.slice('#/$defs/'.length)];
    if (!def) return [`${at}: $ref ${schema.$ref} names no definition`];
    return validate(def, value, root, path);
  }
  const errors = [];
  const t = typeOf(value);
  if (schema.type !== undefined) {
    const want = [].concat(schema.type);
    if (!want.includes(t) && !(t === 'integer' && want.includes('number'))) {
      return [`${at}: ${want.join(' or ')} expected, ${t} given`];
    }
  }
  if (schema.const !== undefined && value !== schema.const) errors.push(`${at}: ${JSON.stringify(schema.const)} expected`);
  if (schema.enum !== undefined && !schema.enum.includes(value)) errors.push(`${at}: one of ${schema.enum.join(', ')} expected`);
  if (t === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${at}: at least ${schema.minLength} character(s)`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${at}: at most ${schema.maxLength} character(s)`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: does not match ${schema.pattern}`);
    if (schema.format !== undefined && !FORMATS[schema.format](value)) errors.push(`${at}: not a ${schema.format}`);
  }
  if (t === 'integer' || t === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at}: at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at}: at most ${schema.maximum}`);
  }
  if (t === 'array') {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${at}: at least ${schema.minItems} item(s)`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${at}: at most ${schema.maxItems} item(s)`);
    if (schema.items !== undefined) value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${path}[${i}]`)));
  }
  if (t === 'object') {
    for (const k of schema.required ?? []) if (!(k in value)) errors.push(`${path ? `${path}.` : ''}${k}: required`);
    for (const [k, v] of Object.entries(value)) {
      const sub = schema.properties?.[k];
      const p = path ? `${path}.${k}` : k;
      if (sub) errors.push(...validate(sub, v, root, p));
      else if (schema.additionalProperties === false) errors.push(`${p}: not a field of this contract`);
      else if (isObj(schema.additionalProperties)) errors.push(...validate(schema.additionalProperties, v, root, p));
    }
  }
  return errors;
}
