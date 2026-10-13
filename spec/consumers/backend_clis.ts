import {
  assertProductionProtection,
  commandLineArgs,
  overrideProductionProtectionArg,
} from './command_line_args';

/**
 * Definitions of twelve AuthoredUp backend tools from `src/bin/*.ts` using the new API.
 * Preserve the option names, scopes, and defaults exercised by the consumer tests.
 */

export const migrate = commandLineArgs(
  {
    name: 'DB Migrate',
    description: 'Utility to deal with database migrations',
  },
  ta => {
    const generateDefinitions = ta.flag(
      ['--generate-definitions'],
      'Generate DB definitions after the migrations'
    );
    const name = ta.arg(
      ['--name'],
      'Execute specific migration by name prefix (it will not proceed if it finds more than 1 name)'
    );
    const upCount = ta
      .arg(['--count'], 'Number of up steps to take. Defaults to infinite.', Number)
      .positional();

    return {
      new: ta.command('new', 'Create a new migration', {
        description: ta
          .arg(
            ['--description'],
            'Description of the new migration, will be used to generate its name'
          )
          .positional(),
      }),
      list: ta.command('list', 'List current migration state'),
      up: ta.command('up', 'Execute up migrations', {
        generateDefinitions,
        count: upCount,
        name,
        safeOnly: ta.flag(
          ['--safe-only'],
          'Only execute safe UP migrations. Suitable to run in production while the app is running.'
        ),
        noDefer: ta.flag(
          ['--no-defer'],
          'Run deferred migration steps inline instead of leaving them for the app background runner'
        ),
      }),
      down: ta.command('down', 'Execute one down migration', {
        generateDefinitions,
        count: ta
          .arg(['--count'], 'Number of down steps to take. Defaults to 1', Number)
          .positional()
          .default(1),
        name,
      }),
      deferred: ta.command('deferred', 'Run pending deferred migration steps now'),
      recycle: ta.command('recycle', 'Recycle the latest migration. Useful in development', {
        generateDefinitions,
        count: upCount,
      }),
      reset: ta.command('reset', 'Reset the database, PURGING ALL THE DATA'),
      clean: ta.command(
        'clean',
        'Clean the database (drop/recreate schema) without running migrations'
      ),
    };
  }
);

export const backup = commandLineArgs(
  {
    name: 'Backup',
    description: `Utility to restore AuthoredUp data from backups`,
  },
  ta => {
    const host = ta.arg(
      ['-H', '--host'],
      `Host from which to restore from. Provide empty string to restore from local system.`
    );
    const port = ta.arg(['-p', '--port'], `Port to connect to when`, Number).positional();
    const path = ta.arg(['-P', '--path'], `Path to the database backup file to restore`);
    const overrideProductionProtection = overrideProductionProtectionArg(ta);

    return {
      restoreDb: ta.command('restore-db', 'Restore database', {
        host,
        port,
        path,
        overrideProductionProtection,
      }),
      restoreDbPrepare: ta.command(
        'restore-db-prepare',
        '2-step database restore, step 1: prepare the new version in a separate database (backend process can continue working)',
        { host, port, path, overrideProductionProtection }
      ),
      restoreDbActivate: ta.command(
        'restore-db-activate',
        '2-step database restore, step 2: rename the previously restored database to become the main one. Backend must be stopped',
        { overrideProductionProtection }
      ),
      restoreFiles: ta.command('restore-files', 'Restore files', {
        host,
        port,
        overrideProductionProtection,
        directory: ta.arg(['-d', '--directory'], `Path to the directory with files`),
      }),
    };
  }
);

export const seederCtl = commandLineArgs(
  {
    name: 'Seeder utility',
    description: 'Utility to seed various types into the database and storage',
  },
  ta => {
    const stdout = ta.flag(['--stdout'], 'Write output to STDOUT');
    return {
      bootstrap: ta.command('bootstrap', 'Seed essential ID-s, necessary for the app to work ', {
        stdout,
      }),
      seed: ta.command('seed', 'Seed specific well-known ID-s or a category', {
        stdout,
        idsOrCategories: ta
          .arg(['--idsOrCategories'], 'List of ID-s or categories to seed.')
          .multiple({ greedy: true })
          .positional(),
      }),
      ids: ta.command('ids', 'Show well-known seed ID-s'),
      generate: ta.command('generate', 'Generate seeded data file', { stdout }),
      seedAll: ta.command('seed-all', 'Seed all well-known seed ID-s', { stdout }),
    };
  }
);

export const metadata = commandLineArgs(
  {
    name: 'Metadata',
    description: `Work with source code metadata`,
  },
  ta => {
    const destination = ta.arg(['--destination'], 'Destination path to write the code to');
    return {
      targetFile: ta.arg(['--target-file'], 'Gather only from given file. Useful for testing.'),
      settings: {
        MetadataManager: {
          gatherOptions: {
            enableDevHelpers: ta.flag(['--dev'], 'Enable dev helpers'),
            includeNonModels: ta.flag(['--include-non-models'], 'Include exported non-models'),
          },
        },
      },
      gather: ta.command('gather', 'Gather metadata and print it out to STDOUT in JSON format.'),
      emit: ta.command('emit', 'Gather metadata and print it out to STDOUT as typescript code.', {
        destination,
      }),
      write: ta.command(
        'write',
        'Generate metadata and write it to destination typescript code file.',
        { destination }
      ),
    };
  }
);

export const stripe = commandLineArgs(
  {
    name: 'Stripe',
    description: `Stripe helper utility`,
  },
  ta => ({
    liveKey: ta.arg(['--live-key'], 'Stripe live key (sk_live_...)').sensitive(),
    prices: ta.command('prices', 'Show active prices'),
    priceTable: ta.command('price-table', 'Print price table in JSON format'),
    clearReferences: ta.command(
      'clear-references',
      'Clear all Stripe customer and license references (after purging dev data)',
      { overrideProductionProtection: overrideProductionProtectionArg(ta) }
    ),
    portalConfigs: ta.command('portal-configs', 'Show all customer portal configs'),
  })
);

export const tester = commandLineArgs(
  {
    name: 'Tester',
    description: `Just a little app to test various things, during dev.`,
  },
  ta => ({
    settings: ta.command('settings', 'Show settings'),
    findZombies: ta.command('find-zombies', 'Find zombie image files in fs storage', {
      hub: ta.arg(['--hub'], 'Image hub to search'),
    }),
    ingestPost: ta.command('ingest-post', 'Parse a LinkedIn post HTML file', {
      path: ta.arg(['--path'], 'Path to the post HTML file to parse').positional(),
      locale: ta
        .arg(['--locale'], 'LinkedIn interface locale to use while parsing. Defaults to en_US.')
        .default('en_US'),
    }),
    operationalTicket: ta.command(
      'operational-ticket',
      'Trigger a duplicate-profile operational ticket',
      {
        publicIdentifier: ta
          .arg(
            ['--public-identifier'],
            'LinkedIn public identifier. Reuse it to test repeat handling.'
          )
          .positional(),
      }
    ),
    script: ta.command('script', 'Run a script with the app container', {
      path: ta.arg(['--path'], 'Path the the ts file to execute').positional(),
    }),
  })
);

export const exportData = commandLineArgs(
  {
    name: 'Export data',
    description: `Export various data from the app, such as help slugs, for use in other applications.`,
  },
  ta => ({
    helpSlugs: ta.command('help-slugs', 'Export public help slugs, as a JSON list'),
    tableDescriptions: ta.command(
      'table-descriptions',
      'Export table descriptions for LLM use as a markdown file'
    ),
  })
);

// Tools with no commands or arguments run directly, including under a process manager.
export const serve = commandLineArgs(
  {
    name: 'Serve',
    description: `Run the main app. Serves backend API, with full functionalities.`,
  },
  () => ({})
);

export const generateDb = commandLineArgs(
  {
    name: 'DB Generate',
    description:
      `Utility to generate database definitions, which will be written under src/db/definitions.\n\n` +
      `Based on zapatos library. There are no arguments.`,
  },
  () => ({})
);

export const verifySettings = commandLineArgs(
  {
    name: 'Verify settings',
    description:
      'Validate service Options against Joi schemas using the same settings load path as serve. Config-only; no HTTP, no DB connections.',
  },
  () => ({})
);

export const generateClient = commandLineArgs(
  {
    name: 'Generate client',
    description: `Generate typescript (and other) clients, for use internally and externally`,
  },
  ta => ({
    level: ta.arg(['--level'], `Log level. One of "error", "warn", "info", "verbose" or "debug"`),
    routers: ta
      .arg(['--routers'], 'Comma-separated list of routers to include. Leave empty for "all"')
      .label('Router1,Router2...'),
    includeEntities: ta.arg(
      ['--include-entities'],
      'Force-include given comma-separated list of entities. Set to empty to include none (overriding defaults)'
    ),
    leanMethodNamesFor: ta
      .arg(
        ['--lean-method-names-for'],
        'List of routers for which to generate shortened method names. For example, "getUsers" instead of "privateGetUsers". ' +
          'Use "*" to stand in for all routers. ' +
          'Note that this might cause awkward naming collisions if multiple routers are excluded!'
      )
      .label('*|Router1,Router2...'),
    destination: ta
      .arg(
        ['--destination'],
        'Destination where to save the client. If not provided, the code is printed to the stdout.'
      )
      .positional(),
  })
);

export const generateOpenapiSpec = commandLineArgs(
  {
    name: 'Generate OpenAPI spec',
    description: `Generate OpenAPI spec for the API`,
  },
  ta => ({
    routers: ta
      .arg(['--routers'], 'Comma-separated list of routers to include. Leave empty for "all"')
      .label('Router1,Router2...'),
    destination: ta
      .arg(
        ['--destination'],
        'Destination where to save the spec. If not provided, the spec is printed to the stdout.'
      )
      .positional(),
  })
);

export { assertProductionProtection };
