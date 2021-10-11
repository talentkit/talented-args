#!/usr/bin/env ts-node-script

import * as libPath from 'path';

import { TalentedArgs } from '../src';

const args = new TalentedArgs({
  title: 'My awesome app with commands',
  description:
    'This is just an app to test out some things.\nAlso commands.\n\nNot overly serious TBH.',
  version: 'v123',
  logo_path: libPath.resolve(__dirname, 'my_ascii.txt'),
  commands: {
    foo: 'Do a foolish thing',
    bar: {
      summary: 'Bar me from writing any more apps',
      details: 'These are bar command details.\n\nJust to be clear. It is a cool command.',
    },
  },
  defs: [
    {
      name: 'shared1',
      description: 'This is a shared option #1',
      command: ['foo', 'bar'],
    },
    {
      name: 'foo1',
      description: 'This is option for foo',
      command: ['bar'],
    },
    {
      name: 'bar1',
      description: 'This is option for bar #1',
      command: ['bar'],
    },
    {
      name: 'bar2',
      description: 'This is option for bar #2',
      command: ['bar'],
    },
    {
      name: 'shared2',
      description: 'This is a shared option #2',
      command: ['foo', 'bar'],
    },
  ],
});

const opts = args.parseOrDie();

console.log(opts);
