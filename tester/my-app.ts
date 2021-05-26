#!/usr/bin/env ts-node-script

import { TalentedArgs } from '../src';

export {};

const args = new TalentedArgs({
  defs: [
    {
      name: 'option1',
      alias: 'a',
      destination: 'x.y',
    },
    {
      name: 'option2',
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
