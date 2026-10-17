import { ICompiledCommand, ICompiledSchema, activeScopeOf, inputPolicy } from './compile';
import { IInputSpec, inputDisplayName } from './descriptors';
import { formatDefault } from './display';
import { UsageError } from './errors';
import { IBinding, IInputIssue, IRawValue, bindTarget, convertRaw, resolveBinding } from './parse';
import { IRemembered, recall } from './remember';
import { getOrCreate } from './tools';

/**
 * Terminal-independent editor state and key handling.
 * Receive named keys and produce validated run, copy, or cancel outcomes.
 */

/** Command list entry, including the optional entry for running without a command. */
export interface ITuiEntry {
  readonly command: ICompiledCommand | null;
  readonly label: string;
  readonly summary: string;

  /** Command details beyond its summary. Empty when the summary already covers them. */
  readonly help: string;
}

/** Editable argument or flag in the options panel. */
export interface ITuiField {
  readonly input: IInputSpec;
  readonly name: string;
  readonly kind: 'flag' | 'text';

  /** Whether the field belongs to the selected command or to common options. */
  readonly group: 'command' | 'common';

  readonly required: boolean;

  /** Negated flag name, such as `--no-color`, or `null` if none is available. */
  readonly negation: string | null;

  /** Short value hint, such as its type, requirement, or default. */
  readonly hint: string;

  /** Option description shown when the field is focused. */
  readonly help: string;
}

export const TUI_REGIONS = ['commands', 'fields', 'buttons'] as const;
export type ITuiRegion = (typeof TUI_REGIONS)[number];

export const TUI_BUTTONS = ['run', 'copy', 'cancel'] as const;
export type ITuiButton = (typeof TUI_BUTTONS)[number];

/** Action button explanations shown in the help area. */
const BUTTON_HELP: Readonly<Record<ITuiButton, string>> = {
  run: 'Run the command line shown below',
  copy: 'Copy the command line, then leave without running it',
  cancel: 'Leave without running anything',
};

/** Validated command selection and argument tokens. */
export interface ITuiCommandLine {
  /** Selected command token, or `null` for running without a command. */
  readonly command: string | null;

  /** Argument tokens excluding the command token. */
  readonly tokens: readonly string[];
}

export type ITuiOutcome =
  | ({ readonly kind: 'run' } & ITuiCommandLine)
  | ({
      readonly kind: 'copy';

      /** Complete command line with shell quoting and unmasked values, used for clipboard copying. */
      readonly text: string;

      /** Displayable command line with shell quoting and sensitive values masked. */
      readonly shown: string;

      /** Option names with values masked in `shown`. */
      readonly masked: readonly string[];
    } & ITuiCommandLine)
  | { readonly kind: 'cancel' };

/** Response to a key: no change, redraw, or close with a run, copy, or cancel outcome. */
export type ITuiReaction = 'none' | 'redraw' | ITuiOutcome;

export interface ITuiMessage {
  readonly kind: 'error' | 'info';
  readonly text: string;
}

/** Draft storage scope: one command or common values shared by all commands. */
type IDraftScope = ICompiledCommand | 'common';

type IDraftValue = string | boolean;

/** Value serialization: raw tokens, shell-quoted text, or shell-quoted text with sensitive values masked. */
type IValueStyle = 'raw' | 'shell' | 'display';

const ROOT_LABEL = '(no command)';
const PAGE_SIZE = 5;

// *********************************************************************************************************************

/**
 * Split a list field on whitespace, respecting single and double quotes and backslash escapes.
 * Returns `null` for an unclosed quote. Does not perform shell expansion.
 */
export function splitList(text: string): string[] | null {
  const items: string[] = [];
  let current = '';
  let started = false;
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (char === '\\' && quote === '"' && index + 1 < text.length) {
        current += text.charAt(++index);
      } else {
        current += char;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === '\\' && index + 1 < text.length) {
      current += text.charAt(++index);
      started = true;
    } else if (/\s/.test(char)) {
      if (started) {
        items.push(current);
      }
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }

  if (quote) {
    return null;
  }
  if (started) {
    items.push(current);
  }
  return items;
}

/** Quote a value for a POSIX-style shell so it is read back unchanged. */
export function shellQuote(value: string): string {
  if (/^[\w@%+=:,./-]+$/.test(value)) {
    return value;
  }
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Quote a list field value for `splitList()`.
 * Use double quotes when the value contains a single quote.
 */
function listQuote(value: string): string {
  if (/^[\w@%+=:,./-]+$/.test(value)) {
    return value;
  }
  return value.includes("'") ? `"${value.replace(/(["\\])/g, '\\$1')}"` : `'${value}'`;
}

/** First paragraph collapsed to one line. */
function firstParagraph(text: string): string {
  return (text.split(/\n\s*\n/)[0] ?? '').replace(/\s+/g, ' ').trim();
}

function isWrappedInQuotes(text: string): boolean {
  const first = text.charAt(0);
  return text.length >= 2 && (first === '"' || first === "'") && text.endsWith(first);
}

/**
 * Decode a scalar field by removing one pair of enclosing quotes.
 * An empty field is omitted by the caller; `""` supplies an explicit empty string.
 * Values containing enclosing quotes receive another pair when formatted for the field.
 */
function scalarValue(text: string): string {
  return isWrappedInQuotes(text) ? text.slice(1, -1) : text;
}

/** Format a scalar value for editing, preserving empty strings and enclosing quotes. */
function scalarText(value: string): string {
  if (value === '') {
    return '""';
  }
  return isWrappedInQuotes(value) ? `'${value}'` : value;
}

/** Build a field draft from raw parser values: a boolean, scalar text, or quoted list text. */
function draftOf(input: IInputSpec, raws: readonly IRawValue[]): IDraftValue | undefined {
  const last = raws[raws.length - 1];
  if (last === undefined || typeof last === 'boolean') {
    return last;
  }
  const texts = raws.filter((raw): raw is string => typeof raw === 'string');
  return input.multiple ? texts.map(listQuote).join(' ') : scalarText(last);
}

// *********************************************************************************************************************

export interface ITuiModelOptions {
  /** Executable shown in the command preview. */
  readonly executable: string;

  /** An explicit command selection starts focus in its fields panel. */
  readonly commandChosen: boolean;

  /** Character used to mask sensitive values in command previews. */
  readonly maskChar: string;

  /** Saved or initial interactive state. Explicit command line values take precedence. */
  readonly remembered?: IRemembered | null;
}

export class TuiModel {
  public readonly entries: readonly ITuiEntry[];

  /** Index of the selected command list entry. */
  public selected = 0;

  public region: ITuiRegion;
  public fieldIndex = 0;
  public button: ITuiButton = 'run';
  public message: ITuiMessage | null = null;

  private drafts = new Map<IDraftScope, Map<IInputSpec, IDraftValue>>();
  private errors = new Map<IInputSpec, string>();
  private fieldsByEntry = new Map<ITuiEntry, readonly ITuiField[]>();

  constructor(
    private readonly schema: ICompiledSchema,
    seed: IBinding,
    private readonly options: ITuiModelOptions
  ) {
    const entries: ITuiEntry[] = schema.commands.map(command => {
      // Avoid repeating details when their first paragraph is already shown as the command summary.
      const help = firstParagraph(command.details);
      return {
        command,
        label: command.token,
        summary: command.summary,
        help: help === firstParagraph(command.summary) ? '' : help,
      };
    });
    if (schema.rootRunnable) {
      entries.unshift({
        command: null,
        label: ROOT_LABEL,
        summary: schema.commands.length ? 'Run without a command' : '',
        help: '',
      });
    }
    this.entries = entries;

    const recalled = options.remembered ? recall(schema, options.remembered) : null;
    const initial =
      !options.commandChosen && recalled && recalled.command !== undefined
        ? recalled.command
        : // Fall back to the command line selection, including null for running without a command.
          seed.command;
    this.selected = Math.max(
      0,
      entries.findIndex(entry => entry.command === initial)
    );

    if (recalled) {
      let filled = this.fillDrafts('common', recalled.common);
      for (const [command, given] of recalled.commands) {
        filled = this.fillDrafts(command, given) || filled;
      }
      if (filled || this.entry.command === recalled.command) {
        this.message = { kind: 'info', text: 'Filled in from the last run' };
      }
    }

    for (const [input, raws] of seed.given) {
      const draft = draftOf(input, raws);
      if (draft !== undefined) {
        this.draftsOf(this.entry, input).set(input, draft);
      }
    }

    this.region =
      options.commandChosen && this.fields.length
        ? 'fields'
        : this.availableRegions()[0] ?? 'buttons';
  }

  // *******************************************************************************************************************

  get entry(): ITuiEntry {
    const entry = this.entries[this.selected] ?? this.entries[0];
    if (!entry) {
      throw new TypeError(
        'interactive mode has nothing to offer: the program has no commands and can not run without one'
      );
    }
    return entry;
  }

  /** Fields for the selected entry, with command options before unshared common options. */
  get fields(): readonly ITuiField[] {
    return this.fieldsFor(this.entry);
  }

  /** Fields for an entry, without changing the current selection or its drafts. */
  fieldsFor(entry: ITuiEntry): readonly ITuiField[] {
    return getOrCreate(this.fieldsByEntry, entry, () => {
      const active = activeScopeOf(this.schema, entry.command);
      const describe = (input: IInputSpec, group: ITuiField['group']): ITuiField => {
        const policy = inputPolicy(this.schema, entry.command, input);
        const defaultText =
          policy.hasDefault && !input.sensitive ? formatDefault(policy.defaultValue) : null;
        const negatedName = [...active.negations].find(([, negated]) => negated === input)?.[0];
        // Keep hints short and omit the string type, which is the default for text fields.
        const hints: string[] = [];
        if (input.kind === 'value') {
          if (input.label !== null) {
            hints.push(input.label);
          } else if (input.valueType === 'number') {
            hints.push(input.multiple ? 'numbers' : 'number');
          }
          if (input.multiple) {
            hints.push('separate with spaces');
          }
        }
        if (defaultText !== null) {
          hints.push(`default: ${defaultText}`);
        }
        return {
          input,
          name: inputDisplayName(input),
          kind: input.kind === 'flag' ? 'flag' : 'text',
          group,
          required: policy.required,
          negation: negatedName !== undefined ? `--${negatedName}` : null,
          hint: hints.join(' · '),
          help: firstParagraph(input.description),
        };
      };
      return [
        ...active.commandInputs.map(input => describe(input, 'command')),
        ...active.commonInputs.map(input => describe(input, 'common')),
      ];
    });
  }

  get focusedField(): ITuiField | null {
    return this.region === 'fields' ? this.fields[this.fieldIndex] ?? null : null;
  }

  /** Available navigation regions in Tab order. */
  availableRegions(): ITuiRegion[] {
    return TUI_REGIONS.filter(
      region =>
        (region !== 'commands' || this.entries.length > 1) &&
        (region !== 'fields' || this.fields.length > 0)
    );
  }

  /** Populate drafts from raw values for one scope. Returns whether values were supplied. */
  private fillDrafts(
    scope: IDraftScope,
    given: ReadonlyMap<IInputSpec, readonly IRawValue[]>
  ): boolean {
    const drafts = getOrCreate(this.drafts, scope, () => new Map());
    for (const [input, raws] of given) {
      const draft = draftOf(input, raws);
      if (draft !== undefined) {
        drafts.set(input, draft);
      }
    }
    return given.size > 0;
  }

  private draftsOf(entry: ITuiEntry, input: IInputSpec): Map<IInputSpec, IDraftValue> {
    // Share root input drafts across commands; keep command-only drafts with their command.
    const scope: IDraftScope =
      entry.command && !this.schema.root.inputs.includes(input) ? entry.command : 'common';
    return getOrCreate(this.drafts, scope, () => new Map());
  }

  private draft(field: ITuiField): IDraftValue | undefined {
    return this.draftsOf(this.entry, field.input).get(field.input);
  }

  /** Current field text, or an empty string when no value was entered. */
  text(field: ITuiField): string {
    const draft = this.draft(field);
    return typeof draft === 'string' ? draft : '';
  }

  /** Current flag draft: `true`, `false`, or `null` when unset. */
  flag(field: ITuiField): boolean | null {
    const draft = this.draft(field);
    return typeof draft === 'boolean' ? draft : null;
  }

  error(field: ITuiField): string | null {
    return this.errors.get(field.input) ?? null;
  }

  /** Explanation for the focused command, field, or button. Empty when no extra explanation is needed. */
  get help(): string {
    switch (this.region) {
      case 'commands':
        return this.entry.help;
      case 'fields':
        return this.focusedField?.help ?? '';
      case 'buttons':
        return BUTTON_HELP[this.button];
    }
  }

  /** Possible help texts for the selected entry, used to reserve a stable help area. */
  get possibleHelp(): string[] {
    return this.possibleHelpFor(this.entry);
  }

  /** Help texts to measure when reserving space for an entry. */
  possibleHelpFor(entry: ITuiEntry): string[] {
    return [
      entry.help,
      ...this.fieldsFor(entry).map(field => field.help),
      ...Object.values(BUTTON_HELP),
    ];
  }

  // *******************************************************************************************************************

  /** Update a field's draft and clear its validation error. An empty field removes the draft. */
  setText(field: ITuiField, text: string): void {
    const drafts = this.draftsOf(this.entry, field.input);
    if (text === '') {
      drafts.delete(field.input);
    } else {
      drafts.set(field.input, text);
    }
    this.errors.delete(field.input);
    this.message = null;
  }

  private toggle(field: ITuiField): void {
    const drafts = this.draftsOf(this.entry, field.input);
    const current = this.flag(field);
    if (current === null) {
      drafts.set(field.input, true);
    } else if (current && field.negation !== null) {
      // Cycle negatable flags through unset, true, and false.
      drafts.set(field.input, false);
    } else {
      drafts.delete(field.input);
    }
    this.errors.delete(field.input);
    this.message = null;
  }

  /** Decode a text field to raw strings. Returns `null` for an unclosed list quote. */
  private rawValues(field: ITuiField): string[] | null {
    const text = this.text(field);
    if (text === '') {
      return [];
    }
    return field.input.multiple ? splitList(text) : [scalarValue(text)];
  }

  /**
   * Validate a text field with its converter when focus leaves it.
   * Skip empty fields until submission, when required inputs are checked.
   */
  private validateField(field: ITuiField | null): void {
    if (!field || field.kind !== 'text') {
      return;
    }
    const raws = this.rawValues(field);
    if (raws === null) {
      this.errors.set(field.input, 'a quote is left open');
      return;
    }
    if (!raws.length) {
      // Skip empty fields, preserving any requirement error from an earlier submission.
      return;
    }
    for (const raw of raws) {
      const outcome = convertRaw(field.input, raw);
      if (!outcome.ok) {
        this.errors.set(field.input, outcome.reason);
        return;
      }
    }
    this.errors.delete(field.input);
  }

  /** Current command and raw argument tokens, excluding the executable. */
  tokens(): string[] {
    return this.lineTokens('raw');
  }

  /** Current command line for display, with shell quoting and sensitive values masked. */
  preview(): string {
    return this.commandLine('display');
  }

  private commandLine(style: Exclude<IValueStyle, 'raw'>): string {
    return [this.options.executable, ...this.lineTokens(style)].join(' ');
  }

  /** Command token and arguments as typed on the command line, excluding the executable. */
  private lineTokens(style: IValueStyle): string[] {
    const { command } = this.entry;
    if (!command) {
      return this.argTokens(style);
    }
    const { rest } = command;
    if (!rest) {
      return [command.token, ...this.argTokens(style)];
    }
    // Everything after the command goes to its rest input, so the other options come before it.
    const restField = this.fields.find(field => field.input === rest);
    const restValues = restField ? this.rawValues(restField) ?? [] : [];
    return [
      ...this.argTokens(style, rest),
      command.token,
      ...restValues.map(raw => this.written(rest, raw, style)),
    ];
  }

  /** Format a value for the command line in the given style. */
  private written(input: IInputSpec, raw: string, style: IValueStyle): string {
    if (style === 'raw') {
      return raw;
    }
    return style === 'display' && input.sensitive && raw !== ''
      ? this.options.maskChar.repeat(6)
      : shellQuote(raw);
  }

  /**
   * Serialize the selected entry's arguments as options, excluding its command token.
   * Values of a rest input are written as options too, unless it is `skip`.
   */
  private argTokens(style: IValueStyle, skip: IInputSpec | null = null): string[] {
    const tokens: string[] = [];

    for (const field of this.fields) {
      const { input } = field;
      if (input === skip) {
        continue;
      }
      const [longName] = input.names;
      const flagToken = longName !== undefined ? `--${longName}` : `-${input.aliases[0] ?? ''}`;

      if (field.kind === 'flag') {
        const value = this.flag(field);
        if (value === true) {
          tokens.push(flagToken);
        } else if (value === false && field.negation !== null) {
          tokens.push(field.negation);
        }
        continue;
      }

      for (const raw of this.rawValues(field) ?? []) {
        const written = this.written(input, raw, style);
        if (longName !== undefined) {
          // Use an inline long option value so empty strings and leading dashes are unambiguous.
          tokens.push(`--${longName}=${written}`);
        } else if (raw === '' || (style !== 'raw' && !raw.startsWith('-'))) {
          tokens.push(flagToken, written);
        } else {
          // Attach a leading-dash value to its short option so it cannot be interpreted as another option.
          tokens.push(flagToken + written);
        }
      }
    }
    return tokens;
  }

  /**
   * Validate the current selection using normal parsing and conversion.
   * On failure, mark invalid fields, focus the first one, and return `null`.
   */
  private check(): ITuiCommandLine | null {
    this.errors.clear();
    this.message = null;

    const issues: IInputIssue[] = [];
    for (const field of this.fields) {
      if (field.kind === 'text' && this.rawValues(field) === null) {
        issues.push({
          code: 'invalid_value',
          message: `Invalid value for "${field.name}": a quote is left open`,
          option: field.name,
          input: field.input,
        });
      }
    }

    const { command } = this.entry;
    const tokens = this.argTokens('raw');
    if (!issues.length) {
      try {
        // Bind to the selected command without rescanning for a command token.
        // This preserves the selection even when a positional value matches a command name.
        const resolved = resolveBinding(this.schema, bindTarget(this.schema, command, tokens));
        if (resolved.ok) {
          return { command: command ? command.token : null, tokens };
        }
        issues.push(...resolved.issues);
      } catch (err) {
        if (!(err instanceof UsageError)) {
          throw err;
        }
        this.message = { kind: 'error', text: err.issues[0].message };
        return null;
      }
    }

    for (const found of issues) {
      if (found.input && !this.errors.has(found.input)) {
        this.errors.set(
          found.input,
          found.code === 'missing_required' ? 'required' : found.message.replace(/^[^:]*: /, '')
        );
      }
    }
    const firstInvalid = this.fields.findIndex(field => this.errors.has(field.input));
    if (firstInvalid >= 0) {
      this.region = 'fields';
      this.fieldIndex = firstInvalid;
    }
    this.message = { kind: 'error', text: issues[0]?.message ?? 'The command line is not valid' };
    return null;
  }

  private run(): ITuiReaction {
    const line = this.check();
    return line ? { kind: 'run', ...line } : 'redraw';
  }

  private copy(): ITuiReaction {
    const line = this.check();
    if (!line) {
      return 'redraw';
    }

    const masked = this.fields
      .filter(field => field.input.sensitive && this.rawValues(field)?.some(raw => raw !== ''))
      .map(field => field.name);
    return {
      kind: 'copy',
      ...line,
      text: this.commandLine('shell'),
      shown: this.commandLine('display'),
      masked,
    };
  }

  // *******************************************************************************************************************

  private moveRegion(delta: 1 | -1): ITuiReaction {
    const regions = this.availableRegions();
    const index = regions.indexOf(this.region);
    const next = regions[(index + delta + regions.length) % regions.length];
    if (next === undefined || next === this.region) {
      return 'none';
    }
    return this.enterRegion(next);
  }

  private enterRegion(region: ITuiRegion): ITuiReaction {
    this.validateField(this.focusedField);
    this.region = region;
    this.fieldIndex = Math.min(this.fieldIndex, Math.max(0, this.fields.length - 1));
    return 'redraw';
  }

  private select(index: number): ITuiReaction {
    const clamped = Math.max(0, Math.min(this.entries.length - 1, index));
    if (clamped === this.selected) {
      return 'none';
    }
    this.selected = clamped;
    this.fieldIndex = 0;
    this.message = null;
    return 'redraw';
  }

  private moveField(delta: 1 | -1): ITuiReaction {
    const next = this.fieldIndex + delta;
    if (next < 0) {
      return 'none';
    }
    this.validateField(this.focusedField);
    if (next >= this.fields.length) {
      this.region = 'buttons';
      this.button = 'run';
    } else {
      this.fieldIndex = next;
    }
    return 'redraw';
  }

  /** Handle a key not consumed by a field, using terminal-kit key names. */
  handleKey(key: string, isCharacter: boolean): ITuiReaction {
    const shown = this.message;
    const reaction = this.dispatchKey(key, isCharacter);
    if (reaction === 'redraw' && this.message === shown) {
      // Clear the previous message after a state change while retaining field error markers.
      this.message = null;
    }
    return reaction;
  }

  /**
   * Whether Escape cancels rather than returning to the command list.
   * It cancels from the command list or when there is no command list to return to.
   */
  get escapeLeaves(): boolean {
    return this.region === 'commands' || !this.availableRegions().includes('commands');
  }

  private press(button: ITuiButton): ITuiReaction {
    switch (button) {
      case 'run':
        return this.run();
      case 'copy':
        return this.copy();
      case 'cancel':
        return { kind: 'cancel' };
    }
  }

  private dispatchKey(key: string, isCharacter: boolean): ITuiReaction {
    switch (key) {
      case 'ESCAPE':
        return this.escapeLeaves ? { kind: 'cancel' } : this.enterRegion('commands');
      case 'CTRL_C':
        return { kind: 'cancel' };
      case 'CTRL_R':
        return this.run();
      case 'CTRL_Y':
        return this.copy();
      case 'TAB':
        return this.moveRegion(1);
      case 'SHIFT_TAB':
        return this.moveRegion(-1);
    }

    const afterCommands = (): ITuiReaction => {
      this.button = 'run';
      return this.enterRegion(this.fields.length ? 'fields' : 'buttons');
    };

    switch (this.region) {
      case 'commands':
        switch (key) {
          case 'UP':
            return this.select(this.selected - 1);
          case 'DOWN':
            return this.select(this.selected + 1);
          case 'PAGE_UP':
            return this.select(this.selected - PAGE_SIZE);
          case 'PAGE_DOWN':
            return this.select(this.selected + PAGE_SIZE);
          case 'HOME':
            return this.select(0);
          case 'END':
            return this.select(this.entries.length - 1);
          case 'ENTER':
          case 'KP_ENTER':
          case 'RIGHT':
            return afterCommands();
        }
        if (isCharacter && key.trim()) {
          // Jump to the next command that starts with the typed letter
          const wanted = key.toLowerCase();
          for (let step = 1; step <= this.entries.length; step++) {
            const index = (this.selected + step) % this.entries.length;
            if (this.entries[index]?.label.toLowerCase().startsWith(wanted)) {
              return this.select(index);
            }
          }
        }
        return 'none';

      case 'fields': {
        const field = this.focusedField;
        switch (key) {
          case 'UP':
            return this.moveField(-1);
          case 'DOWN':
          case 'ENTER':
          case 'KP_ENTER':
            return this.moveField(1);
          case 'PAGE_UP':
          case 'PAGE_DOWN': {
            const target = Math.max(
              0,
              Math.min(
                this.fields.length - 1,
                this.fieldIndex + (key === 'PAGE_UP' ? -PAGE_SIZE : PAGE_SIZE)
              )
            );
            if (target === this.fieldIndex) {
              return 'none';
            }
            this.validateField(field);
            this.fieldIndex = target;
            return 'redraw';
          }
          case ' ':
            if (field?.kind === 'flag') {
              this.toggle(field);
              return 'redraw';
            }
            return 'none';
          case 'CTRL_U':
            if (field?.kind === 'text' && this.text(field) !== '') {
              this.setText(field, '');
              return 'redraw';
            }
            return 'none';
        }
        return 'none';
      }

      case 'buttons':
        switch (key) {
          case 'LEFT':
          case 'RIGHT': {
            const next = TUI_BUTTONS[TUI_BUTTONS.indexOf(this.button) + (key === 'LEFT' ? -1 : 1)];
            if (next === undefined) {
              return 'none';
            }
            this.button = next;
            return 'redraw';
          }
          case 'UP': {
            const regions = this.availableRegions();
            const previous = regions[regions.indexOf('buttons') - 1];
            if (previous === undefined) {
              return 'none';
            }
            if (previous === 'fields') {
              this.fieldIndex = this.fields.length - 1;
            }
            return this.enterRegion(previous);
          }
          case 'ENTER':
          case 'KP_ENTER':
          case ' ':
            return this.press(this.button);
        }
        return 'none';
    }
  }
}
