import { HelpDefinition, IArgDefinition, normalizeAndValidateArgDefinition } from './definitions';
import { OptionsValidationError } from './errors';
import { IStyleSpec } from './styling';
import { StringKeys, deepMerge, isPlainObject } from './tools';

export interface ICommandOption {
  /**
   * Short command description, displayed in the command list
   */
  summary: string;

  /**
   * Longer text, with further command details. Displayed instead of description when you bring up command-specific help.
   */
  details?: string;
}

export type ICommandsLookup = { [key: string]: string | ICommandOption };

export interface IOptions<
  TName,
  TDestination,
  TCommands extends ICommandsLookup = never,
  TDef extends IArgDefinition<TName, TDestination, any, StringKeys<TCommands>> = IArgDefinition<
    TName,
    TDestination,
    any,
    StringKeys<TCommands>
  >
> {
  /**
   * Program title. If not provided, it will be loaded from package.json.
   */
  title?: string;

  /**
   * Name of the executable that is called when running this program. If not provided, we determine it automatically
   * (but this might be inaccurate, depending on how your app is structured)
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
  defs?: Array<TDef>;

  /**
   * Lookup of supported commands towards their options. You can also set just string, which will become description.
   */
  commands?: TCommands;

  /**
   * If true, instead of showing the help screen, we will allow the program to run without any command.
   */
  allowNoCommand?: boolean;

  /**
   * Path to the file with ASCII art logo of the product, to be displayed to the right of the help screen
   * @type {string}
   */
  logo_path?: string;

  /**
   * Definition to use for triggering the help screen. It comes with a reasonable default. Set to null to disable.
   */
  help?: Omit<
    IArgDefinition<TName, TDestination, any, StringKeys<TCommands>>,
    'command' | 'destination'
  >;

  /**
   * Optionally override default styling. Set null if you want to disable all the defaults.
   * Set null for any particular style to disable that style only.
   */
  styles?: IStyleSpec;
}

export function normalizeAndValidateOptions<TName, TDestination, TCommands extends ICommandsLookup>(
  rawOptions: IOptions<TName, TDestination, TCommands>
) {
  const options = {
    ...rawOptions,
  } as IOptions<TName, TDestination, TCommands>;
  options.defs = (rawOptions.defs || []).map(def => normalizeAndValidateArgDefinition(def)) as any;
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
