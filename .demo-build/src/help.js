"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.readLogo = readLogo;
exports.displayValue = displayValue;
exports.renderHelp = renderHelp;
const node_fs_1 = __importDefault(require("node:fs"));
const errors_1 = require("./errors");
const schema_1 = require("./schema");
const styling_1 = require("./styling");
const terminal_1 = require("./terminal");
function readLogo(options) {
    if (!options.logo_path)
        return '';
    try {
        return node_fs_1.default.readFileSync(options.logo_path, 'utf8').replace(/\r\n/g, '\n').trimEnd();
    }
    catch (error) {
        throw new errors_1.DefinitionError(`Cannot read logo: ${options.logo_path}`, { cause: error });
    }
}
function displayValue(arg, value) {
    if (arg.isSecret)
        return '(hidden)';
    if (arg.format)
        return arg.format(value);
    if (Array.isArray(value))
        return JSON.stringify(value);
    return String(value);
}
function renderHelp(model, options, names = [], format = {}) {
    const command = names.length
        ? model.commands.find(candidate => candidate.names.join(' ') === names.join(' '))
        : undefined;
    if (names.length && !command)
        throw new errors_1.UsageError(`Unknown command: ${names.join(' ')}`, 'UNKNOWN_COMMAND');
    const width = Math.max(20, Math.floor(format.width ?? process.stdout.columns ?? 80));
    const color = format.color ??
        (options.color === 'always' ||
            (options.color === 'auto' &&
                !!process.stdout.isTTY &&
                process.env.NO_COLOR === undefined &&
                process.env.TERM !== 'dumb'));
    const kit = (0, terminal_1.terminalKit)();
    const painter = (0, styling_1.createPainter)((0, styling_1.resolveStyles)(options.styles), color);
    const lines = [];
    const wrap = (text, available) => kit.wordWrapAnsi(text, Math.max(1, available)).map(line => line.trimEnd());
    try {
        const logo = readLogo(options);
        const logoLines = logo ? logo.split('\n') : [];
        const logoWidth = Math.max(0, ...logoLines.map(line => kit.stringWidth(line)));
        const leftWidth = logo && width - logoWidth - 4 >= 24 ? Math.min(48, width - logoWidth - 4) : width - 4;
        const banner = [
            ...wrap(options.name, leftWidth).map(line => painter.paint('banner_title', line)),
            '',
            ...wrap(options.description, leftWidth).map(line => painter.paint('banner_description', line)),
            ...(options.version ? ['', painter.paint('banner_footer', options.version)] : []),
        ];
        if (logo && leftWidth < width - 4) {
            for (let index = 0; index < Math.max(banner.length, logoLines.length); index++) {
                const left = banner[index] || '';
                lines.push(`  ${left}${' '.repeat(Math.max(0, leftWidth - kit.stringWidth(left) + 2))}${painter.paint('banner_logo', logoLines[index] || '')}`);
            }
        }
        else {
            lines.push(...banner.map(line => `  ${line}`));
            if (logo && logoWidth <= width - 4)
                lines.push('', ...logoLines.map(line => `  ${painter.paint('banner_logo', line)}`));
        }
        const children = model.commands.filter(candidate => candidate.parent === command);
        lines.push('', 'Usage', ...wrap(`${options.executable}${names.length ? ` ${names.join(' ')}` : ''} [options]${children.length ? ' <command>' : ''}`, width - 4).map(line => `  ${line}`));
        if (command) {
            lines.push('', `Command: ${names.join(' ')}`, ...wrap(command.descriptor.options.details || command.descriptor.description, width - 4).map(line => `  ${line}`));
        }
        if (children.length) {
            lines.push('', 'Commands');
            for (const child of children) {
                const suffix = child === model.defaultCommand ? ' (default)' : '';
                lines.push(`  ${painter.paint('command_name', child.descriptor.name + suffix)}`, ...wrap(child.descriptor.description, width - 6).map(line => `    ${painter.paint('command_summary', line)}`));
            }
        }
        const unique = (0, schema_1.displayBindings)(model, command).map(binding => binding.arg);
        if (unique.length || options.help)
            lines.push('', 'Options');
        const rows = unique.map(arg => {
            const annotations = [
                arg.isRequired && !arg.hasDefault ? 'required' : '',
                arg.hasDefault ? `default: ${displayValue(arg, arg.defaultValue)}` : '',
                arg.isMultiple ? 'repeatable' : '',
                arg.isPositional ? 'also positional' : '',
                arg.choices && !arg.isSecret ? `choices: ${arg.choices.map(String).join(', ')}` : '',
            ].filter(Boolean);
            return [
                arg.flags.join(', ') + (arg.kind === 'boolean' ? '' : ` <${arg.label || arg.kind}>`),
                arg.description + (annotations.length ? ` (${annotations.join('; ')})` : ''),
            ];
        });
        if (options.help)
            rows.push(['-h, --help', 'Show help']);
        const labelWidth = Math.min(Math.floor((width - 6) * 0.45), Math.max(0, ...rows.map(row => kit.stringWidth(row[0]))));
        for (const [label, description] of rows) {
            const left = wrap(label, labelWidth);
            const right = wrap(description, width - labelWidth - 6);
            for (let index = 0; index < Math.max(left.length, right.length); index++) {
                const leftLine = left[index] || '';
                lines.push(`  ${leftLine}${' '.repeat(Math.max(0, labelWidth - kit.stringWidth(leftLine) + 2))}${right[index] || ''}`);
            }
        }
        return lines.map(line => line.trimEnd()).join('\n') + '\n';
    }
    finally {
        painter.dispose();
    }
}
//# sourceMappingURL=help.js.map