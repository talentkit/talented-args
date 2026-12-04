import { IBuilder, IShape } from '../src/descriptors';
import { renderBanner } from '../src/display';
import { IAppInfo } from '../src/options';
import { bindTokens } from '../src/parse';
import { IRawContent, ITuiSections, formatters } from '../src/sections';
import { PLAIN_ATTR, createStyleSpecPainter, paintNothing, resolveStyles } from '../src/styling';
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

function open(
  define: (ta: IBuilder) => IShape = defineDemo,
  appInfo: IAppInfo = TEST_APP_INFO,
  sections?: ITuiSections
) {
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
  const scroll: IScrollState = { commands: 0, fields: 0, picker: 0 };
  const theme = createTheme(compiled.styles);
  const layout = (width: number, height: number, glyphs = UNICODE_GLYPHS): ITuiView =>
    layoutTui(model, {
      width,
      height,
      theme,
      glyphs,
      text: glyphs === UNICODE_GLYPHS ? text : createTextTools(undefined, glyphs.ellipsis),
      appInfo,
      sections,
      scroll,
    });
  return { compiled, model, layout, theme, scroll };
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
  return rows.slice(view.bounds.y, view.bounds.y + view.bounds.height).map(row =>
    row
      .slice(view.bounds.x, view.bounds.x + view.bounds.width)
      .join('')
      .trimEnd()
  );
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
  it('centers a compact editor and uses additional space as margins', () => {
    const { layout } = open();
    const small = layout(140, 50);
    const large = layout(200, 80);
    expect(small.bounds.width).toBeLessThan(100);
    expect(small.bounds.height).toBeLessThan(25);
    expect(large.bounds).toEqual({
      ...small.bounds,
      x: small.bounds.x + 30,
      y: small.bounds.y + 15,
    });
    expect(small.bounds.x).toBe(Math.floor((140 - small.bounds.width) / 2));
    expect(small.bounds.y).toBe(Math.floor((50 - small.bounds.height) / 2));
    expect(draw(small, 140, 50)).toEqual(draw(large, 200, 80));
  });

  it('uses less space for a small form and keeps its size while editing', () => {
    const { model, layout } = open(ta => ({ port: ta.arg('--port', 'Port to use') }), {
      ...TEST_APP_INFO,
      title: 'Tool',
      description: '',
      version: '',
      logo: [],
    });
    const initial = layout(160, 60);
    expect(initial.bounds.width).toBeLessThan(60);
    expect(initial.bounds.height).toBeLessThan(15);
    const field = model.fields[0];
    if (!field) throw new Error('Expected a field');
    model.setText(
      field,
      'a long value that scrolls within the input rather than expanding the form'
    );
    expect(layout(160, 60).bounds).toEqual(initial.bounds);
    model.handleKey('TAB', false);
    expect(layout(160, 60).bounds).toEqual(initial.bounds);
  });

  it.each([
    [160, 60],
    [80, 18],
    [40, 14],
    [24, 7],
  ])('keeps the editor size and position fixed across commands at %ix%i', (width, height) => {
    const { model, layout } = open(ta => ({
      common: ta.arg('--common', 'Common option'),
      small: ta.command('small', 'One option', { one: ta.arg('--one', 'One') }),
      larger: ta.command('larger', 'Three options', {
        one: ta.arg('--one', 'One'),
        two: ta.arg('--two', 'Two'),
        three: ta
          .arg(
            '--a-longer-option-name',
            'An explanation that wraps onto another line in the help area'
          )
          .default('a default that needs more hint space'),
      }),
      empty: ta.command('empty', 'No command options'),
    }));
    const small = layout(width, height);
    expect(model.selected).toBe(0);
    model.handleKey('DOWN', false);
    const larger = layout(width, height);
    expect(larger.bounds).toEqual(small.bounds);
    if (height === 60) {
      expect(larger.nodes.filter(node => node.kind === 'input')).toHaveLength(4);
      expect(draw(larger, width, height).join('\n')).toContain('Common options');
    }
    for (const key of ['ENTER', 'TAB', 'TAB', 'DOWN', 'HOME', 'END']) {
      model.handleKey(key, false);
      expect(layout(width, height).bounds).toEqual(small.bounds);
    }
  });

  it('draws two panels, a command line and the keys', () => {
    const { layout } = open();
    expect(draw(layout(80, 25), 80, 25)).toEqual([
      '',
      'Test app',
      '',
      '  An app that exists for tests',
      '',
      '  v1.2.3',
      '',
      '╭─ Commands ───────────╮╭─ serve ──────────────────────────────────────────────╮',
      '│ ▸ serve              ││ Start the backend server                             │',
      '│   restore-db-prepare │├──────────────────────────────────────────────────────┤',
      '│                      ││   --port *   ________________________  number        │',
      '│                      ││   --host     ________________________  default: loc… │',
      '│                      ││   --verbose  [ ]                                     │',
      '│                      ││   --color    [ ]                                     │',
      '│                      ││   --token    ________________________                │',
      '│                      ││                                                      │',
      '│                      ││ Common options                                       │',
      '│                      ││   --env      ________________________                │',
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
    const port = draw(layout(80, 25), 80, 25);
    expect(port.slice(17, 20)).toEqual([
      '│                      ││   --env      ________________________                │',
      '│                      ││                                                      │',
      '│                      ││ Port to use                                          │',
    ]);
    model.handleKey('DOWN', false);
    const host = draw(layout(80, 25), 80, 25);
    expect(host[19]).toBe(
      '│                      ││ Host on which to serve                               │'
    );
    expect(host.slice(0, 19)).toEqual(
      port
        .slice(0, 19)
        .map(line => line.replace('▸ --port', '  --port').replace('  --host', '▸ --host'))
    );
  });

  it.each([
    TEST_APP_INFO,
    { ...TEST_APP_INFO, logo: LOGO },
    { ...TEST_APP_INFO, logo: ['#'.repeat(70)] },
    { ...TEST_APP_INFO, title: 'A long application title that wraps beside the logo', logo: LOGO },
    {
      ...TEST_APP_INFO,
      version: 'v2026.10.13+an-extra-long-build-identifier-for-the-release',
      logo: LOGO,
    },
    { ...TEST_APP_INFO, description: '', version: '' },
  ])('matches the help banner for $title', appInfo => {
    const { compiled, layout } = open(defineDemo, appInfo);
    const view = layout(80, 60);
    const expected = renderBanner({
      schema: compiled.schema,
      appInfo,
      executable: 'app',
      painter: createStyleSpecPainter(compiled.styles, paintNothing),
      text,
      width: view.bounds.width,
    });
    const actual = draw(view, 80, 60);
    expect(actual.slice(0, expected.length)).toEqual(expected.map(line => line.trimEnd()));
    expect(actual[expected.length]).toBe('');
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
    expect(fields[2]).toBe('╭─ serve ────────────────────────────────────────╮');
    expect(fields[3]).toBe('│ Start the backend server                       │');
    expect(fields[4]).toBe('├────────────────────────────────────────────────┤');
    expect(fields[5]).toMatch(/^│ ▸ --port \*\s+_+\s+number\s+│$/);
    expect(fields.join('\n')).not.toContain('Commands');

    model.handleKey('TAB', false);
    expect(draw(layout(50, 14), 50, 14)[2]).toContain('╭─ serve ─');
  });

  it('gives up the extras as the screen gets shorter', () => {
    const { layout } = open();
    const lines = (height: number) => draw(layout(80, height), 80, height);
    expect(lines(18).join('\n')).toContain('An app that exists for tests');
    expect(lines(17).join('\n')).not.toContain('An app that exists for tests');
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

  it('sizes its width for the fields and caps wide banners', () => {
    const { layout } = open(defineDemo, { ...TEST_APP_INFO, logo: LOGO });
    const lines = draw(layout(200, 30), 200, 30);
    expect(Math.max(...lines.map(line => line.trimEnd().length))).toBe(85);
    // Align the logo with the right edge of the panels, matching help.
    expect(lines[1]?.indexOf('( o.o )')).toBe(85 - 9 + 1);

    // Widen the screen to fit the logo beside the text when possible.
    const wide = { ...TEST_APP_INFO, logo: ['#'.repeat(60)] };
    const wideLines = draw(open(defineDemo, wide).layout(200, 30), 200, 30);
    expect(wideLines[0]).toBe(' '.repeat(30 + 3) + '#'.repeat(60));
    expect(planHeader(wide, text, 30 + 3 + 60, 30)).toMatchObject({ logo: 'beside' });
    expect(planHeader(TEST_APP_INFO, text, 200, 30)).toMatchObject({ logo: 'none', width: 120 });
    // Beyond the side-by-side width limit, move the logo above the title or omit it.
    const wider = { ...TEST_APP_INFO, logo: ['#'.repeat(100)] };
    expect(planHeader(wider, text, 200, 30)).toMatchObject({ logo: 'above', width: 102 });
    const widest = { ...TEST_APP_INFO, logo: ['#'.repeat(150)] };
    expect(planHeader(widest, text, 200, 30)).toMatchObject({ logo: 'none', width: 120 });
  });

  it('puts the logo above or below the banner text when asked', () => {
    const top = { ...TEST_APP_INFO, logo: LOGO, logoPosition: 'top' as const };
    const bottom = { ...top, logoPosition: 'bottom' as const };
    expect(planHeader(top, text, 120, 40)).toMatchObject({ logo: 'above', width: 80 });
    expect(planHeader(bottom, text, 120, 40)).toMatchObject({ logo: 'below', width: 80 });
    // Leave the logo out when there's no room for it and the panels.
    expect(planHeader(top, text, 120, 20)).toMatchObject({ logo: 'none' });
    expect(planHeader(bottom, text, 120, 20)).toMatchObject({ logo: 'none' });

    const lines = draw(open(defineDemo, bottom).layout(120, 40), 120, 40).map(line => line.trim());
    const title = lines.indexOf('Test app');
    const face = lines.findIndex(line => line.includes('( o.o )'));
    expect(lines.indexOf('v1.2.3')).toBeGreaterThan(title);
    expect(face).toBeGreaterThan(lines.indexOf('v1.2.3'));
    expect(face).toBeLessThan(lines.findIndex(line => line.includes('Commands')));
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
    expect(big[1]).toMatch(/^Test app/);
    expect(big[3]).toBe('  An app that exists for tests');
    expect(big[5]).toBe('  v1.2.3');
    // Omit the logo when terminal height leaves insufficient panel space.
    expect(draw(layout(100, 16), 100, 16).join('\n')).not.toContain('( o.o )');
    // Place the logo above the title when it cannot fit beside the text.
    expect(draw(layout(36, 30), 36, 30).slice(0, 10)).toEqual([
      '  /\\_/\\',
      ' ( o.o )',
      '  > ^ <',
      '',
      'Test app',
      '',
      '  An app that exists for tests',
      '',
      '  v1.2.3',
      '',
    ]);
  });

  it('shows command details (or summary fallback) muted above a divider at the top of the options panel', () => {
    const longSummary =
      'Find what checkouts that no longer exist still hold: databases, ports, PM2 processes, and other leftover resources.';
    const { model, layout, theme } = open(ta => ({
      cleanup: ta.command('cleanup', longSummary, {
        apply: ta.flag('--apply', 'Drop and release them'),
      }),
      setup: ta.command(
        'setup',
        {
          summary: 'Set up an instance',
          details:
            'Claims ports, writes settings, installs dependencies, creates and seeds a fresh database, and registers PM2 processes with --pm2.',
        },
        { pm2: ta.flag('--pm2', 'Register with PM2') }
      ),
    }));

    const rightPanelText = (lines: string[]) =>
      lines
        .filter(line => line.includes('││'))
        .map(line => line.split('││')[1]?.replace(/│$/, '').trim() ?? '')
        .join(' ');

    const cleanupView = layout(80, 25);
    const cleanupLines = draw(cleanupView, 80, 25);
    const titleRow = cleanupLines.find(line => line.includes('╭─ Commands'));
    expect(titleRow).toMatch(/╭─ cleanup ─+╮$/);
    // The full summary wraps at the top of the right panel in muted text, separated from options by a divider.
    expect(rightPanelText(cleanupLines)).toContain(longSummary);
    const summaryIndex = cleanupLines.findIndex(line => line.includes('Find what checkouts'));
    const dividerIndex = cleanupLines.findIndex(line => line.includes('├─'));
    const applyIndex = cleanupLines.findIndex(line => line.includes('--apply'));
    expect(summaryIndex).toBeGreaterThan(0);
    expect(dividerIndex).toBeGreaterThan(summaryIndex);
    expect(applyIndex).toBe(dividerIndex + 1);

    const cleanupNodes = cleanupView.nodes.filter(
      (node): node is ITextNode => node.kind === 'text'
    );
    expect(cleanupNodes.find(node => node.lines[0]?.includes('Find what checkouts'))?.attr).toEqual(
      theme.muted
    );
    expect(cleanupNodes.find(node => node.lines[0]?.startsWith('├─'))?.attr).toEqual(theme.frame);

    // Entering the options switches the divider to the active frame color while showing option help at the bottom.
    model.handleKey('ENTER', false);
    const focusedCleanupView = layout(80, 25);
    const focusedCleanup = draw(focusedCleanupView, 80, 25);
    expect(rightPanelText(focusedCleanup)).toContain(longSummary);
    expect(rightPanelText(focusedCleanup)).toContain('Drop and release them');
    const focusedCleanupNodes = focusedCleanupView.nodes.filter(
      (node): node is ITextNode => node.kind === 'text'
    );
    expect(focusedCleanupNodes.find(node => node.lines[0]?.startsWith('├─'))?.attr).toEqual(
      theme.frameActive
    );

    // Commands with separate details show only details (matching CLI command help), without repeating summary.
    model.handleKey('ESCAPE', false);
    model.handleKey('DOWN', false);
    const setupView = layout(80, 25);
    const setupLines = draw(setupView, 80, 25);
    expect(setupLines.find(line => line.includes('╭─ Commands'))).toMatch(/╭─ setup ─+╮$/);
    const setupDetailsRow = setupLines.findIndex(line => line.includes('Claims ports'));
    const setupDividerRow = setupLines.findIndex(line => line.includes('├─'));
    const setupPm2Row = setupLines.findIndex(line => line.includes('--pm2  [ ]'));
    expect(setupDetailsRow).toBeGreaterThan(0);
    expect(setupDividerRow).toBeGreaterThan(setupDetailsRow);
    expect(setupPm2Row).toBe(setupDividerRow + 1);
    expect(rightPanelText(setupLines)).not.toContain('Set up an instance');
    expect(rightPanelText(setupLines)).toContain(
      'Claims ports, writes settings, installs dependencies, creates and seeds a fresh database, and registers PM2 processes with --pm2.'
    );

    const setupNodes = setupView.nodes.filter((node): node is ITextNode => node.kind === 'text');
    expect(setupNodes.find(node => node.lines[0]?.includes('Claims ports'))?.attr).toEqual(
      theme.muted
    );

    // Focusing an option keeps details at the top while showing option help at the bottom.
    model.handleKey('ENTER', false);
    const focusedSetup = draw(layout(80, 25), 80, 25);
    expect(rightPanelText(focusedSetup)).toContain('Claims ports');
    expect(rightPanelText(focusedSetup)).toContain('Register with PM2');
  });

  it('falls back to plain ASCII', () => {
    const { model, layout } = open();
    model.handleKey('ENTER', false);
    const lines = draw(layout(80, 16, ASCII_GLYPHS), 80, 16);
    expect(lines[2]).toMatch(/^\+- Commands -+\+\+- serve -+\+$/);
    expect(lines[3]).toMatch(/^\| > serve\s+\|\| Start the backend server/);
    expect(lines[4]).toMatch(/^\| {3}restore-db-prepare\s+\|\+-+\+$/);
    expect(lines[5]).toMatch(/^\| +\s*\|\| > --port \*/);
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
  it('draws editor controls in the default colors of the terminal', () => {
    const theme = createTheme(resolveStyles({ banner_logo: 'cyanBright' }));
    const readable = [
      theme.text,
      theme.muted,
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

    // The banner keeps the configured help styles in both modes.
    const loud = createTheme(
      resolveStyles({ banner_title: ['bgRedBright', 'whiteBright', 'underline'] })
    );
    expect(loud.title).toEqual({
      ...PLAIN_ATTR,
      color: 'brightWhite',
      bgColor: 'brightRed',
      underline: true,
    });
  });

  it('works without any colors', () => {
    const theme = createTheme(resolveStyles(null));
    expect(
      Object.values(theme).every(attr => attr.color === 'default' && attr.bgColor === 'default')
    ).toBe(true);
    expect(theme.focused.inverse).toBe(true);
  });
});

describe('interactive mode header and footer', () => {
  const APP: IAppInfo = { ...TEST_APP_INFO, title: 'Tool', description: '', version: 'v1' };
  const { banner, text: line, title, row } = formatters;
  /** A string as formatSection hands it to interactive mode. */
  const raw = (content: string): IRawContent => ({ kind: 'raw', text: content });
  const sections: ITuiSections = new Map([
    [
      'serve',
      {
        header: [line('Before the banner'), banner(), line('After the banner')],
        footer: [title('Examples'), row('app serve -p 80', 'Serve on 80')],
      },
    ],
    ['restore-db-prepare', { header: [banner()], footer: [] }],
  ]);

  it('draws text around the banner and under the editor', () => {
    const { layout } = open(defineDemo, APP, sections);
    const lines = draw(layout(100, 40), 100, 40);
    expect(lines.slice(0, 6)).toEqual(['  Before the banner', '', 'Tool', '', '  v1', '']);
    expect(lines.slice(6, 8)).toEqual(['  After the banner', '']);
    expect(lines.slice(-4)).toEqual(['', 'Examples', '', '  app serve -p 80   Serve on 80']);
  });

  it('keeps the size of the editor when another command has no extra text', () => {
    const { model, layout } = open(defineDemo, APP, sections);
    const serve = layout(100, 40);
    model.handleKey('DOWN', false);
    const other = layout(100, 40);
    expect(other.bounds).toEqual(serve.bounds);
    expect(draw(other, 100, 40)[0]).toBe('');
    expect(draw(other, 100, 40)[2]).toBe('Tool');
  });

  it('cuts the extra text before the editor on a short terminal', () => {
    const { layout } = open(defineDemo, APP, sections);
    const roomy = draw(layout(100, 40), 100, 40);
    const short = layout(100, roomy.length - 4);
    const lines = draw(short, 100, roomy.length - 4);
    expect(short.bounds.height).toBe(roomy.length - 4);
    expect(lines).toContain('  …');
    expect(lines.filter(drawn => drawn.includes('[ Run ]'))).toHaveLength(1);
  });

  it('draws strings as they are, without colors or blank lines around them', () => {
    const { layout } = open(
      defineDemo,
      APP,
      new Map([
        [
          'serve',
          {
            header: [banner(), raw('Raw \u001b[31mred\u001b[0m text')],
            footer: [raw('Raw footer'), raw('y'.repeat(200))],
          },
        ],
      ])
    );
    const view = layout(100, 40);
    const lines = draw(view, 100, 40);
    expect(lines.slice(3, 6)).toEqual(['  v1', '', 'Raw red text']);
    expect(lines[6]).toMatch(/^╭/);
    expect(lines.slice(-2)).toEqual(['Raw footer', `${'y'.repeat(view.bounds.width - 1)}…`]);
  });

  it('leaves the banner out when the header has none', () => {
    const { layout } = open(
      defineDemo,
      APP,
      new Map([['serve', { header: [line('Only text')], footer: [] }]])
    );
    const lines = draw(layout(100, 40), 100, 40);
    expect(lines.slice(0, 2)).toEqual(['  Only text', '']);
    expect(lines).not.toContain('Tool');
  });
});

describe('interactive mode choice picker layout', () => {
  const categories = Array.from({ length: 10 }, (_, index) => `Group${index + 1}`);
  const longChoices = [
    ...categories.map(category => ({
      value: category,
      group: 'Categories',
      description: `All items in ${category}`,
    })),
    ...categories.flatMap(category =>
      Array.from({ length: 5 }, (_, item) => ({
        value: `${category.toUpperCase()}_ID_${item + 1}`,
        group: category,
        description: `Detailed description for ${category} item ${item + 1}`,
      }))
    ),
  ];

  const defineLong = (ta: IBuilder) => ({
    seed: ta.command('seed', 'Seed records', {
      ids: ta
        .arg('--ids', 'Seed IDs or categories')
        .choices(longChoices)
        .multiple({ greedy: true })
        .positional(),
    }),
  });

  it('renders grouped choices, filter bar, scroll arrows, and detail line without overflowing', () => {
    const { model, layout } = open(defineLong);
    model.handleKey('ENTER', false);
    const view = layout(80, 24);
    const lines = draw(view, 80, 24);
    expect(lines.join('\n')).toContain('--ids (0 selected)');
    expect(lines.join('\n')).toContain('Filter:');
    expect(lines.join('\n')).toContain('60 choices');
    expect(lines.join('\n')).toContain('Categories');
    expect(lines.join('\n')).toContain('All items in Group1');
    // Scroll down indicator on bottom border
    expect(lines.some(line => line.includes('↓'))).toBe(true);

    // Keep bounds constant while filtering down to 1 item
    for (const ch of 'GROUP10_ID_5') {
      model.handleKey(ch, true);
    }
    const filteredView = layout(80, 24);
    expect(filteredView.bounds).toEqual(view.bounds);
    const filteredLines = draw(filteredView, 80, 24).join('\n');
    expect(filteredLines).toContain('1 / 60');
    expect(filteredLines).toContain('GROUP10_ID_5');
    expect(filteredLines).toContain('Esc clear');

    // Zero matches show an empty-state message without resizing
    model.handleKey('z', true);
    const emptyView = layout(80, 24);
    expect(emptyView.bounds).toEqual(view.bounds);
    expect(draw(emptyView, 80, 24).join('\n')).toContain('No matching choices');
  });

  it('fits narrow and short terminals cleanly and supports ASCII glyphs', () => {
    for (const [width, height] of [
      [32, 12],
      [40, 16],
      [28, 9],
      [80, 14],
      [80, 7],
    ] as const) {
      const { model, layout } = open(defineLong);
      model.handleKey('ENTER', false);
      const view = layout(width, height);
      const lines = draw(view, width, height);
      expect(lines.length).toBeLessThanOrEqual(height);
      expect(lines.every(line => line.length <= width)).toBe(true);
      // Focused choice button must stay rendered even at the 7-row minimum terminal height.
      expect(
        view.nodes.some(
          node => node.kind === 'button' && node.target.kind === 'picker' && node.target.index === 0
        )
      ).toBe(true);
      expect(lines.join('\n')).toContain('Group1');
    }

    const { model, layout } = open(defineLong);
    model.handleKey('ENTER', false);
    const asciiLines = draw(layout(60, 20, ASCII_GLYPHS), 60, 20);
    // eslint-disable-next-line no-control-regex
    expect(asciiLines.join('')).toMatch(/^[\x00-\x7f]*$/);
  });

  it('handles very large runtime choice lists without overflowing the call stack', () => {
    const huge = Array.from({ length: 150_000 }, (_, index) => `ITEM_${index}`);
    const { model, layout } = open(ta => ({
      item: ta.arg('--item', 'Huge list').choices(huge),
    }));
    expect(() => layout(80, 24)).not.toThrow();
    model.handleKey('ENTER', false);
    const view = layout(80, 24);
    expect(draw(view, 80, 24).join('\n')).toContain('150000 choices');
  });

  it('summarizes multiple selected choices with (+N) when the field value overflows', () => {
    const { model, layout } = open(defineLong);
    model.handleKey('ENTER', false);
    model.handleKey('CTRL_A', false);
    model.handleKey('ENTER', false);
    const lines = draw(layout(80, 24), 80, 24).join('\n');
    expect(lines).toMatch(/Group1.*\(\+\d+\)/);
  });
});
