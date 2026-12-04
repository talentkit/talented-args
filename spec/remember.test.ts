import libFs from 'node:fs';
import libOs from 'node:os';
import libPath from 'node:path';

import { IBuilder, IInputSpec, inputDisplayName } from '../src/descriptors';
import { bindTokens } from '../src/parse';
import {
  createFileStore,
  defaultRememberPath,
  fileNameOf,
  recall,
  rememberRun,
  sanitizeRemembered,
} from '../src/remember';
import { compile } from './test_tools';

function defineDemo(ta: IBuilder) {
  const port = ta.arg(['-p', '--port'], 'Port to use', Number);
  return {
    port,
    env: ta.arg(['--env'], 'Environment'),
    token: ta.arg(['--token'], 'Secret').sensitive(),
    webServer: ta.command('serve', 'Start the backend server', {
      port: port.required(),
      host: ta.arg(['--host'], 'Host on which to serve'),
      color: ta.flag(['--color'], 'Use colors').negatable(),
      tags: ta.arg(['--tag'], 'Tags').multiple(),
      short: ta.arg(['-s'], 'Only has a short name'),
    }),
    migrate: ta.command('migrate', 'Run migrations'),
  };
}

function bind(tokens: string[]) {
  const { schema } = compile({}, defineDemo);
  const outcome = bindTokens(schema, tokens);
  if (outcome.kind !== 'bound') {
    throw new Error('Expected tokens that bind');
  }
  return { schema, binding: outcome.binding };
}

describe('sanitizeRemembered', () => {
  it('keeps what has the right form, and drops the rest', () => {
    expect(
      sanitizeRemembered({
        command: 'serve',
        common: { '--env': 'prod', '--port': 80, '--bad': { nested: true }, '--nan': NaN },
        commands: {
          serve: { '--tag': ['a', 1], '--mixed': ['a', true], '--color': false },
          migrate: 'not an object',
        },
        extra: 'ignored',
      })
    ).toEqual({
      command: 'serve',
      common: { '--env': 'prod', '--port': 80 },
      commands: { serve: { '--tag': ['a', 1], '--color': false }, migrate: {} },
    });
    expect(sanitizeRemembered({ command: null })).toEqual({ command: null });
    expect(sanitizeRemembered({ command: 42, commands: [] })).toEqual({});
    expect(sanitizeRemembered('nope')).toEqual({});
    expect(sanitizeRemembered(null)).toEqual({});
  });

  it('does not let a key replace the prototype', () => {
    const sanitized = sanitizeRemembered(
      JSON.parse('{"common": {"__proto__": ["x"]}, "commands": {"__proto__": {}}}')
    );
    expect(Object.getPrototypeOf(sanitized.common)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(sanitized.commands)).toBe(Object.prototype);
    expect(Object.keys(sanitized.common ?? {})).toEqual([]);
  });
});

describe('rememberRun', () => {
  it('keeps the common options apart from the ones of the command, and leaves out the sensitive ones', () => {
    const { schema, binding } = bind([
      'serve',
      '-p',
      '80',
      '--env=',
      '--token',
      'secret',
      '--no-color',
      '--tag',
      'a',
      '--tag',
      'b c',
      '-s',
      'x',
    ]);
    expect(rememberRun(schema, {}, binding)).toEqual({
      command: 'serve',
      common: { '--port': '80', '--env': '' },
      commands: { serve: { '--color': false, '--tag': ['a', 'b c'], '-s': 'x' } },
    });
  });

  it('replaces the values of the command that ran, and keeps the other commands', () => {
    const { schema, binding } = bind(['serve', '-p', '80']);
    const previous = {
      command: 'migrate',
      common: { '--env': 'prod' },
      commands: { serve: { '--host': 'old' }, migrate: { '--x': '1' }, gone: { '--y': '2' } },
    };
    expect(rememberRun(schema, previous, binding)).toEqual({
      command: 'serve',
      common: { '--port': '80' },
      commands: { serve: {}, migrate: { '--x': '1' }, gone: { '--y': '2' } },
    });
    // Matching saved state must not mutate the loaded object.
    expect(previous.commands.serve).toEqual({ '--host': 'old' });
  });

  it('remembers running without a command', () => {
    const { schema } = compile({ missingCommandPolicy: 'none' }, defineDemo);
    const outcome = bindTokens(schema, ['--env', 'dev']);
    if (outcome.kind !== 'bound') {
      throw new Error('Expected tokens that bind');
    }
    expect(
      rememberRun(schema, { commands: { serve: { '--host': 'h' } } }, outcome.binding)
    ).toEqual({
      command: null,
      common: { '--env': 'dev' },
      commands: { serve: { '--host': 'h' } },
    });
  });
});

describe('transient arguments', () => {
  function defineRemember(ta: IBuilder) {
    const port = ta.arg(['-p', '--port'], 'Port to use', Number);
    return {
      port,
      env: ta.arg(['--env'], 'Environment'),
      token: ta.arg(['--token'], 'Secret').sensitive(),
      note: ta.arg(['--note'], 'Shown, but not saved').transient(),
      hidden: ta.arg(['--hidden'], 'Transient secret').transient().sensitive(),
      webServer: ta.command('serve', 'Start the backend server', {
        port: port.required(),
        host: ta.arg(['--host'], 'Host on which to serve'),
        nuke: ta.flag(['--nuke'], 'Nuke everything').transient(),
        tags: ta.arg(['--tag'], 'Tags').multiple().transient(),
      }),
    };
  }

  function bind(tokens: string[]) {
    const { schema } = compile({}, defineRemember);
    const outcome = bindTokens(schema, tokens);
    if (outcome.kind !== 'bound') {
      throw new Error('Expected tokens that bind');
    }
    return { schema, binding: outcome.binding };
  }

  it('are not saved, while their siblings are', () => {
    const { schema, binding } = bind([
      'serve',
      '-p',
      '80',
      '--env',
      'prod',
      '--note',
      'hello',
      '--hidden',
      'secret',
      '--nuke',
      '--tag',
      'a',
      '--tag',
      'b',
      '--host',
      'example.com',
    ]);
    expect(rememberRun(schema, {}, binding)).toEqual({
      command: 'serve',
      common: { '--port': '80', '--env': 'prod' },
      commands: { serve: { '--host': 'example.com' } },
    });
  });

  it('are not restored from an older state file, while their siblings are', () => {
    const { schema } = compile({}, defineRemember);
    const recalled = recall(schema, {
      command: 'serve',
      common: { '--port': '80', '--env': 'prod', '--note': 'old', '--hidden': 'old' },
      commands: { serve: { '--host': 'h', '--nuke': true, '--tag': ['a'] } },
    });
    const run = schema.commandsByToken.get('serve');
    if (!run) {
      throw new Error('Expected the serve command');
    }
    const entriesOf = (values: ReadonlyMap<IInputSpec, unknown>) =>
      [...values].map(([input, raws]) => [inputDisplayName(input), raws]);
    expect(entriesOf(recalled.common)).toEqual([
      ['--port', ['80']],
      ['--env', ['prod']],
    ]);
    expect(entriesOf(recalled.commands.get(run) ?? new Map())).toEqual([['--host', ['h']]]);
  });
});

describe('default place of the file', () => {
  it('turns the name of the program into a directory name', () => {
    expect(fileNameOf('My tool')).toBe('my-tool');
    expect(fileNameOf('@acme/cli')).toBe('acme-cli');
    expect(fileNameOf('../..')).toBe('');
    expect(fileNameOf('Čika Pera')).toBe('čika-pera');
  });

  it('follows the convention of the system', () => {
    const home = { HOME: '/home/joe' };
    expect(defaultRememberPath('My tool', home, 'linux')).toBe(
      '/home/joe/.local/state/my-tool/interactive.json'
    );
    expect(defaultRememberPath('My tool', { ...home, XDG_STATE_HOME: '/state' }, 'linux')).toBe(
      '/state/my-tool/interactive.json'
    );
    // Ignore a relative XDG_STATE_HOME path.
    expect(defaultRememberPath('My tool', { ...home, XDG_STATE_HOME: 'state' }, 'linux')).toBe(
      '/home/joe/.local/state/my-tool/interactive.json'
    );
    expect(defaultRememberPath('My tool', home, 'darwin')).toBe(
      '/home/joe/Library/Application Support/my-tool/interactive.json'
    );
    expect(
      defaultRememberPath('My tool', { LOCALAPPDATA: 'C:\\Users\\joe\\AppData\\Local' }, 'win32')
    ).toBe('C:\\Users\\joe\\AppData\\Local\\my-tool\\interactive.json');
  });
});

describe('file store', () => {
  let dir: string;

  beforeEach(() => {
    dir = libFs.mkdtempSync(libPath.join(libOs.tmpdir(), 'talented-args-'));
  });

  afterEach(() => {
    libFs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes what it is given, and reads it back', async () => {
    const path = libPath.join(dir, 'nested', 'deeper', 'interactive.json');
    const store = createFileStore(path);
    expect(await store.load()).toBeNull();

    const remembered = { command: 'serve', common: { '--port': '80' }, commands: { serve: {} } };
    await store.save?.(remembered);
    expect(await store.load()).toEqual(remembered);
    expect(JSON.parse(libFs.readFileSync(path, 'utf8'))).toEqual(remembered);
    expect(libFs.statSync(path).mode & 0o777).toBe(0o600);
    // Atomic writes must leave no temporary files beside the state file.
    expect(libFs.readdirSync(libPath.dirname(path))).toEqual(['interactive.json']);
  });

  it('counts a broken file as empty', async () => {
    const path = libPath.join(dir, 'interactive.json');
    libFs.writeFileSync(path, '{ not json');
    expect(await createFileStore(path).load()).toBeNull();

    libFs.writeFileSync(path, '{"command": 42, "common": {"--port": "80"}}');
    expect(await createFileStore(path).load()).toEqual({ common: { '--port': '80' } });
  });

  it('carries on when the file can not be written', async () => {
    const blocker = libPath.join(dir, 'file');
    libFs.writeFileSync(blocker, '');
    const store = createFileStore(libPath.join(blocker, 'interactive.json'));
    await expect(store.save?.({ command: 'serve' })).resolves.toBeUndefined();
    expect(libFs.readdirSync(dir)).toEqual(['file']);
  });
});

describe('remembering choices', () => {
  function defineWithChoices(ta: IBuilder) {
    return {
      format: ta.arg('--format', 'Format').choices(['json', 'yaml', 'text']),
      port: ta.arg('--port', 'Port', Number).choices([80, 443]),
      secret: ta.arg('--secret', 'Secret').choices(['a', 'b']).sensitive(),
      temp: ta.arg('--temp', 'Temp').choices(['x', 'y']).transient(),
      seed: ta.command('seed', 'Seed records', {
        ids: ta
          .arg('--ids', 'Seed IDs')
          .choices(['U_BARRY', 'U_NAG', 'SCN_NAG'])
          .multiple({ greedy: true })
          .positional(),
      }),
    };
  }

  it('keeps remembered choices that are still allowed and drops ones that were removed', () => {
    const { schema } = compile({}, defineWithChoices);
    const recalled = recall(schema, {
      command: 'seed',
      common: {
        '--format': 'xml',
        '--port': 443,
        '--temp': 'x',
      },
      commands: {
        seed: {
          '--ids': ['U_BARRY', 'U_REMOVED', 'SCN_NAG', 'U_BARRY'],
        },
      },
    });
    const toObject = (map: ReadonlyMap<IInputSpec, readonly unknown[]> | undefined) =>
      Object.fromEntries(
        [...(map ?? [])].map(([input, values]) => [inputDisplayName(input), values])
      );

    // Removed single choice ('xml') and transient choice ('x') are dropped; valid numeric choice is kept.
    expect(toObject(recalled.common)).toEqual({ '--port': ['443'] });
    // Removed item in list is dropped while preserving order and repeated valid items.
    const seedCommand = schema.commandsByToken.get('seed');
    expect(toObject(seedCommand ? recalled.commands.get(seedCommand) : undefined)).toEqual({
      '--ids': ['U_BARRY', 'SCN_NAG', 'U_BARRY'],
    });
  });

  it('preserves raw tokens on recall for custom converters without double-converting', () => {
    const { schema } = compile({}, ta => ({
      x: ta.arg('--x', 'Shifted number', s => Number(s) + 1).choices([2, 3, 4]),
    }));
    const recalled = recall(schema, { common: { '--x': '1' } });
    const xInput = schema.root.inputs[0];
    expect(xInput ? recalled.common.get(xInput) : undefined).toEqual(['1']);
  });

  it('drops a choice list entirely when none of its remembered values exist anymore', () => {
    const { schema } = compile({}, defineWithChoices);
    const recalled = recall(schema, {
      command: 'seed',
      commands: { seed: { '--ids': ['OLD_1', 'OLD_2'] } },
    });
    const seedCommand = schema.commandsByToken.get('seed');
    expect(seedCommand ? recalled.commands.get(seedCommand)?.size : -1).toBe(0);
  });

  it('saves valid choices and skips sensitive and transient ones', () => {
    const { schema } = compile({}, defineWithChoices);
    const outcome = bindTokens(schema, [
      '--format',
      'yaml',
      '--secret',
      'a',
      '--temp',
      'x',
      'seed',
      'U_BARRY',
      'SCN_NAG',
    ]);
    if (outcome.kind !== 'bound') {
      throw new Error('Expected tokens that bind');
    }
    expect(rememberRun(schema, {}, outcome.binding)).toEqual({
      command: 'seed',
      common: { '--format': 'yaml' },
      commands: { seed: { '--ids': ['U_BARRY', 'SCN_NAG'] } },
    });
  });
});
