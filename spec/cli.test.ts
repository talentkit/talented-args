import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import libFs from 'node:fs';
import libPath from 'node:path';

/**
 * Integration tests for the compiled CommonJS library in child processes,
 * using redirected streams or a real pseudoterminal.
 */

const ROOT = libPath.resolve(__dirname, '..');
// Compile under node_modules so terminal-kit resolves as it would for an installed package.
const BUILD_DIR = libPath.join(ROOT, 'node_modules', '.cache', 'talented-args-e2e');
const FIXTURE = libPath.join(BUILD_DIR, 'spec', 'fixtures', 'cli.js');
const LIBRARY = libPath.join(BUILD_DIR, 'src', 'index.js');

const BASE_ENV: NodeJS.ProcessEnv = {
  PATH: process.env['PATH'],
  HOME: process.env['HOME'],
  TERM: 'xterm-256color',
  LANG: 'en_US.UTF-8',
};

interface IRunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

function collect(child: ChildProcess, timeoutMs = 15000): Promise<IRunResult> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Process did not finish in time.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

/** Run the fixture with piped input and output streams. */
function runPiped(
  args: string[],
  env: NodeJS.ProcessEnv = {},
  closeStdin = true
): Promise<IRunResult> {
  const child = spawn(process.execPath, [FIXTURE, ...args], {
    env: { ...BASE_ENV, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (closeStdin) {
    child.stdin?.end();
  }
  return collect(child);
}

const SCRIPT = spawnSync('script', ['--version'], { encoding: 'utf8' });
/** Detect the platform-specific `script` command used to provide a pseudoterminal. */
const scriptFlavor: 'util-linux' | 'bsd' | null =
  SCRIPT.error || process.platform === 'win32'
    ? null
    : /util-linux/.test(SCRIPT.stdout ?? '')
    ? 'util-linux'
    : 'bsd';

const KEYS = {
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  enter: '\r',
  tab: '\t',
  escape: '\x1b',
  ctrlC: '\x03',
  ctrlR: '\x12',
  ctrlY: '\x19',
} as const;

interface ITerminalRun {
  /** Terminal output collected so far. */
  output(): string;

  /** Wait until output contains the specified text. */
  waitFor(text: string): Promise<void>;

  /**
   * Wait until terminal output stops changing.
   * Partial screen updates may not contain a recognizable text string after each key.
   */
  quiet(): Promise<void>;

  send(keys: string): void;
  done: Promise<IRunResult>;
}

/** Run the fixture in an 80 by 24 pseudoterminal, optionally redirecting stdout to a file. */
function runInTerminal(
  args: string[],
  env: NodeJS.ProcessEnv = {},
  stdoutFile?: string
): ITerminalRun {
  const command = [process.execPath, FIXTURE, ...args];
  const redirect = stdoutFile ? ` > '${stdoutFile}'` : '';
  const shellLine = `stty rows 24 cols 80; exec ${command
    .map(part => `'${part}'`)
    .join(' ')}${redirect}`;
  const scriptArgs =
    scriptFlavor === 'util-linux'
      ? ['-qfec', shellLine, '/dev/null']
      : ['-q', '/dev/null', '/bin/sh', '-c', shellLine];
  const child = spawn('script', scriptArgs, {
    env: { ...BASE_ENV, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));

  return {
    output: () => output,
    waitFor: async text => {
      const deadline = Date.now() + 10000;
      while (!output.includes(text)) {
        if (Date.now() > deadline) {
          child.kill('SIGKILL');
          throw new Error(`"${text}" never showed up. Output so far:\n${JSON.stringify(output)}`);
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    },
    quiet: async () => {
      let seen = -1;
      while (seen !== output.length) {
        seen = output.length;
        await pause(150);
      }
    },
    send: keys => {
      child.stdin?.write(keys);
    },
    done: collect(child),
  };
}

/** Wait for asynchronous operations that produce no observable output. */
function pause(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// eslint-disable-next-line no-control-regex
const ESCAPE_CODES = /\x1b/;
const ENTER_SCREEN = '\x1b[?1049h';
const LEAVE_SCREEN = '\x1b[?1049l';
const SHOW_CURSOR = '\x1b[?25h';
const HIDE_CURSOR = '\x1b[?25l';

beforeAll(() => {
  libFs.rmSync(BUILD_DIR, { recursive: true, force: true });
  const compiled = spawnSync(
    process.execPath,
    [
      libPath.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
      '-p',
      libPath.join(ROOT, 'tsconfig.json'),
      '--outDir',
      BUILD_DIR,
      '--rootDir',
      ROOT,
      '--declaration',
      'false',
      '--sourceMap',
      'false',
    ].concat(['--noEmit', 'false']),
    { cwd: ROOT, encoding: 'utf8' }
  );
  // Compile the fixture beside the library using the project's compiler settings.
  const fixture = spawnSync(
    process.execPath,
    [
      libPath.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
      '--outDir',
      BUILD_DIR,
      '--rootDir',
      ROOT,
      '--target',
      'es2022',
      '--module',
      'commonjs',
      '--strict',
      '--esModuleInterop',
      '--skipLibCheck',
      libPath.join(ROOT, 'spec', 'fixtures', 'cli.ts'),
    ],
    { cwd: ROOT, encoding: 'utf8' }
  );
  if (compiled.status !== 0 || fixture.status !== 0) {
    throw new Error(
      `Could not compile:\n${compiled.stdout}${compiled.stderr}${fixture.stdout}${fixture.stderr}`
    );
  }
}, 120000);

describe('compiled package', () => {
  it('loads as plain CommonJS, and exports what the documentation promises', () => {
    const probe = `
      const library = require(${JSON.stringify(LIBRARY)});
      const loaded = () => Object.keys(require.cache).some(file => file.includes('terminal-kit'));
      const program = library.talentedArgs({ name: 'Probe', description: '', version: '' }, ta => ({
        port: ta.arg(['--port'], 'Port', Number),
      }));
      const result = {
        exports: Object.keys(library).sort(),
        defaultIsFactory: library.default === library.talentedArgs,
        parsed: program.parse(['--port', '80']),
        loadedAfterParse: loaded(),
        errorsAreErrors: new library.TalentedArgsUsageError([{ code: 'unknown_option', message: 'x', option: null }]) instanceof library.TalentedArgsError,
      };
      program.help();
      result.loadedAfterHelp = loaded();
      console.log(JSON.stringify(result));
    `;
    const run = spawnSync(process.execPath, ['-e', probe], { encoding: 'utf8', env: BASE_ENV });
    expect(run.stderr).toBe('');
    expect(JSON.parse(run.stdout)).toEqual({
      exports: [
        'TALENTED_ARGS_EXIT_CODES',
        'TalentedArgsDefinitionError',
        'TalentedArgsError',
        'TalentedArgsUsageError',
        'default',
        'formatters',
        'talentedArgs',
      ],
      defaultIsFactory: true,
      parsed: { kind: 'parsed', args: { port: 80 }, command: null },
      // Parsing alone must not load terminal-kit.
      loadedAfterParse: false,
      loadedAfterHelp: true,
      errorsAreErrors: true,
    });
  });

  it('is published as the build output and nothing else', () => {
    const pack = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...BASE_ENV, npm_config_loglevel: 'error' },
    });
    const [report] = JSON.parse(pack.stdout) as [{ files: { path: string }[] }];
    const files = report.files.map(file => file.path);
    const unexpected = files.filter(
      file => !file.startsWith('dist/') && !['package.json', 'README.md'].includes(file)
    );
    expect(unexpected).toEqual([]);

    const manifest = JSON.parse(libFs.readFileSync(libPath.join(ROOT, 'package.json'), 'utf8')) as {
      main: string;
      types: string;
      dependencies: Record<string, string>;
    };
    expect(manifest.main).toBe('dist/index.js');
    expect(manifest.types).toBe('dist/index.d.ts');
    expect(Object.keys(manifest.dependencies)).toEqual(['terminal-kit']);
  });
});

describe('with piped streams', () => {
  it('prints help to stdout as plain text, and exits with 0', async () => {
    const run = await runPiped(['--help']);
    expect(run.code).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('$ fixture [common options] <command> [command options]');
    expect(run.stdout).not.toMatch(ESCAPE_CODES);
    expect(Math.max(...run.stdout.split('\n').map(line => line.length))).toBeLessThanOrEqual(80);
  });

  it('prints only the payload to stdout when all is well', async () => {
    const run = await runPiped(['export', '--pretty', '--env', 'dev']);
    expect(run).toEqual({
      code: 0,
      signal: null,
      stdout: '{"args":{"env":"dev","export":{"pretty":true}},"raw":false}\n',
      stderr: '',
    });
  });

  it('explains what is wrong on stderr, and exits with 1', async () => {
    const run = await runPiped(['serve', '--port', 'abc']);
    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toBe(
      'Error: Invalid value for "--port": "abc" is not a number\n\nRun "fixture serve --help" to see how to use it.\n'
    );
  });

  it('asks for a command with help on stderr, without waiting for anyone', async () => {
    for (const closeStdin of [true, false]) {
      const child = spawn(process.execPath, [FIXTURE], {
        env: BASE_ENV,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      if (closeStdin) {
        child.stdin?.end();
      }
      const run = await collect(child, 8000);
      child.stdin?.destroy();
      expect(run.code).toBe(1);
      expect(run.stdout).toBe('');
      expect(run.stderr).toContain('$ fixture [common options] <command> [command options]');
      expect(run.stderr).toContain('Error: No command was given');
      expect(run.stderr).not.toMatch(ESCAPE_CODES);
    }
  });

  it('refuses the interactive mode', async () => {
    const run = await runPiped(['serve', '--interactive']);
    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('Error: Interactive mode needs a terminal');
  });

  it('decorates the output only when told to', async () => {
    const forced = await runPiped(['--help'], { FORCE_COLOR: '1' });
    expect(forced.code).toBe(0);
    expect(forced.stdout).toContain('\x1b[1m');
    // Allow color sequences, but reject cursor movement and screen mode changes.
    // eslint-disable-next-line no-control-regex
    expect(forced.stdout.replace(/\x1b\[[0-9;]*m/g, '')).not.toMatch(ESCAPE_CODES);
  });
});

const inTerminal = scriptFlavor ? describe : describe.skip;

inTerminal('in a real terminal', () => {
  it('opens the interactive mode, runs what was put together, and gives the terminal back', async () => {
    const run = runInTerminal([]);
    await run.waitFor('Esc cancel');
    expect(run.output()).toContain(ENTER_SCREEN);
    expect(run.output()).toContain('Commands');

    run.send(KEYS.enter);
    await run.waitFor('Ctrl-U clear');
    run.send('8080');
    await run.quiet();
    run.send(KEYS.down + 'example.com' + KEYS.ctrlR);

    const result = await run.done;
    expect(result.code).toBe(0);
    const output = run.output();
    const afterScreen = output.slice(output.lastIndexOf(LEAVE_SCREEN));
    // Restore normal terminal input and output before returning control to the application.
    expect(afterScreen).toContain(
      '{"args":{"serve":{"port":8080,"host":"example.com"}},"raw":false}'
    );
    expect(output.lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(output.lastIndexOf(HIDE_CURSOR));
    // eslint-disable-next-line no-control-regex
    expect(output).not.toMatch(/\x1b\[\?100[0-6]h/);
  }, 30000);

  it('moves with the arrow keys of a real keyboard', async () => {
    const run = runInTerminal([]);
    await run.waitFor('Esc cancel');
    // Down to "export", up to "serve", down again, into its options, toggle the flag, over to Run
    for (const keys of [KEYS.down, KEYS.up, KEYS.down, KEYS.tab, ' ', KEYS.tab, KEYS.enter]) {
      run.send(keys);
      await run.quiet();
    }
    const result = await run.done;
    expect(result.code).toBe(0);
    expect(run.output()).toContain('{"args":{"export":{"pretty":true}},"raw":false}');
  }, 30000);

  it.each([
    ['Escape', KEYS.escape],
    ['Ctrl-C', KEYS.ctrlC],
  ])(
    'exits with 130 on %s, without running anything',
    async (_name, key) => {
      const run = runInTerminal([]);
      await run.waitFor('Esc cancel');
      run.send(key);
      const result = await run.done;
      expect(result.code).toBe(130);
      const output = run.output();
      expect(output).toContain(LEAVE_SCREEN);
      expect(output).not.toContain('"args"');
      expect(output.lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(output.lastIndexOf(HIDE_CURSOR));
    },
    30000
  );

  it('steps back to the commands with Escape, and leaves with a second one', async () => {
    const back = runInTerminal([]);
    await back.waitFor('Esc cancel');
    // Into the options of "serve", back out, down to "export", run it
    for (const keys of [KEYS.enter, KEYS.escape, KEYS.down, KEYS.ctrlR]) {
      back.send(keys);
      await back.quiet();
    }
    expect((await back.done).code).toBe(0);
    expect(back.output()).toContain('{"args":{"export":{}},"raw":false}');

    const leave = runInTerminal([]);
    await leave.waitFor('Esc cancel');
    for (const keys of [KEYS.enter, KEYS.escape, KEYS.escape]) {
      leave.send(keys);
      await leave.quiet();
    }
    expect((await leave.done).code).toBe(130);
    expect(leave.output()).not.toContain('"args"');
  }, 30000);

  // With no display environment, copying falls back to the terminal escape sequence.
  it('prints the command line from the Copy button, asks the terminal to copy it, and runs nothing', async () => {
    const run = runInTerminal([]);
    await run.waitFor('Esc cancel');
    run.send(KEYS.enter);
    await run.waitFor('Ctrl-U clear');
    run.send("80 && it's");
    await run.quiet();
    for (const keys of [KEYS.down, 'example.com', KEYS.tab, KEYS.right, KEYS.enter]) {
      run.send(keys);
      await run.quiet();
    }
    // Invalid port input must keep the editor open.
    expect(run.output()).toContain('Invalid value for "--port"');

    // Back in the field to fix it. Tab returns to the Copy button.
    run.send('\x15' + '8080');
    await run.quiet();
    for (const keys of [KEYS.tab, KEYS.enter]) {
      run.send(keys);
      await run.quiet();
    }
    const result = await run.done;
    expect(result.code).toBe(0);
    const output = run.output();
    const afterScreen = output.slice(output.lastIndexOf(LEAVE_SCREEN));
    const line = 'fixture serve --port=8080 --host=example.com';
    expect(afterScreen).toContain(`${line}\r\n`);
    expect(afterScreen).toContain(`\x1b]52;c;${Buffer.from(line).toString('base64')}\x07`);
    expect(output).not.toContain('"args"');
    expect(output.lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(output.lastIndexOf(HIDE_CURSOR));
  }, 30000);

  it('copies with Ctrl-Y into the redirected output, and asks the terminal the screen was on', async () => {
    const stdoutFile = libPath.join(BUILD_DIR, 'copied-stdout.txt');
    const run = runInTerminal([], {}, stdoutFile);
    await run.waitFor('Esc cancel');
    for (const keys of [KEYS.down, KEYS.tab, ' ', KEYS.ctrlY]) {
      run.send(keys);
      await run.quiet();
    }
    const result = await run.done;
    expect(result.code).toBe(0);
    expect(libFs.readFileSync(stdoutFile, 'utf8')).toBe('fixture export --pretty\n');
    expect(run.output()).toContain(
      `\x1b]52;c;${Buffer.from('fixture export --pretty').toString('base64')}\x07`
    );
  }, 30000);

  it('starts in the options of a command with --interactive', async () => {
    const run = runInTerminal(['serve', '--port', '80', '--interactive']);
    await run.waitFor('Ctrl-U clear');
    expect(run.output()).toContain('--port=80');
    run.send('81' + KEYS.ctrlR);
    const result = await run.done;
    expect(result.code).toBe(0);
    expect(run.output()).toContain(
      '{"args":{"serve":{"port":8081,"host":"localhost"}},"raw":false}'
    );
  }, 30000);

  it('runs a complete command line right away', async () => {
    const run = runInTerminal(['serve', '-p', '80']);
    const result = await run.done;
    expect(result.code).toBe(0);
    expect(run.output()).not.toContain(ENTER_SCREEN);
    expect(run.output()).toContain('{"args":{"serve":{"port":80,"host":"localhost"}},"raw":false}');
  }, 30000);

  it('colors help for a terminal, and reports errors with exit code 1', async () => {
    const help = runInTerminal(['--help']);
    expect((await help.done).code).toBe(0);
    expect(help.output()).toContain('\x1b[1m');
    expect(help.output()).not.toContain(ENTER_SCREEN);

    const failing = runInTerminal(['deploy']);
    expect((await failing.done).code).toBe(1);
    expect(failing.output()).toContain('Unknown command "deploy"');
  }, 30000);

  it('draws on stderr when stdout goes somewhere else, and keeps that output clean', async () => {
    const stdoutFile = libPath.join(BUILD_DIR, 'redirected-stdout.txt');
    const run = runInTerminal([], {}, stdoutFile);
    await run.waitFor('Esc cancel');
    // When stdout is redirected, the editor renders through terminal stderr.
    expect(run.output()).toContain(ENTER_SCREEN);
    for (const keys of [KEYS.down, KEYS.tab, ' ', KEYS.ctrlR]) {
      run.send(keys);
      await run.quiet();
    }
    const result = await run.done;
    expect(result.code).toBe(0);
    expect(libFs.readFileSync(stdoutFile, 'utf8')).toBe(
      '{"args":{"export":{"pretty":true}},"raw":false}\n'
    );
    expect(run.output()).not.toContain('"args"');
    expect(run.output().lastIndexOf(LEAVE_SCREEN)).toBeGreaterThan(
      run.output().lastIndexOf(ENTER_SCREEN)
    );
  }, 30000);

  it('never opens the interactive mode in CI', async () => {
    const run = runInTerminal([], { CI: 'true' });
    const result = await run.done;
    expect(result.code).toBe(1);
    expect(run.output()).not.toContain(ENTER_SCREEN);
    expect(run.output()).toContain('Error: No command was given');
  }, 30000);

  it('gives the terminal back when the process exits on its own while the screen is open', async () => {
    const run = runInTerminal([], { FIXTURE_EXIT: '7' });
    await run.waitFor('Esc cancel');
    const result = await run.done;
    expect(result.code).toBe(7);
    const output = run.output();
    expect(output.lastIndexOf(LEAVE_SCREEN)).toBeGreaterThan(output.lastIndexOf(ENTER_SCREEN));
    expect(output.lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(output.lastIndexOf(HIDE_CURSOR));
  }, 30000);

  it('gives the terminal back when the process is told to stop', async () => {
    const run = runInTerminal([], { FIXTURE_SIGNAL: 'SIGTERM' });
    await run.waitFor('Esc cancel');
    const result = await run.done;
    expect(result.code).toBe(143);
    const output = run.output();
    expect(output.lastIndexOf(LEAVE_SCREEN)).toBeGreaterThan(output.lastIndexOf(ENTER_SCREEN));
    expect(output.lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(output.lastIndexOf(HIDE_CURSOR));
    await pause(10);
  }, 30000);
});
