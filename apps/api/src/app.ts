import cors from 'cors';
import express from 'express';
import { mcpHandler } from './mcp/server.js';
import { partnerRouter } from './partner/routes.js';
import { errorHandler, restRouter } from './routes/rest.js';

export function createApp() {
  const app = express();
  const origins = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').split(',').map((s) => s.trim());
  app.use(cors({ origin: origins, allowedHeaders: ['Authorization', 'X-Restaurant-Key', 'X-Group-Key', 'Content-Type', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Accept'], exposedHeaders: ['Mcp-Session-Id'] }));
  app.use(express.json({ limit: '256kb' }));
  app.use('/api', partnerRouter()); // partner/admin auth is its own (X-Restaurant-Key / ADMIN_SECRET); only /api/partner and /api/admin paths match
  app.use('/api', restRouter());
  app.all('/mcp', mcpHandler);
  app.use(errorHandler);
  return app;
}
