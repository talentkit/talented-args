import { TalentedArgsDefinitionError, TalentedArgsUsageError, talentedArgs } from '../src';

function failure(parse: () => unknown): TalentedArgsUsageError {
  try {
    parse();
  } catch (err) {
    if (err instanceof TalentedArgsUsageError) {
      return err;
    }
    throw err;
  }
  throw new Error('Expected the command line to be rejected');
}

describe('parsing', () => {
  describe('of a program without commands', () => {
    const program = talentedArgs({ name: 'Simple' }, ta => ({
      x: {
        y: ta.arg(['-a', '--option1'], 'Option one'),
        z: ta.arg(['-b', '--option2'], 'Option two').default('default value'),
      },
      'other prop': ta.arg(['--option3'], 'Option three', Number),
      verbose: ta.flag(['-v', '--verbose'], 'Verbose'),
      quiet: ta.flag(['-q', '--quiet'], 'Quiet').default(false),
    }));
    const parse = (...tokens: string[]) => program.parse(tokens);

    it('can parse basic options', () => {
      expect(parse('-a', 'value A', '--option2=B', '--option3=123')).toEqual({
        kind: 'parsed',
        command: null,
        args: { 'other prop': 123, quiet: false, x: { y: 'value A', z: 'B' } },
      });
    });

    it('applies defaults, and leaves out what was not given', () => {
      expect(parse()).toEqual({
        kind: 'parsed',
        command: null,
        args: { quiet: false, x: { z: 'default value' } },
      });
    });

    it('understands the usual ways of writing options', () => {
      const expected = { quiet: true, verbose: true, x: { y: 'A', z: 'default value' } };
      expect(parse('-vq', '-a', 'A')).toMatchObject({ args: expected });
      expect(parse('-vqa', 'A')).toMatchObject({ args: expected });
      expect(parse('-vqaA')).toMatchObject({ args: expected });
      expect(parse('--verbose', '--quiet', '--option1', 'A')).toMatchObject({ args: expected });
      expect(parse('--option1=A', '-q', '-v')).toMatchObject({ args: expected });
    });

    it('keeps values that look unusual', () => {
      expect(parse('--option1', '')).toMatchObject({ args: { x: { y: '' } } });
      expect(parse('--option1=')).toMatchObject({ args: { x: { y: '' } } });
      expect(parse('--option1=--verbose')).toMatchObject({ args: { x: { y: '--verbose' } } });
      expect(parse('--option1', 'a=b=c')).toMatchObject({ args: { x: { y: 'a=b=c' } } });
      expect(parse('--option1', '-')).toMatchObject({ args: { x: { y: '-' } } });
      expect(parse('--option1', '-5')).toMatchObject({ args: { x: { y: '-5' } } });
      expect(parse('--option1', '100% ^sure')).toMatchObject({ args: { x: { y: '100% ^sure' } } });
    });

    it('counts presence, not truthiness', () => {
      expect(parse('--option3', '0')).toMatchObject({ args: { 'other prop': 0 } });
      const required = talentedArgs({ name: 'Required' }, ta => ({
        text: ta.arg(['--text'], 'Text').required(),
        count: ta.arg(['--count'], 'Count', Number).required(),
      }));
      expect(required.parse(['--text', '', '--count', '0'])).toMatchObject({
        args: { text: '', count: 0 },
      });
      const error = failure(() => required.parse([]));
      expect(error.issues.map(issue => issue.message)).toEqual([
        'Missing required option "--text"',
        'Missing required option "--count"',
      ]);
      expect(error.code).toBe('missing_required');
      expect(error.option).toBe('--text');
    });

    it('converts numbers strictly', () => {
      for (const [text, value] of [
        ['42', 42],
        ['-42', -42],
        ['+1.5', 1.5],
        ['.5', 0.5],
        ['1e3', 1000],
        ['-1E-2', -0.01],
        ['0x1f', 31],
        ['0b101', 5],
        [' 7 ', 7],
      ] as const) {
        expect(parse(`--option3=${text}`)).toMatchObject({ args: { 'other prop': value } });
      }
      for (const text of [
        '',
        ' ',
        'abc',
        '12px',
        'NaN',
        'Infinity',
        '-Infinity',
        '1,5',
        '1_000',
        '0x',
      ]) {
        const error = failure(() => parse(`--option3=${text}`));
        expect(error.code).toBe('invalid_value');
        expect(error.message).toBe(`Invalid value for "--option3": "${text}" is not a number`);
      }
    });

    it('reports every problem at once', () => {
      const error = failure(() => parse('--bogus', '-x', '--option1', '--verbose=yes', 'stray'));
      expect(error.issues.map(issue => [issue.code, issue.message])).toEqual([
        ['unknown_option', 'Unknown option "--bogus"'],
        ['unknown_option', 'Unknown option "-x"'],
        [
          'missing_value',
          'Option "--option1" needs a value. To give it a value that starts with a dash, write it as "--option1=--verbose=yes"',
        ],
        ['unexpected_argument', 'Unexpected argument "stray"'],
      ]);
      expect(error.status).toBe(400);
      expect(error.name).toBe('UsageError');
    });

    it('rejects a value given to a flag, and a flag given twice', () => {
      expect(failure(() => parse('--verbose=yes')).message).toBe(
        'Option "--verbose" does not take a value'
      );
      expect(failure(() => parse('--interactive=yes')).message).toBe(
        'Option "--interactive" does not take a value'
      );
      expect(failure(() => parse('-v', '--verbose')).message).toBe(
        'Option "--verbose" was given more than once'
      );
      expect(failure(() => parse('-a', '1', '--option1', '2')).code).toBe('duplicate_option');
    });

    it('treats a whole unknown cluster as one unknown option', () => {
      expect(failure(() => parse('-word')).issues).toEqual([
        { code: 'unknown_option', message: 'Unknown option "-word"', option: null, input: null },
      ]);
      // A bare number is also invalid because no positional input is defined.
      expect(failure(() => parse('-1')).message).toBe('Unexpected argument "-1"');
    });

    it('does not change between runs', () => {
      const tokens = ['-a', 'A', '--option3', '3'];
      const first = parse(...tokens);
      expect(parse(...tokens)).toEqual(first);
      expect(parse('--help')).toEqual({ kind: 'help', command: null });
      expect(parse(...tokens)).toEqual(first);
    });
  });

  describe('of a program with commands', () => {
    const define = (missingCommandPolicy?: 'tui' | 'error' | 'none') =>
      talentedArgs({ name: 'Commands', missingCommandPolicy }, ta => {
        const port = ta.arg(['-p', '--port'], 'Port to use', Number);
        return {
          port,
          env: ta.arg(['--env'], 'Environment'),
          webServer: ta.command('serve', 'Start the backend server', {
            port: port.required(),
            host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
          }),
          count: ta.command('count', 'Count things', {
            amount: ta.arg(['--amount'], 'Amount', Number).positional().default(1),
            names: ta.arg(['--name'], 'Names').multiple(),
          }),
          seed: ta.command('seed', 'Seed things', {
            ids: ta.arg(['--ids'], 'Ids').multiple({ greedy: true }).positional(),
            numbers: ta.arg(['--numbers'], 'Numbers', Number).multiple({ greedy: true }),
            stdout: ta.flag(['--stdout'], 'Write to stdout'),
          }),
          paint: ta.command('paint', 'Paint things', {
            color: ta.flag(['--color'], 'Use color').negatable().default(true),
            defer: ta.flag(['--defer'], 'Defer').negatable(),
            noDefer: ta.flag(['--no-defer'], 'Exact name that looks like a negation'),
          }),
        };
      });
    const program = define();
    const parse = (...tokens: string[]) => program.parse(tokens);

    it('fans one input out to every spot it was placed in', () => {
      expect(parse('serve', '--port', '8080')).toEqual({
        kind: 'parsed',
        command: 'serve',
        args: { port: 8080, webServer: { port: 8080, host: 'localhost' } },
      });
    });

    it('applies required and default only to the command that was picked', () => {
      expect(failure(() => parse('serve')).message).toBe('Missing required option "--port"');
      // Only serve requires the shared port input.
      expect(parse('count')).toEqual({
        kind: 'parsed',
        command: 'count',
        args: { count: { amount: 1 } },
      });
      expect(parse('seed')).toEqual({ kind: 'parsed', command: 'seed', args: { seed: {} } });
    });

    it('takes common options before and after the command', () => {
      const expected = { port: 80, env: 'dev', webServer: { port: 80, host: 'h' } };
      expect(parse('--env', 'dev', '-p', '80', 'serve', '--host', 'h')).toMatchObject({
        args: expected,
      });
      expect(parse('serve', '--host', 'h', '--env', 'dev', '-p', '80')).toMatchObject({
        args: expected,
      });
      expect(parse('--env=dev', 'serve', '-p80', '--host=h')).toMatchObject({ args: expected });
    });

    it('does not take a value for a command', () => {
      expect(parse('--env', 'serve', 'count')).toMatchObject({
        command: 'count',
        args: { env: 'serve' },
      });
      expect(parse('count', '--name', 'serve')).toMatchObject({
        command: 'count',
        args: { count: { names: ['serve'] } },
      });
    });

    it('wants options of a command after the command', () => {
      expect(failure(() => parse('--host', 'h', 'serve', '-p', '1')).message).toBe(
        'Unknown option "--host". It comes with the command "serve", which has to be given before it'
      );
      expect(failure(() => parse('--amount=2', 'count')).message).toBe(
        'Option "--amount" comes with the command "count", and has to be given after it'
      );
      expect(failure(() => parse('--stdout', 'seed')).code).toBe('unknown_option');
      expect(failure(() => parse('--bogus', 'x', 'count')).message).toBe(
        'Unknown option "--bogus"'
      );
      expect(failure(() => parse('2', 'count')).message).toBe(
        'Unknown command "2". Available commands are "serve", "count", "seed" and "paint"'
      );
    });

    it('rejects unknown commands, with the list of the known ones', () => {
      const error = failure(() => parse('deploy', '--port', '1'));
      expect(error.code).toBe('unknown_command');
      expect(error.message).toBe(
        'Unknown command "deploy". Available commands are "serve", "count", "seed" and "paint"'
      );
    });

    it('binds bare negative numbers as values', () => {
      expect(parse('count', '-1')).toMatchObject({ args: { count: { amount: -1 } } });
      expect(parse('count', '-1.5')).toMatchObject({ args: { count: { amount: -1.5 } } });
      expect(parse('count', '-1e3')).toMatchObject({ args: { count: { amount: -1000 } } });
      expect(parse('count', '--amount', '-2')).toMatchObject({ args: { count: { amount: -2 } } });
      expect(parse('count', '--amount=-2')).toMatchObject({ args: { count: { amount: -2 } } });
      expect(parse('seed', '--numbers', '-1', '-2.5', '3')).toMatchObject({
        args: { seed: { numbers: [-1, -2.5, 3] } },
      });
      // An unrecognized dash-prefixed word is still an unknown option.
      expect(failure(() => parse('count', '-word')).message).toBe('Unknown option "-word"');
      expect(failure(() => parse('count', '-1x')).message).toBe('Unknown option "-1x"');
    });

    it('reads a number as a number, whatever aliases exist', () => {
      const program = talentedArgs({ name: 'Dots' }, ta => ({
        n: ta.arg(['--n'], 'Number', Number).positional(),
        dot: ta.flag(['-.'], 'A flag with an unusual alias'),
      }));
      expect(program.parse(['-.5'])).toEqual({ kind: 'parsed', command: null, args: { n: -0.5 } });
      expect(program.parse(['-.'])).toEqual({ kind: 'parsed', command: null, args: { dot: true } });
    });

    it('takes one bare value for a single arg', () => {
      expect(parse('count', '5')).toMatchObject({ args: { count: { amount: 5 } } });
      expect(failure(() => parse('count', '5', '6')).message).toBe(
        'Unexpected argument "6". "--amount" takes a single value'
      );
      expect(failure(() => parse('count', '--amount', '5', '6')).message).toBe(
        'Unexpected argument "6". "--amount" takes a single value'
      );
      expect(failure(() => parse('count', '5', '--amount', '6')).message).toBe(
        'Option "--amount" was given more than once'
      );
    });

    it('keeps lists in the order they were given', () => {
      expect(parse('count', '--name', 'b', '--name', 'a', '--name=c')).toMatchObject({
        args: { count: { names: ['b', 'a', 'c'] } },
      });
      // A non-greedy list does not consume additional bare values.
      expect(parse('count', '--name', 'a', '7')).toMatchObject({
        args: { count: { names: ['a'], amount: 7 } },
      });
    });

    it('lets greedy lists take values until the next option', () => {
      expect(parse('seed', '--ids', 'a', 'b', 'c', '--stdout')).toMatchObject({
        args: { seed: { ids: ['a', 'b', 'c'], stdout: true } },
      });
      expect(parse('seed', 'a', '--stdout', 'b')).toMatchObject({
        args: { seed: { ids: ['a', 'b'], stdout: true } },
      });
      expect(parse('seed', '--numbers', '1', '2', '--ids', 'x', 'y')).toMatchObject({
        args: { seed: { numbers: [1, 2], ids: ['x', 'y'] } },
      });
      // After an option ends the greedy list, bare values belong to the positional input.
      expect(parse('seed', '--numbers', '1', '--stdout', 'x')).toMatchObject({
        args: { seed: { numbers: [1], ids: ['x'], stdout: true } },
      });
      expect(failure(() => parse('seed', '--numbers', '1', 'two')).message).toBe(
        'Invalid value for "--numbers": "two" is not a number'
      );
    });

    it('takes everything after "--" as values', () => {
      expect(parse('seed', '--', '--stdout', '-x', 'serve')).toMatchObject({
        args: { seed: { ids: ['--stdout', '-x', 'serve'] } },
      });
      expect(parse('seed', '--numbers', '1', '--', '2')).toMatchObject({
        args: { seed: { numbers: [1], ids: ['2'] } },
      });
      // A command token after -- is a positional value and cannot select a command.
      expect(failure(() => parse('--', 'serve')).message).toBe('Unexpected argument "serve"');
    });

    it('negates only the flags that asked for it', () => {
      expect(parse('paint')).toMatchObject({ args: { paint: { color: true } } });
      expect(parse('paint', '--no-color')).toMatchObject({ args: { paint: { color: false } } });
      expect(parse('paint', '--color')).toMatchObject({ args: { paint: { color: true } } });
      expect(failure(() => parse('paint', '--color', '--no-color')).message).toBe(
        'Option "--color" was given more than once'
      );
      // An explicit option name takes precedence over another flag's generated negation.
      expect(parse('paint', '--no-defer')).toMatchObject({
        args: { paint: { color: true, noDefer: true } },
      });
      expect(parse('paint', '--defer')).toMatchObject({ args: { paint: { defer: true } } });
      expect(failure(() => parse('seed', '--no-stdout')).message).toBe(
        'Unknown option "--no-stdout"'
      );
    });

    it('asks for a command when there is nothing to run by default', () => {
      expect(parse()).toEqual({ kind: 'needs-command' });
      expect(parse('--env', 'dev')).toEqual({ kind: 'needs-command' });
      expect(failure(() => parse('--host')).message).toBe('Unknown option "--host"');
      expect(failure(() => parse('--host', 'h')).message).toBe(
        'Unknown option "--host". It comes with the command "serve", which has to be given before it'
      );
    });

    it('leaves a missing command to the screen or to an error, unless told otherwise', () => {
      for (const mode of [undefined, 'tui', 'error'] as const) {
        const asking = define(mode);
        expect(asking.parse([])).toEqual({ kind: 'needs-command' });
        expect(asking.parse(['--env', 'dev'])).toEqual({ kind: 'needs-command' });
        expect(asking.parse(['count'])).toMatchObject({ kind: 'parsed', command: 'count' });
      }
    });

    it('tells which command was picked, wherever a meta spot was placed', () => {
      const telling = (missingCommandPolicy?: 'none') =>
        talentedArgs({ name: 'Tells', missingCommandPolicy }, ta => ({
          meta: ta.meta(),
          env: ta.arg(['--env'], 'Environment'),
          about: { run: ta.meta() },
          webServer: ta.command('serve', 'Start the backend server', {
            port: ta.arg(['-p', '--port'], 'Port to use', Number),
            own: ta.meta(),
          }),
          count: ta.command('count', 'Count things'),
        }));

      const served = { command: 'serve', interactive: false };
      expect(telling().parse(['serve', '-p', '80', '--env', 'dev'])).toEqual({
        kind: 'parsed',
        command: 'serve',
        args: {
          meta: served,
          env: 'dev',
          about: { run: served },
          webServer: { port: 80, own: served },
        },
      });
      expect(telling().parse(['count'])).toMatchObject({
        args: { meta: { command: 'count', interactive: false }, count: {} },
      });

      // Metadata adds no command line option and consumes no tokens.
      expect(failure(() => telling().parse(['serve', '--meta'])).message).toBe(
        'Unknown option "--meta"'
      );
      expect(telling().parse([])).toEqual({ kind: 'needs-command' });

      // A null metadata command lets application code detect a run without a command.
      const alone = { command: null, interactive: false };
      expect(telling('none').parse(['--env', 'dev'])).toEqual({
        kind: 'parsed',
        command: null,
        args: { meta: alone, env: 'dev', about: { run: alone } },
      });
    });

    it('gives each meta spot an object of its own', () => {
      const program = talentedArgs({ name: 'Own' }, ta => {
        const meta = ta.meta();
        return { first: meta, second: meta };
      });
      const parsed = program.parse([]);
      if (parsed.kind !== 'parsed') {
        throw new Error('Expected a parsed result');
      }
      // Programs with no commands report null command metadata.
      expect(parsed.args).toEqual({
        first: { command: null, interactive: false },
        second: { command: null, interactive: false },
      });
      expect(parsed.args.first).not.toBe(parsed.args.second);
    });

    it('notices when the command can not be told from a value', () => {
      // --ids belongs to seed and may consume seed as a value if placed before the command.
      expect(failure(() => parse('--ids', 'seed')).message).toBe(
        `Can't tell if "seed" is the command or a value of the option before it. Put the command first`
      );
      expect(parse('seed', '--ids', 'seed')).toMatchObject({ args: { seed: { ids: ['seed'] } } });
    });

    it('runs without a command, when told that is fine', () => {
      const rootByDefault = define('none');
      expect(rootByDefault.parse([])).toEqual({ kind: 'parsed', command: null, args: {} });
      expect(rootByDefault.parse(['--port', '1'])).toEqual({
        kind: 'parsed',
        command: null,
        args: { port: 1 },
      });
      expect(rootByDefault.parse(['serve', '--port', '1'])).toMatchObject({ command: 'serve' });
      expect(failure(() => rootByDefault.parse(['deploy'])).code).toBe('unknown_command');
    });

    it('reads a value written right next to a short option as a value, whatever letters are in it', () => {
      // An h inside an attached option value must not trigger help.
      expect(parse('serve', '-p8080', '--host=h')).toMatchObject({
        kind: 'parsed',
        command: 'serve',
      });
      const program = talentedArgs({ name: 'Short' }, ta => ({
        verbose: ta.flag(['-v', '--verbose'], 'Verbose'),
        serve: ta.command('serve', 'Serve', { host: ta.arg(['-H', '--host'], 'Host') }),
      }));
      expect(program.parse(['serve', '-Hhost'])).toEqual({
        kind: 'parsed',
        command: 'serve',
        args: { serve: { host: 'host' } },
      });
      expect(program.parse(['serve', '-vHhelp-me'])).toMatchObject({
        args: { verbose: true, serve: { host: 'help-me' } },
      });
      // A known short flag cluster can end with the help alias.
      expect(program.parse(['serve', '-vh'])).toEqual({ kind: 'help', command: 'serve' });
      // Letters inside an unknown option must not trigger help.
      expect(failure(() => program.parse(['serve', '-xh'])).message).toBe('Unknown option "-xh"');
      expect(failure(() => program.parse(['-Hhost', 'serve'])).code).toBe('unknown_option');
    });

    it('lets help win over everything else', () => {
      expect(parse('--help')).toEqual({ kind: 'help', command: null });
      expect(parse('-h')).toEqual({ kind: 'help', command: null });
      expect(parse('serve', '--help')).toEqual({ kind: 'help', command: 'serve' });
      expect(parse('--help', 'serve')).toEqual({ kind: 'help', command: 'serve' });
      // Help takes precedence over missing required arguments and other usage errors.
      expect(parse('serve', '--bogus', '--port', 'abc', '-h')).toEqual({
        kind: 'help',
        command: 'serve',
      });
      expect(parse('deploy', '--help')).toEqual({ kind: 'help', command: null });
      // After --, the help spelling is a positional value.
      expect(parse('seed', '--', '--help')).toMatchObject({
        kind: 'parsed',
        args: { seed: { ids: ['--help'] } },
      });
    });

    it('reports a request for the interactive mode', () => {
      expect(parse('--interactive')).toEqual({ kind: 'interactive', command: null });
      expect(parse('serve', '--interactive')).toEqual({ kind: 'interactive', command: 'serve' });
      // Defer conversion and required checks so the editor can correct invalid or missing values.
      expect(parse('serve', '--port', 'abc', '--interactive')).toEqual({
        kind: 'interactive',
        command: 'serve',
      });
      // --no-interactive wins regardless of argument order.
      expect(parse('--interactive', '--no-interactive')).toEqual({ kind: 'needs-command' });
      expect(parse('--no-interactive', '--interactive', 'count')).toMatchObject({ kind: 'parsed' });
      expect(parse('count', '--no-interactive')).toMatchObject({
        kind: 'parsed',
        command: 'count',
      });
      // An interactive request does not bypass command line syntax errors.
      expect(failure(() => parse('serve', '--bogus', '--interactive')).code).toBe('unknown_option');
    });
  });

  describe('of converted values', () => {
    it('passes the message of a rejected value on', () => {
      const program = talentedArgs({ name: 'Convert' }, ta => ({
        level: ta.arg(['--level'], 'Level', value => {
          if (!['low', 'high'].includes(value)) {
            throw new Error(`pick "low" or "high"`);
          }
          return value;
        }),
        ratio: ta.arg(['--ratio'], 'Ratio', value => Number.parseFloat(value)),
        text: ta.arg(['--text'], 'Text', () => {
          throw 'just a string';
        }),
        secret: ta.arg(['--secret'], 'Secret', Number).sensitive(),
      }));
      expect(program.parse(['--level', 'low'])).toMatchObject({ args: { level: 'low' } });
      expect(failure(() => program.parse(['--level', 'mid'])).message).toBe(
        'Invalid value for "--level": pick "low" or "high"'
      );
      expect(failure(() => program.parse(['--ratio', 'abc'])).message).toBe(
        'Invalid value for "--ratio": "abc" is not a number'
      );
      expect(failure(() => program.parse(['--text', 'x'])).message).toBe(
        'Invalid value for "--text": just a string'
      );
      // Pass explicit empty strings to the converter for validation.
      expect(failure(() => program.parse(['--level', ''])).code).toBe('invalid_value');
      // Do not include sensitive input values in diagnostics.
      expect(failure(() => program.parse(['--secret', 'hunter2'])).message).not.toContain(
        'hunter2'
      );
    });

    it('never repeats a sensitive value, in any of the messages', () => {
      const program = talentedArgs({ name: 'Secrets' }, ta => ({
        key: ta.arg(['--live-key'], 'Key').sensitive().positional(),
        pin: ta.arg(['--pin'], 'Pin', Number).sensitive(),
        code: ta
          .arg(['--code'], 'Code', (value): string => {
            throw new Error(`"${value}" is not a code`);
          })
          .sensitive(),
      }));
      for (const tokens of [
        ['--live-key', '-secret-example'],
        ['secret-one', 'secret-two'],
        ['--live-key', 'secret-one', 'secret-two'],
        ['--live-key', 'secret-one', '--live-key', 'secret-two'],
        ['--pin', 'secret-pin'],
        ['--code', 'secret-code'],
      ]) {
        const error = failure(() => program.parse(tokens));
        expect(error.message).not.toMatch(/secret/);
      }
      expect(failure(() => program.parse(['--live-key', '-secret-example'])).message).toBe(
        'Option "--live-key" needs a value. To give it a value that starts with a dash, write it as "--live-key=<value>"'
      );
    });

    it('refuses converters that answer with a promise', () => {
      const untyped = talentedArgs as unknown as (
        options: object,
        define: (ta: { arg(...args: unknown[]): unknown }) => object
      ) => { parse(tokens: string[]): unknown };
      const program = untyped({ name: 'Async' }, ta => ({
        port: ta.arg(['--port'], 'Port', async (value: string) => {
          if (Number(value) < 1) {
            throw new Error('invalid port');
          }
          return Number(value);
        }),
      }));
      // Promise-returning converters are definition errors; their rejected promises must be handled.
      expect(() => program.parse(['--port', '-1'])).toThrow(
        /converter of --port returned a promise. Converters have to return the value right away/
      );
      expect(() => program.parse(['--port', '80'])).toThrow(TalentedArgsDefinitionError);
      expect(program.parse([])).toMatchObject({ kind: 'parsed', args: {} });
    });

    it('does not convert the defaults, and does not share them between results', () => {
      const convert = jest.fn((value: string) => value.toUpperCase());
      const program = talentedArgs({ name: 'Defaults' }, ta => ({
        name: ta.arg(['--name'], 'Name', convert).default('as given'),
        tags: ta.arg(['--tag'], 'Tags').multiple().default(['a']),
      }));
      const first = program.parse([]);
      const second = program.parse([]);
      if (first.kind !== 'parsed' || second.kind !== 'parsed') {
        throw new Error('Expected parsed results');
      }
      expect(first.args).toEqual({ name: 'as given', tags: ['a'] });
      expect(convert).not.toHaveBeenCalled();

      first.args.tags.push('changed');
      expect(second.args.tags).toEqual(['a']);
      expect(program.parse([])).toMatchObject({ args: { tags: ['a'] } });
      expect(program.parse(['--name', 'x'])).toMatchObject({ args: { name: 'X' } });
    });

    it('requires at least one value of a required list', () => {
      const program = talentedArgs({ name: 'Lists' }, ta => ({
        ids: ta.arg(['--id'], 'Ids', Number).multiple().required(),
      }));
      expect(failure(() => program.parse([])).message).toBe('Missing required option "--id"');
      expect(program.parse(['--id', '1', '--id', '2'])).toMatchObject({ args: { ids: [1, 2] } });
    });

    it('handles option names that exist on every object', () => {
      const program = talentedArgs({ name: 'Names' }, ta => ({
        ctor: ta.arg(['--constructor'], 'Constructor'),
        str: ta.flag(['--toString'], 'To string'),
        has: ta.arg(['--hasOwnProperty'], 'Has own property'),
      }));
      expect(program.parse([])).toEqual({ kind: 'parsed', command: null, args: {} });
      expect(program.parse(['--constructor', 'x', '--toString'])).toMatchObject({
        args: { ctor: 'x', str: true },
      });
      expect(failure(() => program.parse(['--valueOf'])).message).toBe(
        'Unknown option "--valueOf"'
      );
    });
  });
});

describe('rest of the command line', () => {
  const program = talentedArgs({ name: 'Wrapper', missingCommandPolicy: 'none' }, ta => ({
    port: ta.arg(['-p', '--port'], 'Port to use', Number),
    verbose: ta.flag(['-v', '--verbose'], 'Verbose'),
    ssh: ta.command('ssh', 'Run through ssh', {
      args: ta.rest('--ssh-args', 'Arguments for ssh').required(),
    }),
    exec: ta.command('exec', 'Run something', {
      command: ta.rest('--command', 'What to run'),
    }),
    status: ta.command('status', 'Show status'),
  }));
  const parse = (...tokens: string[]) => program.parse(tokens);

  it('passes everything after the command on, even what looks like its options', () => {
    expect(parse('--port', '80', 'ssh', '-p', '2222', '-v', 'user@host')).toEqual({
      kind: 'parsed',
      command: 'ssh',
      args: { port: 80, ssh: { args: ['-p', '2222', '-v', 'user@host'] } },
    });
    expect(parse('exec', '--', 'echo', '--', '--help', 'ssh')).toMatchObject({
      args: { exec: { command: ['--', 'echo', '--', '--help', 'ssh'] } },
    });
  });

  it('shows the command help for a help option right after the command', () => {
    expect(parse('ssh', '--help')).toEqual({ kind: 'help', command: 'ssh' });
    expect(parse('-v', 'ssh', '-h')).toEqual({ kind: 'help', command: 'ssh' });
    expect(parse('-h', 'ssh', 'host')).toEqual({ kind: 'help', command: 'ssh' });
    expect(parse('ssh', 'host', '--help')).toMatchObject({
      args: { ssh: { args: ['host', '--help'] } },
    });
  });

  it('still checks the options that come before the command', () => {
    expect(failure(() => parse('--nope', 'ssh', 'host')).message).toBe('Unknown option "--nope"');
    expect(failure(() => parse('--ssh-args', 'x', 'ssh', 'host')).message).toBe(
      'Unknown option "--ssh-args"'
    );
  });

  it('says what is missing when nothing comes after the command', () => {
    expect(failure(() => parse('ssh')).message).toBe('Missing "ssh-args", given after the command');
    expect(parse('exec')).toEqual({ kind: 'parsed', command: 'exec', args: { exec: {} } });
  });

  it('leaves other commands alone', () => {
    expect(failure(() => parse('status', 'x')).message).toBe('Unexpected argument "x"');
  });

  it('only works in a command that has no options of its own', () => {
    expect(() => talentedArgs({}, ta => ({ rest: ta.rest('--rest', 'Rest') }))).toThrow(
      /is a ta.rest\(\), which takes what comes after a command name/
    );
    expect(() =>
      talentedArgs({}, ta => ({
        run: ta.command('run', 'Run', {
          rest: ta.rest('--rest', 'Rest'),
          dry: ta.flag('--dry', 'Dry run'),
        }),
      }))
    ).toThrow(
      /command "run" takes everything after its name with ta.rest\(\), so it can't have options of its own: "--dry"/
    );
    expect(() =>
      talentedArgs({}, ta => {
        const shared = ta.arg('--port', 'Port', Number);
        return {
          shared,
          run: ta.command('run', 'Run', {
            shared: shared.default(1),
            rest: ta.rest('--rest', 'Rest'),
          }),
        };
      })
    ).not.toThrow();
  });
});

describe('options with a preset', () => {
  const program = talentedArgs({ name: 'Preset', missingCommandPolicy: 'none' }, ta => ({
    fake: ta.arg(['-f', '--fake'], 'Fake mode').preset('basic'),
    level: ta.arg('--level', 'Level', Number).preset('3'),
    verbose: ta.flag(['-v', '--verbose'], 'Verbose'),
    ssh: ta.command('ssh', 'Run through ssh', {
      args: ta.rest('--ssh-args', 'Arguments for ssh'),
    }),
    run: ta.command('run', 'Run', {
      name: ta.arg('--name', 'Name').positional(),
    }),
  }));
  const parse = (...tokens: string[]) => program.parse(tokens);

  it('takes the preset when the option is given alone', () => {
    expect(parse('--fake')).toEqual({ kind: 'parsed', command: null, args: { fake: 'basic' } });
    expect(parse('--fake', '--verbose')).toMatchObject({ args: { fake: 'basic', verbose: true } });
    expect(parse('-f', '-v')).toMatchObject({ args: { fake: 'basic', verbose: true } });
    expect(parse('-vf')).toMatchObject({ args: { fake: 'basic', verbose: true } });
  });

  it('converts the preset like a typed value', () => {
    expect(parse('--level')).toMatchObject({ args: { level: 3 } });
    expect(parse('--level', '-2')).toMatchObject({ args: { level: -2 } });
  });

  it('takes a value that follows it, or one given with =', () => {
    expect(parse('--fake', 'busy')).toMatchObject({ args: { fake: 'busy' } });
    expect(parse('--fake=busy')).toMatchObject({ args: { fake: 'busy' } });
    expect(parse('--fake=')).toMatchObject({ args: { fake: '' } });
    expect(parse('-vf', 'busy')).toMatchObject({ args: { fake: 'busy', verbose: true } });
    expect(parse('--fake=--odd')).toMatchObject({ args: { fake: '--odd' } });
  });

  it('leaves a command name that follows it to be the command', () => {
    expect(parse('--fake', 'ssh', 'host')).toEqual({
      kind: 'parsed',
      command: 'ssh',
      args: { fake: 'basic', ssh: { args: ['host'] } },
    });
    expect(parse('run', '--fake', 'name')).toEqual({
      kind: 'parsed',
      command: 'run',
      args: { fake: 'name', run: {} },
    });
    expect(parse('run', '--fake', '--', 'name')).toEqual({
      kind: 'parsed',
      command: 'run',
      args: { fake: 'basic', run: { name: 'name' } },
    });
  });

  it('is still given only once', () => {
    expect(failure(() => parse('--fake', '--fake')).message).toBe(
      'Option "--fake" was given more than once'
    );
  });

  it('can not take multiple values', () => {
    expect(() =>
      talentedArgs({}, ta => ({ tags: ta.arg('--tag', 'Tag').preset('x').multiple() }))
    ).toThrow(/--tag has a preset, so it can't take multiple values/);
  });
});

describe('options with choices', () => {
  const seedChoices = [
    { value: 'User', group: 'Categories', description: 'All User seeds' },
    { value: 'Scenario', group: 'Categories', description: 'All Scenario seeds' },
    { value: 'Post', group: 'Categories', description: 'All Post seeds' },
    { value: 'U_BARRY', group: 'User', description: 'Barry user account' },
    { value: 'U_NAG', group: 'User', description: 'Nagging user account' },
    { value: 'U_ADMIN', group: 'User', description: 'Admin user account' },
    { value: 'SCN_NAG', group: 'Scenario', description: 'Nagging scenario' },
    { value: 'SCN_BASIC', group: 'Scenario', description: 'Basic scenario' },
    { value: 'SCN_TEAM', group: 'Scenario', description: 'Team scenario' },
    { value: 'P_DRAFT', group: 'Post', description: 'Draft post' },
    { value: 'P_PUBLISHED', group: 'Post', description: 'Published post' },
    { value: 'P_SCHEDULED', group: 'Post', description: 'Scheduled post' },
  ];

  const program = talentedArgs({ name: 'Seeder', missingCommandPolicy: 'none' }, ta => ({
    format: ta
      .arg(['-f', '--format'], 'Output format')
      .choices(['json', 'yaml', 'text'])
      .default('json'),
    only: ta.arg('--only', 'Single allowed value').choices(['one']),
    port: ta.arg('--port', 'Port', Number).choices([80, 443, 8080]).preset('80'),
    env: ta
      .arg('--env', 'Environment', value => value.trim().toLowerCase())
      .choices(['dev', 'staging', 'prod']),
    secret: ta.arg('--secret', 'Secret key name').choices(['k1', 'k2', 'k3']).sensitive(),
    seed: ta.command('seed', 'Seed records', {
      idsOrCategories: ta
        .arg('--idsOrCategories', 'List of ID-s or categories to seed.')
        .choices(seedChoices)
        .multiple({ greedy: true })
        .positional(),
    }),
  }));
  const parse = (...tokens: string[]) => program.parse(tokens);

  it('accepts allowed values for strings, numbers, custom converters, presets, and positional lists', () => {
    expect(parse('--format', 'yaml', '--port', '--env', ' PROD ')).toEqual({
      kind: 'parsed',
      command: null,
      args: { format: 'yaml', port: 80, env: 'prod' },
    });
    expect(parse('--port', '0x50')).toMatchObject({ args: { port: 80 } });
    expect(parse('seed', 'User', 'SCN_NAG', 'U_BARRY')).toEqual({
      kind: 'parsed',
      command: 'seed',
      args: { format: 'json', seed: { idsOrCategories: ['User', 'SCN_NAG', 'U_BARRY'] } },
    });
    expect(parse('seed', '--idsOrCategories', 'U_BARRY', 'P_DRAFT')).toEqual({
      kind: 'parsed',
      command: 'seed',
      args: { format: 'json', seed: { idsOrCategories: ['U_BARRY', 'P_DRAFT'] } },
    });
  });

  it('lists all allowed values in usage errors when the choice list is short', () => {
    const err = failure(() => parse('--format', 'xml'));
    expect(err.code).toBe('invalid_value');
    expect(err.option).toBe('--format');
    expect(err.message).toBe(
      'Invalid value for "--format": "xml" is not allowed. Must be one of "json", "yaml" or "text"'
    );

    expect(failure(() => parse('--only', 'two')).message).toBe(
      'Invalid value for "--only": "two" is not allowed. Must be "one"'
    );
    expect(failure(() => parse('--port', '9000')).message).toBe(
      'Invalid value for "--port": "9000" is not allowed. Must be one of "80", "443" or "8080"'
    );
    expect(failure(() => parse('--port', 'abc')).message).toBe(
      'Invalid value for "--port": "abc" is not allowed. Must be one of "80", "443" or "8080"'
    );
  });

  it('suggests closest matches when the choice list is long', () => {
    // Case mismatch
    expect(failure(() => parse('seed', 'u_barry')).message).toBe(
      'Invalid value for "--idsOrCategories": "u_barry" is not allowed. Did you mean "U_BARRY"?'
    );
    // Typo (missing letter / transposition)
    expect(failure(() => parse('seed', 'U_BARY')).message).toBe(
      'Invalid value for "--idsOrCategories": "U_BARY" is not allowed. Did you mean "U_BARRY"?'
    );
    expect(failure(() => parse('seed', 'U_BRARY')).message).toBe(
      'Invalid value for "--idsOrCategories": "U_BRARY" is not allowed. Did you mean "U_BARRY"?'
    );
    // Substring match
    expect(failure(() => parse('seed', 'NAG')).message).toBe(
      'Invalid value for "--idsOrCategories": "NAG" is not allowed. Did you mean "U_NAG" or "SCN_NAG"?'
    );
    // Unrelated value falls back to the count instead of guessing wildly
    expect(failure(() => parse('seed', 'zzzzzzzz')).message).toBe(
      'Invalid value for "--idsOrCategories": "zzzzzzzz" is not allowed (choose from 12 allowed values)'
    );
  });

  it('does not echo a sensitive invalid value in errors', () => {
    const err = failure(() => parse('--secret', 'topsecret'));
    expect(err.message).not.toContain('topsecret');
    expect(err.message).toBe(
      'Invalid value for "--secret": the value is not allowed. Must be one of "k1", "k2" or "k3"'
    );
  });
});
