import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  buildRuleBasedExplanation,
  createSeedTasks,
  diffDays,
  generateICS,
  generatePlan,
  scoreTask,
  validateTaskInput,
} from '../backend/services/planner.js';

const TODAY = '2026-11-29';

test('scoreTask implements exact PRD formula Score = 0.5*P + 0.4*U + 0.1*E', () => {
  const submitReport = scoreTask(
    { id: '1', title: 'Submit report', priority: 'High', deadline: TODAY, effort: 2 },
    TODAY
  );
  // P = 3/3 = 1, U = 1/(0+1) = 1, E = 0 -> 0.5 + 0.4 + 0 = 0.9
  assert.equal(submitReport.score, 0.9);
  assert.equal(submitReport.isOverdue, false);

  const quickLow = scoreTask(
    { id: '2', title: 'Reply to emails', priority: 'Low', deadline: addDays(TODAY, 4), effort: 1 },
    TODAY
  );
  // P = 1/3, U = 1/5 = 0.2, E = 1 -> 0.1667 + 0.08 + 0.1 = 0.3467
  assert.equal(quickLow.score, 0.3467);

  const overdueTask = scoreTask(
    { id: '3', title: 'Overdue task', priority: 'Medium', deadline: addDays(TODAY, -2), effort: 2 },
    TODAY
  );
  // P = 2/3, U = 1 (overdue), E = 0 -> 0.3333 + 0.4 = 0.7333
  assert.equal(overdueTask.isOverdue, true);
  assert.equal(overdueTask.components.U, 1);
  assert.equal(overdueTask.score, 0.7333);
});

test('generatePlan reproduces PRD Section 6 scheduling example', () => {
  const tasks = [
    { id: '1', title: 'Submit report', priority: 'High', deadline: TODAY, effort: 2, status: 'open' },
    {
      id: '2',
      title: 'Prepare presentation',
      priority: 'High',
      deadline: addDays(TODAY, 2),
      effort: 4,
      status: 'open',
    },
    {
      id: '3',
      title: 'Study for exam',
      priority: 'Medium',
      deadline: addDays(TODAY, 3),
      effort: 6,
      status: 'open',
    },
    {
      id: '4',
      title: 'Reply to emails',
      priority: 'Low',
      deadline: addDays(TODAY, 4),
      effort: 1,
      status: 'open',
    },
  ];

  const plan = generatePlan(tasks, { today: TODAY, dailyHours: 6 });

  assert.equal(plan.schedule.length, 3);
  assert.deepEqual(
    plan.schedule[0].items.map((i) => [i.title, i.hours]),
    [
      ['Submit report', 2],
      ['Prepare presentation', 4],
    ]
  );
  assert.equal(plan.schedule[0].usedHours, 6);

  assert.deepEqual(
    plan.schedule[1].items.map((i) => [i.title, i.hours]),
    [['Study for exam', 6]]
  );
  assert.deepEqual(
    plan.schedule[2].items.map((i) => [i.title, i.hours]),
    [['Reply to emails', 1]]
  );
  assert.equal(plan.atRiskTasks.length, 0);
  assert.equal(plan.nextTask.title, 'Submit report');
});

test('generatePlan splits large tasks across days and flags at-risk deadlines', () => {
  const tasks = [
    {
      id: '1',
      title: 'Urgent brief',
      priority: 'High',
      deadline: TODAY,
      effort: 4,
      status: 'open',
    },
    {
      id: '2',
      title: 'Huge thesis chapter',
      priority: 'Medium',
      deadline: addDays(TODAY, 1), // Day 2
      effort: 9, // Needs 2h Day 1 + 6h Day 2 + 1h Day 3 -> finishes Day 3 -> at risk!
      status: 'open',
    },
  ];

  const plan = generatePlan(tasks, { today: TODAY, dailyHours: 6 });

  assert.equal(plan.schedule.length, 3);
  assert.equal(plan.schedule[0].items[1].hours, 2);
  assert.equal(plan.schedule[0].items[1].isSplit, true);
  assert.equal(plan.schedule[0].items[1].partIndex, 1);
  assert.equal(plan.schedule[0].items[1].totalParts, 3);

  assert.equal(plan.schedule[1].items[0].hours, 6);
  assert.equal(plan.schedule[2].items[0].hours, 1);

  assert.equal(plan.atRiskTasks.length, 1);
  assert.equal(plan.atRiskTasks[0].title, 'Huge thesis chapter');
  assert.equal(plan.atRiskTasks[0].lastScheduledDay, addDays(TODAY, 2));
});

test('generatePlan skips non-working days and ignores completed tasks in schedule', () => {
  // 2026-11-29 is a Sunday (0). Allow Mon-Fri [1,2,3,4,5].
  const tasks = [
    { id: '1', title: 'Done item', priority: 'High', deadline: TODAY, effort: 5, status: 'completed' },
    { id: '2', title: 'Monday work', priority: 'High', deadline: addDays(TODAY, 2), effort: 3, status: 'open' },
  ];

  const plan = generatePlan(tasks, {
    today: TODAY,
    dailyHours: 6,
    workingDays: [1, 2, 3, 4, 5],
  });

  assert.equal(plan.completedTasks.length, 1);
  assert.equal(plan.schedule.length, 1);
  assert.equal(plan.schedule[0].date, '2026-11-30');
  assert.equal(plan.stats.completionRate, 50);
});

test('validateTaskInput rejects empty title, negative effort, and excessive effort with fieldErrors', () => {
  const bad = validateTaskInput({
    title: '   ',
    priority: 'High',
    deadline: TODAY,
    effort: -2,
  });
  assert.equal(bad.valid, false);
  assert.equal(bad.errors.length, 2);
  assert.ok(bad.fieldErrors.title);
  assert.ok(bad.fieldErrors.effort);

  const huge = validateTaskInput({
    title: 'Huge task',
    priority: 'High',
    deadline: TODAY,
    effort: 999,
  });
  assert.equal(huge.valid, false);
  assert.ok(huge.fieldErrors.effort.includes('500'));

  const good = validateTaskInput({
    title: 'Write tests',
    priority: 'Medium',
    deadline: TODAY,
    effort: '1.5',
  });
  assert.equal(good.valid, true);
  assert.equal(good.normalized.title, 'Write tests');
  assert.equal(good.normalized.effort, 1.5);
});

test('generatePlan safely handles malformed task entries without crashing', () => {
  const plan = generatePlan(
    [
      null,
      { id: 'bad-1', title: '', priority: 'Invalid', deadline: 'not-a-date', effort: -3 },
    ],
    { today: 'bad-today', dailyHours: 6 }
  );
  assert.equal(plan.scoredTasks.length, 1);
  assert.equal(plan.scoredTasks[0].title, 'Untitled task');
  assert.equal(plan.scoredTasks[0].priority, 'Medium');
});

test('generatePlan schedules 100 tasks well under 1 second', () => {
  const tasks = Array.from({ length: 100 }, (_, idx) => ({
    id: `t-${idx}`,
    title: `Task ${idx}`,
    priority: idx % 3 === 0 ? 'High' : idx % 3 === 1 ? 'Medium' : 'Low',
    deadline: addDays(TODAY, (idx % 14) + 1),
    effort: (idx % 5) + 1,
    status: 'open',
  }));

  const start = performance.now();
  const plan = generatePlan(tasks, { today: TODAY, dailyHours: 6 });
  const elapsedMs = performance.now() - start;

  assert.equal(plan.scoredTasks.length, 100);
  assert.ok(elapsedMs < 1000, `Expected <1000ms, got ${elapsedMs}ms`);
});

test('seed tasks, rule-based explanation, and ICS export work cleanly', () => {
  const seeds = createSeedTasks(TODAY);
  assert.equal(seeds.length, 5);
  const plan = generatePlan(seeds, { today: TODAY, dailyHours: 6 });
  assert.ok(plan.atRiskTasks.length >= 1);

  const explanation = buildRuleBasedExplanation(plan);
  assert.equal(explanation.source, 'rule-based');
  assert.ok(explanation.summary.includes('Submit report'));

  const ics = generateICS(plan.schedule);
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('SUMMARY:Submit report'));
  assert.ok(ics.includes('END:VCALENDAR'));
  assert.equal(diffDays(TODAY, addDays(TODAY, 3)), 3);
});
