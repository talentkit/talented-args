import { HelpDefinition, IArgDefinition, normalizeAndValidateArgDefinition } from './definitions';
import { OptionsValidationError } from './errors';
import { IStyleSpec, IStyleSpecKey } from './styling';
import { deepMerge, isPlainObject } from './tools';

export interface IOptions<TDestination, TCommands extends string = never> {
  /**
   * Program title. If not provided, it will be loaded from package.json.
   */
  title?: string;

  /**
   * Name of the executable that is called when running this program. If not provided, we determine it automatically
   * (but this might be innacurate, depending on how your app is structured)
   */
  executable?: string;

  /**
   * Program description. If not provided, it will be loaded from package.json.
   */
  description?: string;

  /**
   * Program version. If not provided, it will be loaded from package.json.
   */
  version?: string;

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
  help?: Omit<IArgDefinition<any, any>, 'command' | 'destination'>;

  /**
   * Optionally override default styling. Set null if you want to disable all the defaults.
   * Set null for any particular style to disable that style only.
   */
  styles?: IStyleSpec;
}

export function normalizeAndValidateOptions<TDestination, TCommands extends string>(
  rawOptions: IOptions<TDestination, TCommands>
) {
  const options = {
    ...rawOptions,
  } as IOptions<TDestination, TCommands>;
  options.defs = (rawOptions.defs || []).map(def => normalizeAndValidateArgDefinition(def));
  options.help = rawOptions.help || (rawOptions.help === undefined && HelpDefinition);

  if (options.commands && !isPlainObject(options.commands)) {
    throw new OptionsValidationError(
      `"commands" must be given as an object lookup of "command_name" -> "Textual description"`
    );
  }

  options.styles =
    options.styles === null
      ? {}
      : deepMerge(
          {
            command_name: 'bold',
            banner_footer: 'italic',
            banner_logo: 'cyan',
            banner_title: ['bold', 'underline'],
          } as IStyleSpec,
          options.styles
        );

  return options;
}
