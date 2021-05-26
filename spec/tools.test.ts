import { deepSet } from '../src/tools';

describe('utils', () => {
  describe('deepSet', () => {
    it('works on direct value', () => {
      expect(deepSet({ x: { y: { z: 1 } } }, 'x.y.z', 2)).toEqual({
        x: {
          y: {
            z: 2,
          },
        },
      });
    });
    it('can generate value path', () => {
      expect(deepSet({}, 'x.y[2].z', 'value')).toEqual({
        x: {
          y: [
            undefined,
            undefined,
            {
              z: 'value',
            },
          ],
        },
      });
    });
  });
});
