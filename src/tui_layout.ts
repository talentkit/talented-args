import { INormalizedChoice } from './descriptors';
import {
  FALLBACK_WIDTH,
  IBannerLayout,
  IContentLine,
  IContentPart,
  formatChoiceToken,
  layoutBanner,
  layoutGroup,
  preferredBannerWidth,
} from './display';
import { IAppInfo } from './options';
import {
  IBannerContent,
  IBlock,
  IBlockGroup,
  ITuiSections,
  formatters,
  groupBlocks,
  joinGroups,
} from './sections';
import { IResolvedStyles, ITextAttr, PLAIN_ATTR } from './styling';
import { ITextTools, padEnd } from './tools';
import { ITuiButton, ITuiEntry, ITuiField, TUI_BUTTONS, TuiModel } from './tui_model';

/**
 * Build positioned and styled view nodes from the editor model.
 * Layout does not draw widgets. Nodes and text are constrained to the terminal dimensions.
 */

/**
 * Text attributes for the interactive editor.
 * Use the terminal's default colors for editor controls, distinguishing states with weight and inversion.
 * The banner uses the same configured styles as help.
 */
export interface ITuiTheme {
  readonly text: ITextAttr;
  readonly muted: ITextAttr;

  /** Application title attributes. */
  readonly title: ITextAttr;
  readonly description: ITextAttr;
  readonly version: ITextAttr;

  readonly logo: ITextAttr;

  /** Titles and row names added to the header or footer with `formatSection`. */
  readonly sectionTitle: ITextAttr;
  readonly rowName: ITextAttr;

  readonly frame: ITextAttr;
  readonly frameActive: ITextAttr;
  readonly panelTitle: ITextAttr;
  readonly panelTitleActive: ITextAttr;

  /** Selected command attributes when focus is in another panel. */
  readonly selected: ITextAttr;

  /** Focused row or button attributes. */
  readonly focused: ITextAttr;

  readonly labelFocused: ITextAttr;
  readonly input: ITextAttr;
  readonly inputFocused: ITextAttr;
  readonly button: ITextAttr;

  /** Problem marker attributes. The explanatory text uses `problem`. */
  readonly error: ITextAttr;

  /** Problem explanation attributes. */
  readonly problem: ITextAttr;
}

export function createTheme(styles: IResolvedStyles): ITuiTheme {
  const accented: ITextAttr = { ...PLAIN_ATTR, color: styles.accent.color };
  const strong: ITextAttr = { ...PLAIN_ATTR, bold: true };
  return {
    text: PLAIN_ATTR,
    muted: { ...PLAIN_ATTR, dim: true },
    title: styles.banner_title,
    description: styles.banner_description,
    version: styles.banner_footer,
    logo: styles.banner_logo,
    sectionTitle: styles.section_title,
    rowName: styles.command_name,
    frame: { ...PLAIN_ATTR, dim: true },
    frameActive: accented,
    panelTitle: PLAIN_ATTR,
    panelTitleActive: strong,
    selected: strong,
    focused: { ...strong, inverse: true },
    labelFocused: strong,
    input: { ...PLAIN_ATTR, underline: true },
    inputFocused: { ...strong, underline: true },
    button: strong,
    error: styles.error,
    problem: strong,
  };
}

export interface IGlyphs {
  readonly topLeft: string;
  readonly topRight: string;
  readonly bottomLeft: string;
  readonly bottomRight: string;
  readonly teeLeft: string;
  readonly teeRight: string;
  readonly horizontal: string;
  readonly vertical: string;

  /** Marker for the selected or focused row. */
  readonly marker: string;

  readonly more: { readonly up: string; readonly down: string };

  /** Marker for a field or message with a validation problem. */
  readonly problem: string;

  /** Suffix indicating truncated text. */
  readonly ellipsis: string;

  readonly mask: string;
  readonly separator: string;
  readonly picker: string;
  readonly radio: { readonly on: string; readonly off: string };
  readonly keys: { readonly vertical: string; readonly horizontal: string };
}

export const UNICODE_GLYPHS: IGlyphs = {
  topLeft: '╭',
  topRight: '╮',
  bottomLeft: '╰',
  bottomRight: '╯',
  teeLeft: '├',
  teeRight: '┤',
  horizontal: '─',
  vertical: '│',
  marker: '▸',
  more: { up: '↑', down: '↓' },
  problem: '!',
  ellipsis: '…',
  mask: '•',
  separator: '·',
  picker: '▾',
  radio: { on: '●', off: '○' },
  keys: { vertical: '↑↓', horizontal: '←→' },
};

/** Fallback glyphs for locales without detected UTF-8 support. */
export const ASCII_GLYPHS: IGlyphs = {
  topLeft: '+',
  topRight: '+',
  bottomLeft: '+',
  bottomRight: '+',
  teeLeft: '+',
  teeRight: '+',
  horizontal: '-',
  vertical: '|',
  marker: '>',
  more: { up: '^', down: 'v' },
  problem: '!',
  ellipsis: '...',
  mask: '*',
  separator: '|',
  picker: 'v',
  radio: { on: '*', off: ' ' },
  keys: { vertical: 'Up/Down', horizontal: 'Left/Right' },
};

// *********************************************************************************************************************

export type IFocusTarget =
  | { readonly kind: 'command'; readonly index: number }
  | { readonly kind: 'field'; readonly index: number }
  | { readonly kind: 'picker'; readonly index: number }
  | { readonly kind: 'button'; readonly button: ITuiButton };

interface IRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Text view node. `role` identifies nodes updated in place while a field is edited. */
export interface ITextNode extends IRect {
  readonly kind: 'text';
  readonly lines: readonly string[];
  readonly attr: ITextAttr;
  readonly role: 'static' | 'preview' | 'message' | 'messageSign' | 'hint' | 'hintSign';

  /** Field associated with a hint or problem marker, or `null` for other text nodes. */
  readonly field: ITuiField | null;
}

/** Focusable row or button with separate focused content and attributes. */
export interface IButtonNode extends IRect {
  readonly kind: 'button';
  readonly target: IFocusTarget;
  readonly content: string;
  readonly focusedContent: string;
  readonly attr: ITextAttr;
  readonly focusedAttr: ITextAttr;
}

/** Editable text field view node. */
export interface IInputNode extends IRect {
  readonly kind: 'input';
  readonly target: IFocusTarget;
  readonly field: ITuiField;
  readonly value: string;
  readonly masked: boolean;
  readonly attr: ITextAttr;
}

export type IViewNode = ITextNode | IButtonNode | IInputNode;

export interface ITuiView {
  readonly nodes: readonly IViewNode[];

  /** Editor rectangle within the terminal, including its banner and footer. */
  readonly bounds: IRect;

  /** Focused widget target, or `null` when the screen is too small to render controls. */
  readonly focus: IFocusTarget | null;
}

/** Scroll offsets stored separately from the model because they depend on terminal dimensions. */
export interface IScrollState {
  commands: number;
  fields: number;
  picker: number;
}

export interface ILayoutContext {
  readonly width: number;
  readonly height: number;
  readonly theme: ITuiTheme;
  readonly glyphs: IGlyphs;
  readonly text: ITextTools;
  readonly appInfo: IAppInfo;

  /** Formatted header and footer for each command. Without it, the header is just the banner. */
  readonly sections?: ITuiSections | undefined;

  readonly scroll: IScrollState;
}

export const MIN_WIDTH = 24;
export const MIN_HEIGHT = 7;

/** Minimum terminal width for displaying both panels side by side. */
const TWO_PANEL_MIN_WIDTH = 60;
const MAX_INPUT_WIDTH = 40;
const COMFORTABLE_INPUT_WIDTH = 24;
const MIN_INPUT_WIDTH = 8;
const MAX_HINT_WIDTH = 32;
const MIN_HINT_WIDTH = 6;

/** Maximum help lines inside the options panel, provided enough rows remain for the field list. */
const MAX_HELP_LINES = 4;
const MIN_LIST_ROWS = 3;

const BUTTON_LABELS: Readonly<Record<ITuiButton, string>> = {
  run: '[ Run ]',
  copy: '[ Copy ]',
  cancel: '[ Cancel ]',
};

export function sameTarget(a: IFocusTarget | null, b: IFocusTarget | null): boolean {
  if (!a || !b || a.kind !== b.kind) {
    return false;
  }
  switch (a.kind) {
    case 'command':
      return b.kind === 'command' && a.index === b.index;
    case 'field':
      return b.kind === 'field' && a.index === b.index;
    case 'picker':
      return b.kind === 'picker' && a.index === b.index;
    case 'button':
      return b.kind === 'button' && a.button === b.button;
  }
}

function focusOf(model: TuiModel): IFocusTarget {
  if (model.picker) {
    return { kind: 'picker', index: model.picker.highlighted };
  }
  switch (model.region) {
    case 'commands':
      return { kind: 'command', index: model.selected };
    case 'fields':
      return { kind: 'field', index: model.fieldIndex };
    case 'buttons':
      return { kind: 'button', button: model.button };
  }
}

/** Compute the maximum measured value without spreading unbounded arrays into `Math.max()`. */
function maxOf<T>(items: readonly T[], measure: (item: T) => number): number {
  let max = 0;
  for (const item of items) {
    const value = measure(item);
    if (value > max) {
      max = value;
    }
  }
  return max;
}

/** Adjust the scroll offset only as far as needed to make the requested row visible. */
function scrollTo(current: number, row: number, visible: number, total: number): number {
  let top = Math.max(0, Math.min(current, total - visible));
  if (row < top) {
    top = row;
  } else if (row >= top + visible) {
    top = row - visible + 1;
  }
  return Math.max(0, top);
}

/** Render a flag's current state. Negatable flags distinguish unset, `true`, and `false`. */
function checkbox(field: ITuiField, value: boolean | null): string {
  if (field.negation === null) {
    return value ? '[x]' : '[ ]';
  }
  return value === null ? '[ ]    ' : value ? '[x] yes' : '[-] no ';
}

/** Format a choice field's summary to fit in the value column, followed by the picker glyph. */
function choiceSummary(
  sensitive: boolean,
  selected: readonly string[],
  width: number,
  glyphs: IGlyphs,
  text: ITextTools
): string {
  const summarize = (textWidth: number): string => {
    if (!selected.length) {
      return text.truncate('(choose)', textWidth);
    }
    if (sensitive) {
      return text.truncate(
        selected.length === 1 ? glyphs.mask.repeat(6) : `${selected.length} selected`,
        textWidth
      );
    }
    const items = selected.map(formatChoiceToken);
    const joined = items.join(', ');
    if (items.length === 1 || text.width(joined) <= textWidth) {
      return text.truncate(joined, textWidth);
    }
    let shown = '';
    let count = 0;
    for (const item of items) {
      const next = shown ? `${shown}, ${item}` : item;
      const remaining = items.length - count - 1;
      if (text.width(`${next} (+${remaining})`) > textWidth) {
        break;
      }
      shown = next;
      count++;
    }
    return count > 0
      ? `${shown} (+${items.length - count})`
      : text.truncate(`${items.length} selected`, textWidth);
  };

  const suffix = ` ${glyphs.picker}`;
  const suffixWidth = text.width(suffix);
  return width > suffixWidth ? summarize(width - suffixWidth) + suffix : summarize(width);
}

/** Keep the rightmost portion of a string when a filter query overflows its input width. */
function fitTail(content: string, width: number, ellipsis: string, text: ITextTools): string {
  if (text.width(content) <= width) {
    return content;
  }
  const ellipsisWidth = text.width(ellipsis);
  if (width <= ellipsisWidth) {
    return text.truncate(content, width);
  }
  let suffix = '';
  for (const char of [...content].reverse()) {
    const next = char + suffix;
    if (text.width(next) + ellipsisWidth > width) {
      break;
    }
    suffix = next;
  }
  return ellipsis + suffix;
}

class Canvas {
  public readonly nodes: IViewNode[] = [];

  constructor(private readonly context: ILayoutContext) {}

  /** Add a view node only if its rectangle fits entirely within the screen. */
  add(node: IViewNode): void {
    const { width, height } = this.context;
    if (
      node.width < 1 ||
      node.height < 1 ||
      node.x < 0 ||
      node.y < 0 ||
      node.x + node.width > width ||
      node.y + node.height > height
    ) {
      return;
    }
    this.nodes.push(node);
  }

  /** Add one text line, truncated and padded to the specified cell width. */
  text(
    x: number,
    y: number,
    width: number,
    content: string,
    attr: ITextAttr,
    role: ITextNode['role'] = 'static',
    field: ITuiField | null = null
  ): void {
    this.add({
      kind: 'text',
      x,
      y,
      width,
      height: 1,
      lines: [this.fit(content, width)],
      attr,
      role,
      field,
    });
  }

  fit(content: string, width: number): string {
    return padEnd(this.context.text.truncate(content, width), width, this.context.text);
  }

  /** Draw a horizontal divider spanning a framed panel at row `y`. */
  divider(rect: IRect, y: number, active: boolean): void {
    const { glyphs, theme } = this.context;
    this.text(
      rect.x,
      y,
      rect.width,
      glyphs.teeLeft + glyphs.horizontal.repeat(Math.max(0, rect.width - 2)) + glyphs.teeRight,
      active ? theme.frameActive : theme.frame
    );
  }

  /** Wrap `content` to `width`, clamping to `maxLines` with an ellipsis on the last line. */
  wrappedText(
    x: number,
    y: number,
    width: number,
    maxLines: number,
    content: string,
    attr: ITextAttr
  ): void {
    const { text } = this.context;
    const lines = text.wrap(content, width);
    if (lines.length > maxLines) {
      lines.splice(
        maxLines - 1,
        Infinity,
        text.truncate(lines.slice(maxLines - 1).join(' '), width)
      );
    }
    lines.forEach((line, index) => this.text(x, y + index, width, line, attr));
  }

  frame(rect: IRect, title: string, active: boolean, more: { up: boolean; down: boolean }): void {
    const { glyphs, theme, text } = this.context;
    const attr = active ? theme.frameActive : theme.frame;
    const { x, y, width, height } = rect;
    if (width < 2 || height < 2) {
      return;
    }

    const static_ = (nodeX: number, nodeY: number, lines: string[], nodeAttr: ITextAttr) =>
      this.add({
        kind: 'text',
        x: nodeX,
        y: nodeY,
        width: Math.max(1, text.width(lines[0] ?? '')),
        height: lines.length,
        lines,
        attr: nodeAttr,
        role: 'static',
        field: null,
      });

    static_(x, y, [glyphs.topLeft + glyphs.horizontal.repeat(width - 2) + glyphs.topRight], attr);
    static_(
      x,
      y + height - 1,
      [glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight],
      attr
    );
    if (height > 2) {
      const side = new Array<string>(height - 2).fill(glyphs.vertical);
      static_(x, y + 1, side, attr);
      static_(x + width - 1, y + 1, side, attr);
    }

    const titleWidth = width - 6;
    if (title && titleWidth >= 3) {
      const shown = ` ${text.truncate(title, titleWidth)} `;
      static_(x + 2, y, [shown], active ? theme.panelTitleActive : theme.panelTitle);
    }

    // Corner arrows indicate rows hidden above or below the visible list.
    if (more.up && width >= 5) {
      static_(x + width - 3, y, [glyphs.more.up], attr);
    }
    if (more.down && width >= 5) {
      static_(x + width - 3, y + height - 1, [glyphs.more.down], attr);
    }
  }
}

// *********************************************************************************************************************

function layoutCommands(canvas: Canvas, model: TuiModel, context: ILayoutContext, rect: IRect) {
  const { theme, glyphs, text, scroll } = context;
  const active = model.region === 'commands';
  const visible = rect.height - 2;
  const total = model.entries.length;

  scroll.commands = scrollTo(scroll.commands, model.selected, visible, total);
  canvas.frame(rect, 'Commands', active, {
    up: scroll.commands > 0,
    down: scroll.commands + visible < total,
  });

  const innerWidth = rect.width - 2;
  const labelWidth = Math.max(...model.entries.map(entry => text.width(entry.label)));
  // Show command summaries beside names when the panel is wide enough.
  const withSummary = innerWidth >= labelWidth + 3 + 24;

  model.entries.slice(scroll.commands, scroll.commands + visible).forEach((entry, offset) => {
    const index = scroll.commands + offset;
    const isSelected = index === model.selected;
    const label = withSummary
      ? `${padEnd(entry.label, labelWidth, text)}  ${entry.summary}`
      : entry.label;
    const mark = (shown: boolean) =>
      canvas.fit(` ${shown ? glyphs.marker : ' '} ${label}`, innerWidth);

    canvas.add({
      kind: 'button',
      target: { kind: 'command', index },
      x: rect.x + 1,
      y: rect.y + 1 + offset,
      width: innerWidth,
      height: 1,
      content: mark(isSelected),
      focusedContent: mark(true),
      attr: isSelected ? theme.selected : theme.text,
      focusedAttr: theme.focused,
    });
  });
}

type IFieldRow =
  | { readonly kind: 'details'; readonly text: string }
  | { readonly kind: 'divider' }
  | { readonly kind: 'field'; readonly field: ITuiField; readonly index: number }
  | { readonly kind: 'heading'; readonly title: string }
  | { readonly kind: 'empty'; readonly text: string }
  | { readonly kind: 'blank' };

function fieldRows(
  entry: ITuiEntry,
  fields: readonly ITuiField[],
  text: ITextTools,
  headerWidth: number
): IFieldRow[] {
  const rows: IFieldRow[] = [];
  const details = entry.command ? entry.details.trim() : '';
  if (details) {
    for (const line of text.wrap(details, Math.max(1, headerWidth))) {
      rows.push({ kind: 'details', text: line });
    }
    rows.push({ kind: 'divider' });
  }
  if (!fields.length) {
    rows.push({ kind: 'empty', text: 'There are no options to fill in.' });
    return rows;
  }
  const hasBothGroups =
    fields.some(field => field.group === 'command') &&
    fields.some(field => field.group === 'common');
  fields.forEach((field, index) => {
    if (hasBothGroups && field.group === 'common' && fields[index - 1]?.group === 'command') {
      rows.push({ kind: 'blank' }, { kind: 'heading', title: 'Common options' });
    }
    rows.push({ kind: 'field', field, index });
  });
  return rows;
}

function helpHeightFor(help: readonly string[], text: ITextTools, width: number): number {
  return Math.min(
    MAX_HELP_LINES,
    Math.max(0, ...help.map(content => (content ? text.wrap(content, width).length : 0)))
  );
}

function commandPanelWidth(model: TuiModel, text: ITextTools, width: number): number {
  const widestLabel = Math.max(...model.entries.map(entry => text.width(entry.label)));
  return Math.min(Math.max(widestLabel + 6, 18), Math.floor(width * 0.4), 34);
}

/** Measure every entry so changing commands or typing does not resize the editor. */
function preferredWidth(model: TuiModel, appInfo: IAppInfo, text: ITextTools): number {
  const fieldsWidth = Math.max(
    ...model.entries.map(entry => {
      const fields = model.fieldsFor(entry);
      const nameWidth = Math.max(
        0,
        ...fields.map(field => text.width(field.name) + (field.required ? 2 : 0))
      );
      const hintWidth = Math.min(
        MAX_HINT_WIDTH,
        Math.max(0, ...fields.map(field => text.width(field.hint)))
      );
      const valueWidth = fields.some(field => field.kind === 'text' || field.kind === 'choice')
        ? COMFORTABLE_INPUT_WIDTH
        : Math.max(0, ...fields.map(field => text.width(checkbox(field, null))));
      const choiceWidth = Math.max(
        0,
        ...fields.map(field => {
          const choices = field.input.choices;
          if (!choices?.length) {
            return 0;
          }
          const widestVal = maxOf(choices, choice => text.width(formatChoiceToken(choice.raw)));
          const widestDesc = maxOf(choices, choice => text.width(choice.description));
          return widestDesc ? Math.min(96, widestVal + widestDesc + 14) : widestVal + 14;
        })
      );
      return Math.max(fields.length ? nameWidth + valueWidth + hintWidth + 10 : 36, choiceWidth);
    })
  );
  const commandsWidth =
    model.entries.length > 1 ? commandPanelWidth(model, text, MAX_SCREEN_WIDTH) : 0;
  const logoWidth = Math.max(0, ...appInfo.logo.map(line => text.width(line)));
  // A logo too wide for the editor is left out, and should not widen it.
  const bannerWidth = preferredBannerWidth(
    logoWidth <= MAX_SCREEN_WIDTH ? appInfo : { ...appInfo, logo: [] },
    text
  );
  return Math.min(
    MAX_SCREEN_WIDTH,
    Math.max(
      model.entries.length > 1 ? TWO_PANEL_MIN_WIDTH : 34,
      fieldsWidth + commandsWidth,
      bannerWidth
    )
  );
}

function layoutFields(canvas: Canvas, model: TuiModel, context: ILayoutContext, rect: IRect) {
  const { theme, glyphs, text, scroll } = context;
  const active = model.region === 'fields';
  const { entry, fields } = model;
  const innerHeight = rect.height - 2;
  const innerWidth = rect.width - 2;
  const innerX = rect.x + 1;
  const nameX = innerX + 1;

  const helpWidth = innerWidth - 2;
  const rows = fieldRows(entry, fields, text, helpWidth);

  // Reserve help space for the longest explanation available for this command,
  // so moving focus does not shift the field rows.
  const minListRows = Math.min(Math.max(rows.length, 1), MIN_LIST_ROWS);
  const helpHeight = Math.min(
    helpHeightFor(model.possibleHelp, text, helpWidth),
    Math.max(0, innerHeight - minListRows - 1)
  );
  const withHelp = helpHeight > 0;
  const visible = withHelp ? innerHeight - helpHeight - 1 : innerHeight;
  if (withHelp) {
    canvas.wrappedText(
      nameX,
      rect.y + 1 + visible + 1,
      helpWidth,
      helpHeight,
      model.help,
      theme.text
    );
  }

  const focusedRow = rows.findIndex(row => row.kind === 'field' && row.index === model.fieldIndex);
  scroll.fields = scrollTo(scroll.fields, Math.max(0, focusedRow), visible, rows.length);
  if (model.fieldIndex === 0 && focusedRow >= 0 && focusedRow < visible) {
    // Keep the command header above the first field visible whenever both fit on screen.
    scroll.fields = 0;
  } else if (scroll.fields > 0 && rows[scroll.fields]?.kind === 'divider') {
    // Avoid leaving a bare divider directly under the top panel border when scrolled past the header.
    scroll.fields = Math.min(rows.length - 1, scroll.fields + 1);
  } else if (scroll.fields > 0 && rows[scroll.fields]?.kind === 'heading') {
    // Keep the blank row above a group heading visible so the heading is distinct from fields.
    scroll.fields = Math.max(0, scroll.fields - 1);
  }

  const title = entry.command
    ? entry.label
    : model.entries.length > 1
    ? 'Options without a command'
    : 'Options';
  canvas.frame(rect, title, active, {
    up: scroll.fields > 0,
    down: scroll.fields + visible < rows.length,
  });

  // Allocate columns for the marker, option name, value, and remaining hint space.
  const nameOf = (field: ITuiField) => field.name + (field.required ? ' *' : '');
  const nameWidth = fields.length
    ? Math.min(
        Math.max(...fields.map(field => text.width(nameOf(field)))),
        Math.max(8, Math.floor(innerWidth * 0.45))
      )
    : 0;
  const valueX = nameX + 2 + nameWidth + 2;
  const room = innerX + innerWidth - 1 - valueX;
  // Allocate hint space while preserving enough width to edit values.
  const wantedHintWidth = Math.min(
    MAX_HINT_WIDTH,
    Math.max(0, ...fields.map(field => text.width(field.hint)))
  );
  const inputWidth = Math.max(
    Math.min(MIN_INPUT_WIDTH, room),
    Math.min(
      MAX_INPUT_WIDTH,
      Math.max(Math.min(COMFORTABLE_INPUT_WIDTH, room), room - wantedHintWidth - 2)
    )
  );
  const hintX = valueX + inputWidth + 2;
  const hintWidth = innerX + innerWidth - 1 - hintX;
  const flagWidth = Math.max(0, ...fields.map(field => text.width(checkbox(field, null))));

  rows.slice(scroll.fields, scroll.fields + visible).forEach((row, offset) => {
    const y = rect.y + 1 + offset;
    if (row.kind === 'blank') {
      return;
    }
    if (row.kind === 'details') {
      canvas.text(nameX, y, innerWidth - 2, row.text, theme.muted);
      return;
    }
    if (row.kind === 'divider') {
      canvas.divider(rect, y, active);
      return;
    }
    if (row.kind === 'empty') {
      canvas.text(nameX, y, innerWidth - 2, row.text, theme.muted);
      return;
    }
    if (row.kind === 'heading') {
      canvas.text(nameX, y, innerWidth - 2, row.title, theme.muted);
      return;
    }

    const { field, index } = row;
    const target: IFocusTarget = { kind: 'field', index };
    const isFocused = active && index === model.fieldIndex;
    const error = model.error(field);
    const label = (marked: boolean) =>
      `${marked ? glyphs.marker : ' '} ${canvas.fit(nameOf(field), nameWidth)}`;

    if (field.kind === 'flag') {
      const buttonWidth = Math.min(valueX - nameX + flagWidth, innerWidth - 2);
      const content = (marked: boolean) =>
        canvas.fit(`${label(marked)}  ${checkbox(field, model.flag(field))}`, buttonWidth);
      canvas.add({
        kind: 'button',
        target,
        x: nameX,
        y,
        width: buttonWidth,
        height: 1,
        content: content(false),
        focusedContent: content(true),
        attr: theme.text,
        focusedAttr: theme.labelFocused,
      });
    } else {
      canvas.text(
        nameX,
        y,
        2 + nameWidth,
        label(isFocused),
        isFocused ? theme.labelFocused : error !== null ? theme.problem : theme.text
      );
      if (error !== null && !isFocused) {
        // Replace the focus marker with a colored problem marker, leaving the option name in default colors.
        canvas.text(nameX, y, 1, glyphs.problem, theme.error);
      }
      if (field.kind === 'choice') {
        const selected = model.selectedChoices(field);
        const display = canvas.fit(
          choiceSummary(field.input.sensitive, selected, inputWidth, glyphs, text),
          inputWidth
        );
        canvas.add({
          kind: 'button',
          target,
          x: valueX,
          y,
          width: inputWidth,
          height: 1,
          content: display,
          focusedContent: display,
          attr: selected.length ? theme.text : theme.muted,
          focusedAttr: theme.focused,
        });
      } else {
        canvas.add({
          kind: 'input',
          target,
          field,
          x: valueX,
          y,
          width: inputWidth,
          height: 1,
          value: model.text(field),
          masked: field.input.sensitive,
          attr: isFocused ? theme.inputFocused : theme.input,
        });
      }
    }

    if (hintWidth >= MIN_HINT_WIDTH) {
      // Always create the hint marker node so edits can toggle it without rebuilding widgets.
      canvas.text(
        hintX - 2,
        y,
        1,
        error !== null ? glyphs.problem : '',
        error !== null ? theme.error : theme.text,
        'hintSign',
        field
      );
      canvas.text(
        hintX,
        y,
        hintWidth,
        error ?? field.hint,
        error !== null ? theme.problem : theme.muted,
        'hint',
        field
      );
    }
  });
}

type IPickerRow =
  | { readonly kind: 'group' | 'empty'; readonly text: string }
  | { readonly kind: 'choice'; readonly choice: INormalizedChoice; readonly index: number };

function pickerRows(choices: readonly INormalizedChoice[]): IPickerRow[] {
  if (!choices.length) {
    return [{ kind: 'empty', text: 'No matching choices' }];
  }
  const rows: IPickerRow[] = [];
  let currentGroup: string | null = null;
  choices.forEach((choice, index) => {
    if (choice.group !== null && choice.group !== currentGroup) {
      rows.push({ kind: 'group', text: choice.group });
    }
    currentGroup = choice.group;
    rows.push({ kind: 'choice', choice, index });
  });
  return rows;
}

function layoutPicker(canvas: Canvas, model: TuiModel, context: ILayoutContext, rect: IRect) {
  const picker = model.picker;
  if (!picker) {
    return;
  }
  const { theme, glyphs, text, scroll } = context;
  const innerX = rect.x + 1;
  const innerWidth = rect.width - 2;
  const innerHeight = rect.height - 2;
  if (innerWidth < 4 || innerHeight < 1) {
    return;
  }

  const multiple = picker.field.input.multiple;
  const rows = pickerRows(picker.filtered);
  const selectedSet = new Set(picker.selected);
  const hasAnyDesc = picker.choices.some(choice => choice.description !== '');
  const showFilter = innerHeight >= 2;
  const showTopDivider = innerHeight >= 5;
  const detailLines = hasAnyDesc ? (innerHeight >= 10 ? 2 : innerHeight >= 7 ? 1 : 0) : 0;
  const detailSectionHeight = detailLines > 0 ? detailLines + 1 : 0;
  const listTopOffset = (showFilter ? 1 : 0) + (showTopDivider ? 1 : 0);
  const visible = Math.max(1, innerHeight - listTopOffset - detailSectionHeight);

  const highlightedRow = rows.findIndex(
    row => row.kind === 'choice' && row.index === picker.highlighted
  );
  scroll.picker = scrollTo(scroll.picker, Math.max(0, highlightedRow), visible, rows.length);
  if (picker.highlighted === 0 && highlightedRow >= 0 && highlightedRow < visible) {
    scroll.picker = 0;
  } else if (
    visible > 1 &&
    highlightedRow > 0 &&
    rows[highlightedRow - 1]?.kind === 'group' &&
    scroll.picker === highlightedRow
  ) {
    // Keep the group heading directly above the first item of a group visible when scrolled to it.
    scroll.picker--;
  }

  const title = multiple
    ? `${picker.field.name} (${picker.selected.length} selected)`
    : picker.field.name;
  canvas.frame(rect, title, true, {
    up: scroll.picker > 0,
    down: scroll.picker + visible < rows.length,
  });

  if (showFilter) {
    const filterY = rect.y + 1;
    const total = picker.choices.length;
    const countText = picker.filter
      ? `${picker.filtered.length} / ${total}`
      : `${total} ${total === 1 ? 'choice' : 'choices'}`;
    const countWidth = text.width(countText);
    const showCount = innerWidth - 2 >= countWidth + 14;
    const filterAreaWidth = innerWidth - 2 - (showCount ? countWidth + 2 : 0);
    const prefix = 'Filter: ';
    const prefixWidth = text.width(prefix);
    canvas.text(innerX + 1, filterY, Math.min(prefixWidth, filterAreaWidth), prefix, theme.muted);
    const queryWidth = filterAreaWidth - prefixWidth;
    if (queryWidth > 0) {
      canvas.text(
        innerX + 1 + prefixWidth,
        filterY,
        queryWidth,
        picker.filter
          ? fitTail(picker.filter, queryWidth, glyphs.ellipsis, text)
          : '(type to filter)',
        picker.filter ? theme.text : theme.muted
      );
    }
    if (showCount) {
      canvas.text(
        innerX + innerWidth - 1 - countWidth,
        filterY,
        countWidth,
        countText,
        theme.muted
      );
    }
  }

  if (showTopDivider) {
    canvas.divider(rect, rect.y + 2, true);
  }

  // Size the value column from all choices so columns stay stable while scrolling and filtering.
  const prefixWidth = 8; // ' ' + marker + ' ' + '[x]' + ' ' + trailing padding
  const contentWidth = Math.max(1, innerWidth - prefixWidth);
  const widestValue = maxOf(picker.choices, choice => text.width(formatChoiceToken(choice.raw)));
  const valueColWidth = Math.min(widestValue, Math.max(10, Math.floor(contentWidth * 0.45)));
  const descColWidth = contentWidth - valueColWidth - 2;
  const showInlineDesc = hasAnyDesc && descColWidth >= 12;

  const listY = rect.y + 1 + listTopOffset;
  rows.slice(scroll.picker, scroll.picker + visible).forEach((row, offset) => {
    const y = listY + offset;
    if (row.kind !== 'choice') {
      canvas.text(innerX + 1, y, innerWidth - 2, row.text, theme.muted);
      return;
    }

    const selected = selectedSet.has(row.choice.raw);
    const indicator = multiple
      ? selected
        ? '[x]'
        : '[ ]'
      : selected
      ? `(${glyphs.radio.on})`
      : `(${glyphs.radio.off})`;
    const valueStr = formatChoiceToken(row.choice.raw);
    let bodyText: string;
    if (showInlineDesc) {
      const valFit = padEnd(text.truncate(valueStr, valueColWidth), valueColWidth, text);
      bodyText = row.choice.description
        ? `${valFit}  ${text.truncate(row.choice.description, descColWidth)}`
        : valFit;
    } else {
      bodyText = text.truncate(valueStr, contentWidth);
    }

    const line = (marked: boolean) =>
      canvas.fit(` ${marked ? glyphs.marker : ' '} ${indicator} ${bodyText}`, innerWidth);
    canvas.add({
      kind: 'button',
      target: { kind: 'picker', index: row.index },
      x: innerX,
      y,
      width: innerWidth,
      height: 1,
      content: line(false),
      focusedContent: line(true),
      attr: selected ? theme.selected : theme.text,
      focusedAttr: theme.focused,
    });
  });

  if (detailLines > 0) {
    const dividerY = listY + visible;
    canvas.divider(rect, dividerY, true);
    const detailWidth = innerWidth - 2;
    const desc = picker.filtered[picker.highlighted]?.description ?? '';
    if (desc && detailWidth > 0) {
      canvas.wrappedText(innerX + 1, dividerY + 1, detailWidth, detailLines, desc, theme.text);
    }
  }
}

/** Key hints removed in this order when the footer is too narrow. */
const EXPENDABLE_HINTS = ['Ctrl-A all', 'Type filter', 'Enter open', 'Enter confirm', 'Tab switch'];

function hintLine(model: TuiModel, glyphs: IGlyphs, text: ITextTools, width: number): string {
  const { vertical, horizontal } = glyphs.keys;
  const parts: string[] = [];

  if (model.picker) {
    parts.push(`${vertical} move`);
    if (model.picker.field.input.multiple) {
      parts.push('Space toggle', 'Type filter', 'Ctrl-A all', 'Enter done');
    } else {
      parts.push('Type filter', 'Enter select');
    }
    parts.push(model.picker.filter ? 'Esc clear' : 'Esc cancel');
  } else {
    const canSwitch = model.availableRegions().length > 1;
    switch (model.region) {
      case 'commands':
        parts.push(`${vertical} select`, 'Enter open');
        break;
      case 'fields':
        parts.push(`${vertical} move`);
        if (model.focusedField?.kind === 'flag') {
          parts.push('Space toggle');
        } else if (model.focusedField?.kind === 'choice') {
          parts.push('Enter choose', 'Ctrl-U clear');
        } else {
          parts.push('Ctrl-U clear');
        }
        break;
      case 'buttons':
        parts.push(`${horizontal} choose`, 'Enter confirm');
        break;
    }
    if (canSwitch) {
      parts.push('Tab switch');
    }
    parts.push('Ctrl-R run', 'Ctrl-Y copy', model.escapeLeaves ? 'Esc cancel' : 'Esc back');
  }

  const separator = ` ${glyphs.separator} `;
  for (const hint of EXPENDABLE_HINTS) {
    if (text.width(parts.join(separator)) <= width) {
      break;
    }
    const index = parts.indexOf(hint);
    if (index >= 0) {
      parts.splice(index, 1);
    }
  }
  return parts.join(separator);
}

export interface ITuiMessageLook {
  readonly text: string;
  readonly attr: ITextAttr;

  /** Whether to show a problem marker before the message. */
  readonly isProblem: boolean;
}

/** Choose the footer message: a validation error, an informational message, or key hints. */
export function messageOf(
  model: TuiModel,
  theme: ITuiTheme,
  glyphs: IGlyphs,
  text: ITextTools,
  width: number
): ITuiMessageLook {
  if (model.picker) {
    return { text: hintLine(model, glyphs, text, width), attr: theme.muted, isProblem: false };
  }
  if (model.message) {
    const isProblem = model.message.kind === 'error';
    return { text: model.message.text, attr: isProblem ? theme.problem : theme.text, isProblem };
  }
  const field = model.focusedField;
  const error = field ? model.error(field) : null;
  if (field && error !== null) {
    // Repeat the focused field's error here in case the hint column is hidden or too narrow.
    return { text: `${field.name}: ${error}`, attr: theme.problem, isProblem: true };
  }
  return { text: hintLine(model, glyphs, text, width), attr: theme.muted, isProblem: false };
}

/** Panel rows reserved before allocating space to the logo, including panel borders. */
const MIN_PANEL_ROWS = 12;

/** Panel rows retained before collapsing a banner without a logo. */
const MIN_COMPACT_PANEL_ROWS = 8;

/** Maximum editor width, even when the terminal has room for more. */
const MAX_SCREEN_WIDTH = 120;

export interface IHeaderPlan extends IBannerLayout {
  /** Editor width. Additional terminal columns remain unused. */
  readonly width: number;
}

function footerHeightFor(height: number): number {
  // Reserve rows for the command preview and buttons, plus a message row when height permits.
  return 2 + (height >= 9 ? 1 : 0);
}

/** Choose the shared banner layout while reserving space for editor controls. */
export function planHeader(
  appInfo: IAppInfo,
  text: ITextTools,
  width: number,
  height: number,
  panelRows = MIN_PANEL_ROWS
): IHeaderPlan {
  const info = { ...appInfo, title: appInfo.title || 'Options' };
  const logoWidth = Math.max(0, ...info.logo.map(line => text.width(line)));
  const footerHeight = footerHeightFor(height);
  const withGap = (banner: IBannerLayout): IBannerLayout => ({
    ...banner,
    rows: [...banner.rows, []],
  });

  if (info.logo.length) {
    // Span the whole editor, so the logo lines up with the right edge of the panels.
    const besideWidth = Math.min(width, MAX_SCREEN_WIDTH);
    const beside = withGap(layoutBanner(info, text, besideWidth));
    if (
      beside.logo === 'beside' &&
      height - beside.rows.length - footerHeight >= Math.min(panelRows, MIN_PANEL_ROWS)
    ) {
      return { ...beside, width: besideWidth };
    }

    const stackedWidth = Math.min(width, Math.max(FALLBACK_WIDTH, logoWidth + 2));
    const stacked = withGap(layoutBanner(info, text, stackedWidth));
    if (
      stackedWidth <= MAX_SCREEN_WIDTH &&
      (stacked.logo === 'above' || stacked.logo === 'below') &&
      height - stacked.rows.length - footerHeight >= Math.min(panelRows, MIN_PANEL_ROWS)
    ) {
      return { ...stacked, width: stackedWidth };
    }
  }

  const screenWidth = Math.min(width, MAX_SCREEN_WIDTH);
  const banner = withGap(layoutBanner({ ...info, logo: [] }, text, screenWidth));
  const available = Math.max(
    1,
    height - footerHeight - Math.min(panelRows, MIN_COMPACT_PANEL_ROWS)
  );
  if (banner.rows.length <= available) {
    return { ...banner, width: screenWidth };
  }

  // On short terminals, keep a compact title and version above the scrollable controls.
  const rows: IBannerLayout['rows'][number][] = [
    [{ x: 0, text: text.truncate(info.title, screenWidth), style: 'title' }],
  ];
  if (info.version && available >= 2) {
    rows.push([
      { x: 2, text: text.truncate(info.version, Math.max(1, screenWidth - 2)), style: 'version' },
    ]);
  }
  return { rows, logo: 'none', textWidth: screenWidth, width: screenWidth };
}

/** Text added around the banner and under the editor, as lines for one entry. */
interface IExtraLines {
  readonly hasBanner: boolean;
  readonly beforeBanner: IContentLine[];
  readonly afterBanner: IContentLine[];
  readonly footer: IContentLine[];
}

const DEFAULT_SECTIONS = { header: [formatters.banner()], footer: [] };

/** Terminal escape sequences, such as colors (CSI) and hyperlinks (OSC). */
// eslint-disable-next-line no-control-regex
const ESCAPE_SEQUENCES = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

function extraLinesFor(
  command: string | null,
  context: ILayoutContext,
  width: number
): IExtraLines {
  const { header, footer } = context.sections?.get(command) ?? DEFAULT_SECTIONS;
  /**
   * Lay out titles, text and tables with blank lines between them, and a blank line
   * on the `gap` side, toward the banner or the editor. Raw text gets no blank lines.
   */
  const linesOf = (blocks: readonly IBlock[], gap: 'before' | 'after' | null): IContentLine[] => {
    const groups = groupBlocks(blocks).filter(
      (group): group is Exclude<IBlockGroup, IBannerContent> => group.kind !== 'banner'
    );
    const lines = joinGroups(groups, group => layoutGroup(group, context.text, width, 2), []);
    const edge = gap === 'before' ? groups[0] : groups[groups.length - 1];
    if (!edge || edge.kind === 'raw') {
      return lines;
    }
    return gap === 'before' ? [[], ...lines] : gap === 'after' ? [...lines, []] : lines;
  };
  const bannerIndex = header.findIndex(block => block.kind === 'banner');
  return {
    hasBanner: bannerIndex >= 0,
    // The banner starts with a blank row of its own.
    beforeBanner: linesOf(
      bannerIndex >= 0 ? header.slice(0, bannerIndex) : header,
      bannerIndex >= 0 ? null : 'after'
    ),
    afterBanner: linesOf(bannerIndex >= 0 ? header.slice(bannerIndex + 1) : [], 'after'),
    footer: linesOf(footer, 'before'),
  };
}

/**
 * Keep at most `room` lines, padded to `reserved` so switching commands does not resize
 * the editor. Text that does not fit ends with an ellipsis.
 */
function fitLines(
  lines: readonly IContentLine[],
  reserved: number,
  room: number,
  ellipsis: string
): IContentLine[] {
  const count = Math.max(0, Math.min(reserved, room));
  const kept = lines.slice(0, count);
  if (lines.length > count && count > 0) {
    kept[count - 1] = [{ x: 2, text: ellipsis, style: 'text', row: null }];
  }
  while (kept.length < count) {
    kept.push([]);
  }
  return kept;
}

export function layoutTui(model: TuiModel, context: ILayoutContext): ITuiView {
  const { theme, glyphs, text, appInfo } = context;
  const width = Math.min(context.width, preferredWidth(model, appInfo, text));
  const canvas = new Canvas(context);

  if (width < MIN_WIDTH || context.height < MIN_HEIGHT) {
    text
      .wrap(
        'The terminal is too small. Make it bigger, or press Ctrl-C to leave.',
        Math.max(1, width)
      )
      .slice(0, context.height)
      .forEach((line, index) => canvas.text(0, index, width, line, theme.text));
    return {
      nodes: canvas.nodes,
      bounds: { x: 0, y: 0, width, height: context.height },
      focus: null,
    };
  }

  const hasCommands = model.entries.length > 1;
  const sideBySide = hasCommands && width >= TWO_PANEL_MIN_WIDTH;
  const leftWidth = sideBySide ? commandPanelWidth(model, text, width) : 0;
  const fieldsHeight = Math.max(
    ...model.entries.map(entry => {
      const contentWidth = Math.max(1, width - leftWidth - 4);
      const helpHeight = helpHeightFor(model.possibleHelpFor(entry), text, contentWidth);
      return (
        Math.max(1, fieldRows(entry, model.fieldsFor(entry), text, contentWidth).length) +
        (helpHeight ? helpHeight + 1 : 0) +
        2
      );
    })
  );
  const commandsHeight = hasCommands ? model.entries.length + 2 : 0;
  const basePanelHeight = Math.max(fieldsHeight, commandsHeight);
  const panelHeight = model.picker
    ? Math.max(basePanelHeight, pickerRows(model.picker.choices).length + 6)
    : basePanelHeight;
  const footerHeight = footerHeightFor(context.height);

  const extras = extraLinesFor(model.entry.command?.token ?? null, context, width);
  const plan: Pick<IHeaderPlan, 'rows'> = extras.hasBanner
    ? planHeader(appInfo, text, width, context.height, panelHeight)
    : { rows: [] };
  // Reserve what the tallest entry needs, and give the editor its rows before the extra text.
  const allExtras = model.entries.map(entry =>
    extraLinesFor(entry.command?.token ?? null, context, width)
  );
  const reserved = (pick: (lines: IExtraLines) => readonly IContentLine[]) =>
    Math.max(0, ...allExtras.map(lines => pick(lines).length));
  let room = Math.max(
    0,
    context.height - plan.rows.length - footerHeight - Math.min(panelHeight, MIN_PANEL_ROWS)
  );
  const fit = (pick: (lines: IExtraLines) => readonly IContentLine[]) => {
    const lines = fitLines(pick(extras), reserved(pick), room, glyphs.ellipsis);
    room -= lines.length;
    return lines;
  };
  const beforeBanner = fit(lines => lines.beforeBanner);
  const afterBanner = fit(lines => lines.afterBanner);
  const footerLines = fit(lines => lines.footer);

  const headerHeight = beforeBanner.length + plan.rows.length + afterBanner.length;
  const height = Math.min(
    context.height,
    headerHeight + panelHeight + footerHeight + footerLines.length
  );
  const bounds = {
    x: Math.floor((context.width - width) / 2),
    y: Math.floor((context.height - height) / 2),
    width,
    height,
  };
  const showMessage = footerHeight > 2;

  const contentAttr: Readonly<Record<IContentPart['style'], ITextAttr>> = {
    section_title: theme.sectionTitle,
    text: theme.text,
    raw: theme.text,
    row_name: theme.rowName,
    row_description: theme.text,
  };
  const drawLines = (lines: readonly IContentLine[], top: number) =>
    lines.forEach((line, offset) => {
      for (const part of line) {
        // The editor draws its own styles, so escape sequences in raw text would show up as junk.
        const content = part.style === 'raw' ? part.text.replace(ESCAPE_SEQUENCES, '') : part.text;
        const partWidth = Math.min(text.width(content), width - part.x);
        canvas.text(part.x, top + offset, partWidth, content, contentAttr[part.style]);
      }
    });

  drawLines(beforeBanner, 0);
  plan.rows.forEach((row, offset) => {
    for (const part of row) {
      const y = beforeBanner.length + offset;
      canvas.text(part.x, y, text.width(part.text), part.text, theme[part.style]);
    }
  });
  drawLines(afterBanner, beforeBanner.length + plan.rows.length);

  // Panels
  const body: IRect = {
    x: 0,
    y: headerHeight,
    width,
    height: height - headerHeight - footerHeight - footerLines.length,
  };
  if (model.picker) {
    layoutPicker(canvas, model, context, body);
  } else if (sideBySide) {
    layoutCommands(canvas, model, context, { ...body, width: leftWidth });
    layoutFields(canvas, model, context, {
      ...body,
      x: leftWidth,
      width: width - leftWidth,
    });
  } else if (hasCommands && model.region === 'commands') {
    // On narrow terminals, show only the panel corresponding to the current focus.
    layoutCommands(canvas, model, context, body);
  } else {
    layoutFields(canvas, model, context, body);
  }

  // Footer
  let y = body.y + body.height;
  canvas.text(1, y, 2, '$', theme.muted);
  canvas.text(3, y, width - 4, model.preview(), theme.text, 'preview');
  y++;

  // Align footer text with the command preview, leaving a column for prompts and problem markers.
  let buttonX = 3;
  for (const button of TUI_BUTTONS) {
    const content = BUTTON_LABELS[button];
    canvas.add({
      kind: 'button',
      target: { kind: 'button', button },
      x: buttonX,
      y,
      width: content.length,
      height: 1,
      content,
      focusedContent: content,
      attr: theme.button,
      focusedAttr: theme.focused,
    });
    buttonX += content.length + 2;
  }
  y++;

  if (showMessage) {
    const message = messageOf(model, theme, glyphs, text, width - 4);
    canvas.text(
      1,
      y,
      2,
      message.isProblem ? glyphs.problem : '',
      message.isProblem ? theme.error : theme.text,
      'messageSign'
    );
    canvas.text(3, y, width - 4, message.text, message.attr, 'message');
    y++;
  }
  drawLines(footerLines, y);

  return {
    nodes: canvas.nodes.map(node => ({ ...node, x: node.x + bounds.x, y: node.y + bounds.y })),
    bounds,
    focus: focusOf(model),
  };
}
