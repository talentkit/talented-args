import libPath from 'path';

import {
  TalentedArgOptions,
  TalentedArgsBuilder,
  TalentedArgsShape,
  talentedArgs,
} from '../../src';

/**
 * AuthoredUp backend wrapper supplying a shared logo and brand color.
 * Adapts `src/settings/command_line_args.ts` to the new API.
 */

export const AUP_TERMINAL_COLOR = 'cyanBright' as const;

export function commandLineArgs<TShape extends TalentedArgsShape>(
  options: TalentedArgOptions,
  define: (ta: TalentedArgsBuilder) => TShape
) {
  return talentedArgs(
    {
      ...options,
      logoPath: libPath.resolve(__dirname, 'logo-ascii.txt'),
      styles: {
        banner_logo: [AUP_TERMINAL_COLOR],
      },
    },
    define
  );
}

// *********************************************************************************************************************

export function overrideProductionProtectionArg(ta: TalentedArgsBuilder) {
  return ta.flag(
    ['--override-safety-locks-and-nuke-all-the-production-data-let-it-all-burn'],
    `If you try to restore data to production environment, you need to provide this switch. Just make sure you know what you are doing.`
  );
}

export function assertProductionProtection(
  operationName: string,
  args: { overrideProductionProtection?: boolean },
  nodeEnv: string
) {
  if (nodeEnv === 'production') {
    if (!args.overrideProductionProtection) {
      throw `${operationName} is disabled in production environments, unless the override switch is used.`;
    }
  }
}
