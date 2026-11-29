import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAIRouter, seedDemoCache } from './routes/ai.js';
import { createTasksRouter } from './routes/tasks.js';
import { getConfiguredModel, isGeminiConfigured } from './services/gemini.js';
import { getLocalTodayISO } from './services/planner.js';
import { TTLCache } from './utils/cache.js';
import { AILimiter } from './utils/limiter.js';

const __filename = fileURLToPath(import.meta.url);

export function createApp({ aiClient, cache, limiter, seedDemo = true, initialTasks } = {}) {
  const app = express();
  const appCache = cache || new TTLCache();
  const appLimiter = limiter || new AILimiter();
  const allowedOrigin = process.env.CORS_ORIGIN?.trim() || '*';

  if (seedDemo) {
    seedDemoCache(appCache, getLocalTodayISO());
  }

  // CORS middleware so the standalone frontend (e.g. http://localhost:5173) can call the backend
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/', (_req, res) => {
    const frontendPort = Number(process.env.FRONTEND_PORT) || 5173;
    res.json({
      ok: true,
      service: 'smart-todo-planner-backend',
      frontendUrl: `http://localhost:${frontendPort}`,
      healthEndpoint: '/api/health',
    });
  });

  app.get('/api/health', (_req, res) => {
    const budget = appLimiter.getStatus();
    res.json({
      ok: true,
      geminiConfigured: isGeminiConfigured(aiClient),
      model: getConfiguredModel(),
      dailyBudget: {
        used: budget.used,
        limit: budget.limit,
        remaining: budget.remaining,
        date: budget.date,
      },
      rateLimitPerMin: budget.rateLimitPerMin,
      cacheSize: appCache.size(),
    });
  });

  app.use('/api', createAIRouter({ cache: appCache, limiter: appLimiter, aiClient }));
  app.use('/api', createTasksRouter({ initialTasks }));

  // Clean JSON 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, errorCode: 'NOT_FOUND', error: 'API route not found.' });
  });

  // JSON body-parse and unexpected error handler (never expose HTML stacktraces)
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      return res.status(400).json({
        ok: false,
        errorCode: 'INVALID_JSON_BODY',
        error: 'Malformed JSON in request body.',
      });
    }
    return res.status(err?.status || 500).json({
      ok: false,
      errorCode: 'INTERNAL_ERROR',
      error: 'An unexpected server error occurred.',
    });
  });

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  const server = app.listen(port, () => {
    console.log(`Backend API running at http://localhost:${port}`);
  });
  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE') {
      console.error(
        `Port ${port} is already in use. Stop the process using port ${port} or set PORT in .env.`
      );
      process.exit(1);
    }
    throw err;
  });
}
