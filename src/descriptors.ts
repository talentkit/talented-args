import { DefinitionError } from './errors';
import { ISimplify, getOrCreate, isPlainObject } from './tools';

/** An option name as typed on the command line, such as `-p` or `--port`. */
export type IOptionName = `-${string}`;

/**
 * One or more names for the same option.
 * Messages use the first long name, or the first short alias if there is no long name.
 */
export type IOptionNames = IOptionName | readonly [IOptionName, ...IOptionName[]];

/**
 * Convert a string from the command line into the value your program receives.
 * The function must return synchronously. Throw an error to reject the value.
 * The error message is shown to the user unless the argument is sensitive.
 */
export type IConverter<TValue> = (value: string) => TValue;

export interface IMultipleOptions {
  /**
   * Accept several values after one option name, such as `--ids a b c`.
   * Stops at the next option. Defaults to `false`, so each value needs its own option name:
   * `--ids a --ids b`. Positional lists accept several bare values either way.
   */
  greedy?: boolean;
}

export interface ICommandDescription {
  /** Short description shown in the command list. */
  summary: string;

  /** Longer description shown in command help instead of `summary`. */
  details?: string;
}

/** Primitive value accepted by `.choices()`. */
export type IChoicePrimitive = string | number;

/** Choice entry with an optional description and group heading for help and interactive picking. */
export interface IChoice<TValue extends IChoicePrimitive = string> {
  /** Value typed on the command line and returned in the parsed result. */
  readonly value: TValue;

  /** Short explanation shown in the interactive picker and help. */
  readonly description?: string | undefined;

  /** Group heading under which this choice appears, such as a category name. */
  readonly group?: string | undefined;
}

/** One allowed value passed to `.choices()`: a primitive value or a detailed choice object. */
export type IChoiceInput<TValue extends IChoicePrimitive = string> = TValue | IChoice<TValue>;

/** Extract the parsed value type from a choice input type. */
export type IChoiceValue<TChoice> = TChoice extends IChoice<infer TValue>
  ? TValue
  : TChoice extends IChoicePrimitive
  ? TChoice
  : never;

/** Normalized choice stored on an input specification. */
export interface INormalizedChoice {
  readonly value: IChoicePrimitive;

  /** Canonical string form used for CLI tokens, help, and display. */
  readonly raw: string;

  /** Short description, or empty string if none was given. */
  readonly description: string;

  /** Group name, or `null` when ungrouped. */
  readonly group: string | null;
}

/** Choices sharing a group heading, in first-seen group order. */
export interface IChoiceGroup {
  readonly group: string | null;
  readonly choices: readonly INormalizedChoice[];
}

// *********************************************************************************************************************

export type IValueType = 'string' | 'number' | 'custom';

/**
 * Input definition created by a `ta.arg()` or `ta.flag()` call.
 * Multiple result properties can read the same input. Sharing uses object identity.
 */
export interface IInputSpec {
  readonly kind: 'value' | 'flag';

  /** Long option names without `--`. */
  readonly names: readonly string[];

  /** Single character aliases without `-`. */
  readonly aliases: readonly string[];

  readonly description: string;
  readonly convert: IConverter<unknown>;
  readonly valueType: IValueType;

  /** Label shown in help instead of the value type. */
  readonly label: string | null;

  readonly multiple: boolean;
  readonly greedy: boolean;

  /** Accept values without an option name. */
  readonly positional: boolean;

  /** Mask the value in displays and diagnostics, and exclude it from saved state. */
  readonly sensitive: boolean;

  /** Exclude the value from saved state, and never restore it, without masking it. */
  readonly transient: boolean;

  /** Accept `--no-<name>` to set a flag to `false`. */
  readonly negatable: boolean;

  /** Created by `ta.rest()`: take every token after the command token as a value, without parsing it. */
  readonly rest: boolean;

  /** Text used as the value when the option is given without one, or `null` if it needs one. */
  readonly preset: string | null;

  /** Allowed values for this input, or `null` when any value is accepted. */
  readonly choices: readonly INormalizedChoice[] | null;
}

export type IPresence = 'optional' | 'required' | 'defaulted';

/**
 * Input definition, requirement, and default for one argument descriptor.
 * Requirements and defaults apply to the result property where the descriptor is placed.
 */
export interface IArgState {
  readonly input: IInputSpec;
  readonly presence: IPresence;
  readonly defaultValue: unknown;
}

export interface ICommandState {
  readonly token: string;
  readonly summary: string;
  readonly details: string;
  readonly shape: { readonly [key: string]: unknown };
}

const ARG_STATES = new WeakMap<object, IArgState>();
const COMMAND_STATES = new WeakMap<object, ICommandState>();

/**
 * Read the state of a builder-created argument descriptor.
 * Returns `undefined` for other values.
 */
export function getArgState(value: unknown): IArgState | undefined {
  return typeof value === 'object' && value !== null ? ARG_STATES.get(value) : undefined;
}

export function getCommandState(value: unknown): ICommandState | undefined {
  return typeof value === 'object' && value !== null ? COMMAND_STATES.get(value) : undefined;
}

/** Name used in messages and help: the first long name, or the first short alias. */
export function inputDisplayName(input: IInputSpec): string {
  const [longName] = input.names;
  if (longName !== undefined) {
    return `--${longName}`;
  }
  return `-${input.aliases[0] ?? ''}`;
}

/** All input names with their dashes, with short aliases listed first. */
export function inputSpellings(input: IInputSpec): string[] {
  return [...input.aliases.map(alias => `-${alias}`), ...input.names.map(name => `--${name}`)];
}

/** Group normalized choices by their group heading, preserving first-seen group and item order. */
export function groupChoices(choices: readonly INormalizedChoice[]): IChoiceGroup[] {
  const byGroup = new Map<string | null, INormalizedChoice[]>();
  for (const choice of choices) {
    getOrCreate(byGroup, choice.group, () => []).push(choice);
  }
  return [...byGroup].map(([group, items]) => ({ group, choices: items }));
}

/** Find a normalized choice matching a converted value. */
export function findChoice(
  choices: readonly INormalizedChoice[],
  value: unknown
): INormalizedChoice | undefined {
  return choices.find(choice => choice.value === value);
}

// *********************************************************************************************************************

/** Type-only marker carrying an argument's value type and whether its property is guaranteed. */
export declare const ARG_TYPES: unique symbol;

export interface IArgTypes<TValue, TPresent extends boolean> {
  readonly value: TValue;
  readonly present: TPresent;
}

/**
 * Descriptor for a value in the parsed result.
 * Create one with `ta.arg()` or `ta.flag()` and include it in the definition callback's result.
 *
 * Descriptors are immutable. Each method returns a new descriptor.
 * For example, the same input can be optional at the top level and required inside a command.
 */
export abstract class Arg<TValue, TPresent extends boolean = boolean> {
  declare readonly [ARG_TYPES]: IArgTypes<TValue, TPresent>;

  protected constructor(state: IArgState) {
    ARG_STATES.set(this, state);
    Object.freeze(this);
  }
}

function stateOf(arg: Arg<unknown, boolean>): IArgState {
  const state = ARG_STATES.get(arg);
  if (!state) {
    throw new DefinitionError('arg descriptor was not created by the talentedArgs builder');
  }
  return state;
}

function withInput(arg: Arg<unknown, boolean>, patch: Partial<IInputSpec>): IArgState {
  const state = stateOf(arg);
  // Changing input settings creates a distinct input. Requirements and defaults can vary while sharing an input.
  return { ...state, input: Object.freeze({ ...state.input, ...patch }) };
}

function assertLabel(label: unknown): asserts label is string {
  if (typeof label !== 'string' || !label) {
    throw new DefinitionError('arg label must be a non-empty string');
  }
}

function assertDefaultChoice(input: IInputSpec, value: unknown): void {
  if (input.choices !== null && !findChoice(input.choices, value)) {
    throw new DefinitionError(
      `default value "${String(value)}" of ${inputDisplayName(input)} is not one of its choices`
    );
  }
}

function assertPresetMatchesChoices(
  input: IInputSpec,
  choices: readonly INormalizedChoice[],
  preset: string
): void {
  let value: unknown = preset;
  if (input.valueType === 'number') {
    try {
      value = convertNumber(preset);
    } catch {
      value = NaN;
    }
  } else if (input.valueType !== 'string') {
    return;
  }
  if (!findChoice(choices, value)) {
    throw new DefinitionError(
      `preset "${preset}" of ${inputDisplayName(input)} is not one of its choices`
    );
  }
}

function assertChoiceValue(
  input: IInputSpec,
  rawValue: unknown
): asserts rawValue is IChoicePrimitive {
  const name = inputDisplayName(input);
  const isString = typeof rawValue === 'string';
  const isNumber = typeof rawValue === 'number' && Number.isFinite(rawValue);
  if (input.valueType === 'string' && !isString) {
    throw new DefinitionError(`choices of ${name} must be strings`);
  }
  if (input.valueType === 'number' && !isNumber) {
    throw new DefinitionError(`choices of ${name} must be finite numbers`);
  }
  if (!isString && !isNumber) {
    throw new DefinitionError(`choices of ${name} must be strings or finite numbers`);
  }
}

function parseChoices(input: IInputSpec, rawChoices: unknown): readonly INormalizedChoice[] {
  const name = inputDisplayName(input);
  if (input.rest) {
    throw new DefinitionError(`${name} is a ta.rest(), so it can't have choices`);
  }
  if (!Array.isArray(rawChoices) || !rawChoices.length) {
    throw new DefinitionError(`choices of ${name} must be a non-empty array`);
  }

  const normalized: INormalizedChoice[] = [];
  const seenRaws = new Set<string>();

  for (const entry of rawChoices) {
    let rawValue: unknown;
    let rawDescription: unknown;
    let rawGroup: unknown;

    if (typeof entry === 'string' || typeof entry === 'number') {
      rawValue = entry;
    } else if (isPlainObject(entry) && 'value' in entry) {
      rawValue = entry['value'];
      rawDescription = entry['description'];
      rawGroup = entry['group'];
    } else {
      throw new DefinitionError(
        `each choice of ${name} must be a value or an object with a "value" property`
      );
    }

    assertChoiceValue(input, rawValue);

    if (rawDescription !== undefined && typeof rawDescription !== 'string') {
      throw new DefinitionError(`choice description on ${name} must be a string`);
    }
    if (rawGroup !== undefined && typeof rawGroup !== 'string') {
      throw new DefinitionError(`choice group on ${name} must be a string`);
    }

    const value: IChoicePrimitive = Object.is(rawValue, -0) ? 0 : rawValue;
    const raw = String(value);
    if (seenRaws.has(raw)) {
      throw new DefinitionError(`choice "${raw}" of ${name} is listed twice`);
    }
    seenRaws.add(raw);

    const description = rawDescription !== undefined ? rawDescription.trim() : '';
    const group = rawGroup !== undefined ? rawGroup.trim() || null : null;
    normalized.push(Object.freeze({ value, raw, description, group }));
  }

  if (input.preset !== null) {
    assertPresetMatchesChoices(input, normalized, input.preset);
  }

  return Object.freeze(normalized);
}

function withChoices(arg: Arg<unknown, boolean>, choices: unknown): IArgState {
  const state = stateOf(arg);
  if (state.presence !== 'optional') {
    throw new DefinitionError(
      `choices() on ${inputDisplayName(state.input)} must be called before required() or default()`
    );
  }
  return withInput(arg, { choices: parseChoices(state.input, choices) });
}

/** An option that accepts one value, such as `--port 8080`. */
export class ValueArg<TValue, TPresent extends boolean = false> extends Arg<TValue, TPresent> {
  constructor(state: IArgState) {
    super(state);
  }

  /**
   * Require the user to supply a value for this result property.
   * Removes any previous default.
   */
  required(): ValueArg<TValue, true> {
    return new ValueArg({ ...stateOf(this), presence: 'required', defaultValue: undefined });
  }

  /**
   * Use `value` at this result property when the user omits the option.
   * Defaults bypass the converter. Replaces any previous requirement.
   */
  default(value: TValue): ValueArg<TValue, true> {
    const state = stateOf(this);
    assertDefaultChoice(state.input, value);
    return new ValueArg({ ...state, presence: 'defaulted', defaultValue: value });
  }

  /** Show a custom value label in help, such as `--port TCP_PORT`. */
  label(label: string): ValueArg<TValue, TPresent> {
    assertLabel(label);
    return new ValueArg(withInput(this, { label }));
  }

  /**
   * Mask the value in the editor, help defaults, command previews, and errors.
   * Your program still receives the value, and clipboard copies include it.
   * Sensitive values are never saved by `remember`.
   */
  sensitive(): ValueArg<TValue, TPresent> {
    return new ValueArg(withInput(this, { sensitive: true }));
  }

  /**
   * Never save this value, and ignore any saved value for it from an earlier run.
   * Unlike `sensitive()`, the value is still shown in the editor, previews, help, and errors.
   */
  transient(): ValueArg<TValue, TPresent> {
    return new ValueArg(withInput(this, { transient: true }));
  }

  /**
   * Accept a value without its option name, such as `serve 5432` instead of `serve --port 5432`.
   * Only one argument can accept positional values in each active command scope.
   */
  positional(): ValueArg<TValue, TPresent> {
    return new ValueArg(withInput(this, { positional: true }));
  }

  /**
   * Let the option be given without a value, such as `--color` instead of `--color always`.
   * Then it gets `text`, which goes through the converter like a typed value.
   * A value right after the option is still taken, unless it starts with a dash or is a command name.
   */
  preset(text: string): ValueArg<TValue, TPresent> {
    const state = stateOf(this);
    if (typeof text !== 'string') {
      throw new DefinitionError(
        `preset of ${inputDisplayName(state.input)} must be a string, like a typed value`
      );
    }
    if (state.input.choices !== null) {
      assertPresetMatchesChoices(state.input, state.input.choices, text);
    }
    return new ValueArg(withInput(this, { preset: text }));
  }

  /**
   * Restrict this option to a fixed list of allowed values.
   * Accepts plain values or `{ value, description, group }` objects.
   * Literal values infer a union type; runtime arrays work too.
   * Call this before `required()` or `default()`.
   */
  choices<const TChoice extends IChoiceInput<TValue & IChoicePrimitive>>(
    this: ValueArg<TValue & IChoicePrimitive, false>,
    choices: readonly TChoice[]
  ): ValueArg<IChoiceValue<TChoice>, false> {
    return new ValueArg(withChoices(this, choices));
  }

  /**
   * Accept multiple values and return an array of converted values.
   * Call this before `required()` or `default()`.
   */
  multiple(this: ValueArg<TValue, false>, options: IMultipleOptions = {}): ListArg<TValue, false> {
    const state = stateOf(this);
    if (state.presence !== 'optional') {
      throw new DefinitionError(
        `multiple() on ${inputDisplayName(
          state.input
        )} must be called before required() or default()`
      );
    }
    if (state.input.preset !== null) {
      throw new DefinitionError(
        `${inputDisplayName(state.input)} has a preset, so it can't take multiple values`
      );
    }
    if (typeof options !== 'object' || options === null) {
      throw new DefinitionError(`multiple() options must be given as an object`);
    }
    return new ListArg(withInput(this, { multiple: true, greedy: options.greedy === true }));
  }
}

/** An option that accepts multiple values, such as `--tag a --tag b`. */
export class ListArg<TItem, TPresent extends boolean = false> extends Arg<TItem[], TPresent> {
  constructor(state: IArgState) {
    super(state);
  }

  /**
   * Require the user to supply at least one value for this result property.
   * Removes any previous default.
   */
  required(): ListArg<TItem, true> {
    return new ListArg({ ...stateOf(this), presence: 'required', defaultValue: undefined });
  }

  /**
   * Use `value` at this result property when the user omits the option.
   * Defaults bypass the converter. Replaces any previous requirement.
   */
  default(value: readonly TItem[]): ListArg<TItem, true> {
    const state = stateOf(this);
    if (!Array.isArray(value)) {
      throw new DefinitionError(
        `default value of ${inputDisplayName(state.input)} must be an array`
      );
    }
    for (const item of value) {
      assertDefaultChoice(state.input, item);
    }
    return new ListArg({ ...state, presence: 'defaulted', defaultValue: [...value] });
  }

  /** Show a custom value label in help, such as `--tag NAME`. */
  label(label: string): ListArg<TItem, TPresent> {
    assertLabel(label);
    return new ListArg(withInput(this, { label }));
  }

  /**
   * Mask values in the editor, help defaults, command previews, and errors.
   * Your program still receives the values, and clipboard copies include them.
   * Sensitive values are never saved by `remember`.
   */
  sensitive(): ListArg<TItem, TPresent> {
    return new ListArg(withInput(this, { sensitive: true }));
  }

  /**
   * Never save these values, and ignore any saved values for them from an earlier run.
   * Unlike `sensitive()`, the values are still shown in the editor, previews, help, and errors.
   */
  transient(): ListArg<TItem, TPresent> {
    return new ListArg(withInput(this, { transient: true }));
  }

  /**
   * Accept values without the option name, such as `seed users posts`.
   * Only one argument can accept positional values in each active command scope.
   */
  positional(): ListArg<TItem, TPresent> {
    return new ListArg(withInput(this, { positional: true }));
  }

  /**
   * Restrict each item in this list to a fixed set of allowed values.
   * Accepts plain values or `{ value, description, group }` objects.
   * Literal values infer a union element type; runtime arrays work too.
   * Call this before `required()` or `default()`.
   */
  choices<const TChoice extends IChoiceInput<TItem & IChoicePrimitive>>(
    this: ListArg<TItem & IChoicePrimitive, false>,
    choices: readonly TChoice[]
  ): ListArg<IChoiceValue<TChoice>, false> {
    return new ListArg(withChoices(this, choices));
  }
}

/** A boolean flag that takes no value, such as `--verbose`. */
export class FlagArg<TPresent extends boolean = false> extends Arg<boolean, TPresent> {
  constructor(state: IArgState) {
    super(state);
  }

  /** Use `value` at this result property when the user omits the flag. */
  default(value: boolean): FlagArg<true> {
    if (typeof value !== 'boolean') {
      throw new DefinitionError(
        `default value of ${inputDisplayName(stateOf(this).input)} must be a boolean`
      );
    }
    return new FlagArg({ ...stateOf(this), presence: 'defaulted', defaultValue: value });
  }

  /**
   * Accept `--no-<name>` to set the flag to `false`.
   * Requires a long option name. Applies to each long name unless that negated name
   * already belongs to another option.
   */
  negatable(): FlagArg<TPresent> {
    const state = stateOf(this);
    if (!state.input.names.length) {
      throw new DefinitionError(
        `${inputDisplayName(state.input)} needs a long name (like --name) to be negatable`
      );
    }
    return new FlagArg(withInput(this, { negatable: true }));
  }

  /**
   * Never save this flag, and ignore any saved value for it from an earlier run.
   * The flag is still shown and toggled in the editor as usual.
   */
  transient(): FlagArg<TPresent> {
    return new FlagArg(withInput(this, { transient: true }));
  }
}

// *********************************************************************************************************************

/** Type-only marker carrying a command's result shape and command line token. */
export declare const COMMAND_TYPES: unique symbol;

export interface ICommandTypes<TShape, TToken extends string> {
  readonly shape: TShape;
  readonly token: TToken;
}

/**
 * Command descriptor created by `ta.command()`.
 * When selected, its result property contains the command's parsed arguments.
 * The property is absent when another command is selected.
 */
export class Command<TShape extends IGroupShape = IGroupShape, TToken extends string = string> {
  declare readonly [COMMAND_TYPES]: ICommandTypes<TShape, TToken>;

  constructor(state: ICommandState) {
    COMMAND_STATES.set(this, state);
    Object.freeze(this);
  }
}

// *********************************************************************************************************************

/** Type-only marker that distinguishes metadata descriptors from plain groups. */
export declare const META_TYPES: unique symbol;

const METAS = new WeakSet<object>();

/**
 * Descriptor for run metadata in the parsed result.
 * Create one with `ta.meta()` and place it where you want `{ command, interactive }` to appear.
 */
export class Meta {
  declare readonly [META_TYPES]: true;

  constructor() {
    METAS.add(this);
    Object.freeze(this);
  }
}

export function isMeta(value: unknown): value is Meta {
  return typeof value === 'object' && value !== null && METAS.has(value);
}

/** Run metadata at a result property defined with `ta.meta()`. */
export interface IMeta<TCommandToken extends string = string> {
  /** Selected command token, such as `serve`, or `null` when running without a command. */
  command: TCommandToken | null;

  /** `true` when arguments were assembled in interactive mode, otherwise `false`. */
  interactive: boolean;
}

// *********************************************************************************************************************

/**
 * Arguments and metadata grouped under one result property.
 * Groups are plain objects and exist even when all their optional arguments are omitted.
 */
export interface IGroupShape {
  readonly [key: string]: Arg<unknown, boolean> | Meta | IGroupShape;

  /** Definition properties must use string keys. Symbol keys are not supported. */
  readonly [key: symbol]: never;
}

/** Definition callback result containing arguments, metadata, groups, and top-level commands. */
export interface IShape {
  readonly [key: string]: Arg<unknown, boolean> | Meta | Command<IGroupShape, string> | IGroupShape;
  readonly [key: symbol]: never;
}

export type IEmptyShape = Record<never, never>;

type IIsGuaranteed<TNode> = TNode extends Arg<unknown, infer TPresent>
  ? TPresent
  : TNode extends Command<IGroupShape, string>
  ? false
  : true;

type IParsedNode<TNode, TCommandToken extends string> = TNode extends Arg<infer TValue, boolean>
  ? TValue
  : TNode extends Meta
  ? IMeta<TCommandToken>
  : TNode extends Command<infer TShape, string>
  ? IParsedScope<TShape, TCommandToken>
  : TNode extends IGroupShape
  ? IParsedScope<TNode, TCommandToken>
  : never;

/** Parsed type for one definition object, with the program's command tokens available to metadata. */
type IParsedScope<TShape, TCommandToken extends string> = ISimplify<
  {
    -readonly [K in keyof TShape as IIsGuaranteed<TShape[K]> extends true ? K : never]: IParsedNode<
      TShape[K],
      TCommandToken
    >;
  } & {
    -readonly [K in keyof TShape as IIsGuaranteed<TShape[K]> extends true
      ? never
      : K]?: IParsedNode<TShape[K], TCommandToken>;
  }
>;

/**
 * Parsed result type inferred from a definition.
 * Within each active scope, required and defaulted arguments, groups, and metadata are guaranteed.
 * Other arguments and command properties are optional.
 */
export type IParsed<TShape> = IParsedScope<TShape, ICommandTokens<TShape>>;

/** Union of the command line tokens defined by a shape. */
export type ICommandTokens<TShape> = {
  [K in keyof TShape]: TShape[K] extends Command<IGroupShape, infer TToken> ? TToken : never;
}[keyof TShape];

// *********************************************************************************************************************

type IGuidedGroupNode<TValue> =
  | Arg<TValue, boolean>
  | (TValue extends IMeta ? Meta : never)
  | (TValue extends readonly unknown[]
      ? never
      : TValue extends (...args: never[]) => unknown
      ? never
      : TValue extends object
      ? IGuidedGroup<TValue> & IGroupShape
      : never);

/** Check that a group defines every property of a guide type, including nested and optional properties. */
export type IGuidedGroup<TGuide> = {
  readonly [K in keyof TGuide]-?: IGuidedGroupNode<Exclude<TGuide[K], undefined>>;
};

type IGuidedShapeNode<TValue> =
  | IGuidedGroupNode<TValue>
  | (TValue extends readonly unknown[]
      ? never
      : TValue extends (...args: never[]) => unknown
      ? never
      : TValue extends object
      ? Command<IGuidedGroup<TValue> & IGroupShape, string>
      : never);

/**
 * Check that the definition can produce every property of a guide type, including optional properties.
 * Object properties can use a group, a command, or an argument whose converter returns the object.
 * Additional definition properties are allowed.
 *
 * Use `satisfies` on the callback result:
 * `talentedArgs(options, ta => ({ ... } satisfies TalentedArgsGuidedShape<IMyArgs>))`.
 * The parsed result type is inferred from the definition, rather than replaced by the guide type.
 */
export type IGuidedShape<TGuide> = {
  readonly [K in keyof TGuide]-?: IGuidedShapeNode<Exclude<TGuide[K], undefined>>;
} & IShape;

// *********************************************************************************************************************

/**
 * Type error returned for a converter that produces a promise.
 * It cannot be used as an argument descriptor because parsing requires synchronous conversion.
 */
export interface IAsyncConverterNotSupported {
  readonly 'converters must return the value right away, promises are not supported': never;
}

/** Argument descriptor for a converter's return type, rejecting promise types. */
export type IConvertedArg<TValue> = [TValue] extends [never]
  ? ValueArg<TValue>
  : [TValue] extends [PromiseLike<unknown>]
  ? IAsyncConverterNotSupported
  : ValueArg<TValue>;

/**
 * Builder passed to the definition callback.
 * Use it to define arguments, flags, commands, and run metadata.
 */
export interface IBuilder {
  /**
   * Define an option that accepts a string value.
   * For `--port 8080`, the parsed value is `"8080"`.
   */
  arg(names: IOptionNames, description: string): ValueArg<string>;

  /**
   * Define an option that converts its string value using `convert`.
   * With `Number`, `--port 8080` produces the number `8080`.
   * You can also provide a synchronous function for custom conversion.
   * Throw an error from the converter to reject a value.
   */
  arg<TValue>(
    names: IOptionNames,
    description: string,
    convert: IConverter<TValue>
  ): IConvertedArg<TValue>;

  /**
   * Define a boolean flag that is `true` when supplied.
   * When omitted, its property is absent.
   * Use `ta.flag(...).default(false)` to get `false` when the flag is omitted.
   */
  flag(names: IOptionNames, description: string): FlagArg;

  /**
   * Define a list that takes everything after the command name as it is, such as
   * `ssh -p 2222 host` for a command that wraps another program. What looks like this
   * program's options goes into the list too, so common options have to come before the
   * command. `-h` or `--help` right after the command still shows its help.
   *
   * Place it in a command that has no options of its own. The option name is never typed,
   * but it names the list in help, errors and remembered values.
   */
  rest(names: IOptionNames, description: string): ListArg<string>;

  /**
   * Define a command with no arguments of its own.
   */
  command<TToken extends string>(
    token: TToken,
    description: string | ICommandDescription
  ): Command<IEmptyShape, TToken>;

  /**
   * Define a command with arguments described by the `shape` object.
   * Options defined only here are available only when this command is selected.
   * Reuse an argument or flag from outside the command to share the same option.
   *
   * @example
   * ```typescript
   * ta.command('backup', 'Back up the database', {
   *   location: ta.arg(['-l', '--location'], 'Where to store the backup'),
   * });
   * ```
   */
  command<TToken extends string, TShape extends IGroupShape>(
    token: TToken,
    description: string | ICommandDescription,
    shape: TShape
  ): Command<TShape, TToken>;

  /**
   * Add `{ command, interactive }` at this position in the parsed result.
   *
   * - `command`: the selected command's `token`, or `null` when no command is selected.
   * - `interactive`: `true` when interactive mode was used, otherwise `false`.
   */
  meta(): Meta;
}

/** Option names reserved for built-in help and interactive mode. */
export const RESERVED_NAMES: readonly string[] = ['help', 'interactive', 'no-interactive'];
export const RESERVED_ALIASES: readonly string[] = ['h'];

const NUMBER_PATTERN = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$|^[+-]?0(x[\da-f]+|o[0-7]+|b[01]+)$/i;

/**
 * Convert numeric text to a finite number.
 * Accepts decimal, exponent, hexadecimal, octal, and binary forms.
 * Rejects empty or whitespace-only strings, `NaN`, and infinity.
 */
export function convertNumber(value: string): number {
  const trimmed = value.trim();
  const result = NUMBER_PATTERN.test(trimmed) ? Number(trimmed) : NaN;
  if (!Number.isFinite(result)) {
    throw new TypeError(`"${value}" is not a number`);
  }
  return result;
}

function convertString(value: string): string {
  return value;
}

function parseNames(names: unknown): Pick<IInputSpec, 'names' | 'aliases'> {
  const spellings: readonly unknown[] = Array.isArray(names) ? names : [names];
  if (!spellings.length) {
    throw new DefinitionError('arg needs at least one name, like "--port"');
  }

  const longNames: string[] = [];
  const aliases: string[] = [];
  for (const spelling of spellings) {
    if (typeof spelling !== 'string') {
      throw new DefinitionError(`arg names must be strings like "--port" or "-p"`);
    }
    if (/^--[^\s=-][^\s=]*$/.test(spelling)) {
      const name = spelling.slice(2);
      if (RESERVED_NAMES.includes(name)) {
        throw new DefinitionError(`"${spelling}" is reserved, pick a different arg name`);
      }
      if (longNames.includes(name)) {
        throw new DefinitionError(`arg name "${spelling}" is listed twice`);
      }
      longNames.push(name);
    } else if (/^-[^\s=\d-]$/u.test(spelling)) {
      const alias = spelling.slice(1);
      if (RESERVED_ALIASES.includes(alias)) {
        throw new DefinitionError(`"${spelling}" is reserved, pick a different arg name`);
      }
      if (aliases.includes(alias)) {
        throw new DefinitionError(`arg name "${spelling}" is listed twice`);
      }
      aliases.push(alias);
    } else {
      throw new DefinitionError(
        `invalid arg name "${spelling}". Use "--name" for long names, or "-n" (single character that isn't a digit) for short ones`
      );
    }
  }

  return { names: longNames, aliases };
}

function assertDescription(description: unknown, target: string): asserts description is string {
  if (typeof description !== 'string') {
    throw new DefinitionError(`description of ${target} must be a string`);
  }
}

function createInput(
  kind: IInputSpec['kind'],
  names: unknown,
  description: unknown,
  convert: IConverter<unknown>,
  valueType: IValueType
): IInputSpec {
  const parsedNames = parseNames(names);
  const input: IInputSpec = {
    kind,
    ...parsedNames,
    description: '',
    convert,
    valueType,
    label: null,
    multiple: false,
    greedy: false,
    positional: false,
    sensitive: false,
    transient: false,
    negatable: false,
    rest: false,
    preset: null,
    choices: null,
  };
  assertDescription(description, inputDisplayName(input));
  return Object.freeze({ ...input, description });
}

function arg(names: IOptionNames, description: string): ValueArg<string>;
function arg<TValue>(
  names: IOptionNames,
  description: string,
  convert: IConverter<TValue>
): IConvertedArg<TValue>;
function arg(
  names: IOptionNames,
  description: string,
  convert?: IConverter<unknown>
): ValueArg<unknown> | IAsyncConverterNotSupported {
  let actualConvert: IConverter<unknown>;
  let valueType: IValueType;
  if (convert === undefined || convert === String) {
    actualConvert = convertString;
    valueType = 'string';
  } else if (convert === Number) {
    actualConvert = convertNumber;
    valueType = 'number';
  } else if (convert === Boolean) {
    throw new DefinitionError(
      `Boolean can't convert a value from the command line, every text would become true. Use ta.flag() to define a switch`
    );
  } else if (typeof convert === 'function') {
    actualConvert = convert;
    valueType = 'custom';
  } else {
    throw new DefinitionError(`arg converter must be a function`);
  }

  return new ValueArg({
    input: createInput('value', names, description, actualConvert, valueType),
    presence: 'optional',
    defaultValue: undefined,
  });
}

function flag(names: IOptionNames, description: string): FlagArg {
  return new FlagArg({
    input: createInput('flag', names, description, convertString, 'custom'),
    presence: 'optional',
    defaultValue: undefined,
  });
}

function rest(names: IOptionNames, description: string): ListArg<string> {
  const input = createInput('value', names, description, convertString, 'string');
  return new ListArg({
    input: Object.freeze({ ...input, multiple: true, positional: true, rest: true }),
    presence: 'optional',
    defaultValue: undefined,
  });
}

function command<TToken extends string>(
  token: TToken,
  description: string | ICommandDescription
): Command<IEmptyShape, TToken>;
function command<TToken extends string, TShape extends IGroupShape>(
  token: TToken,
  description: string | ICommandDescription,
  shape: TShape
): Command<TShape, TToken>;
function command(
  token: string,
  description: string | ICommandDescription,
  shape: IGroupShape = {}
): Command<IGroupShape, string> {
  if (typeof token !== 'string' || !/^[^\s=-][^\s=]*$/.test(token)) {
    throw new DefinitionError(
      `invalid command name "${String(
        token
      )}". Command names can't be empty, start with a dash, or contain spaces`
    );
  }

  let summary: unknown;
  let details: unknown;
  if (isPlainObject(description)) {
    summary = description['summary'];
    details = description['details'] ?? summary;
  } else {
    summary = description;
    details = description;
  }
  assertDescription(summary, `command "${token}"`);
  assertDescription(details, `command "${token}"`);

  if (!isPlainObject(shape)) {
    throw new DefinitionError(`args of command "${token}" must be given as an object`);
  }

  return new Command({ token, summary, details, shape });
}

function meta(): Meta {
  return new Meta();
}

/** Create the builder passed to the definition callback. */
export function createBuilder(): IBuilder {
  return Object.freeze({ arg, flag, rest, command, meta });
}
