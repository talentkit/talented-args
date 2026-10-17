import libPath from 'node:path';

import { copyToClipboard } from './clipboard';
import { ICompiledCommand, ICompiledSchema, compileSchema } from './compile';
import { IBuilder, ICommandTokens, IParsed, IShape, createBuilder } from './descriptors';
import { FALLBACK_WIDTH, IDisplayContext, renderHelp, renderIssues } from './display';
import { DefinitionError, EXIT_CODES, IUsageIssue, UsageError } from './errors';
import {
  IAppInfo,
  INormalizedOptions,
  IOptions,
  getAppInfo,
  getPackageName,
  normalizeAndValidateOptions,
} from './options';
import { IBinding, bindTarget, bindTokens, resolveBinding } from './parse';
import {
  IRememberStore,
  createFileStore,
  defaultRememberPath,
  fileNameOf,
  rememberRun,
  sanitizeRemembered,
} from './remember';
import {
  IBlock,
  ICustomization,
  ITuiSections,
  formatSection,
  formatters,
  normalizeCustomization,
} from './sections';
import { IPaint, createStyleSpecPainter, paintNothing } from './styling';
import {
  ITerminalInput,
  ITerminalOutput,
  createPaint,
  createTextTools,
  openTerminal,
} from './terminal';
import { quoteList } from './tools';
import { ITuiOptions, runTui } from './tui';
import { ITuiOutcome } from './tui_model';

/**
 * Result of synchronous parsing: parsed arguments, a help request,
 * a missing command, or an interactive mode request.
 */
export type IParseResult<TArgs, TCommandToken extends string = string> =
  | {
      /** Arguments are complete and valid. */
      readonly kind: 'parsed';
      readonly args: TArgs;

      /** Selected command token, or `null` when running without a command. */
      readonly command: TCommandToken | null;
    }
  | {
      /** Help was requested. */
      readonly kind: 'help';

      /** Command token to show help for, or `null` for program help. */
      readonly command: TCommandToken | null;
    }
  | {
      /** No command was supplied, but the program requires one. */
      readonly kind: 'needs-command';
    }
  | {
      /** Interactive mode was explicitly requested. */
      readonly kind: 'interactive';
      readonly command: TCommandToken | null;
    };

export interface IHelpOptions {
  /** Help layout width in terminal columns. Defaults to 80. */
  width?: number | undefined;

  /** Include terminal styling escape codes. Defaults to `false`. */
  color?: boolean | undefined;

  /**
   * Executable shown in usage examples.
   * Defaults to the `executable` option, then the application script's filename.
   */
  executable?: string | undefined;
}

/**
 * Process streams, environment, and actions used by `parseOrDie()`.
 * Injectable so tests can exercise the flow without using the real process.
 */
export interface IRuntime {
  readonly stdin: ITerminalInput;
  readonly stdout: ITerminalOutput;
  readonly stderr: ITerminalOutput;
  readonly env: NodeJS.ProcessEnv;

  /** Application script path, used to infer its executable name and locate package metadata. */
  readonly mainFilename: string | undefined;

  exit(code: number): never;
  runTui(options: ITuiOptions): Promise<ITuiOutcome>;

  /**
   * Copy text through a system clipboard tool or a terminal escape sequence.
   * Returns `true` only when a clipboard tool reports success.
   */
  copyToClipboard(text: string, terminal: ITerminalOutput): Promise<boolean>;
}

function processRuntime(): IRuntime {
  return {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
    mainFilename: require.main?.filename,
    exit: code => process.exit(code),
    runTui,
    copyToClipboard: (text, terminal) => copyToClipboard(text, terminal, process.env),
  };
}

function isSet(value: string | undefined): value is string {
  return value !== undefined && value !== '' && value !== '0' && value.toLowerCase() !== 'false';
}

/** Whether output should include terminal colors, based on the stream and environment. */
export function wantsColor(stream: ITerminalOutput, env: NodeJS.ProcessEnv): boolean {
  if (env['NO_COLOR'] !== undefined && env['NO_COLOR'] !== '') {
    return false;
  }
  if (isSet(env['FORCE_COLOR'])) {
    return true;
  }
  if (isSet(env['CI']) || !env['TERM'] || env['TERM'] === 'dumb') {
    // Disable colors in CI or when terminal capabilities are unknown.
    return false;
  }
  return stream.isTTY === true;
}

/**
 * Terminal output stream for interactive mode, preferring stdout over stderr.
 * Returns `null` without terminal input, in CI, or when no suitable output terminal is available.
 */
export function interactiveStream(runtime: IRuntime): ITerminalOutput | null {
  const { stdin, stdout, stderr, env } = runtime;
  if (stdin.isTTY !== true || isSet(env['CI']) || !env['TERM'] || env['TERM'] === 'dumb') {
    return null;
  }
  // Use stderr when stdout is redirected, keeping normal program output separate from the editor.
  return stdout.isTTY === true ? stdout : stderr.isTTY === true ? stderr : null;
}

/** Message describing clipboard confirmation and masked values after a copy. */
function copyNote(copied: boolean, masked: readonly string[]): string {
  const notes = copied ? ['Copied to the clipboard.'] : [];
  const names = quoteList(masked);
  if (masked.length === 1) {
    notes.push(
      copied
        ? `The value of ${names} is hidden above, the copy has it.`
        : `The value of ${names} is hidden, put it back in before running the command.`
    );
  } else if (masked.length > 1) {
    notes.push(
      copied
        ? `Values of ${names} are hidden above, the copy has them.`
        : `Values of ${names} are hidden, put them back in before running the command.`
    );
  }
  return notes.join(' ');
}

function write(stream: ITerminalOutput, text: string): Promise<void> {
  return new Promise(resolve => {
    stream.write(text, () => resolve());
  });
}

// *********************************************************************************************************************

/**
 * Program created with `talentedArgs()`.
 * Parses arguments and provides help and an interactive editor.
 */
export class TalentedArgs<TShape extends IShape> {
  private readonly options: INormalizedOptions;
  private readonly schema: ICompiledSchema;
  private appInfo: IAppInfo | undefined;
  private customization: ICustomization = {};

  constructor(
    options: IOptions,
    define: (ta: IBuilder) => TShape,
    private readonly runtime: IRuntime = processRuntime()
  ) {
    this.options = normalizeAndValidateOptions(options);
    if (typeof define !== 'function') {
      throw new DefinitionError(
        `args are defined in a callback: talentedArgs(options, ta => ({ port: ta.arg(['--port'], 'Port to use') }))`
      );
    }
    this.schema = compileSchema(define(createBuilder()), this.options);
  }

  /**
   * Parse argument tokens synchronously, excluding the Node executable and script paths.
   * Returns parsed arguments or reports a help request, missing command, or interactive request.
   * Throws `UsageError` for invalid input without printing, exiting, or opening the editor.
   */
  parse(tokens: readonly string[]): IParseResult<IParsed<TShape>, ICommandTokens<TShape>> {
    const outcome = bindTokens(this.schema, tokens);
    if (outcome.kind === 'help') {
      return { kind: 'help', command: this.tokenOf(outcome.command) };
    }

    const { binding } = outcome;
    if (outcome.interactive === true) {
      return { kind: 'interactive', command: this.tokenOf(binding.command) };
    }
    if (outcome.needsCommand) {
      return { kind: 'needs-command' };
    }
    return {
      kind: 'parsed',
      args: this.resolve(binding),
      command: this.tokenOf(binding.command),
    };
  }

  /**
   * Parse `process.argv` and return the arguments, opening interactive mode when requested
   * or when the missing command policy requires it. The first two array entries are skipped.
   *
   * Prints help and exits with code 0 when requested. Prints usage errors and exits with code 1.
   * Cancelling interactive mode exits with code 130. Copying a command exits with code 0.
   * Returns normally after successful parsing or submission from the editor.
   */
  async parseOrDie(argv: readonly string[] = process.argv): Promise<IParsed<TShape>> {
    const { runtime, schema } = this;
    const tokens = argv.slice(2);
    const executable = this.executableName(argv[1]);
    // Find a mentioned command to choose the help hint if parsing fails.
    const mentioned =
      tokens
        .map(token => schema.commandsByToken.get(token))
        .find(command => command !== undefined) ?? null;

    try {
      const outcome = bindTokens(schema, tokens);
      if (outcome.kind === 'help') {
        await write(
          runtime.stdout,
          this.renderHelpFor(runtime.stdout, executable, outcome.command) + '\n'
        );
        return runtime.exit(EXIT_CODES.help);
      }

      let { binding } = outcome;
      const asked = outcome.interactive === true;
      const opensByItself =
        outcome.needsCommand &&
        outcome.interactive !== false &&
        this.options.missingCommandPolicy === 'tui';
      if (asked || opensByItself) {
        const stream = interactiveStream(runtime);
        if (stream) {
          const store = this.rememberStore();
          const remembered = store ? sanitizeRemembered(await store.load()) : null;
          const result = await runtime.runTui({
            schema,
            seed: binding,
            commandChosen: !outcome.needsCommand && binding.command !== null,
            remembered,
            appInfo: this.getAppInfo(),
            sections: this.tuiSections(),
            executable,
            styles: this.options.styles,
            stdin: runtime.stdin,
            stdout: stream,
            env: runtime.env,
          });
          if (result.kind === 'cancel') {
            return runtime.exit(EXIT_CODES.cancelled);
          }

          const picked =
            result.command === null ? null : schema.commandsByToken.get(result.command);
          if (picked === undefined) {
            throw new TypeError(`interactive mode picked a command that does not exist`);
          }
          const ran = bindTarget(schema, picked, result.tokens);
          if (result.kind === 'copy') {
            // Write the displayed command to stdout so it can be copied from the terminal or redirected to a file.
            await write(runtime.stdout, result.shown + '\n');
            const copied = await runtime.copyToClipboard(result.text, stream);
            const note = copyNote(copied, result.masked);
            if (note) {
              await write(runtime.stderr, note + '\n');
            }
            // Save copied commands for the next interactive session, just like submitted commands.
            if (store?.save) {
              await store.save(rememberRun(schema, remembered ?? {}, ran));
            }
            return runtime.exit(EXIT_CODES.copied);
          }

          const args = this.resolve(ran, true);
          if (store?.save) {
            await store.save(rememberRun(schema, remembered ?? {}, ran));
          }
          return args;
        }

        if (asked) {
          throw new UsageError([
            {
              code: 'not_interactive',
              message:
                'Interactive mode needs a terminal. It can not be used when input or output is redirected, or in CI',
              option: '--interactive',
            },
          ]);
        }
      }

      if (outcome.needsCommand) {
        await write(runtime.stderr, this.renderHelpFor(runtime.stderr, executable, null) + '\n');
        throw new UsageError([
          { code: 'unknown_command', message: 'No command was given', option: null },
        ]);
      }

      binding = outcome.binding;
      return this.resolve(binding);
    } catch (err) {
      if (!(err instanceof UsageError)) {
        throw err;
      }
      await write(runtime.stderr, this.renderIssuesFor(err.issues, executable, mentioned));
      return runtime.exit(EXIT_CODES.usage);
    }
  }

  /**
   * Return help text for the program, or for the supplied command token.
   * Does not print or exit. Use `options` to set the width, styling, and displayed executable.
   */
  help(command: ICommandTokens<TShape> | null = null, options: IHelpOptions = {}): string {
    let compiled: ICompiledCommand | null = null;
    if (command !== null) {
      compiled = this.schema.commandsByToken.get(command) ?? null;
      if (!compiled) {
        throw new DefinitionError(`there is no command "${command}" to show help for`);
      }
    }

    let paint = paintNothing;
    if (options.color) {
      const session = openTerminal(this.runtime.stdin, this.runtime.stdout, undefined, true);
      paint = createPaint(session.terminal);
      session.release();
    }
    return renderHelp(
      this.displayContext(
        paint,
        options.width ?? FALLBACK_WIDTH,
        options.executable ?? this.executableName(undefined)
      ),
      compiled
    );
  }

  /**
   * Return a copy of the program with changes to how it looks, such as `formatSection`.
   * Settings from an earlier `customize()` call stay unless they are given again.
   *
   * @example
   * ```typescript
   * const program = talentedArgs(options, define).customize({
   *   formatSection: (content, { type, command }) => {
   *     if (type === 'footer' && command === 'serve') {
   *       content.push(formatters.title('Examples'), formatters.row('my-app serve -p 80', 'Serve on port 80'));
   *     }
   *   },
   * });
   * ```
   */
  customize(customization: ICustomization<ICommandTokens<TShape>>): TalentedArgs<TShape> {
    const copy: TalentedArgs<TShape> = Object.create(TalentedArgs.prototype);
    Object.assign(copy, this, {
      customization: { ...this.customization, ...normalizeCustomization(customization) },
    });
    return copy;
  }

  // *******************************************************************************************************************

  /** Formatted header and footer of interactive mode, for each entry it can show. */
  private tuiSections(): ITuiSections {
    const sections = new Map<string | null, { header: IBlock[]; footer: IBlock[] }>();
    const tokens = [
      ...(this.schema.rootRunnable ? [null] : []),
      ...this.schema.commands.map(command => command.token),
    ];
    for (const command of tokens) {
      const context = { command, interactive: true } as const;
      sections.set(command, {
        header: formatSection(this.customization, [formatters.banner()], {
          ...context,
          type: 'header',
        }),
        footer: formatSection(this.customization, [], { ...context, type: 'footer' }),
      });
    }
    return sections;
  }

  private tokenOf(command: ICompiledCommand | null): ICommandTokens<TShape> | null {
    // The compiled schema has the command tokens from TShape; TypeScript cannot infer that relationship.
    return command ? (command.token as ICommandTokens<TShape>) : null;
  }

  /**
   * Convert supplied values, check requirements, and build the result.
   * Throws `UsageError` for missing or invalid values.
   * @param interactive Whether the values were assembled in interactive mode.
   */
  private resolve(binding: IBinding, interactive = false): IParsed<TShape> {
    const resolved = resolveBinding(this.schema, binding, interactive);
    if (!resolved.ok) {
      throw new UsageError(resolved.issues);
    }
    // The runtime schema and IParsed<TShape> come from the same definition.
    // TypeScript cannot prove that correspondence, so the result is asserted here.
    return resolved.args as IParsed<TShape>;
  }

  private executableName(scriptPath: string | undefined): string {
    return (
      this.options.executable ??
      (libPath.basename(scriptPath ?? this.runtime.mainFilename ?? '') || 'program')
    );
  }

  /** Resolve the configured state file or custom store. Returns `null` when remembering is disabled. */
  private rememberStore(): IRememberStore | null {
    const { remember } = this.options;
    if (remember === null || typeof remember === 'object') {
      return remember;
    }
    if (typeof remember === 'string') {
      return createFileStore(libPath.resolve(remember));
    }

    // Prefer the package identifier over the display name when choosing a state directory.
    const name = getPackageName(this.runtime.mainFilename) ?? this.options.name ?? '';
    if (!fileNameOf(name)) {
      throw new DefinitionError(
        `"remember: true" names the file after the program, and this one has no name. ` +
          `Give it a "name", or give "remember" the path of a file`
      );
    }
    return createFileStore(defaultRememberPath(name, this.runtime.env, process.platform));
  }

  private getAppInfo(): IAppInfo {
    this.appInfo = this.appInfo ?? getAppInfo(this.options, this.runtime.mainFilename);
    return this.appInfo;
  }

  private displayContext(paint: IPaint, width: number, executable: string): IDisplayContext {
    return {
      schema: this.schema,
      appInfo: this.getAppInfo(),
      executable,
      painter: createStyleSpecPainter(this.options.styles, paint),
      text: createTextTools(),
      width,
      customization: this.customization,
    };
  }

  /** Choose output styling and width for the stream. Nonterminal output uses plain text and a fallback width. */
  private streamDisplay(stream: ITerminalOutput): { paint: IPaint; width: number } {
    if (!wantsColor(stream, this.runtime.env)) {
      return {
        paint: paintNothing,
        width: stream.isTTY ? stream.columns ?? FALLBACK_WIDTH : FALLBACK_WIDTH,
      };
    }
    const session = openTerminal(this.runtime.stdin, stream, undefined, true);
    const paint = createPaint(session.terminal);
    // Release the session after obtaining its color escape sequences.
    session.release();
    return { paint, width: stream.isTTY ? stream.columns ?? FALLBACK_WIDTH : FALLBACK_WIDTH };
  }

  private renderHelpFor(
    stream: ITerminalOutput,
    executable: string,
    command: ICompiledCommand | null
  ): string {
    const { paint, width } = this.streamDisplay(stream);
    return renderHelp(this.displayContext(paint, width, executable), command);
  }

  private renderIssuesFor(
    issues: readonly IUsageIssue[],
    executable: string,
    command: ICompiledCommand | null
  ): string {
    const { paint } = this.streamDisplay(this.runtime.stderr);
    return renderIssues(
      issues,
      createStyleSpecPainter(this.options.styles, paint),
      executable,
      command
    );
  }
}

/** Parsed argument type for a program: `type IArgs = TalentedParsedArgs<typeof program>`. */
export type IParsedArgs<TProgram> = TProgram extends TalentedArgs<infer TShape>
  ? IParsed<TShape>
  : never;

// *********************************************************************************************************************

/**
 * Define a command line program and infer its parsed result type from the callback's return value.
 * @param options Display metadata, styles, and parsing behavior.
 * @param define Callback receiving a builder. Return an object containing argument, flag,
 * command, group, and metadata definitions in the structure your program should receive.
 * @example
 * ```typescript
 * talentedArgs(options, ta => ({ port: ta.arg(['-p', '--port'], 'Port to use', Number) }));
 * ```
 */
export function talentedArgs<TShape extends IShape>(
  options: IOptions,
  define: (ta: IBuilder) => TShape
): TalentedArgs<TShape> {
  return new TalentedArgs<TShape>(options, define);
}
