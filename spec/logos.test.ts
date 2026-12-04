import libFs from 'node:fs';
import libPath from 'node:path';

import { IBuilder } from '../src/descriptors';
import { IDisplayContext, renderHelp } from '../src/display';
import {
  IAppInfo,
  ILogoPosition,
  LOGO_POSITIONS,
  getAppInfo,
  normalizeAndValidateOptions,
} from '../src/options';
import { bindTokens } from '../src/parse';
import { createStyleSpecPainter, paintNothing } from '../src/styling';
import { createTextTools } from '../src/terminal';
import {
  ITuiView,
  IViewNode,
  UNICODE_GLYPHS,
  createTheme,
  layoutTui,
  sameTarget,
} from '../src/tui_layout';
import { TuiModel } from '../src/tui_model';
import { compile } from './test_tools';

/**
 * Load logo fixtures through the application API and render them in help and the editor,
 * testing varied logo shapes, positions and terminal dimensions.
 */

const LOGO_DIR = libPath.join(__dirname, 'fixtures', 'logos');
const LOGO_FILES = libFs
  .readdirSync(LOGO_DIR)
  .filter(name => name.endsWith('.txt'))
  .sort();

const HELP_WIDTHS = [30, 50, 80, 120, 200];
const SCREEN_SIZES = [
  [40, 12],
  [60, 20],
  [80, 24],
  [100, 30],
  [120, 40],
  [160, 50],
  [240, 70],
] as const;

const text = createTextTools();

function defineDemo(ta: IBuilder) {
  return {
    env: ta.arg(['--env'], 'Environment'),
    serve: ta.command('serve', 'Start the server', {
      port: ta.arg(['-p', '--port'], 'Port to use', Number).required(),
      host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
      verbose: ta.flag(['-v', '--verbose'], 'Verbose output'),
    }),
    migrate: ta.command('migrate', 'Run migrations'),
  };
}

const compiled = compile({}, defineDemo);

function appInfoWith(file: string, logoPosition: ILogoPosition = 'right'): IAppInfo {
  return getAppInfo(
    normalizeAndValidateOptions({
      name: 'Logo test',
      description: 'Checks that a logo of this shape fits wherever it is shown',
      version: 'v1',
      logoPath: libPath.join(LOGO_DIR, file),
      logoPosition,
    }),
    undefined
  );
}

function helpContext(appInfo: IAppInfo, width: number): IDisplayContext {
  return {
    schema: compiled.schema,
    appInfo,
    executable: 'app',
    painter: createStyleSpecPainter(compiled.styles, paintNothing),
    text,
    width,
  };
}

/** Banner lines at the top of the help screen. */
function helpBanner(appInfo: IAppInfo, width: number): string[] {
  const help = renderHelp(helpContext(appInfo, width), null);
  return help.slice(0, help.indexOf('\nUsage\n')).trimEnd().split('\n');
}

function openScreen(appInfo: IAppInfo) {
  const bound = bindTokens(compiled.schema, []);
  if (bound.kind !== 'bound') {
    throw new Error('Expected tokens that bind');
  }
  const model = new TuiModel(compiled.schema, bound.binding, {
    executable: 'app',
    commandChosen: false,
    maskChar: '*',
  });
  const theme = createTheme(compiled.styles);
  const scroll = { commands: 0, fields: 0, picker: 0 };
  const layout = (width: number, height: number): ITuiView =>
    layoutTui(model, {
      width,
      height,
      theme,
      glyphs: UNICODE_GLYPHS,
      text,
      appInfo,
      scroll,
    });
  return { theme, layout };
}

/** Whether all logo lines appear in the output in order. */
function logoShownIn(lines: readonly string[], logo: readonly string[]): boolean {
  let from = 0;
  for (const logoLine of logo.filter(line => line.trim())) {
    const found = lines.findIndex(
      (line, index) => index >= from && line.includes(logoLine.trimEnd())
    );
    if (found < 0) {
      return false;
    }
    from = found + 1;
  }
  return logo.length > 0;
}

function contentWidth(node: IViewNode): number {
  if (node.kind === 'text') {
    return Math.max(...node.lines.map(line => text.width(line)));
  }
  if (node.kind === 'button') {
    return Math.max(text.width(node.content), text.width(node.focusedContent));
  }
  return 0;
}

function overlaps(a: IViewNode, b: IViewNode): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Render screen cells as text, preserving the two-column width of wide characters. */
function draw(view: ITuiView, width: number, height: number): string {
  const rows = Array.from({ length: height }, () => new Array<string>(width).fill(' '));
  const put = (x: number, y: number, content: string) => {
    let column = x;
    for (const char of content) {
      const row = rows[y];
      if (row && column < width) {
        row[column] = char;
        if (text.width(char) === 2 && column + 1 < width) {
          row[column + 1] = '';
        }
      }
      column += text.width(char);
    }
  };
  for (const node of view.nodes) {
    if (node.kind === 'text') {
      node.lines.forEach((line, index) => put(node.x, node.y + index, line));
    } else if (node.kind === 'button') {
      put(node.x, node.y, sameTarget(node.target, view.focus) ? node.focusedContent : node.content);
    } else {
      put(node.x, node.y, node.value.padEnd(node.width, '_'));
    }
  }
  return rows.map(row => row.join('').trimEnd()).join('\n');
}

describe.each(LOGO_FILES)('logo %s', file => {
  const { logo } = appInfoWith(file);
  const logoWidth = Math.max(0, ...logo.map(line => text.width(line)));

  it('looks the same when provided as text or loaded from a path', () => {
    const logoPath = libPath.join(LOGO_DIR, file);
    const inline = getAppInfo(
      normalizeAndValidateOptions({ logo: libFs.readFileSync(logoPath, 'utf8') }),
      undefined
    );
    const fromPath = getAppInfo(
      normalizeAndValidateOptions({ logo: undefined, logoPath }),
      undefined
    );
    expect(inline.logo).toEqual(logo);
    expect(fromPath.logo).toEqual(logo);
  });

  it('is read as plain text, with nothing a terminal would act on', () => {
    for (const line of logo) {
      // eslint-disable-next-line no-control-regex
      expect(line).not.toMatch(/[\u0000-\u001f\u007f﻿]/);
    }
  });

  it('keeps every line of the file, blank or not', () => {
    const source = libFs.readFileSync(libPath.join(LOGO_DIR, file), 'utf8');
    // The line break that ends the file doesn't start another line.
    const lineCount = source.replace(/(\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length;
    expect([0, lineCount]).toContain(logo.length);
  });

  describe.each(LOGO_POSITIONS)('positioned %s', logoPosition => {
    const appInfo = appInfoWith(file, logoPosition);

    it.each(HELP_WIDTHS)('fits help at %i columns, whole or not at all', width => {
      const lines = helpBanner(appInfo, width);
      expect(Math.max(0, ...lines.map(line => text.width(line)))).toBeLessThanOrEqual(width);
      expect(logoShownIn(lines, logo)).toBe(logo.length > 0 && logoWidth <= width);
    });

    it.each(SCREEN_SIZES)('fits the interactive mode at %ix%i', (width, height) => {
      const { theme, layout } = openScreen(appInfo);
      const view = layout(width, height);
      const { bounds } = view;

      for (const node of view.nodes) {
        expect(node.x).toBeGreaterThanOrEqual(bounds.x);
        expect(node.y).toBeGreaterThanOrEqual(bounds.y);
        expect(node.x + node.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        expect(node.y + node.height).toBeLessThanOrEqual(bounds.y + bounds.height);
        expect(contentWidth(node)).toBeLessThanOrEqual(node.width);
      }

      // Render the complete logo or omit it, without overlapping other content.
      const logoNodes = view.nodes.filter(node => node.kind === 'text' && node.attr === theme.logo);
      expect([0, logo.filter(line => line !== '').length]).toContain(logoNodes.length);
      for (const logoNode of logoNodes) {
        for (const other of view.nodes.filter(node => !logoNodes.includes(node))) {
          expect(overlaps(logoNode, other)).toBe(false);
        }
      }
      if (logoNodes.length) {
        // Reserve usable panel space before allocating logo rows.
        const below = Math.max(...logoNodes.map(node => node.y + node.height));
        const preview = view.nodes.find(node => node.kind === 'text' && node.role === 'preview');
        expect((preview?.y ?? 0) - below).toBeGreaterThanOrEqual(8);
      }

      // Keep the title and focused control visible regardless of logo placement.
      if (width >= 24 && height >= 7) {
        expect(draw(view, width, height)).toContain('Logo test');
        expect(
          view.nodes.some(node => node.kind !== 'text' && sameTarget(node.target, view.focus))
        ).toBe(true);
      }
    });

    it('looks right', () => {
      const { layout } = openScreen(appInfo);
      const screens = (
        [
          [80, 24],
          [120, 40],
        ] as const
      ).map(
        ([width, height]) => `--- ${width}x${height}\n${draw(layout(width, height), width, height)}`
      );
      const help = `--- help at 80\n${helpBanner(appInfo, 80).join('\n')}`;
      expect(['', help, ...screens, ''].join('\n')).toMatchSnapshot();
    });
  });
});

it('has a collection of logos to test with', () => {
  expect(LOGO_FILES.length).toBeGreaterThanOrEqual(10);
});
