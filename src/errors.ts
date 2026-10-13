export class TalentedArgsError extends Error {
  /** Error name, derived from constructor. This is the primary distinguishing characteristic between errors */
  public override name: string;

  /** Status code, roughly matches HTTP error codes */
  public status: number;

  constructor(message: string, status: number) {
    super(message);

    // Make message and stack appear when error is JSON-ified
    Object.defineProperties(this, {
      message: { enumerable: true, writable: true },
      stack: { enumerable: true, writable: true },
    });

    this.name = new.target.name;
    this.status = status;
  }
}

/**
 * Invalid library options or argument definitions, such as conflicting option names.
 * Also used for unsupported converter results and invalid help requests.
 */
export class DefinitionError extends TalentedArgsError {
  constructor(public reason: string) {
    super(`Invalid definition: ${reason}`, 500);
  }
}

export const USAGE_ERROR_CODES = [
  'unknown_command',
  'unknown_option',
  'missing_value',
  'unexpected_value',
  'unexpected_argument',
  'duplicate_option',
  'invalid_value',
  'missing_required',
  'not_interactive',
] as const;
export type IUsageErrorCode = (typeof USAGE_ERROR_CODES)[number];

/** One error in the supplied command line. */
export interface IUsageIssue {
  code: IUsageErrorCode;

  /** Plain text explanation without terminal styling. */
  message: string;

  /** Option name associated with the issue, such as `--port`, or `null` if none applies. */
  option: string | null;
}

/**
 * The supplied command line is invalid.
 * `parse()` throws this error. `parseOrDie()` prints its issues and exits with code 1.
 */
export class UsageError extends TalentedArgsError {
  /** Error code of the first issue. */
  public code: IUsageErrorCode;

  /** Option name of the first issue, or `null` if none applies. */
  public option: string | null;

  constructor(public issues: readonly [IUsageIssue, ...IUsageIssue[]]) {
    super(issues.map(issue => issue.message).join('\n'), 400);
    this.code = issues[0].code;
    this.option = issues[0].option;
  }
}

// *********************************************************************************************************************

/** Process exit codes used by `parseOrDie()`. */
export const EXIT_CODES = {
  help: 0,
  /** Interactive mode copied the command line without running it. */
  copied: 0,
  usage: 1,
  /** Interactive mode was cancelled. Matches the shell exit code for Ctrl-C. */
  cancelled: 130,
} as const;
