import {
  IInputSpec,
  IPresence,
  getArgState,
  getCommandState,
  inputDisplayName,
  isMeta,
} from './descriptors';
import { DefinitionError } from './errors';
import { INormalizedOptions } from './options';
import { isPlainObject, quoteList } from './tools';

/** Argument descriptor assigned to one result property. */
export interface IPlacement {
  readonly input: IInputSpec;

  /** Property path relative to the root or command result object. */
  readonly path: readonly string[];

  readonly presence: IPresence;
  readonly defaultValue: unknown;
}

/** Argument placements, groups, and metadata in a root or command result object. */
export interface IScope {
  readonly placements: readonly IPlacement[];

  /** Group paths. Groups exist even when all their optional arguments are omitted. */
  readonly groups: readonly (readonly string[])[];

  /** Property paths for run metadata. */
  readonly metas: readonly (readonly string[])[];

  /** Distinct inputs in definition order. */
  readonly inputs: readonly IInputSpec[];
}

/** Inputs available together: root arguments and the selected command's arguments. */
export interface IActiveScope {
  /** Available inputs, with command inputs first. */
  readonly inputs: readonly IInputSpec[];

  /** Root inputs that are not also placed in the selected command. */
  readonly commonInputs: readonly IInputSpec[];

  /** Command inputs, including those also placed at the root. */
  readonly commandInputs: readonly IInputSpec[];

  readonly byName: ReadonlyMap<string, IInputSpec>;
  readonly byAlias: ReadonlyMap<string, IInputSpec>;

  /** Generated negated flag names without dashes, such as `no-color`. */
  readonly negations: ReadonlyMap<string, IInputSpec>;

  /** Input that accepts positional values, or `null` if none is defined. */
  readonly positional: IInputSpec | null;
}

export interface ICompiledCommand {
  /** Result property containing this command's arguments. */
  readonly key: string;

  /** Command name typed on the command line. */
  readonly token: string;

  readonly summary: string;
  readonly details: string;
  readonly scope: IScope;
  readonly active: IActiveScope;

  /** Input that takes everything after the command token, or `null` if the command parses its arguments. */
  readonly rest: IInputSpec | null;
}

export interface ICompiledSchema {
  readonly root: IScope;
  readonly rootActive: IActiveScope;
  readonly commands: readonly ICompiledCommand[];
  readonly commandsByToken: ReadonlyMap<string, ICompiledCommand>;

  /** Whether the program can return root arguments without selecting a command. */
  readonly rootRunnable: boolean;
}

export function activeScopeOf(
  schema: ICompiledSchema,
  command: ICompiledCommand | null
): IActiveScope {
  return command ? command.active : schema.rootActive;
}

// *********************************************************************************************************************

/**
 * Whether a name can be used for a result property.
 * Reject inherited names such as `toString`, so reading an omitted argument cannot
 * return a property from `Object.prototype`. Also reject `prototype`.
 */
function isUsableKey(key: string): boolean {
  return !(key in Object.prototype) && key !== 'prototype';
}

function describeNode(node: unknown): string {
  if (node === null) {
    return 'null';
  }
  if (Array.isArray(node)) {
    return 'an array';
  }
  if (typeof node === 'function') {
    return 'a function';
  }
  if (typeof node === 'object') {
    return 'an object that is not a plain one';
  }
  return `${typeof node} ${JSON.stringify(node) ?? ''}`.trim();
}

interface IScopeDraft {
  placements: IPlacement[];
  groups: string[][];
  metas: string[][];
}

interface ICommandDraft {
  key: string;
  token: string;
  summary: string;
  details: string;
  shape: { readonly [key: string]: unknown };
}

function walkShape(
  shape: { readonly [key: string]: unknown },
  prefix: readonly string[],
  where: string,
  scope: IScopeDraft,
  commands: ICommandDraft[] | null,
  ancestors: readonly object[]
) {
  if (Object.getOwnPropertySymbols(shape).length) {
    throw new DefinitionError(
      `${
        prefix.length ? `"${prefix.join('.')}"` : 'the definition'
      }${where} has a symbol for a property name. ` + `Args can only be placed under regular names`
    );
  }

  for (const [key, node] of Object.entries(shape)) {
    const path = [...prefix, key];
    const pathLabel = `"${path.join('.')}"${where}`;
    if (!isUsableKey(key)) {
      throw new DefinitionError(
        `${pathLabel} can't be used as a property name, every object already has a "${key}" of its own`
      );
    }

    const argState = getArgState(node);
    if (argState) {
      scope.placements.push({
        input: argState.input,
        path,
        presence: argState.presence,
        defaultValue: argState.defaultValue,
      });
      continue;
    }

    if (isMeta(node)) {
      scope.metas.push(path);
      continue;
    }

    const commandState = getCommandState(node);
    if (commandState) {
      if (!commands || prefix.length) {
        throw new DefinitionError(
          `command "${commandState.token}" is defined at ${pathLabel}. Commands can only be placed at the top level`
        );
      }
      commands.push({ key, ...commandState });
      continue;
    }

    if (isPlainObject(node)) {
      if (ancestors.includes(node)) {
        throw new DefinitionError(`${pathLabel} contains itself`);
      }
      scope.groups.push(path);
      walkShape(node, path, where, scope, null, [...ancestors, node]);
      continue;
    }

    throw new DefinitionError(
      `${pathLabel} must be an arg, a command or a group of args. Got ${describeNode(node)}`
    );
  }
}

function finishScope(draft: IScopeDraft): IScope {
  const inputs: IInputSpec[] = [];
  for (const placement of draft.placements) {
    if (!inputs.includes(placement.input)) {
      inputs.push(placement.input);
    }
  }
  return { placements: draft.placements, groups: draft.groups, metas: draft.metas, inputs };
}

/** Combine root and command inputs, checking for conflicting option names and positional arguments. */
function buildActiveScope(root: IScope, command: IScope | null, where: string): IActiveScope {
  const commandInputs = command ? command.inputs : [];
  const commonInputs = root.inputs.filter(input => !commandInputs.includes(input));
  const inputs = [...commandInputs, ...commonInputs];

  const byName = new Map<string, IInputSpec>();
  const byAlias = new Map<string, IInputSpec>();
  for (const input of inputs) {
    for (const [lookup, spellings, dashes] of [
      [byName, input.names, '--'],
      [byAlias, input.aliases, '-'],
    ] as const) {
      for (const spelling of spellings) {
        if (lookup.has(spelling)) {
          throw new DefinitionError(
            `option "${dashes}${spelling}" is defined more than once ${where}. ` +
              `To have the same option in several places, define it once and reuse the arg`
          );
        }
        lookup.set(spelling, input);
      }
    }
  }

  const negations = new Map<string, IInputSpec>();
  for (const input of inputs) {
    if (!input.negatable) {
      continue;
    }
    for (const name of input.names) {
      const negated = `no-${name}`;
      // Explicit option names take precedence over generated negations, such as an option named no-defer.
      if (!byName.has(negated) && !negations.has(negated) && negated !== 'no-interactive') {
        negations.set(negated, input);
      }
    }
  }

  const positionals = inputs.filter(input => input.positional);
  if (positionals.length > 1) {
    throw new DefinitionError(
      `there is more than one positional arg ${where}: ${quoteList(
        positionals.map(inputDisplayName)
      )}. Only one arg can take the values given without an option name`
    );
  }

  return {
    inputs,
    commonInputs,
    commandInputs,
    byName,
    byAlias,
    negations,
    positional: positionals[0] ?? null,
  };
}

/**
 * Compile the definition for parsing, help, and interactive mode.
 * Throws `DefinitionError` for invalid definitions or conflicting inputs.
 */
export function compileSchema(shape: unknown, options: INormalizedOptions): ICompiledSchema {
  if (!isPlainObject(shape)) {
    throw new DefinitionError(
      `the definition callback must return an object with args and commands. Got ${describeNode(
        shape
      )}`
    );
  }

  const rootDraft: IScopeDraft = { placements: [], groups: [], metas: [] };
  const commandDrafts: ICommandDraft[] = [];
  walkShape(shape, [], '', rootDraft, commandDrafts, [shape]);

  const root = finishScope(rootDraft);
  const rootRest = root.inputs.find(input => input.rest);
  if (rootRest) {
    throw new DefinitionError(
      `${inputDisplayName(
        rootRest
      )} is a ta.rest(), which takes what comes after a command name. Place it in a command`
    );
  }
  const rootActive = buildActiveScope(root, null, 'outside of commands');

  const commands: ICompiledCommand[] = [];
  const commandsByToken = new Map<string, ICompiledCommand>();
  for (const draft of commandDrafts) {
    if (commandsByToken.has(draft.token)) {
      // This also rejects a command descriptor reused under two result properties.
      throw new DefinitionError(`command "${draft.token}" is defined more than once`);
    }

    const where = ` of command "${draft.token}"`;
    const scopeDraft: IScopeDraft = { placements: [], groups: [], metas: [] };
    walkShape(draft.shape, [], where, scopeDraft, null, [draft.shape]);
    const scope = finishScope(scopeDraft);
    const active = buildActiveScope(root, scope, `for command "${draft.token}"`);

    const rest = active.positional?.rest ? active.positional : null;
    // Everything after the command token goes to the rest input, so options of the command
    // itself could never be given. Shared common options still work before the command.
    const unreachable = scope.inputs.filter(
      input => input !== rest && !root.inputs.includes(input)
    );
    if (rest && unreachable.length) {
      throw new DefinitionError(
        `command "${draft.token}" takes everything after its name with ta.rest(), ` +
          `so it can't have options of its own: ${quoteList(unreachable.map(inputDisplayName))}`
      );
    }

    const command: ICompiledCommand = {
      key: draft.key,
      token: draft.token,
      summary: draft.summary,
      details: draft.details,
      scope,
      active,
      rest,
    };
    commands.push(command);
    commandsByToken.set(command.token, command);
  }

  // Programs with commands require a selection unless missingCommandPolicy is none.
  const rootRunnable = !commands.length || options.missingCommandPolicy === 'none';

  return { root, rootActive, commands, commandsByToken, rootRunnable };
}

// *********************************************************************************************************************

/** Combined requirement and display default for an input in the selected command scope. */
export interface IInputPolicy {
  /** At least one active result property requires this input. */
  readonly required: boolean;

  readonly hasDefault: boolean;
  readonly defaultValue: unknown;
}

export function inputPolicy(
  schema: ICompiledSchema,
  command: ICompiledCommand | null,
  input: IInputSpec
): IInputPolicy {
  // Command placements come first so their defaults take precedence in help and the editor.
  const placements = [
    ...(command ? command.scope.placements : []),
    ...schema.root.placements,
  ].filter(placement => placement.input === input);
  const defaulted = placements.find(placement => placement.presence === 'defaulted');
  return {
    required: placements.some(placement => placement.presence === 'required'),
    hasDefault: defaulted !== undefined,
    defaultValue: defaulted?.defaultValue,
  };
}
