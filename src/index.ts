import { IArgDefinition as TalentedArgDefinition } from './definitions';
import {
  DefinitionValidationError as TalentedArgsDefinitionValidationError,
  TalentedArgsError,
  InvalidArgDefinitionError as TalentedArgsInvalidArgDefinitionError,
  InvalidCommandError as TalentedArgsInvalidCommandError,
  OptionsValidationError as TalentedArgsOptionsValidationError,
} from './errors';
import { TalentedArgs, IParsedArgs as TalentedParsedArgs } from './main';
import {
  ICommandOption as TalentedArgCommandOption,
  IOptions as TalentedArgOptions,
  ICommandsLookup as TalentedArgsCommandsLookup,
} from './options';

export {
  TalentedArgs,
  TalentedParsedArgs,
  TalentedArgDefinition,
  TalentedArgOptions,
  TalentedArgCommandOption,
  TalentedArgsCommandsLookup,
  TalentedArgsError,
  TalentedArgsDefinitionValidationError,
  TalentedArgsInvalidArgDefinitionError,
  TalentedArgsInvalidCommandError,
  TalentedArgsOptionsValidationError,
};

export default TalentedArgs;
