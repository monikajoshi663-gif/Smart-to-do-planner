import {
  buildRuleBasedExplanation,
  createSeedTasks,
  generateICS,
  generatePlan,
  getLocalTodayISO,
  validateTaskInput,
} from '/shared/planner.js';

const TASKS_STORAGE_KEY = 'smart_todo_tasks_v1';
const SETTINGS_STORAGE_KEY = 'smart_todo_settings_v1';

const state = {
  tasks: [],
  settings: {
    dailyHours: 6,
    workingDays: [0, 1, 2, 3, 4, 5, 6],
    applyBuffer: false,
  },
  filters: {
    status: 'all',
    priority: 'all',
  },
  plan: null,
  explanation: null,
};

// DOM references
const aiStatusPill = document.getElementById('ai-status-pill');
const resetDemoBtn = document.getElementById('reset-demo-btn');
const exportIcsBtn = document.getElementById('export-ics-btn');
const exportPdfBtn = document.getElementById('export-pdf-btn');

const nextTaskContent = document.getElementById('next-task-content');
const progressSummary = document.getElementById('progress-summary');
const riskSummary = document.getElementById('risk-summary');
const progressTrack = document.querySelector('.progress-track');
const progressFill = document.getElementById('progress-fill');
const openHoursMeta = document.getElementById('open-hours-meta');
const daysNeededMeta = document.getElementById('days-needed-meta');

const nlInput = document.getElementById('nl-input');
const nlParseBtn = document.getElementById('nl-parse-btn');
const nlFeedback = document.getElementById('nl-feedback');

const formHeading = document.getElementById('form-heading');
const cancelEditBtn = document.getElementById('cancel-edit-btn');
const taskForm = document.getElementById('task-form');
const taskIdInput = document.getElementById('task-id');
const taskTitleInput = document.getElementById('task-title');
const taskDescInput = document.getElementById('task-description');
const taskPriorityInput = document.getElementById('task-priority');
const taskEffortInput = document.getElementById('task-effort');
const taskDeadlineInput = document.getElementById('task-deadline');
const aiSuggestBtn = document.getElementById('ai-suggest-btn');
const formFeedback = document.getElementById('form-feedback');
const saveTaskBtn = document.getElementById('save-task-btn');

const dailyHoursInput = document.getElementById('daily-hours');
const applyBufferInput = document.getElementById('apply-buffer');
const workingDaysGroup = document.getElementById('working-days-group');

const filterStatus = document.getElementById('filter-status');
const filterPriority = document.getElementById('filter-priority');
const taskListEl = document.getElementById('task-list');

const explainPlanBtn = document.getElementById('explain-plan-btn');
const explanationSourceBadge = document.getElementById('explanation-source-badge');
const explanationSummary = document.getElementById('explanation-summary');
const explanationTips = document.getElementById('explanation-tips');
const scheduleGrid = document.getElementById('schedule-grid');

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function setFeedback(el, message, type = '') {
  el.textContent = message;
  el.className = `helper-text ${type}`.trim();
}

function loadState() {
  try {
    const rawTasks = localStorage.getItem(TASKS_STORAGE_KEY);
    if (rawTasks) {
      const parsed = JSON.parse(rawTasks);
      if (Array.isArray(parsed)) {
        state.tasks = parsed;
      }
    } else {
      state.tasks = createSeedTasks(getLocalTodayISO());
      saveTasks();
    }
  } catch {
    state.tasks = createSeedTasks(getLocalTodayISO());
  }

  try {
    const rawSettings = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings);
      state.settings = {
        dailyHours: Number(parsed.dailyHours) > 0 ? Number(parsed.dailyHours) : 6,
        workingDays:
          Array.isArray(parsed.workingDays) && parsed.workingDays.length > 0
            ? parsed.workingDays
            : [0, 1, 2, 3, 4, 5, 6],
        applyBuffer: Boolean(parsed.applyBuffer),
      };
    }
  } catch {
    // Keep defaults
  }
}

function saveTasks() {
  localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(state.tasks));
}

function saveSettings() {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings));
}

function syncSettingsUI() {
  dailyHoursInput.value = String(state.settings.dailyHours);
  applyBufferInput.checked = state.settings.applyBuffer;
  const activeSet = new Set(state.settings.workingDays);
  for (const checkbox of workingDaysGroup.querySelectorAll('input[type="checkbox"]')) {
    checkbox.checked = activeSet.has(Number(checkbox.value));
  }
}

function priorityBadgeClass(priority) {
  if (priority === 'High') return 'badge-high';
  if (priority === 'Medium') return 'badge-medium';
  return 'badge-low';
}

function formatDayLabel(dateStr, todayStr) {
  if (dateStr === todayStr) return `Today (${dateStr})`;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  return `${weekday}, ${dateStr}`;
}

function recomputeAndRender({ keepCustomExplanation = false } = {}) {
  const today = getLocalTodayISO();
  state.plan = generatePlan(state.tasks, {
    today,
    dailyHours: state.settings.dailyHours,
    workingDays: state.settings.workingDays,
    applyBuffer: state.settings.applyBuffer,
  });

  if (!keepCustomExplanation) {
    state.explanation = buildRuleBasedExplanation(state.plan);
  }

  renderOverview();
  renderTaskList();
  renderSchedule();
  renderExplanation();
}

function renderOverview() {
  const { nextTask, stats, schedule } = state.plan;

  if (nextTask) {
    nextTaskContent.innerHTML = `
      <div class="next-task-row">
        <div>
          <div class="next-task-title">${escapeHtml(nextTask.title)}</div>
          <div class="small muted">
            Due ${escapeHtml(nextTask.deadline)} · ${nextTask.plannedEffort}h estimated · Score ${nextTask.score}
          </div>
        </div>
        <div class="next-task-badges">
          <span class="badge ${priorityBadgeClass(nextTask.priority)}">${escapeHtml(nextTask.priority)}</span>
          ${nextTask.isOverdue ? '<span class="badge badge-overdue">Overdue</span>' : ''}
          ${nextTask.isAtRisk ? '<span class="badge badge-risk">At Risk</span>' : ''}
        </div>
      </div>
    `;
  } else {
    nextTaskContent.innerHTML = '<p class="muted">All caught up! Add a task to start planning.</p>';
  }

  progressSummary.textContent = `${stats.completedCount} / ${stats.totalCount} tasks done (${stats.completionRate}%)`;
  progressFill.style.width = `${stats.completionRate}%`;
  progressTrack.setAttribute('aria-valuenow', String(stats.completionRate));
  openHoursMeta.textContent = `${stats.totalOpenHours}h open work`;
  daysNeededMeta.textContent = `${schedule.length} scheduled day${schedule.length === 1 ? '' : 's'}`;

  const badges = [];
  if (stats.overdueCount > 0) {
    badges.push(`<span class="badge badge-overdue">${stats.overdueCount} Overdue</span>`);
  }
  if (stats.atRiskCount > 0) {
    badges.push(`<span class="badge badge-risk">${stats.atRiskCount} At Risk</span>`);
  }
  riskSummary.innerHTML = badges.join(' ');
}

function renderTaskList() {
  const { scoredTasks, completedTasks } = state.plan;
  const combined = [...scoredTasks, ...completedTasks];

  const filtered = combined.filter((task) => {
    if (state.filters.status !== 'all' && task.status !== state.filters.status) {
      return false;
    }
    if (state.filters.priority !== 'all' && task.priority !== state.filters.priority) {
      return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    taskListEl.innerHTML = '<p class="muted">No tasks match the current filters.</p>';
    return;
  }

  taskListEl.innerHTML = filtered
    .map((task) => {
      const isDone = task.status === 'completed';
      const itemClasses = ['task-item'];
      if (isDone) itemClasses.push('completed');
      if (!isDone && task.isAtRisk) itemClasses.push('at-risk');

      return `
        <div class="${itemClasses.join(' ')}" data-task-id="${escapeHtml(task.id)}">
          <div class="task-left">
            <input
              type="checkbox"
              class="task-check"
              data-action="toggle"
              data-id="${escapeHtml(task.id)}"
              ${isDone ? 'checked' : ''}
              aria-label="Mark ${escapeHtml(task.title)} completed"
            />
            <div>
              <div class="task-title-row">
                <span class="task-title">${escapeHtml(task.title)}</span>
                <span class="badge ${priorityBadgeClass(task.priority)}">${escapeHtml(task.priority)}</span>
                ${!isDone ? `<span class="badge badge-score">Score ${task.score}</span>` : ''}
                ${!isDone && task.isOverdue ? '<span class="badge badge-overdue">Overdue</span>' : ''}
                ${!isDone && task.isAtRisk ? '<span class="badge badge-risk">At Risk</span>' : ''}
              </div>
              ${task.description ? `<p class="task-desc">${escapeHtml(task.description)}</p>` : ''}
              <div class="task-meta">
                <span>Deadline: ${escapeHtml(task.deadline)}</span>
                <span>Effort: ${task.effort}h${!isDone && state.settings.applyBuffer ? ` (${task.plannedEffort}h buffered)` : ''}</span>
                ${!isDone && task.lastScheduledDay ? `<span>Finishes: ${escapeHtml(task.lastScheduledDay)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="task-actions no-print">
            <button class="btn btn-ghost btn-sm" type="button" data-action="edit" data-id="${escapeHtml(task.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" type="button" data-action="delete" data-id="${escapeHtml(task.id)}">Delete</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderSchedule() {
  const { schedule, today } = state.plan;
  if (schedule.length === 0) {
    scheduleGrid.innerHTML = '<p class="muted">No open tasks to schedule.</p>';
    return;
  }

  scheduleGrid.innerHTML = schedule
    .map(
      (day) => `
      <div class="day-card">
        <div class="day-card-header">
          <span class="day-title">${escapeHtml(formatDayLabel(day.date, today))}</span>
          <span class="day-hours">${day.usedHours} / ${day.capacityHours}h</span>
        </div>
        ${day.items
          .map(
            (item) => `
            <div class="slice-item ${item.isAtRisk ? 'at-risk' : ''}">
              <div class="slice-top">
                <span>${escapeHtml(item.title)}${item.isSplit ? ` (Part ${item.partIndex}/${item.totalParts})` : ''}</span>
                <span>${item.hours}h</span>
              </div>
              <div class="slice-meta">
                <span>${escapeHtml(item.priority)} · Due ${escapeHtml(item.deadline)}</span>
                ${item.isAtRisk ? '<strong style="color:#be123c">At Risk</strong>' : '<span>On track</span>'}
              </div>
            </div>
          `
          )
          .join('')}
      </div>
    `
    )
    .join('');
}

function renderExplanation() {
  const exp = state.explanation || buildRuleBasedExplanation(state.plan);
  explanationSourceBadge.textContent =
    exp.source === 'gemini' ? 'Gemini AI Summary' : 'Rule-Based Summary';
  explanationSummary.textContent = exp.summary;
  explanationTips.innerHTML = (exp.tips || [])
    .map((tip) => `<li>${escapeHtml(tip)}</li>`)
    .join('');
}

function resetForm() {
  taskIdInput.value = '';
  taskTitleInput.value = '';
  taskDescInput.value = '';
  taskPriorityInput.value = 'Medium';
  taskEffortInput.value = '';
  taskDeadlineInput.value = getLocalTodayISO();
  formHeading.textContent = 'Add Task';
  saveTaskBtn.textContent = 'Add to Planner';
  cancelEditBtn.classList.add('hidden');
  setFeedback(formFeedback, '');
}

function startEditTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  taskIdInput.value = task.id;
  taskTitleInput.value = task.title;
  taskDescInput.value = task.description || '';
  taskPriorityInput.value = task.priority;
  taskEffortInput.value = String(task.effort);
  taskDeadlineInput.value = task.deadline;
  formHeading.textContent = 'Edit Task';
  saveTaskBtn.textContent = 'Save Changes';
  cancelEditBtn.classList.remove('hidden');
  setFeedback(formFeedback, 'Editing selected task.');
  taskTitleInput.focus();
}

async function checkHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.geminiConfigured) {
      aiStatusPill.textContent = `AI Ready (${data.model})`;
      aiStatusPill.classList.add('ready');
    } else {
      aiStatusPill.textContent = 'Manual Fallback Mode (No API Key)';
      aiStatusPill.classList.add('offline');
    }
  } catch {
    aiStatusPill.textContent = 'Manual Fallback Mode';
    aiStatusPill.classList.add('offline');
  }
}

// Event handlers
nlParseBtn.addEventListener('click', async () => {
  const text = nlInput.value.trim();
  if (!text) {
    setFeedback(nlFeedback, 'Type a task description first.', 'error');
    return;
  }

  nlParseBtn.disabled = true;
  setFeedback(nlFeedback, 'Parsing with Gemini…');

  try {
    const res = await fetch('/api/parse-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, today: getLocalTodayISO() }),
    });
    const data = await res.json();

    if (data.ok && data.task) {
      taskTitleInput.value = data.task.title;
      taskDescInput.value = data.task.description || '';
      taskPriorityInput.value = data.task.priority;
      taskDeadlineInput.value = data.task.deadline;
      taskEffortInput.value = String(data.task.effort);
      setFeedback(nlFeedback, 'Form pre-filled by Gemini! Review and click Add to Planner.', 'success');
    } else {
      taskTitleInput.value = text;
      setFeedback(
        nlFeedback,
        data.error || 'Gemini unavailable — copied text to Title so you can finish manually.',
        'error'
      );
    }
  } catch {
    taskTitleInput.value = text;
    setFeedback(
      nlFeedback,
      'Could not reach server — copied text to Title for manual entry.',
      'error'
    );
  } finally {
    nlParseBtn.disabled = false;
  }
});

nlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    nlParseBtn.click();
  }
});

aiSuggestBtn.addEventListener('click', async () => {
  const title = taskTitleInput.value.trim();
  if (!title) {
    setFeedback(formFeedback, 'Enter a task title first so AI can suggest priority & effort.', 'error');
    return;
  }

  aiSuggestBtn.disabled = true;
  setFeedback(formFeedback, 'Asking Gemini for priority & effort suggestions…');

  try {
    const res = await fetch('/api/suggest-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        description: taskDescInput.value.trim(),
        deadline: taskDeadlineInput.value,
        today: getLocalTodayISO(),
      }),
    });
    const data = await res.json();
    const s = data.suggestion;

    if (s) {
      if (!taskPriorityInput.value) {
        taskPriorityInput.value = s.priority;
      }
      if (!taskEffortInput.value) {
        taskEffortInput.value = String(s.effort);
      }
      const prefix = data.ok ? 'Gemini suggested' : 'Fallback suggested';
      setFeedback(
        formFeedback,
        `${prefix}: ${s.priority} priority, ${s.effort}h (${s.reason})`,
        data.ok ? 'success' : ''
      );
    }
  } catch {
    if (!taskPriorityInput.value) taskPriorityInput.value = 'Medium';
    if (!taskEffortInput.value) taskEffortInput.value = '1';
    setFeedback(formFeedback, 'AI unavailable — filled default Medium priority and 1h.', 'error');
  } finally {
    aiSuggestBtn.disabled = false;
  }
});

taskForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const existingId = taskIdInput.value.trim();
  const existingTask = existingId ? state.tasks.find((t) => t.id === existingId) : null;

  const { valid, errors, normalized } = validateTaskInput({
    id: existingId || undefined,
    title: taskTitleInput.value,
    description: taskDescInput.value,
    priority: taskPriorityInput.value || 'Medium',
    deadline: taskDeadlineInput.value,
    effort: taskEffortInput.value,
    status: existingTask?.status || 'open',
    createdAt: existingTask?.createdAt,
  });

  if (!valid) {
    setFeedback(formFeedback, errors.join(' '), 'error');
    return;
  }

  if (existingTask) {
    state.tasks = state.tasks.map((t) => (t.id === existingId ? normalized : t));
  } else {
    state.tasks.push(normalized);
  }

  saveTasks();
  resetForm();
  nlInput.value = '';
  setFeedback(nlFeedback, '');
  recomputeAndRender();
});

cancelEditBtn.addEventListener('click', resetForm);

taskListEl.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const id = target.dataset.id;

  if (action === 'toggle') {
    state.tasks = state.tasks.map((t) =>
      t.id === id ? { ...t, status: t.status === 'completed' ? 'open' : 'completed' } : t
    );
    saveTasks();
    recomputeAndRender();
  } else if (action === 'edit') {
    startEditTask(id);
  } else if (action === 'delete') {
    state.tasks = state.tasks.filter((t) => t.id !== id);
    if (taskIdInput.value === id) resetForm();
    saveTasks();
    recomputeAndRender();
  }
});

filterStatus.addEventListener('change', () => {
  state.filters.status = filterStatus.value;
  renderTaskList();
});

filterPriority.addEventListener('change', () => {
  state.filters.priority = filterPriority.value;
  renderTaskList();
});

dailyHoursInput.addEventListener('change', () => {
  const val = Number(dailyHoursInput.value);
  state.settings.dailyHours = Number.isFinite(val) && val > 0 ? val : 6;
  dailyHoursInput.value = String(state.settings.dailyHours);
  saveSettings();
  recomputeAndRender();
});

applyBufferInput.addEventListener('change', () => {
  state.settings.applyBuffer = applyBufferInput.checked;
  saveSettings();
  recomputeAndRender();
});

workingDaysGroup.addEventListener('change', () => {
  const selected = Array.from(workingDaysGroup.querySelectorAll('input:checked')).map((el) =>
    Number(el.value)
  );
  if (selected.length === 0) {
    // Prevent empty working days set
    workingDaysGroup.querySelector('input[value="1"]').checked = true;
    state.settings.workingDays = [1];
  } else {
    state.settings.workingDays = selected;
  }
  saveSettings();
  recomputeAndRender();
});

explainPlanBtn.addEventListener('click', async () => {
  explainPlanBtn.disabled = true;
  explanationSummary.textContent = 'Generating explanation with Gemini…';
  explanationTips.innerHTML = '';

  try {
    const res = await fetch('/api/explain-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: state.plan }),
    });
    const data = await res.json();
    state.explanation = {
      summary: data.summary,
      tips: data.tips || [],
      source: data.source || 'rule-based',
    };
  } catch {
    state.explanation = buildRuleBasedExplanation(state.plan);
  } finally {
    renderExplanation();
    explainPlanBtn.disabled = false;
  }
});

resetDemoBtn.addEventListener('click', () => {
  state.tasks = createSeedTasks(getLocalTodayISO());
  state.settings = {
    dailyHours: 6,
    workingDays: [0, 1, 2, 3, 4, 5, 6],
    applyBuffer: false,
  };
  saveTasks();
  saveSettings();
  syncSettingsUI();
  resetForm();
  recomputeAndRender();
});

exportIcsBtn.addEventListener('click', () => {
  const ics = generateICS(state.plan?.schedule || []);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `smart-todo-plan-${getLocalTodayISO()}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
});

exportPdfBtn.addEventListener('click', () => {
  window.print();
});

// Initialize
loadState();
syncSettingsUI();
resetForm();
recomputeAndRender();
checkHealth();
