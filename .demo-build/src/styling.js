"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONSOLE_COLORS = void 0;
exports.resolveStyles = resolveStyles;
exports.createPainter = createPainter;
exports.styleAttributes = styleAttributes;
const node_stream_1 = require("node:stream");
const errors_1 = require("./errors");
const terminal_1 = require("./terminal");
exports.CONSOLE_COLORS = [
    'bold',
    'dim',
    'italic',
    'underline',
    'inverse',
    'hidden',
    'strikethrough',
    'black',
    'red',
    'green',
    'yellow',
    'blue',
    'magenta',
    'cyan',
    'white',
    'gray',
    'bgBlack',
    'bgRed',
    'bgGreen',
    'bgYellow',
    'bgBlue',
    'bgMagenta',
    'bgCyan',
    'bgWhite',
    'blackBright',
    'redBright',
    'greenBright',
    'yellowBright',
    'blueBright',
    'magentaBright',
    'cyanBright',
    'whiteBright',
    'bgBlackBright',
    'bgRedBright',
    'bgGreenBright',
    'bgYellowBright',
    'bgBlueBright',
    'bgMagentaBright',
    'bgCyanBright',
    'bgWhiteBright',
];
const defaults = {
    command_name: 'bold',
    banner_title: ['bold', 'underline'],
    banner_logo: 'cyan',
    banner_footer: 'dim',
    error: ['red', 'bold'],
    tui_focus: ['bgCyan', 'black', 'bold'],
};
function resolveStyles(styles) {
    const result = styles === null ? {} : { ...defaults, ...styles };
    for (const [key, value] of Object.entries(result)) {
        if (!(key in defaults) && !['command_summary', 'banner_description'].includes(key)) {
            throw new errors_1.DefinitionError(`Unknown style: ${key}`);
        }
        for (const style of Array.isArray(value) ? value : value ? [value] : []) {
            if (!exports.CONSOLE_COLORS.includes(style)) {
                throw new errors_1.DefinitionError(`Unknown console style: ${style}`);
            }
        }
    }
    return result;
}
function createPainter(styles, color) {
    if (!color)
        return { paint: (_key, text) => text, dispose() { } };
    const output = new node_stream_1.Writable({
        write(_chunk, _encoding, callback) {
            callback();
        },
    });
    const managed = (0, terminal_1.createTerminal)(output);
    const plain = managed.terminal.str;
    return {
        paint(key, text) {
            const value = styles[key];
            let chain = plain;
            for (let name of Array.isArray(value) ? value : value ? [value] : []) {
                if (name === 'strikethrough')
                    name = 'strike';
                else if (name.endsWith('Bright')) {
                    const base = name.slice(0, -6);
                    name = base.startsWith('bg')
                        ? `bgBright${base.slice(2)}`
                        : `bright${base[0].toUpperCase()}${base.slice(1)}`;
                }
                chain = chain[name];
            }
            return text
                .split('\n')
                .map(line => chain('%s', line))
                .join('\n');
        },
        dispose: managed.dispose,
    };
}
function styleAttributes(style) {
    const result = {};
    for (const item of Array.isArray(style) ? style : style ? [style] : []) {
        if (['bold', 'dim', 'italic', 'underline', 'inverse', 'hidden', 'strikethrough'].includes(item)) {
            result[item === 'strikethrough' ? 'strike' : item] = true;
        }
        else {
            const background = item.startsWith('bg');
            const name = background ? item.slice(2) : item;
            result[background ? 'bgColor' : 'color'] = name.endsWith('Bright')
                ? `bright${name.slice(0, -6)[0].toUpperCase()}${name.slice(1, -6)}`
                : name[0].toLowerCase() + name.slice(1);
        }
    }
    return result;
}
//# sourceMappingURL=styling.js.map