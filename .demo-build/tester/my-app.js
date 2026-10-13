"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_path_1 = __importDefault(require("node:path"));
const src_1 = require("../src");
async function main() {
    const args = await (0, src_1.talentedArgs)({
        name: 'My awesome app',
        description: 'A standalone CLI with branded help and inferred arguments.',
        version: '1.0.0',
        defaultCommand: null,
        logo_path: node_path_1.default.resolve(process.cwd(), 'tester/my_ascii.txt'),
        styles: { banner_title: ['bold', 'redBright'], banner_logo: 'red' },
    }, ta => ({
        settings: {
            message: ta.arg(['-m', '--message'], 'Message to display'),
            count: ta.arg(['-c', '--count'], 'Number of repetitions', Number).default(1),
        },
    })).parseOrDie();
    console.log(args);
}
main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
//# sourceMappingURL=my-app.js.map