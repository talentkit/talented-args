export class TalentedArgsError extends Error {
  /** Error name, derived from constructor. This is the primary distinguishing characteristic between errors */
  public name: string;

  /** Status code, roughly matches HTTP error codes */
  public status: number;

  constructor(message: string, status: number) {
    super(message);

    // Make message and stack appear when error is JSON-ified
    Object.defineProperties(this, {
      message: { enumerable: true, writable: true },
      stack: { enumerable: true, writable: true },
    });

    this.status = status;
  }
}

export class InvalidCommandError extends TalentedArgsError {
  constructor(public command: string, public available: string[]) {
    super(`Invalid command: ${command}. Must be one of ${available.join(', ')}`, 500);
  }
}

export class InvalidArgDefinitionError extends TalentedArgsError {
  constructor(public reason: string) {
    super(`Invalid arg definition: ${reason}`, 500);
  }
}

export class OptionsValidationError extends TalentedArgsError {
  constructor(public reason: string) {
    super(`Options validation error: ${reason}`, 400);
  }
}

export class DefinitionValidationError extends TalentedArgsError {
  constructor(public reason: string) {
    super(`Definition validation error: ${reason}`, 400);
  }
}
