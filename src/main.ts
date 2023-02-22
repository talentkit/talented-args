import libFs from 'fs';
import libPath from 'path';

import commandLineArgs from 'command-line-args';
import commandLineUsage from 'command-line-usage';
import TableLayout from 'table-layout/dist';

import {
  IArgDefinition,
  INormalizedArgDefinition,
  normalizeAndValidateArgDefinition,
} from './definitions';
import { InvalidArgDefinitionError, InvalidCommandError } from './errors';
import { ICommandsLookup, IOptions, normalizeAndValidateOptions } from './options';
import { IStyleSpecPainter, createStyleSpecPainter } from './styling';
import { AnyRecord, StringKeys, deepMerge, deepSet, typedKeys } from './tools';

/**
 * Main class to define and parse command line arguments
 */
export class TalentedArgs<
  TName extends AnyRecord,
  TDestination extends AnyRecord,
  TCommands extends ICommandsLookup
> {
  private options: IOptions<TName, TDestination, TCommands>;
  private defs: INormalizedArgDefinition<TName, TDestination, any, StringKeys<TCommands>>[];
  private appInfo: IAppInfo;
  private painter: IStyleSpecPainter;

  constructor(options?: IOptions<TName, TDestination, TCommands>) {
    this.options = normalizeAndValidateOptions(options);
    this.defs = [];

    // Add default defs
    (options.defs || []).forEach((def, index) => {
      if (Array.isArray(def)) {
        throw new InvalidArgDefinitionError(
          `Definition #${index} is given as array instead of object. Did you forget to "splat" your definitions?`
        );
      }

      this.add(def);
    });

    this.appInfo = getAppInfo(this.options);
    this.painter = createStyleSpecPainter(this.options.styles);
  }

  private hasHelpFlag(result: any): boolean {
    if (!this.options.help) {
      return false;
    }
    return !!result[this.options.help.name];
  }

  /**
   * Add an arg definition. Can be used in a builder-like pattern
   */
  add(
    definition:
      | IArgDefinition<TName, TDestination, any, StringKeys<TCommands>>
      | IArgDefinition<TName, TDestination, any, StringKeys<TCommands>>[]
  ): this {
    if (typeof definition !== 'object') {
      throw new InvalidArgDefinitionError('definitions must be given as objects or arrays');
    }

    if (Array.isArray(definition)) {
      for (const def of definition) {
        this.add(def);
      }
    } else {
      this.defs.push(normalizeAndValidateArgDefinition(definition));
    }

    return this;
  }

  /**
   * Execute parsing. Returns an object with parsed values.
   * NOTE: This can also halt the application and show the help page, in some cases
   */
  parseOrDie(argv?: string[]): IParsedArgs<TName, TDestination, TCommands> {
    argv = argv || process.argv;
    return this.options.commands ? this.parseWithCommands(argv) : this.parseSimple(argv);
  }

  private parseSimple(argv: string[]) {
    if (this.options.help) {
      this.defs.push(normalizeAndValidateArgDefinition(this.options.help));
    }

    const result = commandLineArgs(this.defs, { argv: argv.slice(2) });

    if (this.hasHelpFlag(result)) {
      return this.printHelpAndExit([
        {
          header: 'Options',
          optionList: this.defs,
        },
      ]);
    }

    setDestinations(this.defs, result);

    return result;
  }

  private getCommandSummary(command: StringKeys<TCommands>): string {
    const val = this.options.commands[command];
    if (!val) {
      return '';
    }
    if (typeof val === 'object') {
      return val.summary;
    }
    return val;
  }

  private getCommandDetails(command: StringKeys<TCommands>): string {
    const val = this.options.commands[command];
    if (!val) {
      return '';
    }
    if (typeof val === 'object') {
      return val.details || val.summary;
    }
    return val;
  }

  private parseWithCommands = (argv: string[]) => {
    const commonDefs = [];
    const defsByCommand = {};

    for (const def of this.defs) {
      if (def.command) {
        const commands = Array.isArray(def.command) ? def.command : [def.command];
        for (const command of commands) {
          if (!this.options.commands[command]) {
            throw new InvalidCommandError(command, Object.keys(this.options.commands));
          }
          defsByCommand[String(command)] = (defsByCommand[String(command)] || []).concat(def);
        }
      } else {
        commonDefs.push(def);
      }
    }

    // Add help
    if (this.options.help) {
      commonDefs.push(this.options.help);
    }

    const result = commandLineArgs(commonDefs, {
      argv: argv.slice(2),
      stopAtFirstUnknown: true,
    });

    const unknownArgs = result._unknown ? result._unknown.slice() : [];
    const command = unknownArgs.splice(0, 1)[0];
    // Unknown args all go into command, don't keep them
    delete result._unknown;

    if (this.hasHelpFlag(result) || (!this.options.allowNoCommand && !command)) {
      // Show help for global application

      const commandsHelp = typedKeys(this.options.commands).map(command => {
        return {
          name: this.painter.command_name(command),
          summary: this.painter.command_summary(this.getCommandSummary(command)),
        };
      });

      const helpSigil = this.options.help
        ? `${
            this.options.help.alias ? '-' + this.options.help.alias : '--' + this.options.help.name
          }, `
        : '';
      const executable = this.options.executable || libPath.basename(argv[1]);
      return this.printHelpAndExit([
        {
          header: 'Usage',
          content: [
            `$ ${executable} [${helpSigil}common options] <command> [${helpSigil}command-specific options]`,
          ],
        },
        {
          header: 'Commands',
          content: commandsHelp,
        },
        {
          header: 'Common options',
          optionList: commonDefs,
        },
      ]);
    }

    if (command && !this.options.commands[command]) {
      // Invalid command
      throw new InvalidCommandError(command, Object.keys(this.options.commands));
    }

    // Process the rest of flags for command

    const commandDefs = (defsByCommand[command] || []).concat(this.options.help || []);
    const commandResult = commandLineArgs(commandDefs, {
      argv: unknownArgs,
    });

    if (commandResult.help) {
      // Show help for selected command
      return this.printHelpAndExit([
        {
          header: `Command: ${command}`,
          content: this.getCommandDetails(command),
        },
        {
          header: 'Command-specific options',
          optionList: commandDefs,
        },
        {
          header: 'Common options',
          optionList: commonDefs,
        },
      ]);
    }

    // Normalize and merge all options
    setDestinations(commonDefs, result);
    setDestinations(commandDefs, commandResult);
    deepMerge(result, commandResult);
    result.command = command;

    return result;
  };

  private printHelpAndExit(usageSections) {
    const logo = this.options.logo_path ? libFs.readFileSync(this.options.logo_path, 'utf8') : null;
    const banner = generateBanner(logo, this.appInfo, this.painter);
    const help = commandLineUsage(usageSections);

    this.print(banner);
    this.print(help);
    this.exit();
  }

  private print(out) {
    console.log(out);
  }

  private exit(code = 0) {
    process.exit(code);
  }
}

export type IParsedArgs<
  TName extends AnyRecord,
  TDestination extends AnyRecord,
  TCommands extends ICommandsLookup
> = TName & TDestination & { command?: StringKeys<TCommands> };

/**
 * Apply "destination" from defs to parsed options. Mutates options
 */
function setDestinations<TName, TDestination, TType, TCommands extends ICommandsLookup>(
  defs: Array<IArgDefinition<TName, TDestination, TType, StringKeys<TCommands>>>,
  options: IOptions<TName, TDestination, TCommands>
) {
  for (const def of defs) {
    if (def.destination !== undefined && def.destination !== def.name) {
      const value = options[def.name as any];
      delete options[def.name as any];

      // If destination is false or null, we don't include it at all
      if (def.destination) {
        deepSet(options, def.destination, value);
      }
    }
  }
}

/**
 * Generate string to be displayed at the top of the help screen
 */
function generateBanner(logo: string, appInfo: IAppInfo, painter: IStyleSpecPainter) {
  const description = painter.banner_description(appInfo.description);
  const footer = painter.banner_footer(appInfo.version);
  const table = new TableLayout(
    [
      {
        left: [
          '',
          '',
          '',
          ...(description ? [description, ''] : []),
          ...(footer ? [footer] : []),
        ].join('\n'),
        right: logo ? painter.banner_logo(logo) : '',
      },
    ],
    {
      columns: [
        {
          name: 'left',
          maxWidth: 40,
          break: true,
          padding: { left: '  ', right: ' ' },
        },
        { name: 'right', width: 40, noWrap: true },
      ],
    }
  );
  const lines = table.renderLines();

  // Insert title without indentation
  lines[1] = painter.banner_title(appInfo.title) + lines[1].substr(appInfo.title.length);

  return lines.join('\n');
}

/**
 * Find the first appearance of package.json relative to the executing application.
 * NOTE: This is the application that was launched, not this file.
 */
function loadPackageJSONFromDirSync(dir?: string) {
  if (!dir) {
    dir = libPath.dirname(require.main.filename);
  }

  try {
    const pkg = require(libPath.resolve(dir, './package.json'));
    return pkg;
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') {
      // Not found, recurse
      if (dir === '/') {
        // There is nowhere to go from here
        throw new TypeError(`package.json not found`);
      }
      return loadPackageJSONFromDirSync(libPath.resolve(dir, '../'));
    }

    // Some other unexpected error
    throw err;
  }
}

interface IAppInfo {
  title: string;
  description: string;
  version: string;
}

function getAppInfo(options: IOptions<any, any, any, any>): IAppInfo {
  const hasTitle = options.title !== undefined;
  const hasDescription = options.description !== undefined;
  const hasVersion = options.version !== undefined;

  let packageJSON;
  if (hasTitle && hasDescription && hasVersion) {
    // No need to load anything
    packageJSON = {};
  } else {
    packageJSON = loadPackageJSONFromDirSync();
  }
  return {
    title: hasTitle ? options.title : packageJSON.name,
    description: hasDescription ? options.description : packageJSON.description,
    version: hasVersion ? options.version : 'v' + packageJSON.version,
  };
}
