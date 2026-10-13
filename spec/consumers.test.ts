import { TalentedArgsUsageError } from '../src';
import {
  assertProductionProtection,
  backup,
  exportData,
  generateClient,
  generateDb,
  generateOpenapiSpec,
  metadata,
  migrate,
  seederCtl,
  serve,
  stripe,
  tester,
  verifySettings,
} from './consumers/backend_clis';

/** Regression cases for command lines accepted by the AuthoredUp backend tools. */

interface IProgram<TArgs> {
  parse(tokens: readonly string[]): { kind: string; args?: TArgs; command?: string | null };
}

function args<TArgs>(program: IProgram<TArgs>, tokens: string[]): TArgs {
  const result = program.parse(tokens);
  if (result.kind !== 'parsed' || result.args === undefined) {
    throw new Error(`Expected ${JSON.stringify(tokens)} to parse, got "${result.kind}"`);
  }
  return result.args;
}

function failure(program: IProgram<unknown>, tokens: string[]): string {
  try {
    program.parse(tokens);
  } catch (err) {
    if (err instanceof TalentedArgsUsageError) {
      return `${err.code}: ${err.message}`;
    }
    throw err;
  }
  throw new Error(`Expected ${JSON.stringify(tokens)} to be rejected`);
}

describe('backend tools', () => {
  describe('migrate', () => {
    it('down takes one step unless told otherwise', () => {
      expect(args(migrate, ['down'])).toEqual({ down: { count: 1 } });
      expect(args(migrate, ['down', '3'])).toEqual({ down: { count: 3 } });
      expect(args(migrate, ['down', '--count', '3'])).toEqual({ down: { count: 3 } });
      expect(args(migrate, ['down', '--count=3', '--name', '2024_add'])).toEqual({
        down: { count: 3, name: '2024_add' },
      });

      // Numeric conversion must return a valid number rather than NaN.
      const down = args(migrate, ['down']).down;
      const steps: number | undefined = down?.count;
      expect(steps).toBe(1);
    });

    it('up and recycle leave the count out, the application has its own default', () => {
      expect(args(migrate, ['up'])).toEqual({ up: {} });
      expect(args(migrate, ['recycle'])).toEqual({ recycle: {} });
      expect(args(migrate, ['up', '5'])).toEqual({ up: { count: 5 } });
      expect(args(migrate, ['recycle', '2', '--generate-definitions'])).toEqual({
        recycle: { count: 2, generateDefinitions: true },
      });
      expect(args(migrate, ['up']).up?.count ?? Infinity).toBe(Infinity);
    });

    it('reads the flag that is literally named "no-defer"', () => {
      expect(args(migrate, ['up', '--safe-only', '--no-defer'])).toEqual({
        up: { safeOnly: true, noDefer: true },
      });
      expect(failure(migrate, ['up', '--defer'])).toMatch(
        /unknown_option: Unknown option "--defer"/
      );
    });

    it('takes the description of a new migration as a bare value', () => {
      expect(args(migrate, ['new', 'add users table'])).toEqual({
        new: { description: 'add users table' },
      });
      expect(args(migrate, ['new', '--description', 'add users table'])).toEqual({
        new: { description: 'add users table' },
      });
      expect(args(migrate, ['new'])).toEqual({ new: {} });
    });

    it('runs commands without args', () => {
      for (const command of ['list', 'deferred', 'reset', 'clean'] as const) {
        expect(args(migrate, [command])).toEqual({ [command]: {} });
        expect(failure(migrate, [command, 'extra'])).toMatch(
          /unexpected_argument: Unexpected argument "extra"/
        );
      }
    });

    it('keeps options with the commands they belong to', () => {
      expect(failure(migrate, ['down', '--safe-only'])).toMatch(/Unknown option "--safe-only"/);
      expect(failure(migrate, ['list', '--count', '1'])).toMatch(/Unknown option "--count"/);
      expect(failure(migrate, ['recycle', '--name', 'x'])).toMatch(/Unknown option "--name"/);
    });

    it('rejects what the old parser quietly turned into garbage', () => {
      expect(failure(migrate, ['down', 'three'])).toMatch(
        /invalid_value: Invalid value for "--count": "three" is not a number/
      );
      expect(failure(migrate, ['down', '--count'])).toMatch(
        /missing_value: Option "--count" needs a value/
      );
      expect(failure(migrate, ['down', '--count', ''])).toMatch(/invalid_value/);
      expect(failure(migrate, ['up', '--count', '2', '--count', '3'])).toMatch(
        /duplicate_option: Option "--count" was given more than once/
      );
      expect(failure(migrate, ['up', '1', '2'])).toMatch(
        /unexpected_argument: Unexpected argument "2"/
      );
      expect(failure(migrate, ['sideways'])).toMatch(/unknown_command: Unknown command "sideways"/);
    });

    it('asks for a command when none is given', () => {
      expect(migrate.parse([])).toEqual({ kind: 'needs-command' });
      expect(migrate.parse(['--help'])).toEqual({ kind: 'help', command: null });
      expect(migrate.parse(['down', '-h'])).toEqual({ kind: 'help', command: 'down' });
    });
  });

  describe('backup', () => {
    it('restores from a host, with the port as a bare value or by name', () => {
      expect(
        args(backup, ['restore-db', '-H', 'backup.example.com', '5432', '-P', '/tmp/dump.sql'])
      ).toEqual({
        restoreDb: { host: 'backup.example.com', port: 5432, path: '/tmp/dump.sql' },
      });
      expect(
        args(backup, ['restore-db-prepare', '--host=backup.example.com', '-p', '5432'])
      ).toEqual({
        restoreDbPrepare: { host: 'backup.example.com', port: 5432 },
      });
    });

    it('takes the short options with their values written right next to them', () => {
      // The h inside the attached -Hhost value must not trigger help.
      expect(args(backup, ['restore-db', '-Hhost', '-p5432', '-P/tmp/dump.sql'])).toEqual({
        restoreDb: { host: 'host', port: 5432, path: '/tmp/dump.sql' },
      });
      expect(args(backup, ['restore-files', '-dhome/files', '-Hh'])).toEqual({
        restoreFiles: { directory: 'home/files', host: 'h' },
      });
      expect(backup.parse(['restore-db', '-h'])).toEqual({ kind: 'help', command: 'restore-db' });
    });

    it('keeps an empty host, which means the local system', () => {
      expect(args(backup, ['restore-db', '--host', '', '--path', '/tmp/dump.sql'])).toEqual({
        restoreDb: { host: '', path: '/tmp/dump.sql' },
      });
      expect(args(backup, ['restore-files', '-H', '', '-d', '/data/files'])).toEqual({
        restoreFiles: { host: '', directory: '/data/files' },
      });
      expect(args(backup, ['restore-db', '--host='])).toEqual({ restoreDb: { host: '' } });
      // Omitting the host leaves its property absent, unlike supplying an empty string.
      expect(args(backup, ['restore-db'])).toEqual({ restoreDb: {} });
    });

    it('scopes path and directory to the commands that use them', () => {
      expect(failure(backup, ['restore-db-activate', '--path', 'x'])).toMatch(
        /Unknown option "--path"/
      );
      expect(failure(backup, ['restore-db', '--directory', 'x'])).toMatch(
        /Unknown option "--directory"/
      );
      expect(failure(backup, ['restore-files', '-P', 'x'])).toMatch(/Unknown option "-P"/);
      expect(failure(backup, ['restore-db-activate', '5432'])).toMatch(
        /Unexpected argument "5432"/
      );
    });

    it('carries the production override into the guard', () => {
      const overrideFlag =
        '--override-safety-locks-and-nuke-all-the-production-data-let-it-all-burn';
      const guarded = args(backup, ['restore-db-activate']).restoreDbActivate ?? {};
      const overridden =
        args(backup, ['restore-db-activate', overrideFlag]).restoreDbActivate ?? {};
      expect(overridden).toEqual({ overrideProductionProtection: true });

      expect(() => assertProductionProtection('Restoring', guarded, 'production')).toThrow(
        /disabled in production/
      );
      expect(() => assertProductionProtection('Restoring', overridden, 'production')).not.toThrow();
      expect(() => assertProductionProtection('Restoring', guarded, 'development')).not.toThrow();
    });
  });

  describe('seeder-ctl', () => {
    it('collects the ids without swallowing the flag', () => {
      expect(args(seederCtl, ['seed', 'users', 'posts', '--stdout'])).toEqual({
        seed: { idsOrCategories: ['users', 'posts'], stdout: true },
      });
      expect(args(seederCtl, ['seed', '--stdout', 'users', 'posts'])).toEqual({
        seed: { idsOrCategories: ['users', 'posts'], stdout: true },
      });
      expect(
        args(seederCtl, ['seed', 'a', '--idsOrCategories', 'b', 'c', '--stdout', 'd'])
      ).toEqual({
        seed: { idsOrCategories: ['a', 'b', 'c', 'd'], stdout: true },
      });
      expect(args(seederCtl, ['seed'])).toEqual({ seed: {} });
    });

    it('offers stdout only where it does something', () => {
      for (const [token, key] of [
        ['bootstrap', 'bootstrap'],
        ['generate', 'generate'],
        ['seed-all', 'seedAll'],
      ] as const) {
        expect(args(seederCtl, [token, '--stdout'])).toEqual({ [key]: { stdout: true } });
        expect(args(seederCtl, [token])).toEqual({ [key]: {} });
      }
      expect(failure(seederCtl, ['ids', '--stdout'])).toMatch(/Unknown option "--stdout"/);
      expect(failure(seederCtl, ['bootstrap', 'users'])).toMatch(/Unexpected argument "users"/);
    });

    it('tells which command was picked by which property is there', () => {
      const parsed = args(seederCtl, ['seed', 'users']);
      expect(parsed.seed?.idsOrCategories).toEqual(['users']);
      expect(parsed.bootstrap).toBeUndefined();
      expect(parsed.seedAll).toBeUndefined();
      // Read command arguments from their nested result property instead of the old flat result.
      const stdout = (parsed.bootstrap ?? parsed.seed ?? parsed.generate ?? parsed.seedAll)?.stdout;
      expect(stdout).toBeUndefined();
    });
  });

  describe('metadata', () => {
    it('always has the settings group, and leaves absent flags out of it', () => {
      // Keep omitted flags absent so merging parsed arguments preserves configured settings.
      expect(args(metadata, ['gather'])).toEqual({
        settings: { MetadataManager: { gatherOptions: {} } },
        gather: {},
      });
      expect(args(metadata, ['gather', '--dev'])).toEqual({
        settings: { MetadataManager: { gatherOptions: { enableDevHelpers: true } } },
        gather: {},
      });
      expect(args(metadata, ['--include-non-models', 'write', '--destination', 'out.ts'])).toEqual({
        settings: { MetadataManager: { gatherOptions: { includeNonModels: true } } },
        write: { destination: 'out.ts' },
      });
    });

    it('takes common options on both sides of the command', () => {
      const before = args(metadata, ['--target-file', 'a.ts', '--dev', 'emit']);
      const after = args(metadata, ['emit', '--target-file', 'a.ts', '--dev']);
      expect(before).toEqual(after);
      expect(before.targetFile).toBe('a.ts');
    });

    it('offers destination to emit and write only', () => {
      expect(args(metadata, ['emit', '--destination', 'out.ts']).emit).toEqual({
        destination: 'out.ts',
      });
      expect(failure(metadata, ['gather', '--destination', 'out.ts'])).toMatch(
        /Unknown option "--destination"/
      );
    });
  });

  describe('stripe', () => {
    it('takes the live key with any command', () => {
      expect(args(stripe, ['--live-key', 'sk_live_123', 'prices'])).toEqual({
        liveKey: 'sk_live_123',
        prices: {},
      });
      expect(args(stripe, ['price-table', '--live-key=sk_live_123'])).toEqual({
        liveKey: 'sk_live_123',
        priceTable: {},
      });
      expect(args(stripe, ['portal-configs'])).toEqual({ portalConfigs: {} });
    });

    it('keeps the production override with clear-references', () => {
      const overrideFlag =
        '--override-safety-locks-and-nuke-all-the-production-data-let-it-all-burn';
      expect(args(stripe, ['clear-references', overrideFlag])).toEqual({
        clearReferences: { overrideProductionProtection: true },
      });
      expect(failure(stripe, ['prices', overrideFlag])).toMatch(/Unknown option/);
    });

    it('never repeats the key in what it prints', () => {
      expect(
        failure(stripe, ['prices', '--live-key', 'sk_live_123', '--live-key', 'sk_live_456'])
      ).not.toMatch(/sk_live/);
      expect(stripe.help(null)).not.toMatch(/sk_live_123/);
    });
  });

  describe('tester', () => {
    it('takes the path of a script or a post as a bare value', () => {
      expect(args(tester, ['script', './scripts/fix.ts'])).toEqual({
        script: { path: './scripts/fix.ts' },
      });
      expect(args(tester, ['ingest-post', 'post.html'])).toEqual({
        ingestPost: { path: 'post.html', locale: 'en_US' },
      });
      expect(args(tester, ['ingest-post', 'post.html', '--locale', 'de_DE'])).toEqual({
        ingestPost: { path: 'post.html', locale: 'de_DE' },
      });
      // Apply the locale default even when the optional path is omitted.
      expect(args(tester, ['ingest-post'])).toEqual({ ingestPost: { locale: 'en_US' } });
    });

    it('scopes the rest', () => {
      expect(args(tester, ['find-zombies', '--hub', 'avatars'])).toEqual({
        findZombies: { hub: 'avatars' },
      });
      expect(args(tester, ['operational-ticket', 'john-doe-123'])).toEqual({
        operationalTicket: { publicIdentifier: 'john-doe-123' },
      });
      expect(args(tester, ['settings'])).toEqual({ settings: {} });
      expect(failure(tester, ['settings', '--hub', 'avatars'])).toMatch(/Unknown option "--hub"/);
      expect(failure(tester, ['script', 'a.ts', '--locale', 'de_DE'])).toMatch(
        /Unknown option "--locale"/
      );
    });
  });

  describe('export-data', () => {
    it('picks what to export', () => {
      expect(args(exportData, ['help-slugs'])).toEqual({ helpSlugs: {} });
      expect(args(exportData, ['table-descriptions'])).toEqual({ tableDescriptions: {} });
      expect(exportData.parse([])).toEqual({ kind: 'needs-command' });
    });
  });

  describe('tools without commands', () => {
    it('run right away, the way a process manager starts them', () => {
      for (const program of [serve, generateDb, verifySettings]) {
        expect(program.parse([])).toEqual({ kind: 'parsed', args: {}, command: null });
        expect(program.parse(['--help'])).toEqual({ kind: 'help', command: null });
        expect(failure(program, ['--port', '80'])).toMatch(/Unknown option "--port"/);
        expect(failure(program, ['start'])).toMatch(/Unexpected argument "start"/);
      }
    });
  });

  describe('generators', () => {
    it('print to stdout unless given a destination', () => {
      expect(args(generateClient, [])).toEqual({});
      expect(args(generateClient, ['client.ts'])).toEqual({ destination: 'client.ts' });
      expect(
        args(generateClient, ['--destination', 'client.ts', '--routers', 'Private,Public'])
      ).toEqual({
        destination: 'client.ts',
        routers: 'Private,Public',
      });
      expect(args(generateOpenapiSpec, ['spec.json', '--routers=Public'])).toEqual({
        destination: 'spec.json',
        routers: 'Public',
      });
      expect(args(generateOpenapiSpec, [])).toEqual({});
    });

    it('tell an empty value from a missing one', () => {
      // An explicit empty string overrides defaults to include no items.
      expect(args(generateClient, ['--include-entities', ''])).toEqual({ includeEntities: '' });
      expect(args(generateClient, ['--include-entities='])).toEqual({ includeEntities: '' });
      expect(args(generateClient, ['--destination', ''])).toEqual({ destination: '' });
      expect(args(generateClient, ['', '--level', 'debug'])).toEqual({
        destination: '',
        level: 'debug',
      });
      expect('includeEntities' in args(generateClient, [])).toBe(false);
      expect(failure(generateClient, ['--include-entities'])).toMatch(/missing_value/);
    });

    it('show the custom labels in help', () => {
      const help = generateClient.help(null, { width: 120, executable: 'generate-client' });
      expect(help).toContain('--routers Router1,Router2...');
      expect(help).toContain('--lean-method-names-for *|Router1,Router2...');
      expect(help).toContain('$ generate-client [options] [destination]');
    });
  });

  it('parse the same command line the same way, every time', () => {
    const tokens = ['seed', 'users', '--stdout'];
    expect(seederCtl.parse(tokens)).toEqual(seederCtl.parse(tokens));
    expect(migrate.help('down')).toEqual(migrate.help('down'));
  });
});
