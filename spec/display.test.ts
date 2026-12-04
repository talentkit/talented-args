import libPath from 'node:path';

import {
  FALLBACK_WIDTH,
  IDisplayContext,
  renderBanner,
  renderHelp,
  renderIssues,
} from '../src/display';
import { IAppInfo } from '../src/options';
import { IFormatSection, formatters } from '../src/sections';
import { IPaint, createStyleSpecPainter, paintNothing, resolveStyles } from '../src/styling';
import { createPaint, createTextTools, openTerminal } from '../src/terminal';
import { compile, createFakeInput, createFakeOutput } from './test_tools';

const LOGO = [
  '    _         _',
  '   / \\  _   _| |_',
  '  / _ \\| | | | __|',
  ' / ___ \\ |_| | |_',
  '/_/   \\_\\__,_|\\__|',
];

const APP_INFO: IAppInfo = {
  title: 'My awesome app with commands',
  description:
    'This is just an app to test out some things.\nAlso commands.\n\nNot overly serious TBH.',
  version: 'v123',
  logo: LOGO,
  logoPosition: 'right',
};

const compiled = compile({}, ta => {
  const shared = ta.arg(['--shared'], 'This is a shared option');
  return {
    verbose: ta.flag(['-v', '--verbose'], 'Say more about what is going on'),
    token: ta.arg(['--token'], 'Secret used to talk to the server').sensitive().default('s3cret'),
    foo: ta.command('foo', 'Do a foolish thing', {
      shared,
      times: ta.arg(['-t', '--times'], 'How many times to do it', Number).positional().default(1),
      color: ta.flag(['--color'], 'Do it in color').negatable(),
      tags: ta.arg(['--tag'], 'Tags to put on it').multiple().default(['a', 'b']),
    }),
    bar: ta.command(
      'bar',
      {
        summary: 'Bar me from writing any more apps',
        details: 'These are bar command details.\n\nJust to be clear. It is a cool command.',
      },
      {
        shared,
        target: ta.arg(['--target'], 'What to bar').required(),
        'very-long': ta
          .arg(
            ['--override-safety-locks-and-nuke-all-the-production-data-let-it-all-burn'],
            'An option with a name so long that the description has to go below it'
          )
          .label('really'),
      }
    ),
  };
});

/** Snapshot painter that marks styled text with readable tags. */
const tagPaint: IPaint = (rawText, attr) => {
  const tags = [
    attr.color !== 'default' ? attr.color : '',
    attr.bgColor !== 'default' ? `on-${attr.bgColor}` : '',
    ...(['bold', 'dim', 'italic', 'underline', 'inverse'] as const).filter(flag => attr[flag]),
  ].filter(Boolean);
  return `<${tags.join('+')}>${rawText}</>`;
};

function context(width: number, overrides: Partial<IDisplayContext> = {}): IDisplayContext {
  return {
    schema: compiled.schema,
    appInfo: APP_INFO,
    executable: 'my-app',
    painter: createStyleSpecPainter(compiled.styles, paintNothing),
    text: createTextTools(),
    width,
    ...overrides,
  };
}

describe('help', () => {
  it('shows the program, its commands and the common options', () => {
    expect(renderHelp(context(FALLBACK_WIDTH), null)).toMatchSnapshot();
  });

  it('shows a command with its options', () => {
    expect(
      renderHelp(context(FALLBACK_WIDTH), compiled.schema.commandsByToken.get('foo') ?? null)
    ).toMatchSnapshot();
    expect(
      renderHelp(context(FALLBACK_WIDTH), compiled.schema.commandsByToken.get('bar') ?? null)
    ).toMatchSnapshot();
  });

  it('fits the width it is given', () => {
    const text = createTextTools();
    for (const width of [40, 50, 64, 80, 100, 120, 200]) {
      for (const command of [null, ...compiled.schema.commands]) {
        const lines = renderHelp(context(width), command).split('\n');
        // Option names cannot wrap, so the description must move below an oversized name.
        const wrappable = lines.filter(line => !line.includes('--override-safety'));
        const tooWide = wrappable.filter(line => text.width(line) > width);
        expect({ width, tooWide }).toEqual({ width, tooWide: [] });
        expect(lines.every(line => line === line.trimEnd())).toBe(true);
      }
    }
  });

  it('lays out narrow and wide screens differently', () => {
    expect(renderHelp(context(50), null)).toMatchSnapshot('narrow');
    expect(
      renderHelp(context(120), compiled.schema.commandsByToken.get('bar') ?? null)
    ).toMatchSnapshot('wide');
  });

  it('never shows a sensitive default', () => {
    for (const command of [null, ...compiled.schema.commands]) {
      expect(renderHelp(context(100), command)).not.toContain('s3cret');
    }
  });

  it('describes a program without commands', () => {
    const simple = compile({}, ta => ({
      input: ta.arg(['-i', '--input'], 'File to read').positional().required(),
      level: ta.arg(['--level'], 'How hard to try', Number).default(3),
    }));
    const help = renderHelp(
      context(80, { schema: simple.schema, appInfo: { ...APP_INFO, logo: [] } }),
      null
    );
    expect(help).toContain('$ my-app [options] <input>');
    expect(help).toContain('Options');
    expect(help).not.toContain('Commands');
    expect(help).toMatch(
      /-i, --input string\s+File to read \(can be given as a bare value, required\)/
    );
    expect(help).toMatch(/--level number\s+How hard to try \(default: 3\)/);
  });

  it('says when the program can also run without a command', () => {
    const rooted = compile({ missingCommandPolicy: 'none' }, ta => ({
      path: ta.arg(['--path'], 'Path').positional(),
      run: ta.command('run', 'Run'),
    }));
    const help = renderHelp(context(80, { schema: rooted.schema }), null);
    expect(help).toContain('$ my-app [common options] <command> [command options]');
    expect(help).toContain('$ my-app [common options] [path]');
  });

  it('marks what is what with styles', () => {
    const painter = createStyleSpecPainter(compiled.styles, tagPaint);
    const help = renderHelp(
      context(100, { painter }),
      compiled.schema.commandsByToken.get('foo') ?? null
    );
    expect(help).toContain('<bold+underline>My awesome app with commands</>');
    expect(help).toContain('<italic>v123</>');
    expect(help).toContain(`<cyan>${LOGO[1]}</>`);
    expect(help).toContain('<bold+underline>Command: foo</>');
    expect(help).toContain('<bold>-t</>, <bold>--times</> <underline>number</>');
    expect(help).toContain('<bold>--[no-]color</>');
    expect(help).toMatchSnapshot();

    const overview = renderHelp(context(100, { painter }), null);
    expect(overview).toContain('<bold>foo</>   Do a foolish thing');
  });

  it('follows the styles of the program', () => {
    const styles = resolveStyles({
      banner_title: ['bgRedBright', 'whiteBright', 'underline'],
      banner_logo: 'red',
      command_name: null,
      command_summary: 'dim',
    });
    const help = renderHelp(
      context(100, { painter: createStyleSpecPainter(styles, tagPaint) }),
      null
    );
    expect(help).toContain('<brightWhite+on-brightRed+underline>My awesome app with commands</>');
    expect(help).toContain(`<red>${LOGO[1]}</>`);
    expect(help).toContain('foo   <dim>Do a foolish thing</>');

    const plain = renderHelp(
      context(100, { painter: createStyleSpecPainter(resolveStyles(null), tagPaint) }),
      null
    );
    expect(plain).not.toContain('</>');
  });

  it('writes real escape codes for a terminal', () => {
    const session = openTerminal(createFakeInput(), createFakeOutput(80, 24), undefined, true);
    const paint = createPaint(session.terminal);
    session.release();

    const styles = resolveStyles({ banner_title: ['bold', 'cyanBright', 'bgBlue', 'underline'] });
    const help = renderHelp(context(100, { painter: createStyleSpecPainter(styles, paint) }), null);
    // Expect bold, underlined bright cyan text on a blue background, followed by a style reset.
    const title =
      help.split('\n').find(line => line.includes('My awesome app with commands')) ?? '';
    for (const code of [
      '\x1b[1m',
      '\x1b[96m',
      '\x1b[44m',
      '\x1b[4m',
      '\x1b[22m',
      '\x1b[39m',
      '\x1b[49m',
      '\x1b[24m',
    ]) {
      expect(title).toContain(code);
    }
    // Preserve literal percent signs and carets without treating them as formatting instructions.
    expect(paint('100% ^sure %s', styles.option_name)).toBe('\x1b[1m100% ^sure %s\x1b[22m');
  });
});

describe('banner', () => {
  const text = createTextTools();

  it('puts the logo next to the text when there is room', () => {
    const lines = renderBanner(context(80));
    // Place the logo on the first row and the title on the second,
    // with the logo at the right edge and the text filling the space up to it.
    expect(lines).toEqual([
      '                                                                  _         _',
      'My awesome app with commands                                     / \\  _   _| |_',
      '                                                                / _ \\| | | | __|',
      '  This is just an app to test out some things.                 / ___ \\ |_| | |_',
      '  Also commands.                                              /_/   \\_\\__,_|\\__|',
      '',
      '  Not overly serious TBH.',
      '',
      '  v123',
    ]);
  });

  it('keeps the logo next to the text in help, however wide the screen', () => {
    for (const width of [80, 120, 200]) {
      const lines = renderHelp(context(width), null).split('\n');
      // Place the logo right after the longest description line.
      expect(lines[3]).toBe(`  This is just an app to test out some things.   ${LOGO[3]}`);
    }
  });

  it('stacks them when the screen is narrow, and drops a logo that would wrap', () => {
    const stacked = renderBanner(context(40));
    expect(stacked.slice(0, LOGO.length)).toEqual(LOGO);
    expect(stacked).toContain('My awesome app with commands');

    const tooNarrow = renderBanner(context(15));
    expect(tooNarrow.join('\n')).not.toContain('/_/');
    expect(Math.max(...tooNarrow.map(text.width))).toBeLessThanOrEqual(15);
  });

  it('puts the logo above or below the text when asked', () => {
    const top = renderBanner(context(80, { appInfo: { ...APP_INFO, logoPosition: 'top' } }));
    expect(top).toEqual([
      ...LOGO,
      '',
      'My awesome app with commands',
      '',
      '  This is just an app to test out some things.',
      '  Also commands.',
      '',
      '  Not overly serious TBH.',
      '',
      '  v123',
    ]);

    const bottom = renderBanner(context(80, { appInfo: { ...APP_INFO, logoPosition: 'bottom' } }));
    expect(bottom).toEqual([...top.slice(LOGO.length), '', ...LOGO]);
  });

  it('keeps the help banner as wide as the text or the logo above or below it', () => {
    const wideLogo = ['#'.repeat(70)];
    for (const logoPosition of ['top', 'bottom'] as const) {
      const appInfo = { ...APP_INFO, logoPosition };
      const lines = renderHelp(context(200, { appInfo }), null).split('\n');
      expect(lines).toContain(LOGO[4]);
      expect(lines).toContain('  This is just an app to test out some things.');

      const wide = renderHelp(context(200, { appInfo: { ...appInfo, logo: wideLogo } }), null);
      expect(wide.split('\n')).toContain(wideLogo[0]);
      // A logo too wide for the screen is left out.
      const narrow = renderHelp(context(60, { appInfo: { ...appInfo, logo: wideLogo } }), null);
      expect(narrow).not.toContain('#');
    }
  });

  it('does without the parts that are not there', () => {
    expect(
      renderBanner(
        context(80, {
          appInfo: { ...APP_INFO, title: 'Just a title', description: '', version: '', logo: [] },
        })
      )
    ).toEqual(['', 'Just a title']);
  });

  it('measures wide characters as wide', () => {
    const wide = renderBanner(
      context(60, {
        appInfo: {
          ...APP_INFO,
          title: '日本語のタイトル',
          description: '説明です',
          version: '',
          logo: ['[logo]'],
        },
      })
    );
    const logoLine = wide.find(line => line.includes('[logo]')) ?? '';
    // Align the logo with the right edge independently of the lengths of the title and description.
    expect(text.width(logoLine.slice(0, logoLine.indexOf('[logo]')))).toBe(60 - 6);
  });
});

describe('usage errors', () => {
  it('are listed, with a pointer to the help screen', () => {
    const painter = createStyleSpecPainter(compiled.styles, tagPaint);
    const issues = [
      { code: 'unknown_option', message: 'Unknown option "--bogus"', option: null },
      {
        code: 'missing_required',
        message: 'Missing required option "--target"',
        option: '--target',
      },
    ] as const;
    expect(
      renderIssues(issues, painter, 'my-app', compiled.schema.commandsByToken.get('bar') ?? null)
    ).toBe(
      [
        '<red+bold>Error:</> Unknown option "--bogus"',
        '<red+bold>Error:</> Missing required option "--target"',
        '',
        'Run "my-app bar --help" to see how to use it.',
        '',
      ].join('\n')
    );
    expect(renderIssues(issues, painter, 'my-app', null)).toContain(
      'Run "my-app --help" to see how to use it.'
    );
  });
});

describe('logo file', () => {
  it('is read from the path given in options', () => {
    const { talentedArgs } = jest.requireActual<typeof import('../src')>('../src');
    const program = talentedArgs(
      {
        name: 'Logo',
        description: '',
        version: '',
        logoPath: libPath.resolve(__dirname, '../tester/my_ascii.txt'),
      },
      () => ({})
    );
    expect(program.help(null, { width: 100 })).toContain('@@@@@@@@@@@@@@@/      \\@@@/   @');

    const missing = talentedArgs({ name: 'Logo', logoPath: '/nonexistent/logo.txt' }, () => ({}));
    expect(() => missing.help()).toThrow(/can't read the logo from "\/nonexistent\/logo.txt"/);
    // Parsing alone must not attempt to load the logo file.
    expect(missing.parse([])).toMatchObject({ kind: 'parsed' });
  });
});

describe('help for the newer kinds of input', () => {
  const wrapper = compile({ missingCommandPolicy: 'none' }, ta => ({
    fake: ta.arg('--fake', 'Pretend').label('scenario').preset('basic'),
    ssh: ta.command('ssh', 'Run through ssh', {
      args: ta.rest('--ssh-args', 'Arguments for ssh').required(),
    }),
  }));
  const help = (command: string | null) =>
    renderHelp(
      context(FALLBACK_WIDTH, { schema: wrapper.schema }),
      command === null ? null : wrapper.schema.commandsByToken.get(command) ?? null
    );

  it('shows an optional value in brackets, with the preset', () => {
    expect(help(null)).toContain('  --fake [scenario]    Pretend (without a value: basic)\n');
  });

  it('shows a rest input as what comes after the command', () => {
    const text = help('ssh');
    expect(text).toContain('Usage\n\n  $ my-app [common options] ssh <ssh-args...>\n');
    expect(text).toContain(
      'Command arguments\n\n  <ssh-args...>   Arguments for ssh (everything after the command, required)\n'
    );
  });
});

describe('formatSection', () => {
  const format = (formatSection: IFormatSection, command: string | null = null) =>
    renderHelp(
      context(FALLBACK_WIDTH, { customization: { formatSection } }),
      command === null ? null : compiled.schema.commandsByToken.get(command) ?? null
    );

  it('sees each section of the help it is asked for', () => {
    const seen: string[] = [];
    format((content, { type, command, interactive }) => {
      seen.push(`${type}:${String(command)}:${String(interactive)}:${content.length}`);
    });
    format((_content, { type, command }) => {
      seen.push(`${type}:${String(command)}`);
    }, 'foo');
    expect(seen).toEqual([
      'header:null:false:1',
      'usage:null:false:2',
      'commands:null:false:4',
      'common_options:null:false:5',
      'footer:null:false:0',
      'header:foo',
      'command:foo',
      'usage:foo',
      'command_options:foo',
      'common_options:foo',
      'footer:foo',
    ]);
  });

  it('adds sections, with rows next to each other lined up', () => {
    const text = format((content, { type }) => {
      if (type === 'footer') {
        content.push(
          formatters.title('Examples'),
          formatters.text('Some text first.\n  An indented line.'),
          formatters.row('my-app foo 3', 'Do it three times'),
          formatters.row('my-app bar --target x', 'Bar x')
        );
      }
    });
    expect(text.split('\n').slice(-9)).toEqual([
      '  --[no-]interactive   Open the interactive mode, or never open it',
      '',
      'Examples',
      '',
      '  Some text first.',
      '    An indented line.',
      '',
      '  my-app foo 3            Do it three times',
      '  my-app bar --target x   Bar x',
    ]);
  });

  it('shows strings exactly as they are, without blank lines around them', () => {
    const long = `${'x'.repeat(120)}   `;
    const colored = '\u001b[31mred\u001b[0m';
    const text = format((content, { type }) => {
      if (type === 'common_options') {
        content.push('Right under the options', long);
      }
      if (type === 'footer') {
        content.push('', colored, '  ');
      }
    });
    expect(text.split('\n').slice(-6)).toEqual([
      '  --[no-]interactive   Open the interactive mode, or never open it',
      'Right under the options',
      long,
      '',
      colored,
      '  ',
    ]);
  });

  it('can replace or leave out a section', () => {
    const text = format((content, { type }) => {
      if (type === 'header') {
        return [formatters.text('Just text')];
      }
      if (type === 'commands' || type === 'common_options') {
        return [];
      }
      if (type === 'usage') {
        content.unshift(formatters.text('Before the usage title'));
      }
      return undefined;
    });
    expect(text.split('\n')).toEqual([
      '  Just text',
      '',
      '  Before the usage title',
      '',
      'Usage',
      '',
      '  $ my-app [common options] <command> [command options]',
    ]);
  });

  it('keeps the styles of rows it made, and styles new ones as command names', () => {
    const painter = createStyleSpecPainter(compiled.styles, tagPaint);
    const text = renderHelp(
      context(FALLBACK_WIDTH, {
        painter,
        customization: {
          formatSection: (content, { type }) => {
            if (type === 'common_options') {
              content.push(formatters.row('new-row', 'Added'));
            }
          },
        },
      }),
      null
    );
    expect(text).toContain(`${painter.option_name('-v')}, ${painter.option_name('--verbose')}`);
    expect(text).toContain(`${painter.command_name('new-row')}`);
  });

  it('only takes content made by formatters, or strings', () => {
    expect(() => format(() => [{ kind: 'nope' } as never])).toThrow(
      /formatSection gave the "header" section something that isn't a string or made by formatters/
    );
    expect(() => format(() => 'text' as never)).toThrow(/formatSection must return an array/);
  });
});

describe('help with choices', () => {
  it('shows short plain choices inline in the option notes', () => {
    const simple = compile({}, ta => ({
      format: ta
        .arg(['-f', '--format'], 'Output format')
        .choices(['json', 'yaml', 'text'])
        .default('json'),
    }));
    const help = renderHelp(
      context(100, { schema: simple.schema, appInfo: { ...APP_INFO, logo: [] } }),
      null
    );
    expect(help).toContain('Output format (choices: json | yaml | text, default: json)');
  });

  it('shows choices with descriptions on separate lines when the list is small', () => {
    const described = compile({}, ta => ({
      format: ta.arg('--format', 'Output format').choices([
        { value: 'json', description: 'Machine-readable JSON' },
        { value: 'yaml', description: 'YAML document' },
      ]),
    }));
    const help = renderHelp(
      context(80, { schema: described.schema, appInfo: { ...APP_INFO, logo: [] } }),
      null
    );
    expect(help).toContain('Choices:');
    expect(help).toContain('json - Machine-readable JSON');
    expect(help).toContain('yaml - YAML document');
  });

  it('shows grouped long lists compactly by group and fits every width', () => {
    const categories = Array.from({ length: 15 }, (_, index) => `Cat${index + 1}`);
    const choices = [
      ...categories.map(category => ({
        value: category,
        group: 'Categories',
        description: `All ${category} seeds`,
      })),
      ...categories.flatMap(category =>
        Array.from({ length: 6 }, (_, item) => ({
          value: `${category.toUpperCase()}_ITEM_${item + 1}`,
          group: category,
          description: `Seed ${item + 1} in ${category}`,
        }))
      ),
    ];
    const seeder = compile({}, ta => ({
      seed: ta.command('seed', 'Seed specific well-known ID-s or a category', {
        idsOrCategories: ta
          .arg('--idsOrCategories', 'List of ID-s or categories to seed.')
          .choices(choices)
          .multiple({ greedy: true })
          .positional(),
      }),
    }));
    const cmd = seeder.schema.commandsByToken.get('seed') ?? null;
    const text = createTextTools();

    for (const width of [50, 80, 120]) {
      const help = renderHelp(
        context(width, { schema: seeder.schema, appInfo: { ...APP_INFO, logo: [] } }),
        cmd
      );
      expect(help).toContain('Choices:');
      expect(help).toContain('Categories:');
      expect(help).toContain('Cat1:');
      expect(help).toContain('CAT1_ITEM_1');
      expect(help).toContain('CAT15_ITEM_6');
      // Compact mode omits per-item descriptions so 105 choices stay readable in --help.
      expect(help).not.toContain('Seed 1 in Cat1');
      const tooWide = help.split('\n').filter(line => text.width(line) > width);
      expect({ width, tooWide }).toEqual({ width, tooWide: [] });
    }
  });
});
