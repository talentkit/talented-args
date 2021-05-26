import { DeepStringPath } from './tools';

export interface IArgDefinition<TDestination, TType> {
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
  type?: 'String' | 'Number' | ((value: string) => TType);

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
  default_option: boolean;

  /**
   * An initial value for the option.
   */
  default_value: TType;

  /**
   * When your app has a large amount of options it makes sense to organise them in groups.
   * There are two automatic groups: `_all` (contains all options) and `_none` (contains options without a `group` specified in their definition).
   */
  group: string;

  /**
   * If commands are used, this will distinguish shared commands and commands used per group.
   * It will also set default group for this arg (for help display).
   */
  command: string;

  /**
   * Path on which to save the parsed value. Can contain dot-s, like in "lodash.set()"
   */
  destination: DeepStringPath<TDestination>;
}

export interface IOptions<TDestination, TCommands extends string = never> {
  /**
   * Program title
   */
  title?: string;

  /**
   * Program description
   */
  description?: string;

  /**
   * List of initial arg definitions. Can also be provided later.
   */
  defs?: Array<IArgDefinition<TDestination, any>>;

  /**
   * Lookup of supported commands towards their descriptions
   */
  commands?: { [key in TCommands]: string };

  /**
   * Path to the file with ASCII art logo of the product, to be displayed to the right of the help screen
   * @type {string}
   */
  logo_path?: string;

  /**
   * Definition to use for triggering the help screen. It comes with a reasonable default. Set to null to disable.
   */
  help?: IArgDefinition<any, any>;
}
