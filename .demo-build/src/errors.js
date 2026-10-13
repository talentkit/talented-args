"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Cancelled = exports.HelpRequested = exports.UsageError = exports.DefinitionError = exports.TalentedArgsError = void 0;
/** Base error for invalid CLI definitions, user input, help, and cancellation. */
class TalentedArgsError extends Error {
    code;
    exitCode;
    constructor(message, code, exitCode, options) {
        super(message, options);
        this.code = code;
        this.exitCode = exitCode;
        this.name = new.target.name;
    }
}
exports.TalentedArgsError = TalentedArgsError;
class DefinitionError extends TalentedArgsError {
    constructor(message, options) {
        super(message, 'INVALID_DEFINITION', 1, options);
    }
}
exports.DefinitionError = DefinitionError;
class UsageError extends TalentedArgsError {
    command;
    flag;
    constructor(message, code = 'INVALID_ARGUMENT', command = [], flag, options) {
        super(message, code, 2, options);
        this.command = command;
        this.flag = flag;
    }
}
exports.UsageError = UsageError;
class HelpRequested extends TalentedArgsError {
    command;
    constructor(command = []) {
        super('Help requested', 'HELP_REQUESTED', 0);
        this.command = command;
    }
}
exports.HelpRequested = HelpRequested;
class Cancelled extends TalentedArgsError {
    constructor(exitCode = 0) {
        super('Cancelled', 'CANCELLED', exitCode);
    }
}
exports.Cancelled = Cancelled;
//# sourceMappingURL=errors.js.map