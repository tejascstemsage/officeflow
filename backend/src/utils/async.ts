import type { NextFunction, Request, RequestHandler, Response } from 'express';
/** Express 4 doesn't forward rejected promises; this does. */
export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };
