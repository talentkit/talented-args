import { IBuilder, IShape } from '../src/descriptors';
import { bindTokens } from '../src/parse';
import { openTerminal } from '../src/terminal';
import { TuiScreen, supportsUnicode } from '../src/tui';
import {
  ICellLook,
  ITestScreen,
  ITestScreenOptions,
  TEST_APP_INFO,
  compile,
  createFakeInput,
  createFakeOutput,
  openTestScreen,
  settle,
} from './test_tools';

/**
 * Editor integration tests using real terminal-kit widgets on an in-memory terminal.
 * Send keys and inspect rendered screen cells and attributes.
 */

/** Terminal-kit numeric color identifiers. */
const RED = 1;
const BRIGHT_CYAN = 14;

function defineDemo(ta: IBuilder) {
  const port = ta.arg(['-p', '--port'], 'Port to use', Number);
  return {
    port,
    token: ta.arg(['--token'], 'Secret used to talk to the server').sensitive(),
    webServer: ta.command('serve', 'Start the backend server', {
      port: port.required(),
      host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
      verbose: ta.flag(['-v', '--verbose'], 'Verbose output'),
      color: ta.flag(['--color'], 'Use colors').negatable(),
    }),
    migrate: ta.command('migrate', 'Run migrations', {
      count: ta.arg(['--count'], 'Number of steps', Number).positional().default(1),
      ids: ta.arg(['--ids'], 'Ids to migrate').multiple({ greedy: true }),
    }),
    clean: ta.command('clean', 'Clean the database'),
  };
}

const opened: ITestScreen[] = [];

function open(
  options: ITestScreenOptions = {},
  define: (ta: IBuilder) => IShape = defineDemo,
  programOptions: object = { styles: { banner_logo: 'cyanBright' } }
): ITestScreen {
  const screen = openTestScreen(compile(programOptions, define), options);
  opened.push(screen);
  return screen;
}

afterEach(async () => {
  // Close editors left open by tests to prevent terminal and listener leaks.
  for (const screen of opened.splice(0)) {
    await screen.press('CTRL_C');
    // The originating test checks the outcome; cleanup only releases the terminal.
    await screen.finished.catch(() => undefined);
  }
});

const PLAIN: ICellLook = {
  color: 'default',
  bgColor: 'default',
  bold: false,
  dim: false,
  underline: false,
  inverse: false,
};

/** Footer rows move with the compact editor. Keep assertions relative to its buttons. */
function footerLine(t: ITestScreen, offset: number): string {
  const buttons = t.find('[ Run ]');
  return t.lines()[buttons.y + offset]?.slice(buttons.x - 3) ?? '';
}

function previewLine(t: ITestScreen): string {
  return footerLine(t, -1);
}

function messageLine(t: ITestScreen): string {
  return footerLine(t, 1);
}

describe('interactive mode screen', () => {
  describe('drawing', () => {
    it('shows the commands on the left and the options of the selected one on the right', async () => {
      const t = open();
      expect(t.lines()).toEqual([
        '',
        'Test app',
        '',
        '  An app that exists for tests',
        '',
        '  v1.2.3',
        '',
        '╭─ Commands ─────╮╭─ serve ───────────────────────────────────────────────────╮',
        '│ ▸ serve        ││ Start the backend server                                  │',
        '│   migrate      │├───────────────────────────────────────────────────────────┤',
        '│   clean        ││   --port *                             number             │',
        '│                ││   --host                               default: localhost │',
        '│                ││   --verbose  [ ]                                          │',
        '│                ││   --color    [ ]                                          │',
        '│                ││                                                           │',
        '│                ││ Common options                                            │',
        '│                ││   --token                                                 │',
        ...new Array<string>(2).fill(
          '│                ││                                                           │'
        ),
        '╰────────────────╯╰───────────────────────────────────────────────────────────╯',
        ' $ app serve',
        '   [ Run ]  [ Copy ]  [ Cancel ]',
        '   ↑↓ select · Enter open · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc cancel',
        '',
      ]);
    });

    it('uses the background of the terminal everywhere, and no text color but the brand and the errors', async () => {
      const t = open();
      const check = () => {
        const used = new Set<string>();
        t.lines().forEach((line, y) => {
          for (let x = 0; x < 80; x++) {
            const look = t.attrAt(x, y);
            // Inverse styling swaps displayed colors while cell attributes retain default color identifiers.
            expect({ x, y, char: line[x], bgColor: look.bgColor }).toMatchObject({
              bgColor: 'default',
            });
            used.add(String(look.color));
          }
        });
        return [...used].sort();
      };

      expect(check()).toEqual([String(BRIGHT_CYAN), 'default']);
      await t.press('ENTER');
      await t.type('abc');
      await t.press('CTRL_R');
      expect(check()).toEqual([String(RED), String(BRIGHT_CYAN), 'default']);
      await t.press('TAB', 'RIGHT');
      expect(check()).toEqual([String(RED), 'default']);
    });

    it('marks the focused command with a bar, in colors that are readable on any background', async () => {
      const t = open();
      const serve = t.find('▸ serve');
      expect(serve.look).toEqual({ ...PLAIN, inverse: true, bold: true });
      // Focused styling covers the entire panel row, including trailing spaces.
      expect(t.attrAt(1, serve.y)).toMatchObject({ inverse: true });
      expect(t.attrAt(16, serve.y)).toMatchObject({ inverse: true });
      expect(t.attrAt(17, serve.y)).toMatchObject({ inverse: false });
      expect(t.find('migrate').look).toEqual(PLAIN);

      await t.press('DOWN');
      expect(t.find('▸ migrate').look).toEqual({ ...PLAIN, inverse: true, bold: true });
      expect(t.find('serve').look).toEqual(PLAIN);
    });

    it('frames the panel that has the focus in the brand color, and dims the other one', async () => {
      const t = open();
      const leftFrame = () => t.attrAt(t.find('Commands').x - 3, t.find('Commands').y);
      const rightTitle = () => t.find('─ serve ─');
      const rightFrame = () => t.attrAt(rightTitle().x - 1, t.find('Commands').y);
      const active = { ...PLAIN, color: BRIGHT_CYAN };
      const inactive = { ...PLAIN, dim: true };

      expect(leftFrame()).toEqual(active);
      expect(rightFrame()).toEqual(inactive);
      expect(t.find('Commands').look).toEqual({ ...PLAIN, bold: true });
      expect(t.attrAt(rightTitle().x + 2, rightTitle().y)).toEqual(PLAIN);
      expect(t.find('Start the backend server').look).toEqual({ ...PLAIN, dim: true });
      const dividerY = t.find('Start the backend server').y + 1;
      expect(t.attrAt(rightTitle().x + 2, dividerY)).toEqual(inactive);

      await t.press('ENTER');
      expect(leftFrame()).toEqual(inactive);
      expect(rightFrame()).toEqual(active);
      expect(t.find('Commands').look).toEqual(PLAIN);
      expect(t.attrAt(rightTitle().x + 2, rightTitle().y)).toEqual({ ...PLAIN, bold: true });
      expect(t.attrAt(rightTitle().x + 2, dividerY)).toEqual(active);
      // Keep the selected command marked while focus moves to its options.
      expect(t.find('▸ serve').look).toEqual({ ...PLAIN, bold: true });

      await t.press('TAB');
      expect(leftFrame()).toEqual(inactive);
      expect(rightFrame()).toEqual(inactive);
    });

    it('underlines the fields, and makes the focused one bold', async () => {
      const t = open();
      await t.press('ENTER');
      const port = t.find('--port *');
      const host = t.find('--host');
      // Align text field values and flag checkboxes in the same column.
      const valueX = t.find('[ ]').x;

      expect(port.look).toEqual({ ...PLAIN, bold: true });
      expect(t.attrAt(port.x - 2, port.y)).toEqual({ ...PLAIN, bold: true });
      expect(t.lines()[port.y]?.[port.x - 2]).toBe('▸');
      // The editable field ends before the gap preceding its hint.
      const fieldEnd = t.find('number').x - 2;
      expect(fieldEnd - valueX).toBeGreaterThanOrEqual(20);
      expect(t.attrAt(valueX, port.y)).toEqual({ ...PLAIN, underline: true, bold: true });
      expect(t.attrAt(fieldEnd - 1, port.y)).toEqual({ ...PLAIN, underline: true, bold: true });
      expect(t.attrAt(fieldEnd, port.y)).toEqual(PLAIN);
      expect(t.attrAt(valueX - 1, port.y)).toEqual(PLAIN);

      expect(host.look).toEqual(PLAIN);
      expect(t.attrAt(valueX, host.y)).toEqual({ ...PLAIN, underline: true });
      expect(t.find('default: localhost').look).toEqual({ ...PLAIN, dim: true });
    });

    it('uses help banner styles and places the version below the description', async () => {
      const t = open();
      expect(t.find('Test app').look).toEqual({ ...PLAIN, bold: true, underline: true });
      const version = t.find('v1.2.3');
      expect(version).toMatchObject({
        x: t.find('Test app').x + 2,
        y: t.find('Test app').y + 4,
        look: PLAIN,
      });
      expect(t.screen.screen.get({ x: version.x, y: version.y })?.attr['italic']).toBe(true);
      expect(t.find('An app that exists').look).toEqual(PLAIN);
      expect(t.find('↑↓ select').look).toEqual({ ...PLAIN, dim: true });
      expect(t.find('[ Run ]').look).toEqual({ ...PLAIN, bold: true });
      expect(t.find('$ app serve').look).toEqual({ ...PLAIN, dim: true });
      expect(t.find('app serve').look).toEqual(PLAIN);
    });

    it('shows the logo in its own color when there is room', async () => {
      const logo = ['  /\\_/\\  ', ' ( o.o ) ', '  > ^ <  '];
      const t = open({
        columns: 100,
        rows: 30,
        appInfo: { ...TEST_APP_INFO, title: 'Cat', description: 'Meows', version: 'v9', logo },
      });
      const face = t.find('( o.o )');
      expect(face.look).toEqual({ ...PLAIN, color: BRIGHT_CYAN });
      // Align the logo with the right edge of the panels, matching help.
      const panelsEnd = t.lines()[t.find('Commands').y]?.length;
      expect(face.x - 1 + 9).toBe(panelsEnd);
      expect(face.y).toBe(t.find('Cat').y);
    });

    it('marks problems with a red sign, and explains them in text that is readable anywhere', async () => {
      const t = open();
      await t.press('ENTER');
      await t.type('80a');
      await t.press('DOWN');
      const sign = { ...PLAIN, color: RED, bold: true };
      const explanation = { ...PLAIN, bold: true };

      // Show the full field error in the footer when the hint column cannot fit it.
      const hint = t.find('"80a" is not');
      expect(hint.look).toEqual(explanation);
      expect(t.lines()[hint.y]?.[hint.x - 2]).toBe('!');
      expect(t.attrAt(hint.x - 2, hint.y)).toEqual(sign);

      // Place the field problem marker in the usual focus marker column.
      const label = t.find('--port *');
      expect(label.look).toEqual(explanation);
      expect(t.lines()[label.y]?.[label.x - 2]).toBe('!');
      expect(t.attrAt(label.x - 2, label.y)).toEqual(sign);

      await t.press('CTRL_R');
      const message = t.find('Invalid value for "--port"');
      expect(message).toMatchObject({
        x: t.find('[ Run ]').x,
        y: t.find('[ Run ]').y + 1,
        look: explanation,
      });
      expect(messageLine(t)?.[1]).toBe('!');
      expect(t.attrAt(t.find('[ Run ]').x - 2, t.find('[ Run ]').y + 1)).toEqual(sign);

      // Editing clears problem markers immediately without rebuilding the screen.
      await t.press('BACKSPACE');
      expect(messageLine(t)).toBe(
        '   ↑↓ move · Ctrl-U clear · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc back'
      );
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* {3}80 +number/);
      expect(t.attrAt(t.find('[ Run ]').x - 2, t.find('[ Run ]').y + 1)).toEqual(PLAIN);
      expect(t.attrAt(t.find('[ Run ]').x, t.find('[ Run ]').y + 1)).toEqual({
        ...PLAIN,
        dim: true,
      });
    });

    it('uses the configured help title colors in the editor', async () => {
      const t = open({}, defineDemo, {
        styles: { banner_title: ['bgRedBright', 'whiteBright', 'underline'], banner_logo: 'red' },
      });
      expect(t.find('Test app').look).toEqual({ ...PLAIN, color: 15, bgColor: 9, underline: true });
    });

    it('keeps the screen in plain ASCII when the terminal may not know better', async () => {
      const t = open({ env: { TERM: 'xterm', LANG: 'C' } });
      await t.press('ENTER');
      await t.type('1');
      // eslint-disable-next-line no-control-regex
      expect(t.lines().join('')).toMatch(/^[\x00-\x7f]*$/);
      expect(t.lines()[t.find('Commands').y]).toMatch(/^\+- Commands -+\+\+- serve -+\+$/);
      expect(t.find('> --port').x).toBeGreaterThan(0);

      expect(supportsUnicode({ LANG: 'en_US.UTF-8' })).toBe(true);
      expect(supportsUnicode({ LC_ALL: 'C', LANG: 'en_US.UTF-8' })).toBe(false);
      expect(supportsUnicode({ LC_CTYPE: 'sr_RS.utf8' })).toBe(true);
      expect(supportsUnicode({})).toBe(false);
    });
  });

  describe('keyboard', () => {
    it('moves through commands, and shows the options of each', async () => {
      const t = open();
      await t.press('DOWN');
      expect(t.lines()[t.find('─ migrate ─').y]).toMatch(/╭─ migrate ─+╮$/);
      expect(t.find('Run migrations').y).toBe(t.find('─ migrate ─').y + 1);
      expect(t.find('--count').y).toBe(t.find('─ migrate ─').y + 3);
      expect(previewLine(t)).toBe(' $ app migrate');

      await t.press('DOWN', 'DOWN', 'DOWN');
      expect(t.lines()[t.find('─ clean ─').y]).toMatch(/╭─ clean ─+╮$/);
      expect(t.find('Clean the database').y).toBe(t.find('─ clean ─').y + 1);
      await t.press('UP', 'UP', 'UP', 'UP');
      expect(t.lines()[t.find('─ serve ─').y]).toMatch(/╭─ serve ─+╮$/);
      expect(t.find('Start the backend server').y).toBe(t.find('─ serve ─').y + 1);
    });

    it('types into the focused field, and updates the command line as it goes', async () => {
      const t = open();
      await t.press('ENTER');
      await t.type('8080');
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* {3}8080 +number/);
      expect(previewLine(t)).toBe(' $ app serve --port=8080');
      // Place the cursor where the next typed character will be inserted.
      expect(t.cursor()).toEqual({ x: t.find('8080').x + 4, y: t.find('8080').y });

      await t.press('DOWN');
      await t.type('my host');
      expect(previewLine(t)).toBe(` $ app serve --port=8080 --host='my host'`);
      expect(t.cursor()).toEqual({ x: t.find('my host').x + 7, y: t.find('my host').y });
    });

    it('edits text with the usual keys', async () => {
      const t = open();
      await t.press('ENTER');
      await t.type('1234');
      await t.press('BACKSPACE');
      expect(previewLine(t)).toBe(' $ app serve --port=123');
      await t.press('LEFT', 'LEFT');
      await t.type('9');
      expect(previewLine(t)).toBe(' $ app serve --port=1923');
      await t.press('HOME');
      await t.type('7');
      await t.press('DELETE');
      expect(previewLine(t)).toBe(' $ app serve --port=7923');
      await t.press('END');
      await t.type('0');
      await t.press('CTRL_A');
      await t.type('5');
      await t.press('CTRL_E');
      await t.type('6');
      expect(previewLine(t)).toBe(' $ app serve --port=5792306');
      await t.press('CTRL_U');
      expect(previewLine(t)).toBe(' $ app serve');
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* +number/);
    });

    it('keeps what was typed when moving between fields and commands', async () => {
      const t = open();
      await t.press('ENTER');
      await t.type('80');
      await t.press('DOWN');
      await t.type('h');
      await t.press('UP');
      // Start editing at the end of the existing field value.
      await t.type('80');
      expect(previewLine(t)).toBe(' $ app serve --port=8080 --host=h');

      await t.press('SHIFT_TAB', 'DOWN');
      expect(previewLine(t)).toBe(' $ app migrate --port=8080');
      await t.press('UP', 'ENTER');
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* {3}8080/);
      expect(t.lines()[t.find('--host').y]).toMatch(/--host {5}h/);
    });

    it('toggles flags with Space, without typing a space anywhere', async () => {
      const t = open();
      await t.press('ENTER', 'DOWN', 'DOWN', ' ');
      expect(t.lines()[t.find('--verbose').y]).toMatch(/▸ --verbose {2}\[x\]/);
      await t.press('DOWN', ' ', ' ');
      expect(t.lines()[t.find('--color').y]).toMatch(/▸ --color {4}\[-\] no/);
      expect(previewLine(t)).toBe(' $ app serve --verbose --no-color');
      // Space inserts a character when a text field is focused.
      await t.press('UP', 'UP');
      await t.type('a b');
      expect(previewLine(t)).toBe(` $ app serve --host='a b' --verbose --no-color`);
    });

    it('masks what is typed into a sensitive field', async () => {
      const t = open();
      await t.press('ENTER', 'DOWN', 'DOWN', 'DOWN', 'DOWN');
      await t.type('sk_live_123');
      expect(t.lines()[t.find('--token').y]).toMatch(/▸ --token {4}•{11}\s/);
      expect(previewLine(t)).toBe(' $ app serve --token=••••••');
      expect(t.lines().join('\n')).not.toContain('sk_live');
      expect(t.stdout.written()).not.toContain('sk_live');

      await t.press('CTRL_R');
      await t.press('BACKSPACE');
      expect(t.lines().join('\n')).not.toContain('sk_live');
    });

    it('delivers every key to the field that has the focus at that moment, however fast they come', async () => {
      const t = open();
      // Deliver all keys before the first redraw to exercise queued input.
      await t.burst(
        'DOWN',
        'ENTER',
        '4',
        '2',
        'DOWN',
        'a',
        ' ',
        'b',
        'TAB',
        'RIGHT',
        'LEFT',
        'SHIFT_TAB',
        'UP',
        '7'
      );
      expect(t.lines()[t.find('─ migrate ─').y]).toMatch(/╭─ migrate ─+╮$/);
      expect(t.lines()[t.find('--count').y]).toMatch(/▸ --count {2}427 /);
      expect(t.lines()[t.find('--ids').y]).toMatch(/--ids {4}a b /);
      expect(previewLine(t)).toBe(' $ app migrate --count=427 --ids=a --ids=b');
      expect(t.cursor()).toEqual({ x: t.find('427').x + 3, y: t.find('427').y });

      await t.burst('CTRL_U', '5', 'CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: 'migrate',
        tokens: ['--count=5', '--ids=a', '--ids=b'],
      });
    });

    it('shows the cursor only where something can be typed', async () => {
      const t = open();
      const cursorShown = () => {
        const written = t.stdout.written();
        return written.lastIndexOf('\x1b[?25h') > written.lastIndexOf('\x1b[?25l');
      };
      expect(cursorShown()).toBe(false);
      await t.press('ENTER');
      expect(cursorShown()).toBe(true);
      await t.press('DOWN', 'DOWN');
      expect(cursorShown()).toBe(false);
      await t.press('UP');
      expect(cursorShown()).toBe(true);
      await t.press('TAB');
      expect(cursorShown()).toBe(false);
    });

    it('walks all the way from the first command to Run with Enter alone', async () => {
      const t = open();
      await t.press('DOWN', 'ENTER', 'ENTER', 'ENTER', 'ENTER', 'ENTER');
      expect(t.find('[ Run ]').look).toMatchObject({ inverse: true, bold: true });
      expect(messageLine(t)).toBe(
        '   ←→ choose · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc back'
      );
      await t.press('ENTER');
      await expect(t.finished).resolves.toEqual({ kind: 'run', command: 'migrate', tokens: [] });
    });

    it('does not run while something is wrong, and points at it', async () => {
      const t = open();
      await t.press('TAB', 'TAB', 'ENTER');
      expect(messageLine(t)).toBe(' ! Missing required option "--port"');
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* +! required/);
      expect(t.cursor()).toEqual({ x: t.find('[ ]').x, y: t.find('--port').y });
      // Show the focused option's description at the bottom of its panel.
      expect(t.find('Port to use')).toMatchObject({ y: t.find('[ Run ]').y - 3, look: PLAIN });

      await t.type('80');
      expect(messageLine(t)).toBe(
        '   ↑↓ move · Ctrl-U clear · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc back'
      );
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* {3}80 +number/);
      await t.press('CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: 'serve',
        tokens: ['--port=80'],
      });
    });
  });

  describe('resizing', () => {
    it('lays everything out again, and keeps what was typed and where the focus is', async () => {
      const t = open();
      await t.press('ENTER');
      await t.type('8080');

      await t.resize(120, 40);
      expect(t.lines()).toHaveLength(40);
      // Extra terminal height must not expand the editor beyond its planned width.
      const frameLine = t.lines()[t.find('Commands').y] ?? '';
      expect(frameLine.indexOf('╭')).toBeGreaterThan(0);
      expect(frameLine.trim()).toHaveLength(79);
      expect(t.find('[ Run ]').y).toBeLessThan(36);
      expect(t.lines()[t.find('[ Run ]').y - 2]?.trim()).toMatch(/^╰─+╯╰─+╯$/);
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* {3}8080/);
      expect(t.cursor()).toEqual({ x: t.find('8080').x + 4, y: t.find('8080').y });

      await t.resize(40, 12);
      expect(t.lines()[t.find('─ serve ─').y]).toMatch(/^╭─ serve ─+╮$/);
      expect(t.lines()[t.find('--port').y]).toMatch(/^│ ▸ --port \* {3}8080 +│$/);
      await t.type('1');
      expect(t.lines().join('\n')).toContain('$ app serve --port=80801');

      await t.resize(80, 24);
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* {3}80801/);
    });

    it('survives a screen that is too small, and comes back from it', async () => {
      const t = open();
      await t.press('ENTER');
      await t.type('1');
      await t.resize(12, 4);
      expect(t.lines().join(' ')).toContain('The terminal');
      // Navigation keys still work when the screen is too small to show controls.
      await t.press('DOWN');
      await t.resize(80, 24);
      expect(t.lines()[t.find('--host').y]).toMatch(/▸ --host/);
      expect(previewLine(t)).toBe(' $ app serve --port=1');

      await t.resize(30, 5);
      // Escape returns to the command list, which is hidden at this terminal size.
      expect(t.lines().join(' ')).toContain('press Ctrl-C to leave');
      await t.press('CTRL_C');
      await expect(t.finished).resolves.toEqual({ kind: 'cancel' });
    });

    it('scrolls long lists, and keeps the focused row in view', async () => {
      const t = open({ rows: 12 }, ta => {
        const shape: Record<string, IShape[string]> = {};
        for (let index = 1; index <= 20; index++) {
          shape[`command${index}`] = ta.command(`command-${index}`, `Command ${index}`, {
            first: ta.arg([`--first-${index}`], 'First'),
          });
        }
        return shape;
      });
      expect(t.lines()[t.find('Commands').y]?.trim()).toMatch(/^╭─ Commands ─+╮/);
      expect(t.lines()[8]?.trim()).toMatch(/^╰─+↓─╯/);
      await t.burst(...new Array<string>(12).fill('DOWN'));
      expect(t.find('▸ command-13').look).toMatchObject({ inverse: true });
      expect(t.lines()[t.find('Commands').y]).toMatch(/↑─╮/);
      expect(t.lines()[t.find('Commands').y]).toContain('─ command-13 ─');
      await t.press('END');
      expect(t.find('▸ command-20').y).toBe(7);
      expect(t.lines()[8]?.trim()).toMatch(/^╰─+╯╰/);
    });
  });

  describe('leaving', () => {
    it('hands back the command line, and leaves the terminal the way it found it', async () => {
      const listeners = () =>
        (
          ['exit', 'beforeExit', 'asyncExit', 'SIGINT', 'SIGTERM', 'SIGHUP', 'SIGWINCH'] as const
        ).map(event => process.listenerCount(event));
      const before = listeners();

      const t = open();
      expect(t.stdin.rawMode()).toBe(true);
      expect(listeners()).not.toEqual(before);
      await t.press('DOWN', 'DOWN', 'CTRL_R');
      await expect(t.finished).resolves.toEqual({ kind: 'run', command: 'clean', tokens: [] });

      expect(t.stdin.rawMode()).toBe(false);
      expect(t.stdin.listenerCount('data')).toBe(0);
      expect(t.stdout.listenerCount('resize')).toBe(0);
      expect(listeners()).toEqual(before);

      const written = t.stdout.written();
      // Enter and leave the alternate screen, restoring cursor visibility on exit.
      expect(written.indexOf('\x1b[?1049h')).toBeGreaterThanOrEqual(0);
      expect(written.lastIndexOf('\x1b[?1049l')).toBeGreaterThan(
        written.lastIndexOf('\x1b[?1049h')
      );
      expect(written.lastIndexOf('\x1b[?25h')).toBeGreaterThan(written.lastIndexOf('\x1b[?25l'));
      // Do not enable mouse tracking.
      // eslint-disable-next-line no-control-regex
      expect(written).not.toMatch(/\x1b\[\?100[0-6]h/);

      // After cleanup, ignore input and stop drawing.
      const length = t.stdout.written().length;
      await t.press('DOWN', 'x');
      await t.resize(100, 30);
      expect(t.stdout.written().length).toBe(length);
    });

    it('leaves alone the listeners that somebody else added in the meantime', async () => {
      const t = open();
      const onBeforeExit = jest.fn();
      const onResize = jest.fn();
      process.on('beforeExit', onBeforeExit);
      t.stdout.on('resize', onResize);
      try {
        await t.press('ESCAPE');
        await t.finished;
        expect(process.listeners('beforeExit')).toContain(onBeforeExit);
        expect(t.stdout.listeners('resize')).toEqual([onResize]);
      } finally {
        process.removeListener('beforeExit', onBeforeExit);
      }
    });

    it('cancels with Ctrl-C from anywhere, and with Escape from the commands', async () => {
      for (const keys of [['CTRL_C'], ['ENTER', 'CTRL_C'], ['ESCAPE']]) {
        const t = open();
        await t.press(...keys);
        await expect(t.finished).resolves.toEqual({ kind: 'cancel' });
        expect(t.stdin.rawMode()).toBe(false);
      }
    });

    it('steps back from the options to the commands with Escape', async () => {
      const t = open();
      await t.press('DOWN', 'ENTER');
      await t.type('3');
      expect(messageLine(t)).toBe(
        '   ↑↓ move · Ctrl-U clear · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc back'
      );

      await t.press('ESCAPE');
      // Returning to command selection preserves the entered field value.
      expect(t.find('▸ migrate').look).toMatchObject({ inverse: true, bold: true });
      expect(t.attrAt(t.find('Commands').x - 3, t.find('Commands').y)).toMatchObject({
        color: BRIGHT_CYAN,
      });
      expect(t.lines()[t.find('--count').y]).toMatch(/--count {2}3 /);
      expect(previewLine(t)).toBe(' $ app migrate --count=3');
      expect(messageLine(t)).toBe(
        '   ↑↓ select · Enter open · Tab switch · Ctrl-R run · Ctrl-Y copy · Esc cancel'
      );
      // Hide the cursor when no text field is available.
      const written = t.stdout.written();
      expect(written.lastIndexOf('\x1b[?25l')).toBeGreaterThan(written.lastIndexOf('\x1b[?25h'));

      await t.press('ESCAPE');
      await expect(t.finished).resolves.toEqual({ kind: 'cancel' });
    });

    it('copies with Ctrl-Y while typing into a field', async () => {
      const t = open();
      await t.press('ENTER');
      await t.type('8080');
      await t.press('CTRL_Y');
      await expect(t.finished).resolves.toMatchObject({
        kind: 'copy',
        text: 'app serve --port=8080',
      });
    });

    it('cancels from the Cancel button', async () => {
      const t = open();
      await t.press('TAB', 'TAB', 'RIGHT', 'RIGHT');
      expect(t.find('[ Cancel ]').look).toMatchObject({ inverse: true });
      expect(t.find('[ Run ]').look).toMatchObject({ inverse: false });
      await t.press('ENTER');
      await expect(t.finished).resolves.toEqual({ kind: 'cancel' });
    });

    it('leaves with the command line from the Copy button, and explains it first', async () => {
      const t = open();
      await t.press('DOWN', 'ENTER');
      await t.type('3');
      await t.press('TAB', 'RIGHT');
      expect(t.find('[ Copy ]').look).toMatchObject({ inverse: true, bold: true });
      expect(t.find('Copy the command line, then leave without running it').y).toBe(
        t.find('[ Run ]').y - 3
      );
      await t.press('ENTER');
      await expect(t.finished).resolves.toEqual({
        kind: 'copy',
        command: 'migrate',
        tokens: ['--count=3'],
        text: 'app migrate --count=3',
        shown: 'app migrate --count=3',
        masked: [],
      });
      expect(t.stdin.rawMode()).toBe(false);
    });

    it('gives the terminal back and reports it when something breaks while drawing', async () => {
      const t = open();
      const failure = new Error('widget fell over');
      // Force the next redraw to fail and exercise terminal cleanup.
      jest.spyOn(t.screen.model, 'preview').mockImplementation(() => {
        throw failure;
      });
      const reported = expect(t.finished).rejects.toBe(failure);
      await t.press('DOWN');
      await reported;
      jest.restoreAllMocks();

      expect(t.stdin.rawMode()).toBe(false);
      const written = t.stdout.written();
      expect(written.lastIndexOf('\x1b[?1049l')).toBeGreaterThan(
        written.lastIndexOf('\x1b[?1049h')
      );
      expect(written.lastIndexOf('\x1b[?25h')).toBeGreaterThan(written.lastIndexOf('\x1b[?25l'));
      expect(t.stdin.listenerCount('data')).toBe(0);
    });

    it('gives the terminal back when it can not even start', () => {
      const compiled = compile({}, defineDemo);
      const bound = bindTokens(compiled.schema, []);
      if (bound.kind !== 'bound') {
        throw new Error('Expected tokens that bind');
      }
      const stdin = createFakeInput();
      const stdout = createFakeOutput(80, 24);
      const session = openTerminal(stdin, stdout, undefined, true);
      const failure = new Error('no document for you');
      session.terminal.createDocument = () => {
        throw failure;
      };

      const exitListeners = process.listenerCount('exit');
      expect(
        () =>
          new TuiScreen(
            {
              schema: compiled.schema,
              seed: bound.binding,
              commandChosen: false,
              remembered: null,
              appInfo: TEST_APP_INFO,
              executable: 'app',
              styles: compiled.styles,
              stdin,
              stdout,
              env: { TERM: 'xterm-256color', LANG: 'en_US.UTF-8' },
            },
            session
          )
      ).toThrow(failure);

      expect(stdin.rawMode()).toBe(false);
      expect(session.terminal.shutdown).toBe(true);
      const written = stdout.written();
      expect(written.lastIndexOf('\x1b[?1049l')).toBeGreaterThan(
        written.lastIndexOf('\x1b[?1049h')
      );
      expect(process.listenerCount('exit')).toBeLessThan(exitListeners);
    });

    it('can be opened again after it was closed', async () => {
      for (let round = 0; round < 12; round++) {
        const t = open();
        await t.press('DOWN', 'DOWN', 'CTRL_R');
        await expect(t.finished).resolves.toEqual({ kind: 'run', command: 'clean', tokens: [] });
      }
      await settle();
    });
  });

  describe('starting from a command line', () => {
    it('opens on the options of the given command, with everything filled in', async () => {
      const t = open({ tokens: ['serve', '--port', '80', '--host', '', '-v', '--interactive'] });
      expect(t.lines()[t.find('--port').y]).toMatch(/▸ --port \* {3}80 /);
      expect(t.lines()[t.find('--host').y]).toMatch(/--host {5}"" /);
      expect(t.lines()[t.find('--verbose').y]).toMatch(/--verbose {2}\[x\]/);
      expect(previewLine(t)).toBe(` $ app serve --port=80 --host='' --verbose`);
      expect(t.cursor()).toEqual({ x: t.find('80 ').x + 2, y: t.find('80 ').y });
      await t.press('CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: 'serve',
        tokens: ['--port=80', '--host=', '--verbose'],
      });
    });

    it('shows a program without commands as one panel', async () => {
      const t = open({ tokens: ['--interactive'] }, ta => ({
        level: ta.arg(['--level'], 'How hard to try', Number).default(3),
        fast: ta.flag(['--fast'], 'Skip the slow parts'),
      }));
      expect(t.lines()[t.find('Options').y]?.trim()).toMatch(/^╭─ Options ─+╮$/);
      expect(t.lines()[t.find('--level').y]?.trim()).toMatch(
        /^│ ▸ --level {2} +number · default: 3 +│$/
      );
      expect(t.lines().join('\n')).not.toContain('Commands');
      expect(messageLine(t)).toBe('   ↑↓ move · Ctrl-U clear · Ctrl-R run · Ctrl-Y copy · Esc…');
      await t.type('5');
      await t.press('DOWN', ' ', 'CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: null,
        tokens: ['--level=5', '--fast'],
      });
    });
  });

  describe('starting from what was remembered', () => {
    it('opens on the command that ran the last time, and says where the values came from', async () => {
      const t = open({
        remembered: {
          command: 'migrate',
          common: { '--token': 's3cret' },
          commands: { migrate: { '--count': '5' } },
        },
      });
      expect(t.lines().join('\n')).toContain('Filled in from the last run');
      expect(previewLine(t)).toBe(' $ app migrate --count=5 --token=••••••');
      // After navigation, resume the explanation for the focused control.
      await t.press('TAB');
      expect(t.lines().join('\n')).not.toContain('Filled in from the last run');
      await t.press('CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: 'migrate',
        tokens: ['--count=5', '--token=s3cret'],
      });
    });
  });

  describe('choice picker', () => {
    const seedChoices = [
      { value: 'User', group: 'Categories', description: 'All User seeds' },
      { value: 'Scenario', group: 'Categories', description: 'All Scenario seeds' },
      { value: 'U_BARRY', group: 'User', description: 'Barry user account' },
      { value: 'U_NAG', group: 'User', description: 'Nagging user account' },
      { value: 'SCN_NAG', group: 'Scenario', description: 'Nagging scenario' },
    ];

    const defineChoiceApp = (ta: IBuilder) => ({
      format: ta.arg('--format', 'Output format').choices(['json', 'yaml', 'text']).default('json'),
      secret: ta.arg('--secret', 'Secret key').choices(['alpha', 'beta']).sensitive(),
      seed: ta.command('seed', 'Seed records', {
        idsOrCategories: ta
          .arg('--idsOrCategories', 'List of IDs or categories to seed.')
          .choices(seedChoices)
          .multiple({ greedy: true })
          .positional(),
      }),
    });

    it('lets the user filter, multi-select grouped choices, pick a single choice, and run', async () => {
      const t = open({ tokens: ['seed', '--interactive'] }, defineChoiceApp);
      expect(t.lines().join('\n')).toContain('(choose) ▾');

      // Open multi-select picker for --idsOrCategories
      await t.press('ENTER');
      expect(t.lines().join('\n')).toContain('--idsOrCategories (0 selected)');
      expect(t.lines().join('\n')).toContain('Categories');
      expect(t.lines().join('\n')).toContain('All User seeds');

      // Filter to 'nag', toggle both U_NAG and SCN_NAG
      await t.burst('n', 'a', 'g');
      expect(t.lines().join('\n')).toContain('2 / 5');
      await t.press(' ', 'DOWN', ' ');
      expect(t.lines().join('\n')).toContain('--idsOrCategories (2 selected)');
      expect(previewLine(t)).toBe(' $ app seed --idsOrCategories=U_NAG --idsOrCategories=SCN_NAG');

      // Confirm multi-select
      await t.press('ENTER');
      expect(t.lines().join('\n')).toContain('U_NAG, SCN_NAG ▾');

      // Move to --format (single-select), pick yaml
      await t.press('DOWN', 'ENTER');
      expect(t.lines().join('\n')).toContain('(○) yaml');
      await t.press('DOWN', 'ENTER');
      expect(t.lines().join('\n')).toContain('yaml ▾');

      // Move to sensitive choice --secret, pick beta, verify preview masks it
      await t.press('DOWN', 'ENTER', 'DOWN', 'ENTER');
      expect(t.lines().join('\n')).toContain('•••••• ▾');
      expect(t.screen.model.preview()).toBe(
        'app seed --idsOrCategories=U_NAG --idsOrCategories=SCN_NAG --format=yaml --secret=••••••'
      );

      // Run
      await t.press('CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: 'seed',
        tokens: [
          '--idsOrCategories=U_NAG',
          '--idsOrCategories=SCN_NAG',
          '--format=yaml',
          '--secret=beta',
        ],
      });
    });

    it('masks sensitive choices in copied display while keeping the real value for the clipboard', async () => {
      const t = open({ tokens: ['seed', '--interactive'] }, defineChoiceApp);
      await t.press('DOWN', 'DOWN', 'ENTER', 'DOWN', 'ENTER', 'CTRL_Y');
      await expect(t.finished).resolves.toEqual({
        kind: 'copy',
        command: 'seed',
        tokens: ['--secret=beta'],
        text: 'app seed --secret=beta',
        shown: 'app seed --secret=••••••',
        masked: ['--secret'],
      });
    });

    it('does not reveal a previously selected sensitive value when reopening its picker', async () => {
      const t = open({ tokens: ['seed', '--secret=beta', '--interactive'] }, defineChoiceApp);
      await t.press('DOWN', 'DOWN', 'ENTER');
      const openScreen = t.lines().join('\n');
      expect(openScreen).not.toContain('(●)');
      expect(openScreen).toContain('▸ (○) alpha');

      // Canceling with Escape keeps the original sensitive value intact.
      await t.press('ESCAPE', 'CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: 'seed',
        tokens: ['--secret=beta'],
      });
    });

    it('keeps default terminal backgrounds across the open picker', async () => {
      const t = open({ tokens: ['seed', '--interactive'] }, defineChoiceApp);
      await t.press('ENTER');
      t.lines().forEach((line, y) => {
        for (let x = 0; x < 80; x++) {
          expect({ x, y, char: line[x], bgColor: t.attrAt(x, y).bgColor }).toMatchObject({
            bgColor: 'default',
          });
        }
      });
    });

    it('drops removed remembered choices when opening the screen', async () => {
      const t = open(
        {
          remembered: {
            command: 'seed',
            common: { '--format': 'removed' },
            commands: { seed: { '--idsOrCategories': ['U_BARRY', 'GONE_ID'] } },
          },
        },
        defineChoiceApp
      );
      expect(previewLine(t)).toBe(' $ app seed --idsOrCategories=U_BARRY');
      await t.press('CTRL_R');
      await expect(t.finished).resolves.toEqual({
        kind: 'run',
        command: 'seed',
        tokens: ['--idsOrCategories=U_BARRY'],
      });
    });
  });
});
