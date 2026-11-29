import express from 'express';
import {
  createSeedTasks,
  generatePlan,
  getLocalTodayISO,
  isValidISODate,
  validateTaskInput,
} from '../services/planner.js';

export function createTasksRouter({ initialTasks } = {}) {
  const router = express.Router();
  let tasks = Array.isArray(initialTasks) ? [...initialTasks] : createSeedTasks(getLocalTodayISO());

  // Rule-based schedule generation endpoint (never calls Gemini)
  router.post('/plan', (req, res) => {
    if (req.body?.tasks !== undefined && !Array.isArray(req.body.tasks)) {
      return res.status(400).json({ ok: false, error: '`tasks` must be an array.' });
    }
    if (req.body?.dailyHours !== undefined) {
      const hours = Number(req.body.dailyHours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
        return res.status(400).json({
          ok: false,
          error: '`dailyHours` must be a number between 0.5 and 24.',
        });
      }
    }
    if (req.body?.today !== undefined && !isValidISODate(req.body.today)) {
      return res.status(400).json({
        ok: false,
        error: '`today` must be a valid YYYY-MM-DD date.',
      });
    }

    const inputTasks = Array.isArray(req.body?.tasks) ? req.body.tasks : tasks;
    const plan = generatePlan(inputTasks, {
      today: req.body?.today,
      dailyHours: req.body?.dailyHours,
      workingDays: req.body?.workingDays,
      applyBuffer: Boolean(req.body?.applyBuffer),
    });
    return res.json({ ok: true, plan });
  });

  // Optional task CRUD endpoints
  router.get('/tasks', (_req, res) => {
    res.json({ ok: true, tasks });
  });

  router.post('/tasks', (req, res) => {
    const { valid, errors, fieldErrors, normalized } = validateTaskInput(req.body);
    if (!valid) {
      return res.status(400).json({ ok: false, error: errors[0], errors, fieldErrors });
    }
    tasks.push(normalized);
    return res.status(201).json({ ok: true, task: normalized });
  });

  router.put('/tasks/:id', (req, res) => {
    const idx = tasks.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ ok: false, error: 'Task not found.' });
    }
    const merged = { ...tasks[idx], ...req.body, id: tasks[idx].id };
    const { valid, errors, fieldErrors, normalized } = validateTaskInput(merged);
    if (!valid) {
      return res.status(400).json({ ok: false, error: errors[0], errors, fieldErrors });
    }
    tasks[idx] = normalized;
    return res.json({ ok: true, task: normalized });
  });

  router.delete('/tasks/:id', (req, res) => {
    const before = tasks.length;
    tasks = tasks.filter((t) => t.id !== req.params.id);
    if (tasks.length === before) {
      return res.status(404).json({ ok: false, error: 'Task not found.' });
    }
    return res.json({ ok: true });
  });

  return router;
}
