#!/usr/bin/env ts-node-script

import * as libPath from 'path';

import { TalentedArgs } from '../src';

const args = new TalentedArgs({
  title: 'My awesome app',
  description: 'This is just an app to test out some things.\n\nNot overly serious TBH.',
  version: 'v666',
  executable: 'my-awesome-app',
  logo_path: libPath.resolve(__dirname, 'my_ascii.txt'),
  styles: {
    banner_title: ['bgRedBright', 'whiteBright', 'underline'],
    banner_logo: ['red'],
  },
  defs: [
    {
      name: 'option1',
      description: 'This is option one',
      alias: 'a',
      destination: 'x.y',
    },
    {
      name: 'option2',
      description: 'This is option two',
      default_value: 'default value',
      alias: 'b',
      destination: 'x.z',
    },
  ],
});
args.add({
  name: 'option3',
  type: Number,
  destination: 'other prop',
});

const opts = args.parseOrDie();

console.log(opts);
