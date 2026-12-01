/** Base class for every error that comes from talking to Exchange. Messages never contain credentials. */
export class EwsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class EwsAuthError extends EwsError {
  constructor() {
    super(
      'Exchange refused the email/password. Check them in the extension settings (Claude Desktop > Settings > Extensions).',
    );
  }
}

export class EwsHttpError extends EwsError {
  constructor(
    public readonly status: number,
    detail = '',
  ) {
    super(status === 0 ? `Could not reach the Exchange server${detail ? `: ${detail}` : ''}.` : `Exchange answered HTTP ${status}.`);
  }
}

export class EwsTimeoutError extends EwsError {
  constructor(ms: number) {
    super(`Exchange did not answer within ${Math.round(ms / 1000)} s.`);
  }
}

export class EwsResponseError extends EwsError {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

/** Bad input from the caller (unknown folder, too many ids, forbidden target…). */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolInputError';
  }
}
