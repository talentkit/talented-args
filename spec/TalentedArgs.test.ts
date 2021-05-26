import { createTestArgs } from './test_tools';

describe('talentedArgs', () => {
  describe('for a simple app', () => {
    const makeArgs = () =>
      createTestArgs({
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
            default_value: 'default value',
          },
        ],
      });

    it('can parse basic options', () => {
      const args = makeArgs();

      args.add({
        name: 'option3',
        type: Number,
        destination: 'other prop',
      });

      expect(
        args.parseOrDie([
          '/usr/bin/node',
          './my-app',
          '-a',
          'value A',
          '--option2=B',
          '--option3=123',
        ])
      ).toEqual({
        'other prop': 123,
        x: {
          y: 'value A',
          z: 'B',
        },
      });
    });

    it('can parse default option', () => {
      const args = makeArgs();

      expect(args.parseOrDie(['/usr/bin/node', './my-app'])).toEqual({
        x: {
          z: 'default value',
        },
      });
    });
  });
});
