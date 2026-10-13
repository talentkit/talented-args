"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveOptions = resolveOptions;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const errors_1 = require("./errors");
const styling_1 = require("./styling");
function resolveOptions(options) {
    if (!options || typeof options !== 'object') {
        throw new errors_1.DefinitionError('Options must be an object');
    }
    if (options.interactive !== undefined &&
        !['auto', 'always', 'never'].includes(options.interactive)) {
        throw new errors_1.DefinitionError('interactive must be auto, always, or never');
    }
    if (options.color !== undefined && !['auto', 'always', 'never'].includes(options.color)) {
        throw new errors_1.DefinitionError('color must be auto, always, or never');
    }
    (0, styling_1.resolveStyles)(options.styles);
    let metadata = {};
    if (options.name === undefined ||
        options.description === undefined ||
        options.version === undefined) {
        let directory = node_path_1.default.dirname(require.main?.filename || process.argv[1] || node_path_1.default.join(process.cwd(), 'app'));
        while (true) {
            const filename = node_path_1.default.join(directory, 'package.json');
            try {
                metadata = JSON.parse(node_fs_1.default.readFileSync(filename, 'utf8'));
                break;
            }
            catch (error) {
                if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') {
                    throw new errors_1.DefinitionError(`Cannot read application metadata: ${filename}`, {
                        cause: error,
                    });
                }
            }
            const parent = node_path_1.default.dirname(directory);
            if (directory === parent)
                break;
            directory = parent;
        }
    }
    return Object.freeze({
        ...options,
        name: options.name ?? metadata.name ?? node_path_1.default.basename(process.argv[1] || 'app'),
        executable: options.executable ?? node_path_1.default.basename(process.argv[1] || 'app'),
        description: options.description ?? metadata.description ?? '',
        version: options.version ?? metadata.version,
        styles: options.styles === null ? null : Object.freeze({ ...options.styles }),
        interactive: options.interactive ?? 'auto',
        help: options.help ?? true,
        color: options.color ?? 'auto',
    });
}
//# sourceMappingURL=options.js.map