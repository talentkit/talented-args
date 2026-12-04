#!/usr/bin/env ts-node-script

import * as libPath from 'path';

import type { TalentedArgOptions } from '../src';
import { formatters, talentedArgs } from '../src';

let program = talentedArgs(
  {
    name: 'Harbor Backup',
    description: 'Create snapshots, restore files, and verify your backups.',
    version: 'v1.0.0',
    executable: 'harbor',
    // Set LOGO=<name> to load spec/fixtures/logos/<name>.txt and inspect another logo shape.
    logoPath: process.env['LOGO']
      ? libPath.resolve(__dirname, '../spec/fixtures/logos', `${process.env['LOGO']}.txt`)
      : libPath.resolve(__dirname, 'harbor-logo.txt'),
    // Set LOGO_POSITION=top or LOGO_POSITION=bottom to move the logo off the right side.
    logoPosition: process.env['LOGO_POSITION'] as TalentedArgOptions['logoPosition'],
    remember: true,
    styles: {
      banner_logo: 'cyan',
      accent: 'cyan',
    },
  },
  ta => ({
    // Include the selected command token and whether interactive mode was used.
    meta: ta.meta(),
    repository: ta.arg(['-r', '--repository'], 'Snapshot repository').default('./backups'),
    verbose: ta.flag(['-v', '--verbose'], 'Show each file as it is processed'),
    backup: ta.command(
      'backup',
      {
        summary: 'Create a snapshot of a directory',
        details:
          'Create a snapshot of a directory. Exclude temporary files with --exclude, and use --name to label the snapshot.',
      },
      {
        source: ta
          .arg(['-s', '--source'], 'Directory to back up')
          .label('DIRECTORY')
          .positional()
          .required(),
        name: ta.arg(['-n', '--name'], 'Label for this snapshot'),
        exclude: ta.arg(['-e', '--exclude'], 'Paths or patterns to skip').multiple(),
        compress: ta.flag(['-c', '--compress'], 'Compress the snapshot').negatable().default(true),
      }
    ),
    restore: ta.command('restore', 'Restore files from a snapshot', {
      snapshot: ta
        .arg(['-i', '--snapshot'], 'Snapshot name or ID')
        .label('SNAPSHOT')
        .positional()
        .required(),
      destination: ta
        .arg(['-d', '--destination'], 'Restore into this directory')
        .default('./restored'),
      overwrite: ta.flag('--overwrite', 'Replace existing files').default(false),
    }),
    verify: ta.command('verify', 'Check a snapshot for damaged files', {
      snapshot: ta.arg(['-i', '--snapshot'], 'Snapshot name or ID').positional().default('latest'),
      checks: ta
        .arg(['--check'], 'Integrity checks to run')
        .choices([
          { value: 'manifest', group: 'Metadata', description: 'Verify snapshot manifest JSON' },
          { value: 'index', group: 'Metadata', description: 'Verify chunk index entries' },
          { value: 'hashes', group: 'Data', description: 'Recompute SHA-256 checksums for blocks' },
          {
            value: 'decompress',
            group: 'Data',
            description: 'Decompress stored blocks to test streams',
          },
          {
            value: 'orphans',
            group: 'Repository',
            description: 'Scan for unreferenced pack files',
          },
        ])
        .multiple({ greedy: true }),
    }),
    list: ta.command('list', 'List recent snapshots', {
      limit: ta.arg(['-l', '--limit'], 'Number of snapshots to show', Number).default(10),
      format: ta
        .arg(['-f', '--format'], 'Output format')
        .choices(['table', 'json', 'yaml'])
        .default('table'),
    }),
  })
);

if (process.env['TESTER_CUSTOMIZE']) {
  // use this to test out customization
  program = program.customize({
    formatSection: (section, { type, command, interactive }) => {
      if (type === 'footer' && !command) {
        return [
          ...section,
          formatters.title('NOTE:'),
          `If you just run the app without -h, you'll get the TUI mode!`,
        ];
      }

      if (interactive && type === 'header') {
        return [...section, formatters.title('TUI mode:')];
      }
      return undefined;
    },
  });
}

program
  .parseOrDie()
  .then(opts => {
    console.log(opts);
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
