import { ICompiledSchema } from './compile';
import { IAppInfo } from './options';
import { IBinding } from './parse';
import { IRemembered } from './remember';
import { ITuiSections } from './sections';
import { IResolvedStyles, ITextAttr } from './styling';
import {
  IDocument,
  IEditableTextBox,
  IElement,
  IKeyData,
  ITerminalInput,
  ITerminalOutput,
  ITerminalSession,
  ITextElement,
  createTextTools,
  openTerminal,
  toKitAttr,
} from './terminal';
import { ITextTools, createDeferred } from './tools';
import {
  ASCII_GLYPHS,
  IFocusTarget,
  IGlyphs,
  IScrollState,
  ITuiTheme,
  UNICODE_GLYPHS,
  createTheme,
  layoutTui,
  messageOf,
  sameTarget,
} from './tui_layout';
import { ITuiField, ITuiOutcome, TuiModel } from './tui_model';

/**
 * Terminal implementation of the interactive editor.
 * Create and position terminal-kit widgets, and route unhandled keys to the model.
 */

export interface ITuiOptions {
  readonly schema: ICompiledSchema;

  /** Command line binding used to prefill fields. */
  readonly seed: IBinding;

  /** An explicit command line selection starts the editor in its fields panel. */
  readonly commandChosen: boolean;

  /** Saved or initial interactive values. `null` when remembering is disabled or no state was loaded. */
  readonly remembered: IRemembered | null;

  readonly appInfo: IAppInfo;

  /** Formatted header and footer for each command. Without it, the header is just the banner. */
  readonly sections?: ITuiSections | undefined;

  readonly executable: string;
  readonly styles: IResolvedStyles;
  readonly stdin: ITerminalInput;
  readonly stdout: ITerminalOutput;
  readonly env: NodeJS.ProcessEnv;
}

/** Text editing actions handled by field widgets. Other keys are routed to the model. */
const TEXT_EDIT_KEYS: Readonly<Record<string, string>> = {
  BACKSPACE: 'backDelete',
  DELETE: 'delete',
  LEFT: 'backward',
  RIGHT: 'forward',
  CTRL_LEFT: 'startOfWord',
  CTRL_RIGHT: 'endOfWord',
  HOME: 'startOfLine',
  END: 'endOfLine',
  CTRL_A: 'startOfLine',
  CTRL_E: 'endOfLine',
};

const NO_KEYS: Readonly<Record<string, string>> = {};

/** Signals requiring terminal restoration before process exit. */
const FATAL_SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;

/** Whether the configured locale indicates UTF-8 support for Unicode glyphs. */
export function supportsUnicode(env: NodeJS.ProcessEnv): boolean {
  const locale = env['LC_ALL'] || env['LC_CTYPE'] || env['LANG'] || '';
  return /utf-?8/i.test(locale);
}

export class TuiScreen {
  public readonly model: TuiModel;

  private readonly terminal: ITerminalSession['terminal'];
  private readonly kit: ITerminalSession['kit'];
  private readonly document: IDocument;
  private readonly theme: ITuiTheme;
  private readonly glyphs: IGlyphs;
  private readonly text: ITextTools;
  private readonly scroll: IScrollState = { commands: 0, fields: 0, picker: 0 };

  private elements: IElement[] = [];
  private focusedBox: IEditableTextBox | null = null;
  private previewElement: ITextElement | null = null;
  private messageElement: ITextElement | null = null;
  private messageSignElement: ITextElement | null = null;
  private hintElements = new Map<ITuiField, ITextElement>();
  private hintSignElements = new Map<ITuiField, ITextElement>();

  private renderPending = false;
  private keyQueue: { key: string; altKeys: readonly string[]; data: IKeyData }[] = [];
  private closed = false;
  private restored = false;
  private readonly cleanups: (() => void)[] = [];
  private readonly result = createDeferred<ITuiOutcome>();

  constructor(private readonly options: ITuiOptions, private readonly session: ITerminalSession) {
    this.terminal = session.terminal;
    this.kit = session.kit;
    this.theme = createTheme(options.styles);
    this.glyphs = supportsUnicode(options.env) ? UNICODE_GLYPHS : ASCII_GLYPHS;
    this.text = createTextTools(session.kit, this.glyphs.ellipsis);
    this.model = new TuiModel(options.schema, options.seed, {
      executable: options.executable,
      commandChosen: options.commandChosen,
      maskChar: this.glyphs.mask,
      remembered: options.remembered,
    });

    try {
      this.terminal.fullscreen(true);
      this.terminal.grabInput({});
      this.document = this.terminal.createDocument({
        keyBindings: NO_KEYS,
        backgroundAttr: toKitAttr(this.theme.text),
        noInput: true,
      });
    } catch (err) {
      // Restore the terminal if initialization fails after entering the alternate screen.
      this.closed = true;
      this.restoreTerminal();
      throw err;
    }

    // Queue terminal keys while widgets are being rebuilt.
    this.terminal.off('key', this.document.onEventSourceKey);
    this.terminal.on('key', (key, altKeys, data) =>
      this.guarded(() => {
        this.keyQueue.push({ key, altKeys, data });
        this.drainKeys();
      })
    );
    this.document.on('key', (key, _altKeys, data) => this.onKey(key, data.isCharacter));

    // Remove widgets before resizing the document so old dimensions cannot leave them outside the screen.
    // Rebuild the widgets only after the document has adopted the new dimensions.
    this.terminal.off('resize', this.document.onEventSourceResize);
    this.terminal.on('resize', (width, height) =>
      this.guarded(() => {
        if (this.closed) {
          return;
        }
        this.clearElements();
        this.document.onEventSourceResize(width, height);
        this.render();
      })
    );

    try {
      this.guardProcess();
      this.render();
    } catch (err) {
      this.closed = true;
      this.tearDown();
      throw err;
    }
  }

  /**
   * Resolve with a run, copy, or cancel outcome after restoring the terminal.
   * Reject on failure after terminal cleanup.
   */
  finished(): Promise<ITuiOutcome> {
    return this.result.promise;
  }

  /** Current rendered screen buffer, used by tests to inspect text and attributes. */
  get screen(): IDocument['inputDst'] {
    return this.document.inputDst;
  }

  // *******************************************************************************************************************

  /**
   * Restore the terminal before process exit or signal termination,
   * including input mode, cursor visibility, and the original screen.
   */
  private guardProcess(): void {
    const onExit = () => this.restoreTerminal();
    process.once('exit', onExit);
    this.cleanups.push(() => process.removeListener('exit', onExit));

    for (const [signal, code] of Object.entries(FATAL_SIGNALS)) {
      const onSignal = () => {
        this.restoreTerminal();
        process.exit(code);
      };
      process.once(signal, onSignal);
      this.cleanups.push(() => process.removeListener(signal, onSignal));
    }
  }

  private restoreTerminal(): void {
    // Track our own restoration state. Terminal-kit can mark itself shut down during process exit
    // before our full cleanup runs.
    if (this.restored) {
      return;
    }
    this.restored = true;
    this.terminal.hideCursor(false);
    this.terminal.grabInput(false);
    this.terminal.fullscreen(false);
    this.terminal.styleReset();
    this.session.release();
  }

  private close(outcome: ITuiOutcome): void {
    if (this.closed) {
      return;
    }
    this.closed = true;

    // Wait for pending widget callbacks in this event loop turn before destroying the widgets.
    setImmediate(() => {
      try {
        this.tearDown();
      } catch (err) {
        this.result.reject(err);
        return;
      }
      this.result.resolve(outcome);
    });
  }

  private tearDown(): void {
    try {
      this.document.destroy(false, true);
    } finally {
      // Restore terminal state even if widget destruction fails.
      this.restoreTerminal();
      for (const cleanup of this.cleanups) {
        cleanup();
      }
    }
  }

  /**
   * Run an event handler with cleanup on failure.
   * Restore the terminal and reject the result if the handler throws.
   */
  private guarded(action: () => void): void {
    try {
      action();
    } catch (err) {
      if (this.closed) {
        return;
      }
      this.closed = true;
      try {
        this.tearDown();
      } catch {
        // Preserve the original error if cleanup also fails.
      }
      this.result.reject(err);
    }
  }

  /**
   * Deliver queued keys until a redraw is required.
   * Focus changes take effect when widgets are rebuilt, so subsequent typed or pasted keys
   * must wait for that render before reaching the next field.
   */
  private drainKeys(): void {
    while (!this.renderPending && !this.closed) {
      const next = this.keyQueue.shift();
      if (!next) {
        return;
      }
      this.document.onEventSourceKey(next.key, next.altKeys, next.data);
    }
  }

  /** Handle a key not consumed by the focused widget. */
  private onKey(key: string, isCharacter: boolean): void {
    if (this.closed) {
      return;
    }
    const reaction = this.model.handleKey(key, isCharacter);
    if (reaction === 'redraw') {
      this.scheduleRender();
    } else if (reaction !== 'none') {
      this.close(reaction);
    }
  }

  private scheduleRender(): void {
    if (this.renderPending || this.closed) {
      return;
    }
    this.renderPending = true;
    // Defer rebuilding until the current widget callback has finished.
    setImmediate(() =>
      this.guarded(() => {
        this.renderPending = false;
        if (!this.closed) {
          this.render();
        }
      })
    );
  }

  private clearElements(): void {
    for (const element of this.elements) {
      element.destroy(false, true);
    }
    this.elements = [];
    this.focusedBox = null;
    this.previewElement = null;
    this.messageElement = null;
    this.messageSignElement = null;
    this.hintElements.clear();
    this.hintSignElements.clear();
  }

  /** Rebuild widgets from the current model and draw the document. */
  private render(): void {
    const { kit, document, terminal } = this;
    this.clearElements();

    const view = layoutTui(this.model, {
      width: terminal.width,
      height: terminal.height,
      theme: this.theme,
      glyphs: this.glyphs,
      text: this.text,
      appInfo: this.options.appInfo,
      sections: this.options.sections,
      scroll: this.scroll,
    });

    let focused: IElement | null = null;
    const noteFocus = (target: IFocusTarget, element: IElement) => {
      if (sameTarget(target, view.focus)) {
        focused = element;
      }
    };

    for (const node of view.nodes) {
      const place = {
        parent: document,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        noDraw: true,
      } as const;

      switch (node.kind) {
        case 'text': {
          const element = new kit.Text({
            ...place,
            content: node.lines,
            attr: toKitAttr(node.attr),
          });
          this.elements.push(element);
          if (node.role === 'preview') {
            this.previewElement = element;
          } else if (node.role === 'message') {
            this.messageElement = element;
          } else if (node.role === 'messageSign') {
            this.messageSignElement = element;
          } else if (node.role === 'hint' && node.field) {
            this.hintElements.set(node.field, element);
          } else if (node.role === 'hintSign' && node.field) {
            this.hintSignElements.set(node.field, element);
          }
          break;
        }
        case 'button': {
          const element = new kit.Button({
            ...place,
            content: node.content,
            blurContent: node.content,
            focusContent: node.focusedContent,
            blurAttr: toKitAttr(node.attr),
            focusAttr: toKitAttr(node.focusedAttr),
            keyBindings: NO_KEYS,
          });
          this.elements.push(element);
          noteFocus(node.target, element);
          break;
        }
        case 'input': {
          const element = new kit.EditableTextBox({
            ...place,
            content: node.value,
            textAttr: toKitAttr(node.attr),
            voidAttr: toKitAttr(node.attr),
            keyBindings: TEXT_EDIT_KEYS,
            debounceTimeout: 0,
            ...(node.masked ? { hiddenContent: this.glyphs.mask } : {}),
          });
          element.textBuffer.moveToEndOfBuffer();
          element.on('change', () => this.onTextChange(node.field, element));
          this.elements.push(element);
          if (sameTarget(node.target, view.focus)) {
            focused = element;
            this.focusedBox = element;
          }
          break;
        }
      }
    }

    if (focused) {
      document.giveFocusTo(focused);
    }
    document.draw();
    this.placeCursor();
    this.drainKeys();
  }

  /** Show the cursor in the focused text field; hide it when no text field is focused. */
  private placeCursor(): void {
    if (this.focusedBox) {
      this.terminal.hideCursor(false);
      this.focusedBox.drawCursor();
    } else {
      this.terminal.hideCursor();
    }
  }

  /**
   * Update dependent text after a field widget edits and redraws itself.
   * Avoid rebuilding the focused widget while it is handling text input.
   */
  private onTextChange(field: ITuiField, box: IEditableTextBox): void {
    if (this.closed) {
      return;
    }
    this.guarded(() => this.applyTextChange(field, box));
  }

  private applyTextChange(field: ITuiField, box: IEditableTextBox): void {
    this.model.setText(field, box.getValue());

    const update = (element: ITextElement | null | undefined, content: string, attr: ITextAttr) => {
      if (!element) {
        return;
      }
      element.attr = toKitAttr(attr);
      element.setContent([this.text.truncate(content, element.outputWidth)], false, true);
      element.draw();
    };
    update(this.previewElement, this.model.preview(), this.theme.text);
    const message = messageOf(
      this.model,
      this.theme,
      this.glyphs,
      this.text,
      this.messageElement?.outputWidth ?? Infinity
    );
    update(this.messageElement, message.text, message.attr);
    update(
      this.messageSignElement,
      message.isProblem ? this.glyphs.problem : '',
      message.isProblem ? this.theme.error : this.theme.text
    );
    // Clear the field's displayed error while the user edits its value.
    update(this.hintElements.get(field), field.hint, this.theme.muted);
    update(this.hintSignElements.get(field), '', this.theme.text);
    this.placeCursor();
  }
}

/** Open the interactive editor on the supplied streams and wait for a run, copy, or cancel outcome. */
export function runTui(options: ITuiOptions): Promise<ITuiOutcome> {
  return new TuiScreen(options, openTerminal(options.stdin, options.stdout)).finished();
}
