import libFs from 'node:fs';
import libOs from 'node:os';
import libPath from 'node:path';

import { clipboardEscape, clipboardTools, copyToClipboard } from '../src/clipboard';
import { createFakeOutput } from './test_tools';

describe('clipboard', () => {
  it('picks the tools of the system it runs on', () => {
    expect(clipboardTools('darwin', {})).toEqual([['pbcopy']]);
    expect(clipboardTools('win32', {})).toEqual([['clip']]);
    expect(clipboardTools('linux', {})).toEqual([]);
    expect(clipboardTools('linux', { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' })).toEqual([
      ['wl-copy'],
      ['xclip', '-selection', 'clipboard'],
      ['xsel', '--clipboard', '--input'],
    ]);
    expect(clipboardTools('linux', { WSL_DISTRO_NAME: 'Ubuntu' })).toEqual([['clip.exe']]);
  });

  it('asks the terminal with OSC 52', () => {
    expect(clipboardEscape('app run --name=Žika')).toBe(
      `\x1b]52;c;${Buffer.from('app run --name=Žika').toString('base64')}\x07`
    );
  });

  describe('copying', () => {
    // These tests start real processes, whose startup time varies under load.
    // Allow ample tool and test timeouts rather than relying on fast startup.
    const PATIENT_MS = 20000;
    const TEST_TIMEOUT_MS = 60000;

    let dir: string;

    /** Create a fake clipboard command. Its script uses absolute paths because PATH contains only test tools. */
    function fakeTool(name: string, script: string) {
      const path = libPath.join(dir, name);
      libFs.writeFileSync(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    }

    /** Environment that finds only fake clipboard tools, preventing access to the real desktop clipboard. */
    function desktop(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
      return { PATH: dir, ...env };
    }

    function isRunning(pid: number): boolean {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    }

    beforeEach(() => {
      dir = libFs.mkdtempSync(libPath.join(libOs.tmpdir(), 'talented-args-clipboard-'));
    });

    afterEach(() => {
      libFs.rmSync(dir, { recursive: true, force: true });
    });

    it(
      'trusts a tool that takes the text, and leaves the terminal alone',
      async () => {
        const out = libPath.join(dir, 'clipboard.txt');
        fakeTool('xclip', `/bin/cat > '${out}'`);
        const terminal = createFakeOutput(80, 24, true);
        await expect(
          copyToClipboard(
            "app --name='a b'",
            terminal,
            desktop({ DISPLAY: ':0' }),
            'linux',
            PATIENT_MS
          )
        ).resolves.toBe(true);
        expect(libFs.readFileSync(out, 'utf8')).toBe("app --name='a b'");
        expect(terminal.written()).toBe('');
      },
      TEST_TIMEOUT_MS
    );

    it(
      'does not wait for a tool that stays in the background to hold the clipboard',
      async () => {
        const out = libPath.join(dir, 'clipboard.txt');
        const pidFile = libPath.join(dir, 'holder.pid');
        // Simulate xclip: read stdin, leave a background process serving the clipboard, then exit.
        fakeTool(
          'xclip',
          `/bin/cat > '${out}'; /bin/sleep 600 </dev/null >/dev/null 2>&1 & echo $! > '${pidFile}'; exit 0`
        );
        let holder: number | undefined;
        try {
          await expect(
            copyToClipboard(
              'app',
              createFakeOutput(80, 24, true),
              desktop({ DISPLAY: ':0' }),
              'linux',
              PATIENT_MS
            )
          ).resolves.toBe(true);
          holder = Number(libFs.readFileSync(pidFile, 'utf8'));
          // Copying finishes while the simulated clipboard server remains alive.
          expect(isRunning(holder)).toBe(true);
        } finally {
          if (holder) {
            process.kill(holder);
          }
        }
      },
      TEST_TIMEOUT_MS
    );

    it(
      'goes on to the next tool, and to the terminal, when the tools fail',
      async () => {
        const tried = libPath.join(dir, 'tried.txt');
        fakeTool('wl-copy', `echo wl-copy >> '${tried}'; exit 1`);
        fakeTool('xclip', `echo xclip >> '${tried}'; exit 1`);
        // No xsel executable is available in the test tool directory.
        const terminal = createFakeOutput(80, 24, true);
        await expect(
          copyToClipboard(
            'app',
            terminal,
            desktop({ WAYLAND_DISPLAY: 'w', DISPLAY: ':0' }),
            'linux',
            PATIENT_MS
          )
        ).resolves.toBe(false);
        expect(libFs.readFileSync(tried, 'utf8')).toBe('wl-copy\nxclip\n');
        expect(terminal.written()).toBe(clipboardEscape('app'));
      },
      TEST_TIMEOUT_MS
    );

    it(
      'gives up on a tool that hangs',
      async () => {
        // Use exec so the timeout kills sleep directly, leaving no child process behind.
        fakeTool('pbcopy', 'exec /bin/sleep 600');
        const terminal = createFakeOutput(80, 24, true);
        await expect(copyToClipboard('app', terminal, desktop({}), 'darwin', 300)).resolves.toBe(
          false
        );
        expect(terminal.written()).toBe(clipboardEscape('app'));
      },
      TEST_TIMEOUT_MS
    );

    it('does not send the code to the Linux console, which would print it', async () => {
      const terminal = createFakeOutput(80, 24, true);
      await expect(copyToClipboard('app', terminal, { TERM: 'linux' }, 'linux')).resolves.toBe(
        false
      );
      expect(terminal.written()).toBe('');
    });
  });
});
