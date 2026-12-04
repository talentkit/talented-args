# talented-args

Define command line arguments in the shape of the object your program receives. Talented Args parses the values, infers their TypeScript types, and provides branded help and an interactive command editor.

```
npm install talented-args
```

### Features

- Non-framework api (it tells you what it parsed, instead of running your callbacks)
- TUI mode where the user can pick a command and fill in its options on screen
- Visually nice (logo, colors, columns)
- Fully featured (commands, flags, positional args, type conversion, defaults, ...)
- Fully typed
- One runtime dependency, [terminal-kit](https://github.com/cronvel/terminal-kit), for terminal display

### Demo

![Harbor Backup main help screen, with command listing and common options](docs/images/harbor-help.png)

![Harbor Backup help screen for command "backup", with command-specific options](docs/images/harbor-backup-help.png)

![Harbor Backup interactive editor with backup selected, a source directory, snapshot name, exclusion list, and compression enabled](docs/images/harbor-tui.png)

Source code: [demo/index.ts](demo/index.ts)

To try it out:

- `npm run demo` - run stock demo, TUI mode
- `npm run demo -- -h` - show the help screen
- `npm run demo -- backup --help` - show command-specific help
- `npm run demo -- backup --source ./projects --name nightly --exclude .git --compress` - run the backup command with options.

### Example

```typescript
import { talentedArgs } from 'talented-args';

const program = talentedArgs(
  {
    name: 'My app',
  },
  ta => {
    const port = ta.arg(['-p', '--port'], 'Port to use', Number);
    return {
      port,
      verbose: ta.flag(['-v', '--verbose'], 'Verbose mode'),
      webServer: ta.command('serve', 'Start the backend server', {
        port: port.required(),
        host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
      }),
      migrate: ta.command('migrate', 'Run database migrations', {
        count: ta.arg(['--count'], 'Number of steps', Number).positional().default(1),
      }),
    };
  }
);

async function main() {
  const args = await program.parseOrDie();

  if (args.webServer) {
    console.log(`Starting web server on ${args.webServer.host}:${args.webServer.port}...`);
  }
  if (args.migrate) {
    console.log(`Running ${args.migrate.count} migration steps`);
  }
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
```

What did we do here:

1. Define a program with `talentedArgs(options, define)`.
2. `define` is a callback you use to define your commands, flags, and args.
3. Call `program.parseOrDie()`. This might trigger the TUI mode if nothing is provided (that's why async), or print help and exit.
4. On success, you get back an object matching the shape returned by the builder.
5. Then you use your normal code to decide what to do with this object.

### Documentation

- [Define options](#define-options)
- [Convert and validate values](#convert-and-validate-values)
- [Choices](#choices)
- [Lists and positional arguments](#lists-and-positional-arguments)
- [Commands, groups, and shared options](#commands-groups-and-shared-options)
- [Run metadata](#run-metadata)
- [Parse arguments](#parse-arguments)
- [Interactive mode](#interactive-mode)
- [Remember interactive values](#remember-interactive-values)
- [Program options and help](#program-options-and-help)
- [Customize program](#customize-program)
- [TypeScript types](#typescript-types)

#### Define options

The object you return from the callback is the shape of the object you get back. Option names are what the user types. You pick the property names yourself, so `--name` can end up in `args.userName`:

```typescript
const program = talentedArgs({ name: 'My app' }, ta => ({
  userName: ta.arg(['-n', '--name'], 'User name'),
  port: ta.arg(['-p', '--port'], 'TCP port', Number).default(8080),
  verbose: ta.flag(['-v', '--verbose'], 'Print more details').default(false),
}));

program.parse(['--name', 'Alice']);
// { kind: 'parsed', args: { userName: 'Alice', port: 8080, verbose: false }, command: null }
```

| Definition                            | What you get when it's given | If it's left out   |
| ------------------------------------- | ---------------------------- | ------------------ |
| `ta.arg(names, description)`          | A string, such as `"8080"`   | Property is absent |
| `ta.arg(names, description, convert)` | The converter's return value | Property is absent |
| `ta.flag(names, description)`         | `true`; flags take no value  | Property is absent |
| `ta.rest(names, description)`         | Everything after the command | Property is absent |

Give `names` one spelling, like `'--port'`, or a non-empty array, like `['-p', '--port']`. Long names start with `--`; short aliases are one character after `-` and can't be digits. Names are case-sensitive, and spaces or `=` aren't allowed. You have to pass a description, but an empty string is fine.

These methods return new descriptors, so they don't change the original. Keep the version they return:

| Method               | Applies to               | Effect                                                                           |
| -------------------- | ------------------------ | -------------------------------------------------------------------------------- |
| `.required()`        | Values and lists         | The user has to give a value, or at least one list item                          |
| `.default(value)`    | Values, lists, and flags | Use this value when the option is left out                                       |
| `.preset(value)`     | Values                   | Allow you to define `--option` without a value (the preset value will be filled) |
| `.choices(values)`   | Values and lists         | Restrict to a fixed set of allowed values, with an interactive picker            |
| `.label('TCP_PORT')` | Values and lists         | Show a custom value label in help                                                |
| `.multiple()`        | Values                   | Take several values and give you an array                                        |
| `.positional()`      | Values and lists         | Also take values without the option name                                         |
| `.sensitive()`       | Values and lists         | Hide values on screen and in errors, and don't save them                         |
| `.transient()`       | Values, lists, and flags | Never save the value, and ignore any saved value for it next time                |
| `.negatable()`       | Flags with a long name   | Also take `--no-<name>`, which sets the flag to `false`                          |

Defaults don't go through the converter, so a number needs a numeric default, like `.default(8080)`. Calling `.required()` drops any previous default, and `.default()` replaces a previous requirement. Call `.multiple()` and `.choices()` before either of them.

`0`, `false`, and an empty string all count as values. If a flag wasn't given, its property is left out unless you set a default. Use `.default(false)` if you'd rather get `false` when the user leaves it out.

```typescript
const program = talentedArgs({ name: 'My app' }, ta => ({
  color: ta.flag('--color', 'Use colors').negatable().default(true),
}));

program.parse(['--no-color']);
// { kind: 'parsed', args: { color: false }, command: null }
```

With `.negatable()`, each long name gets a `--no-` version. If you've defined an option called `--no-color` yourself, that option wins.

#### Convert and validate values

A converter takes the text the user typed and turns it into the value you want. Throw an error if the value isn't OK. The user sees your error message, unless the argument is marked sensitive.

```typescript
const program = talentedArgs({ name: 'My app' }, ta => ({
  port: ta.arg('--port', 'TCP port', value => {
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be an integer between 1 and 65535');
    }
    return port;
  }).default(8080),
}));
```

`Number` here is stricter than the usual `Number()`. Decimal, exponent, hexadecimal, octal, and binary values are fine, as long as the result is finite. Empty text, just spaces, `NaN`, and infinity aren't. We also reject `NaN` from a custom converter, but any other checks are up to you.

Converters have to return the value right away. Promises aren't supported, and both TypeScript and the runtime check for that. `Boolean` isn't supported either, since it would turn every non-empty string into `true`. Use `ta.flag()` for a switch, or write your own converter for text like `'true'` and `'false'`.

#### Choices

Use `.choices()` to limit an option or list to a fixed set of values. Parsing rejects any other value, `--help` shows the allowed values, and the interactive editor opens a filterable picker instead of a free-text field.

```typescript
const program = talentedArgs({ name: 'My app' }, ta => ({
  format: ta.arg(['-f', '--format'], 'Output format').choices(['json', 'yaml', 'text']).default('json'),
  port: ta.arg('--port', 'TCP port', Number).choices([80, 443, 8080]),
}));
```

When you pass literal values, TypeScript infers the union type (`'json' | 'yaml' | 'text'` or `80 | 443 | 8080`). Runtime arrays work too, and each entry can also be a `{ value, description?, group? }` object (`TalentedArgChoice`) so long lists can be grouped and explained in help and the picker:

```typescript
import type { TalentedArgChoice } from 'talented-args';

const seedChoices: TalentedArgChoice[] = [
  { value: 'User', group: 'Categories', description: 'All User seeds' },
  { value: 'U_BARRY', group: 'User', description: 'Barry user account' },
  { value: 'SCN_NAG', group: 'Scenario', description: 'Nagging scenario' },
];

const program = talentedArgs({ name: 'Seeder' }, ta => ({
  seed: ta.command('seed', 'Seed specific IDs or a category', {
    idsOrCategories: ta
      .arg('--idsOrCategories', 'List of IDs or categories to seed.')
      .choices(seedChoices)
      .multiple({ greedy: true })
      .positional(),
  }),
}));
```

`.choices()` works before or after `.multiple()` and composes with `.positional()`, `.required()`, `.default()`, `.preset()`, `.sensitive()`, `.transient()`, and converters that return strings or numbers. Call `.choices()` before `.required()` or `.default()`.

When an invalid value is given, lists of up to 10 choices name every allowed value in the error. Longer lists suggest the closest matches instead.

#### Lists and positional arguments

Normally, each item needs its own option name: `--tag a --tag b`. With `.multiple({ greedy: true })`, it keeps taking values until it reaches another option or `--`.

A positional argument lets you leave out the option name. The common options and the selected command can have only one positional input between them. If that input is a list, it takes several bare values, with or without `greedy`.

```typescript
const program = talentedArgs({ name: 'Seeder' }, ta => ({
  seed: ta.command('seed', 'Seed records', {
    ids: ta.arg('--id', 'Record IDs', Number)
      .multiple({ greedy: true })
      .positional()
      .required(),
    tags: ta.arg('--tag', 'Tags').multiple().default([]),
  }),
}));

program.parse(['seed', '1', '2', '3', '--tag', 'important']);
// { kind: 'parsed', args: { seed: { ids: [1, 2, 3], tags: ['important'] } }, command: 'seed' }
```

If no values were given, the list property is left out. Use `.multiple().default([])` if you'd rather get an empty array.

#### Commands, groups, and shared options

Same idea as option names: the user types the command token, and you pick where its arguments go in the result. In the opening example, the command is `serve`, and you get its values in `args.webServer`.

Only the chosen command's property is there. Options outside commands are common options, so they work before or after the command name. A command's own options go after it. With a greedy common list, put the command first, or the list might take its name as another value.

A command with no arguments, like `ta.command('status', 'Show status')`, gives you an empty object when picked. It can still use common options. Commands go at the top level; we don't have nested commands. Their names can't be empty, start with a dash, or contain spaces or `=`.

If a command needs more explanation, pass `{ summary, details }` instead of a string. The list shows `summary`, and command help shows `details`.

You can put plain objects in there too, to group the returned values:

```typescript
const program = talentedArgs({ name: 'My app' }, ta => ({
  database: {
    host: ta.arg('--host', 'Database host'),
    port: ta.arg('--port', 'Database port', Number).default(5432),
  },
}));

program.parse([]);
// { kind: 'parsed', args: { database: { port: 5432 } }, command: null }
```

The group is always there, even if none of its optional arguments were given. The option is still `--host`; its value ends up in `args.database.host`.

To share an option, define it once and use it in more than one place:

```typescript
const program = talentedArgs({ name: 'My app' }, ta => {
  const port = ta.arg('--port', 'TCP port', Number);
  return {
    port,
    server: ta.command('serve', 'Start the server', {
      port: port.default(8080),
    }),
  };
});

program.parse(['serve', '--port', '9000']);
// { kind: 'parsed', args: { port: 9000, server: { port: 9000 } }, command: 'serve' }

program.parse(['serve']);
// { kind: 'parsed', args: { server: { port: 8080 } }, command: 'serve' }
```

When you give a shared option a value, it shows up everywhere you placed it for that run. `.required()` and `.default()` belong to each particular place. In the second parse above, `args.server.port` gets its default, while `args.port` stays missing.

Do things like `.multiple()`, `.positional()`, `.label()`, `.sensitive()`, `.transient()`, and `.negatable()` before sharing. Those methods make a different input, so reusing the original alongside the changed one would give you two options with the same name. That's an error when both are available in the same run. Different commands can reuse names, since you only pick one at a time.

#### Run metadata

Put `ta.meta()` wherever you'd like the result to tell you which command ran and whether the user went through the editor. It adds `{ command, interactive }` without adding another command line option.

| Property      | Meaning                                                       |
| ------------- | ------------------------------------------------------------- |
| `command`     | The command name, or `null` if no command was picked          |
| `interactive` | `true` if the user went through the editor, otherwise `false` |

```typescript
const program = talentedArgs({ name: 'My app', missingCommandPolicy: 'none' }, ta => ({
  run: ta.meta(),
  status: ta.command('status', 'Show status'),
}));

program.parse([]);
// { kind: 'parsed', args: { run: { command: null, interactive: false } }, command: null }
```

You can put metadata at the top level, in a group, or inside a command. It's always there when that part of the result is there. If the program has no commands, `command` is always `null`.

#### Parse arguments

For a command line app, use `parseOrDie()`. Give it the whole `process.argv`, including the Node and script paths, or just call it with no arguments and it'll use that for you.

```typescript
async function main() {
  const args = await program.parseOrDie();
  // Use the parsed arguments to run your application.
  console.log(args);
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
```

If all goes well, you get your object back. It also takes care of help, bad arguments, and the editor:

| Situation                                 | Behavior                                              | Exit code |
| ----------------------------------------- | ----------------------------------------------------- | --------- |
| `-h` or `--help`                          | Print help to stdout                                  | `0`       |
| Invalid input or a missing required value | Explain what's wrong on stderr                        | `1`       |
| Interactive mode cancelled                | Put the terminal back as it was and exit              | `130`     |
| Command copied from the editor            | Print the masked command to stdout and try to copy it | `0`       |

You can also import these codes as `TALENTED_ARGS_EXIT_CODES`. Its keys are `help`, `usage`, `cancelled`, and `copied`.

If you want to handle those decisions yourself, or you're writing a test, use `parse(tokens)`. Give it just the arguments, without the Node and script paths. It returns right away, without printing, exiting, opening the editor, or reading saved values.

```typescript
const result = program.parse(['serve', '--port', '8080']);
if (result.kind === 'parsed') {
  console.log(result.args);
}
```

| `result.kind`     | Result                                                           |
| ----------------- | ---------------------------------------------------------------- |
| `'parsed'`        | `{ kind, args, command }`, with the values converted and checked |
| `'help'`          | `{ kind, command }`, saying which help page to show              |
| `'needs-command'` | `{ kind }`, when the user needs to pick a command                |
| `'interactive'`   | `{ kind, command }`, when the user asked for `--interactive`     |

`parse()` throws `TalentedArgsUsageError` if something's wrong. Help wins over other usage errors. With `--interactive`, values don't get converted or checked for missing requirements yet, since the user can fix them in the editor. The command line still has to make sense, though.

Both methods understand `--port=8080`, `--port 8080`, and short aliases. A bare negative number counts as a value. For other values that start with a dash, use `=`, like `--name=-example`. Everything after `--` goes to the positional argument, so put the command name before it. Giving a single-value option or flag twice is an error. Lists keep the order you gave them in.

`-h`, `--help`, `--interactive`, and `--no-interactive` are taken by the library, so you can't define your own options with those names. If both interactive switches are given, `--no-interactive` wins, whichever comes first.

`TalentedArgsUsageError` has an `issues` array. Each issue has a `code`, a `message`, and the `option` it's about. The error's own `code` and `option` come from the first issue.

`TalentedArgsDefinitionError` means something's wrong with the program definition, a converter returned something unsupported, or you asked for help for a command that doesn't exist. `parseOrDie()` handles usage errors, but leaves other errors for your code to catch. Both error classes extend `TalentedArgsError`. Their `status` values are `400` and `500`; those describe the error, not the process exit code.

#### Interactive mode

If your program has commands and the user doesn't pick one, the editor opens. They pick a command, fill in its options, and hit Run, Copy, or Cancel. If your program has no commands, it just runs, unless the user asks for `--interactive`.

You can change that with `missingCommandPolicy`:

| Policy               | `parseOrDie()` behavior                                                          | `parse()` result                 |
| -------------------- | -------------------------------------------------------------------------------- | -------------------------------- |
| `'tui'`, the default | Open the editor. If there's no suitable terminal, show help and exit with code 1 | `'needs-command'`                |
| `'error'`            | Print help and exit with code 1                                                  | `'needs-command'`                |
| `'none'`             | Return the common arguments, with no command property                            | `'parsed'`, with `command: null` |

`'none'` also puts a no-command choice in the editor. `ta.meta()` tells you if that's what the user picked. These policies only matter when your program has commands. The user can still ask for `--interactive` with any of them.

The editor needs a terminal for input and output, and `TERM` has to be set to something other than `dumb`. Setting `CI` disables it, unless its value is `''`, `'0'`, or `'false'`. If stdout is piped somewhere but stderr is a terminal, we draw on stderr. Asking for `--interactive` when there's no suitable terminal gives a usage error.

| Key                     | Action                                                              |
| ----------------------- | ------------------------------------------------------------------- |
| Up / Down               | Move through commands or fields                                     |
| Enter                   | Open a command, go to the next field, or press the selected button  |
| Tab / Shift-Tab         | Switch between commands, fields, and buttons                        |
| Space on a flag         | Toggle it; negatable flags cycle through unset, `true`, and `false` |
| Enter / Space on choice | Open the choice picker                                              |
| Ctrl-U in a field       | Clear a text field or a choice selection                            |
| Left / Right on buttons | Choose Run, Copy, or Cancel                                         |
| Ctrl-R                  | Check the values and run                                            |
| Ctrl-Y                  | Check the values and copy, then exit without running                |
| Escape                  | Return to command selection, or cancel from there                   |
| Ctrl-C                  | Cancel                                                              |

Leave a text field blank to leave the option out. Type `""` if you actually want an empty string. A single-value field strips one pair of quotes around the whole value. In a list field, separate items with spaces. Single or double quotes and backslash escapes work there too.

Inside a choice picker, type to filter across choice values, group names, and descriptions, and move with `Up`, `Down`, `PageUp`, `PageDown`, `Home`, and `End`. In a single-select picker, `Enter` picks the highlighted choice. In a multi-select picker, `Space` toggles the highlighted choice, `Ctrl-A` toggles all currently matching choices, and `Enter` confirms. `Ctrl-U` clears the filter, and `Escape` clears an active filter first or cancels and reverts to the previous selection when the filter is empty.

Sensitive values are hidden in the preview and the printed command. The clipboard copy keeps the real values, so you can run it as-is. We first try a system clipboard tool, then ask the terminal using an OSC 52 escape sequence. That can work over SSH too, but the terminal doesn't tell us whether it worked. Either way, the command is printed to stdout.

#### Remember interactive values

Set `remember` to have the editor start where you left it after the last Run or Copy. Each command keeps its own values, and the common ones are shared. Anything you give on the command line wins over what was remembered, including which command to start on.

```typescript
const program = talentedArgs({ name: 'My app', remember: true }, ta => ({
  server: ta.command('serve', 'Start the server', {
    host: ta.arg('--host', 'Host').default('localhost'),
  }),
}));
```

| `remember`             | Storage                                                   |
| ---------------------- | --------------------------------------------------------- |
| `true`                 | Default system state file                                 |
| `'/path/to/file.json'` | Your file. Relative paths start at the working directory. |
| `{ load, save }`       | Your own storage methods. You can leave out `save`.       |
| `false` or omitted     | Don't remember anything                                   |

Default file locations are:

| Platform | Path                                                    |
| -------- | ------------------------------------------------------- |
| Linux    | `~/.local/state/<name>/interactive.json`                |
| macOS    | `~/Library/Application Support/<name>/interactive.json` |
| Windows  | `%LOCALAPPDATA%\<name>\interactive.json`                |

If `XDG_STATE_HOME` is an absolute path, we use that as the base directory on any platform. `<name>` comes from your app's package name, or the `name` option if there's no package name. We lowercase it and turn characters that don't work in a directory name into hyphens. Programs from the same package share the file, so give them their own paths if you'd like them to remember different things.

We only save what you Run or Copy from the editor. Cancelling doesn't save anything, and a normal command line doesn't read or write remembered values. Sensitive and transient values are never saved. A transient value is not restored from an earlier run either, so an old state file that still has it is ignored. If the file is missing or broken, we start fresh. A failed write won't stop the command from running.

If you bring your own store, it gets the raw values under their option names, like `'--host'`. `load()` returns an object with optional `command`, `common`, and `commands` properties:

```json
{
  "command": "serve",
  "common": { "--verbose": true },
  "commands": { "serve": { "--host": "localhost" } }
}
```

Both methods can return promises. This example just keeps values in memory. Swap in your own storage if you want them to survive between runs:

```typescript
import type { TalentedArgsRemembered, TalentedArgsRememberStore } from 'talented-args';

let saved: TalentedArgsRemembered | null = null;
const remember: TalentedArgsRememberStore = {
  load: () => saved,
  save: values => {
    saved = values;
  },
};

const program = talentedArgs({ name: 'My app', remember }, ta => ({
  host: ta.arg('--host', 'Host'),
}));
```

Leave out `save()` if you only want to fill in some starting values. `load()` can return `null` or `undefined` when there's nothing to load. If your store throws an error, it comes back to your code.

You can store strings, numbers, booleans, or arrays of strings and numbers. We skip commands and options that no longer exist, values in the wrong format, and lists that no longer fit the option. For options with `.choices()`, remembered values that are no longer among the allowed choices are dropped instead of causing an error. Other text goes through the current converters again. If it doesn't convert anymore, it stays in the editor so the user can fix it.

#### Program options and help

These go in the first argument to `talentedArgs()`:

| Option                 | What it does                                            | Default                                        |
| ---------------------- | ------------------------------------------------------- | ---------------------------------------------- |
| `name`                 | Name shown in help and the editor                       | Application package name                       |
| `description`          | Program description                                     | Application package description                |
| `version`              | Version shown in help                                   | Application package version, prefixed with `v` |
| `executable`           | How to start the app, shown in help and previews        | Application script filename                    |
| `logo`                 | ASCII or Unicode logo text, as a multiline string       | Load from `logoPath` if provided               |
| `logoPath`             | UTF-8 text file containing an ASCII or Unicode logo     | No logo                                        |
| `logoPosition`         | Where to put the logo: `'right'`, `'top'` or `'bottom'` | `'right'`                                      |
| `styles`               | Colors and other text styles                            | Built-in styles                                |
| `missingCommandPolicy` | What to do when there are commands but none was picked  | `'tui'`                                        |
| `remember`             | Where the editor keeps previous values                  | `false`                                        |

We look for the nearest readable `package.json` above your app's script. That's where the name, description, and version come from unless you give them yourself. A version you pass in is shown exactly as you wrote it.

`--help` shows the program's help, and `serve --help` shows help for that command. You can also get the help as a string:

```typescript
const help = program.help(null, { width: 100, color: false, executable: 'my-app' });
const commandHelp = program.help('serve');
```

`help()` with no command gives you the program's help. The default width is 80, with colors off. For command help, use the name you'd type, like `serve`, rather than the result property, like `webServer`.

A style can be one name, an array of names, or `null`. `styles: null` turns off all the configured styles. Set one entry to `null` to turn off just that style. Anything you leave out keeps its default.

```typescript
const program = talentedArgs(
  {
    name: 'My app',
    styles: {
      banner_logo: 'magenta',
      banner_title: ['bold', 'underline'],
      accent: 'cyan',
      option_name: null,
    },
  },
  ta => ({ verbose: ta.flag('--verbose', 'Print more details') })
);
```

The style keys are `command_name`, `command_summary`, `banner_title`, `banner_description`, `banner_logo`, `banner_footer`, `section_title`, `option_name`, `option_label`, `accent`, and `error`.

You can use the usual colors, bright versions like `cyanBright`, backgrounds like `bgBlue`, and text effects: `bold`, `dim`, `italic`, `underline`, `inverse`, `hidden`, and `strikethrough`. If an array has several colors, the later ones win. The editor's controls use the terminal's default colors, with the accent for decoration.

Help uses terminal colors when it can. A non-empty `NO_COLOR` turns them off; otherwise, `FORCE_COLOR` can turn them on. Piped output is normally plain text. The editor still uses its terminal controls regardless of these color settings.

#### Customize program

`program.customize(customization)` allows you to customize the appearance of your program.

##### `customization.formatSection(content, context)`

Customize various sections of the help and of interactive mode before they are shown:

```typescript
import { formatters, talentedArgs } from 'talented-args';

const program = talentedArgs({ name: 'My app' }, ta => ({
  server: ta.command('serve', 'Start the server', { port: ta.arg('--port', 'Port', Number) }),
})).customize({
  formatSection: (content, { type, command, interactive }) => {
    if (type === 'footer' && command === 'serve') {
      content.push(
        formatters.title('Examples'),
        formatters.row('my-app serve --port 80', 'Serve on port 80'),
        formatters.row('my-app serve', 'Serve on a port picked by the system')
      );
    }
  },
});
```

`content` is the default content for that section. `context` is an object in the shape `{ type, command, interactive }`.

`command` is the command the user has invoked, or `null` if none. `interactive` is true if we're running in TUI mode.

`type` is the section type you're customizing. These are the sections, in the order they're shown (note: the interactive mode doesn't get all sections):

| `type`            | Where                       | Default value                                          |
| ----------------- | --------------------------- | ------------------------------------------------------ |
| `header`          | Help and interactive mode   | The banner                                             |
| `command`         | Command help                | The command name and details                           |
| `usage`           | Help                        | How to run the program or the command                  |
| `commands`        | Program help, with commands | The command list                                       |
| `command_options` | Command help                | The command's own options, or nothing if it has none   |
| `common_options`  | Help                        | Options outside of commands, and the built-in ones     |
| `footer`          | Help and interactive mode   | Nothing. In interactive mode, it goes under the editor |

Your hook should return a new or updated array of `ISectionContent`, or an empty array to leave the section out, or undefined/void to keep the default.

What can you put in a section?

| What to put                         | What it means                                                 |
| ----------------------------------- | ------------------------------------------------------------- |
| A string                            | Raw text, without any processing. `''` means a blank line     |
| `formatters.text(text)`             | Indented text, with some processing (eg. line wrapping)       |
| `formatters.title(text)`            | A heading, like `Usage`                                       |
| `formatters.row(name, description)` | A two-column row. Rows next to each other share their columns |
| `formatters.banner()`               | The program name, description, version and logo               |

As you can see, you can use `formatters` to create some content blocks in the talented-args style.

#### TypeScript types

The types come from what you defined. `.required()` and `.default()` make an argument property non-optional. Other arguments and command properties are optional. Groups and metadata are always there when the part of the result containing them is there.

If you need a name for the type you get back, use `TalentedParsedArgs`:

```typescript
import type { TalentedParsedArgs } from 'talented-args';

type AppArgs = TalentedParsedArgs<typeof program>;
```

For commands named `serve` and `migrate`, the metadata's `command` type is `'serve' | 'migrate' | null`. Check `args.webServer` before using its arguments. TypeScript won't know it's there just because the metadata says `serve`.

If you already have a type for your settings, `TalentedArgsGuidedShape` and `satisfies` let you check the definition against it:

```typescript
import type { TalentedArgsGuidedShape } from 'talented-args';

interface AppSettings {
  port: number;
  verbose?: boolean;
}

const program = talentedArgs(
  { name: 'My app' },
  ta => ({
    port: ta.arg('--port', 'TCP port', Number).default(8080),
    verbose: ta.flag('--verbose', 'Print more details'),
  } satisfies TalentedArgsGuidedShape<AppSettings>)
);
```

The guide checks that you defined every property, even the optional ones. You can still add more. The type you get back comes from what you actually defined. The guide doesn't decide which values the user has to give: `.required()` does that, and `.default()` fills in a value when they don't.

### Release log

#### 0.6.0-beta

- Add `.choices()` to define an enum value. Combine with `.multiple()` to allow multiple choice.

#### 0.5.0-beta

- Change the way command summary and details and presented in TUI mode. We now display the details (or summary) at the top of the right hand tab, in a separate section.

#### 0.4.2-beta

- Show the logo with its whitespace as written. Indentation, blank lines and trailing spaces are no longer trimmed.

#### 0.4.1-beta

- Add `logoPosition`, to show the logo above or below the banner text instead of on the right.

#### 0.4.0-beta

- Add `ta.rest()` for commands that pass everything after their name on to another program.
- Add `.preset()` for options whose value can be left out.
- Add `program.customize({ formatSection })` and `formatters`, to change or add to any section of the help, and the header and footer of interactive mode.

#### 0.3.4-beta

- Add `.transient()` to keep an argument out of saved interactive values without masking it.

#### 0.3.3-beta

- Change the logo alignment in TUI and CLI mode to look nicer.

#### 0.3.2-beta

- Add `logo` to provide logo text directly, with precedence over `logoPath`.

#### 0.3.1-beta

- TUI is now centered on the screen, and uses the same header as the --help screen.
- Add demo images to the README.

#### 0.3.0-beta

- New API. Args are defined in a callback, in the shape of the result, and the result is typed from the definition.
- Interactive mode for programs with commands.
- `command-line-args`, `command-line-usage`, `table-layout` and `colorette` are replaced by `util.parseArgs` from node and by `terminal-kit`.
- Invalid numbers, missing values, and unknown options are reported instead of slipping through.
- Common options are accepted after the command too.
- Interactive mode can start with what was entered the last time (`remember`).
- Interactive mode can copy the command line instead of running it.
- `missingCommandPolicy` says what a program does when it is started without a command, and `ta.meta()` puts the picked command in the result.

#### 0.2.5-beta

- Add `allowNoCommand` option

#### 0.2.4-beta

- Improve typings by supporting destination parameter names in output object (very imperfect)

#### 0.2.1-beta

- Improved typings

#### 0.2.0-beta

- Add (typed) support for multiple commands per type definition.
- Print out command name on the command-specific help screen.
- Allow user to define command details, to be shown on the command-specific screen. Backwards compatible changes.

### Stability

This library is currently in **_BETA_**. There are likely bugs, and API-s might change. It shouldn't be used by anyone but me.

The interactive mode was tested on Linux. It still has to be tried on macOS.

### License

MIT
