#!/usr/bin/env ts-node-script

import * as libPath from 'path';

import { talentedArgs } from '../src';

const program = talentedArgs(
  {
    name: 'My awesome app',
    description: 'This is just an app to test out some things.\n\nNot overly serious TBH.',
    version: 'v123',
    executable: 'my-awesome-app',
    // Set LOGO=<name> to load spec/fixtures/logos/<name>.txt and inspect another logo shape.
    logoPath: process.env['LOGO']
      ? libPath.resolve(__dirname, '../spec/fixtures/logos', `${process.env['LOGO']}.txt`)
      : libPath.resolve(__dirname, 'my_ascii.txt'),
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

program
  .parseOrDie()
  .then(opts => {
    console.log(opts);
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
