import { DefinitionError } from './errors';
import { isPlainObject } from './tools';

/** A heading, such as `Usage`. */
export interface ITitleContent {
  readonly kind: 'title';
  readonly text: string;
}

/** Text indented like the rest of a section. Line breaks are kept, and long lines wrap. */
export interface ITextContent {
  readonly kind: 'text';
  readonly text: string;
}

/** One row of a two-column table. Rows next to each other share their columns. */
export interface IRowContent {
  readonly kind: 'row';
  readonly name: string;
  readonly description: string;
}

/** The program name, description, version and logo. Only the header has it. */
export interface IBannerContent {
  readonly kind: 'banner';
}

/**
 * One block of a help or interactive mode section. A string is shown exactly as it is,
 * without wrapping, indenting, or blank lines around it.
 */
export type ISectionContent = string | ITitleContent | ITextContent | IRowContent | IBannerContent;

/**
 * Parts of the screen that `formatSection` can change.
 *
 * - `header`: the banner, in help and in interactive mode
 * - `command`: the command name and details, in command help
 * - `usage`: how to run the program or the command
 * - `commands`: the command list, in program help
 * - `command_options`: options of the command, in command help
 * - `common_options`: options outside of commands
 * - `footer`: empty unless you fill it. At the end of help, and under the editor in interactive mode
 *
 * Interactive mode only has `header` and `footer`.
 */
export type ISectionType =
  | 'header'
  | 'command'
  | 'usage'
  | 'commands'
  | 'command_options'
  | 'common_options'
  | 'footer';

export interface ISectionContext<TCommandToken extends string = string> {
  readonly type: ISectionType;

  /** The command the help is for or that is selected in the editor, or `null` for none. */
  readonly command: TCommandToken | null;

  /** `true` in interactive mode, `false` in help. */
  readonly interactive: boolean;
}

/**
 * Change a section before it is shown. Change `content` in place, or return new content.
 * Return an empty array to leave the section out.
 */
export type IFormatSection<TCommandToken extends string = string> = (
  content: ISectionContent[],
  context: ISectionContext<TCommandToken>
) => ISectionContent[] | void;

/** Changes to how the program looks, given to `program.customize()`. */
export interface ICustomization<TCommandToken extends string = string> {
  /**
   * Called for each section of help and of interactive mode. Interactive mode calls it once
   * for each command when it opens.
   */
  formatSection?: IFormatSection<TCommandToken> | undefined;
}

export const formatters = Object.freeze({
  title: (text: string): ITitleContent => ({ kind: 'title', text }),
  text: (text: string): ITextContent => ({ kind: 'text', text }),
  row: (name: string, description: string): IRowContent => ({ kind: 'row', name, description }),
  banner: (): IBannerContent => ({ kind: 'banner' }),
});

// *********************************************************************************************************************

/** A string from `formatSection`, shown exactly as it is. */
export interface IRawContent {
  readonly kind: 'raw';
  readonly text: string;
}

/** Content after `formatSection`, with strings turned into raw blocks. */
export type IBlock = Exclude<ISectionContent, string> | IRawContent;

const KNOWN_KEYS: readonly string[] = ['formatSection'];

export function normalizeCustomization(raw: unknown): ICustomization {
  if (!isPlainObject(raw)) {
    throw new DefinitionError(`customize() takes an object, like { formatSection }`);
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.includes(key)) {
      throw new DefinitionError(
        `unknown customization "${key}". These are supported: ${KNOWN_KEYS.join(', ')}`
      );
    }
  }
  const { formatSection } = raw;
  if (formatSection === undefined) {
    return {};
  }
  if (typeof formatSection !== 'function') {
    throw new DefinitionError(`"formatSection" must be a function`);
  }
  return { formatSection: formatSection as IFormatSection };
}

/** Header and footer of interactive mode for each command, or for running without one. */
export type ITuiSections = ReadonlyMap<
  string | null,
  { readonly header: readonly IBlock[]; readonly footer: readonly IBlock[] }
>;

function toBlock(content: unknown, type: ISectionType): IBlock {
  if (typeof content === 'string') {
    return { kind: 'raw', text: content };
  }
  if (isPlainObject(content)) {
    const { kind, text } = content;
    if (kind === 'title' && typeof text === 'string') {
      return formatters.title(text);
    }
    if (kind === 'text' && typeof text === 'string') {
      return formatters.text(text);
    }
    if (
      kind === 'row' &&
      typeof content['name'] === 'string' &&
      typeof content['description'] === 'string'
    ) {
      // Keep the object itself, so rows the library made keep their styling.
      return content as unknown as IRowContent;
    }
    if (kind === 'banner') {
      return { kind };
    }
  }
  throw new DefinitionError(
    `formatSection gave the "${type}" section something that isn't a string or made by formatters`
  );
}

/** Run `formatSection` on a section's content, if there is one. */
export function formatSection(
  customization: ICustomization,
  content: IBlock[],
  context: ISectionContext
): IBlock[] {
  const hook = customization.formatSection;
  if (!hook) {
    return content;
  }
  // Raw text is a string to the hook, the same way it gives raw text back.
  const given: ISectionContent[] = content.map(block =>
    block.kind === 'raw' ? block.text : block
  );
  const result: unknown = hook(given, context);
  const final: unknown = result === undefined ? given : result;
  if (!Array.isArray(final)) {
    throw new DefinitionError(
      `formatSection must return an array, or nothing to keep the "${context.type}" section`
    );
  }
  return final.map(item => toBlock(item, context.type));
}

export type IBlockGroup =
  | ITitleContent
  | ITextContent
  | IRawContent
  | IBannerContent
  | { readonly kind: 'rows'; readonly rows: readonly IRowContent[] };

/** Group blocks for layout. Rows next to each other form one table. */
export function groupBlocks(blocks: readonly IBlock[]): IBlockGroup[] {
  const groups: IBlockGroup[] = [];
  for (const block of blocks) {
    const last = groups[groups.length - 1];
    if (block.kind === 'row' && last?.kind === 'rows') {
      groups[groups.length - 1] = { kind: 'rows', rows: [...last.rows, block] };
    } else {
      groups.push(block.kind === 'row' ? { kind: 'rows', rows: [block] } : block);
    }
  }
  return groups;
}

/**
 * Lay out groups with a blank line between neighbours, unless one of them is raw text.
 * Raw text goes exactly where it was put.
 */
export function joinGroups<TGroup extends IBlockGroup, TLine>(
  groups: readonly TGroup[],
  layout: (group: TGroup) => TLine[],
  blank: TLine
): TLine[] {
  const lines: TLine[] = [];
  groups.forEach((group, index) => {
    const previous = groups[index - 1];
    if (previous && previous.kind !== 'raw' && group.kind !== 'raw') {
      lines.push(blank);
    }
    lines.push(...layout(group));
  });
  return lines;
}
