import { createTestArgs } from './test_tools';

describe('talentedArgs', () => {
  it('works', () => {
    const args = createTestArgs({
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
    const result = args.parseOrDie([
      '/usr/bin/node',
      './my-app',
      '-a',
      'value A',
      '--option2=B',
      '--option3=123',
    ]);
    expect(result).toEqual({
      'other prop': 123,
      x: {
        y: 'value A',
        z: 'B',
      },
    });
  });
});
