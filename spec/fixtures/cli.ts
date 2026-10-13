import { talentedArgs } from '../../src';

/**
 * Small CLI fixture that prints parsed arguments as one JSON line.
 * Used for process and terminal integration tests.
 */
const program = talentedArgs(
  {
    name: 'Fixture',
    description: 'A program that exists for end to end tests',
    version: 'v0.0.0',
    executable: 'fixture',
  },
  ta => ({
    env: ta.arg(['--env'], 'Environment to work in'),
    serve: ta.command('serve', 'Start the server', {
      port: ta.arg(['-p', '--port'], 'Port to use', Number).required(),
      host: ta.arg(['--host'], 'Host on which to serve').default('localhost'),
    }),
    export: ta.command('export', 'Print the data', {
      pretty: ta.flag(['--pretty'], 'Indent the output'),
    }),
  })
);

if (process.env['FIXTURE_SIGNAL']) {
  // Allow tests to send a termination signal while the editor is open.
  setTimeout(() => process.kill(process.pid, process.env['FIXTURE_SIGNAL']), 700);
}

if (process.env['FIXTURE_EXIT']) {
  // Exercise cleanup when application code exits while the editor is open.
  setTimeout(() => process.exit(Number(process.env['FIXTURE_EXIT'])), 700);
}

program
  .parseOrDie()
  .then(args => {
    // The editor must restore the terminal before application output resumes.
    process.stdout.write(JSON.stringify({ args, raw: process.stdin.isRaw === true }) + '\n');
  })
  .catch(err => {
    console.error(err);
    process.exit(70);
  });
