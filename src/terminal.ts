import { IAttrColor, IAttrFlag, IPaint, ITextAttr, attrFlags } from './styling';
import { ITextTools } from './tools';

/**
 * Adapter for terminal-kit, loaded only when rendering or editing is needed.
 * Define and validate the subset of its untyped API used by this library.
 */

type ICapitalized<TColor extends string> = TColor extends `${infer TFirst}${infer TRest}`
  ? `${Uppercase<TFirst>}${TRest}`
  : never;

type IChainColor = Exclude<IAttrColor, 'default'>;
type IChainName = IAttrFlag | IChainColor | `bg${ICapitalized<IChainColor>}` | 'noFormat' | 'str';

/** Callable terminal style chain, such as `terminal.str.bold.cyan('text')`. */
export type IStyleChain = ((text: string) => string) & {
  readonly [name in IChainName]: IStyleChain;
};

/** Input stream used to read terminal keys. */
export interface ITerminalInput extends NodeJS.ReadableStream {
  isTTY?: boolean;
  setRawMode?(mode: boolean): unknown;
}

/** Output stream used to render terminal content. */
export interface ITerminalOutput extends NodeJS.WritableStream {
  isTTY?: boolean;
  columns?: number;
  rows?: number;
}

export interface ICreateTerminalOptions {
  stdin: ITerminalInput;
  stdout: ITerminalOutput;
  stderr: ITerminalOutput;
  generic: string;
  appId: string;
  isTTY: boolean;
  isSSH: boolean;
  processSigwinch: boolean;
}

/** Key event details accompanying the key name. */
export interface IKeyData {
  readonly isCharacter: boolean;
}

export type IKeyListener = (key: string, altKeys: readonly string[], data: IKeyData) => void;

export type IResizeListener = (width: number, height: number) => void;

/**
 * Mutable cell attributes accepted by terminal-kit.
 * Terminal-kit replaces color names with numbers in these objects.
 * Use `toKitAttr()` to give each widget a fresh copy rather than sharing theme attributes.
 */
export type IKitAttr = { -readonly [K in keyof ITextAttr]: ITextAttr[K] | number } & {
  defaultColor?: boolean;
  bgDefaultColor?: boolean;
  readonly [KIT_ATTR]: true;
};
declare const KIT_ATTR: unique symbol;

export function toKitAttr(attr: ITextAttr): IKitAttr {
  // The brand is type-only; copying the attributes supplies the runtime object.
  return { ...attr } as IKitAttr;
}

export interface IScreenCell {
  readonly char: string;
  readonly attr: Readonly<Record<string, unknown>>;
}

export interface IScreenBuffer {
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
  get(position: { x: number; y: number }): IScreenCell | null;
}

export interface IElement {
  readonly hasFocus: boolean;
  draw(): unknown;
  drawCursor(): unknown;

  /** Set `noDraw` to skip redrawing the document after destruction. */
  destroy(isSubDestroy?: boolean, noDraw?: boolean): void;
}

/** Text widget whose content can be updated in place. */
export interface ITextElement extends IElement {
  attr: IKitAttr;
  readonly outputWidth: number;

  /** One string per line. Set `dontDraw` to defer drawing. */
  setContent(content: readonly string[], hasMarkup: false, dontDraw: boolean): unknown;
}

export interface IElementOptions {
  parent: IElement;
  x: number;
  y: number;
  width: number;
  height: number;

  /** Defer drawing until all widgets have been created and the document can be drawn once. */
  noDraw: true;
}

export interface ITextOptions extends IElementOptions {
  /** One string per displayed line. */
  content: readonly string[];
  attr: IKitAttr;
}

export interface IButtonOptions extends IElementOptions {
  content: string;
  blurContent: string;
  focusContent: string;
  blurAttr: IKitAttr;
  focusAttr: IKitAttr;

  /** Widget key bindings. Empty because the model handles button navigation and actions. */
  keyBindings: Readonly<Record<string, string>>;
}

export interface IEditableTextBoxOptions extends IElementOptions {
  content: string;
  textAttr: IKitAttr;
  voidAttr: IKitAttr;

  /** Replacement character used to mask text. */
  hiddenContent?: string;

  /** Widget text editing actions. The model handles keys not listed here. */
  keyBindings: Readonly<Record<string, string>>;

  /** Redraw delay after a key press, in milliseconds. Zero redraws immediately. */
  debounceTimeout: number;
}

export interface IEditableTextBox extends IElement {
  readonly textBuffer: { moveToEndOfBuffer(): void };
  getValue(): string;
  on(event: 'change', listener: () => void): unknown;
}

export interface IDocument extends IElement {
  /** Rendered screen cells, available for inspection. */
  readonly inputDst: IScreenBuffer;

  /**
   * Forward a terminal key to the focused widget.
   * Emit a document key event if the widget does not handle it.
   */
  readonly onEventSourceKey: IKeyListener;

  /** Resize the document and redraw its widgets to match the terminal dimensions. */
  readonly onEventSourceResize: IResizeListener;

  giveFocusTo(element: IElement): unknown;
  on(event: 'key', listener: IKeyListener): unknown;
}

export interface IDocumentOptions {
  /** Document key bindings. Empty because the model handles navigation. */
  keyBindings: Readonly<Record<string, string>>;
  backgroundAttr: IKitAttr;

  /**
   * Preserve the terminal's existing input setup.
   * Without this option, document creation enables mouse tracking.
   */
  noInput: true;
}

export interface ITerminal {
  width: number;
  height: number;

  /** Whether terminal-kit has shut down and should stop using its streams. */
  shutdown: boolean;

  readonly str: IStyleChain;

  /** Enter the alternate screen with `true`, or restore the original screen with `false`. */
  fullscreen(options: boolean): unknown;

  /** Start reading keys with `{}`, or stop with `false`. */
  grabInput(options: false | Record<string, never>): unknown;

  hideCursor(hide?: boolean): unknown;
  styleReset(): unknown;
  createDocument(options: IDocumentOptions): IDocument;
  on(event: 'resize', listener: IResizeListener): unknown;
  on(event: 'key', listener: IKeyListener): unknown;
  off(event: 'resize', listener: IResizeListener): unknown;
  off(event: 'key', listener: IKeyListener): unknown;
  emit(event: 'key', key: string, altKeys: readonly string[], data: IKeyData): unknown;
}

export interface ITerminalGuess {
  readonly isSSH: boolean;
  readonly appId: string;
  readonly generic: string;
}

export interface ITerminalKit {
  createTerminal(options: ICreateTerminalOptions): ITerminal;
  /**
   * Detect terminal capabilities from the environment.
   * Set `unpipe` to detect capabilities even when process stdout is redirected,
   * because the editor may use a different terminal output stream.
   */
  guessTerminal(unpipe: boolean): ITerminalGuess;
  stringWidth(text: string): number;
  truncateString(text: string, maxWidth: number): string;
  wordWrapAnsi(text: string, width: number): string[];
  Text: new (options: ITextOptions) => ITextElement;
  Button: new (options: IButtonOptions) => IElement;
  EditableTextBox: new (options: IEditableTextBoxOptions) => IEditableTextBox;
}

const KIT_MEMBERS: readonly (keyof ITerminalKit)[] = [
  'createTerminal',
  'guessTerminal',
  'stringWidth',
  'truncateString',
  'wordWrapAnsi',
  'Text',
  'Button',
  'EditableTextBox',
];

function isTerminalKit(value: unknown): value is ITerminalKit {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate: Partial<Record<keyof ITerminalKit, unknown>> = value;
  return KIT_MEMBERS.every(member => typeof candidate[member] === 'function');
}

let loadedKit: ITerminalKit | undefined;

export function loadTerminalKit(): ITerminalKit {
  if (!loadedKit) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const kit: unknown = require('terminal-kit');
    if (!isTerminalKit(kit)) {
      throw new TypeError(
        'terminal-kit is installed in a version this library does not know how to use'
      );
    }
    loadedKit = kit;
  }
  return loadedKit;
}

// *********************************************************************************************************************

export function createTextTools(
  kit: ITerminalKit = loadTerminalKit(),
  /** Suffix added when text is truncated. */
  ellipsis = '…'
): ITextTools {
  const ellipsisWidth = kit.stringWidth(ellipsis);
  return {
    width: text => kit.stringWidth(text),
    // Trim padding added by terminal-kit, which can extend wrapped lines past the requested width.
    wrap: (text, width) =>
      text
        .split('\n')
        .flatMap(line => (line ? kit.wordWrapAnsi(line, Math.max(1, width)) : ['']))
        .map(line => line.trimEnd()),
    truncate: (text, width) => {
      if (kit.stringWidth(text) <= width) {
        return text;
      }
      return width <= ellipsisWidth
        ? kit.truncateString(text, Math.max(0, width))
        : kit.truncateString(text, width - ellipsisWidth) + ellipsis;
    },
  };
}

function capitalize<TColor extends string>(color: TColor): ICapitalized<TColor>;
function capitalize(color: string): string {
  return color.charAt(0).toUpperCase() + color.slice(1);
}

/** Create a painter using the terminal's styling escape sequences. */
export function createPaint(terminal: ITerminal): IPaint {
  return (rawText: string, attr: ITextAttr) => {
    // Disable format interpretation so literal % and ^ characters are preserved.
    let chain = terminal.str.noFormat;
    if (attr.color !== 'default') {
      chain = chain[attr.color];
    }
    if (attr.bgColor !== 'default') {
      chain = chain[`bg${capitalize(attr.bgColor)}`];
    }
    for (const flag of attrFlags(attr)) {
      chain = chain[flag];
    }
    return chain(rawText);
  };
}

// *********************************************************************************************************************

/** Fallback dimensions when the terminal does not report a valid size. */
const FALLBACK_SIZE = { width: 80, height: 24 } as const;

/** Fallback terminal capabilities when styling is explicitly requested without a capable terminal. */
const FALLBACK_TERMINAL = 'xterm-256color';

/** Process events that terminal-kit subscribes to and the session must later release. */
const HOOKED_PROCESS_EVENTS = ['exit', 'asyncExit', 'beforeExit', 'SIGWINCH'] as const;

type IListener = (...args: unknown[]) => void;

interface IListenerSource {
  listeners(event: string): unknown[];
  removeListener(event: string, listener: IListener): unknown;
}

function isListener(value: unknown): value is IListener {
  return typeof value === 'function';
}

/**
 * Run a callback and track the listeners it adds.
 * Return a cleanup function that removes only those listeners, preserving listeners added later.
 */
function trackAddedListeners<TResult>(
  source: IListenerSource,
  events: readonly string[],
  add: () => TResult
): { result: TResult; remove: () => void } {
  const before = new Map(events.map(event => [event, new Set(source.listeners(event))]));
  const result = add();
  const added = events.flatMap(event =>
    source
      .listeners(event)
      .filter(listener => !before.get(event)?.has(listener))
      .filter(isListener)
      .map(listener => ({ event, listener }))
  );
  return {
    result,
    remove: () => {
      for (const { event, listener } of added) {
        source.removeListener(event, listener);
      }
    },
  };
}

export interface ITerminalSession {
  readonly kit: ITerminalKit;
  readonly terminal: ITerminal;

  /**
   * Stop terminal-kit from using the streams and remove session listeners.
   * The caller must restore any screen or input mode changes before releasing the session.
   */
  release(): void;
}

/** Create a separate terminal instance for a session on the supplied streams. */
export function openTerminal(
  stdin: ITerminalInput,
  stdout: ITerminalOutput,
  kit: ITerminalKit = loadTerminalKit(),
  /** Use fallback styling capabilities if terminal detection reports an incapable terminal. */
  forceCapable = false
): ITerminalSession {
  const guess = kit.guessTerminal(true);
  const incapable = guess.generic === 'none' || guess.generic === 'dumb';

  // Track terminal-kit's process and output listeners so release removes only this session's listeners.
  const onProcess = trackAddedListeners(process, HOOKED_PROCESS_EVENTS, () =>
    trackAddedListeners(stdout, ['resize'], () =>
      kit.createTerminal({
        stdin,
        stdout,
        stderr: stdout,
        generic: forceCapable && incapable ? FALLBACK_TERMINAL : guess.generic,
        appId: forceCapable && incapable ? FALLBACK_TERMINAL : guess.appId,
        isTTY: true,
        isSSH: guess.isSSH,
        processSigwinch: false,
      })
    )
  );
  const onOutput = onProcess.result;
  const terminal = onOutput.result;

  if (
    !(
      terminal.width > 0 &&
      terminal.height > 0 &&
      Number.isFinite(terminal.width + terminal.height)
    )
  ) {
    // Use stream dimensions or fallback values when terminal-kit cannot determine the size,
    // as can happen with redirected streams or terminals that omit their dimensions.
    terminal.width = stdout.columns || FALLBACK_SIZE.width;
    terminal.height = stdout.rows || FALLBACK_SIZE.height;
  }

  return {
    kit,
    terminal,
    release: () => {
      terminal.shutdown = true;
      onProcess.remove();
      onOutput.remove();
    },
  };
}
