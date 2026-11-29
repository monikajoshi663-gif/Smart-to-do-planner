import { GoogleGenAI, Type } from '@google/genai';
import { isValidISODate } from './planner.js';

export const GEMINI_TIMEOUT_MS = 10000;
export const PARSE_MAX_OUTPUT_TOKENS = 150;
export const EXPLAIN_MAX_OUTPUT_TOKENS = 200;

export class GeminiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'GeminiError';
    this.code = code;
    this.status = status;
  }
}

export function getConfiguredModel() {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite-preview';
}

export function isGeminiConfigured(aiClient) {
  if (aiClient) return true;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'your_key_here' && apiKey !== 'your_gemini_api_key_here');
}

function getAIClient(overrideClient) {
  if (overrideClient) return overrideClient;
  if (!isGeminiConfigured()) return null;
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY.trim() });
}

function classifyGeminiError(err) {
  if (err instanceof GeminiError) return err;
  const msg = String(err?.message || 'Unknown Gemini error');
  const status = err?.status;

  if (err?.code === 'TIMEOUT' || msg.includes('timed out')) {
    return new GeminiError('Gemini took too long to respond.', 'TIMEOUT', 504);
  }
  if (status === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return new GeminiError('Gemini API rate limit or quota exceeded.', 'RATE_LIMIT', 429);
  }
  if (status === 503 || msg.includes('503') || msg.includes('UNAVAILABLE')) {
    return new GeminiError('Gemini is temporarily experiencing high demand.', 'SERVICE_UNAVAILABLE', 503);
  }
  if (status === 401 || status === 403 || msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
    return new GeminiError('Gemini API key was rejected. Check GEMINI_API_KEY in .env.', 'AUTH_ERROR', 401);
  }
  if (err instanceof SyntaxError || msg.includes('JSON')) {
    return new GeminiError('Gemini returned malformed JSON.', 'INVALID_JSON', 502);
  }
  return new GeminiError('Gemini request failed.', 'UPSTREAM_ERROR', status || 502);
}

function isRetryableError(err) {
  return ['TIMEOUT', 'RATE_LIMIT', 'SERVICE_UNAVAILABLE'].includes(err?.code);
}

function parseJsonSafely(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new GeminiError('Empty response from Gemini.', 'INVALID_RESPONSE', 502);
  }
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');
  return JSON.parse(cleaned);
}

/**
 * Calls Gemini once, retrying at most once on timeout, 429, or 503.
 */
async function callGeminiWithRetry({ prompt, responseSchema, maxOutputTokens, aiClient }) {
  const ai = getAIClient(aiClient);
  if (!ai) {
    throw new GeminiError('GEMINI_API_KEY is not configured.', 'NO_API_KEY', 503);
  }

  const model = getConfiguredModel();
  let lastError;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    let timerId;

    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema,
            maxOutputTokens,
            abortSignal: controller.signal,
          },
        }),
        new Promise((_, reject) => {
          timerId = setTimeout(() => {
            controller.abort();
            reject(new GeminiError(`Gemini request timed out after ${GEMINI_TIMEOUT_MS}ms`, 'TIMEOUT', 504));
          }, GEMINI_TIMEOUT_MS);
        }),
      ]);

      return parseJsonSafely(response?.text);
    } catch (err) {
      const classified = classifyGeminiError(err);
      lastError = classified;
      if (attempt === 0 && isRetryableError(classified)) {
        continue;
      }
      throw classified;
    } finally {
      clearTimeout(timerId);
    }
  }

  throw lastError;
}

/**
 * FR11: Parse natural-language task text into structured JSON (maxOutputTokens: 150).
 */
export async function parseTaskWithGemini({ text, today, aiClient }) {
  const prompt = [
    `Today:${today}. Parse task into JSON.`,
    `Fields: title (short), description (brief or ""), priority (High|Medium|Low), deadline (YYYY-MM-DD), effort (hours>0, default 1).`,
    `Input:"${text}"`,
  ].join(' ');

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

  const parsed = await callGeminiWithRetry({
    prompt,
    responseSchema,
    maxOutputTokens: PARSE_MAX_OUTPUT_TOKENS,
    aiClient,
  });

  const title = String(parsed.title || '').trim();
  return {
    title: title || text.slice(0, 80),
    description: String(parsed.description || '').trim(),
    priority: ['High', 'Medium', 'Low'].includes(parsed.priority) ? parsed.priority : 'Medium',
    deadline: isValidISODate(String(parsed.deadline || '')) ? parsed.deadline : today,
    effort:
      Number.isFinite(Number(parsed.effort)) && Number(parsed.effort) > 0
        ? Math.min(500, Math.round(Number(parsed.effort) * 100) / 100)
        : 1,
  };
}

/**
 * FR12: Suggest priority and effort when left blank (maxOutputTokens: 150).
 */
export async function suggestTaskWithGemini({ title, description, deadline, today, aiClient }) {
  const prompt = [
    `Today:${today}. Suggest priority (High|Medium|Low), effort (hours), and 1-sentence reason.`,
    `Title:"${title}"`,
    description ? `Notes:"${description}"` : '',
    deadline ? `Due:${deadline}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      priority: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
      effort: { type: Type.NUMBER },
      reason: { type: Type.STRING },
    },
    required: ['priority', 'effort', 'reason'],
  };

  const suggestion = await callGeminiWithRetry({
    prompt,
    responseSchema,
    maxOutputTokens: PARSE_MAX_OUTPUT_TOKENS,
    aiClient,
  });

  return {
    priority: ['High', 'Medium', 'Low'].includes(suggestion.priority) ? suggestion.priority : 'Medium',
    effort:
      Number.isFinite(Number(suggestion.effort)) && Number(suggestion.effort) > 0
        ? Math.min(500, Math.round(Number(suggestion.effort) * 100) / 100)
        : 1,
    reason: String(suggestion.reason || 'Suggested by Gemini based on task scope.').trim(),
  };
}

/**
 * FR13: Explain a compact schedule summary in plain language (maxOutputTokens: 200).
 */
export async function explainPlanWithGemini({ compactPlan, aiClient }) {
  const prompt = [
    'Summarize what to start today and give 1-3 short tips for overdue or at-risk tasks.',
    `Plan:${JSON.stringify(compactPlan)}`,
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

  const explained = await callGeminiWithRetry({
    prompt,
    responseSchema,
    maxOutputTokens: EXPLAIN_MAX_OUTPUT_TOKENS,
    aiClient,
  });

  return {
    summary: String(explained.summary || '').trim(),
    tips: Array.isArray(explained.tips)
      ? explained.tips.map((t) => String(t).trim()).filter(Boolean)
      : [],
  };
}
