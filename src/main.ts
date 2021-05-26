import fs from 'fs';
import libPath from 'path';

import colorette from 'colorette';
import commandLineArgs from 'command-line-args';
import commandLineUsage from 'command-line-usage';
import Table from 'table-layout';

import { InvalidArgDefinitionError, InvalidCommandError } from './errors';
import { deepMerge, deepSet } from './tools';
import { IArgDefinition, IOptions } from './types';

/**
 * Utility to define and parse command line arguments
 */
export function talentedArgs<TDestination, TCommands extends string = never>(
  options: IOptions<TDestination, TCommands>
) {
  const defs: IArgDefinition<TDestination, any>[] = [];

  const exports = new (class TalentedArgs {
    /**
     * Add an arg definition. Can be used in a builder-like pattern
     */
    add(definition: IArgDefinition<TDestination, any> | IArgDefinition<TDestination, any>[]): this {
      if (typeof definition !== 'object') {
        throw new InvalidArgDefinitionError('definitions must be given as objects or arrays');
      }

      if (Array.isArray(definition)) {
        for (const def of definition) {
          this.add(def);
        }
      } else {
        defs.push(definition);
      }

      return this;
    }

    /**
     * Execute parsing. Returns an object with parsed values.
     * NOTE: This can also halt the application and show the help page, in some cases
     */
    parseOrDie(argv?: string[]) {
      return options.commands ? this._parseWithCommands(argv) : this._parseSimple(argv);
    }

    _parseSimple(argv?: string[]) {
      if (options.help) {
        defs.push(options.help);
      }

      const result = commandLineArgs(defs, { argv });

      if (result.help) {
        return this._printHelpAndExit([
          {
            header: 'Options',
            optionList: defs,
          },
        ]);
      }

      setDestinations(defs, result);

      return result;
    }

    _parseWithCommands = (argv?: string[]) => {
      const commonDefs = [];
      const defsByCommand = {};

      for (const def of defs) {
        if (def.command) {
          const commands = Array.isArray(def.command) ? def.command : [def.command];
          for (const command of commands) {
            if (!options.commands[command]) {
              throw new InvalidCommandError(command, Object.keys(options.commands));
            }
            defsByCommand[command] = (defsByCommand[command] || []).concat(def);
          }
        } else {
          commonDefs.push(def);
        }
      }

      // Add help
      if (options.help) {
        commonDefs.push(options.help);
      }

      const result = commandLineArgs(commonDefs, {
        argv,
        stopAtFirstUnknown: true,
      });

      const unknownArgs = result._unknown || [];
      const command = unknownArgs.splice(0, 1)[0];

      if (result.help || !command) {
        // Show help for global application

        const commandsHelp = Object.keys(options.commands).map(command => {
          return {
            name: colorette.bold(command),
            summary: options.commands[command],
          };
        });

        return this._printHelpAndExit([
          {
            header: 'Usage',
            content: [
              `$ ${options.title} [-h, common options] <command> [-h, command-specific options]`,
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

      if (!options.commands[command]) {
        // Invalid command
        throw new InvalidCommandError(command, Object.keys(options.commands));
      }

      // Process the rest of flags for command

      const commandDefs = (defsByCommand[command] || []).concat(options.help || []);
      const commandOptions = commandLineArgs(commandDefs, {
        argv: unknownArgs,
      });

      if (commandOptions.help) {
        // Show help for selected command
        return this._printHelpAndExit([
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
      setDestinations(commandDefs, commandOptions);
      deepMerge(result, commandOptions);
      result.command = command;

      return result;
    };

    _printHelpAndExit(usageSections) {
      const packageInfo = loadPackageJSONFromDirSync();
      const logo = options.logo_path ? fs.readFileSync(options.logo_path, 'utf8') : null;
      const banner = generateBanner(
        options.title,
        options.description,
        logo,
        'v' + packageInfo.version
      );
      const help = commandLineUsage(usageSections);

      this._print(banner);
      this._print(help);
      this._exit();
    }

    _print(out) {
      console.log(out);
    }

    _exit(code = 0) {
      process.exit(code);
    }
  })();

  // Add default defs
  (options.defs || []).forEach((def, index) => {
    if (Array.isArray(def)) {
      throw new InvalidArgDefinitionError(
        `Definition #${index} is given as array instead of object. Did you forget to "splat" your definitions?`
      );
    }

    exports.add(def);
  });

  return exports;
}

/**
 * Apply "destination" from defs to parsed options. Mutates options
 */
function setDestinations<TDestination, TType>(
  defs: Array<IArgDefinition<TDestination, TType>>,
  options: IOptions<TDestination, any>
) {
  for (const def of defs) {
    if (def.destination !== undefined && def.destination !== def.name) {
      const value = options[def.name];
      delete options[def.name];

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
function generateBanner(title, description, logo, footer = '') {
  const table = new Table(
    [
      {
        left: ['', '', '', description, '', colorette.italic(footer)].join('\n'),
        right: logo ? colorette.cyan(logo) : '',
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
  lines[1] = colorette.bold(colorette.underline(title)) + lines[1].substr(title.length);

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
