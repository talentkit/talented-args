#!/usr/bin/env ts-node-script

import * as libPath from 'path';

import type { TalentedArgOptions } from '../src';
import { formatters, talentedArgs } from '../src';

let program = talentedArgs(
  {
    name: 'My awesome app',
    description: 'This is just an app to test out some things.\n\nNot overly serious TBH.',
    version: 'v123',
    executable: 'my-awesome-app',
    // Set LOGO=<name> to load spec/fixtures/logos/<name>.txt and inspect another logo shape.
    logoPath: process.env['LOGO']
      ? libPath.resolve(__dirname, '../spec/fixtures/logos', `${process.env['LOGO']}.txt`)
      : libPath.resolve(__dirname, 'my_ascii.txt'),
    // Set LOGO_POSITION=top or LOGO_POSITION=bottom to move the logo off the right side.
    logoPosition: process.env['LOGO_POSITION'] as TalentedArgOptions['logoPosition'],
    styles: {
      banner_title: ['bgRedBright', 'whiteBright', 'underline'],
      banner_logo: ['red'],
    },
  },
  ta => ({
    // Include run metadata. This program has no commands, so command is always null.
    meta: ta.meta(),
    flag: ta.flag(['-f', '--flag'], 'This is a flag').default(false),
    x: {
      y: ta.arg(['-a', '--option1'], 'This is option one'),
      z: ta.arg(['-b', '--option2'], 'This is option two').default('default value'),
    },
    'other prop': ta.arg(['--option3'], 'This is option three', Number),
  })
);

if (process.env['TESTER_CUSTOMIZE']) {
  program = program.customize({
    formatSection: (content, { type }) => {
      if (type === 'footer') {
        content.push(
          formatters.title('My first section'),
          formatters.text(
            'This is some text that is not a description, but is still part of the section. It can be used to provide additional information or context.'
          ),
          formatters.row('Test row', 'This is a test row. It has a name and a description.'),
          formatters.row('Another test row', 'Rows next to each other share their columns.')
        );
      }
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
