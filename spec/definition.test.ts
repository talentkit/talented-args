import { talentedArgs } from '../src';
import { getArgState } from '../src/descriptors';
import { DefinitionError } from '../src/errors';
import { compile } from './test_tools';

const OPTIONS = { name: 'Definition' };

describe('arg descriptors', () => {
  it('are immutable, every change makes a new one', () => {
    compile(OPTIONS, ta => {
      const port = ta.arg(['-p', '--port'], 'Port to use', Number);
      const required = port.required();
      const defaulted = port.default(80);

      expect(Object.isFrozen(port)).toBe(true);
      expect(getArgState(port)).toMatchObject({ presence: 'optional', defaultValue: undefined });
      expect(getArgState(required)).toMatchObject({ presence: 'required' });
      expect(getArgState(defaulted)).toMatchObject({ presence: 'defaulted', defaultValue: 80 });

      // Requirements and defaults vary by result property while the descriptors share one input.
      expect(getArgState(required)?.input).toBe(getArgState(port)?.input);
      expect(getArgState(defaulted)?.input).toBe(getArgState(port)?.input);
      expect(Object.isFrozen(getArgState(port)?.input)).toBe(true);

      // Changing input settings creates a distinct input definition.
      expect(getArgState(port.positional())?.input).not.toBe(getArgState(port)?.input);
      expect(getArgState(port.label('PORT'))?.input).toMatchObject({ label: 'PORT' });
      expect(getArgState(port)?.input).toMatchObject({ label: null, positional: false });
      return { port };
    });
  });

  it('understand the built-in converters', () => {
    compile(OPTIONS, ta => {
      expect(getArgState(ta.arg(['--a'], 'A'))?.input.valueType).toBe('string');
      expect(getArgState(ta.arg(['--b'], 'B', String))?.input.valueType).toBe('string');
      expect(getArgState(ta.arg(['--c'], 'C', Number))?.input.valueType).toBe('number');
      expect(getArgState(ta.arg(['--d'], 'D', value => value))?.input.valueType).toBe('custom');
      return {};
    });
  });

  it('point at ta.flag() when Boolean is used as a converter', () => {
    expect(() =>
      compile(OPTIONS, ta => ({ verbose: ta.arg(['--verbose'], 'Verbose', Boolean) }))
    ).toThrow(/Use ta\.flag\(\) to define a switch/);
  });

  it.each([
    ['port', /invalid arg name "port"/],
    ['-port', /invalid arg name "-port"/],
    ['---port', /invalid arg name "---port"/],
    ['--', /invalid arg name "--"/],
    ['--po rt', /invalid arg name "--po rt"/],
    ['--port=1', /invalid arg name "--port=1"/],
    ['-1', /invalid arg name "-1"/],
    ['--help', /"--help" is reserved/],
    ['-h', /"-h" is reserved/],
    ['--interactive', /"--interactive" is reserved/],
    ['--no-interactive', /"--no-interactive" is reserved/],
  ])('reject the name %s', (name, message) => {
    expect(() =>
      compile(OPTIONS, ta => ({ x: ta.arg([name as `-${string}`], 'Something') }))
    ).toThrow(message);
  });

  it('reject malformed definitions with a clear reason', () => {
    const failing: [() => unknown, RegExp][] = [
      [() => compile(OPTIONS, ta => ({ x: ta.arg(['--x', '--x'], 'X') })), /"--x" is listed twice/],
      [() => compile(OPTIONS, ta => ({ x: ta.arg(['-x', '-x'], 'X') })), /"-x" is listed twice/],
      [
        () => compile(OPTIONS, ta => ({ x: ta.arg(['--x'], 42 as unknown as string) })),
        /description of --x must be a string/,
      ],
      [
        () =>
          compile(OPTIONS, ta => ({ x: ta.arg(['--x'], 'X', 'nope' as unknown as () => string) })),
        /converter must be a function/,
      ],
      [
        () => compile(OPTIONS, ta => ({ x: ta.arg(['--x'], 'X').label('') })),
        /label must be a non-empty string/,
      ],
      [
        () => compile(OPTIONS, ta => ({ x: ta.flag(['-x'], 'X').negatable() })),
        /needs a long name/,
      ],
      [() => compile(OPTIONS, ta => ({ x: ta.command('', 'X') })), /invalid command name ""/],
      [() => compile(OPTIONS, ta => ({ x: ta.command('--x', 'X') })), /invalid command name "--x"/],
      [() => compile(OPTIONS, ta => ({ x: ta.command('a b', 'X') })), /invalid command name "a b"/],
      [
        () => compile(OPTIONS, ta => ({ x: ta.command('x', { summary: 1 as unknown as string }) })),
        /description of command "x" must be a string/,
      ],
    ];
    for (const [define, message] of failing) {
      expect(define).toThrow(DefinitionError);
      expect(define).toThrow(message);
    }
  });
});

describe('program definition', () => {
  it('rejects the options of the old API, and says what replaced them', () => {
    const define = (options: object) => () => compile(options, () => ({}));
    expect(define({ title: 'Old' })).toThrow(
      /"title" is no longer supported: it was renamed to "name"/
    );
    expect(define({ defs: [] })).toThrow(/"defs" is no longer supported/);
    expect(define({ commands: {} })).toThrow(/"commands" is no longer supported/);
    for (const option of ['allowNoCommand', 'allowRoot']) {
      expect(define({ [option]: true })).toThrow(
        new RegExp(`"${option}" is no longer supported: use "missingCommandPolicy: 'none'"`)
      );
    }
    expect(define({ defaultCommand: 'serve' })).toThrow(
      /"defaultCommand" is no longer supported: use "missingCommandPolicy: 'none'", and run what you want/
    );
    expect(define({ logo_path: 'logo.txt' })).toThrow(/it was renamed to "logoPath"/);
    expect(define({ nmae: 'Typo' })).toThrow(/unknown option "nmae"/);
    expect(define({ name: 42 })).toThrow(/option "name" must be a string/);
    expect(define({ styles: { banner_logo: 'pink' } })).toThrow(
      /invalid value for a console color style "banner_logo": "pink"/
    );
    expect(define({ styles: { nope: 'red' } })).toThrow(/unknown style "nope"/);
  });

  it.each([null, 42, true, [], {}])('rejects a logo that is not text: %p', logo => {
    expect(() => compile({ logo } as object, () => ({}))).toThrow(/option "logo" must be a string/);
  });

  it.each(['left', 'Top', null, 1])('rejects a logo position it does not know: %p', position => {
    expect(() => compile({ logoPosition: position } as object, () => ({}))).toThrow(
      /option "logoPosition" must be "right", "top" or "bottom"$/
    );
  });

  it('checks what it is told to remember with', () => {
    const define = (remember: unknown) => () => compile({ remember } as object, () => ({}));
    for (const valid of [true, false, undefined, 'state.json', { load: () => null }]) {
      expect(define(valid)).not.toThrow();
    }
    expect(define({ load: () => null, save: () => undefined })).not.toThrow();
    for (const invalid of [
      42,
      '',
      null,
      {},
      { save: () => undefined },
      { load: () => null, save: 1 },
    ]) {
      expect(define(invalid)).toThrow(/option "remember" must be true, the path of a file/);
    }
  });

  it('needs a callback that returns the shape', () => {
    // Invalid JavaScript calls must produce a useful runtime error.
    const untyped = talentedArgs as unknown as (...args: unknown[]) => unknown;
    expect(() => untyped({ name: 'x' })).toThrow(/args are defined in a callback/);
    expect(() => untyped()).toThrow(/options must be given as an object/);
    expect(() => untyped({ name: 'x' }, 'nope')).toThrow(/args are defined in a callback/);
    expect(() => untyped({ name: 'x' }, () => 42)).toThrow(
      /must return an object with args and commands/
    );
    expect(() => untyped('nope', () => ({}))).toThrow(/options must be given as an object/);
  });

  it('rejects the same option defined twice in one scope', () => {
    expect(() =>
      compile(OPTIONS, ta => ({
        a: ta.arg(['--port'], 'One'),
        b: ta.arg(['--port'], 'Other'),
      }))
    ).toThrow(/option "--port" is defined more than once outside of commands/);

    expect(() =>
      compile(OPTIONS, ta => ({
        a: ta.arg(['-p', '--port'], 'One'),
        serve: ta.command('serve', 'Serve', { b: ta.arg(['-p', '--path'], 'Other') }),
      }))
    ).toThrow(/option "-p" is defined more than once for command "serve"/);

    // A modified input is distinct, so reusing its option name in the same scope creates a conflict.
    expect(() =>
      compile(OPTIONS, ta => {
        const port = ta.arg(['--port'], 'Port', Number);
        return { port, serve: ta.command('serve', 'Serve', { port: port.positional() }) };
      })
    ).toThrow(/define it once and reuse the arg/);
  });

  it('lets one option live in many places, and sibling commands reuse a name', () => {
    const { schema } = compile(OPTIONS, ta => {
      const port = ta.arg(['--port'], 'Port', Number);
      return {
        port,
        again: { port },
        up: ta.command('up', 'Up', {
          port: port.required(),
          count: ta.arg(['--count'], 'Up count', Number),
        }),
        down: ta.command('down', 'Down', {
          count: ta.arg(['--count'], 'Down count', Number).default(1),
        }),
      };
    });
    expect(schema.root.inputs).toHaveLength(1);
    expect(schema.root.placements.map(placement => placement.path)).toEqual([
      ['port'],
      ['again', 'port'],
    ]);
    expect(schema.commandsByToken.get('up')?.active.inputs).toHaveLength(2);
    expect(schema.commandsByToken.get('up')?.active.commonInputs).toHaveLength(0);
    expect(schema.commandsByToken.get('down')?.active.commonInputs).toHaveLength(1);
  });

  it('rejects commands that can not be told apart, or are not at the top', () => {
    expect(() =>
      compile(OPTIONS, ta => ({ a: ta.command('run', 'One'), b: ta.command('run', 'Other') }))
    ).toThrow(/command "run" is defined more than once/);
    expect(() =>
      compile(OPTIONS, ta => {
        const run = ta.command('run', 'Run');
        return { a: run, b: run };
      })
    ).toThrow(/command "run" is defined more than once/);
    expect(() =>
      compile(OPTIONS, ta => ({ group: { run: ta.command('run', 'Run') } } as never))
    ).toThrow(
      /command "run" is defined at "group.run". Commands can only be placed at the top level/
    );
  });

  it('allows a single positional arg per command', () => {
    expect(() =>
      compile(OPTIONS, ta => ({
        run: ta.command('run', 'Run', {
          a: ta.arg(['--a'], 'A').positional(),
          b: ta.arg(['--b'], 'B').positional(),
        }),
      }))
    ).toThrow(/more than one positional arg for command "run": "--a" and "--b"/);

    // Root and command positional inputs conflict when both are active.
    expect(() =>
      compile(OPTIONS, ta => ({
        a: ta.arg(['--a'], 'A').positional(),
        run: ta.command('run', 'Run', { b: ta.arg(['--b'], 'B').positional() }),
      }))
    ).toThrow(/more than one positional arg for command "run"/);

    // Separate commands can each define a positional input.
    const { schema } = compile(OPTIONS, ta => ({
      up: ta.command('up', 'Up', { count: ta.arg(['--count'], 'Count', Number).positional() }),
      down: ta.command('down', 'Down', {
        count: ta.arg(['--count'], 'Count', Number).positional(),
      }),
    }));
    expect(schema.commandsByToken.get('up')?.active.positional).not.toBeNull();
  });

  it('knows whether the program runs without a command', () => {
    const commands = (options: object) =>
      compile(options, ta => ({ serve: ta.command('serve', 'Serve') })).schema;

    // The command must be selected on the command line or in the editor.
    expect(commands(OPTIONS).rootRunnable).toBe(false);
    expect(commands({ missingCommandPolicy: 'tui' }).rootRunnable).toBe(false);
    expect(commands({ missingCommandPolicy: 'error' }).rootRunnable).toBe(false);
    // The none policy lets application code decide what to do without a command.
    expect(commands({ missingCommandPolicy: 'none' }).rootRunnable).toBe(true);

    for (const wrong of ['help', null, true, 1, {}, () => ({})]) {
      expect(() => commands({ missingCommandPolicy: wrong })).toThrow(
        /option "missingCommandPolicy" must be "tui", "error" or "none"$/
      );
    }

    // A program with no commands can run regardless of its missing command policy.
    for (const mode of ['tui', 'error', 'none'] as const) {
      expect(compile({ missingCommandPolicy: mode }, () => ({})).schema.rootRunnable).toBe(true);
    }
  });

  it('rejects things that are not args, and property names that would break the result', () => {
    expect(() => compile(OPTIONS, () => ({ port: 80 } as never))).toThrow(
      /"port" must be an arg, a command or a group of args. Got number 80/
    );
    expect(() => compile(OPTIONS, () => ({ a: { b: [1] } } as never))).toThrow(
      /"a.b" must be an arg.*Got an array/
    );
    expect(() => compile(OPTIONS, () => ({ a: null } as never))).toThrow(/Got null/);
    expect(() =>
      compile(
        OPTIONS,
        ta => JSON.parse('{"__proto__": {}}', (_key, value: unknown) => value ?? ta) as never
      )
    ).toThrow(/"__proto__" can't be used as a property name/);

    // Reject inherited property names so omitted arguments cannot expose prototype values.
    for (const key of ['toString', 'constructor', 'hasOwnProperty', 'valueOf']) {
      expect(() => compile(OPTIONS, ta => ({ [key]: ta.arg(['--format'], 'Format') }))).toThrow(
        `"${key}" can't be used as a property name, every object already has a "${key}" of its own`
      );
      expect(() =>
        compile(OPTIONS, ta => ({
          run: ta.command('run', 'Run', { nested: { [key]: ta.flag(['--x'], 'X') } }),
        }))
      ).toThrow(`"nested.${key}" of command "run" can't be used`);
      expect(() => compile(OPTIONS, ta => ({ [key]: ta.command('show', 'Show') }))).toThrow(
        /can't be used as a property name/
      );
    }

    const symbol = Symbol('port');
    expect(() =>
      // @ts-expect-error definition properties cannot use symbol keys
      compile(OPTIONS, ta => ({ [symbol]: ta.arg(['--port'], 'Port') }))
    ).toThrow(/the definition has a symbol for a property name/);
    expect(() =>
      // @ts-expect-error nested groups cannot use symbol keys either
      compile(OPTIONS, ta => ({ group: { [symbol]: ta.arg(['--port'], 'Port') } }))
    ).toThrow(/"group" has a symbol for a property name/);

    const loop: Record<string, unknown> = {};
    loop['self'] = loop;
    expect(() => compile(OPTIONS, () => loop as never)).toThrow(/"self" contains itself/);
  });

  it('only offers a negation when it does not collide with an exact name', () => {
    const { schema } = compile(OPTIONS, ta => ({
      color: ta.flag(['--color'], 'Color').negatable(),
      defer: ta.flag(['--defer'], 'Defer').negatable(),
      noDefer: ta.flag(['--no-defer'], 'Literally named like a negation'),
    }));
    expect([...schema.rootActive.negations.keys()]).toEqual(['no-color']);
  });
});

describe('customize', () => {
  const program = () => talentedArgs({ name: 'Custom' }, ta => ({ run: ta.command('run', 'Run') }));

  it('checks what it is given', () => {
    expect(() => program().customize({ nope: true } as object)).toThrow(
      /unknown customization "nope"/
    );
    expect(() => program().customize({ formatSection: 'x' } as object)).toThrow(
      /"formatSection" must be a function/
    );
  });

  it('returns a new program, and keeps what an earlier call set', () => {
    const plain = program();
    const custom = plain
      .customize({
        formatSection: (content, { type }) => {
          if (type === 'footer') {
            content.push('Custom footer');
          }
        },
      })
      .customize({});
    expect(plain.help()).not.toContain('Custom footer');
    expect(custom.help()).toContain('Custom footer');
    expect(custom.parse(['run'])).toEqual({ kind: 'parsed', command: 'run', args: { run: {} } });
  });
});
