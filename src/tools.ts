export type AnyRecord = Record<string, any>;
export type AnyFunction = (...args: any[]) => any;
export type StringKeys<T> = keyof T extends string ? keyof T : never;

type RecursionLevel = 0 | 1 | 2 | 3 | 4 | 5 | 'max';
type NextRecursionLevel<Level> = Level extends 0
  ? 1
  : Level extends 1
  ? 2
  : Level extends 2
  ? 3
  : Level extends 3
  ? 4
  : Level extends 4
  ? 5
  : 'max';

export type DeepStringPath<TTarget extends AnyRecord, TLevel extends RecursionLevel = 0> =
  TLevel extends 'max'
    ? never
    : {
        [Key in StringKeys<TTarget>]: TTarget[Key] extends AnyFunction
          ? never
          : `${Key}` | `${Key}.${DeepStringPath<TTarget[Key], NextRecursionLevel<TLevel>>}`;
      }[StringKeys<TTarget>];

export type ValueAtDeepStringPath<TTarget extends AnyRecord, TPath extends string> =
  TPath extends `${infer Head}.${infer Rest}`
    ? TTarget[Head] extends AnyRecord
      ? ValueAtDeepStringPath<TTarget[Head], Rest>
      : never
    : TPath extends keyof TTarget
    ? TTarget[TPath]
    : never;

// *********************************************************************************************************************

function isObject(value) {
  const type = typeof value;
  return value != null && (type === 'object' || type === 'function');
}

function isObjectLike(value) {
  return value != null && typeof value == 'object';
}

const objectCtorString = Function.prototype.toString.call(Object);

export function isPlainObject(value) {
  if (!isObjectLike(value) || Object.prototype.toString.call(value) !== '[object Object]') {
    return false;
  }

  const proto = Object.getPrototypeOf(value);
  if (proto === null) {
    return true;
  }

  const Ctor = Object.hasOwnProperty.call(proto, 'constructor') && proto.constructor;
  return (
    typeof Ctor == 'function' &&
    Ctor instanceof Ctor &&
    Function.prototype.toString.call(Ctor) == objectCtorString
  );
}

// *********************************************************************************************************************

/**
 * Like lodash.merge(), except with a few custom properties.
 * - Do not add properties that don't already exist on target, if FORCE_CLEAN_MERGE is set on constructor
 * - Merge constructed objects which have static type deepMerge
 * - Arrays are not merged, new array overwrites the old one (unless MERGE_ARRAYS is set on constructor)
 * - Undefineds are ignored
 */
export function deepMerge<TObject extends AnyRecord>(
  target: Partial<TObject>,
  ...sources: Partial<TObject>[]
): TObject {
  const forceCleanMerge = target.constructor && target.constructor[deepMerge.FORCE_CLEAN_MERGE];
  const mergeArrays = target.constructor && target.constructor[deepMerge.MERGE_ARRAYS];

  for (const source of sources) {
    if (Array.isArray(source)) {
      // We were given an array directly. Treat it as destructured argument
      deepMerge(target, ...source);
      continue;
    }

    if (!isObject(source)) {
      // We must have an object from here on
      continue;
    }

    for (const key in source) {
      if (!Object.prototype.hasOwnProperty.call(source, key)) {
        continue;
      }

      if (!(key in target) && forceCleanMerge) {
        // Skip this key, not found in target
        continue;
      }

      const sourceValue = source[key];
      if (sourceValue === undefined) {
        // Do not overwrite with undefineds
        continue;
      }

      const targetValue = target[key];

      if (targetValue && targetValue.constructor && targetValue.constructor.deepMerge) {
        // Perform customized deep merge
        target[key] = targetValue.constructor.deepMerge(targetValue, sourceValue);
      } else if (isPlainObject(targetValue) && isPlainObject(sourceValue)) {
        // Merge deeply as POJO-s
        target[key] = deepMerge({}, targetValue, sourceValue);
      } else if (mergeArrays && Array.isArray(targetValue) && Array.isArray(sourceValue)) {
        // Merge arrays
        target[key] = targetValue.concat(sourceValue);
      } else {
        // In all other cases, copy by reference
        target[key] = sourceValue;
      }
    }
  }

  return target as TObject;
}
deepMerge.FORCE_CLEAN_MERGE = 'FORCE_CLEAN_MERGE';
deepMerge.MERGE_ARRAYS = 'MERGE_ARRAYS';

// *********************************************************************************************************************

function pathToSegments(str: string): string[] {
  const result = [];
  if (str.charCodeAt(0) === 46 /* . */) {
    result.push('');
  }
  str.replace(pathToSegments.rePropName, (match, number, quote, subString) => {
    result.push(quote ? subString.replace(pathToSegments.reEscapeChar, '$1') : number || match);
    return '';
  });
  return result;
}
pathToSegments.rePropName =
  /[^.[\]]+|\[(?:(-?\d+(?:\.\d+)?)|(["'])((?:(?!\2)[^\\]|\\.)*?)\2)\]|(?=(?:\.|\[\])(?:\.|\[\]|$))/g;
pathToSegments.reEscapeChar = /\\(\\)?/g;

/**
 * Set value at a deep path inside an object, creating the missing properties along the way.
 * Extracted from lodash.set().
 */
export function deepSet<TTarget>(
  object: TTarget,
  path: DeepStringPath<TTarget> | string,
  value: any
) {
  if (!isObject(object)) {
    return object;
  }

  const segments = pathToSegments(path);

  let index = -1;
  const length = segments.length;
  const lastIndex = length - 1;
  let nested = object;

  while (nested != null && ++index < length) {
    const key = String(segments[index]);

    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return object;
    }

    if (index === lastIndex) {
      nested[key] = value;
    } else {
      const objValue = nested[key];
      const newValue = isObject(objValue)
        ? objValue
        : deepSet.isIndex(segments[index + 1])
        ? []
        : {};
      nested[key] = newValue;
    }

    nested = nested[key];
  }
  return object;
}
deepSet.isIndex = value => {
  const type = typeof value;

  return (
    (type == 'number' || (type != 'symbol' && /^(?:0|[1-9]\d*)$/.test(value))) &&
    value > -1 &&
    value % 1 == 0 &&
    value < 9007199254740991
  );
};

/**
 * Get value at a deep property inside object
 * Extracted from lodash.get().
 */
export function deepGet<TTarget extends AnyRecord, TPath extends string>(
  object: TTarget,
  path: ValueAtDeepStringPath<TTarget, TPath> | string
) {
  const segments = pathToSegments(path);

  let index = 0;
  const length = segments.length;

  while (object != null && index < length) {
    object = object[String(path[index++])];
  }
  return index && index == length ? object : undefined;
}
