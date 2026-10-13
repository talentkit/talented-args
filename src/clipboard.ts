import { spawn } from 'node:child_process';

import { ITerminalOutput } from './terminal';

/**
 * Clipboard support for terminal programs.
 * System clipboard tools can report success. If no tool succeeds, use the terminal's OSC 52
 * escape sequence. Terminal copying can work over SSH but provides no confirmation.
 */

/** Maximum wait for a clipboard tool, in milliseconds. */
const TOOL_TIMEOUT_MS = 2000;

/** Clipboard commands to try for the platform and available display environment. */
export function clipboardTools(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): (readonly [string, ...string[]])[] {
  if (platform === 'darwin') {
    return [['pbcopy']];
  }
  if (platform === 'win32') {
    return [['clip']];
  }
  const tools: (readonly [string, ...string[]])[] = [];
  if (env['WAYLAND_DISPLAY']) {
    tools.push(['wl-copy']);
  }
  if (env['DISPLAY']) {
    tools.push(['xclip', '-selection', 'clipboard'], ['xsel', '--clipboard', '--input']);
  }
  if (env['WSL_DISTRO_NAME']) {
    tools.push(['clip.exe']);
  }
  return tools;
}

/** Write text to a clipboard tool. Returns `true` when it exits successfully. */
function runTool(
  [command, ...args]: readonly [string, ...string[]],
  text: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<boolean> {
  return new Promise(resolve => {
    // Ignore tool output. X11 clipboard tools can remain in the background,
    // which would keep stdout and stderr pipes open after copying.
    const child = spawn(command, args, {
      env,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    });
    // Use a timer we can clear when spawning fails, so missing tools leave no pending timeout.
    const timer = setTimeout(() => child.kill(), timeoutMs).unref();
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    child.on('error', () => finish(false));
    child.on('exit', code => finish(code === 0));
    // Ignore stdin errors from missing or stopped tools; process events report whether copying succeeded.
    child.stdin.on('error', () => undefined);
    child.stdin.end(text);
  });
}

/** OSC 52 escape sequence requesting a terminal clipboard copy. */
export function clipboardEscape(text: string): string {
  return `\x1b]52;c;${Buffer.from(text, 'utf8').toString('base64')}\x07`;
}

/**
 * Copy text using a system clipboard tool, falling back to OSC 52.
 * Returns `true` only when a tool reports success. OSC 52 provides no confirmation.
 */
export async function copyToClipboard(
  text: string,
  terminal: ITerminalOutput,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  toolTimeoutMs = TOOL_TIMEOUT_MS
): Promise<boolean> {
  for (const tool of clipboardTools(platform, env)) {
    if (await runTool(tool, text, env, toolTimeoutMs)) {
      return true;
    }
  }
  // Skip OSC 52 on the Linux console, which would display the sequence as text.
  if (env['TERM'] !== 'linux') {
    await new Promise<void>(resolve => {
      terminal.write(clipboardEscape(text), () => resolve());
    });
  }
  return false;
}
