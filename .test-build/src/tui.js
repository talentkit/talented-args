"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.launch = launch;
const errors_1 = require("./errors");
const help_1 = require("./help");
const parser_1 = require("./parser");
const schema_1 = require("./schema");
const styling_1 = require("./styling");
const terminal_1 = require("./terminal");
/** The launcher edits raw values; buildResult performs exactly the same conversion as parse(). */
async function launch(model, options, seed) {
    const ci = process.env.CI && !['0', 'false'].includes(process.env.CI);
    if (!process.stdin.isTTY || !process.stderr.isTTY || process.env.TERM === 'dumb' || ci) {
        throw new errors_1.UsageError('Interactive mode needs a terminal. Choose a command, configure a default, or use --help.', 'INTERACTIVE_UNAVAILABLE', seed.command?.names);
    }
    const kit = (0, terminal_1.terminalKit)();
    const logo = (0, help_1.readLogo)(options);
    const styles = (0, styling_1.resolveStyles)(options.styles);
    const color = options.color === 'always' || (options.color === 'auto' && process.env.NO_COLOR === undefined);
    const painter = (0, styling_1.createPainter)(styles, color);
    const managed = (0, terminal_1.createTerminal)(process.stderr, true);
    const term = managed.terminal;
    const wasRaw = process.stdin.isRaw;
    const wasFlowing = process.stdin.readableFlowing;
    const input = { ...seed, values: new Map(seed.values) };
    const drafts = new Map();
    let document;
    let menu;
    let fields = [];
    let controls = [];
    let runButton;
    let page = 0;
    let pageSize = 1;
    let focus = 'commands';
    let message = '';
    let settled = false;
    let scheduled = false;
    let usable = true;
    let resolveResult;
    let rejectResult;
    function fail(error) {
        if (settled)
            return;
        settled = true;
        rejectResult(error);
    }
    function uniqueBindings() {
        return (0, schema_1.displayBindings)(model, input.command);
    }
    function remember() {
        // Keep edited text even when validation fails and the document is rebuilt.
        for (const field of fields) {
            const value = String(field.widget.getValue() ?? '');
            if (field.explicit || value !== field.initial)
                drafts.set(field.binding.arg.id, value);
        }
        for (const field of fields) {
            const arg = field.binding.arg;
            const value = String(field.widget.getValue() ?? '');
            if (!field.explicit && value === field.initial)
                continue;
            if (field.select) {
                if (value === 'unset')
                    input.values.delete(arg.id);
                else {
                    const choice = arg.choices?.[Number(value.slice(1))];
                    if (choice !== undefined)
                        input.values.set(arg.id, String(choice));
                }
            }
            else if (arg.isMultiple) {
                try {
                    const list = JSON.parse(value);
                    if (!Array.isArray(list) ||
                        list.some(item => !['string', 'number', 'boolean'].includes(typeof item))) {
                        throw new Error('Expected an array of strings, numbers, or booleans');
                    }
                    input.values.set(arg.id, list.map(item => typeof item === 'boolean' && arg.kind === 'boolean' ? item : String(item)));
                }
                catch {
                    throw new errors_1.UsageError(`Enter a JSON array for ${arg.flags.join(', ')}, for example ["one","two"]`, 'INVALID_VALUE', input.command?.names, arg.flags[0]);
                }
            }
            else
                input.values.set(arg.id, value);
        }
    }
    function refresh() {
        if (scheduled || settled)
            return;
        scheduled = true;
        queueMicrotask(() => {
            scheduled = false;
            if (settled)
                return;
            try {
                render();
            }
            catch (error) {
                fail(error);
            }
        });
    }
    function showError(error) {
        if (!(error instanceof errors_1.UsageError)) {
            fail(error);
            return;
        }
        message = error.message;
        const bindings = uniqueBindings();
        const index = bindings.findIndex(binding => binding.arg.flags.includes(error.flag || ''));
        if (index >= 0) {
            focus = bindings[index].arg.id;
            page = Math.floor(index / pageSize);
        }
        refresh();
    }
    function run() {
        if (!usable || settled)
            return;
        try {
            remember();
            const result = (0, parser_1.buildResult)(model, input);
            settled = true;
            resolveResult(result);
        }
        catch (error) {
            showError(error);
        }
    }
    function commandValue(command) {
        return String(command ? model.commands.indexOf(command) + 1 : 0);
    }
    function render() {
        document?.destroy();
        fields = [];
        controls = [];
        document = term.createDocument({ noDraw: true });
        const doc = document;
        // Rebuild the layout ourselves. Resizing the old document first can draw widgets outside its buffer.
        term.off('resize', doc.onEventSourceResize);
        const text = (x, y, width, content, style = 'banner_description') => new kit.TextBox({
            parent: doc,
            x,
            y,
            width,
            height: 1,
            content: painter.paint(style, content),
            contentHasMarkup: 'ansi',
            disabled: true,
            noDraw: true,
        });
        usable = term.width >= 72 && term.height >= 18;
        if (!usable) {
            text(1, 1, Math.max(1, term.width - 2), 'Resize to at least 72 columns and 18 rows. Esc cancels.');
            doc.draw();
            return;
        }
        const logoLines = logo.split('\n');
        const showLogo = !!logo &&
            logoLines.length <= term.height - 18 &&
            Math.max(...logoLines.map(line => kit.stringWidth(line))) <= Math.floor(term.width / 3);
        const header = showLogo ? Math.max(3, logoLines.length + 1) : 3;
        const split = Math.max(24, Math.min(38, Math.floor(term.width * 0.34)));
        const right = split + 2;
        const rightWidth = term.width - right - 2;
        text(2, 0, showLogo ? Math.floor(term.width * 0.6) : term.width - 4, options.name, 'banner_title');
        text(2, 1, showLogo ? Math.floor(term.width * 0.6) : term.width - 4, options.description);
        if (options.version)
            text(2, 2, split - 2, options.version, 'banner_footer');
        if (showLogo) {
            for (let index = 0; index < logoLines.length; index++)
                text(term.width - Math.floor(term.width / 3) - 1, index, Math.floor(term.width / 3), logoLines[index], 'banner_logo');
        }
        text(2, header, split - 3, 'Commands', 'banner_title');
        text(right, header, rightWidth, `Options: ${input.command?.names.join(' ') || 'root / default'}`, 'banner_title');
        new kit.TextBox({
            parent: doc,
            x: split,
            y: header,
            width: 1,
            height: term.height - header - 4,
            content: Array(term.height - header - 4)
                .fill('│')
                .join('\n'),
            textAttr: color ? { color: 'gray' } : {},
            disabled: true,
            noDraw: true,
        });
        const start = header + 2;
        pageSize = Math.max(1, Math.floor((term.height - start - 5) / 3));
        const bindings = uniqueBindings();
        const pages = Math.max(1, Math.ceil(bindings.length / pageSize));
        page = Math.min(page, pages - 1);
        menu = new kit.ColumnMenu({
            parent: doc,
            x: 2,
            y: start,
            width: split - 3,
            pageMaxHeight: term.height - start - 5,
            items: [
                {
                    content: model.defaultCommand === null ? 'Root / default *' : 'Root / default',
                    value: '0',
                },
                ...model.commands.map((command, index) => ({
                    content: `${'  '.repeat(command.names.length - 1)}${command.descriptor.name}${command === model.defaultCommand ? ' *' : ''}`,
                    value: String(index + 1),
                })),
            ],
            blurLeftPadding: '  ',
            focusLeftPadding: '> ',
            buttonBlurAttr: { bgColor: 'default', color: 'default' },
            buttonFocusAttr: color ? (0, styling_1.styleAttributes)(styles.tui_focus) : { inverse: true },
            noDraw: true,
        });
        menu.on('itemFocus', (value, selected) => {
            if (!selected || typeof value !== 'string')
                return;
            const command = model.commands[Number(value) - 1];
            if (command === input.command)
                return;
            try {
                remember();
            }
            catch (error) {
                showError(error);
                return;
            }
            input.command = command;
            input.explicitCommand = true;
            page = 0;
            focus = 'commands';
            message = '';
            refresh();
        });
        menu.on('submit', () => {
            const first = controls[0];
            if (first)
                doc.giveFocusTo(first);
            else if (runButton)
                doc.giveFocusTo(runButton);
        });
        if (input.command?.descriptor.description) {
            new kit.TextBox({
                parent: doc,
                x: 2,
                y: term.height - 5,
                width: split - 3,
                height: 2,
                content: input.command.descriptor.description,
                wordWrap: true,
                disabled: true,
                noDraw: true,
            });
        }
        let focusedWidget;
        for (const [index, binding] of bindings
            .slice(page * pageSize, (page + 1) * pageSize)
            .entries()) {
            const arg = binding.arg;
            const y = start + index * 3;
            const flag = arg.flags.find(value => value.startsWith('--')) || arg.flags[0];
            const required = arg.isRequired && !arg.hasDefault ? ' *' : '';
            const raw = input.values.get(arg.id);
            const hint = arg.description +
                (arg.hasDefault ? ` (default: ${(0, help_1.displayValue)(arg, arg.defaultValue)})` : '');
            let widget;
            let initial = '';
            const select = !!arg.choices && !arg.isMultiple && arg.kind !== 'boolean';
            if (arg.kind === 'boolean' && !arg.isMultiple) {
                const state = raw === undefined ? 'unset' : raw ? 'on' : 'off';
                const mark = state === 'unset' ? '[ ]' : state === 'on' ? '[x]' : '[-]';
                widget = new kit.ToggleButton({
                    parent: doc,
                    x: right,
                    y,
                    content: `${mark} ${flag}${required} (${state})`,
                    value: raw === true,
                    keyBindings: { ENTER: 'toggle', ' ': 'toggle' },
                    turnedOnBlurAttr: { bgColor: 'default', color: 'default' },
                    turnedOffBlurAttr: { bgColor: 'default', color: 'default' },
                    turnedOnFocusAttr: color ? (0, styling_1.styleAttributes)(styles.tui_focus) : { inverse: true },
                    turnedOffFocusAttr: color ? (0, styling_1.styleAttributes)(styles.tui_focus) : { inverse: true },
                    noDraw: true,
                });
                widget.on('toggle', () => {
                    const current = input.values.get(arg.id);
                    if (current === undefined)
                        input.values.set(arg.id, true);
                    else if (current === true)
                        input.values.set(arg.id, false);
                    else
                        input.values.delete(arg.id);
                    focus = arg.id;
                    try {
                        remember();
                    }
                    catch (error) {
                        showError(error);
                    }
                    refresh();
                });
                text(right, y + 1, rightWidth, hint);
            }
            else {
                text(right, y, rightWidth, `${flag}${required}${arg.isMultiple ? ' [JSON list]' : ''}${arg.isSecret ? ' [hidden]' : ''}`);
                const value = drafts.get(arg.id) ??
                    (raw !== undefined
                        ? Array.isArray(raw)
                            ? JSON.stringify(raw)
                            : String(raw)
                        : arg.hasDefault
                            ? arg.format
                                ? arg.format(arg.defaultValue)
                                : arg.isMultiple
                                    ? JSON.stringify(arg.defaultValue)
                                    : String(arg.defaultValue)
                            : arg.isMultiple
                                ? '[]'
                                : '');
                const choiceIndex = arg.choices?.findIndex(choice => String(choice) === value) ?? -1;
                initial = select
                    ? (drafts.get(arg.id) ?? (choiceIndex < 0 ? 'unset' : `c${choiceIndex}`))
                    : value;
                widget = new kit.LabeledInput({
                    parent: doc,
                    x: right,
                    y: y + 1,
                    width: rightWidth,
                    value: initial,
                    type: select ? 'select' : 'text',
                    height: 1,
                    inputKeyBindings: select
                        ? undefined
                        : {
                            ...kit.LabeledInput.prototype.editableTextBoxKeyBindings,
                            CTRL_A: 'startOfLine',
                            CTRL_U: 'deleteLine',
                        },
                    items: select
                        ? [
                            { content: '(unset)', value: 'unset' },
                            ...arg.choices.map((choice, choiceIndex) => ({
                                content: arg.isSecret ? '(hidden)' : String(choice),
                                value: `c${choiceIndex}`,
                            })),
                        ]
                        : undefined,
                    hiddenContent: arg.isSecret,
                    textAttr: { bgColor: 'default', color: 'default' },
                    buttonBlurAttr: { bgColor: 'default', color: 'default' },
                    buttonFocusAttr: color ? (0, styling_1.styleAttributes)(styles.tui_focus) : { inverse: true },
                    buttonSubmittedAttr: { bgColor: 'default', color: 'default' },
                    buttonDisabledAttr: { bgColor: 'default', color: 'default', dim: true },
                    voidAttr: { bgColor: 'default', color: 'default' },
                    noDraw: true,
                });
                text(right, y + 2, rightWidth, hint);
            }
            widget.on('focus', selected => {
                if (selected)
                    focus = arg.id;
            });
            controls.push(widget);
            if (focus === arg.id)
                focusedWidget = widget;
            if (arg.kind !== 'boolean' || arg.isMultiple) {
                const field = { binding, widget, initial, explicit: drafts.has(arg.id), select };
                fields.push(field);
                widget.on('submit', () => {
                    field.explicit = true;
                    try {
                        remember();
                        message = '';
                        doc.focusNext();
                    }
                    catch (error) {
                        showError(error);
                    }
                });
            }
            else {
                // Keep boolean widgets available for focus/reset without treating their labels as raw input.
                widget.on('submit', () => {
                    focus = arg.id;
                });
            }
        }
        runButton = new kit.Button({
            parent: doc,
            x: right,
            y: term.height - 4,
            content: ' Run [F5] ',
            blurAttr: color ? (0, styling_1.styleAttributes)(styles.tui_focus) : { inverse: true },
            focusAttr: color ? (0, styling_1.styleAttributes)(styles.tui_focus) : { inverse: true, bold: true },
            noDraw: true,
        });
        runButton.on('submit', run);
        runButton.on('focus', selected => {
            if (selected)
                focus = 'run';
        });
        text(right + 14, term.height - 4, rightWidth - 14, `Options ${page + 1}/${pages}  F7/F8: page`);
        text(2, term.height - 3, term.width - 4, message || 'Tab: next  F6: panels  F2: unset  F5: run  Esc: cancel', message ? 'error' : 'banner_footer');
        menu.focusValue(commandValue(input.command));
        if (focus === 'run')
            doc.giveFocusTo(runButton);
        else if (focusedWidget)
            doc.giveFocusTo(focusedWidget);
        doc.draw();
    }
    function onKey(key) {
        if (key === 'F6' && usable) {
            const target = focus === 'commands' ? controls[0] || runButton : menu;
            if (target) {
                if (target === menu)
                    focus = 'commands';
                document?.giveFocusTo(target);
            }
            return;
        }
        if (key === 'ESCAPE' || key === 'CTRL_C') {
            fail(new errors_1.Cancelled(key === 'CTRL_C' ? 130 : 0));
            return;
        }
        if (key === 'F5') {
            run();
            return;
        }
        if (key === 'F2' && typeof focus === 'symbol') {
            input.values.delete(focus);
            drafts.delete(focus);
            fields = fields.filter(field => field.binding.arg.id !== focus);
            message = '';
            refresh();
        }
        if (key === 'F7' || key === 'F8') {
            try {
                remember();
            }
            catch (error) {
                showError(error);
                return;
            }
            const pages = Math.max(1, Math.ceil(uniqueBindings().length / pageSize));
            page = (page + (key === 'F8' ? 1 : pages - 1)) % pages;
            focus = uniqueBindings()[page * pageSize]?.arg.id || 'commands';
            refresh();
        }
    }
    function onResize() {
        try {
            remember();
        }
        catch (error) {
            showError(error);
            return;
        }
        refresh();
    }
    const signals = {
        SIGINT: () => fail(new errors_1.Cancelled(130)),
        SIGTERM: () => fail(new errors_1.Cancelled(143)),
        SIGHUP: () => fail(new errors_1.Cancelled(129)),
    };
    try {
        return await new Promise((resolve, reject) => {
            resolveResult = resolve;
            rejectResult = reject;
            try {
                term.fullscreen(true);
                render();
                term.on('key', onKey);
                term.on('resize', onResize);
                for (const [signal, listener] of Object.entries(signals))
                    process.on(signal, listener);
            }
            catch (error) {
                fail(error);
            }
        });
    }
    finally {
        document?.destroy();
        term.off('key', onKey);
        term.off('resize', onResize);
        for (const [signal, listener] of Object.entries(signals))
            process.off(signal, listener);
        term.fullscreen(false);
        try {
            await term.asyncCleanup();
        }
        finally {
            managed.dispose();
            painter.dispose();
            if (process.stdin.isTTY && process.stdin.isRaw !== wasRaw)
                process.stdin.setRawMode(!!wasRaw);
            if (wasFlowing !== true)
                process.stdin.pause();
        }
    }
}
//# sourceMappingURL=tui.js.map