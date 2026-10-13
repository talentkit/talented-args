"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Cancelled = exports.HelpRequested = exports.UsageError = exports.DefinitionError = exports.TalentedArgsError = exports.Command = exports.Arg = exports.TalentedArgs = exports.default = exports.talentedArgs = void 0;
var main_1 = require("./main");
Object.defineProperty(exports, "talentedArgs", { enumerable: true, get: function () { return main_1.talentedArgs; } });
Object.defineProperty(exports, "default", { enumerable: true, get: function () { return main_1.talentedArgs; } });
Object.defineProperty(exports, "TalentedArgs", { enumerable: true, get: function () { return main_1.TalentedArgs; } });
var schema_1 = require("./schema");
Object.defineProperty(exports, "Arg", { enumerable: true, get: function () { return schema_1.Arg; } });
Object.defineProperty(exports, "Command", { enumerable: true, get: function () { return schema_1.Command; } });
var errors_1 = require("./errors");
Object.defineProperty(exports, "TalentedArgsError", { enumerable: true, get: function () { return errors_1.TalentedArgsError; } });
Object.defineProperty(exports, "DefinitionError", { enumerable: true, get: function () { return errors_1.DefinitionError; } });
Object.defineProperty(exports, "UsageError", { enumerable: true, get: function () { return errors_1.UsageError; } });
Object.defineProperty(exports, "HelpRequested", { enumerable: true, get: function () { return errors_1.HelpRequested; } });
Object.defineProperty(exports, "Cancelled", { enumerable: true, get: function () { return errors_1.Cancelled; } });
//# sourceMappingURL=index.js.map