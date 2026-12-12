// One error shape for the whole API: { "error": { "code", "message", "details"? } }.

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'validation', message, details);
export const unauthorized = (message = 'Sign in first') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have the right to do this') => new AppError(403, 'forbidden', message);
export const notFound = (what = 'Record') => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (message: string, details?: unknown) => new AppError(409, 'conflict', message, details);
/** A business rule said no (wrong status, over capacity, mixed room…). `code` names the rule so the UI can translate it. */
export const ruleViolation = (code: string, message: string, details?: unknown) => new AppError(422, code, message, details);
export const tooMany = (message = 'Too many attempts. Try again later.') => new AppError(429, 'too_many_requests', message);
