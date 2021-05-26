import { IArgDefinition as TalentedArgDefinition } from './definitions';
import {
  DefinitionValidationError as TalentedArgsDefinitionValidationError,
  TalentedArgsError,
  InvalidArgDefinitionError as TalentedArgsInvalidArgDefinitionError,
  InvalidCommandError as TalentedArgsInvalidCommandError,
  OptionsValidationError as TalentedArgsOptionsValidationError,
} from './errors';
import { TalentedArgs } from './main';
import { IOptions as TalentedArgOptions } from './options';

export {
  TalentedArgs,
  TalentedArgDefinition,
  TalentedArgOptions,
  TalentedArgsError,
  TalentedArgsDefinitionValidationError,
  TalentedArgsInvalidArgDefinitionError,
  TalentedArgsInvalidCommandError,
  TalentedArgsOptionsValidationError,
};

export default TalentedArgs;
