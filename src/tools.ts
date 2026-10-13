/** Expand an intersection into one object type for readable editor tooltips. */
export type ISimplify<T> = { [K in keyof T]: T[K] } & {};

/** Object with string keys and unknown value types. */
export type IUnknownRecord = Record<string, unknown>;

// *********************************************************************************************************************

const objectCtorString = Function.prototype.toString.call(Object);

export function isPlainObject(value: unknown): value is IUnknownRecord {
  if (
    value === null ||
    typeof value !== 'object' ||
    Object.prototype.toString.call(value) !== '[object Object]'
  ) {
    return false;
  }

  const proto: unknown = Object.getPrototypeOf(value);
  if (proto === null) {
    return true;
  }

  const Ctor: unknown =
    typeof proto === 'object' &&
    Object.prototype.hasOwnProperty.call(proto, 'constructor') &&
    'constructor' in proto &&
    proto.constructor;
  return (
    typeof Ctor == 'function' &&
    Ctor instanceof Ctor &&
    Function.prototype.toString.call(Ctor) == objectCtorString
  );
}

// *********************************************************************************************************************

/** Create an object with the supplied keys, using the callback to produce each value. */
export function fromKeys<TKey extends string, TValue>(
  keys: readonly TKey[],
  create: (key: TKey) => TValue
): { [key in TKey]: TValue } {
  const result: Partial<{ [key in TKey]: TValue }> = {};
  for (const key of keys) {
    result[key] = create(key);
  }
  // All keys have been assigned, although TypeScript cannot infer that from the loop.
  return result as { [key in TKey]: TValue };
}

/** Return a map's existing non-undefined value, or create and store one with the callback. */
export function getOrCreate<TKey, TValue>(
  map: Map<TKey, TValue>,
  key: TKey,
  create: () => TValue
): TValue {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = create();
  map.set(key, created);
  return created;
}

export interface IDeferred<TValue> {
  readonly promise: Promise<TValue>;
  resolve(value: TValue): void;
  reject(reason: unknown): void;
}

/** Create a promise with externally accessible `resolve` and `reject` functions. */
export function createDeferred<TValue>(): IDeferred<TValue> {
  let resolve: (value: TValue) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  // The Promise constructor invokes its callback synchronously, assigning both functions before return.
  const promise = new Promise<TValue>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

/** Format a quoted list for a sentence: `"a", "b" and "c"`. */
export function quoteList(items: readonly string[], conjunction = 'and'): string {
  const quoted = items.map(item => `"${item}"`);
  if (quoted.length <= 1) {
    return quoted.join('');
  }
  return `${quoted.slice(0, -1).join(', ')} ${conjunction} ${quoted[quoted.length - 1]}`;
}

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

/** Extract a string message from a thrown value, or convert the value to a string. */
export function describeThrown(thrown: unknown): string {
  // Read message structurally because errors from another realm can fail instanceof Error.
  if (
    typeof thrown === 'object' &&
    thrown !== null &&
    'message' in thrown &&
    typeof thrown.message === 'string'
  ) {
    return thrown.message;
  }
  return String(thrown);
}

// *********************************************************************************************************************

/**
 * Measure, wrap, and truncate text by terminal cell width.
 * Accounts for wide characters such as CJK characters and emoji.
 */
export interface ITextTools {
  /** Text width in terminal cells. */
  width(text: string): number;

  /** Wrap text to the specified cell width, preserving existing line breaks. */
  wrap(text: string, width: number): string[];

  /** Truncate text to the specified cell width, adding an ellipsis when text is removed. */
  truncate(text: string, width: number): string;
}

/** Pad text on the right with spaces to the specified terminal cell width. */
export function padEnd(text: string, width: number, tools: ITextTools): string {
  return text + ' '.repeat(Math.max(0, width - tools.width(text)));
}
