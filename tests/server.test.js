import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server.js';
import { createSeedTasks, generatePlan } from '../shared/planner.js';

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

test('POST /api/parse-task returns structured JSON from Gemini client', async () => {
  const mockAI = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          title: 'Finish quarterly report',
          description: 'Compile Q4 numbers',
          priority: 'High',
          deadline: '2026-12-04',
          effort: 3,
        }),
      }),
    },
  };

  const { server, baseUrl } = await startServer(createApp({ aiClient: mockAI }));
  try {
    const res = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Finish quarterly report by Friday, 3 hours, high priority',
        today: '2026-11-29',
      }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.source, 'gemini');
    assert.equal(data.task.title, 'Finish quarterly report');
    assert.equal(data.task.priority, 'High');
    assert.equal(data.task.effort, 3);
  } finally {
    server.close();
  }
});

test('POST /api/parse-task falls back cleanly when Gemini fails (FR14)', async () => {
  const failingAI = {
    models: {
      generateContent: async () => {
        throw new Error('503 Service Unavailable');
      },
    },
  };

  const { server, baseUrl } = await startServer(createApp({ aiClient: failingAI }));
  try {
    const res = await fetch(`${baseUrl}/api/parse-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Study algorithms', today: '2026-11-29' }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, false);
    assert.equal(data.fallback, true);
    assert.ok(data.error.includes('manually'));
  } finally {
    server.close();
  }
});

test('POST /api/suggest-task returns priority and effort suggestion', async () => {
  const mockAI = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          priority: 'High',
          effort: 2.5,
          reason: 'Preparing for an exam usually takes a few focused hours.',
        }),
      }),
    },
  };

  const { server, baseUrl } = await startServer(createApp({ aiClient: mockAI }));
  try {
    const res = await fetch(`${baseUrl}/api/suggest-task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Study for midterm', today: '2026-11-29' }),
    });
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.suggestion.priority, 'High');
    assert.equal(data.suggestion.effort, 2.5);
  } finally {
    server.close();
  }
});

test('POST /api/explain-plan falls back to deterministic summary when Gemini fails', async () => {
  const failingAI = {
    models: {
      generateContent: async () => {
        throw new Error('Network error');
      },
    },
  };

  const plan = generatePlan(createSeedTasks('2026-11-29'), {
    today: '2026-11-29',
    dailyHours: 6,
  });

  const { server, baseUrl } = await startServer(createApp({ aiClient: failingAI }));
  try {
    const res = await fetch(`${baseUrl}/api/explain-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.fallback, true);
    assert.equal(data.source, 'rule-based');
    assert.ok(data.summary.includes('Submit report'));
    assert.ok(Array.isArray(data.tips) && data.tips.length > 0);
  } finally {
    server.close();
  }
});
