"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.builder = exports.Command = exports.Arg = void 0;
exports.activeBindings = activeBindings;
exports.displayBindings = displayBindings;
exports.compileSchema = compileSchema;
const errors_1 = require("./errors");
/** Every modifier returns a new definition with the same input identity. */
class Arg {
    definition;
    constructor(definition) {
        this.definition = definition;
        Object.freeze(this);
    }
    required() {
        return new Arg(Object.freeze({ ...this.definition, isRequired: true }));
    }
    default(value) {
        return new Arg(Object.freeze({ ...this.definition, hasDefault: true, defaultValue: value }));
    }
    multiple() {
        if (this.definition.isMultiple) {
            throw new errors_1.DefinitionError('An argument can only be made multiple once');
        }
        if (this.definition.hasDefault) {
            throw new errors_1.DefinitionError('Call .multiple() before .default()');
        }
        return new Arg(Object.freeze({ ...this.definition, isMultiple: true }));
    }
    positional() {
        if (this.definition.kind === 'boolean') {
            throw new errors_1.DefinitionError('Boolean switches cannot be positional');
        }
        return new Arg(Object.freeze({ ...this.definition, isPositional: true }));
    }
    choices(values) {
        if (!values.length || this.definition.isMultiple) {
            throw new errors_1.DefinitionError('Provide non-empty choices before .multiple()');
        }
        if (values.some(value => !['string', 'number', 'boolean'].includes(typeof value))) {
            throw new errors_1.DefinitionError('Choices must be strings, numbers, or booleans');
        }
        return new Arg(Object.freeze({ ...this.definition, choices: Object.freeze([...values]) }));
    }
    secret() {
        return new Arg(Object.freeze({ ...this.definition, isSecret: true }));
    }
    label(value) {
        return new Arg(Object.freeze({ ...this.definition, label: value }));
    }
    format(format) {
        return new Arg(Object.freeze({ ...this.definition, format: value => format(value) }));
    }
}
exports.Arg = Arg;
class Command {
    name;
    description;
    shape;
    options;
    isDefault;
    constructor(name, description, shape, options = {}, isDefault = false) {
        this.name = name;
        this.description = description;
        this.shape = shape;
        this.options = options;
        this.isDefault = isDefault;
        Object.freeze(this);
    }
    default() {
        return new Command(this.name, this.description, this.shape, this.options, true);
    }
}
exports.Command = Command;
exports.builder = {
    arg(flags, description, convert) {
        const converter = convert ?? String;
        if (!flags.length || new Set(flags).size !== flags.length) {
            throw new errors_1.DefinitionError('An argument needs one or more unique flag names');
        }
        for (const flag of flags) {
            if (!/^--[^\s=-][^\s=]*$/.test(flag) && !/^-[^\d\s-]$/.test(flag)) {
                throw new errors_1.DefinitionError(`Invalid flag name: ${flag}`);
            }
        }
        const definition = Object.freeze({
            id: Symbol(flags[0]),
            flags: Object.freeze([...flags]),
            description,
            kind: converter === Boolean ? 'boolean' : converter === Number ? 'number' : 'string',
            convert: converter,
            isRequired: false,
            hasDefault: false,
            isMultiple: false,
            isPositional: false,
            isSecret: false,
        });
        return new Arg(definition);
    },
    command(name, description, shape, options = {}) {
        if (!name || /[\s=]/.test(name) || name.startsWith('-')) {
            throw new errors_1.DefinitionError(`Invalid command name: ${name}`);
        }
        return new Command(name, description, shape, Object.freeze({ ...options }));
    },
};
function activeBindings(model, command) {
    const owners = new Set();
    for (let ancestor = command; ancestor; ancestor = ancestor.parent) {
        owners.add(ancestor);
    }
    return model.bindings.filter(binding => !binding.owner || owners.has(binding.owner));
}
/** One input control/help row for shared definitions, retaining required and secret constraints. */
function displayBindings(model, command) {
    const bindings = new Map();
    for (const binding of activeBindings(model, command)) {
        const previous = bindings.get(binding.arg.id);
        const representative = (binding.arg.isRequired && !binding.arg.hasDefault) || !previous ? binding : previous;
        bindings.set(binding.arg.id, {
            ...representative,
            arg: { ...representative.arg, isSecret: binding.arg.isSecret || !!previous?.arg.isSecret },
        });
    }
    return [...bindings.values()];
}
function compileSchema(shape, defaultCommand, help = true) {
    const commands = [];
    const bindings = [];
    const groups = [];
    const visiting = new Set();
    function walk(current, path, owner) {
        if (!current ||
            typeof current !== 'object' ||
            Array.isArray(current) ||
            ![Object.prototype, null].includes(Object.getPrototypeOf(current))) {
            throw new errors_1.DefinitionError(`Expected a schema object at ${path.join('.') || 'root'}`);
        }
        if (visiting.has(current)) {
            throw new errors_1.DefinitionError('Schema objects cannot contain cycles');
        }
        visiting.add(current);
        for (const [key, value] of Object.entries(current)) {
            if (['__proto__', 'constructor', 'prototype'].includes(key)) {
                throw new errors_1.DefinitionError(`Unsafe output key: ${key}`);
            }
            const valuePath = Object.freeze([...path, key]);
            if (value instanceof Arg) {
                const arg = value.definition;
                if (arg.hasDefault) {
                    if (arg.isMultiple && !Array.isArray(arg.defaultValue)) {
                        throw new errors_1.DefinitionError(`Default for ${arg.flags.join(', ')} must be an array`);
                    }
                    const defaults = arg.isMultiple ? arg.defaultValue : [arg.defaultValue];
                    if (defaults.some(item => (arg.kind === 'number' && (typeof item !== 'number' || !Number.isFinite(item))) ||
                        (arg.kind === 'boolean' && typeof item !== 'boolean') ||
                        (arg.choices && !arg.choices.some(choice => Object.is(choice, item))))) {
                        throw new errors_1.DefinitionError(`Invalid default for ${arg.flags.join(', ')}`);
                    }
                }
                bindings.push(Object.freeze({ arg: value.definition, path: valuePath, owner }));
            }
            else if (value instanceof Command) {
                if (commands.some(command => command.parent === owner && command.descriptor.name === value.name)) {
                    throw new errors_1.DefinitionError(`Duplicate command name: ${value.name}`);
                }
                const command = Object.freeze({
                    descriptor: value,
                    path: valuePath,
                    names: Object.freeze([...(owner?.names || []), value.name]),
                    parent: owner,
                });
                commands.push(command);
                walk(value.shape, valuePath, command);
            }
            else {
                groups.push({ path: valuePath, owner });
                walk(value, valuePath, owner);
            }
        }
        visiting.delete(current);
    }
    walk(shape, []);
    const markedDefaults = commands.filter(command => command.descriptor.isDefault);
    if (markedDefaults.length > 1) {
        throw new errors_1.DefinitionError('Only one command can be the default');
    }
    const selectedDefault = defaultCommand === null
        ? null
        : defaultCommand === undefined
            ? markedDefaults[0]
            : commands.find(command => command.names.join(' ') === defaultCommand);
    if (typeof defaultCommand === 'string' && !selectedDefault) {
        throw new errors_1.DefinitionError(`Unknown default command: ${defaultCommand}`);
    }
    const model = Object.freeze({
        commands: Object.freeze(commands),
        bindings: Object.freeze(bindings),
        groups: Object.freeze(groups),
        defaultCommand: selectedDefault,
    });
    for (const command of [undefined, ...commands]) {
        const flags = new Map();
        const positionals = new Set();
        for (const binding of activeBindings(model, command)) {
            for (const flag of binding.arg.flags) {
                if (help && (flag === '--help' || flag === '-h')) {
                    throw new errors_1.DefinitionError(`${flag} is reserved; set help: false to define it yourself`);
                }
                const previous = flags.get(flag);
                if (previous &&
                    (previous.arg.id !== binding.arg.id || previous.arg.isMultiple !== binding.arg.isMultiple)) {
                    throw new errors_1.DefinitionError(`Conflicting definitions for ${flag} in ${command?.names.join(' ') || 'root'}`);
                }
                flags.set(flag, binding);
            }
            if (binding.arg.isPositional)
                positionals.add(binding.arg.id);
        }
        if (positionals.size > 1) {
            throw new errors_1.DefinitionError(`Only one positional argument is allowed in ${command?.names.join(' ') || 'root'}; use .multiple() for a list`);
        }
    }
    return model;
}
//# sourceMappingURL=schema.js.map