import * as colorette from 'colorette';

import { InvalidConsoleColorError } from './errors';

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
type IConsoleColor = typeof CONSOLE_COLORS[number];

export type IConsoleStyle = undefined | null | IConsoleColor | Array<IConsoleColor>;

const STYLE_SPEC_KEYS = [
  'command_name',
  'command_summary',
  'banner_title',
  'banner_description',
  'banner_logo',
  'banner_footer',
] as const;
export type IStyleSpecKey = typeof STYLE_SPEC_KEYS[number];

export type IStyleSpec = { [key in IStyleSpecKey]?: IConsoleStyle };
export type IStyleSpecPainter = { [key in IStyleSpecKey]: (rawText: string) => string };

export function createStyleSpecPainter(styleSpec: IStyleSpec): IStyleSpecPainter {
  styleSpec = styleSpec || {};
  const result = {} as IStyleSpecPainter;
  for (const key of STYLE_SPEC_KEYS) {
    let style: IConsoleColor[];
    if (!styleSpec[key]) {
      style = [];
    } else if (typeof styleSpec[key] === 'string') {
      style = [styleSpec[key] as IConsoleColor];
    } else {
      style = styleSpec[key] as IConsoleColor[];
    }

    const methods = style.map(methodName => {
      const method = colorette[methodName];
      if (!method) {
        // NOTE: If user somehow supplies a bad style, throw the error right away, instead of waiting.
        throw new InvalidConsoleColorError(methodName, CONSOLE_COLORS.slice());
      }
      return method;
    });

    result[key] = str => {
      if (!str || !methods.length) {
        // Fast pass
        return str || '';
      }

      if (str.indexOf('\n') < 0) {
        // Simple case
        for (const method of methods) {
          str = method(str);
        }
        return str;
      }

      // Multiline strings can be a bit finicky when processed into tables.
      // We need to do a dance where we style each line individually.
      return str
        .split('\n')
        .map(line => {
          for (const method of methods) {
            line = method(line);
          }
          return colorette.reset('') + line + colorette.reset('');
        })
        .join('\n');
    };
  }
  return result;
}
