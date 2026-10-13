"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const src_1 = require("../../src");
async function main() {
    const cli = (0, src_1.talentedArgs)({
        name: 'Fixture launcher',
        description: 'Terminal integration fixture',
        version: '1',
        interactive: process.env.TA_INTERACTIVE === 'always'
            ? 'always'
            : process.env.TA_INTERACTIVE === 'never'
                ? 'never'
                : 'auto',
        defaultCommand: process.env.TA_DEFAULT === 'root'
            ? null
            : process.env.TA_DEFAULT === 'serve'
                ? 'serve'
                : undefined,
        color: process.env.TA_COLOR === 'always' ? 'always' : 'auto',
    }, ta => {
        const port = ta.arg(['-p', '--port'], 'Port to listen on', Number);
        return {
            port,
            verbose: ta.arg(['-v', '--verbose'], 'Verbose output', Boolean),
            webServer: ta.command('serve', 'Start the server', {
                port: port.required(),
                host: ta.arg(['--host'], 'Host').default('localhost'),
                mode: ta.arg(['--mode'], 'Mode').choices(['dev', 'live']).default('dev'),
                token: ta.arg(['--token'], 'Secret token').secret(),
            }),
            migrate: ta.command('migrate', 'Manage migrations', {
                down: ta.command('down', 'Undo migrations', {
                    count: ta.arg(['--count'], 'Count', Number).positional().default(1),
                }),
            }),
            batch: ta.command('batch', 'Run a batch', {
                tags: ta.arg(['--tag'], 'Tags').multiple().default([]),
                label: ta.arg(['--label'], 'Label').default('original'),
                secret: ta.arg(['--secret'], 'Secret').secret(),
                mode: ta.arg(['--mode'], 'Mode').choices(['dev', 'live']).default('dev'),
                enabled: ta.arg(['--enabled'], 'Enable', Boolean),
                limit: ta.arg(['--limit'], 'Limit', Number).default(3),
            }),
        };
    });
    const result = await cli.parseOrDie();
    console.log('RESULT ' + JSON.stringify(result));
}
main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
//# sourceMappingURL=cli.js.map