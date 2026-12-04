import { IBuilder, IShape } from '../src/descriptors';
import { bindTokens, resolveBinding } from '../src/parse';
import { IRemembered } from '../src/remember';
import { ITuiReaction, TuiModel, shellQuote, splitList } from '../src/tui_model';
import { compile } from './test_tools';

function defineDemo(ta: IBuilder) {
  const port = ta.arg(['-p', '--port'], 'Port to use', Number);
  return {
    port,
    env: ta.arg(['--env'], 'Environment'),
    token: ta.arg(['--token'], 'Secret').sensitive(),
    webServer: ta.command('serve', 'Start the backend server', {
      port: port.required(),
      host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
      verbose: ta.flag(['-v', '--verbose'], 'Verbose output'),
      color: ta.flag(['--color'], 'Use colors').negatable(),
    }),
    migrate: ta.command('migrate', 'Run migrations', {
      count: ta.arg(['--count'], 'Number of steps', Number).positional().default(1),
      ids: ta.arg(['--ids'], 'Ids to migrate').multiple({ greedy: true }),
      short: ta.arg(['-s'], 'Only has a short name'),
    }),
    clean: ta.command('clean', 'Clean the database'),
  };
}

function open(
  tokens: string[] = [],
  options: object = {},
  define: (ta: IBuilder) => IShape = defineDemo,
  remembered: IRemembered | null = null
) {
  const { schema } = compile(options, define);
  const bound = bindTokens(schema, tokens);
  if (bound.kind !== 'bound') {
    throw new Error('Expected tokens that bind');
  }
  const model = new TuiModel(schema, bound.binding, {
    executable: 'app',
    commandChosen: !bound.needsCommand && bound.binding.command !== null,
    maskChar: '*',
    remembered,
  });

  const press = (...keys: string[]): ITuiReaction => {
    let reaction: ITuiReaction = 'none';
    for (const key of keys) {
      reaction = model.handleKey(key, [...key].length === 1);
    }
    return reaction;
  };
  /** Update the focused field as a text widget would after editing. */
  const type = (text: string) => {
    const field = model.focusedField;
    if (!field || field.kind !== 'text') {
      throw new Error('No text field has the focus');
    }
    model.setText(field, text);
  };
  /** Parse the argument tokens produced by the model. */
  const parsed = () => {
    const outcome = bindTokens(schema, model.tokens());
    if (outcome.kind !== 'bound') {
      throw new Error('Expected tokens that bind');
    }
    return resolveBinding(schema, outcome.binding);
  };
  return { model, schema, press, type, parsed };
}

describe('interactive mode state', () => {
  describe('entries', () => {
    it('lists the commands, and starts on the first one', () => {
      const { model } = open();
      expect(model.entries.map(entry => entry.label)).toEqual(['serve', 'migrate', 'clean']);
      expect(model.entry.label).toBe('serve');
      expect(model.region).toBe('commands');
      // Do not repeat the summary already displayed beside the command name.
      expect(model.help).toBe('');
    });

    it('offers running without a command only when the program does that', () => {
      const { model } = open([], { missingCommandPolicy: 'none' });
      expect(model.entries.map(entry => entry.label)).toEqual([
        '(no command)',
        'serve',
        'migrate',
        'clean',
      ]);
      // Select the no-command entry initially when root execution is allowed.
      expect(model.entry.label).toBe('(no command)');
      expect(model.fields.map(field => field.name)).toEqual(['--port', '--env', '--token']);

      for (const missingCommandPolicy of ['tui', 'error'] as const) {
        const { model } = open([], { missingCommandPolicy });
        expect(model.entries.map(entry => entry.label)).toEqual(['serve', 'migrate', 'clean']);
      }
    });

    it('starts in the options of running without a command, when it was opened for that', () => {
      const { schema } = compile({ missingCommandPolicy: 'none' }, defineDemo);
      const bound = bindTokens(schema, ['--env', 'dev', '--interactive']);
      if (bound.kind !== 'bound') {
        throw new Error('Expected tokens that bind');
      }
      const model = new TuiModel(schema, bound.binding, {
        executable: 'app',
        commandChosen: false,
        maskChar: '*',
      });
      expect(model.entry.label).toBe('(no command)');
      expect(model.tokens()).toEqual(['--env=dev']);
    });

    it('shows a program without commands as a single form', () => {
      const { model, press } = open([], {}, ta => ({
        level: ta.arg(['--level'], 'Level', Number),
        fast: ta.flag(['--fast'], 'Fast'),
      }));
      expect(model.entries).toHaveLength(1);
      expect(model.availableRegions()).toEqual(['fields', 'buttons']);
      expect(model.region).toBe('fields');
      expect(press('TAB')).toBe('redraw');
      expect(model.region).toBe('buttons');
      expect(press('TAB')).toBe('redraw');
      expect(model.region).toBe('fields');
    });
  });

  describe('help', () => {
    const define = (ta: IBuilder) => ({
      deploy: ta.command(
        'deploy',
        {
          summary: 'Deploy the app',
          details: 'Builds the app,\nthen ships it.\n\nNothing else happens.',
        },
        { target: ta.arg(['--target'], 'Where it goes.\n\nPick one of the servers.') }
      ),
      status: ta.command('status', 'Show what runs'),
    });

    it('explains whatever has the focus, with the first paragraph on one line', () => {
      const { model, press } = open([], {}, define);
      expect(model.entry.summary).toBe('Deploy the app');
      expect(model.entry.details).toBe('Builds the app, then ships it.');
      // Command summary and details live in the panel header, so the bottom help stays clear while browsing commands.
      expect(model.help).toBe('');
      press('ENTER');
      expect(model.help).toBe('Where it goes.');
      press('TAB');
      expect(model.help).toBe('Run the command line shown below');
      press('TAB', 'DOWN');
      expect(model.entry.label).toBe('status');
      expect(model.entry.details).toBe('Show what runs');
      expect(model.help).toBe('');
    });

    it('knows all it can say for the selected command, so the screen can make room', () => {
      const { model } = open([], {}, define);
      expect(model.possibleHelp).toEqual([
        'Where it goes.',
        'Run the command line shown below',
        'Copy the command line, then leave without running it',
        'Leave without running anything',
      ]);
    });
  });

  describe('fields', () => {
    it('come from the command first, then from the common options, each listed once', () => {
      const { model } = open();
      expect(model.fields.map(field => [field.name, field.group, field.kind])).toEqual([
        ['--port', 'command', 'text'],
        ['--host', 'command', 'text'],
        ['--verbose', 'command', 'flag'],
        ['--color', 'command', 'flag'],
        ['--env', 'common', 'text'],
        ['--token', 'common', 'text'],
      ]);
    });

    it('describe what goes in', () => {
      const { model, press } = open();
      const byName = () => Object.fromEntries(model.fields.map(field => [field.name, field]));
      expect(byName()['--port']).toMatchObject({ required: true, hint: 'number' });
      expect(byName()['--host']).toMatchObject({ required: false, hint: 'default: localhost' });
      expect(byName()['--color']).toMatchObject({ negation: '--no-color' });
      expect(byName()['--verbose']).toMatchObject({ negation: null, hint: '' });
      press('DOWN');
      expect(byName()['--count']).toMatchObject({ hint: 'number · default: 1' });
      expect(byName()['--ids']).toMatchObject({ hint: 'separate with spaces' });
      // The shared port input is optional under migrate.
      expect(byName()['--port']).toMatchObject({ required: false, group: 'common' });
    });
  });

  describe('moving around', () => {
    it('goes through the commands with the arrows, and stops at the ends', () => {
      const { model, press } = open();
      expect(press('UP')).toBe('none');
      expect(press('DOWN')).toBe('redraw');
      expect(model.entry.label).toBe('migrate');
      expect(press('DOWN', 'DOWN', 'DOWN')).toBe('none');
      expect(model.entry.label).toBe('clean');
      expect(press('HOME')).toBe('redraw');
      expect(model.entry.label).toBe('serve');
      expect(press('END')).toBe('redraw');
      expect(model.entry.label).toBe('clean');
      expect(press('PAGE_UP')).toBe('redraw');
      expect(model.entry.label).toBe('serve');
    });

    it('jumps to the command that starts with the typed letter', () => {
      const { model, press } = open();
      expect(press('c')).toBe('redraw');
      expect(model.entry.label).toBe('clean');
      expect(press('M')).toBe('redraw');
      expect(model.entry.label).toBe('migrate');
      expect(press('x')).toBe('none');
    });

    it('opens the options of a command with Enter, Right or Tab', () => {
      for (const key of ['ENTER', 'KP_ENTER', 'RIGHT', 'TAB']) {
        const { model, press } = open();
        expect(press(key)).toBe('redraw');
        expect(model.region).toBe('fields');
        expect(model.focusedField?.name).toBe('--port');
      }
    });

    it('goes straight to the buttons when the command has nothing to fill in', () => {
      const { model, press } = open([], {}, ta => ({
        clean: ta.command('clean', 'Clean'),
        list: ta.command('list', 'List'),
      }));
      expect(model.availableRegions()).toEqual(['commands', 'buttons']);
      expect(press('ENTER')).toBe('redraw');
      expect(model.region).toBe('buttons');
      expect(model.button).toBe('run');
      expect(press('UP')).toBe('redraw');
      expect(model.region).toBe('commands');
    });

    it('cycles through the regions with Tab and Shift-Tab', () => {
      const { model, press } = open();
      const regions = [model.region];
      for (let step = 0; step < 4; step++) {
        press('TAB');
        regions.push(model.region);
      }
      expect(regions).toEqual(['commands', 'fields', 'buttons', 'commands', 'fields']);
      press('SHIFT_TAB', 'SHIFT_TAB');
      expect(model.region).toBe('buttons');
    });

    it('walks down the fields with Down or Enter, and ends on the Run button', () => {
      const { model, press } = open();
      press('ENTER');
      const visited = [model.focusedField?.name];
      for (let step = 0; step < 5; step++) {
        press(step % 2 ? 'DOWN' : 'ENTER');
        visited.push(model.focusedField?.name);
      }
      expect(visited).toEqual(['--port', '--host', '--verbose', '--color', '--env', '--token']);
      expect(press('DOWN')).toBe('redraw');
      expect(model.region).toBe('buttons');
      expect(model.button).toBe('run');
      // Moving up from the buttons returns to the last field.
      expect(press('UP')).toBe('redraw');
      expect(model.focusedField?.name).toBe('--token');
      expect(press('PAGE_UP')).toBe('redraw');
      expect(model.focusedField?.name).toBe('--port');
      expect(press('UP')).toBe('none');
      expect(press('PAGE_DOWN')).toBe('redraw');
      expect(model.focusedField?.name).toBe('--token');
    });

    it('picks between the buttons with Left and Right', () => {
      const { model, press } = open();
      press('TAB', 'TAB');
      expect(model.button).toBe('run');
      expect(press('LEFT')).toBe('none');
      expect(press('RIGHT')).toBe('redraw');
      expect(model.button).toBe('copy');
      expect(model.help).toBe('Copy the command line, then leave without running it');
      expect(press('RIGHT')).toBe('redraw');
      expect(model.button).toBe('cancel');
      expect(model.help).toBe('Leave without running anything');
      expect(press('RIGHT')).toBe('none');
      expect(press('ENTER')).toEqual({ kind: 'cancel' });
      expect(press('LEFT', 'LEFT')).toBe('redraw');
      expect(model.button).toBe('run');
    });

    it('keeps the field position when coming back to a command', () => {
      const { model, press } = open();
      press('ENTER', 'DOWN', 'DOWN');
      expect(model.focusedField?.name).toBe('--verbose');
      press('SHIFT_TAB', 'TAB');
      expect(model.focusedField?.name).toBe('--verbose');
      // Selecting another command starts at its first field.
      press('SHIFT_TAB', 'DOWN', 'ENTER');
      expect(model.focusedField?.name).toBe('--count');
    });
  });

  describe('editing', () => {
    it('toggles flags with Space', () => {
      const { model, press } = open();
      press('ENTER', 'DOWN', 'DOWN');
      const verbose = model.focusedField;
      if (!verbose) {
        throw new Error('Expected a focused field');
      }
      expect(model.flag(verbose)).toBeNull();
      expect(press(' ')).toBe('redraw');
      expect(model.flag(verbose)).toBe(true);
      expect(model.tokens()).toEqual(['serve', '--verbose']);
      press(' ');
      expect(model.flag(verbose)).toBeNull();
      expect(model.tokens()).toEqual(['serve']);
    });

    it('takes flags that can be turned off through three states', () => {
      const { model, press } = open();
      press('ENTER', 'DOWN', 'DOWN', 'DOWN');
      const states: string[][] = [];
      for (let step = 0; step < 4; step++) {
        states.push(model.tokens());
        press(' ');
      }
      expect(states).toEqual([['serve'], ['serve', '--color'], ['serve', '--no-color'], ['serve']]);
    });

    it('ignores Space on the things it does nothing for', () => {
      const { press } = open();
      expect(press(' ')).toBe('none');
    });

    it('clears a text field with Ctrl-U', () => {
      const { model, press, type } = open();
      press('ENTER');
      expect(press('CTRL_U')).toBe('none');
      type('8080');
      expect(model.tokens()).toEqual(['serve', '--port=8080']);
      expect(press('CTRL_U')).toBe('redraw');
      expect(model.tokens()).toEqual(['serve']);
    });

    it('keeps common options while browsing commands, and the rest with its command', () => {
      const { model, press, type } = open();
      // Share port with root options while keeping host local to serve.
      press('ENTER');
      type('8080');
      press('DOWN');
      type('example.com');
      press('DOWN', 'DOWN', 'DOWN');
      type('staging');
      expect(model.tokens()).toEqual([
        'serve',
        '--port=8080',
        '--host=example.com',
        '--env=staging',
      ]);

      press('SHIFT_TAB', 'DOWN');
      expect(model.entry.label).toBe('migrate');
      expect(model.tokens()).toEqual(['migrate', '--port=8080', '--env=staging']);
      press('ENTER');
      type('3');
      expect(model.tokens()).toEqual(['migrate', '--count=3', '--port=8080', '--env=staging']);

      press('SHIFT_TAB', 'DOWN');
      expect(model.tokens()).toEqual(['clean', '--port=8080', '--env=staging']);
      press('UP', 'UP');
      expect(model.tokens()).toEqual([
        'serve',
        '--port=8080',
        '--host=example.com',
        '--env=staging',
      ]);
    });
  });

  describe('command line', () => {
    it('is written so that it can not be misread', () => {
      const { model, press, type, parsed } = open();
      press('DOWN', 'ENTER');
      type('-5');
      press('DOWN');
      type(`a "b c" 'd e' f\\ g -h ""`);
      press('DOWN');
      type('-x');
      expect(model.tokens()).toEqual([
        'migrate',
        '--count=-5',
        '--ids=a',
        '--ids=b c',
        '--ids=d e',
        '--ids=f g',
        '--ids=-h',
        '--ids=',
        '-s-x',
      ]);
      expect(parsed()).toEqual({
        ok: true,
        args: { migrate: { count: -5, ids: ['a', 'b c', 'd e', 'f g', '-h', ''], short: '-x' } },
      });
    });

    it('tells an empty value from a missing one', () => {
      const { model, press, type, parsed } = open();
      press('ENTER', 'DOWN');
      expect(parsed()).toMatchObject({ ok: false });
      type('""');
      expect(model.tokens()).toEqual(['serve', '--host=']);
      type("''");
      expect(model.tokens()).toEqual(['serve', '--host=']);
      press('DOWN', 'DOWN', 'DOWN', 'DOWN');
      press('SHIFT_TAB', 'DOWN', 'ENTER', 'DOWN', 'DOWN');
      type('""');
      expect(model.tokens()).toEqual(['migrate', '-s', '']);
      expect(parsed()).toEqual({ ok: true, args: { migrate: { count: 1, short: '' } } });
    });

    it('is previewed quoted for a shell, with secrets masked', () => {
      const { model, press, type } = open();
      press('ENTER', 'DOWN');
      type("it's a host");
      press('DOWN', 'DOWN', 'DOWN', 'DOWN');
      type('sk_live_123');
      expect(model.tokens()).toEqual(['serve', "--host=it's a host", '--token=sk_live_123']);
      expect(model.preview()).toBe(`app serve --host='it'\\''s a host' --token=******`);
      expect(model.preview()).not.toContain('sk_live');
    });

    it('shows transient values as they are, without masking them', () => {
      const { model, press, type } = open([], {}, ta => ({
        note: ta.arg(['--note'], 'Kept out of history, but shown').transient(),
        nuke: ta.flag(['--nuke'], 'Nuke everything').transient(),
      }));
      type('hello');
      expect(model.tokens()).toEqual(['--note=hello']);
      expect(model.preview()).toBe('app --note=hello');
      press('DOWN', ' ');
      expect(model.tokens()).toEqual(['--note=hello', '--nuke']);
      expect(model.preview()).toBe('app --note=hello --nuke');
    });

    it('means the same as when typed by hand', () => {
      const { schema, press, type, parsed } = open();
      press('ENTER');
      type('8080');
      press('DOWN');
      type('example.com');
      press('DOWN', ' ', 'DOWN', ' ', ' ', 'DOWN');
      type('staging');

      const byHand = bindTokens(schema, [
        '--env',
        'staging',
        'serve',
        '-p',
        '8080',
        '--host',
        'example.com',
        '-v',
        '--no-color',
      ]);
      if (byHand.kind !== 'bound') {
        throw new Error('Expected tokens that bind');
      }
      expect(parsed()).toEqual(resolveBinding(schema, byHand.binding));
      expect(parsed()).toEqual({
        ok: true,
        args: {
          port: 8080,
          env: 'staging',
          webServer: { port: 8080, host: 'example.com', verbose: true, color: false },
        },
      });
    });
  });

  describe('validation', () => {
    it('checks a field when leaving it', () => {
      const { model, press, type } = open();
      press('ENTER');
      const port = model.focusedField;
      if (!port) {
        throw new Error('Expected a focused field');
      }
      type('80a');
      expect(model.error(port)).toBeNull();
      press('DOWN');
      expect(model.error(port)).toBe('"80a" is not a number');
      // Editing the field again clears its error marker.
      press('UP');
      type('80');
      expect(model.error(port)).toBeNull();
      press('TAB');
      expect(model.error(port)).toBeNull();
    });

    it('does not nag about required fields that are still empty', () => {
      const { model, press } = open();
      press('ENTER');
      const port = model.focusedField;
      press('DOWN', 'UP', 'TAB');
      expect(port && model.error(port)).toBeNull();
    });

    it('notices an open quote in a list', () => {
      const { model, press, type } = open();
      press('DOWN', 'ENTER', 'DOWN');
      const ids = model.focusedField;
      type('a "b');
      press('DOWN');
      expect(ids && model.error(ids)).toBe('a quote is left open');
      expect(press('CTRL_R')).toBe('redraw');
      expect(model.message).toEqual({
        kind: 'error',
        text: 'Invalid value for "--ids": a quote is left open',
      });
      expect(model.focusedField).toBe(ids);
    });

    it('refuses to run with problems, and goes to the first of them', () => {
      const { model, press, type } = open();
      press('ENTER', 'DOWN', 'DOWN', 'DOWN', 'DOWN');
      expect(model.focusedField?.name).toBe('--env');
      expect(press('CTRL_R')).toBe('redraw');
      expect(model.region).toBe('fields');
      expect(model.focusedField?.name).toBe('--port');
      expect(model.error(model.fields[0] ?? never())).toBe('required');
      expect(model.message).toEqual({ kind: 'error', text: 'Missing required option "--port"' });

      // Navigation preserves field error markers but clears the footer message.
      press('DOWN');
      expect(model.message).toBeNull();
      expect(model.error(model.fields[0] ?? never())).toBe('required');
      press('UP');
      expect(model.help).toBe('Port to use');

      type('abc');
      expect(press('CTRL_R')).toBe('redraw');
      expect(model.error(model.fields[0] ?? never())).toBe('"abc" is not a number');

      type('8080');
      expect(press('CTRL_R')).toEqual({ kind: 'run', command: 'serve', tokens: ['--port=8080'] });
    });

    it('runs from the Run button too', () => {
      const { model, press } = open();
      press('DOWN', 'DOWN', 'TAB', 'TAB');
      expect(model.region).toBe('buttons');
      expect(press('ENTER')).toEqual({ kind: 'run', command: 'clean', tokens: [] });
      expect(open().press('DOWN', 'DOWN', 'TAB', 'TAB', ' ')).toEqual({
        kind: 'run',
        command: 'clean',
        tokens: [],
      });
    });

    it('runs without a command when that is what was picked', () => {
      const { model, press, type } = open([], { missingCommandPolicy: 'none' });
      expect(model.entry.label).toBe('(no command)');
      expect(press('CTRL_R')).toEqual({ kind: 'run', command: null, tokens: [] });
      press('ENTER');
      type('8080');
      expect(press('CTRL_R')).toEqual({ kind: 'run', command: null, tokens: ['--port=8080'] });
    });

    it('copies a command line that was checked, ready for a shell, with secrets masked only in what is shown', () => {
      const { model, press, type } = open();
      press('ENTER');
      type('8080');
      press('DOWN');
      type("it's a host");
      press('DOWN', 'DOWN', 'DOWN', 'DOWN');
      type('sk_live_123');
      press('TAB', 'RIGHT');
      expect(model.button).toBe('copy');
      expect(press('ENTER')).toEqual({
        kind: 'copy',
        command: 'serve',
        tokens: ['--port=8080', "--host=it's a host", '--token=sk_live_123'],
        text: `app serve --port=8080 --host='it'\\''s a host' --token=sk_live_123`,
        shown: `app serve --port=8080 --host='it'\\''s a host' --token=******`,
        masked: ['--token'],
      });
    });

    it('copies with Ctrl-Y, from anywhere', () => {
      const { press, type } = open();
      press('ENTER');
      expect(press('CTRL_Y')).toBe('redraw');
      type('8080');
      expect(press('CTRL_Y')).toMatchObject({ kind: 'copy', text: 'app serve --port=8080' });
      expect(open().press('DOWN', 'DOWN', 'CTRL_Y')).toMatchObject({
        kind: 'copy',
        text: 'app clean',
      });
    });

    it('checks before copying, the same as before running', () => {
      const { model, press } = open();
      press('TAB', 'TAB', 'RIGHT');
      expect(press(' ')).toBe('redraw');
      expect(model.region).toBe('fields');
      expect(model.focusedField?.name).toBe('--port');
      expect(model.message).toEqual({ kind: 'error', text: 'Missing required option "--port"' });
    });

    it('copies what reads back the same, whatever the values are', () => {
      const values = [
        'plain',
        '',
        '-dash',
        '--long',
        "it's",
        'a "b" c',
        '$HOME',
        'tab\there',
        '\\',
        '*',
      ];
      for (const value of values) {
        const { schema, model, press, type } = open();
        press('DOWN', 'ENTER', 'DOWN', 'DOWN');
        expect(model.focusedField?.name).toBe('-s');
        type(
          value === ''
            ? '""'
            : value.startsWith('"') || value.startsWith("'")
            ? `'${value}'`
            : value
        );
        press('TAB', 'RIGHT');
        const copied = press('ENTER');
        if (typeof copied !== 'object' || copied.kind !== 'copy') {
          throw new Error(`Expected "${value}" to be copied`);
        }
        const typed = splitList(copied.text);
        expect(typed?.[0]).toBe('app');
        const bound = bindTokens(schema, typed?.slice(1) ?? []);
        if (bound.kind !== 'bound') {
          throw new Error('Expected tokens that bind');
        }
        expect(resolveBinding(schema, bound.binding)).toEqual({
          ok: true,
          args: { migrate: { count: 1, short: value } },
        });
        expect(copied.shown).toBe(copied.text);
      }
    });

    it('copies running without a command as a command line without one', () => {
      const { model, press, type } = open([], { missingCommandPolicy: 'none' });
      expect(model.entry.label).toBe('(no command)');
      press('ENTER');
      type('8080');
      expect(press('CTRL_Y')).toMatchObject({
        kind: 'copy',
        command: null,
        text: 'app --port=8080',
      });
    });

    it('cancels with Ctrl-C, from anywhere', () => {
      expect(open().press('CTRL_C')).toEqual({ kind: 'cancel' });
      expect(open().press('ENTER', 'CTRL_C')).toEqual({ kind: 'cancel' });
      expect(open().press('TAB', 'TAB', 'CTRL_C')).toEqual({ kind: 'cancel' });
    });

    it('steps back to the commands with Escape, and leaves from there', () => {
      const { model, press, type } = open();
      expect(model.escapeLeaves).toBe(true);
      press('DOWN', 'ENTER');
      type('3');
      expect(model.escapeLeaves).toBe(false);

      expect(press('ESCAPE')).toBe('redraw');
      expect(model.region).toBe('commands');
      // Preserve the selected command and its draft when leaving the fields panel.
      expect(model.entry.label).toBe('migrate');
      expect(model.tokens()).toEqual(['migrate', '--count=3']);
      expect(model.escapeLeaves).toBe(true);
      expect(press('ESCAPE')).toEqual({ kind: 'cancel' });

      // Escape also returns from the buttons to command selection.
      const buttons = open();
      buttons.press('TAB', 'TAB', 'RIGHT');
      expect(buttons.model.region).toBe('buttons');
      expect(buttons.press('ESCAPE')).toBe('redraw');
      expect(buttons.model.region).toBe('commands');
    });

    it('checks the field it steps back from', () => {
      const { model, press, type } = open();
      press('ENTER');
      type('80a');
      press('ESCAPE');
      expect(model.error(model.fields[0] ?? never())).toBe('"80a" is not a number');
    });

    it('steps back to the commands when it started in the options of one', () => {
      const { model, press } = open(['migrate', '--interactive']);
      expect(model.region).toBe('fields');
      expect(press('ESCAPE')).toBe('redraw');
      expect(model.region).toBe('commands');
      expect(model.entry.label).toBe('migrate');
    });

    it('leaves with Escape when there are no commands to step back to', () => {
      const define = (ta: IBuilder) => ({ level: ta.arg(['--level'], 'Level', Number) });
      const { model, press } = open([], {}, define);
      expect(model.region).toBe('fields');
      expect(model.escapeLeaves).toBe(true);
      expect(press('ESCAPE')).toEqual({ kind: 'cancel' });
      expect(open([], {}, define).press('TAB', 'ESCAPE')).toEqual({ kind: 'cancel' });
    });
  });

  describe('starting from a command line', () => {
    it('fills in what was already given', () => {
      const { model } = open([
        '--env',
        'dev',
        'serve',
        '--port',
        'abc',
        '--host',
        '',
        '-v',
        '--no-color',
        '--token',
        's3cret',
      ]);
      expect(model.entry.label).toBe('serve');
      expect(model.region).toBe('fields');
      expect(model.tokens()).toEqual([
        'serve',
        '--port=abc',
        '--host=',
        '--verbose',
        '--no-color',
        '--env=dev',
        '--token=s3cret',
      ]);
      const texts = Object.fromEntries(
        model.fields.filter(f => f.kind === 'text').map(f => [f.name, model.text(f)])
      );
      expect(texts).toEqual({
        '--port': 'abc',
        '--host': '""',
        '--env': 'dev',
        '--token': 's3cret',
      });
    });

    it('keeps values that are made of quotes', () => {
      for (const value of ['""', "''", '"quoted"', "'single'", '"', "it's", '', ' padded ']) {
        const { model, parsed } = open(['serve', '--port', '1', `--host=${value}`]);
        // Without edits, serialization preserves the initial values.
        expect(model.tokens()).toEqual(['serve', '--port=1', `--host=${value}`]);
        expect(parsed()).toMatchObject({ ok: true, args: { webServer: { host: value } } });
      }
      const { model } = open(['serve', '--host', '""']);
      expect(model.text(model.fields[1] ?? never())).toBe(`'""'`);
    });

    it('writes lists back the way they can be edited', () => {
      const { model } = open(['migrate', '--ids', 'a', 'b c', "d'e", '']);
      const ids = model.fields.find(field => field.name === '--ids');
      expect(ids && model.text(ids)).toBe(`a 'b c' "d'e" ''`);
      expect(model.tokens()).toEqual(['migrate', '--ids=a', '--ids=b c', "--ids=d'e", '--ids=']);
    });
  });

  describe('starting from what was remembered', () => {
    const remembered: IRemembered = {
      command: 'migrate',
      common: { '--env': '', '--port': 8080 },
      commands: {
        serve: { '--host': 'example.com', '--verbose': true, '--color': false },
        migrate: { '--count': '3', '--ids': ['a', 'b c'], '-s': 'x' },
      },
    };

    const textsOf = (model: TuiModel) =>
      Object.fromEntries(
        model.fields.filter(f => f.kind === 'text').map(f => [f.name, model.text(f)])
      );
    const flagsOf = (model: TuiModel) =>
      Object.fromEntries(
        model.fields.filter(f => f.kind === 'flag').map(f => [f.name, model.flag(f)])
      );

    it('starts on the command that ran the last time, with every command filled in', () => {
      const { model, press, parsed } = open([], {}, defineDemo, remembered);
      expect(model.entry.label).toBe('migrate');
      expect(model.region).toBe('commands');
      expect(model.message).toEqual({ kind: 'info', text: 'Filled in from the last run' });
      expect(textsOf(model)).toEqual({
        '--count': '3',
        '--ids': "a 'b c'",
        '-s': 'x',
        '--port': '8080',
        '--env': '""',
        '--token': '',
      });
      expect(parsed()).toEqual({
        ok: true,
        args: {
          port: 8080,
          env: '',
          migrate: { count: 3, ids: ['a', 'b c'], short: 'x' },
        },
      });

      press('UP');
      expect(model.entry.label).toBe('serve');
      expect(model.message).toBeNull();
      expect(textsOf(model)).toMatchObject({ '--port': '8080', '--host': 'example.com' });
      expect(flagsOf(model)).toEqual({ '--verbose': true, '--color': false });
      expect(parsed()).toMatchObject({
        ok: true,
        args: { webServer: { port: 8080, host: 'example.com', verbose: true, color: false } },
      });
    });

    it('lets the command line win', () => {
      const { model } = open(
        ['serve', '--host', 'localhost', '--env', 'dev', '--interactive'],
        {},
        defineDemo,
        remembered
      );
      expect(model.entry.label).toBe('serve');
      expect(model.region).toBe('fields');
      expect(textsOf(model)).toMatchObject({ '--host': 'localhost', '--env': 'dev' });
      expect(flagsOf(model)).toEqual({ '--verbose': true, '--color': false });
    });

    it('leaves out what the program no longer has, or what does not suit it', () => {
      const { model } = open([], {}, defineDemo, {
        command: 'deploy',
        common: { '--gone': 'x', '--env': true, '--port': ['1', '2'], '--token': 's3cret' },
        commands: {
          deploy: { '--host': 'nope' },
          serve: { '--verbose': 'yes', '--host': 'h', '--color': true, '--env': 'not here' },
          migrate: { '--ids': [], '-v': true },
        },
      });
      expect(model.entry.label).toBe('serve');
      expect(textsOf(model)).toEqual({
        '--port': '',
        '--host': 'h',
        '--env': '',
        '--token': 's3cret',
      });
      expect(flagsOf(model)).toEqual({ '--verbose': null, '--color': true });
      model.handleKey('DOWN', false);
      expect(textsOf(model)).toMatchObject({ '--ids': '' });
    });

    it('turns a flag off only when it can be turned off', () => {
      const { model } = open([], {}, defineDemo, {
        commands: { serve: { '--verbose': false, '--color': false } },
      });
      expect(flagsOf(model)).toEqual({ '--verbose': null, '--color': false });
    });

    it('keeps a value that no longer converts, and shows what is wrong with it on run', () => {
      const { model, press } = open([], {}, defineDemo, { common: { '-p': 'abc' } });
      expect(textsOf(model)).toMatchObject({ '--port': 'abc' });
      expect(press('CTRL_R')).toBe('redraw');
      const port = model.fields.find(field => field.name === '--port') ?? never();
      expect(model.error(port)).toBe('"abc" is not a number');
    });

    it('goes back to running without a command, when that is still possible', () => {
      expect(
        open([], { missingCommandPolicy: 'none' }, defineDemo, { command: null }).model.entry.label
      ).toBe('(no command)');
      const { model } = open([], {}, defineDemo, { command: null });
      expect(model.entry.label).toBe('serve');
      expect(model.message).toBeNull();
    });

    it('says nothing when there was nothing to fill in', () => {
      expect(open([], {}, defineDemo, {}).model.message).toBeNull();
      expect(open([], {}, defineDemo, { commands: { clean: {} } }).model.message).toBeNull();
    });
  });
});

function never(): never {
  throw new Error('Expected a value');
}

describe('splitList', () => {
  it('splits like a shell would', () => {
    expect(splitList('')).toEqual([]);
    expect(splitList('   ')).toEqual([]);
    expect(splitList('a b  c')).toEqual(['a', 'b', 'c']);
    expect(splitList(` a "b c" 'd "e"' f\\ g "h\\"i" `)).toEqual([
      'a',
      'b c',
      'd "e"',
      'f g',
      'h"i',
    ]);
    expect(splitList(`"" ''`)).toEqual(['', '']);
    expect(splitList('a""b')).toEqual(['ab']);
    expect(splitList('back\\\\slash')).toEqual(['back\\slash']);
  });

  it('gives up on a quote that is left open', () => {
    expect(splitList('a "b')).toBeNull();
    expect(splitList("'")).toBeNull();
  });

  it('reads back what shellQuote wrote', () => {
    for (const value of [
      'plain',
      'two words',
      "it's",
      '',
      '$HOME',
      'a"b',
      'tab\there',
      '-dash',
      'a\\b',
    ]) {
      expect(splitList(shellQuote(value))).toEqual([value]);
    }
    expect(shellQuote('plain-value_1.2:3/4')).toBe('plain-value_1.2:3/4');
    expect(shellQuote('')).toBe("''");
  });
});

describe('interactive mode with the newer kinds of input', () => {
  const defineWrapper = (ta: IBuilder) => ({
    port: ta.arg(['-p', '--port'], 'Port to use', Number),
    fake: ta.arg('--fake', 'Pretend').preset('basic'),
    ssh: ta.command('ssh', 'Run through ssh', {
      args: ta.rest('--ssh-args', 'Arguments for ssh').required(),
    }),
  });

  it('puts the options before a command with a rest input, and its values after', () => {
    const { model, parsed } = open(
      ['--port', '80', 'ssh', '-p', '2222', 'my host'],
      { missingCommandPolicy: 'none' },
      defineWrapper
    );
    expect(model.tokens()).toEqual(['--port=80', 'ssh', '-p', '2222', 'my host']);
    expect(model.preview()).toBe("app --port=80 ssh -p 2222 'my host'");
    expect(parsed()).toEqual({
      ok: true,
      args: { port: 80, ssh: { args: ['-p', '2222', 'my host'] } },
    });
    expect(model.handleKey('CTRL_R', false)).toEqual({
      kind: 'run',
      command: 'ssh',
      tokens: ['--ssh-args=-p', '--ssh-args=2222', '--ssh-args=my host', '--port=80'],
    });
  });

  it('starts an option given without a value with its preset', () => {
    const { model } = open(['--fake'], { missingCommandPolicy: 'none' }, defineWrapper);
    expect(model.tokens()).toEqual(['--fake=basic']);
  });
});

describe('interactive mode choice picker', () => {
  const seedChoices = [
    { value: 'User', group: 'Categories', description: 'All User seeds' },
    { value: 'Scenario', group: 'Categories', description: 'All Scenario seeds' },
    { value: 'U_BARRY', group: 'User', description: 'Barry user account' },
    { value: 'U_NAG', group: 'User', description: 'Nagging user account' },
    { value: 'SCN_NAG', group: 'Scenario', description: 'Nagging scenario with drafts' },
    // Out-of-order group entry to verify picker groups choices in first-seen group order.
    { value: 'U_ADMIN', group: 'User', description: 'Admin user account' },
  ];

  const definePicker = (ta: IBuilder) => ({
    format: ta
      .arg('--format', 'Output format')
      .choices([
        { value: 'json', description: 'JSON output' },
        { value: 'yaml', description: 'YAML output' },
        { value: 'text', description: 'Plain text' },
      ])
      .default('json'),
    seed: ta.command('seed', 'Seed well-known IDs', {
      idsOrCategories: ta
        .arg('--idsOrCategories', 'List of IDs or categories to seed.')
        .choices(seedChoices)
        .multiple({ greedy: true })
        .positional(),
      stdout: ta.flag('--stdout', 'Write output to stdout'),
    }),
  });

  it('opens a single-select picker, filters, selects, and clears with Ctrl-U', () => {
    const { model, press } = open(['seed'], {}, definePicker);
    // Move past --idsOrCategories and --stdout to common --format
    press('DOWN', 'DOWN');
    expect(model.focusedField).toMatchObject({
      name: '--format',
      kind: 'choice',
      hint: '3 choices · default: json',
    });

    expect(press('ENTER')).toBe('redraw');
    expect(model.picker).toMatchObject({
      highlighted: 0,
      filter: '',
    });
    expect(model.picker?.choices).toHaveLength(3);

    // Type to filter to yaml
    press('y', 'a');
    expect(model.picker?.filtered.map(c => c.raw)).toEqual(['yaml']);
    expect(model.picker?.filtered[model.picker.highlighted]?.raw).toBe('yaml');

    // Confirm selection
    expect(press('ENTER')).toBe('redraw');
    expect(model.picker).toBeNull();
    expect(model.focusedField?.name).toBe('--format');
    expect(model.tokens()).toEqual(['seed', '--format=yaml']);

    // Reopening starts with the currently selected choice highlighted
    press(' ');
    expect(model.picker?.filtered[model.picker.highlighted]?.raw).toBe('yaml');
    // Escape cancels without changing value
    press('DOWN', 'ESCAPE');
    expect(model.picker).toBeNull();
    expect(model.tokens()).toEqual(['seed', '--format=yaml']);

    // Ctrl-U clears the selection in the fields panel
    expect(press('CTRL_U')).toBe('redraw');
    expect(model.tokens()).toEqual(['seed']);
  });

  it('groups choices, filters across value/group/description, toggles with Space and Ctrl-A, and reverts on Esc', () => {
    const { model, press, parsed } = open(['seed'], {}, definePicker);
    expect(model.focusedField?.name).toBe('--idsOrCategories');
    press('ENTER');

    // U_ADMIN (defined last) is grouped under User alongside U_BARRY and U_NAG.
    expect(model.picker?.choices.map(choice => `${choice.group}:${choice.raw}`)).toEqual([
      'Categories:User',
      'Categories:Scenario',
      'User:U_BARRY',
      'User:U_NAG',
      'User:U_ADMIN',
      'Scenario:SCN_NAG',
    ]);

    // Filter by description word 'drafts'
    press('d', 'r', 'a', 'f', 't', 's');
    expect(model.picker?.filtered.map(c => c.raw)).toEqual(['SCN_NAG']);
    press(' ');
    expect(model.picker?.selected).toEqual(['SCN_NAG']);
    // Live preview updates as items are toggled
    expect(model.preview()).toBe('app seed --idsOrCategories=SCN_NAG');

    // First Escape clears the filter instead of discarding selections
    press('ESCAPE');
    expect(model.picker).not.toBeNull();
    expect(model.picker?.filter).toBe('');
    expect(model.picker?.selected).toEqual(['SCN_NAG']);

    // Filter by group name 'user' and select all matching items with Ctrl-A
    press('u', 's', 'e', 'r');
    expect(model.picker?.filtered.map(c => c.raw)).toEqual(['User', 'U_BARRY', 'U_NAG', 'U_ADMIN']);
    press('CTRL_A');
    expect(model.picker?.selected).toEqual(['SCN_NAG', 'User', 'U_BARRY', 'U_NAG', 'U_ADMIN']);
    // Pressing Ctrl-A again when all visible are selected deselects only the visible items
    press('CTRL_A');
    expect(model.picker?.selected).toEqual(['SCN_NAG']);

    // Select U_BARRY and confirm
    press('DOWN', ' ', 'ENTER');
    expect(model.picker).toBeNull();
    expect(model.tokens()).toEqual([
      'seed',
      '--idsOrCategories=SCN_NAG',
      '--idsOrCategories=U_BARRY',
    ]);
    expect(parsed()).toEqual({
      ok: true,
      args: { format: 'json', seed: { idsOrCategories: ['SCN_NAG', 'U_BARRY'] } },
    });

    // Opening again, toggling, and pressing Esc (with empty filter) reverts to the previous selection
    press('ENTER');
    press(' '); // toggle 'User' on
    expect(model.picker?.selected).toEqual(['SCN_NAG', 'U_BARRY', 'User']);
    press('ESCAPE');
    expect(model.picker).toBeNull();
    expect(model.tokens()).toEqual([
      'seed',
      '--idsOrCategories=SCN_NAG',
      '--idsOrCategories=U_BARRY',
    ]);
  });

  it('handles zero filter matches and Backspace/Ctrl-U in the picker', () => {
    const { model, press } = open(['seed'], {}, definePicker);
    press('ENTER', 'z', 'z', 'z');
    expect(model.picker?.filtered).toEqual([]);
    expect(press(' ')).toBe('none');
    expect(press('DOWN')).toBe('none');
    expect(press('BACKSPACE')).toBe('redraw');
    expect(model.picker?.filter).toBe('zz');
    expect(press('CTRL_U')).toBe('redraw');
    expect(model.picker?.filter).toBe('');
    expect(model.picker?.filtered).toHaveLength(6);
  });

  it('drops removed remembered choices without error while preserving valid ones', () => {
    const { model } = open([], {}, definePicker, {
      command: 'seed',
      common: { '--format': 'xml' },
      commands: { seed: { '--idsOrCategories': ['U_BARRY', 'U_DELETED', 'SCN_NAG'] } },
    });
    expect(model.tokens()).toEqual([
      'seed',
      '--idsOrCategories=U_BARRY',
      '--idsOrCategories=SCN_NAG',
    ]);
    expect(model.handleKey('CTRL_R', false)).toEqual({
      kind: 'run',
      command: 'seed',
      tokens: ['--idsOrCategories=U_BARRY', '--idsOrCategories=SCN_NAG'],
    });
  });

  it('keeps an invalid CLI seed value and its error across picker Escape until replaced', () => {
    const { model, press } = open(['seed', 'TYPO', '--interactive'], {}, definePicker);
    const field = model.focusedField;
    expect(press('CTRL_R')).toBe('redraw');
    expect(model.message?.kind).toBe('error');
    expect(model.message?.text).toContain('"TYPO" is not allowed');
    expect(field ? model.error(field) : null).toContain('"TYPO" is not allowed');

    // Opening the picker and canceling with Escape restores both draft and validation error.
    press('ENTER', 'ESCAPE');
    expect(model.tokens()).toEqual(['seed', '--idsOrCategories=TYPO']);
    expect(field ? model.error(field) : null).toContain('"TYPO" is not allowed');

    // Picking valid items replaces the invalid CLI seed and clears the error.
    press('ENTER', ' ', 'ENTER');
    expect(field ? model.error(field) : null).toBeNull();
    expect(press('CTRL_R')).toEqual({
      kind: 'run',
      command: 'seed',
      tokens: ['--idsOrCategories=User'],
    });
  });

  it('preserves raw tokens and repeated list items when entering and submitting without picker edits', () => {
    const { model, press, parsed } = open(
      ['--x', '1', '--ids', 'a', '--ids', 'b', '--ids', 'a', '--interactive'],
      {},
      ta => ({
        x: ta.arg('--x', 'Shifted number', s => Number(s) + 1).choices([2, 3, 4]),
        ids: ta.arg('--ids', 'IDs').choices(['a', 'b']).multiple(),
      })
    );
    expect(model.tokens()).toEqual(['--x=1', '--ids=a', '--ids=b', '--ids=a']);
    expect(parsed()).toEqual({ ok: true, args: { x: 2, ids: ['a', 'b', 'a'] } });
    expect(press('CTRL_R')).toEqual({
      kind: 'run',
      command: null,
      tokens: ['--x=1', '--ids=a', '--ids=b', '--ids=a'],
    });
  });
});
