#!/usr/bin/env ts-node-script

import * as libPath from 'path';

import { talentedArgs } from '../src';

const program = talentedArgs(
  {
    name: 'My awesome app with commands',
    description:
      'This is just an app to test out some things.\nAlso commands.\n\nNot overly serious TBH.',
    version: 'v123',
    // Set LOGO=<name> to load spec/fixtures/logos/<name>.txt and inspect another logo shape.
    logoPath: process.env['LOGO']
      ? libPath.resolve(__dirname, '../spec/fixtures/logos', `${process.env['LOGO']}.txt`)
      : libPath.resolve(__dirname, 'my_ascii.txt'),
    remember: true,
  },
  ta => {
    const shared1 = ta.arg(['--shared1'], 'This is a shared option #1');
    const shared2 = ta.arg(['--shared2'], 'This is a shared option #2');
    const verbose = ta.flag(['-v', '--verbose'], 'Say more about what is going on');

    return {
      // Include the selected command token and whether interactive mode was used.
      meta: ta.meta(),
      verbose,
      token: ta.arg(['--token'], 'Secret used to talk to the server').sensitive(),
      foo: ta.command('foo', 'Do a foolish thing', {
        shared1,
        shared2,
        times: ta.arg(['-t', '--times'], 'How many times to do it', Number).positional().default(1),
        color: ta.flag(['--color'], 'Do it in color').negatable(),
      }),
      bar: ta.command(
        'bar',
        {
          summary: 'Bar me from writing any more apps',
          details: 'These are bar command details.\n\nJust to be clear. It is a cool command.',
        },
        {
          shared1,
          foo1: ta.arg(['--foo1'], 'This is option for foo'),
          bar1: ta.arg(['--bar1'], 'This is option for bar #1').required(),
          bar2: ta.arg(['--bar2'], 'This is option for bar #2').multiple(),
          shared2,
        }
      ),
      baz: ta.command('baz', 'Something else entirely, with nothing to fill in'),
    };
  }
);

program
  .parseOrDie()
  .then(opts => {
    console.log(opts);
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
