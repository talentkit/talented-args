import { PassThrough } from 'node:stream';

import { ICompiledSchema, compileSchema } from '../src/compile';
import { IBuilder, IShape, createBuilder } from '../src/descriptors';
import { IAppInfo, IOptions, normalizeAndValidateOptions } from '../src/options';
import { bindTokens } from '../src/parse';
import { IRuntime } from '../src/program';
import { IRemembered } from '../src/remember';
import { IResolvedStyles } from '../src/styling';
import {
  IScreenBuffer,
  ITerminalInput,
  ITerminalOutput,
  ITerminalSession,
  openTerminal,
} from '../src/terminal';
import { ITuiOptions, TuiScreen } from '../src/tui';
import { ITuiOutcome } from '../src/tui_model';

/** Compile a definition as `talentedArgs()` does and expose the schema and options for tests. */
export function compile(
  options: IOptions,
  define: (ta: IBuilder) => IShape
): { schema: ICompiledSchema; styles: IResolvedStyles } {
  const normalized = normalizeAndValidateOptions(options);
  return {
    schema: compileSchema(define(createBuilder()), normalized),
    styles: normalized.styles,
  };
}

// *********************************************************************************************************************

export interface IFakeOutput extends ITerminalOutput {
  /** Collected stream output. */
  written(): string;
}

/** In-memory output stream with configurable terminal dimensions and captured writes. */
export function createFakeOutput(columns: number, rows: number, isTTY = true): IFakeOutput {
  const chunks: string[] = [];
  const stream = new PassThrough();
  stream.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  return Object.assign(stream, { columns, rows, isTTY, written: () => chunks.join('') });
}

export interface IFakeInput extends ITerminalInput {
  /** Last requested raw mode, or `null` before any request. */
  rawMode(): boolean | null;
}

export function createFakeInput(isTTY = true): IFakeInput {
  let raw: boolean | null = null;
  const stream = new PassThrough();
  return Object.assign(stream, {
    isTTY,
    setRawMode: (mode: boolean) => {
      raw = mode;
      return stream;
    },
    rawMode: () => raw,
  });
}

// *********************************************************************************************************************

/** Exception thrown by the fake runtime instead of terminating the process. */
export class ExitSignal extends Error {
  constructor(public code: number) {
    super(`exit ${code}`);
  }
}

export interface IFakeRuntime extends IRuntime {
  readonly stdin: IFakeInput;
  readonly stdout: IFakeOutput;
  readonly stderr: IFakeOutput;

  /** Options captured for each opened interactive session. */
  readonly tuiRuns: ITuiOptions[];

  /** Captured clipboard text and the terminal output stream supplied for fallback copying. */
  readonly copies: { text: string; terminal: ITerminalOutput }[];
}

export interface IFakeRuntimeOptions {
  /** Which streams report being terminals. Defaults to `true` for all streams. */
  tty?: { stdin?: boolean; stdout?: boolean; stderr?: boolean };
  env?: NodeJS.ProcessEnv;

  /** Simulated editor outcome. Defaults to cancellation. */
  tui?: (options: ITuiOptions) => ITuiOutcome;

  /** Simulated clipboard confirmation. Defaults to `true`. */
  clipboard?: boolean;
}

export function createFakeRuntime(options: IFakeRuntimeOptions = {}): IFakeRuntime {
  const tuiRuns: ITuiOptions[] = [];
  const copies: IFakeRuntime['copies'] = [];
  return {
    stdin: createFakeInput(options.tty?.stdin ?? true),
    stdout: createFakeOutput(80, 24, options.tty?.stdout ?? true),
    stderr: createFakeOutput(80, 24, options.tty?.stderr ?? true),
    // Disable colors by default; tests requiring styling override the environment.
    env: options.env ?? { TERM: 'xterm-256color', LANG: 'en_US.UTF-8', NO_COLOR: '1' },
    mainFilename: undefined,
    exit: code => {
      throw new ExitSignal(code);
    },
    runTui: tuiOptions => {
      tuiRuns.push(tuiOptions);
      return Promise.resolve(options.tui ? options.tui(tuiOptions) : { kind: 'cancel' });
    },
    copyToClipboard: (text, terminal) => {
      copies.push({ text, terminal });
      return Promise.resolve(options.clipboard ?? true);
    },
    tuiRuns,
    copies,
  };
}

/** Run an action that exits through the fake runtime and return its exit code. */
export async function exitCodeOf(run: () => Promise<unknown>): Promise<number> {
  try {
    await run();
  } catch (err) {
    if (err instanceof ExitSignal) {
      return err.code;
    }
    throw err;
  }
  throw new Error('Expected the program to exit, but it carried on');
}

// *********************************************************************************************************************

export const TEST_APP_INFO: IAppInfo = {
  title: 'Test app',
  description: 'An app that exists for tests',
  version: 'v1.2.3',
  logo: [],
  logoPosition: 'right',
};

export interface ITestScreen {
  readonly screen: TuiScreen;
  readonly session: ITerminalSession;
  readonly stdin: IFakeInput;
  readonly stdout: IFakeOutput;
  readonly finished: Promise<ITuiOutcome>;

  /** Press terminal-kit key names. Single character keys insert text. */
  press(...keys: string[]): Promise<void>;

  /** Insert text one character at a time. */
  type(text: string): Promise<void>;

  /** Send keys without waiting for redraws, simulating pasted or rapidly typed input. */
  burst(...keys: string[]): Promise<void>;

  /** Resize the simulated terminal. */
  resize(columns: number, rows: number): Promise<void>;

  /** Rendered screen lines with trailing spaces removed. */
  lines(): string[];

  /** Cell attributes at the specified position. */
  attrAt(x: number, y: number): ICellLook;

  /** Position and attributes of the first occurrence of text on screen. */
  find(text: string): { x: number; y: number; look: ICellLook };

  /** Terminal cursor position. */
  cursor(): { x: number; y: number };
}

/** Cell attributes compared by screen assertions. */
export interface ICellLook {
  color: number | 'default';
  bgColor: number | 'default';
  bold: boolean;
  dim: boolean;
  underline: boolean;
  inverse: boolean;
}

function lookOf(buffer: IScreenBuffer, x: number, y: number): ICellLook {
  const attr = buffer.get({ x, y })?.attr ?? {};
  const color = (key: string, defaultKey: string) => {
    const value = attr[key];
    return attr[defaultKey] === true || typeof value !== 'number' ? 'default' : value;
  };
  return {
    color: color('color', 'defaultColor'),
    bgColor: color('bgColor', 'bgDefaultColor'),
    bold: attr['bold'] === true,
    dim: attr['dim'] === true,
    underline: attr['underline'] === true,
    inverse: attr['inverse'] === true,
  };
}

/** Allow callbacks queued for this event loop turn to finish. */
export function settle(): Promise<void> {
  return new Promise(resolve => setImmediate(() => setImmediate(resolve)));
}

export interface ITestScreenOptions {
  columns?: number;
  rows?: number;
  tokens?: readonly string[];
  appInfo?: IAppInfo;
  env?: NodeJS.ProcessEnv;
  executable?: string;
  remembered?: IRemembered;
}

/** Open the editor with real terminal-kit widgets on an in-memory terminal. */
export function openTestScreen(
  compiled: { schema: ICompiledSchema; styles: IResolvedStyles },
  options: ITestScreenOptions = {}
): ITestScreen {
  const stdin = createFakeInput();
  const stdout = createFakeOutput(options.columns ?? 80, options.rows ?? 24);

  const bound = bindTokens(compiled.schema, options.tokens ?? []);
  if (bound.kind !== 'bound') {
    throw new Error('Test screen needs tokens that do not ask for help');
  }

  const session = openTerminal(stdin, stdout, undefined, true);
  const screen = new TuiScreen(
    {
      schema: compiled.schema,
      seed: bound.binding,
      commandChosen: !bound.needsCommand && bound.binding.command !== null,
      remembered: options.remembered ?? null,
      appInfo: options.appInfo ?? TEST_APP_INFO,
      executable: options.executable ?? 'app',
      styles: compiled.styles,
      stdin,
      stdout,
      env: options.env ?? { TERM: 'xterm-256color', LANG: 'en_US.UTF-8' },
    },
    session
  );

  const { terminal } = session;
  const buffer = () => screen.screen;

  const lines = () => {
    const result: string[] = [];
    for (let y = 0; y < buffer().height; y++) {
      let line = '';
      for (let x = 0; x < buffer().width; x++) {
        line += buffer().get({ x, y })?.char ?? ' ';
      }
      result.push(line.trimEnd());
    }
    return result;
  };

  return {
    screen,
    session,
    stdin,
    stdout,
    finished: screen.finished(),
    press: async (...keys) => {
      for (const key of keys) {
        terminal.emit('key', key, [], { isCharacter: [...key].length === 1 });
        await settle();
      }
    },
    type: async text => {
      for (const char of text) {
        terminal.emit('key', char, [], { isCharacter: true });
      }
      await settle();
    },
    burst: async (...keys) => {
      for (const key of keys) {
        terminal.emit('key', key, [], { isCharacter: [...key].length === 1 });
      }
      // Wait for each key's pending redraw before sending the next key.
      for (let turn = 0; turn <= keys.length; turn++) {
        await settle();
      }
    },
    resize: async (columns, rows) => {
      stdout.columns = columns;
      stdout.rows = rows;
      stdout.emit('resize');
      await settle();
    },
    lines,
    attrAt: (x, y) => lookOf(buffer(), x, y),
    find: text => {
      const all = lines();
      for (let y = 0; y < all.length; y++) {
        const x = (all[y] ?? '').indexOf(text);
        if (x >= 0) {
          return { x, y, look: lookOf(buffer(), x, y) };
        }
      }
      throw new Error(`"${text}" is not on screen:\n${all.join('\n')}`);
    },
    cursor: () => ({ x: buffer().cx, y: buffer().cy }),
  };
}
