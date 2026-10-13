import { DefinitionError } from './errors';
import { fromKeys, isPlainObject } from './tools';

export const CONSOLE_COLORS = [
  'bold',
  'dim',
  'italic',
  'underline',
  'inverse',
  'hidden',
  'strikethrough',
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'gray',
  'bgBlack',
  'bgRed',
  'bgGreen',
  'bgYellow',
  'bgBlue',
  'bgMagenta',
  'bgCyan',
  'bgWhite',
  'blackBright',
  'redBright',
  'greenBright',
  'yellowBright',
  'blueBright',
  'magentaBright',
  'cyanBright',
  'whiteBright',
  'bgBlackBright',
  'bgRedBright',
  'bgGreenBright',
  'bgYellowBright',
  'bgBlueBright',
  'bgMagentaBright',
  'bgCyanBright',
  'bgWhiteBright',
] as const;
export type IConsoleColor = (typeof CONSOLE_COLORS)[number];

export type IConsoleStyle = undefined | null | IConsoleColor | readonly IConsoleColor[];

const STYLE_SPEC_KEYS = [
  'command_name',
  'command_summary',
  'banner_title',
  'banner_description',
  'banner_logo',
  'banner_footer',
  'section_title',
  'option_name',
  'option_label',
  'accent',
  'error',
] as const;
export type IStyleSpecKey = (typeof STYLE_SPEC_KEYS)[number];

export type IStyleSpec = { readonly [key in IStyleSpecKey]?: IConsoleStyle };

const DEFAULT_STYLE_SPEC: IStyleSpec = {
  command_name: 'bold',
  banner_footer: 'italic',
  banner_logo: 'cyan',
  banner_title: ['bold', 'underline'],
  section_title: ['bold', 'underline'],
  option_name: 'bold',
  option_label: 'underline',
  error: ['red', 'bold'],
};

// *********************************************************************************************************************

/** Supported terminal colors. `default` preserves the user's configured foreground or background. */
export const ATTR_COLORS = [
  'default',
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
] as const;
export type IAttrColor = (typeof ATTR_COLORS)[number];

const ATTR_FLAGS = ['bold', 'dim', 'italic', 'underline', 'inverse', 'hidden', 'strike'] as const;
export type IAttrFlag = (typeof ATTR_FLAGS)[number];

/**
 * Complete text attributes, including foreground, background, and every style flag.
 * Explicit defaults prevent the terminal library from choosing colors that conflict with the user's theme.
 */
export type ITextAttr = { readonly color: IAttrColor; readonly bgColor: IAttrColor } & {
  readonly [flag in IAttrFlag]: boolean;
};

export const PLAIN_ATTR: ITextAttr = Object.freeze({
  color: 'default',
  bgColor: 'default',
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
  hidden: false,
  strike: false,
});

export function isPlainAttr(attr: ITextAttr): boolean {
  return (
    attr.color === 'default' && attr.bgColor === 'default' && ATTR_FLAGS.every(flag => !attr[flag])
  );
}

export function attrFlags(attr: ITextAttr): IAttrFlag[] {
  return ATTR_FLAGS.filter(flag => attr[flag]);
}

/** Text attribute changes associated with each public style name. */
const CONSOLE_COLOR_EFFECTS: { readonly [color in IConsoleColor]: Partial<ITextAttr> } = {
  bold: { bold: true },
  dim: { dim: true },
  italic: { italic: true },
  underline: { underline: true },
  inverse: { inverse: true },
  hidden: { hidden: true },
  strikethrough: { strike: true },
  black: { color: 'black' },
  red: { color: 'red' },
  green: { color: 'green' },
  yellow: { color: 'yellow' },
  blue: { color: 'blue' },
  magenta: { color: 'magenta' },
  cyan: { color: 'cyan' },
  white: { color: 'white' },
  gray: { color: 'brightBlack' },
  bgBlack: { bgColor: 'black' },
  bgRed: { bgColor: 'red' },
  bgGreen: { bgColor: 'green' },
  bgYellow: { bgColor: 'yellow' },
  bgBlue: { bgColor: 'blue' },
  bgMagenta: { bgColor: 'magenta' },
  bgCyan: { bgColor: 'cyan' },
  bgWhite: { bgColor: 'white' },
  blackBright: { color: 'brightBlack' },
  redBright: { color: 'brightRed' },
  greenBright: { color: 'brightGreen' },
  yellowBright: { color: 'brightYellow' },
  blueBright: { color: 'brightBlue' },
  magentaBright: { color: 'brightMagenta' },
  cyanBright: { color: 'brightCyan' },
  whiteBright: { color: 'brightWhite' },
  bgBlackBright: { bgColor: 'brightBlack' },
  bgRedBright: { bgColor: 'brightRed' },
  bgGreenBright: { bgColor: 'brightGreen' },
  bgYellowBright: { bgColor: 'brightYellow' },
  bgBlueBright: { bgColor: 'brightBlue' },
  bgMagentaBright: { bgColor: 'brightMagenta' },
  bgCyanBright: { bgColor: 'brightCyan' },
  bgWhiteBright: { bgColor: 'brightWhite' },
};

function isConsoleColor(value: unknown): value is IConsoleColor {
  return (
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(CONSOLE_COLOR_EFFECTS, value)
  );
}

function styleToAttr(key: string, style: unknown): ITextAttr {
  if (style === undefined || style === null) {
    return PLAIN_ATTR;
  }

  const names: readonly unknown[] = Array.isArray(style) ? style : [style];
  let attr = PLAIN_ATTR;
  for (const name of names) {
    if (!isConsoleColor(name)) {
      // Reject unknown style names during program definition.
      throw new DefinitionError(
        `invalid value for a console color style "${key}": "${String(
          name
        )}". These are the supported values: ${CONSOLE_COLORS.join(', ')}`
      );
    }
    attr = { ...attr, ...CONSOLE_COLOR_EFFECTS[name] };
  }
  return attr;
}

// *********************************************************************************************************************

export type IResolvedStyles = { readonly [key in IStyleSpecKey]: ITextAttr };

/**
 * Validate configured styles and merge them with defaults.
 * `null` disables all default styles. A `null` entry disables only that style.
 */
export function resolveStyles(styleSpec: IStyleSpec | null | undefined): IResolvedStyles {
  if (styleSpec !== undefined && styleSpec !== null && !isPlainObject(styleSpec)) {
    throw new DefinitionError(`"styles" must be given as an object lookup of style names`);
  }

  const given: { readonly [key: string]: unknown } = styleSpec || {};
  for (const key of Object.keys(given)) {
    if (!STYLE_SPEC_KEYS.some(known => known === key)) {
      throw new DefinitionError(
        `unknown style "${key}". These are the supported styles: ${STYLE_SPEC_KEYS.join(', ')}`
      );
    }
  }

  const defaults: IStyleSpec = styleSpec === null ? {} : DEFAULT_STYLE_SPEC;
  const resolved = fromKeys(STYLE_SPEC_KEYS, key =>
    styleToAttr(key, given[key] !== undefined ? given[key] : defaults[key])
  );

  if (given['accent'] === undefined && styleSpec !== null) {
    // Default the interactive accent to the logo's foreground color.
    return { ...resolved, accent: { ...PLAIN_ATTR, color: resolved.banner_logo.color } };
  }
  return resolved;
}

// *********************************************************************************************************************

/** Apply terminal styling to text. A plain painter returns the text unchanged. */
export type IPaint = (rawText: string, attr: ITextAttr) => string;

export const paintNothing: IPaint = rawText => rawText;

export type IStyleSpecPainter = { readonly [key in IStyleSpecKey]: (rawText: string) => string };

export function createStyleSpecPainter(styles: IResolvedStyles, paint: IPaint): IStyleSpecPainter {
  return fromKeys(STYLE_SPEC_KEYS, key => {
    const attr = styles[key];
    return (rawText: string) => {
      if (!rawText || isPlainAttr(attr)) {
        // Fast pass
        return rawText || '';
      }

      // Style each line separately so escape sequences do not affect adjacent columns.
      return rawText
        .split('\n')
        .map(line => (line ? paint(line, attr) : line))
        .join('\n');
    };
  });
}
