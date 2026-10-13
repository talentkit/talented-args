"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const src_1 = require("../src");
const cli = (0, src_1.talentedArgs)()({ name: 'Guided' }, ta => {
    const port = ta.arg(['-p', '--port'], 'Port', Number);
    return {
        port,
        message: ta.arg(['--message'], 'Message', value => value.trim()),
        webServer: ta.command('serve', 'Serve', {
            port: port.required(),
            host: ta.arg(['--host'], 'Host').default('localhost'),
            mode: ta.arg(['--mode'], 'Mode').choices(['dev', 'live']),
        }),
        extras: ta.arg(['--extra'], 'Extra', Number).multiple().default([]),
        settings: { enabled: ta.arg(['--enabled'], 'Enable', Boolean) },
    };
});
const result = cli.parse([]);
// @ts-expect-error The optional root port must not become required.
const port = result.port;
// @ts-expect-error Unknown fields must not leak through a dictionary signature.
result.unknown;
if (result.webServer) {
    const requiredPort = result.webServer.port;
    const defaultHost = result.webServer.host;
    // @ts-expect-error A numeric port cannot be used as a string.
    const wrongPort = result.webServer.port;
}
// @ts-expect-error Every guide field must be declared.
(0, src_1.talentedArgs)()({}, ta => ({
    port: ta.arg(['--port'], 'Port', Number),
    webServer: ta.command('serve', 'Serve', { port: ta.arg(['--port'], 'Port', Number) }),
}));
(0, src_1.talentedArgs)()({}, ta => ({
    // @ts-expect-error Parser output must match the guide.
    port: ta.arg(['--port'], 'Port'),
    message: ta.arg(['--message'], 'Message'),
    webServer: ta.command('serve', 'Serve', { port: ta.arg(['--port'], 'Port', Number) }),
}));
(0, src_1.talentedArgs)()({}, ta => ({
    port: ta.arg(['--port'], 'Port', Number),
    message: ta.arg(['--message'], 'Message'),
    // @ts-expect-error Nested guide fields must also be declared.
    webServer: ta.command('serve', 'Serve', { host: ta.arg(['--host'], 'Host') }),
}));
// @ts-expect-error Defaults must match the converted value type.
(0, src_1.talentedArgs)({}, ta => ({ count: ta.arg(['--count'], 'Count', Number).default('bad') }));
// @ts-expect-error List defaults must be arrays.
(0, src_1.talentedArgs)({}, ta => ({ count: ta.arg(['--count'], 'Count', Number).multiple().default(1) }));
// @ts-expect-error Schema fields must be definitions, groups, or commands.
(0, src_1.talentedArgs)({}, () => ({ literal: 123 }));
const noGuide = (0, src_1.talentedArgs)({}, ta => ({
    count: ta.arg(['--count'], 'Count', Number).required(),
    tags: ta.arg(['--tags'], 'Tags').multiple(),
}));
//# sourceMappingURL=types.fixture.js.map