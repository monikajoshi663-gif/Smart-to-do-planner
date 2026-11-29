import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../backend/index.js';
import { createSeedTasks, generatePlan, getLocalTodayISO } from '../backend/services/planner.js';
import { TTLCache, hashCacheKey } from '../backend/utils/cache.js';
import { AILimiter } from '../backend/utils/limiter.js';
import { createFrontendServer } from '../frontend/server.js';

function startServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

test('TTLCache caches and expires entries after TTL', () => {
  let nowMs = 1_000_000;
  const cache = new TTLCache({ ttlMs: 5000, now: () => nowMs });
  const key = hashCacheKey('parse', { text: 'hello' });

  cache.set(key, { title: 'Hello' });
  assert.deepEqual(cache.get(key), { title: 'Hello' });
  assert.equal(cache.size(), 1);

  nowMs += 5000;
  assert.equal(cache.get(key), undefined);
  assert.equal(cache.size(), 0);
});

test('AILimiter enforces per-IP rate limit and daily budget with UTC rollover', () => {
  let nowMs = Date.UTC(2026, 10, 29, 12, 0, 0);
  const limiter = new AILimiter({ rateLimitPerMin: 2, maxDailyCalls: 3, now: () => nowMs });

  assert.equal(limiter.checkRateLimit('1.2.3.4').allowed, true);
  assert.equal(limiter.checkRateLimit('1.2.3.4').allowed, true);
  assert.equal(limiter.checkRateLimit('1.2.3.4').allowed, false);
  // Separate IP still allowed
  assert.equal(limiter.checkRateLimit('5.6.7.8').allowed, true);

  assert.equal(limiter.consumeDailyBudget(), true);
  assert.equal(limiter.consumeDailyBudget(), true);
  assert.equal(limiter.consumeDailyBudget(), true);
  assert.equal(limiter.hasDailyBudget(), false);
  assert.equal(limiter.consumeDailyBudget(), false);

  // Next UTC day resets daily counter
  nowMs += 24 * 60 * 60 * 1000;
  assert.equal(limiter.hasDailyBudget(), true);
  assert.equal(limiter.getStatus().used, 0);
});

test('POST /api/parse-task caches identical requests and enforces 300-char limit', async () => {
  let geminiCalls = 0;
  let capturedConfig = null;
  const mockAI = {
    models: {
      generateContent: async (opts) => {
        geminiCalls += 1;
        capturedConfig = opts.config;
        return {
          text: JSON.stringify({
            title: 'Finish quarterly report',
            description: 'Compile Q4 numbers',
            priority: 'High',
            deadline: '2026-12-04',
            effort: 3,
          }),
        };
      },
    },
  };

  const { server, baseUrl } = await startServer(createApp({ aiClient: mockAI, seedDemo: false }));
  try {
    // Reject > 300 chars before calling Gemini
    const longRes = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'a'.repeat(301), today: '2026-11-29' }),
    });
    assert.equal(longRes.status, 400);
    assert.equal(geminiCalls, 0);

    // First call hits Gemini with low maxOutputTokens (150)
    const first = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Finish quarterly report by Friday, 3 hours, high priority',
        today: '2026-11-29',
      }),
    }).then((r) => r.json());

    assert.equal(first.ok, true);
    assert.equal(first.source, 'gemini');
    assert.equal(first.cached, false);
    assert.equal(capturedConfig.maxOutputTokens, 150);
    assert.equal(geminiCalls, 1);

    // Identical second call hits cache without calling Gemini again
    const second = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Finish quarterly report by Friday, 3 hours, high priority',
        today: '2026-11-29',
      }),
    }).then((r) => r.json());

    assert.equal(second.ok, true);
    assert.equal(second.source, 'cache');
    assert.equal(second.cached, true);
    assert.equal(geminiCalls, 1);
  } finally {
    server.close();
  }
});

test('POST /api/parse-task retries at most once on 429 then falls back cleanly', async () => {
  let attempts = 0;
  const flakyAI = {
    models: {
      generateContent: async () => {
        attempts += 1;
        const err = new Error('429 RESOURCE_EXHAUSTED');
        err.status = 429;
        throw err;
      },
    },
  };

  const { server, baseUrl } = await startServer(createApp({ aiClient: flakyAI, seedDemo: false }));
  try {
    const res = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Prepare slides', today: '2026-11-29' }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, false);
    assert.equal(data.fallback, true);
    assert.equal(attempts, 2); // Initial attempt + 1 retry max
  } finally {
    server.close();
  }
});

test('Daily budget cap blocks further Gemini calls and returns clear fallback message', async () => {
  let geminiCalls = 0;
  const mockAI = {
    models: {
      generateContent: async () => {
        geminiCalls += 1;
        return {
          text: JSON.stringify({
            title: 'Task',
            description: '',
            priority: 'Medium',
            deadline: '2026-11-29',
            effort: 1,
          }),
        };
      },
    },
  };

  const limiter = new AILimiter({ rateLimitPerMin: 10, maxDailyCalls: 1 });
  const { server, baseUrl } = await startServer(
    createApp({ aiClient: mockAI, limiter, seedDemo: false })
  );
  try {
    const first = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'First unique task', today: '2026-11-29' }),
    }).then((r) => r.json());
    assert.equal(first.ok, true);
    assert.equal(geminiCalls, 1);

    const second = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Second unique task', today: '2026-11-29' }),
    }).then((r) => r.json());
    assert.equal(second.ok, false);
    assert.equal(second.quotaExceeded, true);
    assert.equal(second.error, 'AI limit reached, use manual entry.');
    assert.equal(geminiCalls, 1);

    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.dailyBudget.used, 1);
    assert.equal(health.dailyBudget.remaining, 0);
  } finally {
    server.close();
  }
});

test('Demo pre-cache serves sample tasks and demo plan with 0 Gemini calls', async () => {
  let geminiCalls = 0;
  const neverCalledAI = {
    models: {
      generateContent: async () => {
        geminiCalls += 1;
        throw new Error('Should not be called for pre-cached demo');
      },
    },
  };

  const today = getLocalTodayISO();
  const { server, baseUrl } = await startServer(
    createApp({ aiClient: neverCalledAI, seedDemo: true })
  );
  try {
    const parsed = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Finish report by Friday, about 3 hours, high priority',
        today,
      }),
    }).then((r) => r.json());
    assert.equal(parsed.ok, true);
    assert.equal(parsed.cached, true);
    assert.equal(parsed.task.title, 'Finish report');

    const demoPlan = generatePlan(createSeedTasks(today), { today, dailyHours: 6 });
    const explained = await fetch(`${baseUrl}/api/explain-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: demoPlan }),
    }).then((r) => r.json());
    assert.equal(explained.ok, true);
    assert.equal(explained.cached, true);
    assert.ok(explained.summary.includes('Submit report'));
    assert.equal(geminiCalls, 0);
  } finally {
    server.close();
  }
});

test('POST /api/plan and /api/tasks CRUD work deterministically without Gemini', async () => {
  const { server, baseUrl } = await startServer(createApp({ seedDemo: false }));
  try {
    const created = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'API task',
        priority: 'High',
        deadline: '2026-11-30',
        effort: 2,
      }),
    }).then((r) => r.json());
    assert.equal(created.ok, true);

    const list = await fetch(`${baseUrl}/api/tasks`).then((r) => r.json());
    assert.ok(list.tasks.some((t) => t.id === created.task.id));

    const updated = await fetch(`${baseUrl}/api/tasks/${created.task.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    }).then((r) => r.json());
    assert.equal(updated.task.status, 'completed');

    const planRes = await fetch(`${baseUrl}/api/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tasks: createSeedTasks('2026-11-29'),
        today: '2026-11-29',
        dailyHours: 6,
      }),
    }).then((r) => r.json());
    assert.equal(planRes.ok, true);
    assert.equal(planRes.plan.scoredTasks.length, 5);

    const deleted = await fetch(`${baseUrl}/api/tasks/${created.task.id}`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(deleted.ok, true);
  } finally {
    server.close();
  }
});

test('Server handles malformed JSON bodies, unknown API routes, and invalid /api/plan inputs cleanly', async () => {
  const fencedOrBrokenAI = {
    models: {
      generateContent: async () => ({
        text: '```json\n{"title":"Fenced task","description":"","priority":"High","deadline":"2026-11-30","effort":2}\n```',
      }),
    },
  };

  const { server, baseUrl } = await startServer(
    createApp({ aiClient: fencedOrBrokenAI, seedDemo: false })
  );
  try {
    const badJsonRes = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    const badJson = await badJsonRes.json();
    assert.equal(badJsonRes.status, 400);
    assert.equal(badJson.errorCode, 'INVALID_JSON_BODY');

    const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
    const notFound = await notFoundRes.json();
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFound.errorCode, 'NOT_FOUND');

    const badPlanRes = await fetch(`${baseUrl}/api/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyHours: -4 }),
    });
    assert.equal(badPlanRes.status, 400);

    const fencedRes = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Fenced task tomorrow 2h high', today: '2026-11-29' }),
    }).then((r) => r.json());
    assert.equal(fencedRes.ok, true);
    assert.equal(fencedRes.task.title, 'Fenced task');
  } finally {
    server.close();
  }
});

test('Malformed JSON from Gemini triggers clean INVALID_JSON fallback', async () => {
  const brokenJsonAI = {
    models: {
      generateContent: async () => ({ text: 'not valid json {' }),
    },
  };

  const { server, baseUrl } = await startServer(
    createApp({ aiClient: brokenJsonAI, seedDemo: false })
  );
  try {
    const res = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Study physics', today: '2026-11-29' }),
    }).then((r) => r.json());
    assert.equal(res.ok, false);
    assert.equal(res.fallback, true);
    assert.equal(res.errorCode, 'INVALID_JSON');
  } finally {
    server.close();
  }
});

test('Backend exposes CORS headers and frontend server serves standalone UI assets', async () => {
  const { server: backendSrv, baseUrl: backendUrl } = await startServer(
    createApp({ seedDemo: false })
  );
  const frontendSrv = createFrontendServer();
  await new Promise((resolve) => frontendSrv.listen(0, '127.0.0.1', resolve));
  const frontendUrl = `http://127.0.0.1:${frontendSrv.address().port}`;

  try {
    const preflight = await fetch(`${backendUrl}/api/health`, { method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');

    const health = await fetch(`${backendUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('access-control-allow-origin'), '*');

    for (const asset of [
      '/',
      '/tokens.css',
      '/styles.css',
      '/app.js',
      '/config.js',
      '/planner.js',
      '/components/icons.js',
      '/components/Navbar.js',
      '/components/StatCard.js',
      '/components/TaskCard.js',
      '/components/AddTaskPanel.js',
      '/components/PlanView.js',
      '/components/Toast.js',
    ]) {
      const res = await fetch(`${frontendUrl}${asset}`);
      assert.equal(res.status, 200, `Expected 200 for ${asset}`);
    }
  } finally {
    backendSrv.close();
    frontendSrv.close();
  }
});
