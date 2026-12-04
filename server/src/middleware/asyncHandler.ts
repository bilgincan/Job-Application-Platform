import type { NextFunction, Request, RequestHandler, Response } from 'express';

export type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

/**
 * Wraps an async route handler so rejected promises reach Express.
 * `onError` may answer the request itself (return true) instead of passing the error on.
 */
export function asyncHandler(fn: AsyncHandler, onError?: (err: unknown, res: Response) => boolean): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch((err: unknown) => {
      if (onError?.(err, res)) return;
      next(err);
    });
  };
}
