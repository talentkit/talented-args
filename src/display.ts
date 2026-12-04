import { ICompiledCommand, ICompiledSchema, activeScopeOf, inputPolicy } from './compile';
import { IInputSpec, INormalizedChoice, groupChoices, inputDisplayName } from './descriptors';
import { IUsageIssue } from './errors';
import { IAppInfo } from './options';
import {
  IBlock,
  IBlockGroup,
  ICustomization,
  IRowContent,
  ISectionType,
  formatSection,
  formatters,
  groupBlocks,
  joinGroups,
} from './sections';
import { IStyleSpecKey, IStyleSpecPainter } from './styling';
import { ITextTools } from './tools';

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

  readonly customization?: ICustomization | undefined;
}

/** Fallback help width when terminal dimensions are unavailable. */
export const FALLBACK_WIDTH = 80;

const INDENT = '  ';
const BANNER_MIN_TEXT_WIDTH = 28;
/** Widest banner text column that a layout choosing its own width makes room for. */
const BANNER_TEXT_WIDTH = 60;
/** Columns between the banner text and a logo beside it. */
export const BANNER_LOGO_GAP = 3;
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

/** Styling of rows the library made itself. Rows from `formatSection` use the default styles. */
interface IRowLook {
  /** Name with its styles already applied. */
  readonly nameStyled?: string;
  readonly descriptionStyle?: IStyleSpecKey;
}

const ROW_LOOKS = new WeakMap<IRowContent, IRowLook>();

function styledRow(name: string, description: string, look: IRowLook): IRowContent {
  const row = formatters.row(name, description);
  ROW_LOOKS.set(row, look);
  return row;
}

const MAX_INLINE_HELP_CHOICES = 10;
const MAX_DETAILED_HELP_CHOICES = 12;

/** Format a choice's raw value for display, quoting an empty string as `""`. */
export function formatChoiceToken(raw: string): string {
  return raw === '' ? '""' : raw;
}

/** Format choices for help, either inline in notes or as a multiline block under the description. */
function formatHelpChoices(choices: readonly INormalizedChoice[]): {
  readonly kind: 'inline' | 'block';
  readonly text: string;
} {
  const hasGroups = choices.some(choice => choice.group !== null);
  const hasDescriptions = choices.some(choice => choice.description !== '');

  if (!hasGroups && !hasDescriptions && choices.length <= MAX_INLINE_HELP_CHOICES) {
    return {
      kind: 'inline',
      text: `choices: ${choices.map(choice => formatChoiceToken(choice.raw)).join(' | ')}`,
    };
  }

  if (hasDescriptions && choices.length <= MAX_DETAILED_HELP_CHOICES) {
    const lines = ['Choices:'];
    for (const { group, choices: items } of groupChoices(choices)) {
      if (group !== null) {
        lines.push(`  ${group}:`);
      }
      const pad = group !== null ? '    ' : '  ';
      for (const item of items) {
        const token = formatChoiceToken(item.raw);
        lines.push(item.description ? `${pad}${token} - ${item.description}` : `${pad}${token}`);
      }
    }
    return { kind: 'block', text: lines.join('\n') };
  }

  if (hasGroups) {
    const lines = ['Choices:'];
    for (const { group, choices: items } of groupChoices(choices)) {
      const list = items.map(item => formatChoiceToken(item.raw)).join(', ');
      lines.push(group !== null ? `  ${group}: ${list}` : `  ${list}`);
    }
    return { kind: 'block', text: lines.join('\n') };
  }

  return {
    kind: 'block',
    text: `Choices: ${choices.map(choice => formatChoiceToken(choice.raw)).join(', ')}`,
  };
}

function inputRow(
  context: IDisplayContext,
  command: ICompiledCommand | null,
  input: IInputSpec
): IRowContent {
  const { painter } = context;
  const active = activeScopeOf(context.schema, command);
  const negated = (name: string) => active.negations.get(`no-${name}`) === input;
  const policy = inputPolicy(context.schema, command, input);
  const description = input.description.trim();

  if (input.rest) {
    // Rest values are never given with the option name, so show them like the usage line does.
    const usage = positionalUsage(input, policy.required);
    const notes = ['everything after the command'];
    if (policy.required) {
      notes.push('required');
    }
    return styledRow(usage, [description, `(${notes.join(', ')})`].filter(Boolean).join(' '), {
      nameStyled: painter.option_name(usage),
    });
  }

  const spellings = [
    ...input.aliases.map(alias => `-${alias}`),
    ...input.names.map(name => (negated(name) ? `--[no-]${name}` : `--${name}`)),
  ];
  const valueLabel = input.kind === 'value' ? inputValueLabel(input) : '';
  const label = valueLabel && input.preset !== null ? `[${valueLabel}]` : valueLabel;

  const notes: string[] = [];
  if (input.positional) {
    notes.push(
      input.multiple ? 'can be given without the option name' : 'can be given as a bare value'
    );
  }
  if (policy.required) {
    notes.push('required');
  }
  const formattedChoices = input.choices !== null ? formatHelpChoices(input.choices) : null;
  if (formattedChoices?.kind === 'inline') {
    notes.push(formattedChoices.text);
  }
  const defaultText =
    policy.hasDefault && !input.sensitive ? formatDefault(policy.defaultValue) : null;
  if (defaultText !== null && input.kind === 'value') {
    notes.push(`default: ${defaultText}`);
  }
  if (input.preset !== null && !input.sensitive) {
    notes.push(`without a value: ${formatDefault(input.preset) ?? ''}`);
  }

  const noteText = notes.length ? `(${notes.join(', ')})` : '';
  const summary = [description, noteText]
    .filter(Boolean)
    .join(description.includes('\n') ? '\n' : ' ');
  const fullDescription = [summary, formattedChoices?.kind === 'block' ? formattedChoices.text : '']
    .filter(Boolean)
    .join('\n');

  return styledRow(spellings.join(', ') + (label ? ` ${label}` : ''), fullDescription, {
    nameStyled:
      spellings.map(painter.option_name).join(', ') +
      (label ? ` ${painter.option_label(label)}` : ''),
  });
}

function builtinRows(context: IDisplayContext): IRowContent[] {
  const { painter } = context;
  return [
    styledRow('-h, --help', 'Show help', {
      nameStyled: `${painter.option_name('-h')}, ${painter.option_name('--help')}`,
    }),
    styledRow('--[no-]interactive', 'Open the interactive mode, or never open it', {
      nameStyled: painter.option_name('--[no-]interactive'),
    }),
  ];
}

// *********************************************************************************************************************

/** One piece of a laid out line of section content. */
export interface IContentPart {
  readonly x: number;
  readonly text: string;
  readonly style: 'section_title' | 'text' | 'raw' | 'row_name' | 'row_description';

  /** Row the part comes from, or `null` for titles and text. */
  readonly row: IRowContent | null;
}

export type IContentLine = readonly IContentPart[];

/**
 * Arrange a title, text, or rows in lines that fit `width`.
 * Titles start at the left edge, everything else at `indent`. Banners are left to the caller.
 */
export function layoutGroup(
  group: Exclude<IBlockGroup, { kind: 'banner' }>,
  text: ITextTools,
  width: number,
  indent: number
): IContentLine[] {
  const part = (
    x: number,
    content: string,
    style: IContentPart['style'],
    row: IRowContent | null = null
  ): IContentPart => ({ x, text: content, style, row });

  if (group.kind === 'raw') {
    return group.text.split('\n').map(line => [part(0, line, 'raw')]);
  }
  if (group.kind === 'title') {
    return text.wrap(group.text, Math.max(1, width)).map(line => [part(0, line, 'section_title')]);
  }
  const available = Math.max(20, width - indent);
  if (group.kind === 'text') {
    return text.wrap(group.text, available).map(line => (line ? [part(indent, line, 'text')] : []));
  }

  const widestName = Math.max(0, ...group.rows.map(row => text.width(row.name)));
  const nameWidth = Math.min(widestName, Math.max(12, Math.floor(available * 0.45)));
  const descriptionWidth = Math.max(10, available - nameWidth - COLUMN_GAP);
  const descriptionX = indent + nameWidth + COLUMN_GAP;

  const lines: IContentLine[] = [];
  for (const row of group.rows) {
    const descriptions = row.description ? text.wrap(row.description, descriptionWidth) : [];
    const name = part(indent, row.name, 'row_name', row);
    const describe = (line: string) => part(descriptionX, line, 'row_description', row);
    if (text.width(row.name) > nameWidth) {
      // Place the description below names that exceed the left column width.
      lines.push([name], ...descriptions.map(line => [describe(line)]));
      continue;
    }
    const [first, ...others] = descriptions;
    lines.push(
      first === undefined ? [name] : [name, describe(first)],
      ...others.map(line => [describe(line)])
    );
  }
  return lines;
}

/** Paint laid out lines for help, keeping the styles of rows the library made. */
function paintLines(context: IDisplayContext, lines: readonly IContentLine[]): string[] {
  const { painter, text } = context;
  const paintPart = (part: IContentPart): string => {
    const look = part.row ? ROW_LOOKS.get(part.row) : undefined;
    switch (part.style) {
      case 'section_title':
        return painter.section_title(part.text);
      case 'text':
      case 'raw':
        return part.text;
      case 'row_name':
        return look?.nameStyled ?? painter.command_name(part.text);
      case 'row_description':
        return look?.descriptionStyle ? painter[look.descriptionStyle](part.text) : part.text;
    }
  };
  return lines.map(line => {
    let column = 0;
    return line
      .map(part => {
        const padding = ' '.repeat(Math.max(0, part.x - column));
        column = part.x + text.width(part.text);
        return padding + paintPart(part);
      })
      .join('');
  });
}

/** Render one title, text, raw text, table or banner for help. */
function renderGroup(context: IDisplayContext, group: IBlockGroup): string[] {
  const { text, width } = context;
  if (group.kind === 'banner') {
    // Keep the logo next to the text, instead of at the far edge of a wide terminal.
    const bannerWidth = Math.min(width, preferredBannerWidth(context.appInfo, text));
    return renderBanner({ ...context, width: bannerWidth });
  }
  return paintLines(context, layoutGroup(group, text, width, INDENT.length));
}

// *********************************************************************************************************************

export interface IBannerPart {
  readonly x: number;
  readonly text: string;
  readonly style: 'title' | 'description' | 'version' | 'logo';
}

export interface IBannerLayout {
  readonly rows: readonly (readonly IBannerPart[])[];
  readonly logo: 'beside' | 'above' | 'below' | 'none';
  readonly textWidth: number;
}

/** Arrange the banner shared by help and interactive mode, before applying terminal styles. */
export function layoutBanner(appInfo: IAppInfo, text: ITextTools, width: number): IBannerLayout {
  const logoWidth = Math.max(0, ...appInfo.logo.map(line => text.width(line)));
  const showLogo = appInfo.logo.length > 0 && logoWidth <= width;
  const sideBySide =
    showLogo &&
    appInfo.logoPosition === 'right' &&
    width - logoWidth - BANNER_LOGO_GAP >= BANNER_MIN_TEXT_WIDTH;
  // Align the logo with the right edge, and let the text fill the space up to it.
  const textWidth = sideBySide ? width - logoWidth - BANNER_LOGO_GAP : width;
  const part = (x: number, content: string, style: IBannerPart['style']): IBannerPart => ({
    x,
    text: content,
    style,
  });
  const rows: IBannerPart[][] = [
    [],
    ...text.wrap(appInfo.title, textWidth).map(line => [part(0, line, 'title')]),
  ];
  const bodyWidth = Math.max(10, textWidth - INDENT.length);
  if (appInfo.description) {
    rows.push([]);
    for (const line of text.wrap(appInfo.description, bodyWidth)) {
      rows.push(line ? [part(INDENT.length, line, 'description')] : []);
    }
  }
  if (appInfo.version) {
    rows.push(
      [],
      ...text.wrap(appInfo.version, bodyWidth).map(line => [part(INDENT.length, line, 'version')])
    );
  }
  if (!showLogo) {
    return { rows, logo: 'none', textWidth };
  }
  if (!sideBySide) {
    const logoRows = appInfo.logo.map(line => [part(0, line, 'logo')]);
    // A logo on the right that doesn't fit beside the text goes on top.
    return appInfo.logoPosition === 'bottom'
      ? { rows: [...rows, [], ...logoRows], logo: 'below', textWidth }
      : { rows: [...logoRows, ...rows], logo: 'above', textWidth };
  }
  appInfo.logo.forEach((line, index) => {
    const row = rows[index] ?? [];
    if (!rows[index]) {
      rows.push(row);
    }
    if (line) {
      row.push(part(width - logoWidth, line, 'logo'));
    }
  });
  return { rows, logo: 'beside', textWidth };
}

/**
 * Banner width that fits the text without needless wrapping, with the logo right after it,
 * or as wide as the logo above or below it.
 */
export function preferredBannerWidth(appInfo: IAppInfo, text: ITextTools): number {
  const logoWidth = Math.max(0, ...appInfo.logo.map(line => text.width(line)));
  const textWidth = Math.min(
    BANNER_TEXT_WIDTH,
    Math.max(
      BANNER_MIN_TEXT_WIDTH,
      text.width(appInfo.title),
      ...appInfo.description.split('\n').map(line => text.width(line) + INDENT.length),
      text.width(appInfo.version) + INDENT.length
    )
  );
  if (!appInfo.logo.length) {
    return textWidth;
  }
  return appInfo.logoPosition === 'right'
    ? textWidth + BANNER_LOGO_GAP + logoWidth
    : Math.max(textWidth, logoWidth);
}

/** Help banner with title, description, version, and an optional logo. */
export function renderBanner(context: IDisplayContext): string[] {
  const { appInfo, painter, text, width } = context;
  const painters = {
    title: painter.banner_title,
    description: painter.banner_description,
    version: painter.banner_footer,
    logo: painter.banner_logo,
  };
  return layoutBanner(appInfo, text, width).rows.map(row => {
    let column = 0;
    return row
      .map(part => {
        const padding = ' '.repeat(Math.max(0, part.x - column));
        column = part.x + text.width(part.text);
        return padding + painters[part.style](part.text);
      })
      .join('');
  });
}

/** Sections of help for the program when `command` is `null`, or for the selected command otherwise. */
function helpSections(
  context: IDisplayContext,
  command: ICompiledCommand | null
): [ISectionType, IBlock[]][] {
  const { schema, executable } = context;
  const { title, text } = formatters;
  const active = activeScopeOf(schema, command);
  const hasCommands = schema.commands.length > 0;
  const positional = active.positional
    ? ` ${positionalUsage(
        active.positional,
        inputPolicy(schema, command, active.positional).required
      )}`
    : '';
  const commonOptions: IBlock[] = [
    title(hasCommands ? 'Common options' : 'Options'),
    ...active.commonInputs.map(input => inputRow(context, command, input)),
    ...builtinRows(context),
  ];
  const header: IBlock[] = [formatters.banner()];

  if (command) {
    // Options of a command with a rest input go before it, since everything after it is passed on.
    const usage = command.rest
      ? `$ ${executable} [common options] ${command.token}${positional}`
      : `$ ${executable} ${command.token} [options]${positional}`;
    const commandOptions: IBlock[] = active.commandInputs.length
      ? [
          title(command.rest ? 'Command arguments' : 'Command options'),
          ...active.commandInputs.map(input => inputRow(context, command, input)),
        ]
      : [];
    return [
      ['header', header],
      ['command', [title(`Command: ${command.token}`), text(command.details)]],
      ['usage', [title('Usage'), text(usage)]],
      ['command_options', commandOptions],
      ['common_options', commonOptions],
      ['footer', []],
    ];
  }

  if (!hasCommands) {
    return [
      ['header', header],
      ['usage', [title('Usage'), text(`$ ${executable} [options]${positional}`)]],
      ['common_options', commonOptions],
      ['footer', []],
    ];
  }

  const usage = [`$ ${executable} [common options] <command> [command options]`];
  if (schema.rootRunnable) {
    usage.push(`$ ${executable} [common options]${positional}`);
  }
  const { painter } = context;
  return [
    ['header', header],
    ['usage', [title('Usage'), text(usage.join('\n'))]],
    [
      'commands',
      [
        title('Commands'),
        ...schema.commands.map(({ token, summary }) =>
          styledRow(token, summary, {
            nameStyled: painter.command_name(token),
            descriptionStyle: 'command_summary',
          })
        ),
        text(`Run "${executable} <command> --help" to see the options of a command.`),
      ],
    ],
    ['common_options', commonOptions],
    ['footer', []],
  ];
}

/** Render help for the program when `command` is `null`, or for the selected command otherwise. */
export function renderHelp(context: IDisplayContext, command: ICompiledCommand | null): string {
  // Group each section on its own, so rows of neighbouring sections don't share columns.
  const groups = helpSections(context, command).flatMap(([type, blocks]) =>
    groupBlocks(
      formatSection(context.customization ?? {}, blocks, {
        type,
        command: command?.token ?? null,
        interactive: false,
      })
    )
  );
  return joinGroups(groups, group => renderGroup(context, group), '').join('\n');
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
