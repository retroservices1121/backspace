// Errors shared by the auth library and the API routes that use it.
// `code` is a stable machine string; `message` is safe to show people.

export class AuthError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

/** Server-side auth configuration is missing. API routes answer 503. */
export class AuthNotConfiguredError extends AuthError {
  constructor(message = 'Sign-in is temporarily unavailable.') {
    super('auth_not_configured', 503, message);
    this.name = 'AuthNotConfiguredError';
  }
}

/** An Apple/Google identity token failed verification. */
export class IdentityTokenError extends AuthError {
  constructor(code: string, message = 'Sign-in could not be verified. Try again.') {
    super(code, 401, message);
    this.name = 'IdentityTokenError';
  }
}
