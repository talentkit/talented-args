"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const node_path_1 = __importDefault(require("node:path"));
const src_1 = require("../src");
(0, node_test_1.test)('root and command help include branding, aliases, defaults, choices, and scoped descriptions', () => {
    const cli = (0, src_1.talentedArgs)({
        name: 'Example product',
        description: 'An example product description with Unicode 日本語 and a long explanation.',
        version: '1.2.3',
        logo_path: node_path_1.default.resolve('tester/my_ascii.txt'),
    }, ta => ({
        verbose: ta.arg(['-v', '--verbose'], 'Verbose', Boolean),
        serve: ta.command('serve', 'Start a server', {
            port: ta.arg(['-p', '--port'], 'Port', Number).required(),
            mode: ta.arg(['--mode'], 'Mode').choices(['dev', 'live']).default('dev'),
            secret: ta.arg(['--secret'], 'Secret').secret().default('private-token'),
        }, { details: 'Detailed server instructions\nMore instructions' }),
        export: ta.command('export', 'Export content', {}),
    }));
    const root = cli.help([], { color: false });
    strict_1.default.match(root, /Example product/);
    strict_1.default.match(root, /1\.2\.3/);
    strict_1.default.match(root, /Start a server/);
    strict_1.default.match(root, /Export content/);
    strict_1.default.doesNotMatch(root, /--port/);
    const command = cli.help('serve', { color: false, width: 120 });
    strict_1.default.match(command, /Detailed server instructions/);
    strict_1.default.match(command, /More instructions/);
    strict_1.default.match(command, /--verbose/);
    strict_1.default.match(command, /--port/);
    strict_1.default.match(command, /required/);
    strict_1.default.match(command, /default: dev/);
    strict_1.default.match(command, /choices: dev, live/);
    strict_1.default.doesNotMatch(command, /Export content|private-token/);
    strict_1.default.match(command, /hidden/);
});
(0, node_test_1.test)('help respects widths, color configuration, literal markup, and leaves process hooks unchanged', () => {
    const cli = (0, src_1.talentedArgs)({
        name: 'A ^r literal name %s',
        description: 'A very long description that should wrap across several lines without overflow.',
        version: '1',
        styles: { banner_title: ['redBright', 'bold'], banner_logo: 'bgBlueBright' },
    }, ta => ({
        option: ta.arg(['--an-extremely-long-option-name'], 'A long description of a complicated option that needs to wrap.'),
    }));
    const before = ['exit', 'beforeExit', 'asyncExit', 'SIGWINCH'].map(event => process.listenerCount(event));
    const plain = cli.help([], { width: 28, color: false });
    for (const line of plain.split('\n'))
        strict_1.default.ok(line.length <= 28, line);
    strict_1.default.doesNotMatch(plain, /\x1b\[/);
    const styled = cli.help([], { color: true });
    strict_1.default.match(styled, /\x1b\[/);
    strict_1.default.match(styled, /A \^r literal name %s/);
    strict_1.default.deepEqual(['exit', 'beforeExit', 'asyncExit', 'SIGWINCH'].map(event => process.listenerCount(event)), before);
    strict_1.default.throws(() => (0, src_1.talentedArgs)({ styles: { banner_title: 'invalid' } }, () => ({})), src_1.DefinitionError);
});
(0, node_test_1.test)('shared rows retain required constraints and mask every active copy of a secret', () => {
    const cli = (0, src_1.talentedArgs)({ name: 'App', description: '', version: '1' }, ta => {
        const port = ta.arg(['--port'], 'Port', Number);
        const token = ta.arg(['--token'], 'Token').default('private-token');
        return {
            port: port.required(),
            token,
            serve: ta.command('serve', 'Serve', { port, token: token.secret() }),
        };
    });
    const help = cli.help('serve', { color: false });
    strict_1.default.match(help, /required/);
    strict_1.default.doesNotMatch(help, /private-token/);
    strict_1.default.match(help, /hidden/);
});
//# sourceMappingURL=help.test.js.map