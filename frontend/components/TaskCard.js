import { escapeHtml, icons } from './icons.js';

export function formatDueCountdown(daysLeft) {
  if (daysLeft < 0) return `${Math.abs(daysLeft)}d overdue`;
  if (daysLeft === 0) return 'Due today';
  if (daysLeft === 1) return 'Due tomorrow';
  return `In ${daysLeft}d`;
}

export function priorityBadgeClass(priority) {
  if (priority === 'High') return 'badge-high';
  if (priority === 'Medium') return 'badge-medium';
  return 'badge-low';
}

export function renderTaskSkeletons(count = 4) {
  return Array.from({ length: count }, () => '<div class="skeleton-card" aria-hidden="true"></div>').join('');
}

export function renderTaskCard(task, { applyBuffer = false } = {}) {
  const isDone = task.status === 'completed';
  const pLower = String(task.priority || 'medium').toLowerCase();
  const scorePct = Math.min(100, Math.max(8, Math.round((task.score || 0) * 100)));
  const scoreTooltip =
    !isDone && task.components
      ? `Priority: ${task.components.P} | Urgency: ${task.components.U} | Quick-win: ${task.components.E} (Score ${task.score})`
      : '';

  const dueClass = !isDone && task.isOverdue ? 'badge-overdue' : 'badge-neutral';
  const dueText = !isDone ? formatDueCountdown(task.daysLeft) : `Due ${task.deadline}`;

  return `
    <article class="task-card p-${pLower} ${isDone ? 'is-done' : ''}" data-task-id="${escapeHtml(task.id)}">
      <div class="task-main">
        <button
          type="button"
          class="check-btn ${isDone ? 'is-checked' : ''}"
          data-action="toggle"
          data-id="${escapeHtml(task.id)}"
          aria-pressed="${isDone ? 'true' : 'false'}"
          aria-label="${isDone ? 'Reopen' : 'Mark done'}: ${escapeHtml(task.title)}"
        >
          ${isDone ? icons.check : ''}
        </button>

        <div class="task-body">
          <div class="task-title-line">
            <span class="task-title">${escapeHtml(task.title)}</span>
            <span class="badge ${priorityBadgeClass(task.priority)}">
              ${icons.flag}
              <span>${escapeHtml(task.priority)}</span>
            </span>

            ${
              !isDone
                ? `
              <span class="score-gauge" title="${escapeHtml(scoreTooltip)}">
                <span class="score-bar-track"><span class="score-bar-fill" style="width:${scorePct}%"></span></span>
                <span>${scorePct}%</span>
              </span>
            `
                : ''
            }

            ${
              !isDone && task.isAtRisk
                ? `<span class="badge badge-risk">${icons.alert} <span>At Risk</span></span>`
                : ''
            }
          </div>

          ${task.description ? `<p class="task-desc">${escapeHtml(task.description)}</p>` : ''}

          <div class="task-chips">
            <span class="badge ${dueClass}">
              ${icons.calendar}
              <span>${escapeHtml(dueText)}</span>
            </span>
            <span class="badge badge-neutral">
              ${icons.clock}
              <span>${task.effort}h${!isDone && applyBuffer ? ` → ${task.plannedEffort}h` : ''}</span>
            </span>
            ${
              !isDone && task.lastScheduledDay
                ? `<span class="badge badge-neutral">Finishes ${escapeHtml(task.lastScheduledDay)}</span>`
                : ''
            }
          </div>
        </div>
      </div>

      <div class="task-actions no-print">
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm"
          data-action="edit"
          data-id="${escapeHtml(task.id)}"
          aria-label="Edit ${escapeHtml(task.title)}"
          title="Edit task"
        >
          ${icons.edit}
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm"
          style="color:var(--high-fg);"
          data-action="delete"
          data-id="${escapeHtml(task.id)}"
          aria-label="Delete ${escapeHtml(task.title)}"
          title="Delete task"
        >
          ${icons.trash}
        </button>
      </div>
    </article>
  `;
}

export function renderEmptyTasksState(hasActiveFilters) {
  return `
    <div class="empty-state">
      <div class="stat-icon-box" style="width:52px;height:52px;">${icons.sparkles}</div>
      <div>
        <div style="font-weight:700;color:var(--text-primary);margin-bottom:4px;">
          ${hasActiveFilters ? 'No tasks match your filters' : 'No tasks yet'}
        </div>
        <div style="font-size:0.86rem;">
          ${
            hasActiveFilters
              ? 'Try clearing the search box or switching status/priority filters.'
              : 'Try typing one in plain English on the left, like "Finish report by Friday, 3h, high".'
          }
        </div>
      </div>
    </div>
  `;
}
