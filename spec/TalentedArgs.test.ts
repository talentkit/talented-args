import { TalentedArgOptions } from '../src';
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

  describe('for an app with commands', () => {
    const makeArgs = (optionsPatch?: Partial<TalentedArgOptions<any, any, any, any>>) =>
      createTestArgs({
        commands: {
          foo: {
            summary: 'A foo command',
            details: 'This is a description of foo\n\nIt can be multiple lines',
          },
          bar: 'A bar command, without details',
          baq: 'Bar with a duplicate command',
          baz: 'Something else entirely',
        },
        defs: [
          {
            name: 'unrelated',
          },
          {
            name: 'fooOpt',
            command: 'foo',
          },
          {
            name: 'barOpt',
            command: 'bar',
          },
          {
            name: 'fooBarOpt',
            description: 'Shared fooBarOpt',
            command: ['foo', 'bar'],
          },
          {
            name: 'fooBarOpt',
            description: 'A separate fooBarOpt',
            command: 'baq',
            type: Number,
          },
        ],
        ...optionsPatch,
      });

    it('will print help if command is not specified', () => {
      const args = makeArgs();

      expect(args.parseOrDie(['/usr/bin/node', './my-app', '--unrelated'])).toBeUndefined();
      expect(args._out.length).toBeTruthy();
      expect(args._exitCode).toBeFalsy();
    });

    it('will parse command options', () => {
      const args = makeArgs();

      expect(
        args.parseOrDie(['/usr/bin/node', './my-app', '--unrelated', 'a', 'foo', '--fooOpt', 'b'])
      ).toEqual({
        command: 'foo',
        fooOpt: 'b',
        unrelated: 'a',
      });

      expect(
        args.parseOrDie(['/usr/bin/node', './my-app', 'bar', '--fooBarOpt', 'a', '--barOpt', 'b'])
      ).toEqual({
        command: 'bar',
        fooBarOpt: 'a',
        barOpt: 'b',
      });

      expect(args.parseOrDie(['/usr/bin/node', './my-app', 'baz'])).toEqual({
        command: 'baz',
      });

      expect(args.parseOrDie(['/usr/bin/node', './my-app', 'baq', '--fooBarOpt', '123'])).toEqual({
        command: 'baq',
        fooBarOpt: 123,
      });
    });

    it('will generate correct base help', () => {
      const args = makeArgs();
      args.parseOrDie(['/usr/bin/node', './my-app', '-h']);
      expect(args._out[1]).toMatch('A foo command');
      expect(args._out[1]).toMatch('A bar command, without details');
      expect(args._out[1]).toMatch('Bar with a duplicate command');
      expect(args._out[1]).toMatch('Something else entirely');
    });

    describe('will generate correct command-specific help', () => {
      it('for "foo", command with details', () => {
        const args = makeArgs();

        args.parseOrDie(['/usr/bin/node', './my-app', 'foo', '-h']);

        expect(args._out[1]).toMatch('Command: foo');
        expect(args._out[1]).toMatch('This is a description of foo');
        expect(args._out[1]).toMatch('It can be multiple lines');
        expect(args._out[1]).not.toMatch('A bar command, without details');

        expect(args._out[1]).toMatch('--unrelated');
        expect(args._out[1]).toMatch('--fooOpt');
        expect(args._out[1]).toMatch('--fooBarOpt');
        expect(args._out[1]).not.toMatch('--barOpt');
        expect(args._out[1]).not.toMatch('A separate fooBarOpt');
      });

      it('for "bar", command without details', () => {
        const args = makeArgs();

        args.parseOrDie(['/usr/bin/node', './my-app', 'bar', '-h']);

        expect(args._out[1]).toMatch('Command: bar');
        expect(args._out[1]).toMatch('A bar command, without details');

        expect(args._out[1]).toMatch('--barOpt');
        expect(args._out[1]).toMatch('--fooBarOpt');
        expect(args._out[1]).not.toMatch('--fooOpt');
        expect(args._out[1]).not.toMatch('A separate fooBarOpt');
      });

      it('for "baq", command with duplicate option', () => {
        const args = makeArgs();

        args.parseOrDie(['/usr/bin/node', './my-app', 'baq', '-h']);

        expect(args._out[1]).toMatch('Command: baq');

        expect(args._out[1]).not.toMatch('--fooOpt');
        expect(args._out[1]).not.toMatch('--barOpt');
        expect(args._out[1]).toMatch('A separate fooBarOpt');
        expect(args._out[1]).not.toMatch('Shared fooBarOpt');
      });
    });

    it('will allow running without a command', () => {
      const args = makeArgs({
        allowNoCommand: true,
      });

      expect(args.parseOrDie(['/usr/bin/node', './my-app', '--unrelated', 'x'])).toEqual({
        command: undefined,
        unrelated: 'x',
      });
    });
  });
});
