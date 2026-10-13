import { IBuilder, IShape } from '../src/descriptors';
import { IAppInfo } from '../src/options';
import { bindTokens } from '../src/parse';
import { PLAIN_ATTR, resolveStyles } from '../src/styling';
import { createTextTools } from '../src/terminal';
import {
  ASCII_GLYPHS,
  IScrollState,
  ITextNode,
  ITuiView,
  IViewNode,
  MIN_HEIGHT,
  MIN_WIDTH,
  UNICODE_GLYPHS,
  createTheme,
  layoutTui,
  planHeader,
  sameTarget,
} from '../src/tui_layout';
import { TuiModel } from '../src/tui_model';
import { TEST_APP_INFO, compile } from './test_tools';

const text = createTextTools();
const LOGO = ['  /\\_/\\  ', ' ( o.o ) ', '  > ^ <  '];

function defineDemo(ta: IBuilder) {
  return {
    env: ta.arg(['--env'], 'Environment'),
    serve: ta.command('serve', 'Start the backend server', {
      port: ta.arg(['-p', '--port'], 'Port to use', Number).required(),
      host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
      verbose: ta.flag(['-v', '--verbose'], 'Verbose output'),
      color: ta.flag(['--color'], 'Use colors').negatable(),
      token: ta.arg(['--token'], 'Secret').sensitive(),
    }),
    'restore-db-prepare': ta.command('restore-db-prepare', 'A command with quite a long name'),
  };
}

function defineBig(ta: IBuilder): IShape {
  const shape: Record<string, IShape[string]> = {};
  for (let command = 0; command < 30; command++) {
    const args: Record<string, ReturnType<IBuilder['arg']>> = {};
    for (let arg = 0; arg < 25; arg++) {
      args[`arg${arg}`] = ta.arg(
        [`--command-${command}-arg-${arg}`],
        `Arg ${arg} of command ${command}`
      );
    }
    shape[`command${command}`] = ta.command(
      `command-${command}`,
      `Command number ${command}`,
      args
    );
  }
  return shape;
}

function open(define: (ta: IBuilder) => IShape = defineDemo, appInfo: IAppInfo = TEST_APP_INFO) {
  const compiled = compile({ styles: { banner_logo: 'magentaBright' } }, define);
  const bound = bindTokens(compiled.schema, []);
  if (bound.kind !== 'bound') {
    throw new Error('Expected tokens that bind');
  }
  const model = new TuiModel(compiled.schema, bound.binding, {
    executable: 'app',
    commandChosen: false,
    maskChar: '*',
  });
  const scroll: IScrollState = { commands: 0, fields: 0 };
  const theme = createTheme(compiled.styles);
  const layout = (width: number, height: number, glyphs = UNICODE_GLYPHS): ITuiView =>
    layoutTui(model, {
      width,
      height,
      theme,
      glyphs,
      text: glyphs === UNICODE_GLYPHS ? text : createTextTools(undefined, glyphs.ellipsis),
      appInfo,
      scroll,
    });
  return { model, layout, theme, scroll };
}

/** Render view nodes as text lines for assertions. */
function draw(view: ITuiView, width: number, height: number): string[] {
  const rows = Array.from({ length: height }, () => new Array<string>(width).fill(' '));
  const put = (x: number, y: number, content: string) => {
    [...content].forEach((char, index) => {
      const row = rows[y];
      if (row && x + index < width) {
        row[x + index] = char;
      }
    });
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
  return rows.map(row => row.join('').trimEnd());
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

describe('interactive mode layout', () => {
  it('draws two panels, a command line and the keys', () => {
    const { layout } = open();
    expect(draw(layout(80, 20), 80, 20)).toEqual([
      ' Test app  v1.2.3',
      ' An app that exists for tests',
      '╭─ Commands ───────────╮╭─ serve · Start the backend server ───────────────────╮',
      '│ ▸ serve              ││   --port *   ________________________  number        │',
      '│   restore-db-prepare ││   --host     ________________________  default: loc… │',
      '│                      ││   --verbose  [ ]                                     │',
      '│                      ││   --color    [ ]                                     │',
      '│                      ││   --token    ________________________                │',
      '│                      ││                                                      │',
      '│                      ││ Common options                                       │',
      '│                      ││   --env      ________________________                │',
      '│                      ││                                                      │',
      '│                      ││                                                      │',
      '│                      ││                                                      │',
      '│                      ││                                                      │',
      '│                      ││                                                      │',
      '╰──────────────────────╯╰──────────────────────────────────────────────────────╯',
      ' $ app serve',
      '   [ Run ]  [ Copy ]  [ Cancel ]',
      '   ↑↓ select · Enter open · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc cancel',
    ]);
  });

  it('explains the focused option under the options, and keeps room for it while the focus moves', () => {
    const { model, layout } = open();
    model.handleKey('ENTER', false);
    const port = draw(layout(80, 20), 80, 20);
    expect(port.slice(10, 16)).toEqual([
      '│                      ││   --env      ________________________                │',
      '│                      ││                                                      │',
      '│                      ││                                                      │',
      '│                      ││                                                      │',
      '│                      ││                                                      │',
      '│                      ││ Port to use                                          │',
    ]);
    model.handleKey('DOWN', false);
    const host = draw(layout(80, 20), 80, 20);
    expect(host[15]).toBe(
      '│                      ││ Host on which to serve                               │'
    );
    expect(host.slice(0, 15)).toEqual(
      port
        .slice(0, 15)
        .map(line => line.replace('▸ --port', '  --port').replace('  --host', '▸ --host'))
    );
  });

  it('never puts anything outside of the screen, and never lets text outgrow its box', () => {
    const cases = [open(), open(defineBig), open(defineDemo, { ...TEST_APP_INFO, logo: LOGO })];
    for (const { model, layout } of cases) {
      for (const keys of [
        [],
        ['ENTER'],
        ['ENTER', 'DOWN', 'DOWN'],
        ['TAB', 'TAB'],
        ['DOWN', 'DOWN', 'ENTER', 'END'],
      ]) {
        for (const key of keys) {
          model.handleKey(key, false);
        }
        const violations: string[] = [];
        for (let width = 1; width <= 140; width += 7) {
          for (let height = 1; height <= 50; height += 3) {
            for (const node of layout(width, height).nodes) {
              const inside =
                node.x >= 0 &&
                node.y >= 0 &&
                node.x + node.width <= width &&
                node.y + node.height <= height;
              if (!inside || contentWidth(node) > node.width) {
                violations.push(`${width}x${height}: ${JSON.stringify(node)}`);
              }
            }
          }
        }
        expect(violations).toEqual([]);
      }
    }
  });

  it('always shows what has the focus', () => {
    const { model, layout } = open(defineBig);
    const focusIsOnScreen = (width: number, height: number) => {
      const view = layout(width, height);
      return view.nodes.some(
        node =>
          node.kind !== 'text' &&
          view.focus !== null &&
          JSON.stringify(node.target) === JSON.stringify(view.focus)
      );
    };

    for (const [width, height] of [
      [80, 24],
      [100, 12],
      [40, 10],
      [24, 7],
    ] as const) {
      const size = `${width}x${height}`;
      for (let step = 0; step < 29; step++) {
        model.handleKey('DOWN', false);
        expect({
          size,
          selected: model.selected,
          visible: focusIsOnScreen(width, height),
        }).toMatchObject({ visible: true });
      }
      model.handleKey('ENTER', false);
      for (let step = 0; step < 24; step++) {
        model.handleKey(step % 5 ? 'DOWN' : 'PAGE_DOWN', false);
        expect({
          size,
          field: model.fieldIndex,
          visible: focusIsOnScreen(width, height),
        }).toMatchObject({ visible: true });
      }
      model.handleKey('TAB', false);
      expect(focusIsOnScreen(width, height)).toBe(true);
      model.handleKey('TAB', false);
      model.handleKey('HOME', false);
    }
  });

  it('marks that there is more to scroll to', () => {
    const { model, layout } = open(defineBig);
    const top = draw(layout(80, 16), 80, 16);
    expect(top[2]).toMatch(/^╭─ Commands ─+╮/);
    expect(top[12]).toMatch(/^╰─+↓─╯/);
    for (let step = 0; step < 15; step++) {
      model.handleKey('DOWN', false);
    }
    const middle = draw(layout(80, 16), 80, 16);
    expect(middle[2]).toMatch(/^╭─ Commands ─+↑─╮/);
    expect(middle[12]).toMatch(/^╰─+↓─╯/);
    model.handleKey('END', false);
    const bottom = draw(layout(80, 16), 80, 16);
    expect(bottom[2]).toMatch(/↑─╮/);
    expect(bottom[12]).toMatch(/^╰─+╯/);
  });

  it('shows one panel at a time when the screen is narrow', () => {
    const { model, layout } = open();
    const commands = draw(layout(50, 14), 50, 14);
    expect(commands[2]).toBe('╭─ Commands ─────────────────────────────────────╮');
    // The full-width command panel has room to display summaries.
    expect(commands[3]).toBe('│ ▸ serve               Start the backend server │');
    expect(commands.join('\n')).not.toContain('--port');

    model.handleKey('ENTER', false);
    const fields = draw(layout(50, 14), 50, 14);
    expect(fields[2]).toBe('╭─ serve · Start the backend server ─────────────╮');
    expect(fields[3]).toMatch(/^│ ▸ --port \*\s+_+\s+number\s+│$/);
    expect(fields.join('\n')).not.toContain('Commands');

    model.handleKey('TAB', false);
    expect(draw(layout(50, 14), 50, 14)[2]).toContain('serve · Start');
  });

  it('gives up the extras as the screen gets shorter', () => {
    const { layout } = open();
    const lines = (height: number) => draw(layout(80, height), 80, height);
    expect(lines(14).join('\n')).toContain('An app that exists for tests');
    expect(lines(13).join('\n')).not.toContain('An app that exists for tests');
    expect(lines(9).join('\n')).toContain('Esc cancel');
    expect(lines(8).join('\n')).not.toContain('Esc cancel');
    expect(lines(8).join('\n')).toContain('[ Run ]');
    expect(lines(MIN_HEIGHT).join('\n')).toContain('[ Run ]');
    expect(lines(MIN_HEIGHT).join('\n')).toContain('$ app serve');
  });

  it('leaves out the keys everyone knows when the line is too short for all of them', () => {
    const { model, layout } = open();
    const keys = (width: number) => draw(layout(width, 20), width, 20)[19]?.trimEnd();
    expect(keys(80)).toBe(
      '   ↑↓ select · Enter open · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc cancel'
    );
    expect(keys(70)).toBe('   ↑↓ select · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc cancel');
    expect(keys(60)).toBe('   ↑↓ select · Ctrl-R run · Ctrl-Y copy · Esc cancel');
    model.handleKey('TAB', false);
    model.handleKey('TAB', false);
    expect(keys(60)).toBe('   ←→ choose · Ctrl-R run · Ctrl-Y copy · Esc back');
  });

  it('keeps to the room the help screen takes, on a big terminal', () => {
    const { layout } = open(defineDemo, { ...TEST_APP_INFO, logo: LOGO });
    const lines = draw(layout(200, 30), 200, 30);
    expect(Math.max(...lines.map(line => line.trimEnd().length))).toBe(80);
    // Position the logo after the text column, matching help.
    expect(lines[1]?.indexOf('( o.o )')).toBe(1 + 40 + 1 + 1);

    // Widen the planned screen to fit the logo beside the title when possible.
    const wide = { ...TEST_APP_INFO, logo: ['#'.repeat(50)] };
    expect(planHeader(wide, text, 200, 30)).toMatchObject({
      logo: 'beside',
      width: 1 + 40 + 1 + 50 + 1,
    });
    expect(planHeader(TEST_APP_INFO, text, 200, 30)).toMatchObject({ logo: 'none', width: 80 });
    // Beyond the side-by-side width limit, move the logo above the title or omit it.
    const wider = { ...TEST_APP_INFO, logo: ['#'.repeat(100)] };
    expect(planHeader(wider, text, 200, 30)).toMatchObject({ logo: 'above', width: 102 });
    const widest = { ...TEST_APP_INFO, logo: ['#'.repeat(150)] };
    expect(planHeader(widest, text, 200, 30)).toMatchObject({ logo: 'none', width: 80 });
  });

  it('says so when the screen is too small for anything', () => {
    const { layout } = open();
    for (const [width, height] of [
      [MIN_WIDTH - 1, 20],
      [80, MIN_HEIGHT - 1],
      [10, 3],
      [1, 1],
    ] as const) {
      const view = layout(width, height);
      expect(view.focus).toBeNull();
      expect(view.nodes.every(node => node.kind === 'text')).toBe(true);
    }
    expect(draw(layout(30, 5), 30, 5).join(' ')).toContain('The terminal is too small');
  });

  it('shows the logo only when there is room to spare', () => {
    const { layout } = open(defineDemo, { ...TEST_APP_INFO, logo: LOGO });
    const big = draw(layout(100, 30), 100, 30);
    expect(big[1]).toContain('( o.o )');
    expect(big[1]).toMatch(/^ Test app {2}v1\.2\.3/);
    expect(big[2]).toMatch(/^ An app that exists for tests/);
    // Omit the logo when terminal height leaves insufficient panel space.
    expect(draw(layout(100, 16), 100, 16).join('\n')).not.toContain('( o.o )');
    // Place the logo above the title when it cannot fit beside the text.
    expect(draw(layout(36, 30), 36, 30).slice(0, 5)).toEqual([
      '   /\\_/\\',
      '  ( o.o )',
      '   > ^ <',
      ' Test app  v1.2.3',
      ' An app that exists for tests',
    ]);
  });

  it('falls back to plain ASCII', () => {
    const { model, layout } = open();
    model.handleKey('ENTER', false);
    const lines = draw(layout(80, 16, ASCII_GLYPHS), 80, 16);
    expect(lines[2]).toMatch(/^\+- Commands -+\+\+- serve \| Start the backend server -+\+$/);
    expect(lines[3]).toMatch(/^\| > serve\s+\|\| > --port \*/);
    expect(lines[15]).toBe('   Up/Down move | Ctrl-U clear | Ctrl-R run | Ctrl-Y copy | Esc back');
    // eslint-disable-next-line no-control-regex
    expect(lines.join('')).toMatch(/^[\x00-\x7f]*$/);
  });

  it('shows the state of flags, and spells it out when "no" is an answer too', () => {
    const { model, layout } = open();
    model.handleKey('ENTER', false);
    const flagRows = () =>
      draw(layout(80, 16), 80, 16).filter(line => /^│.*--(verbose|color)/.test(line));
    expect(flagRows()).toEqual([
      expect.stringMatching(/--verbose {2}\[ \]\s+│$/),
      expect.stringMatching(/--color {4}\[ \]\s+│$/),
    ]);
    for (const key of ['DOWN', 'DOWN', ' ', 'DOWN', ' ']) {
      model.handleKey(key, key === ' ');
    }
    expect(flagRows()).toEqual([
      expect.stringMatching(/--verbose {2}\[x\]\s+│$/),
      expect.stringMatching(/▸ --color {4}\[x\] yes\s+│$/),
    ]);
    model.handleKey(' ', true);
    expect(flagRows()[1]).toMatch(/▸ --color {4}\[-\] no\s+│$/);
  });

  it('shows what is wrong next to the field, and in full on the message line', () => {
    const { model, layout } = open();
    model.handleKey('ENTER', false);
    const port = model.focusedField;
    if (!port) {
      throw new Error('Expected a focused field');
    }
    model.setText(port, 'eighty');
    model.handleKey('DOWN', false);

    const view = layout(80, 16);
    const texts = view.nodes.filter((node): node is ITextNode => node.kind === 'text');
    const hint = texts.find(node => node.role === 'hint' && node.field === port);
    const hintSign = texts.find(node => node.role === 'hintSign' && node.field === port);
    // Use default colors for the bold explanation; apply error color only to its marker.
    expect(hint).toMatchObject({
      lines: [expect.stringContaining('"eighty" is')],
      attr: { color: 'default', bold: true },
    });
    expect(hintSign).toMatchObject({ lines: ['!'], attr: { color: 'red', bold: true } });
    expect(hintSign?.x).toBe((hint?.x ?? 0) - 2);

    const label = texts.find(node => node.lines[0]?.includes('--port'));
    expect(label).toMatchObject({ attr: { color: 'default', bold: true } });
    expect(
      texts.find(node => node.x === label?.x && node.y === label?.y && node !== label)
    ).toMatchObject({
      lines: ['!'],
      attr: { color: 'red' },
    });

    model.handleKey('UP', false);
    const focusedTexts = layout(80, 16).nodes.filter(
      (node): node is ITextNode => node.kind === 'text'
    );
    expect(focusedTexts.find(node => node.role === 'message')).toMatchObject({
      x: 3,
      lines: [expect.stringContaining('--port: "eighty" is not a number')],
      attr: { color: 'default', bold: true },
    });
    expect(focusedTexts.find(node => node.role === 'messageSign')).toMatchObject({
      x: 1,
      lines: ['! '],
      attr: { color: 'red' },
    });
  });

  it('has the signs in place even when nothing is wrong, without any color', () => {
    const { layout } = open();
    const signs = layout(80, 16).nodes.filter(
      (node): node is ITextNode =>
        node.kind === 'text' && (node.role === 'hintSign' || node.role === 'messageSign')
    );
    expect(signs.length).toBeGreaterThan(1);
    for (const sign of signs) {
      expect(sign.lines.join('').trim()).toBe('');
      expect(sign.attr).toEqual(PLAIN_ATTR);
    }
  });
});

describe('interactive mode theme', () => {
  it('draws everything user has to read in the default colors of the terminal', () => {
    const theme = createTheme(resolveStyles({ banner_logo: 'cyanBright' }));
    const readable = [
      theme.text,
      theme.muted,
      theme.title,
      theme.panelTitle,
      theme.panelTitleActive,
      theme.selected,
      theme.focused,
      theme.labelFocused,
      theme.input,
      theme.inputFocused,
      theme.button,
    ];
    readable.push(theme.problem);
    for (const attr of readable) {
      expect(attr).toMatchObject({ color: 'default', bgColor: 'default' });
    }
    // Use weight and inversion for focus so text retains the terminal's default colors.
    expect(theme.focused).toMatchObject({ inverse: true, bold: true });
    expect(theme.selected).toMatchObject({ inverse: false, bold: true });
    expect(theme.inputFocused).toMatchObject({ underline: true, bold: true });
    expect(theme.input).toMatchObject({ underline: true, bold: false });
  });

  it('keeps the brand color for decoration', () => {
    const theme = createTheme(resolveStyles({ banner_logo: 'cyanBright' }));
    expect(theme.frameActive).toEqual({ ...PLAIN_ATTR, color: 'brightCyan' });
    expect(theme.logo).toEqual({ ...PLAIN_ATTR, color: 'brightCyan' });
    expect(theme.frame).toEqual({ ...PLAIN_ATTR, dim: true });
    expect(theme.error).toMatchObject({ color: 'red', bold: true, bgColor: 'default' });

    // Allow a separate accent color while preserving the help title's text emphasis.
    const custom = createTheme(
      resolveStyles({ banner_logo: 'red', accent: 'green', banner_title: ['bold', 'italic'] })
    );
    expect(custom.frameActive.color).toBe('green');
    expect(custom.logo.color).toBe('red');
    expect(custom.title).toMatchObject({ bold: true, italic: true, underline: false });

    // Keep title colors in help, but use default colors in the editor.
    const loud = createTheme(
      resolveStyles({ banner_title: ['bgRedBright', 'whiteBright', 'underline'] })
    );
    expect(loud.title).toEqual({ ...PLAIN_ATTR, underline: true });
  });

  it('works without any colors', () => {
    const theme = createTheme(resolveStyles(null));
    expect(
      Object.values(theme).every(attr => attr.color === 'default' && attr.bgColor === 'default')
    ).toBe(true);
    expect(theme.focused.inverse).toBe(true);
  });
});
