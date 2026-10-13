"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_path_1 = __importDefault(require("node:path"));
const src_1 = require("../src");
async function main() {
    const args = await (0, src_1.talentedArgs)()({
        name: 'Talented Args',
        description: 'Choose a command and edit its arguments before running.',
        version: '1.0.0-beta.1',
        executable: 'npm run demo --',
        logo_path: node_path_1.default.resolve(process.cwd(), 'tester/my_ascii.txt'),
        styles: { banner_logo: 'cyan', banner_title: ['bold', 'cyan'] },
    }, ta => {
        const port = ta.arg(['-p', '--port'], 'Port to listen on', Number);
        return {
            port,
            verbose: ta.arg(['-v', '--verbose'], 'Enable verbose output', Boolean),
            webServer: ta.command('serve', 'Start a web server', {
                port: port.required(),
                host: ta.arg(['--host'], 'Host to bind').default('localhost'),
                mode: ta
                    .arg(['--mode'], 'Server mode')
                    .choices(['development', 'production'])
                    .default('development'),
                token: ta.arg(['--token'], 'Optional access token').secret(),
            }),
            migrate: ta.command('migrate', 'Manage database migrations', {
                up: ta.command('up', 'Apply migrations', {
                    count: ta.arg(['--count'], 'Maximum number of steps', Number).positional(),
                }),
                down: ta.command('down', 'Undo migrations', {
                    count: ta.arg(['--count'], 'Number of steps to undo', Number).positional().default(1),
                }),
            }),
        };
    }).parseOrDie();
    if (args.webServer) {
        console.log(`Selected serve on ${args.webServer.host}:${args.webServer.port}`);
    }
    console.log(args);
}
main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
//# sourceMappingURL=my-command-app.js.map