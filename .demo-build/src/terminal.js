"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.terminalKit = terminalKit;
exports.createTerminal = createTerminal;
let library;
function terminalKit() {
    // Parsing ordinary command lines never loads the terminal renderer.
    return (library ||= require('terminal-kit'));
}
function createTerminal(output, interactive = false) {
    const events = ['exit', 'asyncExit', 'beforeExit', 'SIGWINCH'];
    const emitter = process;
    const previous = events.map(event => new Set(emitter.listeners(event)));
    const resizeListeners = new Set(output.listeners('resize'));
    const terminal = terminalKit().createTerminal({
        stdin: process.stdin,
        stdout: output,
        stderr: process.stderr,
        generic: interactive ? process.env.TERM || 'xterm-256color' : 'xterm-256color',
        appId: '',
        appName: '',
        isTTY: interactive,
    });
    const added = events.map((event, index) => emitter.listeners(event).filter(listener => !previous[index].has(listener)));
    const resizeAdded = output
        .listeners('resize')
        .filter(listener => !resizeListeners.has(listener));
    return {
        terminal,
        dispose() {
            // Terminal Kit registers process hooks even for string formatting. Remove only this instance's hooks.
            terminal.shutdown = true;
            for (let index = 0; index < events.length; index++) {
                for (const listener of added[index])
                    emitter.removeListener(events[index], listener);
            }
            for (const listener of resizeAdded)
                output.removeListener('resize', listener);
        },
    };
}
//# sourceMappingURL=terminal.js.map