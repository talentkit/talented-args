"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_child_process_1 = require("node:child_process");
const node_path_1 = __importDefault(require("node:path"));
const node_test_1 = require("node:test");
const python = (0, node_child_process_1.spawnSync)('python3', ['--version']);
const supported = process.platform !== 'win32' && python.status === 0;
(0, node_test_1.test)('real terminal: edit, validate, resize, select commands, run, and restore after cancellation', { skip: !supported, timeout: 60000 }, () => {
    const result = (0, node_child_process_1.spawnSync)('python3', [
        node_path_1.default.resolve('spec/support/tui_probe.py'),
        process.execPath,
        node_path_1.default.join(__dirname, 'fixtures/cli.js'),
    ], {
        encoding: 'utf8',
        timeout: 55000,
    });
    strict_1.default.equal(result.status, 0, result.stderr + result.stdout);
    strict_1.default.match(result.stdout, /All terminal scenarios passed/);
});
//# sourceMappingURL=tui.test.js.map