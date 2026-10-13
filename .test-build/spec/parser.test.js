"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const src_1 = require("../src");
const branding = {
    name: 'Test app',
    description: 'Test arguments',
    version: '1',
    defaultCommand: null,
};
(0, node_test_1.test)('shared definitions preserve optional root values and validate the selected command', () => {
    let conversions = 0;
    const cli = (0, src_1.talentedArgs)(branding, ta => {
        const port = ta.arg(['-p', '--port', '--listen-port'], 'Port', value => {
            conversions++;
            return Number(value);
        });
        return {
            port,
            webServer: ta.command('serve', 'Serve', {
                port: port.required(),
                host: ta.arg(['--host'], 'Host').default('localhost'),
            }),
            other: ta.command('other', 'Other', {}),
        };
    });
    strict_1.default.deepEqual(cli.parse([]), {});
    strict_1.default.deepEqual(cli.parse(['other']), { other: {} });
    strict_1.default.throws(() => cli.parse(['serve']), (error) => error instanceof src_1.UsageError && error.code === 'MISSING_REQUIRED');
    for (const tokens of [
        ['-p', '8080', 'serve'],
        ['serve', '--port=8080'],
        ['serve', '--listen-port', '8080'],
    ]) {
        const before = conversions;
        strict_1.default.deepEqual(cli.parse(tokens), {
            port: 8080,
            webServer: { port: 8080, host: 'localhost' },
        });
        strict_1.default.equal(conversions, before + 1);
    }
    strict_1.default.deepEqual(cli.parse(['-p', '1', '--listen-port=2']), { port: 2 });
});
(0, node_test_1.test)('nested groups and empty selected commands are constructed without erasing one another', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        settings: {
            nested: { enabled: ta.arg(['--enabled'], 'Enable', Boolean) },
            maintenance: ta.command('maintain', 'Maintain', {
                empty: {},
                task: ta.command('task', 'Task', {}),
            }),
        },
    }));
    strict_1.default.deepEqual(cli.parse([]), { settings: { nested: {} } });
    strict_1.default.deepEqual(cli.parse(['maintain', 'task', '--enabled=false']), {
        settings: { nested: { enabled: false }, maintenance: { task: {}, empty: {} } },
    });
});
(0, node_test_1.test)('aliases, clusters, attached values, negative numbers, and last supplied values', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        verbose: ta.arg(['-v', '--verbose'], 'Verbose', Boolean),
        quiet: ta.arg(['-q', '--quiet'], 'Quiet', Boolean),
        port: ta.arg(['-p', '--port', '--listen-port'], 'Port', Number),
        noDefer: ta.arg(['--no-defer'], 'Do not defer', Boolean),
    }));
    strict_1.default.deepEqual(cli.parse(['-vqp123']), { verbose: true, quiet: true, port: 123 });
    strict_1.default.deepEqual(cli.parse(['-p=-3', '--no-defer']), { port: -3, noDefer: true });
    strict_1.default.deepEqual(cli.parse(['--port', '-0.5', '--verbose', '--no-verbose']), {
        port: -0.5,
        verbose: false,
    });
    strict_1.default.deepEqual(cli.parse(['--port=3', '-p4', '--listen-port', '5', '--verbose=false']), {
        port: 5,
        verbose: false,
    });
    strict_1.default.deepEqual(cli.parse([]), {});
});
(0, node_test_1.test)('literal no-prefixed flags take precedence over generated negation', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        defer: ta.arg(['--defer'], 'Defer', Boolean),
        noDefer: ta.arg(['--no-defer'], 'No defer', Boolean),
    }));
    strict_1.default.deepEqual(cli.parse(['--no-defer']), { noDefer: true });
    strict_1.default.deepEqual(cli.parse(['--no-no-defer']), { noDefer: false });
});
(0, node_test_1.test)('positionals and repeated flags retain order and flags can follow positionals', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        verbose: ta.arg(['-v'], 'Verbose', Boolean),
        seed: ta.command('seed', 'Seed', {
            ids: ta.arg(['--ids'], 'IDs').positional().multiple().required(),
        }),
        down: ta.command('down', 'Down', {
            count: ta.arg(['--count'], 'Steps', Number).positional().default(1),
        }),
    }));
    strict_1.default.deepEqual(cli.parse(['seed', 'one', '-v', '--ids', 'two', 'three']), {
        verbose: true,
        seed: { ids: ['one', 'two', 'three'] },
    });
    strict_1.default.deepEqual(cli.parse(['seed', '--', '--ids', 'two']), { seed: { ids: ['--ids', 'two'] } });
    strict_1.default.deepEqual(cli.parse(['down']), { down: { count: 1 } });
    strict_1.default.deepEqual(cli.parse(['down', '-3', '-v']), { verbose: true, down: { count: -3 } });
    strict_1.default.deepEqual(cli.parse(['down', '2', '--count=4']), { down: { count: 4 } });
    strict_1.default.throws(() => cli.parse(['down', '2', '3']), src_1.UsageError);
    strict_1.default.throws(() => cli.parse(['seed']), src_1.UsageError);
});
(0, node_test_1.test)('the terminator stops command recognition and empty values remain distinct from omission', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        host: ta.arg(['--host'], 'Host').positional(),
        enabled: ta.arg(['--enabled'], 'Enabled', Boolean),
        serve: ta.command('serve', 'Serve', {}),
    }));
    strict_1.default.deepEqual(cli.parse(['--', 'serve']), { host: 'serve' });
    strict_1.default.deepEqual(cli.parse(['--host=', '--enabled=false']), { host: '', enabled: false });
    strict_1.default.deepEqual(cli.parse([]), {});
});
(0, node_test_1.test)('independent command defaults and flags do not leak into inactive commands', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        up: ta.command('up', 'Up', { count: ta.arg(['-c', '--count'], 'Count', Number).positional() }),
        down: ta.command('down', 'Down', {
            count: ta.arg(['-c', '--count'], 'Count', Number).positional().default(1),
        }),
        string: ta.command('string', 'String', { count: ta.arg(['-c', '--count'], 'Name') }),
    }));
    strict_1.default.deepEqual(cli.parse(['up']), { up: {} });
    strict_1.default.deepEqual(cli.parse(['down']), { down: { count: 1 } });
    strict_1.default.deepEqual(cli.parse(['string', '--count', 'hello']), { string: { count: 'hello' } });
    strict_1.default.throws(() => cli.parse(['up', '--unknown']), src_1.UsageError);
});
(0, node_test_1.test)('defaults, choices, lists, custom objects, and required modifiers', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => {
        const value = ta.arg(['--value'], 'Value');
        return {
            mode: ta.arg(['--mode'], 'Mode').choices(['dev', 'live']).default('dev'),
            tags: ta.arg(['--tag'], 'Tag').choices(['a', 'b']).multiple().default([]),
            parsed: ta.arg(['--parsed'], 'Parsed', value => ({ value: value.toUpperCase() })),
            value: value.default('root'),
            run: ta.command('run', 'Run', { value: value.default('command').required() }),
        };
    });
    strict_1.default.deepEqual(cli.parse(['run', '--tag', 'a', '--tag', 'b', '--parsed', 'hello']), {
        mode: 'dev',
        tags: ['a', 'b'],
        parsed: { value: 'HELLO' },
        value: 'root',
        run: { value: 'command' },
    });
    strict_1.default.deepEqual(cli.parse(['run', '--value', 'explicit']), {
        mode: 'dev',
        tags: [],
        value: 'explicit',
        run: { value: 'explicit' },
    });
    strict_1.default.throws(() => cli.parse(['--mode', 'unknown']), src_1.UsageError);
    strict_1.default.throws(() => cli.parse(['--tag', 'c']), src_1.UsageError);
});
(0, node_test_1.test)('default commands and explicit root defaults are separate from missing commands', () => {
    const cli = (0, src_1.talentedArgs)({ ...branding, defaultCommand: undefined }, ta => ({
        server: ta
            .command('serve', 'Serve', { port: ta.arg(['--port'], 'Port', Number).default(80) })
            .default(),
        other: ta.command('other', 'Other', {}),
    }));
    strict_1.default.deepEqual(cli.parse([]), { server: { port: 80 } });
    strict_1.default.deepEqual(cli.parse(['--port', '123']), { server: { port: 123 } });
    strict_1.default.deepEqual(cli.parse(['other']), { other: {} });
    const nested = (0, src_1.talentedArgs)({ ...branding, defaultCommand: 'migrate down' }, ta => ({
        migrate: ta.command('migrate', 'Migrate', { down: ta.command('down', 'Down', {}) }),
    }));
    strict_1.default.deepEqual(nested.parse([]), { migrate: { down: {} } });
    const noDefault = (0, src_1.talentedArgs)({ ...branding, defaultCommand: undefined }, ta => ({
        run: ta.command('run', 'Run', {}),
    }));
    strict_1.default.throws(() => noDefault.parse([]), (error) => error instanceof src_1.UsageError && error.code === 'MISSING_COMMAND');
});
(0, node_test_1.test)('help precedes required validation and can be disabled', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        serve: ta.command('serve', 'Serve', { port: ta.arg(['--port'], 'Port', Number).required() }),
    }));
    strict_1.default.throws(() => cli.parse(['serve', '-h']), (error) => error instanceof src_1.HelpRequested && error.command.join(' ') === 'serve');
    strict_1.default.throws(() => cli.parse(['--help']), src_1.HelpRequested);
    const custom = (0, src_1.talentedArgs)({ ...branding, help: false }, ta => ({
        help: ta.arg(['-h', '--help'], 'Custom', Boolean),
    }));
    strict_1.default.deepEqual(custom.parse(['-h']), { help: true });
});
(0, node_test_1.test)('invalid input is structured, finite numbers are checked, and secret errors are redacted', () => {
    const cli = (0, src_1.talentedArgs)(branding, ta => ({
        port: ta.arg(['--port'], 'Port', Number),
        message: ta.arg(['--message'], 'Message'),
        secret: ta
            .arg(['--secret'], 'Secret', value => {
            throw new Error(`Invalid token ${value}`);
        })
            .secret(),
    }));
    for (const value of ['abc', '', 'Infinity', 'NaN']) {
        strict_1.default.throws(() => cli.parse([`--port=${value}`]), (error) => error instanceof src_1.UsageError && error.code === 'INVALID_VALUE' && error.exitCode === 2);
    }
    for (const tokens of [['--message'], ['--message', '--port'], ['--unknown'], ['-x']])
        strict_1.default.throws(() => cli.parse(tokens), src_1.UsageError);
    strict_1.default.throws(() => cli.parse(['--secret', 'private-token']), (error) => error instanceof src_1.UsageError &&
        !error.message.includes('private-token') &&
        error.cause === undefined);
});
(0, node_test_1.test)('definitions reject collisions, invalid defaults, cycles, and unsafe output keys', () => {
    const cases = [
        () => (0, src_1.talentedArgs)(branding, ta => ({ a: ta.arg(['--same'], 'A'), b: ta.arg(['--same'], 'B') })),
        () => (0, src_1.talentedArgs)(branding, ta => ({ help: ta.arg(['--help'], 'Help') })),
        () => (0, src_1.talentedArgs)(branding, ta => ({ count: ta.arg(['--count'], 'Count', Number).default(NaN) })),
        () => (0, src_1.talentedArgs)(branding, ta => ({
            mode: ta.arg(['--mode'], 'Mode').default('bad').choices(['good']),
        })),
        () => (0, src_1.talentedArgs)(branding, ta => ({
            a: ta.command('same', 'A', {}),
            b: ta.command('same', 'B', {}),
        })),
        () => (0, src_1.talentedArgs)(branding, ta => ({
            a: ta.command('a', 'A', {}).default(),
            b: ta.command('b', 'B', {}).default(),
        })),
        () => (0, src_1.talentedArgs)(branding, ta => ({ constructor: ta.arg(['--constructor'], 'Constructor') })),
        () => (0, src_1.talentedArgs)({ ...branding, defaultCommand: 'missing' }, () => ({})),
        () => (0, src_1.talentedArgs)(branding, ta => ({
            a: ta.arg(['--a'], 'A').positional(),
            b: ta.arg(['--b'], 'B').positional(),
        })),
    ];
    for (const create of cases)
        strict_1.default.throws(create, src_1.DefinitionError);
    const cycle = {};
    Object.assign(cycle, { cycle });
    strict_1.default.throws(() => (0, src_1.talentedArgs)(branding, () => cycle), src_1.DefinitionError);
});
//# sourceMappingURL=parser.test.js.map