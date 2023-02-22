import { TalentedArgOptions, TalentedArgs } from '../src';
import { ICommandsLookup } from '../src/options';
import { AnyRecord } from '../src/tools';

export type ITestArgs<
  TName extends AnyRecord,
  TDestination extends AnyRecord,
  TCommands extends ICommandsLookup
> = TalentedArgs<TName, TDestination, TCommands> & { _out: string[]; _exitCode: number };

export function createTestArgs<
  TName extends AnyRecord,
  TDestination extends AnyRecord,
  TCommands extends ICommandsLookup
>(
  options: TalentedArgOptions<TName, TDestination, TCommands>
): ITestArgs<TName, TDestination, TCommands> {
  const result = new TalentedArgs<TName, TDestination, TCommands>(options) as ITestArgs<
    TName,
    TDestination,
    TCommands
  >;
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
