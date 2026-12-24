// The register of the event ids a consumer already handled (hub-apps docs/bus.md, « Idempotence »): QoS 1 may deliver
// a message twice, and an emitter may send one again after a restart; each counts once. No dependency.

/**
 * A register in memory, bounded: the oldest ids leave first. `seen(id)` says whether the id was already handled and
 * records it. A consumer that must survive a restart passes `load` (the ids kept, oldest first) and `save(id)`.
 * @param {{max?: number, load?: () => Iterable<string>, save?: (id: string) => void}} [o]
 */
export function createRegister({ max = 5000, load, save } = {}) {
  const ids = new Set(load ? load() : []);
  const trim = () => { while (ids.size > max) ids.delete(ids.values().next().value); };
  trim();
  return {
    /** True when the id was already handled; otherwise records it and returns false. */
    seen(id) {
      if (typeof id !== 'string' || id === '') return false;
      if (ids.has(id)) return true;
      ids.add(id);
      trim();
      if (save) save(id);
      return false;
    },
    has: id => ids.has(id),
    get size() { return ids.size; },
  };
}
