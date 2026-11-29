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
import { escapeHtml, icons } from './components/icons.js';
import { renderNavbar, updateAIStatusPill, updateNavbarThemeIcon } from './components/Navbar.js';
import { renderStatsGrid } from './components/StatCard.js';
import {
  formatDueCountdown,
  renderEmptyTasksState,
  renderTaskCard,
  renderTaskSkeletons,
} from './components/TaskCard.js';
import { renderAddTaskPanel } from './components/AddTaskPanel.js';
import { renderCalendarTimelineView, renderDayPlanView } from './components/PlanView.js';
import { showConfirmDialog, showToast, triggerConfetti } from './components/Toast.js';

const TASKS_STORAGE_KEY = 'smart_todo_tasks_v1';
const SETTINGS_STORAGE_KEY = 'smart_todo_settings_v1';
const THEME_STORAGE_KEY = 'smart_todo_theme_v1';
const MAX_NL_LENGTH = 300;
const AI_DEBOUNCE_MS = 800;

let lastAiActionAt = 0;

const state = {
  theme: 'light',
  activeTab: 'tasks',
  tasks: [],
  settings: {
    dailyHours: 6,
    workingDays: [0, 1, 2, 3, 4, 5, 6],
    applyBuffer: false,
  },
  filters: {
    search: '',
    status: 'all',
    priority: 'all',
    atRiskOnly: false,
  },
  plan: null,
  explanation: null,
  bannerDismissed: false,
};

// Root Mounts
const navbarRoot = document.getElementById('navbar-root');
const statsGridEl = document.getElementById('stats-grid');
const sidebarRoot = document.getElementById('sidebar-root');
const toastStack = document.getElementById('toast-stack');
const confettiLayer = document.getElementById('confetti-layer');

const quotaBanner = document.getElementById('quota-banner');
const quotaBannerText = document.getElementById('quota-banner-text');
const dismissBannerBtn = document.getElementById('dismiss-banner-btn');

const heroDateEl = document.getElementById('hero-date');
const heroGreetingEl = document.getElementById('hero-greeting');
const heroSubtitleEl = document.getElementById('hero-subtitle');
const heroFocusBody = document.getElementById('hero-focus-body');
const completeNextBtn = document.getElementById('complete-next-btn');

const tabCountBadge = document.getElementById('tab-count-badge');
const tabPanelTasks = document.getElementById('tab-panel-tasks');
const tabPanelPlan = document.getElementById('tab-panel-plan');
const tabPanelCalendar = document.getElementById('tab-panel-calendar');

const searchInput = document.getElementById('search-input');
const statusPills = document.getElementById('status-pills');
const priorityPills = document.getElementById('priority-pills');
const filterRiskBtn = document.getElementById('filter-risk-btn');
const taskListEl = document.getElementById('task-list');
const mobileFab = document.getElementById('mobile-fab');

// Helper: Theme
function loadTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      state.theme = saved;
    } else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      state.theme = 'dark';
    }
  } catch {
    state.theme = 'light';
  }
  document.documentElement.setAttribute('data-theme', state.theme);
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, state.theme);
  } catch {
    // Ignore storage block
  }
  updateNavbarThemeIcon(navbarRoot, state.theme);
}

// Helper: Fetch JSON
async function fetchJson(path, options = {}) {
  const url = path.startsWith('http') ? path : `${API_BASE_URL}${path}`;
  const response = await fetch(url, options);
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Unexpected response (${response.status})`);
  }
  const data = await response.json();
  return { status: response.status, ok: response.ok, data };
}

// Storage
function loadState() {
  try {
    const rawTasks = localStorage.getItem(TASKS_STORAGE_KEY);
    if (rawTasks) {
      const parsed = JSON.parse(rawTasks);
      if (Array.isArray(parsed)) state.tasks = parsed;
      else throw new Error('Invalid tasks');
    } else {
      state.tasks = createSeedTasks(getLocalTodayISO());
      saveTasks();
    }
  } catch {
    state.tasks = createSeedTasks(getLocalTodayISO());
    showToast(toastStack, 'Recovered default tasks after invalid local storage.', 'warn');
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
    // Defaults
  }
}

function saveTasks() {
  try {
    localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(state.tasks));
  } catch {
    showToast(toastStack, 'Unable to persist tasks in browser storage.', 'error');
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings));
  } catch {
    showToast(toastStack, 'Unable to persist settings in browser storage.', 'error');
  }
}

// Hero Rendering
function renderHero() {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  heroGreetingEl.textContent = greeting;
  heroDateEl.textContent = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const { nextTask, stats } = state.plan;
  heroSubtitleEl.textContent =
    stats.openCount > 0
      ? `${stats.openCount} open task${stats.openCount === 1 ? '' : 's'} totaling ${stats.totalOpenHours}h across ${state.plan.schedule.length} day${state.plan.schedule.length === 1 ? '' : 's'}.`
      : 'Everything is completed. Add a task to plan your next block.';

  if (nextTask) {
    completeNextBtn.classList.remove('hidden');
    completeNextBtn.dataset.id = nextTask.id;
    heroFocusBody.innerHTML = `
      <h3 class="focus-title">${escapeHtml(nextTask.title)}</h3>
      <div class="focus-meta" style="margin-top:10px;">
        <span class="focus-chip">${escapeHtml(nextTask.priority)} Priority</span>
        <span class="focus-chip">${escapeHtml(formatDueCountdown(nextTask.daysLeft))} (${escapeHtml(nextTask.deadline)})</span>
        <span class="focus-chip">${nextTask.plannedEffort}h effort</span>
        ${nextTask.isAtRisk ? '<span class="focus-chip" style="background:rgba(244,63,94,0.35);">⚠ At Risk</span>' : ''}
      </div>
    `;
  } else {
    completeNextBtn.classList.add('hidden');
    delete completeNextBtn.dataset.id;
    heroFocusBody.innerHTML = `
      <h3 class="focus-title">All caught up!</h3>
      <p style="margin:6px 0 0;font-size:0.88rem;color:rgba(255,255,255,0.85);">
        Add a new task or reset demo data from the top-right menu.
      </p>
    `;
  }
}

// Filtered Task List
function renderTasksTab() {
  const { scoredTasks, completedTasks } = state.plan;
  const combined = [...scoredTasks, ...completedTasks];
  const query = state.filters.search.trim().toLowerCase();

  const filtered = combined.filter((task) => {
    if (state.filters.status !== 'all' && task.status !== state.filters.status) return false;
    if (state.filters.priority !== 'all' && task.priority !== state.filters.priority) return false;
    if (state.filters.atRiskOnly && (task.status === 'completed' || !task.isAtRisk)) return false;
    if (query) {
      const hay = `${task.title} ${task.description || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  tabCountBadge.textContent = `${filtered.length} shown`;

  if (filtered.length === 0) {
    const hasFilters =
      Boolean(query) ||
      state.filters.status !== 'all' ||
      state.filters.priority !== 'all' ||
      state.filters.atRiskOnly;
    taskListEl.innerHTML = renderEmptyTasksState(hasFilters);
    return;
  }

  taskListEl.innerHTML = filtered
    .map((task) => renderTaskCard(task, { applyBuffer: state.settings.applyBuffer }))
    .join('');
}

function renderActiveTabContent() {
  tabPanelTasks.classList.toggle('hidden', state.activeTab !== 'tasks');
  tabPanelPlan.classList.toggle('hidden', state.activeTab !== 'plan');
  tabPanelCalendar.classList.toggle('hidden', state.activeTab !== 'calendar');

  if (state.activeTab === 'tasks') {
    renderTasksTab();
  } else if (state.activeTab === 'plan') {
    tabCountBadge.textContent = `${state.plan.schedule.length} days`;
    renderDayPlanView(tabPanelPlan, {
      plan: state.plan,
      explanation: state.explanation || buildRuleBasedExplanation(state.plan),
      onExplain: handleExplainPlan,
    });
  } else {
    tabCountBadge.textContent = `${state.plan.schedule.length} days`;
    renderCalendarTimelineView(tabPanelCalendar, state.plan);
  }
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

  renderHero();
  renderStatsGrid(statsGridEl, state.plan);
  renderActiveTabContent();
}

// Health & Quota Banner
async function checkHealth() {
  try {
    const { data } = await fetchJson('/api/health');
    updateAIStatusPill(navbarRoot, data);

    if (!state.bannerDismissed) {
      if (!data.geminiConfigured) {
        quotaBannerText.textContent = 'Gemini API key is not configured — manual entry and rule-based planning are active.';
        quotaBanner.classList.remove('hidden');
      } else if (data.dailyBudget?.remaining === 0) {
        quotaBannerText.textContent = 'Daily AI quota reached — switched to manual entry and rule-based summaries.';
        quotaBanner.classList.remove('hidden');
      } else if (data.dailyBudget?.remaining <= 20) {
        quotaBannerText.textContent = `AI quota is running low (${data.dailyBudget.remaining} calls left today).`;
        quotaBanner.classList.remove('hidden');
      } else {
        quotaBanner.classList.add('hidden');
      }
    }
  } catch {
    updateAIStatusPill(navbarRoot, null);
    if (!state.bannerDismissed) {
      quotaBannerText.textContent = 'Backend AI server is unreachable — manual entry and local planning still work.';
      quotaBanner.classList.remove('hidden');
    }
  }
}

// AI Debounce
function canTriggerAiAction() {
  const now = Date.now();
  if (now - lastAiActionAt < AI_DEBOUNCE_MS) return false;
  lastAiActionAt = now;
  return true;
}

async function handleExplainPlan(btn) {
  if (!canTriggerAiAction()) return;
  btn.disabled = true;
  btn.innerHTML = `${icons.sparkles} <span>Explaining…</span>`;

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
      showToast(toastStack, data.notice, 'warn');
    } else {
      showToast(toastStack, 'Plan summary updated.', 'success');
    }
  } catch {
    state.explanation = buildRuleBasedExplanation(state.plan);
    showToast(toastStack, 'AI unavailable — showing rule-based summary.', 'warn');
  } finally {
    renderActiveTabContent();
    checkHealth();
  }
}

// Mobile Bottom Sheet Controls
function openMobileSheet() {
  sidebarRoot.classList.add('is-sheet-open');
  sidebarRoot.querySelector('#close-sheet-btn')?.classList.remove('hidden');
}

function closeMobileSheet() {
  sidebarRoot.classList.remove('is-sheet-open');
  sidebarRoot.querySelector('#close-sheet-btn')?.classList.add('hidden');
}

// Initialize Navbar & AddTaskPanel
loadTheme();
renderNavbar(navbarRoot, {
  theme: state.theme,
  onToggleTheme: toggleTheme,
  onExportICS: () => {
    if (!state.plan?.schedule?.length) {
      showToast(toastStack, 'No scheduled tasks to export.', 'warn');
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
    showToast(toastStack, 'Exported schedule as .ics file.', 'success');
  },
  onPrintPDF: () => window.print(),
  onResetDemo: () => {
    state.tasks = createSeedTasks(getLocalTodayISO());
    state.settings = { dailyHours: 6, workingDays: [0, 1, 2, 3, 4, 5, 6], applyBuffer: false };
    saveTasks();
    saveSettings();
    syncSettingsUI();
    resetForm();
    recomputeAndRender();
    showToast(toastStack, 'Restored seeded demo tasks.', 'info');
  },
});

renderAddTaskPanel(sidebarRoot);

// Sidebar DOM Refs
const aiPromptBox = sidebarRoot.querySelector('#ai-prompt-box');
const nlInput = sidebarRoot.querySelector('#nl-input');
const nlCharCount = sidebarRoot.querySelector('#nl-char-count');
const nlParseBtn = sidebarRoot.querySelector('#nl-parse-btn');
const nlFeedback = sidebarRoot.querySelector('#nl-feedback');
const parsedPreview = sidebarRoot.querySelector('#parsed-preview');
const parsedChips = sidebarRoot.querySelector('#parsed-chips');

const formHeading = sidebarRoot.querySelector('#form-heading');
const cancelEditBtn = sidebarRoot.querySelector('#cancel-edit-btn');
const closeSheetBtn = sidebarRoot.querySelector('#close-sheet-btn');
const taskForm = sidebarRoot.querySelector('#task-form');
const taskIdInput = sidebarRoot.querySelector('#task-id');
const taskTitleInput = sidebarRoot.querySelector('#task-title');
const taskDescInput = sidebarRoot.querySelector('#task-description');
const taskPriorityInput = sidebarRoot.querySelector('#task-priority');
const prioritySegment = sidebarRoot.querySelector('#priority-segment');
const taskEffortInput = sidebarRoot.querySelector('#task-effort');
const taskDeadlineInput = sidebarRoot.querySelector('#task-deadline');
const aiSuggestBtn = sidebarRoot.querySelector('#ai-suggest-btn');
const formFeedback = sidebarRoot.querySelector('#form-feedback');
const saveTaskBtn = sidebarRoot.querySelector('#save-task-btn');

const dailyHoursInput = sidebarRoot.querySelector('#daily-hours');
const dailyHoursRange = sidebarRoot.querySelector('#daily-hours-range');
const dailyHoursBadge = sidebarRoot.querySelector('#daily-hours-badge');
const applyBufferInput = sidebarRoot.querySelector('#apply-buffer');
const workingDaysGroup = sidebarRoot.querySelector('#working-days-group');

function clearFieldErrors() {
  for (const name of ['title', 'priority', 'effort', 'deadline', 'daily-hours']) {
    sidebarRoot.querySelector(`#group-${name}`)?.classList.remove('has-error');
    const errEl = sidebarRoot.querySelector(`#err-${name}`);
    if (errEl) errEl.textContent = '';
  }
}

function applyFieldErrors(fieldErrors = {}) {
  for (const [key, msg] of Object.entries(fieldErrors)) {
    sidebarRoot.querySelector(`#group-${key}`)?.classList.add('has-error');
    const errEl = sidebarRoot.querySelector(`#err-${key}`);
    if (errEl) errEl.textContent = msg;
  }
}

function syncPriorityButtons(val) {
  taskPriorityInput.value = val;
  for (const btn of prioritySegment.querySelectorAll('.seg-option')) {
    btn.classList.toggle('is-active', btn.dataset.priority === val);
  }
}

function syncSettingsUI() {
  const hrs = state.settings.dailyHours;
  dailyHoursInput.value = String(hrs);
  dailyHoursRange.value = String(Math.min(16, Math.max(1, hrs)));
  dailyHoursBadge.textContent = `${hrs}h/day`;
  applyBufferInput.checked = state.settings.applyBuffer;
  const set = new Set(state.settings.workingDays);
  for (const cb of workingDaysGroup.querySelectorAll('input[type="checkbox"]')) {
    cb.checked = set.has(Number(cb.value));
  }
}

function updateCharCounter() {
  nlCharCount.textContent = `${nlInput.value.length}/${MAX_NL_LENGTH}`;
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
  saveTaskBtn.textContent = 'Add Task';
  cancelEditBtn.classList.add('hidden');
  parsedPreview.classList.add('hidden');
  parsedChips.innerHTML = '';
  formFeedback.textContent = '';
  nlFeedback.textContent = '';
  updateCharCounter();
}

function startEditTask(id) {
  const task = state.tasks.find((t) => t.id === id);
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
  formFeedback.textContent = 'Editing selected task.';
  if (window.innerWidth <= 900) openMobileSheet();
  taskTitleInput.focus();
}

// Sidebar Events
nlInput.addEventListener('input', updateCharCounter);
nlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    nlParseBtn.click();
  }
});

sidebarRoot.querySelectorAll('.example-chip[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    nlInput.value = btn.dataset.sample || '';
    updateCharCounter();
    nlParseBtn.click();
  });
});

prioritySegment.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-option');
  if (btn) syncPriorityButtons(btn.dataset.priority ?? '');
});

sidebarRoot.querySelectorAll('.quick-btn[data-effort]').forEach((btn) => {
  btn.addEventListener('click', () => {
    taskEffortInput.value = btn.dataset.effort;
    clearFieldErrors();
  });
});

sidebarRoot.querySelectorAll('.quick-btn[data-days]').forEach((btn) => {
  btn.addEventListener('click', () => {
    taskDeadlineInput.value = addDays(getLocalTodayISO(), Number(btn.dataset.days));
    clearFieldErrors();
  });
});

nlParseBtn.addEventListener('click', async () => {
  if (!canTriggerAiAction()) return;
  const text = nlInput.value.trim();
  if (!text) {
    nlFeedback.textContent = 'Type a task description first.';
    nlFeedback.style.color = 'var(--high-fg)';
    nlInput.focus();
    return;
  }
  if (text.length > MAX_NL_LENGTH) {
    nlFeedback.textContent = `Keep input under ${MAX_NL_LENGTH} characters.`;
    nlFeedback.style.color = 'var(--high-fg)';
    return;
  }

  nlParseBtn.disabled = true;
  aiPromptBox.classList.add('is-loading');
  nlFeedback.textContent = 'Parsing with Gemini…';
  nlFeedback.style.color = 'var(--text-muted)';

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

      parsedChips.innerHTML = `
        <span class="parsed-chip">Title: ${escapeHtml(data.task.title)}</span>
        <span class="parsed-chip">Priority: ${escapeHtml(data.task.priority)}</span>
        <span class="parsed-chip">Due: ${escapeHtml(data.task.deadline)}</span>
        <span class="parsed-chip">Effort: ${data.task.effort}h</span>
      `;
      parsedPreview.classList.remove('hidden');
      nlFeedback.textContent = '';
      showToast(toastStack, `Parsed "${data.task.title}"${data.cached ? ' (cached)' : ''}.`, 'success');
    } else {
      parsedPreview.classList.add('hidden');
      taskTitleInput.value = text.slice(0, 200);
      const msg = data.error || 'AI limit reached, switched to manual entry.';
      nlFeedback.textContent = msg;
      nlFeedback.style.color = 'var(--high-fg)';
      showToast(toastStack, msg, 'warn');
    }
  } catch {
    parsedPreview.classList.add('hidden');
    taskTitleInput.value = text.slice(0, 200);
    const msg = 'Server unreachable — switched to manual entry.';
    nlFeedback.textContent = msg;
    nlFeedback.style.color = 'var(--high-fg)';
    showToast(toastStack, msg, 'error');
  } finally {
    nlParseBtn.disabled = false;
    aiPromptBox.classList.remove('is-loading');
    checkHealth();
  }
});

aiSuggestBtn.addEventListener('click', async () => {
  if (!canTriggerAiAction()) return;
  clearFieldErrors();
  const title = taskTitleInput.value.trim();
  if (!title) {
    applyFieldErrors({ title: 'Enter a task title first so AI can suggest priority & effort.' });
    taskTitleInput.focus();
    return;
  }

  aiSuggestBtn.disabled = true;
  formFeedback.textContent = 'Asking Gemini for priority & effort…';
  formFeedback.style.color = 'var(--text-muted)';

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
      if (!taskPriorityInput.value) syncPriorityButtons(s.priority);
      if (!taskEffortInput.value) taskEffortInput.value = String(s.effort);
      formFeedback.textContent = `${data.ok ? 'Gemini' : 'Fallback'}: ${s.priority} priority, ${s.effort}h — ${s.reason}`;
      formFeedback.style.color = data.ok ? 'var(--success-fg)' : 'var(--medium-fg)';
      if (!data.ok) showToast(toastStack, data.error || 'AI unavailable; applied defaults.', 'warn');
    }
  } catch {
    if (!taskPriorityInput.value) syncPriorityButtons('Medium');
    if (!taskEffortInput.value) taskEffortInput.value = '1';
    showToast(toastStack, 'AI unavailable — filled Medium / 1h defaults.', 'warn');
  } finally {
    aiSuggestBtn.disabled = false;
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
    formFeedback.textContent = errors[0];
    formFeedback.style.color = 'var(--high-fg)';
    return;
  }

  if (existingTask) {
    state.tasks = state.tasks.map((t) => (t.id === existingId ? normalized : t));
    showToast(toastStack, `Updated "${normalized.title}".`, 'success');
  } else {
    state.tasks.push(normalized);
    showToast(toastStack, `Added "${normalized.title}".`, 'success');
  }

  saveTasks();
  resetForm();
  nlInput.value = '';
  updateCharCounter();
  closeMobileSheet();
  recomputeAndRender();
});

cancelEditBtn.addEventListener('click', resetForm);
closeSheetBtn.addEventListener('click', closeMobileSheet);
mobileFab.addEventListener('click', openMobileSheet);
sidebarRoot.addEventListener('click', (e) => {
  if (e.target === sidebarRoot && sidebarRoot.classList.contains('is-sheet-open')) {
    closeMobileSheet();
  }
});

// Settings Events
function updateDailyHours(rawVal) {
  clearFieldErrors();
  const val = Number(rawVal);
  if (!Number.isFinite(val) || val < 0.5 || val > 24) {
    applyFieldErrors({ 'daily-hours': 'Enter between 0.5 and 24 hours.' });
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
    showToast(toastStack, 'At least one working day is required.', 'warn');
  } else {
    state.settings.workingDays = selected;
  }
  saveSettings();
  recomputeAndRender();
});

// Complete Task Helper (with confetti when all done)
function toggleTaskComplete(id) {
  const target = state.tasks.find((t) => t.id === id);
  if (!target) return;
  const nextStatus = target.status === 'completed' ? 'open' : 'completed';
  state.tasks = state.tasks.map((t) => (t.id === id ? { ...t, status: nextStatus } : t));
  saveTasks();
  recomputeAndRender();

  if (nextStatus === 'completed') {
    showToast(toastStack, `Completed "${target.title}"!`, 'success');
    if (state.plan.stats.openCount === 0 && state.plan.stats.totalCount > 0) {
      triggerConfetti(confettiLayer);
      showToast(toastStack, 'All tasks completed! Great work!', 'success');
    }
  } else {
    showToast(toastStack, `Reopened "${target.title}".`, 'info');
  }
}

completeNextBtn.addEventListener('click', () => {
  if (completeNextBtn.dataset.id) toggleTaskComplete(completeNextBtn.dataset.id);
});

taskListEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const id = btn.dataset.id;

  if (action === 'toggle') {
    toggleTaskComplete(id);
  } else if (action === 'edit') {
    startEditTask(id);
  } else if (action === 'delete') {
    const task = state.tasks.find((t) => t.id === id);
    const confirmed = await showConfirmDialog({
      title: 'Delete task?',
      message: `Remove "${task?.title || 'this task'}" from your planner? This cannot be undone.`,
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;
    state.tasks = state.tasks.filter((t) => t.id !== id);
    if (taskIdInput.value === id) resetForm();
    saveTasks();
    recomputeAndRender();
    showToast(toastStack, `Deleted "${task?.title || 'task'}".`, 'info');
  }
});

// Tabs & Filters
document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.activeTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn[data-tab]').forEach((b) => {
      const active = b.dataset.tab === state.activeTab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    renderActiveTabContent();
  });
});

searchInput.addEventListener('input', () => {
  state.filters.search = searchInput.value;
  renderTasksTab();
});

statusPills.addEventListener('click', (e) => {
  const pill = e.target.closest('[data-status]');
  if (!pill) return;
  state.filters.status = pill.dataset.status;
  for (const b of statusPills.querySelectorAll('[data-status]')) {
    b.classList.toggle('is-active', b === pill);
  }
  renderTasksTab();
});

priorityPills.addEventListener('click', (e) => {
  const pill = e.target.closest('[data-priority]');
  if (!pill) return;
  state.filters.priority = pill.dataset.priority;
  for (const b of priorityPills.querySelectorAll('[data-priority]')) {
    b.classList.toggle('is-active', b === pill);
  }
  renderTasksTab();
});

filterRiskBtn.addEventListener('click', () => {
  state.filters.atRiskOnly = !state.filters.atRiskOnly;
  filterRiskBtn.classList.toggle('is-active', state.filters.atRiskOnly);
  filterRiskBtn.setAttribute('aria-pressed', String(state.filters.atRiskOnly));
  renderTasksTab();
});

dismissBannerBtn.addEventListener('click', () => {
  state.bannerDismissed = true;
  quotaBanner.classList.add('hidden');
});

// Initial Mount with brief skeleton loader
taskListEl.innerHTML = renderTaskSkeletons(4);
loadState();
syncSettingsUI();
resetForm();
requestAnimationFrame(() => {
  recomputeAndRender();
  checkHealth();
});
