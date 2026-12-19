import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAccountingReportsRouter } from './modules/accountingReportsRoutes.ts';
import { createAdminRouter } from './modules/adminRoutes.ts';
import { createAuthRouter } from './modules/authRoutes.ts';
import { createBusinessRouter } from './modules/businessRoutes.ts';
import { createHardwareRouter } from './modules/hardwareRoutes.ts';
import { createInventoryRouter } from './modules/inventoryRoutes.ts';
import { createOperationsRouter } from './modules/operationsRoutes.ts';
import { createMpesaCallbackRouter, createMpesaRouter } from './modules/mpesaRoutes.ts';
import { createPosRouter } from './modules/posRoutes.ts';
import { createVerticalRouter } from './modules/verticalRoutes.ts';

export function createApiApp(db: DatabaseSync) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'morbil-pos-api', phase: 6 });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/businesses', createBusinessRouter(db));
  app.use('/api/businesses', createInventoryRouter(db));
  app.use('/api/businesses', createPosRouter(db));
  app.use('/api/businesses', createOperationsRouter(db));
  app.use('/api/businesses', createVerticalRouter(db));
  app.use('/api/businesses', createAccountingReportsRouter(db));
  app.use('/api/businesses', createHardwareRouter(db));
  app.use('/api/businesses', createMpesaRouter(db));
  app.use('/api/integrations/mpesa', createMpesaCallbackRouter(db));
  app.use('/api/admin', createAdminRouter(db));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const parserStatus = (err as Error & { status?: number }).status;
      if (parserStatus === 413) {
        console.warn('Request body rejected: size limit exceeded.');
        res.status(413).json({ error: 'Request body is too large.' });
        return;
      }
      if (parserStatus === 400) {
        console.warn('Invalid request body rejected.');
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }
      console.error('Unhandled API error:', err.message);
      res.status(500).json({ error: 'An internal server error occurred.' });
    }
  );

  return app;
}
