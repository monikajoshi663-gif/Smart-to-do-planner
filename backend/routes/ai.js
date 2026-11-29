import express from 'express';
import {
  addDays,
  buildRuleBasedExplanation,
  createSeedTasks,
  generatePlan,
  getLocalTodayISO,
  isValidISODate,
} from '../services/planner.js';
import {
  explainPlanWithGemini,
  parseTaskWithGemini,
  suggestTaskWithGemini,
} from '../services/gemini.js';
import { hashCacheKey } from '../utils/cache.js';

export const MAX_TASK_TEXT_LENGTH = 300;

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/**
 * Builds the minimal compact plan payload sent to Gemini (Section 7A rule 3).
 */
export function buildCompactPlan(plan) {
  return {
    today: plan.today,
    dailyHours: plan.dailyHours,
    schedule: (plan.schedule || []).slice(0, 7).map((day) => ({
      day: day.dayNumber,
      date: day.date,
      used: day.usedHours,
      cap: day.capacityHours,
      tasks: (day.items || []).map((item) => ({
        title: item.title,
        score: item.score,
        h: item.hours,
        due: item.deadline,
        risk: item.isAtRisk,
      })),
    })),
    atRisk: (plan.atRiskTasks || []).map((t) => ({
      title: t.title,
      due: t.deadline,
      finishes: t.lastScheduledDay,
    })),
    overdue: (plan.overdueTasks || []).map((t) => ({
      title: t.title,
      due: t.deadline,
    })),
  };
}

/**
 * Pre-caches demo sample tasks and initial demo explanation for hackathon demo safety (Section 7A rule 10).
 */
export function seedDemoCache(cache, today = getLocalTodayISO()) {
  const demoParses = [
    {
      input: 'Finish report by Friday, about 3 hours, high priority',
      task: {
        title: 'Finish report',
        description: '',
        priority: 'High',
        deadline: addDays(today, 5),
        effort: 3,
      },
    },
    {
      input: 'Submit report today, 2 hours, high priority',
      task: {
        title: 'Submit report',
        description: 'Finalise metrics and send the weekly summary report.',
        priority: 'High',
        deadline: today,
        effort: 2,
      },
    },
    {
      input: 'Prepare presentation in 2 days, 4 hours, high priority',
      task: {
        title: 'Prepare presentation',
        description: 'Build slides and rehearse key talking points.',
        priority: 'High',
        deadline: addDays(today, 2),
        effort: 4,
      },
    },
    {
      input: 'Study for exam in 3 days, 6 hours, medium priority',
      task: {
        title: 'Study for exam',
        description: 'Review chapters 4-7 and complete practice problems.',
        priority: 'Medium',
        deadline: addDays(today, 3),
        effort: 6,
      },
    },
    {
      input: 'Reply to emails in 4 days, 1 hour, low priority',
      task: {
        title: 'Reply to emails',
        description: 'Clear inbox follow-ups and confirm meeting times.',
        priority: 'Low',
        deadline: addDays(today, 4),
        effort: 1,
      },
    },
  ];

  for (const sample of demoParses) {
    const key = hashCacheKey('parse', { text: sample.input.toLowerCase(), today });
    cache.set(key, sample.task);
  }

  const demoPlan = generatePlan(createSeedTasks(today), { today, dailyHours: 6 });
  const demoCompact = buildCompactPlan(demoPlan);
  const explainKey = hashCacheKey('explain', demoCompact);
  cache.set(explainKey, {
    summary:
      'Start today with "Submit report" (2h) since it is due today, followed by "Prepare presentation" (4h) to use all 6 available hours. "Study for exam" fills Day 2 (6h), while "Draft lab notes" is flagged at risk because it finishes after its deadline.',
    tips: [
      '"Draft lab notes" (due tomorrow) is pushed past its deadline by higher-priority work — consider adding 1–2 extra hours today or trimming scope.',
      'Knock out "Submit report" first to clear today’s hard deadline before starting presentation slides.',
    ],
  });
}

export function createAIRouter({ cache, limiter, aiClient } = {}) {
  const router = express.Router();

  // FR11: Natural-language task entry -> structured JSON
  router.post('/parse-task', async (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const today = isValidISODate(req.body?.today) ? req.body.today : getLocalTodayISO();

    if (!rawText) {
      return res.status(400).json({
        ok: false,
        errorCode: 'EMPTY_INPUT',
        error: 'Task description text is required.',
      });
    }
    if (rawText.length > MAX_TASK_TEXT_LENGTH) {
      return res.status(400).json({
        ok: false,
        errorCode: 'INPUT_TOO_LONG',
        error: `Task text must be ${MAX_TASK_TEXT_LENGTH} characters or fewer (got ${rawText.length}).`,
      });
    }

    const cacheKey = hashCacheKey('parse', { text: rawText.toLowerCase(), today });
    const cachedTask = cache.get(cacheKey);
    if (cachedTask) {
      return res.json({ ok: true, source: 'cache', cached: true, task: cachedTask });
    }

    const rate = limiter.checkRateLimit(getClientIp(req));
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        fallback: true,
        rateLimited: true,
        errorCode: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
        error: `AI rate limit reached (${limiter.rateLimitPerMin}/min). Use manual entry or wait ${rate.retryAfterSec}s.`,
      });
    }

    if (!limiter.hasDailyBudget()) {
      return res.status(200).json({
        ok: false,
        fallback: true,
        quotaExceeded: true,
        errorCode: 'QUOTA_EXCEEDED',
        error: 'AI limit reached, use manual entry.',
      });
    }

    try {
      limiter.consumeDailyBudget();
      const task = await parseTaskWithGemini({ text: rawText, today, aiClient });
      cache.set(cacheKey, task);
      return res.json({ ok: true, source: 'gemini', cached: false, task });
    } catch (err) {
      return res.status(200).json({
        ok: false,
        fallback: true,
        errorCode: err.code || 'AI_UNAVAILABLE',
        error: `${err.message} Using manual entry instead.`,
      });
    }
  });

  // FR12: Suggest priority & effort when left blank
  router.post('/suggest-task', async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const deadline = isValidISODate(req.body?.deadline) ? req.body.deadline : '';
    const today = isValidISODate(req.body?.today) ? req.body.today : getLocalTodayISO();

    if (!title) {
      return res.status(400).json({
        ok: false,
        errorCode: 'EMPTY_TITLE',
        error: 'Title is required to suggest priority and effort.',
      });
    }
    if (title.length + description.length > MAX_TASK_TEXT_LENGTH) {
      return res.status(400).json({
        ok: false,
        errorCode: 'INPUT_TOO_LONG',
        error: `Combined title and notes must be ${MAX_TASK_TEXT_LENGTH} characters or fewer.`,
      });
    }

    const cacheKey = hashCacheKey('suggest', {
      title: title.toLowerCase(),
      description: description.toLowerCase(),
      deadline,
      today,
    });
    const cachedSuggestion = cache.get(cacheKey);
    if (cachedSuggestion) {
      return res.json({ ok: true, source: 'cache', cached: true, suggestion: cachedSuggestion });
    }

    const rate = limiter.checkRateLimit(getClientIp(req));
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        fallback: true,
        rateLimited: true,
        errorCode: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
        error: `AI rate limit reached (${limiter.rateLimitPerMin}/min). Try again in ${rate.retryAfterSec}s.`,
        suggestion: {
          priority: 'Medium',
          effort: 1,
          reason: `Rate limit reached (${limiter.rateLimitPerMin}/min); using default estimate.`,
        },
      });
    }

    if (!limiter.hasDailyBudget()) {
      return res.status(200).json({
        ok: false,
        fallback: true,
        quotaExceeded: true,
        errorCode: 'QUOTA_EXCEEDED',
        error: 'AI limit reached, use manual entry.',
        suggestion: {
          priority: 'Medium',
          effort: 1,
          reason: 'AI limit reached; using default estimate.',
        },
      });
    }

    try {
      limiter.consumeDailyBudget();
      const suggestion = await suggestTaskWithGemini({ title, description, deadline, today, aiClient });
      cache.set(cacheKey, suggestion);
      return res.json({ ok: true, source: 'gemini', cached: false, suggestion });
    } catch (err) {
      return res.status(200).json({
        ok: false,
        fallback: true,
        errorCode: err.code || 'AI_UNAVAILABLE',
        error: `${err.message} Using default Medium / 1h estimate.`,
        suggestion: {
          priority: 'Medium',
          effort: 1,
          reason: `${err.message} Using default estimate.`,
        },
      });
    }
  });

  // FR13: Explain generated plan in plain language
  router.post('/explain-plan', async (req, res) => {
    const plan = req.body?.plan;
    if (!plan || typeof plan !== 'object' || !Array.isArray(plan.schedule)) {
      return res.status(400).json({
        ok: false,
        errorCode: 'INVALID_PLAN',
        error: 'A valid plan object with a schedule array is required.',
      });
    }

    const fallbackExplanation = buildRuleBasedExplanation(plan);
    if (!Array.isArray(plan.scoredTasks) || plan.scoredTasks.length === 0) {
      return res.json({ ok: true, ...fallbackExplanation });
    }

    const compactPlan = buildCompactPlan(plan);
    const cacheKey = hashCacheKey('explain', compactPlan);
    const cachedExplain = cache.get(cacheKey);
    if (cachedExplain) {
      return res.json({
        ok: true,
        source: 'cache',
        cached: true,
        summary: cachedExplain.summary,
        tips: cachedExplain.tips,
      });
    }

    const rate = limiter.checkRateLimit(getClientIp(req));
    if (!rate.allowed) {
      return res.status(200).json({
        ok: true,
        fallback: true,
        rateLimited: true,
        errorCode: 'RATE_LIMITED',
        notice: `AI rate limit reached (${limiter.rateLimitPerMin}/min). Showing rule-based summary.`,
        ...fallbackExplanation,
      });
    }

    if (!limiter.hasDailyBudget()) {
      return res.status(200).json({
        ok: true,
        fallback: true,
        quotaExceeded: true,
        errorCode: 'QUOTA_EXCEEDED',
        notice: 'AI limit reached. Showing rule-based summary.',
        ...fallbackExplanation,
      });
    }

    try {
      limiter.consumeDailyBudget();
      const explained = await explainPlanWithGemini({ compactPlan, aiClient });
      const result = {
        summary: explained.summary || fallbackExplanation.summary,
        tips: explained.tips.length > 0 ? explained.tips : fallbackExplanation.tips,
      };
      cache.set(cacheKey, result);
      return res.json({ ok: true, source: 'gemini', cached: false, ...result });
    } catch (err) {
      return res.json({
        ok: true,
        fallback: true,
        errorCode: err.code || 'AI_UNAVAILABLE',
        notice: `${err.message} Showing rule-based summary.`,
        ...fallbackExplanation,
      });
    }
  });

  return router;
}
