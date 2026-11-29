import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import { buildRuleBasedExplanation, getLocalTodayISO } from './shared/planner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const GEMINI_TIMEOUT_MS = 8000;

function getAIClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

/**
 * Calls Gemini with structured JSON output and an 8-second timeout.
 */
async function callGeminiJSON({ prompt, responseSchema, aiClient }) {
  const ai = aiClient ?? getAIClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY is not configured.');
    err.code = 'NO_API_KEY';
    throw err;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model: DEFAULT_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema,
          abortSignal: controller.signal,
        },
      }),
      new Promise((_, reject) => {
        setTimeout(() => {
          const timeoutErr = new Error(`Gemini request timed out after ${GEMINI_TIMEOUT_MS}ms`);
          timeoutErr.code = 'TIMEOUT';
          reject(timeoutErr);
        }, GEMINI_TIMEOUT_MS);
      }),
    ]);

    const rawText = response?.text;
    if (!rawText) {
      throw new Error('Empty response from Gemini.');
    }
    return JSON.parse(rawText);
  } finally {
    clearTimeout(timeoutId);
  }
}

export function createApp({ aiClient } = {}) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Serve shared pure planner module and static frontend
  app.use('/shared', express.static(path.join(__dirname, 'shared')));
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/api/health', (_req, res) => {
    const hasKey = Boolean(
      aiClient ||
        (process.env.GEMINI_API_KEY?.trim() &&
          process.env.GEMINI_API_KEY.trim() !== 'your_gemini_api_key_here')
    );
    res.json({
      ok: true,
      geminiConfigured: hasKey,
      model: DEFAULT_MODEL,
    });
  });

  // FR11: Natural-language task entry -> structured JSON
  app.post('/api/parse-task', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const today = typeof req.body?.today === 'string' ? req.body.today : getLocalTodayISO();

    if (!text) {
      return res.status(400).json({ ok: false, error: 'Task description text is required.' });
    }

    const prompt = [
      `Today's date is ${today}.`,
      'Extract a structured to-do task from the following natural-language text.',
      'Return JSON with:',
      '- title: concise action-oriented task title',
      '- description: short helpful detail or empty string if none',
      '- priority: exactly one of "High", "Medium", or "Low" (default "Medium" if unspecified)',
      '- deadline: YYYY-MM-DD date resolved relative to today (default today if unspecified)',
      '- effort: positive number of estimated hours (default 1 if unspecified)',
      `User input: "${text}"`,
    ].join('\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        description: { type: Type.STRING },
        priority: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
        deadline: { type: Type.STRING },
        effort: { type: Type.NUMBER },
      },
      required: ['title', 'description', 'priority', 'deadline', 'effort'],
    };

    try {
      const parsed = await callGeminiJSON({ prompt, responseSchema, aiClient });
      return res.json({
        ok: true,
        source: 'gemini',
        task: {
          title: String(parsed.title || '').trim(),
          description: String(parsed.description || '').trim(),
          priority: ['High', 'Medium', 'Low'].includes(parsed.priority) ? parsed.priority : 'Medium',
          deadline: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.deadline || ''))
            ? parsed.deadline
            : today,
          effort: Number(parsed.effort) > 0 ? Math.round(Number(parsed.effort) * 100) / 100 : 1,
        },
      });
    } catch (err) {
      return res.status(200).json({
        ok: false,
        fallback: true,
        error: 'Gemini is unavailable right now. Please complete the fields manually.',
        detail: err.message,
      });
    }
  });

  // FR12: Suggest priority and effort when left blank
  app.post('/api/suggest-task', async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const deadline = typeof req.body?.deadline === 'string' ? req.body.deadline : '';
    const today = typeof req.body?.today === 'string' ? req.body.today : getLocalTodayISO();

    if (!title) {
      return res.status(400).json({ ok: false, error: 'Title is required to suggest fields.' });
    }

    const prompt = [
      `Today's date is ${today}.`,
      `Task title: "${title}"`,
      description ? `Description: "${description}"` : '',
      deadline ? `Deadline: ${deadline}` : '',
      'Suggest an appropriate priority ("High", "Medium", or "Low"), estimated effort in hours (0.25 to 24), and a 1-sentence reason.',
    ]
      .filter(Boolean)
      .join('\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        priority: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
        effort: { type: Type.NUMBER },
        reason: { type: Type.STRING },
      },
      required: ['priority', 'effort', 'reason'],
    };

    try {
      const suggestion = await callGeminiJSON({ prompt, responseSchema, aiClient });
      return res.json({
        ok: true,
        source: 'gemini',
        suggestion: {
          priority: ['High', 'Medium', 'Low'].includes(suggestion.priority)
            ? suggestion.priority
            : 'Medium',
          effort:
            Number(suggestion.effort) > 0
              ? Math.round(Number(suggestion.effort) * 100) / 100
              : 1,
          reason: String(suggestion.reason || '').trim(),
        },
      });
    } catch (err) {
      return res.status(200).json({
        ok: false,
        fallback: true,
        suggestion: {
          priority: 'Medium',
          effort: 1,
          reason: 'Default rule-based estimate (AI unavailable).',
        },
        detail: err.message,
      });
    }
  });

  // FR13: Explain the generated plan in plain language with tips for at-risk tasks
  app.post('/api/explain-plan', async (req, res) => {
    const plan = req.body?.plan;
    if (!plan || !Array.isArray(plan.schedule)) {
      return res.status(400).json({ ok: false, error: 'A valid plan object is required.' });
    }

    const fallbackExplanation = buildRuleBasedExplanation(plan);
    if (!plan.scoredTasks || plan.scoredTasks.length === 0) {
      return res.json({ ok: true, ...fallbackExplanation });
    }

    const compactPlan = {
      today: plan.today,
      dailyHours: plan.dailyHours,
      schedule: plan.schedule.slice(0, 7).map((d) => ({
        date: d.date,
        usedHours: d.usedHours,
        capacityHours: d.capacityHours,
        tasks: d.items.map((i) => ({
          title: i.title,
          hours: i.hours,
          priority: i.priority,
          deadline: i.deadline,
          isAtRisk: i.isAtRisk,
        })),
      })),
      atRiskTasks: (plan.atRiskTasks || []).map((t) => ({
        title: t.title,
        deadline: t.deadline,
        lastScheduledDay: t.lastScheduledDay,
        effort: t.effort,
      })),
      overdueTasks: (plan.overdueTasks || []).map((t) => ({
        title: t.title,
        deadline: t.deadline,
      })),
    };

    const prompt = [
      'You are a practical productivity assistant.',
      'Given this deterministic day-by-day task schedule, write:',
      '1. summary: A concise 2-3 sentence plain-language explanation of what to start today and why.',
      '2. tips: An array of 1-3 short actionable tips, specifically addressing any overdue or at-risk tasks.',
      `Schedule data:\n${JSON.stringify(compactPlan)}`,
    ].join('\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        tips: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['summary', 'tips'],
    };

    try {
      const explained = await callGeminiJSON({ prompt, responseSchema, aiClient });
      return res.json({
        ok: true,
        source: 'gemini',
        summary: String(explained.summary || fallbackExplanation.summary).trim(),
        tips:
          Array.isArray(explained.tips) && explained.tips.length > 0
            ? explained.tips.map((t) => String(t).trim()).filter(Boolean)
            : fallbackExplanation.tips,
      });
    } catch (err) {
      return res.json({
        ok: true,
        fallback: true,
        ...fallbackExplanation,
        detail: err.message,
      });
    }
  });

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, () => {
    console.log(`Smart To-Do Planner running at http://localhost:${port}`);
  });
}
