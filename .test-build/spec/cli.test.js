"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_child_process_1 = require("node:child_process");
const node_path_1 = __importDefault(require("node:path"));
const node_test_1 = require("node:test");
const fixture = node_path_1.default.join(__dirname, 'fixtures/cli.js');
(0, node_test_1.test)('parseOrDie prints help/errors to the right streams and exits before application code', () => {
    const execute = (args, env = {}) => (0, node_child_process_1.spawnSync)(process.execPath, [fixture, ...args], {
        encoding: 'utf8',
        env: { ...process.env, ...env },
        timeout: 5000,
    });
    const explicit = execute(['serve', '--port', '8080', '--verbose=false']);
    strict_1.default.equal(explicit.status, 0, explicit.stderr);
    strict_1.default.equal(explicit.stderr, '');
    strict_1.default.deepEqual(JSON.parse(explicit.stdout.replace('RESULT ', '')), {
        port: 8080,
        verbose: false,
        webServer: { port: 8080, host: 'localhost', mode: 'dev' },
    });
    for (const args of [['--help'], ['serve', '-h']]) {
        const result = execute(args);
        strict_1.default.equal(result.status, 0, result.stderr);
        strict_1.default.match(result.stdout, /Fixture launcher/);
        strict_1.default.doesNotMatch(result.stdout, /RESULT/);
        strict_1.default.equal(result.stderr, '');
    }
    for (const args of [[], ['serve'], ['serve', '--port=NaN'], ['unknown'], ['--bad']]) {
        const result = execute(args);
        strict_1.default.equal(result.status, 2, result.stderr);
        strict_1.default.equal(result.stdout, '');
        strict_1.default.match(result.stderr, /Usage/);
        strict_1.default.doesNotMatch(result.stderr, /\x1b\[|RESULT/);
    }
    const root = execute([], { TA_DEFAULT: 'root' });
    strict_1.default.equal(root.status, 0, root.stderr);
    strict_1.default.equal(root.stdout, 'RESULT {}\n');
    strict_1.default.equal(root.stderr, '');
    const defaultCommand = execute(['--port', '123'], { TA_DEFAULT: 'serve' });
    strict_1.default.equal(defaultCommand.status, 0, defaultCommand.stderr);
    strict_1.default.match(defaultCommand.stdout, /"webServer"/);
    const forced = execute(['serve', '--port=80'], { TA_INTERACTIVE: 'always' });
    strict_1.default.equal(forced.status, 2);
    strict_1.default.match(forced.stderr, /needs a terminal/);
});
(0, node_test_1.test)('ordinary parsing stays silent and does not load Terminal Kit', () => {
    const result = (0, node_child_process_1.spawnSync)(process.execPath, [
        '-e',
        `
    const { talentedArgs } = require(${JSON.stringify(node_path_1.default.resolve(__dirname, '../src'))});
    const cli = talentedArgs({name:'Test',description:'',version:'1',defaultCommand:null}, ta => ({port:ta.arg(['--port'],'Port',Number)}));
    cli.parseOrDie(['node','app','--port','80']).then(args => {
      if(args.port!==80) process.exitCode=1;
      if(Object.keys(require.cache).some(file => file.includes('/terminal-kit/'))) process.exitCode=2;
    });
  `,
    ], { encoding: 'utf8', timeout: 5000 });
    strict_1.default.equal(result.status, 0, result.stderr);
    strict_1.default.equal(result.stdout, '');
    strict_1.default.equal(result.stderr, '');
});
//# sourceMappingURL=cli.test.js.map