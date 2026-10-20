import libFs from 'node:fs';
import libPath from 'node:path';

import { DefinitionError } from './errors';
import { IRememberStore, isRememberStore } from './remember';
import { IResolvedStyles, IStyleSpec, resolveStyles } from './styling';
import { IUnknownRecord, describeThrown, isPlainObject, quoteList } from './tools';

/** Behavior when a program has commands but no command was supplied. */
export type IMissingCommandPolicy = 'tui' | 'error' | 'none';

export const MISSING_COMMAND_POLICIES: readonly IMissingCommandPolicy[] = ['tui', 'error', 'none'];

export type ILogoPosition = 'right' | 'top' | 'bottom';

export const LOGO_POSITIONS: readonly ILogoPosition[] = ['right', 'top', 'bottom'];

export interface IOptions {
  /**
   * Program name shown in help and interactive mode.
   * Defaults to the name in the application's nearest readable `package.json`.
   */
  name?: string | undefined;

  /**
   * Name of the executable that is called when running this program. If not provided, we determine it automatically
   * (but this might be inaccurate, depending on how your app is structured)
   */
  executable?: string | undefined;

  /**
   * Program description. If not provided, it will be loaded from package.json.
   */
  description?: string | undefined;

  /**
   * Program version. If not provided, it will be loaded from package.json.
   */
  version?: string | undefined;

  /**
   * ASCII or Unicode logo text shown in help and interactive mode.
   * Takes precedence over `logoPath`, including an empty string to hide the logo.
   */
  logo?: string | undefined;

  /**
   * Path to a UTF-8 text file containing an ASCII or Unicode logo.
   * Used when `logo` is not provided.
   */
  logoPath?: string | undefined;

  /**
   * Where to show the logo, relative to the program name, description, and version.
   * Default: `'right'`.
   */
  logoPosition?: ILogoPosition | undefined;

  /**
   * Optionally override default styling. Set null if you want to disable all the defaults.
   * Set null for any particular style to disable that style only.
   */
  styles?: IStyleSpec | null | undefined;

  /**
   * Behavior when the program has commands but the user supplies none.
   *
   * - `'tui'`: open interactive mode when a suitable terminal is available.
   *   Otherwise, print help and exit with code 1. This is the default.
   * - `'error'`: print help and exit with code 1.
   * - `'none'`: return common arguments without a command property.
   *   Use `ta.meta()` to detect this case and decide what your program should do.
   *
   * `--interactive` explicitly requests the editor regardless of this policy.
   */
  missingCommandPolicy?: IMissingCommandPolicy | undefined;

  /**
   * Restore the saved command and option values when interactive mode opens.
   * Save them when the user runs or copies a command. Sensitive values are never saved.
   *
   * - `true`: use the system's default state file, typically
   *   `~/.local/state/<name>/interactive.json` on Linux.
   * - A string: use that file path, resolved from the current working directory.
   * - An object: use its `load()` and optional `save()` methods.
   *   Omit `save()` to prefill values without saving changes.
   * - `false` or omitted: disable remembering.
   */
  remember?: boolean | string | IRememberStore | undefined;
}

export interface INormalizedOptions {
  readonly name: string | undefined;
  readonly executable: string | undefined;
  readonly description: string | undefined;
  readonly version: string | undefined;
  readonly logo: string | undefined;
  readonly logoPath: string | undefined;
  readonly logoPosition: ILogoPosition;
  readonly styles: IResolvedStyles;
  readonly missingCommandPolicy: IMissingCommandPolicy;

  /** Default state file, custom path, or custom store. `null` disables remembering. */
  readonly remember: true | string | IRememberStore | null;
}

/** Removed option names and migration hints for the previous API. */
const REMOVED_OPTIONS: { readonly [key: string]: string } = {
  title: 'it was renamed to "name"',
  logo_path: 'it was renamed to "logoPath"',
  defs: 'args are now defined in the callback, with ta.arg() and ta.flag()',
  commands: 'commands are now defined in the callback, with ta.command()',
  allowNoCommand: `use "missingCommandPolicy: 'none'"`,
  allowRoot: `use "missingCommandPolicy: 'none'"`,
  defaultCommand: `use "missingCommandPolicy: 'none'", and run what you want when no command was given`,
  help: 'the help flag is always -h, --help',
};

function optionalString(options: IUnknownRecord, key: string): string | undefined {
  const value = options[key];
  if (value !== undefined && typeof value !== 'string') {
    throw new DefinitionError(`option "${key}" must be a string`);
  }
  return value;
}

function normalizeRemember(remember: unknown): INormalizedOptions['remember'] {
  if (remember === undefined || remember === false) {
    return null;
  }
  if (
    remember === true ||
    (typeof remember === 'string' && remember) ||
    isRememberStore(remember)
  ) {
    return remember;
  }
  throw new DefinitionError(
    `option "remember" must be true, the path of a file, or an object with "load" and "save" functions`
  );
}

function normalizeMissingCommandPolicy(value: unknown): IMissingCommandPolicy {
  if (value === undefined) {
    return 'tui';
  }
  const policy = MISSING_COMMAND_POLICIES.find(known => known === value);
  if (policy === undefined) {
    throw new DefinitionError(
      `option "missingCommandPolicy" must be ${quoteList(MISSING_COMMAND_POLICIES, 'or')}`
    );
  }
  return policy;
}

function normalizeLogoPosition(value: unknown): ILogoPosition {
  if (value === undefined) {
    return 'right';
  }
  const position = LOGO_POSITIONS.find(known => known === value);
  if (position === undefined) {
    throw new DefinitionError(`option "logoPosition" must be ${quoteList(LOGO_POSITIONS, 'or')}`);
  }
  return position;
}

export function normalizeAndValidateOptions(rawOptions: unknown): INormalizedOptions {
  if (!isPlainObject(rawOptions)) {
    throw new DefinitionError(`options must be given as an object`);
  }

  const known: readonly string[] = [
    'name',
    'executable',
    'description',
    'version',
    'logo',
    'logoPath',
    'logoPosition',
    'styles',
    'missingCommandPolicy',
    'remember',
  ];
  for (const key of Object.keys(rawOptions)) {
    const removedHint = REMOVED_OPTIONS[key];
    if (removedHint) {
      throw new DefinitionError(`option "${key}" is no longer supported: ${removedHint}`);
    }
    if (!known.includes(key)) {
      throw new DefinitionError(
        `unknown option "${key}". These are the supported options: ${known.join(', ')}`
      );
    }
  }

  const { logoPosition, missingCommandPolicy, styles, remember } = rawOptions;
  if (styles !== undefined && styles !== null && !isPlainObject(styles)) {
    throw new DefinitionError(`"styles" must be given as an object lookup of style names`);
  }

  return {
    name: optionalString(rawOptions, 'name'),
    executable: optionalString(rawOptions, 'executable'),
    description: optionalString(rawOptions, 'description'),
    version: optionalString(rawOptions, 'version'),
    logo: optionalString(rawOptions, 'logo'),
    logoPath: optionalString(rawOptions, 'logoPath'),
    logoPosition: normalizeLogoPosition(logoPosition),
    styles: resolveStyles(styles),
    missingCommandPolicy: normalizeMissingCommandPolicy(missingCommandPolicy),
    remember: normalizeRemember(remember),
  };
}

// *********************************************************************************************************************

export interface IAppInfo {
  readonly title: string;
  readonly description: string;
  readonly version: string;

  /** Logo lines with shared indentation, trailing spaces, and surrounding blank lines removed. */
  readonly logo: readonly string[];

  readonly logoPosition: ILogoPosition;
}

interface IPackageInfo {
  name?: string;
  description?: string;
  version?: string;
}

function readPackageInfo(path: string): IPackageInfo | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(libFs.readFileSync(path, 'utf8'));
  } catch {
    // Skip missing, unreadable, or invalid JSON files and search the parent directory.
    return null;
  }
  if (!isPlainObject(parsed)) {
    return null;
  }

  const result: IPackageInfo = {};
  for (const key of ['name', 'description', 'version'] as const) {
    const value = parsed[key];
    if (typeof value === 'string') {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Find the nearest readable `package.json`, starting in the application script's directory.
 * Returns an empty object if no package file is found.
 */
function loadPackageInfoFromDirSync(dir: string): IPackageInfo {
  const info = readPackageInfo(libPath.resolve(dir, './package.json'));
  if (info) {
    return info;
  }

  const parent = libPath.dirname(dir);
  if (parent === dir) {
    // Stop at the filesystem root. Package metadata is optional.
    return {};
  }
  return loadPackageInfoFromDirSync(parent);
}

/** Package name of the application script, or `undefined` if none is found. */
export function getPackageName(mainFilename: string | undefined): string | undefined {
  return mainFilename ? loadPackageInfoFromDirSync(libPath.dirname(mainFilename)).name : undefined;
}

function loadLogo(logoPath: string | undefined): string[] {
  if (logoPath === undefined) {
    return [];
  }

  let content: string;
  try {
    content = libFs.readFileSync(logoPath, 'utf8');
  } catch (err) {
    throw new DefinitionError(`can't read the logo from "${logoPath}": ${describeThrown(err)}`);
  }

  return cleanLogo(content);
}

/** Terminal escape sequences for styling, cursor movement, window titles, and links. */
// eslint-disable-next-line no-control-regex
const ESCAPE_CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g;

/** Nonprinting control characters to remove after stripping escape sequences. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

const TAB_SIZE = 8;

function expandTabs(line: string): string {
  let expanded = '';
  let column = 0;
  for (const char of line) {
    const add = char === '\t' ? ' '.repeat(TAB_SIZE - (column % TAB_SIZE)) : char;
    expanded += add;
    column += char === '\t' ? add.length : 1;
  }
  return expanded;
}

/**
 * Prepare logo text for display. Remove a leading byte order mark and terminal escape codes,
 * expand tabs to spaces, and remove other nonprinting control characters.
 * Trim surrounding blank lines, trailing spaces, and shared indentation.
 */
export function cleanLogo(content: string): string[] {
  const lines = content
    .replace(/^\ufeff/, '')
    .split(/\r\n|\r|\n/)
    .map(line => expandTabs(line.replace(ESCAPE_CODES, '')).replace(CONTROL_CHARS, '').trimEnd());
  while (lines.length && !lines[0]) {
    lines.shift();
  }
  while (lines.length && !lines[lines.length - 1]) {
    lines.pop();
  }
  const indent = Math.min(
    ...lines.filter(line => line !== '').map(line => line.length - line.trimStart().length)
  );
  return indent > 0 && Number.isFinite(indent) ? lines.map(line => line.slice(indent)) : lines;
}

/**
 * Load application display metadata and the logo.
 * Called lazily when help or interactive mode needs them.
 */
export function getAppInfo(
  options: INormalizedOptions,
  mainFilename: string | undefined
): IAppInfo {
  const hasTitle = options.name !== undefined;
  const hasDescription = options.description !== undefined;
  const hasVersion = options.version !== undefined;

  let packageInfo: IPackageInfo = {};
  if (!(hasTitle && hasDescription && hasVersion) && mainFilename) {
    packageInfo = loadPackageInfoFromDirSync(libPath.dirname(mainFilename));
  }

  return {
    title: options.name ?? packageInfo.name ?? '',
    description: options.description ?? packageInfo.description ?? '',
    version: options.version ?? (packageInfo.version ? 'v' + packageInfo.version : ''),
    logo: options.logo !== undefined ? cleanLogo(options.logo) : loadLogo(options.logoPath),
    logoPosition: options.logoPosition,
  };
}
