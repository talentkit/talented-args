import {
  TalentedArgChoice,
  TalentedArgsBuilder,
  TalentedArgsGuidedShape,
  TalentedArgsMeta,
  TalentedParsedArgs,
  talentedArgs,
} from '../src';

/**
 * Compile-time checks for inferred types and rejected definitions.
 * Each `@ts-expect-error` marks a statement that must fail type checking.
 */

/** Type assertion requiring both types to be exactly equal. */
type IEquals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

function assertType<T extends true>(): T | undefined {
  return undefined;
}

const OPTIONS = { name: 'Types' };

describe('types', () => {
  it('infer the result from the definition', () => {
    const program = talentedArgs(OPTIONS, ta => {
      const port = ta.arg(['-p', '--port'], 'Port to use', Number);
      return {
        port,
        message: ta.arg(['--message'], 'Message to display', (value: string) => value.trim()),
        verbose: ta.flag(['-v', '--verbose'], 'Say more'),
        quiet: ta.flag(['--quiet'], 'Say less').default(false),
        tags: ta.arg(['--tag'], 'Tags').multiple(),
        counts: ta.arg(['--count'], 'Counts', Number).multiple({ greedy: true }).required(),
        settings: {
          nested: {
            level: ta.arg(['--level'], 'Level', Number).default(1),
            name: ta.arg(['--name'], 'Name'),
          },
        },
        webServer: ta.command('serve', 'Start the backend server', {
          port: port.required(),
          host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
          tls: { cert: ta.arg(['--cert'], 'Certificate') },
        }),
        list: ta.command('list', 'List things'),
      };
    });

    type IArgs = TalentedParsedArgs<typeof program>;
    assertType<
      IEquals<
        IArgs,
        {
          quiet: boolean;
          counts: number[];
          settings: { nested: { level: number; name?: string } };
          port?: number;
          message?: string;
          verbose?: boolean;
          tags?: string[];
          webServer?: { port: number; host: string; tls: { cert?: string } };
          list?: {};
        }
      >
    >();

    const result = program.parse(['serve', '--port', '80', '--count', '1', '2']);
    if (result.kind !== 'parsed') {
      throw new Error('Expected a parsed result');
    }
    // Infer the command token union from the definition.
    assertType<IEquals<typeof result.command, 'serve' | 'list' | null>>();

    const { args } = result;
    const globalPort: number | undefined = args.port;
    const counts: number[] = args.counts;
    const level: number = args.settings.nested.level;
    expect({ globalPort, counts, level }).toEqual({ globalPort: 80, counts: [1, 2], level: 1 });
    if (args.webServer) {
      const port: number = args.webServer.port;
      const host: string = args.webServer.host;
      expect({ port, host }).toEqual({ port: 80, host: 'localhost' });
    }
    expect(args.webServer).toBeDefined();
    expect(args.list).toBeUndefined();
  });

  it('keep the type of an arg apart from where it was placed', () => {
    const program = talentedArgs(OPTIONS, ta => {
      const port = ta.arg(['--port'], 'Port', Number);
      return {
        optional: port,
        required: port.required(),
        defaulted: port.default(1),
      };
    });

    assertType<
      IEquals<
        TalentedParsedArgs<typeof program>,
        { required: number; defaulted: number; optional?: number }
      >
    >();
    expect(program.parse(['--port', '5'])).toMatchObject({
      args: { optional: 5, required: 5, defaulted: 5 },
    });
  });

  it('check default values against the converter', () => {
    talentedArgs(OPTIONS, ta => ({
      // @ts-expect-error default values must match conversion results
      port: ta.arg(['--port'], 'Port', Number).default('8080'),
    }));
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error a list needs a list as its default
        tags: ta.arg(['--tag'], 'Tags').multiple().default('a'),
      }))
    ).toThrow(/default value of --tag must be an array/);
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error flags are booleans
        verbose: ta.flag(['--verbose'], 'Verbose').default('yes'),
      }))
    ).toThrow(/default value of --verbose must be a boolean/);
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error multiple() must precede required()
        tags: ta.arg(['--tag'], 'Tags').required().multiple(),
      }))
    ).toThrow(/multiple\(\) on --tag must be called before/);
  });

  it('refuse converters that answer with a promise', () => {
    talentedArgs(OPTIONS, ta => ({
      // @ts-expect-error converters must return synchronously
      port: ta.arg(['--port'], 'Port', async value => Number(value)),
    }));
    talentedArgs(OPTIONS, ta => ({
      // @ts-expect-error an explicit Promise return type is also unsupported
      port: ta.arg(['--port'], 'Port', (value): Promise<number> => Promise.resolve(Number(value))),
    }));

    // A converter returning never is valid because it throws synchronously.
    const program = talentedArgs(OPTIONS, ta => ({
      never: ta.arg(['--never'], 'Always rejected', (): never => {
        throw new Error('no');
      }),
    }));
    expect(program.parse([])).toMatchObject({ kind: 'parsed' });
  });

  it('check the spelling of names', () => {
    expect(() =>
      // @ts-expect-error names start with a dash
      talentedArgs(OPTIONS, ta => ({ port: ta.arg(['port'], 'Port') }))
    ).toThrow(/invalid arg name "port"/);
    expect(() =>
      // @ts-expect-error at least one name is needed
      talentedArgs(OPTIONS, ta => ({ port: ta.arg([], 'Port') }))
    ).toThrow(/at least one name/);
    expect(talentedArgs(OPTIONS, ta => ({ port: ta.arg('--port', 'Port') }))).toBeDefined();
  });

  it('know the ways to deal with a missing command', () => {
    const commands = (ta: TalentedArgsBuilder) => ({ serve: ta.command('serve', 'Serve') });
    for (const missingCommandPolicy of ['tui', 'error', 'none'] as const) {
      expect(talentedArgs({ name: 'Types', missingCommandPolicy }, commands)).toBeDefined();
    }
    // @ts-expect-error help is not a supported missing command policy
    expect(() => talentedArgs({ missingCommandPolicy: 'help' }, commands)).toThrow(
      /must be "tui", "error" or "none"/
    );
    // @ts-expect-error missing command policy accepts a policy name, not a callback
    expect(() => talentedArgs({ missingCommandPolicy: () => ({}) }, commands)).toThrow(
      /must be "tui", "error" or "none"/
    );
  });

  describe('of the meta spot', () => {
    it('name the commands of the program, wherever the spot is placed', () => {
      const program = talentedArgs({ name: 'Types', missingCommandPolicy: 'none' }, ta => ({
        meta: ta.meta(),
        env: ta.arg(['--env'], 'Environment'),
        about: { run: ta.meta() },
        webServer: ta.command('serve', 'Serve', {
          port: ta.arg(['--port'], 'Port', Number).required(),
          own: ta.meta(),
        }),
        status: ta.command('status', 'Status'),
      }));

      type IMeta = TalentedArgsMeta<'serve' | 'status'>;
      assertType<IEquals<IMeta, { command: 'serve' | 'status' | null; interactive: boolean }>>();
      assertType<
        IEquals<
          TalentedParsedArgs<typeof program>,
          {
            // Metadata properties are guaranteed within their active scope, like groups.
            meta: IMeta;
            about: { run: IMeta };
            env?: string;
            webServer?: { port: number; own: IMeta };
            // eslint-disable-next-line @typescript-eslint/ban-types
            status?: {};
          }
        >
      >();

      const parsed = program.parse(['serve', '--port', '1']);
      if (parsed.kind !== 'parsed') {
        throw new Error('Expected a parsed result');
      }
      const { args } = parsed;
      // Infer all command tokens plus null for running without a command.
      const describe = (command: typeof args.meta.command): string => {
        switch (command) {
          case 'serve':
            return 'serving';
          case 'status':
            return 'reporting';
          case null:
            return 'nothing was picked';
        }
      };
      expect(describe(args.meta.command)).toBe('serving');
      // @ts-expect-error there is no such command to compare with
      expect(args.meta.command === 'deploy').toBe(false);
    });

    it('know that a program without commands never has one', () => {
      const program = talentedArgs({ name: 'Types' }, ta => ({
        meta: ta.meta(),
        port: ta.arg(['--port'], 'Port', Number),
      }));
      assertType<
        IEquals<
          TalentedParsedArgs<typeof program>,
          { meta: { command: null; interactive: boolean }; port?: number }
        >
      >();
    });

    it('keep it out of the places it can not go', () => {
      expect(() =>
        talentedArgs({ name: 'Types' }, ta => ({
          // @ts-expect-error metadata descriptors have no chaining methods
          port: ta.meta().required(),
        }))
      ).toThrow();
      expect(() =>
        // @ts-expect-error meta() takes no option names
        talentedArgs({ name: 'Types' }, ta => ({ meta: ta.meta(['--meta'], 'Meta') }))
      ).not.toThrow();
    });
  });

  it('reject shapes that can not be parsed into', () => {
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error commands cannot be nested in groups
        group: { serve: ta.command('serve', 'Serve') },
      }))
    ).toThrow(/Commands can only be placed at the top level/);
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error commands cannot be nested in commands
        serve: ta.command('serve', 'Serve', { inner: ta.command('inner', 'Inner') }),
      }))
    ).toThrow(/Commands can only be placed at the top level/);
    expect(() =>
      // @ts-expect-error definitions accept descriptors and plain groups, not arbitrary values
      talentedArgs(OPTIONS, () => ({ port: 8080 }))
    ).toThrow(/must be an arg, a command or a group of args/);
  });
});

describe('guided types', () => {
  type ITargetData = {
    port: number;
    message: string;
    webServer: {
      port: number;
    };
  };
  type IGuide = TalentedArgsGuidedShape<ITargetData>;

  /** Complete definition satisfying every property in the guide. */
  const complete = (ta: TalentedArgsBuilder) => ({
    port: ta.arg(['--port'], 'Port', Number),
    message: ta.arg(['--message'], 'Message'),
    webServer: ta.command('serve', 'Serve', { port: ta.arg(['--p2'], 'Port', Number).default(1) }),
  });

  it('accept a definition that covers the guide, and type the result after the definition', () => {
    const program = talentedArgs(OPTIONS, ta => {
      const port = ta.arg(['-p', '--port'], 'Port to use', Number);
      // Define every ITargetData property while allowing additional descriptors.
      return {
        port,
        message: ta.arg(['--message'], 'Message to display', (value: string) => value.trim()),
        webServer: ta.command('serve', 'Start the backend server', {
          port: port.required(),
          host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
        }),
        extra: ta.flag(['--extra'], 'Not in the guide'),
        other: ta.command('other', 'Not in the guide either'),
      } satisfies TalentedArgsGuidedShape<ITargetData>;
    });

    assertType<
      IEquals<
        TalentedParsedArgs<typeof program>,
        {
          port?: number;
          message?: string;
          webServer?: { port: number; host: string };
          extra?: boolean;
          other?: {};
        }
      >
    >();
    const result = program.parse(['serve', '-p', '8080']);
    expect(result.kind).toBe('parsed');
    if (result.kind === 'parsed') {
      // Checking against a guide preserves the definition's more specific inferred types.
      assertType<IEquals<typeof result.command, 'serve' | 'other' | null>>();
    }
  });

  it('demand a definition for every field of the guide', () => {
    talentedArgs(
      OPTIONS,
      ta =>
        ({
          port: ta.arg(['--port'], 'Port', Number),
          // @ts-expect-error the guide requires message and webServer definitions
        } satisfies IGuide)
    );

    talentedArgs(
      OPTIONS,
      ta =>
        ({
          port: ta.arg(['--port'], 'Port', Number),
          message: ta.arg(['--message'], 'Message'),
          // @ts-expect-error nested guide requires webServer.port
          webServer: ta.command('serve', 'Serve', { host: ta.arg(['--host'], 'Host') }),
        } satisfies IGuide)
    );

    type IOptionalGuide = TalentedArgsGuidedShape<{ port?: number; nested?: { level?: number } }>;
    talentedArgs(
      OPTIONS,
      ta =>
        ({
          port: ta.arg(['--port'], 'Port', Number),
          // @ts-expect-error optional fields of the guide need a definition too
        } satisfies IOptionalGuide)
    );
    talentedArgs(
      OPTIONS,
      ta =>
        ({
          port: ta.arg(['--port'], 'Port', Number),
          // @ts-expect-error optional nested guide fields also require definitions
          nested: {},
        } satisfies IOptionalGuide)
    );
    expect(
      talentedArgs(
        OPTIONS,
        ta =>
          ({
            port: ta.arg(['--port'], 'Port', Number),
            nested: { level: ta.arg(['--level'], 'Level', Number) },
          } satisfies IOptionalGuide)
      ).parse([])
    ).toMatchObject({ args: { nested: {} } });
  });

  it('demand the right type from every definition', () => {
    talentedArgs(
      OPTIONS,
      ta =>
        ({
          // @ts-expect-error guide port requires a number converter
          port: ta.arg(['--port'], 'Port'),
          message: ta.arg(['--message'], 'Message'),
          webServer: ta.command('serve', 'Serve', { port: ta.arg(['--p2'], 'Port', Number) }),
        } satisfies IGuide)
    );

    talentedArgs(
      OPTIONS,
      ta =>
        ({
          // @ts-expect-error a required guide field cannot be widened to an unknown converter
          port: ta.arg(['--port'], 'Port', value => value as unknown),
          message: ta.arg(['--message'], 'Message'),
          webServer: ta.command('serve', 'Serve', { port: ta.arg(['--p2'], 'Port', Number) }),
        } satisfies IGuide)
    );

    talentedArgs(
      OPTIONS,
      ta =>
        ({
          port: ta.arg(['--port'], 'Port', Number),
          // @ts-expect-error a flag is not text
          message: ta.flag(['--message'], 'Message'),
          webServer: ta.command('serve', 'Serve', { port: ta.arg(['--p2'], 'Port', Number) }),
        } satisfies IGuide)
    );

    // Allow extra properties when they contain valid descriptors or groups.
    talentedArgs(
      OPTIONS,
      ta => ({ ...complete(ta), more: ta.flag(['--more'], 'More') } satisfies IGuide)
    );
    expect(() =>
      // @ts-expect-error a raw number is not a descriptor or group
      talentedArgs(OPTIONS, ta => ({ ...complete(ta), extra: 42 } satisfies IGuide))
    ).toThrow(/"extra" must be an arg, a command or a group of args/);
  });

  it('take a meta spot for a field that asks for one, and as an extra', () => {
    type IWithMeta = TalentedArgsGuidedShape<ITargetData & { run: TalentedArgsMeta }>;
    const program = talentedArgs(
      OPTIONS,
      ta => ({ ...complete(ta), run: ta.meta() } satisfies IWithMeta)
    );
    expect(program.parse(['serve'])).toMatchObject({
      args: { run: { command: 'serve', interactive: false } },
    });

    // Allow metadata properties that are not declared by the guide.
    talentedArgs(OPTIONS, ta => ({ ...complete(ta), meta: ta.meta() } satisfies IGuide));

    talentedArgs(
      OPTIONS,
      ta =>
        ({
          ...complete(ta),
          // @ts-expect-error a metadata property requires a metadata descriptor
          run: ta.arg(['--run'], 'Run'),
        } satisfies IWithMeta)
    );
  });

  it('understand lists, unions, nullable and readonly fields', () => {
    type ILocale = 'en_US' | 'de_DE';
    type IRichGuide = TalentedArgsGuidedShape<{
      readonly tags: readonly string[];
      ids: number[];
      locale: ILocale;
      nickname: string | null;
      limits: { readonly max: number } | null;
      point: { x: number; y: number };
    }>;
    const toLocale = (value: string): ILocale => {
      if (value !== 'en_US' && value !== 'de_DE') {
        throw new Error(`"${value}" is not a locale`);
      }
      return value;
    };

    const program = talentedArgs(
      OPTIONS,
      ta =>
        ({
          tags: ta.arg(['--tag'], 'Tags').multiple(),
          ids: ta.arg(['--id'], 'Ids', Number).multiple().default([]),
          locale: ta.arg(['--locale'], 'Locale', toLocale).default('en_US'),
          nickname: ta.arg(['--nickname'], 'Nickname'),
          // An object guide property can use a group of descriptors.
          limits: { max: ta.arg(['--max'], 'Max', Number).default(10) },
          // It can also use one argument whose converter returns the entire object.
          point: ta.arg(['--point'], 'Point as x,y', value => {
            const [x = NaN, y = NaN] = value.split(',').map(Number);
            return { x, y };
          }),
        } satisfies IRichGuide)
    );

    assertType<
      IEquals<
        TalentedParsedArgs<typeof program>,
        {
          ids: number[];
          locale: ILocale;
          limits: { max: number };
          tags?: string[];
          nickname?: string;
          point?: { x: number; y: number };
        }
      >
    >();
    expect(program.parse(['--point', '1,2', '--tag', 'a', '--tag', 'b'])).toMatchObject({
      args: {
        point: { x: 1, y: 2 },
        tags: ['a', 'b'],
        ids: [],
        locale: 'en_US',
        limits: { max: 10 },
      },
    });

    talentedArgs(
      OPTIONS,
      ta =>
        ({
          // @ts-expect-error a list of text is not a list of numbers
          ids: ta.arg(['--id'], 'Ids').multiple(),
          tags: ta.arg(['--tag'], 'Tags').multiple(),
          // @ts-expect-error an arbitrary string does not satisfy the locale union
          locale: ta.arg(['--locale'], 'Locale'),
          nickname: ta.arg(['--nickname'], 'Nickname'),
          limits: { max: ta.arg(['--max'], 'Max', Number) },
          point: ta.arg(['--point'], 'Point', () => ({ x: 1, y: 2 })),
        } satisfies IRichGuide)
    );
  });

  it('guide deeply nested settings groups', () => {
    type ISettingsGuide = TalentedArgsGuidedShape<{
      settings: { MetadataManager: { gatherOptions: { enableDevHelpers: boolean } } };
    }>;
    const program = talentedArgs(
      OPTIONS,
      ta =>
        ({
          settings: {
            MetadataManager: {
              gatherOptions: {
                enableDevHelpers: ta.flag(['--dev'], 'Enable dev helpers'),
                extra: ta.arg(['--extra'], 'Extra'),
              },
            },
          },
        } satisfies ISettingsGuide)
    );

    // Plain object groups always exist; only command objects are conditional
    const result = program.parse([]);
    if (result.kind !== 'parsed') {
      throw new Error('Expected a parsed result');
    }
    const flag: boolean | undefined =
      result.args.settings.MetadataManager.gatherOptions.enableDevHelpers;
    expect(flag).toBeUndefined();
    expect(result.args).toEqual({ settings: { MetadataManager: { gatherOptions: {} } } });

    talentedArgs(
      OPTIONS,
      ta =>
        ({
          settings: {
            MetadataManager: {
              // @ts-expect-error the guide requires nested enableDevHelpers
              gatherOptions: { extra: ta.arg(['--extra'], 'Extra') },
            },
          },
        } satisfies ISettingsGuide)
    );
  });

  it('give formatSection the command names of the program', () => {
    talentedArgs(OPTIONS, ta => ({
      serve: ta.command('serve', 'Serve'),
      migrate: ta.command('migrate', 'Migrate'),
    })).customize({
      formatSection: (_content, { command }) => {
        assertType<IEquals<typeof command, 'serve' | 'migrate' | null>>();
        // @ts-expect-error There is no such command.
        if (command === 'nope') {
          return [];
        }
        return undefined;
      },
    });
  });

  it('infer literal unions and runtime arrays for choices', () => {
    const runtimeIds: string[] = ['U_BARRY', 'U_NAG'];
    const runtimeChoices: TalentedArgChoice[] = runtimeIds.map(id => ({
      value: id,
      group: 'User',
      description: `User ${id}`,
    }));

    const program = talentedArgs(OPTIONS, ta => ({
      format: ta.arg('--format', 'Format').choices(['json', 'yaml', 'text']).default('json'),
      detailed: ta.arg('--detailed', 'Detailed').choices([
        { value: 'fast', description: 'Quick mode' },
        { value: 'safe', group: 'Careful', description: 'Checked mode' },
      ]),
      mixed: ta
        .arg('--mixed', 'Mixed')
        .choices(['a', { value: 'b', group: 'G' }])
        .required(),
      port: ta.arg('--port', 'Port', Number).choices([80, 443, 8080]),
      tagsBefore: ta.arg('--tag-a', 'Tags A').choices(['x', 'y']).multiple(),
      tagsAfter: ta
        .arg('--tag-b', 'Tags B')
        .multiple({ greedy: true })
        .choices(['x', 'y'])
        .default(['x']),
      seed: ta.command('seed', 'Seed', {
        idsOrCategories: ta
          .arg('--idsOrCategories', 'IDs or categories')
          .choices(runtimeChoices)
          .multiple({ greedy: true })
          .positional(),
        plainRuntime: ta.arg('--plain', 'Plain runtime').choices(runtimeIds),
      }),
    }));

    assertType<
      IEquals<
        TalentedParsedArgs<typeof program>,
        {
          format: 'json' | 'yaml' | 'text';
          mixed: 'a' | 'b';
          tagsAfter: ('x' | 'y')[];
          detailed?: 'fast' | 'safe';
          port?: 80 | 443 | 8080;
          tagsBefore?: ('x' | 'y')[];
          seed?: { idsOrCategories?: string[]; plainRuntime?: string };
        }
      >
    >();

    // Choices also satisfy guided shapes typed with matching literal unions.
    type IChoiceGuide = TalentedArgsGuidedShape<{
      format: 'json' | 'yaml';
      tags: ('a' | 'b')[];
    }>;
    const guided = talentedArgs(
      OPTIONS,
      ta =>
        ({
          format: ta.arg('--format', 'Format').choices(['json', 'yaml']).default('json'),
          tags: ta.arg('--tag', 'Tags').multiple().choices(['a', 'b']).default([]),
        } satisfies IChoiceGuide)
    );
    expect(guided.parse([])).toMatchObject({ args: { format: 'json', tags: [] } });

    // Type-check defaults, converter compatibility, and ordering with choices.
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error default must be one of the literal choices
        format: ta.arg('--format', 'Format').choices(['json', 'yaml']).default('xml'),
      }))
    ).toThrow(/default value "xml"/);
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error number args require numeric choices
        port: ta.arg('--port', 'Port', Number).choices(['80', '443']),
      }))
    ).toThrow(/must be finite numbers/);
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error choices() must come before required()
        format: ta.arg('--format', 'Format').required().choices(['json', 'yaml']),
      }))
    ).toThrow(/must be called before required/);
    expect(() =>
      talentedArgs(OPTIONS, ta => ({
        // @ts-expect-error choices() does not apply to object converters
        point: ta.arg('--point', 'Point', () => ({ x: 1 })).choices(['a']),
      }))
    ).not.toThrow();
  });
});
