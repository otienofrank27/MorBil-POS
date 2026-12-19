import type { NextFunction, Request, Response } from 'express';

interface RateLimitWindow {
  count: number;
  resetAt: number;
}

export function createRateLimit(limit: number, windowMs: number) {
  const windows = new Map<string, RateLimitWindow>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const address = req.socket.remoteAddress ?? 'unknown';
    const key = address.startsWith('::ffff:') ? address.slice(7) : address;
    let window = windows.get(key);

    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + windowMs };
      windows.set(key, window);
    }

    if (window.count >= limit) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((window.resetAt - now) / 1000))));
      res.status(429).json({ error: 'Too many requests. Please try again later.' });
      return;
    }

    window.count += 1;
    if (windows.size > 1024) {
      for (const [windowKey, value] of windows) {
        if (value.resetAt <= now) windows.delete(windowKey);
      }
      while (windows.size > 1024) {
        const oldestKey = windows.keys().next().value;
        if (oldestKey === undefined) break;
        windows.delete(oldestKey);
      }
    }
    next();
  };
}
