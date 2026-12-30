class ImmutableMap<K, V> implements ReadonlyMap<K, V> {
  readonly #values: Map<K, V>;
  constructor(entries: Iterable<readonly [K, V]>) {
    this.#values = new Map(entries);
    Object.freeze(this);
  }
  get size() {
    return this.#values.size;
  }
  get(key: K) {
    return this.#values.get(key);
  }
  has(key: K) {
    return this.#values.has(key);
  }
  entries() {
    return this.#values.entries();
  }
  keys() {
    return this.#values.keys();
  }
  values() {
    return this.#values.values();
  }
  forEach(callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown) {
    for (const [k, v] of this.#values) callbackfn.call(thisArg, v, k, this);
  }
  [Symbol.iterator]() {
    return this.#values[Symbol.iterator]();
  }
  get [Symbol.toStringTag]() {
    return 'ImmutableMap';
  }
}

export const immutableMap = <K, V>(entries: Iterable<readonly [K, V]>): ReadonlyMap<K, V> =>
  new ImmutableMap(entries);
