"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TalentedArgs = void 0;
exports.talentedArgs = talentedArgs;
const errors_1 = require("./errors");
const help_1 = require("./help");
const options_1 = require("./options");
const parser_1 = require("./parser");
const schema_1 = require("./schema");
const styling_1 = require("./styling");
/** A typed argument definition with separate synchronous and interactive entry points. */
class TalentedArgs {
    options;
    model;
    constructor(options, shape) {
        this.options = (0, options_1.resolveOptions)(options);
        this.model = (0, schema_1.compileSchema)(shape, this.options.defaultCommand, this.options.help);
    }
    /** Parse argument tokens, without node/executable prefixes, printing, or process exits. */
    parse(tokens = process.argv.slice(2)) {
        return (0, parser_1.parseTokens)(this.model, tokens, this.options);
    }
    /** Return formatted root or command help without printing it. */
    help(command = [], format) {
        const names = typeof command === 'string' ? command.trim().split(/\s+/).filter(Boolean) : command;
        return (0, help_1.renderHelp)(this.model, this.options, names, format);
    }
    /** Explicitly open the launcher, optionally prefilled with argument tokens. Cancellation rejects. */
    async interactive(tokens = []) {
        const input = (0, parser_1.readInput)(this.model, tokens, this.options);
        const { launch } = await Promise.resolve().then(() => __importStar(require('./tui')));
        return (await launch(this.model, this.options, input));
    }
    /** Parse a complete process.argv; print help/errors and exit, or await the automatic launcher. */
    async parseOrDie(argv = process.argv) {
        try {
            const tokens = argv.slice(2);
            const input = (0, parser_1.readInput)(this.model, tokens, this.options);
            const interactive = this.options.interactive === 'always' ||
                (this.options.interactive === 'auto' &&
                    !input.explicitCommand &&
                    this.model.defaultCommand === undefined);
            if (interactive) {
                const { launch } = await Promise.resolve().then(() => __importStar(require('./tui')));
                return (await launch(this.model, this.options, input));
            }
            if (!input.command && this.model.commands.length && this.model.defaultCommand !== null) {
                throw new errors_1.UsageError('Choose a command or configure a default action', 'MISSING_COMMAND');
            }
            return (0, parser_1.buildResult)(this.model, input);
        }
        catch (error) {
            if (!(error instanceof errors_1.TalentedArgsError))
                throw error;
            if (error instanceof errors_1.Cancelled)
                process.exit(error.exitCode);
            if (error instanceof errors_1.HelpRequested) {
                await new Promise((resolve, reject) => {
                    process.stdout.write(this.help(error.command), failure => failure ? reject(failure) : resolve());
                });
                process.exit(0);
            }
            const color = this.options.color === 'always' ||
                (this.options.color === 'auto' &&
                    !!process.stderr.isTTY &&
                    process.env.NO_COLOR === undefined &&
                    process.env.TERM !== 'dumb');
            const painter = (0, styling_1.createPainter)((0, styling_1.resolveStyles)(this.options.styles), color);
            let message;
            try {
                message = painter.paint('error', error.message) + '\n';
            }
            finally {
                painter.dispose();
            }
            if (error instanceof errors_1.UsageError)
                message += '\n' + this.help(error.command, { width: process.stderr.columns, color });
            await new Promise((resolve, reject) => {
                process.stderr.write(message, failure => (failure ? reject(failure) : resolve()));
            });
            process.exit(error.exitCode);
        }
    }
}
exports.TalentedArgs = TalentedArgs;
function talentedArgs(options, define) {
    if (options === undefined && define === undefined) {
        return (guidedOptions, guidedDefine) => new TalentedArgs(guidedOptions, guidedDefine(schema_1.builder));
    }
    if (!options || typeof define !== 'function') {
        throw new errors_1.DefinitionError('Provide options and a schema callback, or call talentedArgs<Guide>() first');
    }
    return new TalentedArgs(options, define(schema_1.builder));
}
//# sourceMappingURL=main.js.map