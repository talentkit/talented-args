"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const src_1 = require("../../src");
async function main() {
    // Initialize Node's lazy TTY streams before counting their own SIGWINCH listeners.
    strict_1.default.equal(process.stdout.isTTY, true);
    strict_1.default.equal(process.stderr.isTTY, true);
    const cli = (0, src_1.talentedArgs)({
        name: 'Fixture launcher',
        description: 'Repeated launcher',
        version: '1',
        defaultCommand: null,
    }, ta => ({
        port: ta.arg(['--port'], 'Port', Number),
    }));
    const events = ['exit', 'beforeExit', 'asyncExit', 'SIGWINCH', 'SIGINT', 'SIGTERM', 'SIGHUP'];
    const snapshot = () => [
        ...events.map(event => process.listenerCount(event)),
        process.stdin.listenerCount('data'),
        process.stderr.listenerCount('resize'),
    ];
    const before = snapshot();
    for (let index = 0; index < 2; index++) {
        try {
            await cli.interactive();
        }
        catch (error) {
            if (!(error instanceof src_1.Cancelled))
                throw error;
        }
        strict_1.default.deepEqual(snapshot(), before);
        strict_1.default.equal(!!process.stdin.isRaw, false);
        console.log('CLOSED ' + index);
    }
    console.log('RESULT {}');
}
main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
//# sourceMappingURL=lifecycle.js.map