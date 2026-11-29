import {
  addDays,
  buildRuleBasedExplanation,
  createSeedTasks,
  generateICS,
  generatePlan,
  getLocalTodayISO,
  validateTaskInput,
} from './planner.js';
import { API_BASE_URL } from './config.js';

const TASKS_STORAGE_KEY = 'smart_todo_tasks_v1';
const SETTINGS_STORAGE_KEY = 'smart_todo_settings_v1';
const MAX_NL_LENGTH = 300;
const AI_DEBOUNCE_MS = 800;

let lastAiActionAt = 0;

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
    atRiskOnly: false,
  },
  plan: null,
  explanation: null,
};

// DOM references
const aiStatusPill = document.getElementById('ai-status-pill');
const aiStatusText = document.getElementById('ai-status-text');
const resetDemoBtn = document.getElementById('reset-demo-btn');
const exportIcsBtn = document.getElementById('export-ics-btn');
const exportPdfBtn = document.getElementById('export-pdf-btn');

const nextTaskContent = document.getElementById('next-task-content');
const completeNextBtn = document.getElementById('complete-next-btn');
const progressSummary = document.getElementById('progress-summary');
const riskSummary = document.getElementById('risk-summary');
const progressTrack = document.querySelector('.progress-track');
const progressFill = document.getElementById('progress-fill');
const openHoursMeta = document.getElementById('open-hours-meta');
const daysNeededMeta = document.getElementById('days-needed-meta');

const nlInput = document.getElementById('nl-input');
const nlCharCount = document.getElementById('nl-char-count');
const nlParseBtn = document.getElementById('nl-parse-btn');
const nlFeedback = document.getElementById('nl-feedback');

const formHeading = document.getElementById('form-heading');
const cancelEditBtn = document.getElementById('cancel-edit-btn');
const taskForm = document.getElementById('task-form');
const taskIdInput = document.getElementById('task-id');
const taskTitleInput = document.getElementById('task-title');
const taskDescInput = document.getElementById('task-description');
const taskPriorityInput = document.getElementById('task-priority');
const prioritySegment = document.getElementById('priority-segment');
const taskEffortInput = document.getElementById('task-effort');
const taskDeadlineInput = document.getElementById('task-deadline');
const aiSuggestBtn = document.getElementById('ai-suggest-btn');
const formFeedback = document.getElementById('form-feedback');
const saveTaskBtn = document.getElementById('save-task-btn');

const dailyHoursInput = document.getElementById('daily-hours');
const dailyHoursRange = document.getElementById('daily-hours-range');
const dailyHoursBadge = document.getElementById('daily-hours-badge');
const applyBufferInput = document.getElementById('apply-buffer');
const workingDaysGroup = document.getElementById('working-days-group');

const filterRiskBtn = document.getElementById('filter-risk-btn');
const filterStatus = document.getElementById('filter-status');
const filterPriority = document.getElementById('filter-priority');
const taskListEl = document.getElementById('task-list');

const explainPlanBtn = document.getElementById('explain-plan-btn');
const explanationSourceBadge = document.getElementById('explanation-source-badge');
const explanationSummary = document.getElementById('explanation-summary');
const explanationTips = document.getElementById('explanation-tips');
const scheduleGrid = document.getElementById('schedule-grid');
const toastContainer = document.getElementById('toast-container');

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info', durationMs = 3800) {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button type="button" class="toast-close" aria-label="Dismiss notification">×</button>
  `;
  toast.querySelector('.toast-close').addEventListener('click', () => toast.remove());
  toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}

function setFeedback(el, message, type = '') {
  el.textContent = message;
  el.className = `helper-text ${type}`.trim();
}

function clearFieldErrors() {
  for (const fieldName of ['title', 'priority', 'effort', 'deadline', 'daily-hours']) {
    const wrapper = document.getElementById(`field-${fieldName}`);
    const errEl = document.getElementById(`err-${fieldName}`);
    if (wrapper) wrapper.classList.remove('has-error');
    if (errEl) errEl.textContent = '';
  }
}

function applyFieldErrors(fieldErrors = {}) {
  for (const [key, msg] of Object.entries(fieldErrors)) {
    const wrapper = document.getElementById(`field-${key}`);
    const errEl = document.getElementById(`err-${key}`);
    if (wrapper) wrapper.classList.add('has-error');
    if (errEl) errEl.textContent = msg;
  }
}

async function fetchJson(path, options = {}) {
  const url = path.startsWith('http') ? path : `${API_BASE_URL}${path}`;
  const response = await fetch(url, options);
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Server returned unexpected response (${response.status}).`);
  }
  const data = await response.json();
  return { status: response.status, ok: response.ok, data };
}

function loadState() {
  try {
    const rawTasks = localStorage.getItem(TASKS_STORAGE_KEY);
    if (rawTasks) {
      const parsed = JSON.parse(rawTasks);
      if (Array.isArray(parsed)) {
        state.tasks = parsed;
      } else {
        throw new Error('Corrupted task list');
      }
    } else {
      state.tasks = createSeedTasks(getLocalTodayISO());
      saveTasks();
    }
  } catch {
    state.tasks = createSeedTasks(getLocalTodayISO());
    showToast('Recovered default tasks after reading invalid local data.', 'warning');
  }

  try {
    const rawSettings = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings);
      state.settings = {
        dailyHours:
          Number(parsed.dailyHours) > 0 && Number(parsed.dailyHours) <= 24
            ? Number(parsed.dailyHours)
            : 6,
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
  try {
    localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(state.tasks));
  } catch {
    showToast('Could not save tasks to browser storage.', 'error');
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings));
  } catch {
    showToast('Could not save settings to browser storage.', 'error');
  }
}

function syncPriorityButtons(value) {
  taskPriorityInput.value = value;
  for (const btn of prioritySegment.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.priority === value);
  }
}

function syncSettingsUI() {
  const hrs = state.settings.dailyHours;
  dailyHoursInput.value = String(hrs);
  dailyHoursRange.value = String(Math.min(16, Math.max(1, hrs)));
  dailyHoursBadge.textContent = `${hrs}h/day`;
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

function formatDueCountdown(daysLeft) {
  if (daysLeft < 0) return `${Math.abs(daysLeft)}d overdue`;
  if (daysLeft === 0) return 'Due today';
  if (daysLeft === 1) return 'Due tomorrow';
  return `In ${daysLeft}d`;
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
    completeNextBtn.classList.remove('hidden');
    completeNextBtn.dataset.id = nextTask.id;
    nextTaskContent.innerHTML = `
      <div class="next-task-row">
        <div>
          <div class="next-task-title">${escapeHtml(nextTask.title)}</div>
          <div class="small muted">
            ${escapeHtml(formatDueCountdown(nextTask.daysLeft))} (${escapeHtml(nextTask.deadline)}) · ${nextTask.plannedEffort}h · Score ${nextTask.score}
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
    completeNextBtn.classList.add('hidden');
    delete completeNextBtn.dataset.id;
    nextTaskContent.innerHTML = '<p class="muted">All caught up! Add a task to generate your next focus block.</p>';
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
    if (state.filters.atRiskOnly && (task.status === 'completed' || !task.isAtRisk)) {
      return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    taskListEl.innerHTML = `
      <div class="empty-state">
        No tasks match the current filters. Try clearing filters or adding a new task.
      </div>
    `;
    return;
  }

  taskListEl.innerHTML = filtered
    .map((task) => {
      const isDone = task.status === 'completed';
      const priorityClass = `priority-${String(task.priority || 'medium').toLowerCase()}`;
      const itemClasses = ['task-item', priorityClass];
      if (isDone) itemClasses.push('completed');
      if (!isDone && task.isAtRisk) itemClasses.push('at-risk');

      const scoreTooltip = !isDone && task.components
        ? `P=${task.components.P}, U=${task.components.U}, E=${task.components.E}`
        : '';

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
                ${!isDone ? `<span class="badge badge-score" title="${escapeHtml(scoreTooltip)}">Score ${task.score}</span>` : ''}
                ${!isDone ? `<span class="badge badge-due">${escapeHtml(formatDueCountdown(task.daysLeft))}</span>` : ''}
                ${!isDone && task.isOverdue ? '<span class="badge badge-overdue">Overdue</span>' : ''}
                ${!isDone && task.isAtRisk ? '<span class="badge badge-risk">At Risk</span>' : ''}
              </div>
              ${task.description ? `<p class="task-desc">${escapeHtml(task.description)}</p>` : ''}
              <div class="task-meta">
                <span>Due: ${escapeHtml(task.deadline)}</span>
                <span>Effort: ${task.effort}h${!isDone && state.settings.applyBuffer ? ` (${task.plannedEffort}h buffered)` : ''}</span>
                ${!isDone && task.lastScheduledDay ? `<span>Scheduled finish: ${escapeHtml(task.lastScheduledDay)}</span>` : ''}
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
    scheduleGrid.innerHTML = '<div class="empty-state">No open tasks to schedule.</div>';
    return;
  }

  scheduleGrid.innerHTML = schedule
    .map((day) => {
      const pct = Math.min(100, Math.round((day.usedHours / day.capacityHours) * 100));
      const isToday = day.date === today;
      return `
        <div class="day-card ${isToday ? 'is-today' : ''}">
          <div class="day-card-header">
            <span class="day-title">${escapeHtml(formatDayLabel(day.date, today))}</span>
            <span class="day-hours">${day.usedHours} / ${day.capacityHours}h (${pct}%)</span>
          </div>
          <div class="day-cap-bar"><div class="day-cap-fill" style="width:${pct}%"></div></div>
          ${day.items
            .map((item) => {
              const pClass = `priority-${String(item.priority || 'medium').toLowerCase()}`;
              return `
                <div class="slice-item ${pClass} ${item.isAtRisk ? 'at-risk' : ''}">
                  <div class="slice-top">
                    <span>${escapeHtml(item.title)}${item.isSplit ? ` (Part ${item.partIndex}/${item.totalParts})` : ''}</span>
                    <span class="slice-hrs">${item.hours}h</span>
                  </div>
                  <div class="slice-meta">
                    <span>${escapeHtml(item.priority)} · Due ${escapeHtml(item.deadline)}</span>
                    ${item.isAtRisk ? '<strong style="color:#e11d48">At Risk</strong>' : '<span>On track</span>'}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    })
    .join('');
}

function renderExplanation() {
  const exp = state.explanation || buildRuleBasedExplanation(state.plan);
  if (exp.source === 'gemini') {
    explanationSourceBadge.textContent = 'Gemini AI Summary';
  } else if (exp.source === 'cache') {
    explanationSourceBadge.textContent = 'Cached AI Summary';
  } else {
    explanationSourceBadge.textContent = 'Rule-Based Summary';
  }
  explanationSummary.textContent = exp.summary;
  explanationTips.innerHTML = (exp.tips || [])
    .map((tip) => `<li>${escapeHtml(tip)}</li>`)
    .join('');
}

function updateCharCounter() {
  if (!nlCharCount) return;
  const len = nlInput.value.length;
  nlCharCount.textContent = `${len}/${MAX_NL_LENGTH}`;
  nlCharCount.classList.toggle('near-limit', len >= 260);
}

function resetForm() {
  clearFieldErrors();
  taskIdInput.value = '';
  taskTitleInput.value = '';
  taskDescInput.value = '';
  syncPriorityButtons('Medium');
  taskEffortInput.value = '';
  taskDeadlineInput.value = getLocalTodayISO();
  formHeading.textContent = 'Add Task';
  saveTaskBtn.textContent = 'Add to Planner';
  cancelEditBtn.classList.add('hidden');
  setFeedback(formFeedback, '');
  updateCharCounter();
}

function startEditTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  clearFieldErrors();
  taskIdInput.value = task.id;
  taskTitleInput.value = task.title;
  taskDescInput.value = task.description || '';
  syncPriorityButtons(task.priority);
  taskEffortInput.value = String(task.effort);
  taskDeadlineInput.value = task.deadline;
  formHeading.textContent = 'Edit Task';
  saveTaskBtn.textContent = 'Save Changes';
  cancelEditBtn.classList.remove('hidden');
  setFeedback(formFeedback, 'Editing selected task.');
  taskTitleInput.focus();
}

function canTriggerAiAction() {
  const now = Date.now();
  if (now - lastAiActionAt < AI_DEBOUNCE_MS) {
    return false;
  }
  lastAiActionAt = now;
  return true;
}

async function checkHealth() {
  try {
    const { data } = await fetchJson('/api/health');
    aiStatusPill.classList.remove('ready', 'offline');
    if (data.geminiConfigured) {
      const rem = data.dailyBudget?.remaining ?? '—';
      const lim = data.dailyBudget?.limit ?? '—';
      if (rem === 0) {
        aiStatusText.textContent = `AI Limit Reached (${lim}/${lim}) — Manual Mode`;
        aiStatusPill.classList.add('offline');
      } else {
        aiStatusText.textContent = `AI Ready (${data.model} · ${rem}/${lim} left)`;
        aiStatusPill.classList.add('ready');
      }
    } else {
      aiStatusText.textContent = 'Manual Fallback Mode (No API Key)';
      aiStatusPill.classList.add('offline');
    }
  } catch {
    aiStatusPill.classList.remove('ready');
    aiStatusText.textContent = 'Offline / Manual Fallback Mode';
    aiStatusPill.classList.add('offline');
  }
}

// Event Listeners
nlInput.addEventListener('input', updateCharCounter);

document.querySelectorAll('.chip-btn[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    nlInput.value = btn.dataset.sample || '';
    updateCharCounter();
    nlParseBtn.click();
  });
});

prioritySegment.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  syncPriorityButtons(btn.dataset.priority ?? '');
});

document.querySelectorAll('.mini-chip[data-effort]').forEach((btn) => {
  btn.addEventListener('click', () => {
    taskEffortInput.value = btn.dataset.effort;
    clearFieldErrors();
  });
});

document.querySelectorAll('.mini-chip[data-days]').forEach((btn) => {
  btn.addEventListener('click', () => {
    taskDeadlineInput.value = addDays(getLocalTodayISO(), Number(btn.dataset.days));
    clearFieldErrors();
  });
});

nlParseBtn.addEventListener('click', async () => {
  if (!canTriggerAiAction()) return;
  const text = nlInput.value.trim();
  if (!text) {
    setFeedback(nlFeedback, 'Type a task description first.', 'error');
    nlInput.focus();
    return;
  }
  if (text.length > MAX_NL_LENGTH) {
    setFeedback(nlFeedback, `Keep natural-language input under ${MAX_NL_LENGTH} characters.`, 'error');
    return;
  }

  nlParseBtn.disabled = true;
  nlParseBtn.textContent = 'Parsing…';
  setFeedback(nlFeedback, 'Parsing with Gemini…');

  try {
    const { data } = await fetchJson('/api/parse-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, today: getLocalTodayISO() }),
    });

    if (data.ok && data.task) {
      clearFieldErrors();
      taskTitleInput.value = data.task.title;
      taskDescInput.value = data.task.description || '';
      syncPriorityButtons(data.task.priority);
      taskDeadlineInput.value = data.task.deadline;
      taskEffortInput.value = String(data.task.effort);
      const via = data.cached ? 'cached result' : 'Gemini';
      setFeedback(nlFeedback, `Pre-filled via ${via}. Review and click Add to Planner.`, 'success');
      showToast(`Parsed "${data.task.title}" (${via})`, 'success');
    } else {
      taskTitleInput.value = text.slice(0, 200);
      const msg = data.error || 'Gemini unavailable — copied text to Title for manual entry.';
      setFeedback(nlFeedback, msg, 'error');
      showToast(msg, 'warning');
    }
  } catch (err) {
    taskTitleInput.value = text.slice(0, 200);
    const msg = `Server unreachable (${err.message}). Copied text to Title for manual entry.`;
    setFeedback(nlFeedback, msg, 'error');
    showToast(msg, 'error');
  } finally {
    nlParseBtn.disabled = false;
    nlParseBtn.textContent = 'Parse';
    checkHealth();
  }
});

nlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    nlParseBtn.click();
  }
});

aiSuggestBtn.addEventListener('click', async () => {
  if (!canTriggerAiAction()) return;
  clearFieldErrors();
  const title = taskTitleInput.value.trim();
  if (!title) {
    applyFieldErrors({ title: 'Enter a task title first so AI can suggest priority & effort.' });
    setFeedback(formFeedback, 'Enter a task title first.', 'error');
    taskTitleInput.focus();
    return;
  }

  aiSuggestBtn.disabled = true;
  aiSuggestBtn.textContent = '✦ Suggesting…';
  setFeedback(formFeedback, 'Asking Gemini for priority & effort suggestions…');

  try {
    const { data } = await fetchJson('/api/suggest-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        description: taskDescInput.value.trim(),
        deadline: taskDeadlineInput.value,
        today: getLocalTodayISO(),
      }),
    });
    const s = data.suggestion;

    if (s) {
      if (!taskPriorityInput.value) {
        syncPriorityButtons(s.priority);
      }
      if (!taskEffortInput.value) {
        taskEffortInput.value = String(s.effort);
      }
      const prefix = data.ok ? (data.cached ? 'Cached suggestion' : 'Gemini suggested') : 'Fallback suggested';
      setFeedback(
        formFeedback,
        `${prefix}: ${s.priority} priority, ${s.effort}h — ${s.reason}`,
        data.ok ? 'success' : 'error'
      );
      if (!data.ok) {
        showToast(data.error || 'AI unavailable; applied fallback defaults.', 'warning');
      }
    }
  } catch {
    if (!taskPriorityInput.value) syncPriorityButtons('Medium');
    if (!taskEffortInput.value) taskEffortInput.value = '1';
    setFeedback(formFeedback, 'Server unreachable — filled default Medium priority and 1h.', 'error');
    showToast('AI suggestion fell back to default Medium / 1h.', 'warning');
  } finally {
    aiSuggestBtn.disabled = false;
    aiSuggestBtn.textContent = '✦ AI Suggest Priority & Effort';
    checkHealth();
  }
});

taskForm.addEventListener('submit', (e) => {
  e.preventDefault();
  clearFieldErrors();
  const existingId = taskIdInput.value.trim();
  const existingTask = existingId ? state.tasks.find((t) => t.id === existingId) : null;

  const { valid, errors, fieldErrors, normalized } = validateTaskInput({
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
    applyFieldErrors(fieldErrors);
    setFeedback(formFeedback, errors[0], 'error');
    return;
  }

  if (existingTask) {
    state.tasks = state.tasks.map((t) => (t.id === existingId ? normalized : t));
    showToast(`Updated "${normalized.title}".`, 'success');
  } else {
    state.tasks.push(normalized);
    showToast(`Added "${normalized.title}" to planner.`, 'success');
  }

  saveTasks();
  resetForm();
  nlInput.value = '';
  updateCharCounter();
  setFeedback(nlFeedback, '');
  recomputeAndRender();
});

cancelEditBtn.addEventListener('click', resetForm);

completeNextBtn.addEventListener('click', () => {
  const id = completeNextBtn.dataset.id;
  if (!id) return;
  const target = state.tasks.find((t) => t.id === id);
  state.tasks = state.tasks.map((t) => (t.id === id ? { ...t, status: 'completed' } : t));
  saveTasks();
  recomputeAndRender();
  if (target) showToast(`Completed "${target.title}"!`, 'success');
});

taskListEl.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const id = target.dataset.id;

  if (action === 'toggle') {
    const current = state.tasks.find((t) => t.id === id);
    state.tasks = state.tasks.map((t) =>
      t.id === id ? { ...t, status: t.status === 'completed' ? 'open' : 'completed' } : t
    );
    saveTasks();
    recomputeAndRender();
    if (current) {
      const nextStatus = current.status === 'completed' ? 'reopened' : 'completed';
      showToast(`Marked "${current.title}" as ${nextStatus}.`, 'success');
    }
  } else if (action === 'edit') {
    startEditTask(id);
  } else if (action === 'delete') {
    const current = state.tasks.find((t) => t.id === id);
    state.tasks = state.tasks.filter((t) => t.id !== id);
    if (taskIdInput.value === id) resetForm();
    saveTasks();
    recomputeAndRender();
    if (current) showToast(`Deleted "${current.title}".`, 'info');
  }
});

filterRiskBtn.addEventListener('click', () => {
  state.filters.atRiskOnly = !state.filters.atRiskOnly;
  filterRiskBtn.classList.toggle('active-filter', state.filters.atRiskOnly);
  filterRiskBtn.setAttribute('aria-pressed', String(state.filters.atRiskOnly));
  renderTaskList();
});

filterStatus.addEventListener('change', () => {
  state.filters.status = filterStatus.value;
  renderTaskList();
});

filterPriority.addEventListener('change', () => {
  state.filters.priority = filterPriority.value;
  renderTaskList();
});

function updateDailyHours(rawValue) {
  clearFieldErrors();
  const val = Number(rawValue);
  if (!Number.isFinite(val) || val < 0.5 || val > 24) {
    applyFieldErrors({ 'daily-hours': 'Daily hours must be between 0.5 and 24.' });
    return;
  }
  state.settings.dailyHours = val;
  syncSettingsUI();
  saveSettings();
  recomputeAndRender();
}

dailyHoursInput.addEventListener('change', () => updateDailyHours(dailyHoursInput.value));
dailyHoursRange.addEventListener('input', () => updateDailyHours(dailyHoursRange.value));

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
    workingDaysGroup.querySelector('input[value="1"]').checked = true;
    state.settings.workingDays = [1];
    showToast('At least one working day is required.', 'warning');
  } else {
    state.settings.workingDays = selected;
  }
  saveSettings();
  recomputeAndRender();
});

explainPlanBtn.addEventListener('click', async () => {
  if (!canTriggerAiAction()) return;
  explainPlanBtn.disabled = true;
  explainPlanBtn.textContent = '✦ Explaining…';
  explanationSummary.textContent = 'Generating explanation with Gemini…';
  explanationTips.innerHTML = '';

  try {
    const { data } = await fetchJson('/api/explain-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: state.plan }),
    });
    state.explanation = {
      summary: data.summary,
      tips: data.tips || [],
      source: data.source || 'rule-based',
    };
    if (data.notice) {
      showToast(data.notice, 'warning');
    }
  } catch {
    state.explanation = buildRuleBasedExplanation(state.plan);
    showToast('Server unreachable — showing rule-based plan summary.', 'warning');
  } finally {
    renderExplanation();
    explainPlanBtn.disabled = false;
    explainPlanBtn.textContent = '✦ Explain Plan with AI';
    checkHealth();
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
  showToast('Restored seeded demo tasks.', 'info');
});

exportIcsBtn.addEventListener('click', () => {
  if (!state.plan?.schedule?.length) {
    showToast('No scheduled tasks to export.', 'warning');
    return;
  }
  const ics = generateICS(state.plan.schedule);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `smart-todo-plan-${getLocalTodayISO()}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast('Exported schedule as .ics calendar file.', 'success');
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
