import { type ErrorRequestHandler, type RequestHandler } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
    public readonly details?: unknown,
  ) {
    super(message ?? code);
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Sign in to continue.') =>
  new HttpError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have access to this.') =>
  new HttpError(403, 'forbidden', message);
/** Used for anything the caller may not see, so existence is never revealed. */
export const notFound = (message = 'Not found.') => new HttpError(404, 'not_found', message);
export const conflict = (message: string) => new HttpError(409, 'conflict', message);

export const apiNotFound: RequestHandler = (_req, _res, next) => next(notFound());

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'bad_request',
      message: 'Some fields are not valid.',
      fields: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }
  // Body parser errors (malformed JSON, too large) carry a status.
  const status = typeof err?.status === 'number' && err.status < 500 ? err.status : 500;
  if (status >= 500) {
    req.log?.error({ err }, 'unhandled error');
  }
  res.status(status).json({
    error: status >= 500 ? 'internal_error' : 'bad_request',
    message:
      status >= 500 ? 'Something went wrong. Please try again.' : 'The request is not valid.',
  });
};
