import { DefinitionValidationError } from './errors';
import { DeepStringPath } from './tools';

export interface IArgDefinition<TDestination, TType, TCommands extends string = never> {
  /**
   * Name of the option, required
   */
  name: string;

  /**
   * Command description
   */
  description?: string;

  /**
   * The `type` value is a setter function (you receive the output from this), enabling you to be specific about the type and value received.
   * The most common values used are `String` (the default), `Number` and `Boolean` but you can use a custom function.
   */
  type?: (value: string) => TType;

  /**
   * Custom label to use for type
   */
  type_label?: string;

  /**
   * getopt-style short option names. Can be any single character (unicode included) except a digit or hyphen.
   */
  alias?: string;

  /**
   * Set this flag if the option takes a list of values. You will receive an array of values,
   * each passed through the `type` function (if specified).
   */
  multiple?: boolean;

  /**
   * Identical to `multiple` but with greedy parsing disabled.
   * @type {boolean}
   */
  lazy_multiple?: string;

  /**
   * Any values unaccounted for by an option definition will be set on the `defaultOption`.
   * This flag is typically set on the most commonly-used option to make for more concise usage
   * (i.e. `$ example *.js` instead of `$ example --files *.js`).
   */
  default_option?: boolean;

  /**
   * An initial value for the option.
   */
  default_value?: TType;

  /**
   * When your app has a large amount of options it makes sense to organise them in groups.
   * There are two automatic groups: `_all` (contains all options) and `_none` (contains options without a `group` specified in their definition).
   */
  group?: string;

  /**
   * Command or commands this arg belongs to. This is how we distinguish global and command-specific args.
   * Global args will have their help shown on the main page. Command-specific args on the page for commands they belong to.
   * NOTE: This needs "any" to guard against TCommand being defined by this, instead of Options
   *       https://stackoverflow.com/questions/69529837/typescript-generic-union-resolution-order
   */
  command?: any | TCommands | TCommands[];

  /**
   * Path on which to save the parsed value. Can contain dot-s, like in "lodash.set()".
   * Defaults to the same path as name.
   */
  destination?: DeepStringPath<TDestination> | string;
}

/**
 * Internal representation of the definition that is compatible with command-line-args library
 */
export interface INormalizedArgDefinition<TDestination, TType, TCommands extends string>
  extends IArgDefinition<TDestination, TType, TCommands> {
  lazyMultiple: any;
  defaultOption: any;
  defaultValue: any;
  typeLabel: any;
}

export function normalizeAndValidateArgDefinition<TDestination, TType, TCommands extends string>(
  definition: IArgDefinition<TDestination, TType, TCommands>
): INormalizedArgDefinition<TDestination, TType, TCommands> {
  if (typeof definition !== 'object') {
    throw new DefinitionValidationError(`Definition must be an object`);
  }

  const result = { ...definition } as INormalizedArgDefinition<TDestination, TType, TCommands>;

  if (!result.name) {
    throw new DefinitionValidationError(`Definition must have a name`);
  }

  // Affix camelCase properties that command-line-args library prefer
  result.lazyMultiple = result.lazy_multiple;
  result.defaultOption = result.default_option;
  result.defaultValue = result.default_value;
  result.typeLabel = result.type_label;

  return result;
}

export const HelpDefinition: IArgDefinition<any, any> = {
  name: 'help',
  type: Boolean,
  alias: 'h',
  description: `Show help`,
};
