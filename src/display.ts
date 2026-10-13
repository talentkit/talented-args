import { ICompiledCommand, ICompiledSchema, activeScopeOf, inputPolicy } from './compile';
import { IInputSpec, inputDisplayName } from './descriptors';
import { IUsageIssue } from './errors';
import { IAppInfo } from './options';
import { IStyleSpecPainter } from './styling';
import { ITextTools, padEnd } from './tools';

/** Program metadata, schema, styling, and text tools used to render help. */
export interface IDisplayContext {
  readonly schema: ICompiledSchema;
  readonly appInfo: IAppInfo;

  /** Executable shown in the usage line. */
  readonly executable: string;

  readonly painter: IStyleSpecPainter;
  readonly text: ITextTools;

  /** Available width in terminal columns. */
  readonly width: number;
}

/** Fallback help width when terminal dimensions are unavailable. */
export const FALLBACK_WIDTH = 80;

const INDENT = '  ';
/** Preferred text column width when the banner includes a logo. */
export const BANNER_TEXT_WIDTH = 40;
const BANNER_MIN_TEXT_WIDTH = 28;
const COLUMN_GAP = 3;

// *********************************************************************************************************************

/** Help label for an input's value: its custom label or value type. */
export function inputValueLabel(input: IInputSpec): string {
  if (input.label !== null) {
    return input.label;
  }
  const base = input.valueType === 'custom' ? 'value' : input.valueType;
  return input.multiple ? `${base}[]` : base;
}

/** Format a default value for help. Returns `null` if it has no supported text representation. */
export function formatDefault(value: unknown): string | null {
  if (typeof value === 'string') {
    return value === '' ? '""' : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (Array.isArray(value)) {
    const items = value.map(formatDefault);
    return items.every((item): item is string => item !== null) ? `[${items.join(', ')}]` : null;
  }
  return null;
}

/** Positional value in the usage line: `<port>` when required, `[port]` when optional. */
function positionalUsage(input: IInputSpec, required: boolean): string {
  const name = inputDisplayName(input).replace(/^-+/, '') + (input.multiple ? '...' : '');
  return required ? `<${name}>` : `[${name}]`;
}

// *********************************************************************************************************************

interface IRow {
  /** Unstyled left column text, used to measure its width. */
  readonly left: string;
  readonly leftStyled: string;
  readonly right: string;
}

function renderRows(rows: readonly IRow[], context: IDisplayContext): string[] {
  const { text } = context;
  const available = Math.max(20, context.width - INDENT.length);
  const widestLeft = Math.max(0, ...rows.map(row => text.width(row.left)));
  const leftWidth = Math.min(widestLeft, Math.max(12, Math.floor(available * 0.45)));
  const rightWidth = Math.max(10, available - leftWidth - COLUMN_GAP);
  const rightIndent = ' '.repeat(leftWidth + COLUMN_GAP);

  const lines: string[] = [];
  for (const row of rows) {
    const rightLines = row.right ? text.wrap(row.right, rightWidth) : [];
    const leftPadding = ' '.repeat(Math.max(0, leftWidth - text.width(row.left)));

    if (text.width(row.left) > leftWidth) {
      // Place the description below option names that exceed the left column width.
      lines.push(row.leftStyled, ...rightLines.map(line => rightIndent + line));
      continue;
    }

    const [firstLine, ...otherLines] = rightLines;
    lines.push(
      firstLine === undefined
        ? row.leftStyled
        : row.leftStyled + leftPadding + ' '.repeat(COLUMN_GAP) + firstLine,
      ...otherLines.map(line => rightIndent + line)
    );
  }
  return lines;
}

function inputRow(
  context: IDisplayContext,
  command: ICompiledCommand | null,
  input: IInputSpec
): IRow {
  const { painter } = context;
  const active = activeScopeOf(context.schema, command);
  const negated = (name: string) => active.negations.get(`no-${name}`) === input;

  const spellings = [
    ...input.aliases.map(alias => `-${alias}`),
    ...input.names.map(name => (negated(name) ? `--[no-]${name}` : `--${name}`)),
  ];
  const label = input.kind === 'value' ? inputValueLabel(input) : '';

  const policy = inputPolicy(context.schema, command, input);
  const notes: string[] = [];
  if (input.positional) {
    notes.push(
      input.multiple ? 'can be given without the option name' : 'can be given as a bare value'
    );
  }
  if (policy.required) {
    notes.push('required');
  }
  const defaultText =
    policy.hasDefault && !input.sensitive ? formatDefault(policy.defaultValue) : null;
  if (defaultText !== null && input.kind === 'value') {
    notes.push(`default: ${defaultText}`);
  }

  const description = input.description.trim();
  const noteText = notes.length ? `(${notes.join(', ')})` : '';

  return {
    left: spellings.join(', ') + (label ? ` ${label}` : ''),
    leftStyled:
      spellings.map(painter.option_name).join(', ') +
      (label ? ` ${painter.option_label(label)}` : ''),
    right: [description, noteText].filter(Boolean).join(description.includes('\n') ? '\n' : ' '),
  };
}

function builtinRows(context: IDisplayContext): IRow[] {
  const { painter } = context;
  return [
    {
      left: '-h, --help',
      leftStyled: `${painter.option_name('-h')}, ${painter.option_name('--help')}`,
      right: 'Show help',
    },
    {
      left: '--[no-]interactive',
      leftStyled: painter.option_name('--[no-]interactive'),
      right: 'Open the interactive mode, or never open it',
    },
  ];
}

/** Wrap unstyled lines to fit the available width after indentation. */
function wrapPlain(context: IDisplayContext, lines: readonly string[]): string[] {
  const width = Math.max(20, context.width - INDENT.length);
  return lines.flatMap(line => (line ? context.text.wrap(line, width) : ['']));
}

function section(context: IDisplayContext, title: string, lines: readonly string[]): string[] {
  return [
    context.painter.section_title(title),
    '',
    ...lines.map(line => (line ? INDENT + line : line)),
    '',
  ];
}

// *********************************************************************************************************************

/** Help banner with title, description, version, and an optional logo on the right. */
export function renderBanner(context: IDisplayContext): string[] {
  const { appInfo, painter, text, width } = context;
  const { logo } = appInfo;

  const logoWidth = Math.max(0, ...logo.map(line => text.width(line)));
  // Hide the logo if it cannot fit beside the banner text.
  const showLogo = logo.length > 0 && logoWidth <= width;
  const sideBySide = showLogo && width - logoWidth - 1 >= BANNER_MIN_TEXT_WIDTH;
  const textWidth = sideBySide ? Math.min(BANNER_TEXT_WIDTH, width - logoWidth - 1) : width;

  interface ICell {
    readonly raw: string;
    readonly styled: string;
  }
  const cell = (raw: string, paint: (rawText: string) => string): ICell => ({
    raw,
    styled: paint(raw),
  });
  const blank: ICell = { raw: '', styled: '' };

  // Leave the title unindented and indent the remaining banner lines.
  const cells: ICell[] = [
    blank,
    ...text.wrap(appInfo.title, textWidth).map(line => cell(line, painter.banner_title)),
  ];
  const bodyWidth = Math.max(10, textWidth - INDENT.length);
  if (appInfo.description) {
    cells.push(blank);
    for (const line of text.wrap(appInfo.description, bodyWidth)) {
      cells.push(
        line ? { raw: INDENT + line, styled: INDENT + painter.banner_description(line) } : blank
      );
    }
  }
  if (appInfo.version) {
    cells.push(blank, {
      raw: INDENT + appInfo.version,
      styled: INDENT + painter.banner_footer(appInfo.version),
    });
  }

  if (!showLogo) {
    return cells.map(({ styled }) => styled);
  }

  if (!sideBySide) {
    return [...logo.map(painter.banner_logo), ...cells.map(({ styled }) => styled)];
  }

  const lines: string[] = [];
  for (let index = 0; index < Math.max(cells.length, logo.length); index++) {
    const { raw, styled } = cells[index] ?? blank;
    const logoLine = logo[index] ?? '';
    lines.push(
      logoLine
        ? styled +
            ' '.repeat(Math.max(0, textWidth - text.width(raw)) + 1) +
            painter.banner_logo(logoLine)
        : styled
    );
  }
  return lines;
}

/** Render help for the program when `command` is `null`, or for the selected command otherwise. */
export function renderHelp(context: IDisplayContext, command: ICompiledCommand | null): string {
  const { schema, painter, text, executable } = context;
  const active = activeScopeOf(schema, command);
  const hasCommands = schema.commands.length > 0;
  const lines: string[] = [...renderBanner(context), ''];

  const positional = active.positional
    ? ` ${positionalUsage(
        active.positional,
        inputPolicy(schema, command, active.positional).required
      )}`
    : '';

  if (command) {
    lines.push(
      ...section(context, `Command: ${command.token}`, wrapPlain(context, [command.details])),
      ...section(
        context,
        'Usage',
        wrapPlain(context, [`$ ${executable} ${command.token} [options]${positional}`])
      )
    );
    if (active.commandInputs.length) {
      lines.push(
        ...section(
          context,
          'Command options',
          renderRows(
            active.commandInputs.map(input => inputRow(context, command, input)),
            context
          )
        )
      );
    }
  } else if (hasCommands) {
    const usage = [`$ ${executable} [common options] <command> [command options]`];
    if (schema.rootRunnable) {
      usage.push(`$ ${executable} [common options]${positional}`);
    }
    const commandNameWidth = Math.max(...schema.commands.map(c => text.width(c.token)));
    lines.push(
      ...section(context, 'Usage', wrapPlain(context, usage)),
      ...section(context, 'Commands', [
        ...renderRows(
          schema.commands.map(({ token, summary }) => ({
            left: padEnd(token, commandNameWidth, text),
            leftStyled:
              painter.command_name(token) + ' '.repeat(commandNameWidth - text.width(token)),
            right: painter.command_summary(summary),
          })),
          context
        ),
        '',
        ...wrapPlain(context, [
          `Run "${executable} <command> --help" to see the options of a command.`,
        ]),
      ])
    );
  } else {
    lines.push(
      ...section(context, 'Usage', wrapPlain(context, [`$ ${executable} [options]${positional}`]))
    );
  }

  lines.push(
    ...section(
      context,
      hasCommands ? 'Common options' : 'Options',
      renderRows(
        [
          ...active.commonInputs.map(input => inputRow(context, command, input)),
          ...builtinRows(context),
        ],
        context
      )
    )
  );

  while (lines.length && !lines[lines.length - 1]) {
    lines.pop();
  }
  return lines.join('\n');
}

/** Render usage issues and a help hint. */
export function renderIssues(
  issues: readonly IUsageIssue[],
  painter: IStyleSpecPainter,
  executable: string,
  command: ICompiledCommand | null
): string {
  return [
    ...issues.map(({ message }) => `${painter.error('Error:')} ${message}`),
    '',
    `Run "${[executable, command?.token, '--help']
      .filter(Boolean)
      .join(' ')}" to see how to use it.`,
    '',
  ].join('\n');
}
