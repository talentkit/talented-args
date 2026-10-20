import libFs from 'node:fs';
import libOs from 'node:os';
import libPath from 'node:path';

import { IBuilder, IShape } from '../src/descriptors';
import { IOptions } from '../src/options';
import { TalentedArgs, interactiveStream, wantsColor } from '../src/program';
import { IRememberStore, IRemembered } from '../src/remember';
import { IFakeRuntime, IFakeRuntimeOptions, createFakeRuntime, exitCodeOf } from './test_tools';

const ARGV = ['/usr/bin/node', '/app/bin/my-tool.js'];

function defineCommands(ta: IBuilder) {
  const port = ta.arg(['-p', '--port'], 'Port to use', Number);
  return {
    port,
    token: ta.arg(['--token'], 'Secret').sensitive(),
    webServer: ta.command('serve', 'Start the backend server', {
      port: port.required(),
      host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
    }),
    migrate: ta.command('migrate', 'Run the migrations'),
  };
}

function setup<TShape extends IShape>(
  define: (ta: IBuilder) => TShape,
  runtimeOptions: IFakeRuntimeOptions = {},
  options: IOptions = {}
): { program: TalentedArgs<TShape>; runtime: IFakeRuntime } {
  const runtime = createFakeRuntime(runtimeOptions);
  const program = new TalentedArgs(
    { name: 'My tool', description: 'Does things', version: 'v1', ...options },
    define,
    runtime
  );
  return { program, runtime };
}

describe('logo options', () => {
  it('cleans direct logo text, keeping its whitespace, for help and interactive mode', async () => {
    const { program, runtime } = setup(
      defineCommands,
      {},
      { logo: '\ufeff\r\n    \x1b[31mLOGO\x1b[0m  \r\n      mark\u0007  \r\n\r\n' }
    );

    for (const command of [null, 'serve'] as const) {
      const help = program.help(command);
      expect(help).toContain('LOGO');
      expect(help).toContain('  mark');
      expect(help).not.toMatch(/[\ufeff\x1b\u0007\r]/);
    }

    expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(130);
    expect(runtime.tuiRuns[0]?.appInfo.logo).toEqual(['', '    LOGO  ', '      mark  ', '']);
  });

  it('shows no logo when it has nothing visible', () => {
    const { program } = setup(defineCommands, {}, { logo: '  \n\t\n\x1b[31m \n' });
    const { program: expected } = setup(defineCommands, {}, { logo: '' });
    expect(program.help()).toBe(expected.help());
  });

  it('puts the logo where it is told, in help and interactive mode', async () => {
    const { program, runtime } = setup(
      defineCommands,
      {},
      { logo: 'LOGO', logoPosition: 'bottom' }
    );
    const help = program.help().split('\n');
    expect(help.indexOf('LOGO')).toBeGreaterThan(help.indexOf('  v1'));

    expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(130);
    expect(runtime.tuiRuns[0]?.appInfo.logoPosition).toBe('bottom');
  });

  it.each(['DIRECT', ''])('prefers direct logo text %p over the path', logo => {
    const { program } = setup(defineCommands, {}, { logo, logoPath: '/nonexistent/logo.txt' });
    const { program: expected } = setup(defineCommands, {}, { logo });
    expect(program.help()).toBe(expected.help());
  });
});

describe('parseOrDie', () => {
  it('returns the args of a valid command line, and prints nothing', async () => {
    const { program, runtime } = setup(defineCommands);
    await expect(program.parseOrDie([...ARGV, 'serve', '-p', '8080'])).resolves.toEqual({
      port: 8080,
      webServer: { port: 8080, host: 'localhost' },
    });
    expect(runtime.stdout.written()).toBe('');
    expect(runtime.stderr.written()).toBe('');
    expect(runtime.tuiRuns).toHaveLength(0);
  });

  it('strips the node and script paths, and only those', async () => {
    const { program } = setup(ta => ({
      values: ta.arg(['--value'], 'Values').multiple({ greedy: true }).positional(),
    }));
    await expect(program.parseOrDie(['node', 'serve', 'a', 'b'])).resolves.toEqual({
      values: ['a', 'b'],
    });
    await expect(program.parseOrDie(['node', 'script'])).resolves.toEqual({});
  });

  it('prints help to stdout and exits with 0', async () => {
    const { program, runtime } = setup(defineCommands);
    expect(await exitCodeOf(() => program.parseOrDie([...ARGV, '--help']))).toBe(0);
    const help = runtime.stdout.written();
    expect(help).toContain('My tool');
    expect(help).toContain('$ my-tool.js [common options] <command> [command options]');
    expect(help).toContain('serve     Start the backend server');
    expect(help.endsWith('\n')).toBe(true);
    expect(help.endsWith('\n\n')).toBe(false);
    expect(runtime.stderr.written()).toBe('');
  });

  it('prints help of a command, before checking what the command requires', async () => {
    const { program, runtime } = setup(defineCommands);
    expect(await exitCodeOf(() => program.parseOrDie([...ARGV, 'serve', '-h']))).toBe(0);
    expect(runtime.stdout.written()).toContain('Command: serve');
    expect(runtime.stdout.written()).toContain('$ my-tool.js serve [options]');
  });

  it('uses the configured name of the executable', async () => {
    const { program, runtime } = setup(defineCommands, {}, { executable: 'npm run tool --' });
    await exitCodeOf(() => program.parseOrDie([...ARGV, '--help']));
    expect(runtime.stdout.written()).toContain('$ npm run tool -- [common options] <command>');
  });

  it('reports what is wrong to stderr and exits with 1', async () => {
    const { program, runtime } = setup(defineCommands);
    expect(
      await exitCodeOf(() => program.parseOrDie([...ARGV, 'serve', '--bogus', '--port', 'abc']))
    ).toBe(1);
    expect(runtime.stdout.written()).toBe('');
    expect(runtime.stderr.written()).toBe(
      [
        'Error: Unknown option "--bogus"',
        '',
        'Run "my-tool.js serve --help" to see how to use it.',
        '',
      ].join('\n')
    );
  });

  it('reports missing and invalid values the same way', async () => {
    const { program, runtime } = setup(defineCommands);
    expect(await exitCodeOf(() => program.parseOrDie([...ARGV, 'serve']))).toBe(1);
    expect(runtime.stderr.written()).toContain('Error: Missing required option "--port"');

    const second = setup(defineCommands);
    expect(
      await exitCodeOf(() => second.program.parseOrDie([...ARGV, 'serve', '-p', 'http']))
    ).toBe(1);
    expect(second.runtime.stderr.written()).toContain(
      'Error: Invalid value for "--port": "http" is not a number'
    );

    const third = setup(defineCommands);
    expect(await exitCodeOf(() => third.program.parseOrDie([...ARGV, 'deploy']))).toBe(1);
    expect(third.runtime.stderr.written()).toContain('Error: Unknown command "deploy"');
    expect(third.runtime.stderr.written()).toContain('Run "my-tool.js --help"');
  });

  it('lets errors that are not about usage through', async () => {
    const { program } = setup(ta => ({
      level: ta.arg(['--level'], 'Level', () => {
        throw new RangeError('converter says no');
      }),
    }));
    // A converter throwing a validation error produces a usage error.
    expect(await exitCodeOf(() => program.parseOrDie([...ARGV, '--level', 'x']))).toBe(1);

    const broken = setup(defineCommands, {}, { logoPath: '/nonexistent/logo.txt' });
    await expect(broken.program.parseOrDie([...ARGV, '--help'])).rejects.toThrow(
      /can't read the logo/
    );
  });

  describe('without a command', () => {
    it('opens the interactive mode when there is a terminal, and runs what comes out of it', async () => {
      const { program, runtime } = setup(defineCommands, {
        tui: () => ({
          kind: 'run',
          command: 'serve',
          tokens: ['--port=9000', '--host=example.com'],
        }),
      });
      await expect(program.parseOrDie([...ARGV, '--token', 'abc'])).resolves.toEqual({
        port: 9000,
        token: undefined,
        webServer: { port: 9000, host: 'example.com' },
      } as never);
      expect(runtime.tuiRuns).toHaveLength(1);
      const [run] = runtime.tuiRuns;
      expect(run?.commandChosen).toBe(false);
      expect(run?.executable).toBe('my-tool.js');
      expect(run?.stdout).toBe(runtime.stdout);
      // Prefill the editor with values supplied on the command line.
      expect([...(run?.seed.given.values() ?? [])]).toEqual([['abc']]);
      expect(runtime.stdout.written()).toBe('');
    });

    it('runs without a command when that is what was picked on the screen', async () => {
      const { program, runtime } = setup(
        defineCommands,
        { tui: () => ({ kind: 'run', command: null, tokens: ['--port=7'] }) },
        { missingCommandPolicy: 'none' }
      );
      await expect(program.parseOrDie([...ARGV, '--interactive'])).resolves.toEqual({ port: 7 });
      expect(runtime.tuiRuns).toHaveLength(1);
    });

    it('exits with 130 when the interactive mode is cancelled', async () => {
      const { program, runtime } = setup(defineCommands);
      expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(130);
      expect(runtime.tuiRuns).toHaveLength(1);
      expect(runtime.stdout.written()).toBe('');
      expect(runtime.stderr.written()).toBe('');
    });

    describe('copying the command line', () => {
      const copyServe = () =>
        ({
          kind: 'copy',
          command: 'serve',
          tokens: ['--port=9000', '--token=s3cret'],
          text: 'my-tool.js serve --port=9000 --token=s3cret',
          shown: 'my-tool.js serve --port=9000 --token=******',
          masked: ['--token'],
        } as const);

      it('prints it, puts it on the clipboard, and exits with 0 without running anything', async () => {
        const { program, runtime } = setup(defineCommands, { tui: copyServe });
        expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(0);
        expect(runtime.stdout.written()).toBe('my-tool.js serve --port=9000 --token=******\n');
        expect(runtime.copies).toEqual([
          { text: 'my-tool.js serve --port=9000 --token=s3cret', terminal: runtime.stdout },
        ]);
        expect(runtime.stderr.written()).toBe(
          'Copied to the clipboard. The value of "--token" is hidden above, the copy has it.\n'
        );
      });

      it('only prints it when the copy can not be confirmed', async () => {
        const { program, runtime } = setup(defineCommands, { tui: copyServe, clipboard: false });
        expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(0);
        expect(runtime.stdout.written()).toBe('my-tool.js serve --port=9000 --token=******\n');
        expect(runtime.stderr.written()).toBe(
          'The value of "--token" is hidden, put it back in before running the command.\n'
        );

        const plain = setup(defineCommands, {
          tui: () => ({ ...copyServe(), shown: 'my-tool.js migrate', masked: [] }),
          clipboard: false,
        });
        expect(await exitCodeOf(() => plain.program.parseOrDie(ARGV))).toBe(0);
        expect(plain.runtime.stderr.written()).toBe('');
      });

      it('names all the hidden values', async () => {
        const { program, runtime } = setup(defineCommands, {
          tui: () => ({ ...copyServe(), masked: ['--token', '--password'] }),
        });
        await exitCodeOf(() => program.parseOrDie(ARGV));
        expect(runtime.stderr.written()).toBe(
          'Copied to the clipboard. Values of "--token" and "--password" are hidden above, the copy has them.\n'
        );
      });

      it('prints it into the pipe, and asks the terminal the screen was on', async () => {
        const { program, runtime } = setup(defineCommands, {
          tui: copyServe,
          tty: { stdout: false },
        });
        expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(0);
        expect(runtime.stdout.written()).toBe('my-tool.js serve --port=9000 --token=******\n');
        expect(runtime.copies[0]?.terminal).toBe(runtime.stderr);
      });
    });

    it('draws on stderr when stdout is piped somewhere', async () => {
      const { program, runtime } = setup(defineCommands, { tty: { stdout: false } });
      expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(130);
      expect(runtime.tuiRuns[0]?.stdout).toBe(runtime.stderr);
    });

    it.each([
      ['input is redirected', { tty: { stdin: false } }],
      ['there is no terminal to draw on', { tty: { stdout: false, stderr: false } }],
      ['running in CI', { env: { TERM: 'xterm-256color', CI: 'true' } }],
      ['the terminal is dumb', { env: { TERM: 'dumb' } }],
      ['there is no terminal type at all', { env: {} }],
    ] as [string, IFakeRuntimeOptions][])(
      'prints help to stderr and exits with 1 when %s',
      async (_reason, runtimeOptions) => {
        const { program, runtime } = setup(defineCommands, runtimeOptions);
        expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(1);
        expect(runtime.tuiRuns).toHaveLength(0);
        // Render the editor on stderr so redirected stdout contains only application output.
        expect(runtime.stdout.written()).toBe('');
        const printed = runtime.stderr.written();
        expect(printed).toContain('$ my-tool.js [common options] <command> [command options]');
        expect(printed).toContain('Error: No command was given');
        // Redirected output must have no styling or cursor escape sequences.
        expect(printed).not.toContain('\x1b');
      }
    );

    it('never opens the interactive mode with --no-interactive', async () => {
      const { program, runtime } = setup(defineCommands);
      expect(await exitCodeOf(() => program.parseOrDie([...ARGV, '--no-interactive']))).toBe(1);
      expect(runtime.tuiRuns).toHaveLength(0);
      expect(runtime.stderr.written()).toContain('Error: No command was given');
    });
  });

  describe('without a command, when told what to do about it', () => {
    it('opens the interactive mode for "tui", which is also what happens when nothing is said', async () => {
      const { program, runtime } = setup(defineCommands, {}, { missingCommandPolicy: 'tui' });
      expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(130);
      expect(runtime.tuiRuns).toHaveLength(1);
    });

    it('prints help and exits with 1 for "error", terminal or not', async () => {
      const { program, runtime } = setup(defineCommands, {}, { missingCommandPolicy: 'error' });
      expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(1);
      expect(runtime.tuiRuns).toHaveLength(0);
      expect(runtime.stdout.written()).toBe('');
      const printed = runtime.stderr.written();
      expect(printed).toContain('$ my-tool.js [common options] <command> [command options]');
      expect(printed).toContain('Error: No command was given');

      // Explicit --interactive still opens the editor under the error policy.
      expect(await exitCodeOf(() => program.parseOrDie([...ARGV, '--interactive']))).toBe(130);
      expect(runtime.tuiRuns).toHaveLength(1);
      // An explicit command parses normally under the error policy.
      await expect(program.parseOrDie([...ARGV, 'migrate'])).resolves.toEqual({ migrate: {} });
    });

    it('runs without a command for "none", right away', async () => {
      const { program, runtime } = setup(defineCommands, {}, { missingCommandPolicy: 'none' });
      await expect(program.parseOrDie([...ARGV, '-p', '80'])).resolves.toEqual({ port: 80 });
      await expect(program.parseOrDie(ARGV)).resolves.toEqual({});
      expect(runtime.tuiRuns).toHaveLength(0);
      expect(runtime.stdout.written()).toBe('');
      expect(runtime.stderr.written()).toBe('');

      // The none policy still rejects invalid command line syntax.
      expect(await exitCodeOf(() => program.parseOrDie([...ARGV, '--host', 'h']))).toBe(1);
      expect(runtime.stderr.written()).toContain('Unknown option "--host"');
    });

    it('tells the program how it got its args, in the meta spot', async () => {
      const define = (ta: IBuilder) => ({ meta: ta.meta(), ...defineCommands(ta) });

      // Direct parsing reports interactive: false.
      const typed = setup(define, {}, { missingCommandPolicy: 'none' });
      await expect(typed.program.parseOrDie([...ARGV, 'migrate'])).resolves.toEqual({
        meta: { command: 'migrate', interactive: false },
        migrate: {},
      });
      await expect(typed.program.parseOrDie([...ARGV, '-p', '80'])).resolves.toEqual({
        meta: { command: null, interactive: false },
        port: 80,
      });

      // Editor submission reports interactive: true.
      const picked = setup(
        define,
        { tui: () => ({ kind: 'run', command: 'migrate', tokens: [] }) },
        { missingCommandPolicy: 'none' }
      );
      await expect(picked.program.parseOrDie([...ARGV, '--interactive'])).resolves.toEqual({
        meta: { command: 'migrate', interactive: true },
        migrate: {},
      });
      const pickedNone = setup(
        define,
        { tui: () => ({ kind: 'run', command: null, tokens: ['--port=7'] }) },
        { missingCommandPolicy: 'none' }
      );
      await expect(pickedNone.program.parseOrDie([...ARGV, '--interactive'])).resolves.toEqual({
        meta: { command: null, interactive: true },
        port: 7,
      });
    });
  });

  describe('with --interactive', () => {
    it('opens the interactive mode on the given command, with what was given so far', async () => {
      const { program, runtime } = setup(defineCommands, {
        tui: options => ({
          kind: 'run',
          command: options.seed.command?.token ?? null,
          tokens: ['--port=1234'],
        }),
      });
      await expect(
        program.parseOrDie([...ARGV, 'serve', '--host', 'h', '--interactive'])
      ).resolves.toEqual({
        port: 1234,
        webServer: { port: 1234, host: 'localhost' },
      });
      const [run] = runtime.tuiRuns;
      expect(run?.commandChosen).toBe(true);
      expect(run?.seed.command?.token).toBe('serve');
      expect([...(run?.seed.given.values() ?? [])]).toEqual([['h']]);
    });

    it('works for programs without commands too', async () => {
      const { program, runtime } = setup(ta => ({ level: ta.arg(['--level'], 'Level', Number) }), {
        tui: () => ({ kind: 'run', command: null, tokens: ['--level=3'] }),
      });
      await expect(program.parseOrDie([...ARGV, '--interactive'])).resolves.toEqual({ level: 3 });
      expect(runtime.tuiRuns[0]?.commandChosen).toBe(false);
      // Programs without commands run directly unless interactive mode is requested.
      await expect(program.parseOrDie(ARGV)).resolves.toEqual({});
      expect(runtime.tuiRuns).toHaveLength(1);
    });

    it('fails with a clear message when there is no terminal', async () => {
      const { program, runtime } = setup(defineCommands, { tty: { stdin: false } });
      expect(await exitCodeOf(() => program.parseOrDie([...ARGV, 'serve', '--interactive']))).toBe(
        1
      );
      expect(runtime.tuiRuns).toHaveLength(0);
      expect(runtime.stderr.written()).toContain('Error: Interactive mode needs a terminal');
    });
  });

  describe('with remember', () => {
    const TERMINAL_ENV = { TERM: 'xterm-256color', LANG: 'en_US.UTF-8', NO_COLOR: '1' };
    const runServe = () =>
      ({
        kind: 'run',
        command: 'serve',
        tokens: ['--port=9000', '--host=example.com', '--token=s3cret'],
      } as const);

    function memoryStore(initial: IRemembered | null) {
      const calls = { load: 0, saved: [] as IRemembered[] };
      const store: IRememberStore = {
        load: async () => {
          calls.load++;
          return initial;
        },
        save: async remembered => {
          calls.saved.push(remembered);
        },
      };
      return { store, calls };
    }

    let dir: string;

    beforeEach(() => {
      dir = libFs.mkdtempSync(libPath.join(libOs.tmpdir(), 'talented-args-'));
    });

    afterEach(() => {
      libFs.rmSync(dir, { recursive: true, force: true });
    });

    it('starts interactive mode from what was remembered, and remembers what it runs', async () => {
      const { store, calls } = memoryStore({
        command: 'migrate',
        common: { '--port': '1', '--junk': { nested: true } } as never,
        commands: { serve: { '--host': 'old' }, migrate: {} },
      });
      const { program, runtime } = setup(defineCommands, { tui: runServe }, { remember: store });

      await expect(program.parseOrDie(ARGV)).resolves.toEqual({
        port: 9000,
        token: 's3cret',
        webServer: { port: 9000, host: 'example.com' },
      });
      // Pass loaded state to the editor after removing unsupported value types.
      expect(runtime.tuiRuns[0]?.remembered).toEqual({
        command: 'migrate',
        common: { '--port': '1' },
        commands: { serve: { '--host': 'old' }, migrate: {} },
      });
      expect(calls.saved).toEqual([
        {
          command: 'serve',
          common: { '--port': '9000' },
          commands: { serve: { '--host': 'example.com' }, migrate: {} },
        },
      ]);
    });

    it('remembers a command line that was copied, since it is meant to be used later', async () => {
      const { store, calls } = memoryStore(null);
      const { program } = setup(
        defineCommands,
        {
          tui: () => ({
            ...runServe(),
            kind: 'copy',
            text: 'my-tool.js serve --port=9000 --host=example.com --token=s3cret',
            shown: 'my-tool.js serve --port=9000 --host=example.com --token=******',
            masked: ['--token'],
          }),
        },
        { remember: store }
      );
      expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(0);
      expect(calls.saved).toEqual([
        {
          command: 'serve',
          common: { '--port': '9000' },
          commands: { serve: { '--host': 'example.com' } },
        },
      ]);
    });

    it('remembers nothing when interactive mode is cancelled, or not opened at all', async () => {
      const { store, calls } = memoryStore(null);
      const { program, runtime } = setup(defineCommands, {}, { remember: store });
      expect(await exitCodeOf(() => program.parseOrDie(ARGV))).toBe(130);
      expect(runtime.tuiRuns[0]?.remembered).toEqual({});
      expect(calls).toEqual({ load: 1, saved: [] });

      await program.parseOrDie([...ARGV, 'serve', '-p', '80']);
      expect(calls).toEqual({ load: 1, saved: [] });
    });

    it('only fills the fields in, when the store has nothing to save with', async () => {
      const { program, runtime } = setup(
        defineCommands,
        { tui: runServe },
        { remember: { load: () => ({ command: 'serve' }) } }
      );
      await program.parseOrDie(ARGV);
      expect(runtime.tuiRuns[0]?.remembered).toEqual({ command: 'serve' });
    });

    it('keeps it in the given file', async () => {
      const path = libPath.join(dir, 'tool.json');
      const first = setup(defineCommands, { tui: runServe }, { remember: path });
      await first.program.parseOrDie(ARGV);
      const remembered = JSON.parse(libFs.readFileSync(path, 'utf8'));
      expect(remembered).toEqual({
        command: 'serve',
        common: { '--port': '9000' },
        commands: { serve: { '--host': 'example.com' } },
      });

      const second = setup(defineCommands, {}, { remember: path });
      await exitCodeOf(() => second.program.parseOrDie(ARGV));
      expect(second.runtime.tuiRuns[0]?.remembered).toEqual(remembered);
    });

    it('keeps it in the usual place, named after the program', async () => {
      const { program } = setup(
        defineCommands,
        { tui: runServe, env: { ...TERMINAL_ENV, XDG_STATE_HOME: dir } },
        { remember: true }
      );
      await program.parseOrDie(ARGV);
      expect(libFs.existsSync(libPath.join(dir, 'my-tool', 'interactive.json'))).toBe(true);
    });

    it('needs a name to put on the file', async () => {
      const { program, runtime } = setup(
        defineCommands,
        { env: { ...TERMINAL_ENV, XDG_STATE_HOME: dir } },
        { name: undefined, remember: true }
      );
      await expect(program.parseOrDie(ARGV)).rejects.toThrow(/this one has no name/);
      expect(runtime.tuiRuns).toHaveLength(0);
    });
  });
});

describe('help()', () => {
  it('renders plain text at 80 columns by default', () => {
    const { program } = setup(defineCommands);
    const help = program.help();
    expect(help).toContain('My tool');
    expect(help).not.toContain('\x1b');
    expect(Math.max(...help.split('\n').map(line => line.length))).toBeLessThanOrEqual(80);
    expect(program.help('serve')).toContain('Command: serve');
    expect(program.help(null, { executable: 'tool' })).toContain('$ tool [common options]');
  });

  it('can be decorated, and laid out for any width', () => {
    const { program } = setup(defineCommands);
    expect(program.help(null, { color: true })).toContain('\x1b[1m');
    const narrow = program.help(null, { width: 44 });
    expect(Math.max(...narrow.split('\n').map(line => line.length))).toBeLessThanOrEqual(44);
  });

  it('rejects a command that does not exist', () => {
    const { program } = setup(defineCommands);
    expect(() => program.help('deploy' as never)).toThrow(/there is no command "deploy"/);
  });
});

describe('environment', () => {
  const tty = { isTTY: true } as never;
  const pipe = { isTTY: false } as never;

  it('decides about colors', () => {
    expect(wantsColor(tty, { TERM: 'xterm' })).toBe(true);
    expect(wantsColor(pipe, { TERM: 'xterm' })).toBe(false);
    expect(wantsColor(tty, { TERM: 'dumb' })).toBe(false);
    expect(wantsColor(tty, { TERM: 'xterm', NO_COLOR: '1' })).toBe(false);
    expect(wantsColor(tty, { TERM: 'xterm', NO_COLOR: '' })).toBe(true);
    expect(wantsColor(tty, {})).toBe(false);
    expect(wantsColor(tty, { TERM: 'xterm', CI: 'true' })).toBe(false);
    expect(wantsColor(tty, { TERM: 'xterm', CI: 'true', FORCE_COLOR: '1' })).toBe(true);
    expect(wantsColor(pipe, { FORCE_COLOR: '1' })).toBe(true);
    expect(wantsColor(pipe, { FORCE_COLOR: '0' })).toBe(false);
    expect(wantsColor(pipe, { FORCE_COLOR: '1', NO_COLOR: '1' })).toBe(false);
  });

  it('decides where the interactive mode can be shown', () => {
    const runtime = (options: IFakeRuntimeOptions) => createFakeRuntime(options);
    const both = runtime({});
    expect(interactiveStream(both)).toBe(both.stdout);
    const piped = runtime({ tty: { stdout: false } });
    expect(interactiveStream(piped)).toBe(piped.stderr);
    expect(interactiveStream(runtime({ tty: { stdin: false } }))).toBeNull();
    expect(interactiveStream(runtime({ env: { TERM: 'xterm', CI: '1' } }))).toBeNull();
    expect(interactiveStream(runtime({ env: { TERM: 'xterm', CI: 'false' } }))).not.toBeNull();
    expect(interactiveStream(runtime({ env: { TERM: 'dumb' } }))).toBeNull();
  });

  it('colors help and errors when the stream is a terminal', async () => {
    const { program, runtime } = setup(defineCommands, { env: { TERM: 'xterm-256color' } });
    await exitCodeOf(() => program.parseOrDie([...ARGV, '--help']));
    expect(runtime.stdout.written()).toContain('\x1b[1m');

    const failing = setup(defineCommands, { env: { TERM: 'xterm-256color' } });
    await exitCodeOf(() => failing.program.parseOrDie([...ARGV, 'deploy']));
    expect(failing.runtime.stderr.written()).toMatch(/\x1b\[[0-9;]*mError:/);

    // Keep redirected output plain even when another stream is a terminal.
    const piped = setup(defineCommands, {
      env: { TERM: 'xterm-256color' },
      tty: { stdout: false },
    });
    await exitCodeOf(() => piped.program.parseOrDie([...ARGV, '--help']));
    expect(piped.runtime.stdout.written()).not.toContain('\x1b');
  });

  it('leaves no listeners behind after printing', async () => {
    const before = process.listenerCount('exit');
    for (let run = 0; run < 15; run++) {
      const { program } = setup(defineCommands, { env: { TERM: 'xterm-256color' } });
      await exitCodeOf(() => program.parseOrDie([...ARGV, '--help']));
    }
    expect(process.listenerCount('exit')).toBe(before);
  });
});
