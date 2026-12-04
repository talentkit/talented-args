import libFs from 'node:fs/promises';
import libOs from 'node:os';
import libPath from 'node:path';

import { ICompiledCommand, ICompiledSchema } from './compile';
import { IInputSpec, inputDisplayName, inputSpellings } from './descriptors';
import { IBinding, IRawValue, convertRaw } from './parse';
import { isPlainObject } from './tools';

/** Store and restore the command and option values submitted or copied from interactive mode. */

/**
 * Saved interactive state: selected command and option values.
 * Option keys use display names such as `--port`. Saved values are raw input values,
 * so they pass through the current converters when restored.
 */
export interface IRemembered {
  /** Last submitted or copied command token. `null` means no command was selected. */
  command?: string | null | undefined;

  /** Values of options shared by all commands. */
  common?: IRememberedValues | undefined;

  /** Saved option values for each command, keyed by command token. */
  commands?: { [command: string]: IRememberedValues } | undefined;
}

/** String or number for a value option, an array for a list, or a boolean for a flag. */
export type IRememberedValue = string | number | boolean | readonly (string | number)[];

export interface IRememberedValues {
  [option: string]: IRememberedValue;
}

/**
 * Custom storage for interactive state.
 * Both methods can return promises. Omit `save()` to provide initial values without saving changes.
 */
export interface IRememberStore {
  /** Load saved or initial values. Return `null` or `undefined` when no values are available. */
  load(): IRemembered | null | undefined | Promise<IRemembered | null | undefined>;

  /** Save the submitted or copied command and values. Optional for a store that only prefills fields. */
  save?(remembered: IRemembered): void | Promise<void>;
}

export function isRememberStore(value: unknown): value is IRememberStore {
  return (
    typeof value === 'object' &&
    value !== null &&
    'load' in value &&
    typeof value.load === 'function' &&
    (!('save' in value) || typeof value.save === 'function')
  );
}

// *********************************************************************************************************************

function isList(value: unknown): value is readonly (string | number)[] {
  return (
    Array.isArray(value) &&
    value.every(item => typeof item === 'string' || typeof item === 'number')
  );
}

function isRememberedValue(value: unknown): value is IRememberedValue {
  return (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    isList(value)
  );
}

function sanitizeValues(loaded: unknown): IRememberedValues {
  const values: IRememberedValues = {};
  if (isPlainObject(loaded)) {
    for (const [name, value] of Object.entries(loaded)) {
      // Exclude __proto__ because assigning it would replace the object's prototype.
      if (name !== '__proto__' && isRememberedValue(value)) {
        values[name] = value;
      }
    }
  }
  return values;
}

/** Validate the structure of loaded state and discard unsupported fields or value types. */
export function sanitizeRemembered(loaded: unknown): IRemembered {
  if (!isPlainObject(loaded)) {
    return {};
  }

  const { command, common, commands } = loaded;
  const result: IRemembered = {};
  if (typeof command === 'string' || command === null) {
    result.command = command;
  }
  if (common !== undefined) {
    result.common = sanitizeValues(common);
  }
  if (isPlainObject(commands)) {
    const sanitized: { [command: string]: IRememberedValues } = {};
    for (const [token, values] of Object.entries(commands)) {
      if (token !== '__proto__') {
        sanitized[token] = sanitizeValues(values);
      }
    }
    result.commands = sanitized;
  }
  return result;
}

// *********************************************************************************************************************

/** Saved values matched to the current commands and input definitions. */
export interface IRecalled {
  /** Initial command, or `undefined` if the saved selection is no longer available. */
  readonly command: ICompiledCommand | null | undefined;

  /** Raw saved values for options shared by all commands. */
  readonly common: ReadonlyMap<IInputSpec, readonly IRawValue[]>;

  /** Raw saved values for each command's options. */
  readonly commands: ReadonlyMap<ICompiledCommand, ReadonlyMap<IInputSpec, readonly IRawValue[]>>;
}

/** Convert a saved value to raw parser values. Return `null` if it is incompatible with the input. */
function rawValuesOf(input: IInputSpec, value: IRememberedValue): IRawValue[] | null {
  if (input.kind === 'flag') {
    return value === true || (value === false && input.negatable) ? [value] : null;
  }
  if (typeof value === 'boolean') {
    return null;
  }
  const items = isList(value) ? value : [value];
  if (!items.length || (!input.multiple && items.length > 1)) {
    return null;
  }
  const texts = items.map(String);
  if (input.choices === null) {
    return texts;
  }
  const kept = texts.filter(raw => convertRaw(input, raw).ok);
  return kept.length ? kept : null;
}

function recallValues(
  inputs: readonly IInputSpec[],
  values: IRememberedValues | undefined
): Map<IInputSpec, readonly IRawValue[]> {
  const recalled = new Map<IInputSpec, readonly IRawValue[]>();
  for (const [name, value] of Object.entries(values ?? {})) {
    // Accept every option name so saved values survive a rename that retains an old alias.
    // Transient inputs ignore saved values, including ones left over from an earlier definition.
    const input = inputs.find(
      candidate => !candidate.transient && inputSpellings(candidate).includes(name)
    );
    const raws = input ? rawValuesOf(input, value) : null;
    if (input && raws) {
      recalled.set(input, raws);
    }
  }
  return recalled;
}

/**
 * Match saved state to the current definition. Ignore removed commands and options,
 * transient inputs, and values with incompatible types or list lengths.
 * Keep values that fail conversion so the editor can show their validation errors.
 */
export function recall(schema: ICompiledSchema, remembered: IRemembered): IRecalled {
  const rootInputs = schema.root.inputs;

  const commands = new Map<ICompiledCommand, ReadonlyMap<IInputSpec, readonly IRawValue[]>>();
  for (const command of schema.commands) {
    const values = remembered.commands?.[command.token];
    if (values) {
      // Store inputs shared with the root among common values, regardless of their command placement.
      const own = command.scope.inputs.filter(input => !rootInputs.includes(input));
      commands.set(command, recallValues(own, values));
    }
  }

  let command: ICompiledCommand | null | undefined = undefined;
  if (remembered.command === null) {
    command = schema.rootRunnable ? null : undefined;
  } else if (remembered.command !== undefined) {
    command = schema.commandsByToken.get(remembered.command);
  }

  return { command, common: recallValues(rootInputs, remembered.common), commands };
}

/** Saved form of an input's raw values. Returns `undefined` when no value was supplied. */
function rememberedValueOf(
  input: IInputSpec,
  raws: readonly IRawValue[]
): IRememberedValue | undefined {
  const last = raws[raws.length - 1];
  if (last === undefined || typeof last === 'boolean') {
    return last;
  }
  const texts = raws.filter((raw): raw is string => typeof raw === 'string');
  return input.multiple ? texts : last;
}

/**
 * Build saved state for a submitted or copied command.
 * Replace common values and the selected command's values so cleared fields stay empty.
 * Preserve other commands' values. Exclude sensitive and transient inputs.
 */
export function rememberRun(
  schema: ICompiledSchema,
  previous: IRemembered,
  binding: IBinding
): IRemembered {
  const common: IRememberedValues = {};
  const own: IRememberedValues = {};
  for (const [input, raws] of binding.given) {
    const value = input.sensitive || input.transient ? undefined : rememberedValueOf(input, raws);
    if (value === undefined) {
      continue;
    }
    const target = schema.root.inputs.includes(input) ? common : own;
    target[inputDisplayName(input)] = value;
  }

  const commands = { ...previous.commands };
  if (binding.command) {
    commands[binding.command.token] = own;
  }
  return { command: binding.command?.token ?? null, common, commands };
}

// *********************************************************************************************************************

/** Normalize a program name for a state directory: `@acme/My Tool` becomes `acme-my-tool`. */
export function fileNameOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._]+/gu, '-')
    .replace(/^[-.]+|-+$/g, '');
}

/**
 * Default path for interactive state.
 * An absolute `XDG_STATE_HOME` overrides the base directory on any platform.
 * Otherwise use `~/.local/state` on Linux, Application Support on macOS, or LocalAppData on Windows.
 */
export function defaultRememberPath(
  name: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform
): string {
  const path = platform === 'win32' ? libPath.win32 : libPath.posix;
  const home = env['HOME'] || libOs.homedir();
  const xdgStateHome = env['XDG_STATE_HOME'];

  let base: string;
  if (xdgStateHome && path.isAbsolute(xdgStateHome)) {
    base = xdgStateHome;
  } else if (platform === 'win32') {
    base = env['LOCALAPPDATA'] || path.join(home, 'AppData', 'Local');
  } else if (platform === 'darwin') {
    base = path.join(home, 'Library', 'Application Support');
  } else {
    base = path.join(home, '.local', 'state');
  }
  return path.join(base, fileNameOf(name), 'interactive.json');
}

/**
 * Store interactive state in a JSON file.
 * Treat missing, unreadable, or invalid files as empty state. Ignore failed writes.
 */
export function createFileStore(path: string): IRememberStore {
  return {
    load: async () => {
      try {
        return sanitizeRemembered(JSON.parse(await libFs.readFile(path, 'utf8')));
      } catch {
        return null;
      }
    },
    save: async remembered => {
      // Write to a sibling temporary file, then rename it to avoid exposing partially written JSON.
      const temporary = `${path}.${process.pid}.tmp`;
      try {
        await libFs.mkdir(libPath.dirname(path), { recursive: true });
        await libFs.writeFile(temporary, JSON.stringify(remembered, null, 2) + '\n', {
          mode: 0o600,
        });
        await libFs.rename(temporary, path);
      } catch {
        await libFs.rm(temporary, { force: true }).catch(() => undefined);
      }
    },
  };
}
