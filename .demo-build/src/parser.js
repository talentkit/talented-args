"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readInput = readInput;
exports.buildResult = buildResult;
exports.parseTokens = parseTokens;
const node_util_1 = require("node:util");
const errors_1 = require("./errors");
const schema_1 = require("./schema");
/** Normalize aliases and command scopes before handing tokens to Node's parser. */
function readInput(model, tokens, options) {
    let command;
    let explicitCommand = false;
    let positionalStarted = false;
    let terminated = false;
    let requestedHelp = false;
    const normalized = [];
    const definitions = new Map();
    const names = new Map();
    const nativeOptions = Object.create(null);
    const positionalCounts = new Map();
    function emit(arg, raw) {
        let name = names.get(arg.id);
        if (!name) {
            name = `arg${names.size}`;
            names.set(arg.id, name);
            definitions.set(name, arg);
            nativeOptions[name] = {
                type: arg.kind === 'boolean' ? 'boolean' : 'string',
                multiple: arg.isMultiple,
            };
        }
        normalized.push(typeof raw === 'boolean' ? `--${raw ? '' : 'no-'}${name}` : `--${name}=${raw}`);
    }
    function emitPositional(value, current) {
        const arg = (0, schema_1.activeBindings)(model, current).find(binding => binding.arg.isPositional)?.arg;
        if (!arg) {
            throw new errors_1.UsageError(`Unexpected positional value: ${value}`, 'UNEXPECTED_POSITIONAL', command?.names);
        }
        const count = (positionalCounts.get(arg.id) || 0) + 1;
        if (!arg.isMultiple && count > 1) {
            throw new errors_1.UsageError(`Too many values for ${arg.flags.join(', ')}`, 'UNEXPECTED_POSITIONAL', command?.names);
        }
        positionalCounts.set(arg.id, count);
        emit(arg, value);
    }
    for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        const current = command || (model.defaultCommand ?? undefined);
        const bindings = (0, schema_1.activeBindings)(model, current);
        const flags = new Map();
        for (const binding of bindings) {
            for (const flag of binding.arg.flags)
                flags.set(flag, binding.arg);
        }
        if (terminated) {
            emitPositional(token, current);
            continue;
        }
        if (token === '--') {
            terminated = true;
            positionalStarted = true;
            continue;
        }
        if (/^-(?:\d|\.\d)/.test(token) &&
            bindings.some(binding => binding.arg.isPositional && binding.arg.kind === 'number')) {
            positionalStarted = true;
            emitPositional(token, current);
            continue;
        }
        if (token.startsWith('-') && token !== '-') {
            const long = token.startsWith('--');
            const parts = long ? [token] : [...token.slice(1)].map(char => `-${char}`);
            for (let partIndex = 0; partIndex < parts.length; partIndex++) {
                const part = parts[partIndex];
                const equals = part.indexOf('=');
                const flag = equals < 0 ? part : part.slice(0, equals);
                if (options.help && (flag === '--help' || flag === '-h')) {
                    requestedHelp = true;
                    continue;
                }
                let arg = flags.get(flag);
                let negated = false;
                if (!arg && flag.startsWith('--no-')) {
                    arg = flags.get(`--${flag.slice(5)}`);
                    negated = arg?.kind === 'boolean';
                    if (!negated)
                        arg = undefined;
                }
                if (!arg) {
                    throw new errors_1.UsageError(`Unknown option: ${flag}`, 'UNKNOWN_OPTION', command?.names, flag);
                }
                if (arg.kind === 'boolean') {
                    const value = equals < 0 ? !negated : part.slice(equals + 1);
                    if (typeof value === 'string' && value !== 'true' && value !== 'false') {
                        throw new errors_1.UsageError(`${flag} expects true or false`, 'INVALID_VALUE', command?.names, flag);
                    }
                    emit(arg, typeof value === 'boolean' ? value : negated ? value !== 'true' : value === 'true');
                    continue;
                }
                let value;
                if (equals >= 0)
                    value = part.slice(equals + 1);
                else if (!long && partIndex + 1 < parts.length) {
                    value = token.slice(partIndex + 2);
                    if (value.startsWith('='))
                        value = value.slice(1);
                    partIndex = parts.length;
                }
                else {
                    value = tokens[index + 1];
                    if (value === undefined ||
                        (value.startsWith('-') &&
                            value !== '-' &&
                            !(arg.kind === 'number' && /^-(?:\d|\.\d)/.test(value)))) {
                        throw new errors_1.UsageError(`${flag} requires a value`, 'MISSING_VALUE', command?.names, flag);
                    }
                    index++;
                }
                emit(arg, value);
                break;
            }
            continue;
        }
        if (!positionalStarted) {
            const child = model.commands.find(candidate => candidate.parent === command && candidate.descriptor.name === token);
            if (child) {
                command = child;
                explicitCommand = true;
                continue;
            }
        }
        if (!bindings.some(binding => binding.arg.isPositional)) {
            const available = model.commands.filter(candidate => candidate.parent === command);
            if (available.length) {
                throw new errors_1.UsageError(`Unknown command: ${token}. Choose ${available.map(candidate => candidate.descriptor.name).join(', ')}`, 'UNKNOWN_COMMAND', command?.names);
            }
        }
        positionalStarted = true;
        emitPositional(token, current);
    }
    if (requestedHelp)
        throw new errors_1.HelpRequested(command?.names);
    command ||= model.defaultCommand ?? undefined;
    const active = (0, schema_1.activeBindings)(model, command);
    const allowed = new Set(active.map(binding => binding.arg.id));
    for (const arg of definitions.values()) {
        if (!allowed.has(arg.id)) {
            throw new errors_1.UsageError(`Option ${arg.flags.join(', ')} does not belong to the selected command`, 'UNKNOWN_OPTION', command?.names);
        }
    }
    const positional = active.find(binding => binding.arg.isPositional)?.arg;
    const parsed = (0, node_util_1.parseArgs)({
        args: normalized,
        options: nativeOptions,
        allowPositionals: true,
        allowNegative: true,
        tokens: true,
    });
    const values = new Map();
    for (const token of parsed.tokens) {
        const arg = token.kind === 'option'
            ? definitions.get(token.name)
            : token.kind === 'positional'
                ? positional
                : undefined;
        if (token.kind === 'option-terminator')
            continue;
        if (!arg) {
            throw new errors_1.UsageError(`Unexpected positional value: ${token.kind === 'positional' ? token.value : ''}`, 'UNEXPECTED_POSITIONAL', command?.names);
        }
        const value = token.kind === 'positional'
            ? token.value
            : token.kind === 'option'
                ? arg.kind === 'boolean'
                    ? !token.rawName.startsWith('--no-')
                    : token.value
                : '';
        if (arg.isMultiple) {
            const previous = values.get(arg.id);
            values.set(arg.id, [...(Array.isArray(previous) ? previous : []), value]);
        }
        else {
            if (token.kind === 'positional' && values.has(arg.id)) {
                throw new errors_1.UsageError(`Too many values for ${arg.flags.join(', ')}`, 'UNEXPECTED_POSITIONAL', command?.names);
            }
            values.set(arg.id, value);
        }
    }
    return { command, explicitCommand, values };
}
/** Shared by the CLI and the TUI, including defaults, required checks, and conversion. */
function buildResult(model, input) {
    const result = {};
    const active = (0, schema_1.activeBindings)(model, input.command);
    const owners = new Set();
    for (let command = input.command; command; command = command.parent)
        owners.add(command);
    const converted = new Map();
    const secret = new Set(active.filter(binding => binding.arg.isSecret).map(binding => binding.arg.id));
    function assign(path, value, preserve = false) {
        let parent = result;
        for (const key of path.slice(0, -1)) {
            if (!Object.prototype.hasOwnProperty.call(parent, key))
                parent[key] = {};
            parent = parent[key];
        }
        const key = path[path.length - 1];
        if (!preserve || !Object.prototype.hasOwnProperty.call(parent, key))
            parent[key] = value;
    }
    for (const command of [...owners].reverse())
        assign(command.path, {}, true);
    for (const group of model.groups) {
        if (!group.owner || owners.has(group.owner))
            assign(group.path, {}, true);
    }
    for (const binding of active) {
        const arg = binding.arg;
        const flag = arg.flags.join(', ');
        const supplied = input.values.has(arg.id);
        if (!supplied && !arg.hasDefault) {
            if (arg.isRequired)
                throw new errors_1.UsageError(`Missing required argument: ${flag}`, 'MISSING_REQUIRED', input.command?.names, arg.flags[0]);
            continue;
        }
        let value = arg.defaultValue;
        if (supplied) {
            if (!converted.has(arg.id)) {
                const raw = input.values.get(arg.id);
                const items = Array.isArray(raw) ? raw : [raw];
                const parsed = [];
                for (const item of items) {
                    try {
                        const convertedItem = arg.kind === 'boolean' ? item : arg.convert(String(item));
                        if (convertedItem && typeof convertedItem === 'object' && 'then' in convertedItem) {
                            throw new errors_1.DefinitionError(`Converter for ${flag} must be synchronous`);
                        }
                        if (arg.kind === 'number' &&
                            (String(item).trim() === '' || !Number.isFinite(convertedItem))) {
                            throw new Error('Expected a finite number');
                        }
                        parsed.push(convertedItem);
                    }
                    catch (error) {
                        if (error instanceof errors_1.DefinitionError)
                            throw error;
                        const detail = !secret.has(arg.id) && error instanceof Error ? `: ${error.message}` : '';
                        throw new errors_1.UsageError(`Invalid value for ${flag}${detail}`, 'INVALID_VALUE', input.command?.names, arg.flags[0], secret.has(arg.id) ? undefined : { cause: error });
                    }
                }
                converted.set(arg.id, arg.isMultiple ? parsed : parsed[0]);
            }
            value = converted.get(arg.id);
        }
        const items = arg.isMultiple ? value : [value];
        if (arg.choices && items.some(item => !arg.choices.some(choice => Object.is(choice, item)))) {
            throw new errors_1.UsageError(`Invalid choice for ${flag}${secret.has(arg.id) ? '' : `. Choose ${arg.choices.map(String).join(', ')}`}`, 'INVALID_CHOICE', input.command?.names, arg.flags[0]);
        }
        assign(binding.path, value);
    }
    return result;
}
function parseTokens(model, tokens, options) {
    const input = readInput(model, tokens, options);
    if (!input.command && model.commands.length && model.defaultCommand !== null) {
        throw new errors_1.UsageError('Choose a command or configure a default action', 'MISSING_COMMAND');
    }
    return buildResult(model, input);
}
//# sourceMappingURL=parser.js.map