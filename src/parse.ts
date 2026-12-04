import { ParseArgsOptionsConfig, parseArgs } from 'node:util';

import { IActiveScope, ICompiledCommand, ICompiledSchema, IScope, activeScopeOf } from './compile';
import { IInputSpec, IMeta, INormalizedChoice, findChoice, inputDisplayName } from './descriptors';
import { DefinitionError, IUsageErrorCode, IUsageIssue, UsageError } from './errors';
import {
  IUnknownRecord,
  describeThrown,
  getOrCreate,
  isPlainObject,
  isThenable,
  quoteList,
} from './tools';

/** Unconverted input value: a string for a value option, or a boolean for a flag. */
export type IRawValue = string | boolean;

/**
 * Selected command and raw values grouped by input.
 * Values have not been converted, and required arguments have not been checked.
 * Interactive mode uses this binding to prefill its fields.
 */
export interface IBinding {
  /** Selected command, or `null` when none has been selected. */
  readonly command: ICompiledCommand | null;

  /** Raw values for each input, in occurrence order. */
  readonly given: ReadonlyMap<IInputSpec, readonly IRawValue[]>;
}

export type IBindOutcome =
  | { readonly kind: 'help'; readonly command: ICompiledCommand | null }
  | {
      readonly kind: 'bound';
      readonly binding: IBinding;

      /** No command was supplied, but the program requires one. */
      readonly needsCommand: boolean;

      /** `true` for `--interactive`, `false` for `--no-interactive`, or `null` when neither was supplied. */
      readonly interactive: boolean | null;
    };

/** Usage issue linked to an input, allowing the editor to highlight the corresponding field. */
export interface IInputIssue extends IUsageIssue {
  readonly input: IInputSpec | null;
}

type IIssueList = readonly [IInputIssue, ...IInputIssue[]];

function issue(
  code: IUsageErrorCode,
  message: string,
  input: IInputSpec | null = null
): IInputIssue {
  return { code, message, option: input ? inputDisplayName(input) : null, input };
}

function hasIssues(issues: readonly IInputIssue[]): issues is IIssueList {
  return issues.length > 0;
}

// *********************************************************************************************************************

type IBuiltin = 'help' | 'interactive' | 'no-interactive';

type IOptionTarget =
  | { readonly kind: 'builtin'; readonly builtin: IBuiltin }
  | { readonly kind: 'input'; readonly input: IInputSpec; readonly negated: boolean };

/** Node parser configuration and mappings between parser option names and library inputs. */
interface ILexicon {
  /** Configuration for strict validation of normalized arguments. */
  readonly config: ParseArgsOptionsConfig;

  /**
   * Configuration for tokenizing what the user typed. Options with a preset are read as
   * booleans here, so Node does not take the next argument as their value; the binder decides.
   */
  readonly lexConfig: ParseArgsOptionsConfig;

  /** Library input or built-in action associated with each configured parser option. */
  readonly targets: ReadonlyMap<string, IOptionTarget>;

  /** Parser option name used to serialize each input. */
  readonly keys: ReadonlyMap<IInputSpec, string>;
}

/**
 * Prefix for synthetic option names used to register additional short aliases.
 * Node's parser supports one short alias per option, so each alias needs a separate entry.
 */
const ALIAS_KEY_PREFIX = '\u0001';

const LEXICONS = new WeakMap<IActiveScope, ILexicon>();

function lexiconOf(active: IActiveScope): ILexicon {
  let lexicon = LEXICONS.get(active);
  if (lexicon) {
    return lexicon;
  }

  // Use a null prototype so names such as constructor cannot collide with inherited properties.
  const config: ParseArgsOptionsConfig = Object.create(null);
  const targets = new Map<string, IOptionTarget>();
  const keys = new Map<IInputSpec, string>();

  config['help'] = { type: 'boolean', short: 'h', multiple: true };
  config['interactive'] = { type: 'boolean', multiple: true };
  config['no-interactive'] = { type: 'boolean', multiple: true };
  for (const builtin of ['help', 'interactive', 'no-interactive'] as const) {
    targets.set(builtin, { kind: 'builtin', builtin });
  }

  for (const input of active.inputs) {
    const type = input.kind === 'flag' ? 'boolean' : 'string';
    const target: IOptionTarget = { kind: 'input', input, negated: false };
    for (const name of input.names) {
      config[name] = { type, multiple: true };
      targets.set(name, target);
    }
    for (const alias of input.aliases) {
      const key = ALIAS_KEY_PREFIX + alias;
      config[key] = { type, short: alias, multiple: true };
      targets.set(key, target);
    }
    keys.set(input, input.names[0] ?? ALIAS_KEY_PREFIX + (input.aliases[0] ?? ''));
  }

  for (const [negatedName, input] of active.negations) {
    config[negatedName] = { type: 'boolean', multiple: true };
    targets.set(negatedName, { kind: 'input', input, negated: true });
  }

  const lexConfig: ParseArgsOptionsConfig = Object.create(null);
  for (const [key, option] of Object.entries(config)) {
    const target = targets.get(key);
    const hasPreset = target?.kind === 'input' && target.input.preset !== null;
    lexConfig[key] = hasPreset ? { ...option, type: 'boolean' } : option;
  }

  lexicon = { config, lexConfig, targets, keys };
  LEXICONS.set(active, lexicon);
  return lexicon;
}

interface ILexOption {
  readonly kind: 'option';
  readonly name: string;

  /** Index in the original argument array. A short option cluster such as `-abc` yields several tokens. */
  readonly index: number;

  readonly value: string | undefined;
  readonly inlineValue: boolean;
}

interface ILexPositional {
  readonly kind: 'positional';
  readonly index: number;
  readonly value: string;
}

interface ILexTerminator {
  readonly kind: 'option-terminator';
  readonly index: number;
}

type ILexToken = ILexOption | ILexPositional | ILexTerminator;

/** Tokenize arguments without strict validation. Unknown options have no associated value. */
function lex(args: readonly string[], lexicon: ILexicon): ILexToken[] {
  const { tokens } = parseArgs({
    args: [...args],
    options: lexicon.lexConfig,
    strict: false,
    allowPositionals: true,
    tokens: true,
  });

  return (tokens ?? []).map((token): ILexToken => {
    switch (token.kind) {
      case 'option':
        return {
          kind: 'option',
          name: token.name,
          index: token.index,
          value: token.value,
          inlineValue: token.inlineValue === true,
        };
      case 'positional':
        return { kind: 'positional', index: token.index, value: token.value };
      case 'option-terminator':
        return { kind: 'option-terminator', index: token.index };
    }
  });
}

/** Bare negative number, such as `-1`, `-1.5`, or `-1e3`, treated as a value rather than an option. */
const NEGATIVE_NUMBER_PATTERN = /^-(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

function isNegativeNumber(text: string | undefined): text is string {
  return text !== undefined && NEGATIVE_NUMBER_PATTERN.test(text);
}

/** Whether a separate value resembles an option and should be reported as a missing value. */
function looksLikeOption(value: string): boolean {
  return value.length > 1 && value.startsWith('-') && !isNegativeNumber(value);
}

// *********************************************************************************************************************

interface ICommandScan {
  /** First bare value that may identify the command. */
  readonly candidate: ILexPositional | null;

  /** Unknown options before the candidate. The candidate may be a value belonging to one of them. */
  readonly unknownBefore: readonly string[];
}

/**
 * Normalize parser tokens for command and help detection.
 * Treat bare negative numbers as values. After an unknown option, skip remaining tokens
 * from the same argument because they may belong to an attached value.
 */
function* meaningfulTokens(
  tokens: readonly ILexToken[],
  args: readonly string[],
  lexicon: ILexicon
): Generator<
  | { readonly kind: 'value'; readonly index: number; readonly value: string }
  | { readonly kind: 'unknown'; readonly source: string }
  | { readonly kind: 'option'; readonly token: ILexOption; readonly target: IOptionTarget }
> {
  const settledIndexes = new Set<number>();
  for (const token of tokens) {
    if (token.kind === 'option-terminator') {
      // Stop scanning for commands or help at --; the remaining arguments are positional values.
      return;
    }
    if (token.kind === 'positional') {
      yield { kind: 'value', index: token.index, value: token.value };
      continue;
    }
    if (settledIndexes.has(token.index)) {
      continue;
    }

    const source = args[token.index] ?? '';
    const target = lexicon.targets.get(token.name);
    if (isNegativeNumber(source)) {
      settledIndexes.add(token.index);
      yield { kind: 'value', index: token.index, value: source };
    } else if (!target) {
      settledIndexes.add(token.index);
      yield { kind: 'unknown', source };
    } else {
      yield { kind: 'option', token, target };
    }
  }
}

/**
 * Whether the value at `index` belongs to the option with a preset at `presetIndex`.
 * It has to come right after the option, and can't be a command name.
 */
function takesPresetValue(
  schema: ICompiledSchema,
  presetIndex: number,
  index: number,
  value: string
): boolean {
  return presetIndex >= 0 && index === presetIndex + 1 && !schema.commandsByToken.has(value);
}

/**
 * Find a command candidate using only root options.
 * Skip root option values so they cannot be mistaken for a command name.
 */
function scanForCommand(schema: ICompiledSchema, args: readonly string[]): ICommandScan {
  const lexicon = lexiconOf(schema.rootActive);

  let greedy = false;
  /** Index of an option with a preset given without a value, which may take the next value. */
  let presetIndex = -1;
  const unknownBefore: string[] = [];
  for (const item of meaningfulTokens(lex(args, lexicon), args, lexicon)) {
    if (item.kind === 'value') {
      if (takesPresetValue(schema, presetIndex, item.index, item.value)) {
        presetIndex = -1;
        continue;
      }
      if (!greedy) {
        return {
          candidate: { kind: 'positional', index: item.index, value: item.value },
          unknownBefore,
        };
      }
    } else if (item.kind === 'unknown') {
      greedy = false;
      if (!unknownBefore.includes(item.source)) {
        unknownBefore.push(item.source);
      }
    } else {
      greedy =
        item.target.kind === 'input' && item.target.input.greedy && item.token.value !== undefined;
      presetIndex =
        item.target.kind === 'input' &&
        item.target.input.preset !== null &&
        item.token.value === undefined
          ? item.token.index
          : -1;
      continue;
    }
    presetIndex = -1;
  }
  return { candidate: null, unknownBefore };
}

/**
 * Check for a help request using the selected scope's option definitions.
 * For example, `-Hhost` is an attached value if `-H` takes a value.
 * Otherwise it is a short option cluster that may contain `-h`.
 */
function asksForHelp(active: IActiveScope, args: readonly string[]): boolean {
  const lexicon = lexiconOf(active);
  for (const item of meaningfulTokens(lex(args, lexicon), args, lexicon)) {
    if (
      item.kind === 'option' &&
      item.target.kind === 'builtin' &&
      item.target.builtin === 'help'
    ) {
      return true;
    }
  }
  return false;
}

/** Build usage issues for an unknown command candidate and any preceding unknown options. */
function unknownCommandIssues(
  schema: ICompiledSchema,
  given: string,
  unknownBefore: readonly string[]
): [IInputIssue, ...IInputIssue[]] {
  const [firstUnknown, ...otherUnknown] = unknownBefore;
  if (firstUnknown === undefined) {
    return [
      issue(
        'unknown_command',
        `Unknown command "${given}". Available commands are ${quoteList(
          schema.commands.map(command => command.token)
        )}`
      ),
    ];
  }

  // A command candidate after an unknown option may be that option's value; explain the option first.
  const explain = (source: string): IInputIssue => {
    const spelling = source.split('=')[0] ?? source;
    const owners = schema.commands
      .filter(({ active }) =>
        active.commandInputs.some(
          input =>
            // A rest input is never given by its name, so it is no use to point at its command.
            (!input.rest && input.names.some(name => `--${name}` === spelling)) ||
            input.aliases.some(alias => `-${alias}` === spelling)
        )
      )
      .map(command => command.token);
    return issue(
      'unknown_option',
      owners.length
        ? `Unknown option "${source}". It comes with the command ${quoteList(
            owners,
            'or'
          )}, which has to be given before it`
        : `Unknown option "${source}"`
    );
  };
  return [explain(firstUnknown), ...otherUnknown.map(explain)];
}

// *********************************************************************************************************************

interface IOccurrence {
  readonly raw: IRawValue;

  /** Value supplied without an option name. */
  readonly bare: boolean;
}

/**
 * Identify Node parser errors by their code and message.
 * Errors from another JavaScript realm, such as a test runner, may fail `instanceof Error`.
 */
function isParseArgsError(err: unknown): err is { code: string; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof err.code === 'string' &&
    err.code.startsWith('ERR_PARSE_ARGS_') &&
    'message' in err &&
    typeof err.message === 'string'
  );
}

const NATIVE_ERROR_CODES: { readonly [code: string]: IUsageErrorCode } = {
  ERR_PARSE_ARGS_UNKNOWN_OPTION: 'unknown_option',
  ERR_PARSE_ARGS_INVALID_OPTION_VALUE: 'missing_value',
  ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL: 'unexpected_argument',
};

/**
 * Bind raw values to inputs in the selected scope.
 * Handle greedy lists, negative numbers, positional values, and the command token.
 * Rewrite option values as inline assignments, then validate with Node's strict parser.
 */
function bindScope(
  schema: ICompiledSchema,
  command: ICompiledCommand | null,
  commandIndex: number,
  args: readonly string[]
): { binding: IBinding; interactive: boolean | null } {
  const active = activeScopeOf(schema, command);
  const lexicon = lexiconOf(active);
  const tokens = lex(args, lexicon);

  const issues: IInputIssue[] = [];
  /** Issues for command options supplied before the command token. */
  const earlyIssues: IInputIssue[] = [];
  const occurrences = new Map<IInputSpec, IOccurrence[]>();
  /** Normalized option tokens for strict parsing. */
  const canonical: string[] = [];
  /** Positional values to place after `--` for strict parsing. */
  const bare: string[] = [];

  let interactive: boolean | null = null;
  let greedy: IInputSpec | null = null;
  /** Option with a preset that was given without a value. The next value may still be its own. */
  let pendingPreset: { readonly input: IInputSpec; readonly index: number } | null = null;
  let afterTerminator = false;
  let sawCommandToken = false;
  const handledIndexes = new Set<number>();

  const keyOf = (input: IInputSpec) => lexicon.keys.get(input) ?? '';

  const addOccurrence = (input: IInputSpec, raw: IRawValue, isBare: boolean) => {
    getOrCreate(occurrences, input, () => []).push({ raw, bare: isBare });
  };

  const addValue = (input: IInputSpec, value: string) => {
    canonical.push(`--${keyOf(input)}=${value}`);
    addOccurrence(input, value, false);
  };

  /** Give the pending preset option the value at `index`, if it is its value. */
  const takePresetValue = (index: number, value: string): boolean => {
    if (
      !pendingPreset ||
      afterTerminator ||
      index === commandIndex ||
      !takesPresetValue(schema, pendingPreset.index, index, value)
    ) {
      return false;
    }
    addValue(pendingPreset.input, value);
    pendingPreset = null;
    return true;
  };

  /** Settle a pending preset option without a value of its own. */
  const settlePreset = () => {
    if (pendingPreset && pendingPreset.input.preset !== null) {
      addValue(pendingPreset.input, pendingPreset.input.preset);
    }
    pendingPreset = null;
  };

  const addBareValue = (value: string) => {
    if (greedy && !afterTerminator) {
      // Continue collecting values for a greedy list until an option or -- terminates it.
      addOccurrence(greedy, value, false);
      canonical.push(`--${keyOf(greedy)}=${value}`);
      return;
    }

    bare.push(value);
    if (active.positional) {
      addOccurrence(active.positional, value, true);
    } else {
      issues.push(issue('unexpected_argument', `Unexpected argument "${value}"`));
    }
  };

  for (const token of tokens) {
    if (token.kind === 'option-terminator') {
      settlePreset();
      afterTerminator = true;
      greedy = null;
      continue;
    }

    if (token.kind === 'positional') {
      if (takePresetValue(token.index, token.value)) {
        continue;
      }
      settlePreset();
      if (token.index === commandIndex && !afterTerminator) {
        sawCommandToken = true;
      } else {
        addBareValue(token.value);
      }
      continue;
    }

    if (handledIndexes.has(token.index)) {
      // Skip remaining tokens from an argument that has already been handled.
      continue;
    }

    const source = args[token.index] ?? '';
    if (isNegativeNumber(source)) {
      // Treat negative numbers as values even when Node tokenizes them as short option clusters.
      handledIndexes.add(token.index);
      if (!takePresetValue(token.index, source)) {
        settlePreset();
        addBareValue(source);
      }
      continue;
    }

    settlePreset();
    const target = lexicon.targets.get(token.name);
    if (!target) {
      handledIndexes.add(token.index);
      greedy = null;
      canonical.push(source);
      issues.push(issue('unknown_option', `Unknown option "${source}"`));
      continue;
    }

    greedy = null;

    if (target.kind === 'builtin') {
      if (token.value !== undefined) {
        canonical.push(`--${target.builtin}=${token.value}`);
        issues.push(
          issue('unexpected_value', `Option "--${target.builtin}" does not take a value`)
        );
      } else if (target.builtin === 'interactive') {
        // --no-interactive takes precedence over --interactive regardless of argument order.
        interactive = interactive ?? true;
      } else if (target.builtin === 'no-interactive') {
        interactive = false;
      }
      continue;
    }

    const { input, negated } = target;
    const name = inputDisplayName(input);

    if (command && token.index < commandIndex && !schema.root.inputs.includes(input)) {
      // Require command-specific options to follow the command token, including aliases and inline values.
      earlyIssues.push(
        issue(
          'unknown_option',
          `Option "${name}" comes with the command "${command.token}", and has to be given after it`,
          input
        )
      );
    }

    if (input.kind === 'flag') {
      if (token.value !== undefined) {
        canonical.push(`--${token.name}=${token.value}`);
        issues.push(issue('unexpected_value', `Option "${name}" does not take a value`, input));
      } else {
        canonical.push(`--${token.name}`);
        addOccurrence(input, !negated, false);
      }
      continue;
    }

    if (token.value === undefined && input.preset !== null) {
      // The next argument decides whether this option gets the preset or a value of its own.
      pendingPreset = { input, index: token.index };
    } else if (token.value === undefined) {
      canonical.push(`--${keyOf(input)}`);
      issues.push(issue('missing_value', `Option "${name}" needs a value`, input));
    } else if (!token.inlineValue && looksLikeOption(token.value)) {
      canonical.push(`--${keyOf(input)}`, token.value);
      // Avoid repeating a sensitive value in the suggested inline assignment.
      const example = input.sensitive ? '<value>' : token.value;
      issues.push(
        issue(
          'missing_value',
          `Option "${name}" needs a value. To give it a value that starts with a dash, write it as "${name}=${example}"`,
          input
        )
      );
    } else {
      canonical.push(`--${keyOf(input)}=${token.value}`);
      addOccurrence(input, token.value, false);
      if (input.greedy) {
        greedy = input;
      }
    }
  }
  settlePreset();

  if (commandIndex >= 0 && !sawCommandToken) {
    // Report ambiguity when an option consumes the command token as its value.
    const given = args[commandIndex] ?? '';
    issues.push(
      issue(
        'unknown_command',
        `Can't tell if "${given}" is the command or a value of the option before it. Put the command first`
      )
    );
  } else {
    issues.unshift(...earlyIssues);
  }

  for (const [input, list] of occurrences) {
    if (input.multiple || list.length <= 1) {
      continue;
    }
    const name = inputDisplayName(input);
    const extraBare = list.filter(occurrence => occurrence.bare).slice(list[0]?.bare ? 1 : 0);
    if (extraBare.length) {
      const shown = input.sensitive ? '' : ` "${String(extraBare[0]?.raw)}"`;
      issues.push(
        issue(
          'unexpected_argument',
          `Unexpected argument${shown}. "${name}" takes a single value`,
          input
        )
      );
    } else {
      issues.push(issue('duplicate_option', `Option "${name}" was given more than once`, input));
    }
  }

  // Validate normalized options with inline values and positional values after --.
  // This removes token ambiguity before invoking Node's strict parser.
  try {
    parseArgs({
      args: bare.length ? [...canonical, '--', ...bare] : canonical,
      options: lexicon.config,
      strict: true,
      allowPositionals: active.positional !== null,
    });
  } catch (err) {
    if (!isParseArgsError(err)) {
      throw err;
    }
    if (!hasIssues(issues)) {
      // Use the native error when no more specific library issue was recorded.
      throw new UsageError([
        issue(NATIVE_ERROR_CODES[err.code] ?? 'unknown_option', err.message.split('\n')[0] ?? ''),
      ]);
    }
  }

  if (hasIssues(issues)) {
    throw new UsageError(issues);
  }

  const given = new Map<IInputSpec, readonly IRawValue[]>();
  for (const [input, list] of occurrences) {
    given.set(
      input,
      list.map(occurrence => occurrence.raw)
    );
  }
  return { binding: { command, given }, interactive };
}

/** Help option spellings that still show help right after a command with a rest input. */
const HELP_SPELLINGS: readonly string[] = ['-h', '--help'];

/**
 * Identify the command and bind raw input values without conversion.
 * Throws `UsageError` for invalid command line syntax.
 */
export function bindTokens(schema: ICompiledSchema, given: readonly string[]): IBindOutcome {
  const { candidate, unknownBefore } = scanForCommand(schema, given);
  const explicit = candidate ? schema.commandsByToken.get(candidate.value) ?? null : null;

  let args = given;
  if (explicit?.rest && candidate) {
    const after = candidate.index + 1;
    if (HELP_SPELLINGS.includes(given[after] ?? '')) {
      return { kind: 'help', command: explicit };
    }
    // Everything after the command token goes to its rest input, as if it came after --.
    args = [...given.slice(0, after), '--', ...given.slice(after)];
  }

  if (asksForHelp(activeScopeOf(schema, explicit), args)) {
    // Return help requests before validating the remaining arguments.
    return { kind: 'help', command: explicit };
  }

  let command: ICompiledCommand | null = null;
  let commandIndex = -1;
  let needsCommand = false;

  if (explicit && candidate) {
    command = explicit;
    commandIndex = candidate.index;
  } else if (!schema.rootRunnable) {
    if (candidate) {
      throw new UsageError(unknownCommandIssues(schema, candidate.value, unknownBefore));
    }
    needsCommand = true;
  } else if (candidate && schema.commands.length && !schema.rootActive.positional) {
    // Without a root positional input, an unrecognized bare value must be an unknown command.
    throw new UsageError(unknownCommandIssues(schema, candidate.value, unknownBefore));
  }

  const { binding, interactive } = bindScope(schema, command, commandIndex, args);
  return { kind: 'bound', binding, needsCommand, interactive };
}

/**
 * Bind arguments to an already selected command, or to the root scope.
 * The argument array excludes the command token. Used for editor submissions.
 */
export function bindTarget(
  schema: ICompiledSchema,
  command: ICompiledCommand | null,
  args: readonly string[]
): IBinding {
  return bindScope(schema, command, -1, args).binding;
}

// *********************************************************************************************************************

export type IConvertOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string };

/** Choice lists up to this size are listed in full in usage errors. */
const MAX_INLINE_CHOICE_ERRORS = 10;
const MAX_CHOICE_SUGGESTIONS = 5;

/** Optimal string alignment (Damerau-Levenshtein) edit distance for typo suggestions. */
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) {
    return n;
  }
  if (!n) {
    return m;
  }

  let prev2 = new Array<number>(n + 1).fill(0);
  let prev1 = Array.from({ length: n + 1 }, (_, j) => j);
  let curr = new Array<number>(n + 1).fill(0);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      let best = Math.min((prev1[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev1[j - 1] ?? 0) + cost);
      if (
        i > 1 &&
        j > 1 &&
        a.charAt(i - 1) === b.charAt(j - 2) &&
        a.charAt(i - 2) === b.charAt(j - 1)
      ) {
        best = Math.min(best, (prev2[j - 2] ?? 0) + 1);
      }
      curr[j] = best;
    }
    const swap = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = swap;
  }
  return prev1[n] ?? 0;
}

function matchChoice(query: string, candidate: string): [tier: number, score: number] | null {
  if (candidate.startsWith(query) || (candidate.length >= 2 && query.startsWith(candidate))) {
    return [0, Math.abs(candidate.length - query.length)];
  }
  if (query.length >= 2 && candidate.includes(query)) {
    return [1, candidate.length - query.length];
  }
  const maxDistance = Math.max(
    1,
    Math.min(3, Math.floor(Math.max(query.length, candidate.length) * 0.4))
  );
  if (Math.abs(candidate.length - query.length) <= maxDistance) {
    const distance = editDistance(query, candidate);
    if (distance <= maxDistance) {
      return [2, distance];
    }
  }
  return null;
}

/** Find the closest allowed choice values for an invalid input in a long choice list. */
function closestChoices(choices: readonly INormalizedChoice[], raw: string): string[] {
  const query = raw.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const ranked: { raw: string; tier: number; score: number }[] = [];
  for (const choice of choices) {
    const match = matchChoice(query, choice.raw.toLowerCase());
    if (match) {
      ranked.push({ raw: choice.raw, tier: match[0], score: match[1] });
    }
  }
  ranked.sort((a, b) => a.tier - b.tier || a.score - b.score);
  return ranked.slice(0, MAX_CHOICE_SUGGESTIONS).map(entry => entry.raw);
}

function invalidChoiceReason(
  input: IInputSpec,
  choices: readonly INormalizedChoice[],
  raw: string
): string {
  const subject = input.sensitive ? 'the value' : `"${raw}"`;
  if (choices.length === 1) {
    return `${subject} is not allowed. Must be "${choices[0]?.raw ?? ''}"`;
  }
  if (choices.length <= MAX_INLINE_CHOICE_ERRORS) {
    return `${subject} is not allowed. Must be one of ${quoteList(
      choices.map(choice => choice.raw),
      'or'
    )}`;
  }
  if (!input.sensitive) {
    const matches = closestChoices(choices, raw);
    if (matches.length) {
      return `${subject} is not allowed. Did you mean ${quoteList(matches, 'or')}?`;
    }
  }
  return `${subject} is not allowed (choose from ${choices.length} allowed values)`;
}

/**
 * Convert one raw string using an input's converter.
 * Shared by command line parsing and interactive validation.
 */
export function convertRaw(input: IInputSpec, raw: string): IConvertOutcome {
  let value: unknown;
  try {
    value = input.convert(raw);
    if (isThenable(value)) {
      // Handle rejection of an unsupported promise so it cannot become an unhandled rejection.
      value.then(undefined, () => undefined);
      throw new DefinitionError(
        `converter of ${inputDisplayName(
          input
        )} returned a promise. Converters have to return the value right away`
      );
    }
  } catch (err) {
    if (err instanceof DefinitionError) {
      throw err;
    }
    if (input.choices !== null) {
      return { ok: false, reason: invalidChoiceReason(input, input.choices, raw) };
    }
    // Suppress converter error messages for sensitive inputs because they may quote the value.
    const reason = input.sensitive ? '' : describeThrown(err);
    return { ok: false, reason: reason || 'the value was not accepted' };
  }
  if (input.choices !== null) {
    const matched = findChoice(input.choices, value);
    return matched
      ? { ok: true, value: matched.value }
      : { ok: false, reason: invalidChoiceReason(input, input.choices, raw) };
  }
  if (typeof value === 'number' && Number.isNaN(value)) {
    return {
      ok: false,
      reason: input.sensitive ? 'the value is not a number' : `"${raw}" is not a number`,
    };
  }
  return { ok: true, value };
}

function convertGiven(input: IInputSpec, raws: readonly IRawValue[]): IConvertOutcome {
  const values: unknown[] = [];
  for (const raw of raws) {
    if (typeof raw === 'boolean') {
      values.push(raw);
      continue;
    }
    const outcome = convertRaw(input, raw);
    if (!outcome.ok) {
      return outcome;
    }
    values.push(outcome.value);
  }
  return { ok: true, value: input.multiple ? values : values[values.length - 1] };
}

function setAtPath(target: IUnknownRecord, path: readonly string[], value: unknown) {
  let current = target;
  path.forEach((key, index) => {
    if (index === path.length - 1) {
      current[key] = value;
      return;
    }
    const existing = current[key];
    if (isPlainObject(existing)) {
      current = existing;
    } else {
      const created: IUnknownRecord = {};
      current[key] = created;
      current = created;
    }
  });
}

function materializeScope(
  scope: IScope,
  values: ReadonlyMap<IInputSpec, unknown>,
  issues: IInputIssue[],
  meta: IMeta
): IUnknownRecord {
  const result: IUnknownRecord = {};
  for (const path of scope.groups) {
    setAtPath(result, path, {});
  }
  for (const path of scope.metas) {
    // Create a separate mutable metadata object for each result property.
    setAtPath(result, path, { ...meta });
  }

  for (const placement of scope.placements) {
    const { input } = placement;
    if (values.has(input)) {
      // Check map membership so false, 0, and an empty string count as supplied values.
      setAtPath(result, placement.path, values.get(input));
    } else if (placement.presence === 'defaulted') {
      const { defaultValue } = placement;
      setAtPath(
        result,
        placement.path,
        Array.isArray(defaultValue) ? [...defaultValue] : defaultValue
      );
    } else if (placement.presence === 'required') {
      const name = inputDisplayName(input);
      if (
        !issues.some(existing => existing.input === input && existing.code === 'missing_required')
      ) {
        issues.push(
          issue(
            'missing_required',
            input.rest
              ? `Missing "${name.replace(/^-+/, '')}", given after the command`
              : `Missing required option "${name}"`,
            input
          )
        );
      }
    }
  }
  return result;
}

export type IResolveOutcome =
  | { readonly ok: true; readonly args: IUnknownRecord }
  | { readonly ok: false; readonly issues: IIssueList };

/**
 * Convert bound values and build the result object.
 * Apply defaults, create groups and metadata, and check required arguments.
 * Place the selected command's arguments under its result property.
 * @param interactive Whether the values were assembled in interactive mode, as reported by metadata.
 */
export function resolveBinding(
  schema: ICompiledSchema,
  binding: IBinding,
  interactive = false
): IResolveOutcome {
  const issues: IInputIssue[] = [];
  const values = new Map<IInputSpec, unknown>();

  for (const [input, raws] of binding.given) {
    if (!raws.length) {
      continue;
    }
    const outcome = convertGiven(input, raws);
    if (outcome.ok) {
      values.set(input, outcome.value);
    } else {
      issues.push(
        issue(
          'invalid_value',
          `Invalid value for "${inputDisplayName(input)}": ${outcome.reason}`,
          input
        )
      );
      // Record invalid inputs as supplied so they are not also reported as missing.
      values.set(input, undefined);
    }
  }

  const meta: IMeta = { command: binding.command?.token ?? null, interactive };
  const args = materializeScope(schema.root, values, issues, meta);
  if (binding.command) {
    args[binding.command.key] = materializeScope(binding.command.scope, values, issues, meta);
  }

  return hasIssues(issues) ? { ok: false, issues } : { ok: true, args };
}
