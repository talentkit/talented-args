import {
  Arg as TalentedArg,
  IChoice as TalentedArgChoice,
  IChoiceInput as TalentedArgChoiceInput,
  IConverter as TalentedArgConverter,
  IMultipleOptions as TalentedArgMultipleOptions,
  IOptionName as TalentedArgName,
  IOptionNames as TalentedArgNames,
  IBuilder as TalentedArgsBuilder,
  Command as TalentedArgsCommand,
  ICommandDescription as TalentedArgsCommandDescription,
  IGroupShape as TalentedArgsGroupShape,
  IGuidedShape as TalentedArgsGuidedShape,
  IMeta as TalentedArgsMeta,
  IParsed as TalentedArgsParsedShape,
  IShape as TalentedArgsShape,
  FlagArg as TalentedFlagArg,
  ListArg as TalentedListArg,
  ValueArg as TalentedValueArg,
} from './descriptors';
import {
  EXIT_CODES as TALENTED_ARGS_EXIT_CODES,
  DefinitionError as TalentedArgsDefinitionError,
  TalentedArgsError,
  UsageError as TalentedArgsUsageError,
  IUsageErrorCode as TalentedArgsUsageErrorCode,
  IUsageIssue as TalentedArgsUsageIssue,
} from './errors';
import { IOptions as TalentedArgOptions } from './options';
import {
  TalentedArgs,
  IHelpOptions as TalentedArgsHelpOptions,
  IParseResult as TalentedArgsParseResult,
  IParsedArgs as TalentedParsedArgs,
  talentedArgs,
} from './program';
import {
  IRememberStore as TalentedArgsRememberStore,
  IRemembered as TalentedArgsRemembered,
  IRememberedValue as TalentedArgsRememberedValue,
  IRememberedValues as TalentedArgsRememberedValues,
} from './remember';
import {
  ICustomization as TalentedArgsCustomization,
  IFormatSection as TalentedArgsFormatSection,
  ISectionContent as TalentedArgsSectionContent,
  ISectionContext as TalentedArgsSectionContext,
  ISectionType as TalentedArgsSectionType,
  formatters,
} from './sections';
import {
  IConsoleColor as TalentedArgsConsoleColor,
  IConsoleStyle as TalentedArgsConsoleStyle,
  IStyleSpec as TalentedArgsStyleSpec,
} from './styling';

export { talentedArgs, TalentedArgsError, TalentedArgsDefinitionError, TalentedArgsUsageError };
export { TALENTED_ARGS_EXIT_CODES, formatters };

// Programs and descriptors are created through talentedArgs() and its builder.
// Export their classes as types only, rather than exposing constructors.
export type {
  TalentedArgs,
  TalentedParsedArgs,
  TalentedArgOptions,
  TalentedArgsBuilder,
  TalentedArgsHelpOptions,
  TalentedArgsParseResult,
  TalentedArg,
  TalentedValueArg,
  TalentedListArg,
  TalentedFlagArg,
  TalentedArgsCommand,
  TalentedArgsCommandDescription,
  TalentedArgChoice,
  TalentedArgChoiceInput,
  TalentedArgConverter,
  TalentedArgMultipleOptions,
  TalentedArgName,
  TalentedArgNames,
  TalentedArgsShape,
  TalentedArgsGroupShape,
  TalentedArgsGuidedShape,
  TalentedArgsMeta,
  TalentedArgsParsedShape,
  TalentedArgsConsoleColor,
  TalentedArgsConsoleStyle,
  TalentedArgsStyleSpec,
  TalentedArgsUsageErrorCode,
  TalentedArgsUsageIssue,
  TalentedArgsRemembered,
  TalentedArgsRememberedValue,
  TalentedArgsRememberedValues,
  TalentedArgsRememberStore,
  TalentedArgsCustomization,
  TalentedArgsFormatSection,
  TalentedArgsSectionContent,
  TalentedArgsSectionContext,
  TalentedArgsSectionType,
};

export default talentedArgs;
