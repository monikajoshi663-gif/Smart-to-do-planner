/**
 * Pure deterministic planning engine for Smart To-Do Planner.
 * Shared between Node unit tests and the browser UI.
 */

export const PRIORITY_WEIGHTS = {
  High: 3,
  Medium: 2,
  Low: 1,
};

const MS_PER_DAY = 86_400_000;
const ROUND_FACTOR = 10_000;

function round4(value) {
  return Math.round(value * ROUND_FACTOR) / ROUND_FACTOR;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Returns today's local date formatted as YYYY-MM-DD.
 * @param {Date} [now]
 * @returns {string}
 */
export function getLocalTodayISO(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses a YYYY-MM-DD string into a UTC midnight Date.
 * @param {string} dateStr
 * @returns {Date}
 */
export function parseISODate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error(`Invalid ISO date string: "${dateStr}"`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    throw new Error(`Non-existent calendar date: "${dateStr}"`);
  }
  return date;
}

/**
 * Formats a UTC Date as YYYY-MM-DD.
 * @param {Date} date
 * @returns {string}
 */
export function formatISODate(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds a whole number of calendar days to a YYYY-MM-DD date string.
 * @param {string} dateStr
 * @param {number} days
 * @returns {string}
 */
export function addDays(dateStr, days) {
  const date = parseISODate(dateStr);
  return formatISODate(new Date(date.getTime() + days * MS_PER_DAY));
}

/**
 * Returns whole calendar days between two YYYY-MM-DD dates (toStr - fromStr).
 * @param {string} fromStr
 * @param {string} toStr
 * @returns {number}
 */
export function diffDays(fromStr, toStr) {
  const from = parseISODate(fromStr);
  const to = parseISODate(toStr);
  return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}

/**
 * Checks whether a YYYY-MM-DD string is a valid calendar date.
 * @param {string} dateStr
 * @returns {boolean}
 */
export function isValidISODate(dateStr) {
  try {
    parseISODate(dateStr);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates and normalizes a task input object.
 * @param {object} input
 * @returns {{ valid: boolean, errors: string[], fieldErrors: Record<string, string>, normalized: object|null }}
 */
export function validateTaskInput(input) {
  const errors = [];
  const fieldErrors = {};
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  const description = typeof input?.description === 'string' ? input.description.trim() : '';
  const priority = input?.priority;
  const deadline = input?.deadline;
  const effort = Number(input?.effort);
  const status = input?.status === 'completed' ? 'completed' : 'open';

  if (!title) {
    fieldErrors.title = 'Title is required.';
    errors.push(fieldErrors.title);
  } else if (title.length > 200) {
    fieldErrors.title = 'Title must be 200 characters or fewer.';
    errors.push(fieldErrors.title);
  }

  if (!PRIORITY_WEIGHTS[priority]) {
    fieldErrors.priority = 'Priority must be High, Medium, or Low.';
    errors.push(fieldErrors.priority);
  }

  if (!deadline) {
    fieldErrors.deadline = 'Deadline is required.';
    errors.push(fieldErrors.deadline);
  } else if (!isValidISODate(deadline)) {
    fieldErrors.deadline = 'Deadline must be a valid YYYY-MM-DD date.';
    errors.push(fieldErrors.deadline);
  }

  if (!Number.isFinite(effort) || effort <= 0) {
    fieldErrors.effort = 'Estimated effort must be greater than 0 hours.';
    errors.push(fieldErrors.effort);
  } else if (effort > 500) {
    fieldErrors.effort = 'Estimated effort cannot exceed 500 hours per task.';
    errors.push(fieldErrors.effort);
  }

  if (errors.length > 0) {
    return { valid: false, errors, fieldErrors, normalized: null };
  }

  return {
    valid: true,
    errors: [],
    fieldErrors: {},
    normalized: {
      id: input.id || `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      description,
      priority,
      deadline,
      effort: round2(effort),
      status,
      createdAt: input.createdAt || new Date().toISOString(),
    },
  };
}

/**
 * Computes the priority score for a single task on a reference date.
 * Formula: Score = 0.5 * P + 0.4 * U + 0.1 * E
 * @param {object} task
 * @param {string} todayStr
 * @returns {object}
 */
export function scoreTask(task, todayStr) {
  const priorityRaw = PRIORITY_WEIGHTS[task.priority] ?? 1;
  const P = priorityRaw / 3;
  const daysLeft = diffDays(todayStr, task.deadline);
  const isOverdue = daysLeft < 0;
  const U = isOverdue ? 1 : 1 / (daysLeft + 1);
  const effort = Number(task.effort);
  const E = effort <= 1 ? 1 : 0;
  const score = round4(0.5 * P + 0.4 * U + 0.1 * E);

  return {
    ...task,
    effort: round2(effort),
    score,
    components: {
      P: round4(P),
      U: round4(U),
      E,
    },
    daysLeft,
    isOverdue,
  };
}

function compareScoredTasks(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
  if (a.effort !== b.effort) return a.effort - b.effort;
  return a.title.localeCompare(b.title);
}

/**
 * Generates a scored task list and feasible day-by-day schedule.
 * @param {Array<object>} tasks
 * @param {object} [options]
 * @param {string} [options.today] - YYYY-MM-DD reference date
 * @param {number} [options.dailyHours=6] - Available hours per working day
 * @param {number[]} [options.workingDays=[0,1,2,3,4,5,6]] - Allowed UTC days (0=Sun..6=Sat)
 * @param {boolean} [options.applyBuffer=false] - Optional +20% effort buffer
 * @returns {object}
 */
export function generatePlan(tasks, options = {}) {
  const today = isValidISODate(options.today) ? options.today : getLocalTodayISO();
  const parsedDailyHours = Number(options.dailyHours);
  const dailyHours = Number.isFinite(parsedDailyHours) && parsedDailyHours > 0 ? Math.min(parsedDailyHours, 24) : 6;

  const rawWorkingDays = Array.isArray(options.workingDays)
    ? options.workingDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    : [];
  const workingDaySet = new Set(rawWorkingDays.length > 0 ? rawWorkingDays : [0, 1, 2, 3, 4, 5, 6]);
  const bufferMultiplier = options.applyBuffer ? 1.2 : 1;

  const openTasks = [];
  const completedTasks = [];

  for (const task of tasks || []) {
    if (!task || typeof task !== 'object') continue;
    if (task.status === 'completed') {
      completedTasks.push({
        ...task,
        score: 0,
        isOverdue: false,
        isAtRisk: false,
        firstScheduledDay: null,
        lastScheduledDay: null,
      });
    } else {
      const safeTask = {
        ...task,
        title: typeof task.title === 'string' && task.title.trim() ? task.title.trim() : 'Untitled task',
        priority: PRIORITY_WEIGHTS[task.priority] ? task.priority : 'Medium',
        deadline: isValidISODate(task.deadline) ? task.deadline : today,
        effort: Number.isFinite(Number(task.effort)) && Number(task.effort) > 0 ? Number(task.effort) : 1,
      };
      openTasks.push(scoreTask(safeTask, today));
    }
  }

  openTasks.sort(compareScoredTasks);

  const schedule = [];
  let dayOffset = 0;
  let currentDayPlan = null;

  const advanceToNextWorkingDay = () => {
    while (true) {
      const candidateDate = addDays(today, dayOffset);
      dayOffset += 1;
      const weekday = parseISODate(candidateDate).getUTCDay();
      if (workingDaySet.has(weekday)) {
        const dayPlan = {
          date: candidateDate,
          dayNumber: schedule.length + 1,
          capacityHours: round2(dailyHours),
          usedHours: 0,
          remainingHours: round2(dailyHours),
          items: [],
        };
        schedule.push(dayPlan);
        return dayPlan;
      }
    }
  };

  const taskSlicesMap = new Map();

  for (const task of openTasks) {
    let remainingEffort = round2(task.effort * bufferMultiplier);
    const plannedEffort = remainingEffort;
    const slices = [];

    let guard = 0;
    while (remainingEffort > 0.0001 && guard < 3650) {
      guard += 1;
      if (!currentDayPlan || currentDayPlan.remainingHours <= 0.0001) {
        currentDayPlan = advanceToNextWorkingDay();
      }

      const allocated = round2(Math.min(remainingEffort, currentDayPlan.remainingHours));
      const slice = {
        taskId: task.id,
        title: task.title,
        priority: task.priority,
        deadline: task.deadline,
        hours: allocated,
        totalPlannedHours: plannedEffort,
        score: task.score,
        isOverdue: task.isOverdue,
        partIndex: slices.length + 1,
        totalParts: 1,
        isSplit: false,
        isAtRisk: false,
        date: currentDayPlan.date,
      };

      currentDayPlan.items.push(slice);
      currentDayPlan.usedHours = round2(currentDayPlan.usedHours + allocated);
      currentDayPlan.remainingHours = round2(Math.max(0, currentDayPlan.capacityHours - currentDayPlan.usedHours));

      slices.push(slice);
      remainingEffort = round2(remainingEffort - allocated);
    }

    const totalParts = slices.length;
    const firstScheduledDay = slices[0]?.date || null;
    const lastScheduledDay = slices[slices.length - 1]?.date || null;
    const isAtRisk = Boolean(lastScheduledDay && diffDays(task.deadline, lastScheduledDay) > 0);

    for (const slice of slices) {
      slice.totalParts = totalParts;
      slice.isSplit = totalParts > 1;
      slice.isAtRisk = isAtRisk;
    }

    taskSlicesMap.set(task.id, {
      plannedEffort,
      firstScheduledDay,
      lastScheduledDay,
      isAtRisk,
    });
  }

  const scoredTasks = openTasks.map((task) => {
    const schedulingInfo = taskSlicesMap.get(task.id) || {
      plannedEffort: task.effort,
      firstScheduledDay: null,
      lastScheduledDay: null,
      isAtRisk: false,
    };
    return {
      ...task,
      ...schedulingInfo,
    };
  });

  const atRiskTasks = scoredTasks.filter((t) => t.isAtRisk);
  const overdueTasks = scoredTasks.filter((t) => t.isOverdue);
  const totalCount = scoredTasks.length + completedTasks.length;
  const completedCount = completedTasks.length;
  const totalOpenHours = round2(scoredTasks.reduce((sum, t) => sum + t.plannedEffort, 0));

  return {
    today,
    dailyHours: round2(dailyHours),
    scoredTasks,
    completedTasks,
    schedule,
    atRiskTasks,
    overdueTasks,
    nextTask: scoredTasks[0] || null,
    stats: {
      totalCount,
      openCount: scoredTasks.length,
      completedCount,
      completionRate: totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0,
      totalOpenHours,
      atRiskCount: atRiskTasks.length,
      overdueCount: overdueTasks.length,
    },
  };
}

/**
 * Generates a deterministic plain-language explanation when Gemini is unavailable.
 * @param {object} plan
 * @returns {{ summary: string, tips: string[], source: string }}
 */
export function buildRuleBasedExplanation(plan) {
  if (!plan || plan.scoredTasks.length === 0) {
    return {
      summary: 'You have no open tasks right now. Add a task to generate a day-by-day schedule.',
      tips: ['Keep tasks small and specific so they fit neatly into your daily hours.'],
      source: 'rule-based',
    };
  }

  const firstDay = plan.schedule[0];
  const firstTitles = firstDay
    ? firstDay.items.map((item) => `"${item.title}" (${item.hours}h)`).join(' and ')
    : '';

  const summaryParts = [
    `Start today with ${firstTitles} to use ${firstDay?.usedHours ?? 0} of your ${plan.dailyHours} available hours.`,
    `Your ${plan.scoredTasks.length} open task${plan.scoredTasks.length === 1 ? '' : 's'} (${plan.stats.totalOpenHours}h total) span ${plan.schedule.length} planned day${plan.schedule.length === 1 ? '' : 's'}.`,
  ];

  if (plan.atRiskTasks.length > 0) {
    summaryParts.push(
      `${plan.atRiskTasks.length} task${plan.atRiskTasks.length === 1 ? ' is' : 's are'} flagged at risk of missing a deadline.`
    );
  } else {
    summaryParts.push('All open tasks fit comfortably before their deadlines.');
  }

  const tips = [];
  if (plan.overdueTasks.length > 0) {
    tips.push(
      `Overdue: ${plan.overdueTasks.map((t) => `"${t.title}"`).join(', ')}. Tackle these immediately or update their deadlines.`
    );
  }
  const nonOverdueAtRisk = plan.atRiskTasks.filter((t) => !t.isOverdue);
  if (nonOverdueAtRisk.length > 0) {
    tips.push(
      `At-risk deadline${nonOverdueAtRisk.length > 1 ? 's' : ''}: ${nonOverdueAtRisk
        .map((t) => `"${t.title}" (due ${t.deadline}, finishes ${t.lastScheduledDay})`)
        .join('; ')}. Try increasing daily hours or reducing scope.`
    );
  }
  if (tips.length === 0) {
    tips.push('Focus on completing your top-ranked task first to keep momentum.');
  }

  return {
    summary: summaryParts.join(' '),
    tips,
    source: 'rule-based',
  };
}

/**
 * Builds an iCalendar (.ics) string from a generated schedule.
 * @param {Array<object>} schedule
 * @returns {string}
 */
export function generateICS(schedule) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Smart To-Do Planner//EN',
    'CALSCALE:GREGORIAN',
  ];

  for (const day of schedule || []) {
    let cursorMinutes = 9 * 60; // Start daily block at 09:00 local time
    const compactDate = day.date.replace(/-/g, '');

    for (const item of day.items) {
      const durationMinutes = Math.max(15, Math.round(item.hours * 60));
      const startHour = String(Math.floor(cursorMinutes / 60)).padStart(2, '0');
      const startMin = String(cursorMinutes % 60).padStart(2, '0');
      const endTotal = cursorMinutes + durationMinutes;
      const endHour = String(Math.floor(endTotal / 60)).padStart(2, '0');
      const endMin = String(endTotal % 60).padStart(2, '0');
      cursorMinutes = endTotal;

      const partSuffix = item.isSplit ? ` (Part ${item.partIndex}/${item.totalParts})` : '';
      const riskNote = item.isAtRisk ? ' [AT RISK]' : '';
      lines.push(
        'BEGIN:VEVENT',
        `UID:${item.taskId}-p${item.partIndex}-${compactDate}@smart-todo-planner`,
        `DTSTART:${compactDate}T${startHour}${startMin}00`,
        `DTEND:${compactDate}T${endHour}${endMin}00`,
        `SUMMARY:${item.title}${partSuffix}${riskNote}`,
        `DESCRIPTION:Priority: ${item.priority} | Deadline: ${item.deadline} | Block: ${item.hours}h`,
        'END:VEVENT'
      );
    }
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/**
 * Returns seeded sample tasks matching Section 6 of the PRD plus an at-risk demo task.
 * @param {string} [todayStr]
 * @returns {Array<object>}
 */
export function createSeedTasks(todayStr = getLocalTodayISO()) {
  return [
    {
      id: 'seed-1',
      title: 'Submit report',
      description: 'Finalise metrics and send the weekly summary report.',
      priority: 'High',
      deadline: todayStr,
      effort: 2,
      status: 'open',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'seed-2',
      title: 'Prepare presentation',
      description: 'Build slides and rehearse key talking points.',
      priority: 'High',
      deadline: addDays(todayStr, 2),
      effort: 4,
      status: 'open',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'seed-3',
      title: 'Study for exam',
      description: 'Review chapters 4-7 and complete practice problems.',
      priority: 'Medium',
      deadline: addDays(todayStr, 3),
      effort: 6,
      status: 'open',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'seed-4',
      title: 'Reply to emails',
      description: 'Clear inbox follow-ups and confirm meeting times.',
      priority: 'Low',
      deadline: addDays(todayStr, 4),
      effort: 1,
      status: 'open',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'seed-5',
      title: 'Draft lab notes',
      description: 'Write up experiment observations before review.',
      priority: 'Low',
      deadline: addDays(todayStr, 1),
      effort: 3,
      status: 'open',
      createdAt: new Date().toISOString(),
    },
  ];
}
