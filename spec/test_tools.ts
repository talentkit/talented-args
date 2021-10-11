import { TalentedArgOptions, TalentedArgs } from '../src';
import { ICommandsLookup } from '../src/options';

export type ITestArgs<TDestination, TCommands extends ICommandsLookup> = TalentedArgs<
  TDestination,
  TCommands
> & { _out: string[]; _exitCode: number };

export function createTestArgs<TDestination, TCommands extends ICommandsLookup = never>(
  options: TalentedArgOptions<TDestination, TCommands>
): ITestArgs<TDestination, TCommands> {
  const result = new TalentedArgs(options) as ITestArgs<TDestination, TCommands>;
  result._out = [];
  result._exitCode = null;
  result['print'] = (...text) => {
    result._out.push(...text);
  };
  result['exit'] = code => {
    result._exitCode = code;
  };
  return result;
}
