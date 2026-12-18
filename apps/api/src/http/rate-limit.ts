import { type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

/** Per client IP and host: `limit` requests per `windowMinutes`, then 429. */
export function limiter(enabled: boolean, limit: number, windowMinutes: number): RequestHandler {
  if (!enabled) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `${req.ip}|${String(req.headers.host)}`,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'too_many_requests',
        message: 'Too many attempts. Wait a few minutes and try again.',
      });
    },
  });
}
