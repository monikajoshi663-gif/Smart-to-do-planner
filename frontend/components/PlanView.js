import { escapeHtml, icons } from './icons.js';
import { priorityBadgeClass } from './TaskCard.js';

function formatDayLabel(dateStr, todayStr) {
  if (dateStr === todayStr) return `Today · ${dateStr}`;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  return `${weekday} · ${dateStr}`;
}

export function renderDayPlanView(mountEl, { plan, explanation, onExplain }) {
  const exp = explanation;
  const sourceLabel =
    exp.source === 'gemini'
      ? 'Gemini AI Summary'
      : exp.source === 'cache'
      ? 'Cached AI Summary'
      : 'Rule-Based Summary';

  const daysHtml =
    plan.schedule.length === 0
      ? `<div class="empty-state"><div>No open tasks to schedule. Add a task to generate your daily plan.</div></div>`
      : `<div class="plan-grid">
          ${plan.schedule
            .map((day) => {
              const pct = Math.min(100, Math.round((day.usedHours / day.capacityHours) * 100));
              const isToday = day.date === plan.today;
              return `
                <article class="day-card ${isToday ? 'is-today' : ''}">
                  <div class="day-head">
                    <span class="day-name">${escapeHtml(formatDayLabel(day.date, plan.today))}</span>
                    <span class="day-cap-text">${day.usedHours} / ${day.capacityHours}h</span>
                  </div>
                  <div class="alloc-track" title="${pct}% of daily capacity used">
                    <div class="alloc-fill" style="width:${pct}%"></div>
                  </div>
                  ${day.items
                    .map(
                      (item) => `
                    <div class="slice-card ${item.isAtRisk ? 'is-risk' : ''}">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                        <strong style="font-size:0.86rem;">
                          ${escapeHtml(item.title)}${item.isSplit ? ` (Part ${item.partIndex}/${item.totalParts})` : ''}
                        </strong>
                        <span style="font-family:var(--font-mono);font-size:0.78rem;color:var(--text-muted);">${item.hours}h</span>
                      </div>
                      <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.74rem;color:var(--text-muted);">
                        <span class="badge ${priorityBadgeClass(item.priority)}">${escapeHtml(item.priority)}</span>
                        ${
                          item.isAtRisk
                            ? `<span style="color:var(--warn-fg);font-weight:700;display:inline-flex;align-items:center;gap:4px;">${icons.alert} At Risk (due ${escapeHtml(item.deadline)})</span>`
                            : `<span>Due ${escapeHtml(item.deadline)}</span>`
                        }
                      </div>
                    </div>
                  `
                    )
                    .join('')}
                </article>
              `;
            })
            .join('')}
        </div>`;

  mountEl.innerHTML = `
    <div class="ai-summary-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px;">
        <span class="badge badge-neutral" style="color:var(--violet);border-color:rgba(124,58,237,0.3);">
          ${icons.sparkles}
          <span>${escapeHtml(sourceLabel)}</span>
        </span>
        <button id="explain-plan-btn" class="btn btn-gradient btn-sm no-print" type="button">
          ${icons.sparkles}
          <span>Explain Plan with AI</span>
        </button>
      </div>
      <p style="margin:6px 0;font-size:0.9rem;font-weight:500;">${escapeHtml(exp.summary)}</p>
      <ul style="margin:6px 0 0;padding-left:18px;font-size:0.84rem;color:var(--text-secondary);">
        ${(exp.tips || []).map((t) => `<li style="margin-top:4px;">${escapeHtml(t)}</li>`).join('')}
      </ul>
    </div>
    ${daysHtml}
  `;

  const btn = mountEl.querySelector('#explain-plan-btn');
  if (btn) {
    btn.addEventListener('click', () => onExplain(btn));
  }
}

function formatTimeRange(startMinutes, hours) {
  const durationMinutes = Math.max(15, Math.round(hours * 60));
  const endMinutes = startMinutes + durationMinutes;
  const fmt = (mins) =>
    `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  return { label: `${fmt(startMinutes)} – ${fmt(endMinutes)}`, endMinutes };
}

export function renderCalendarTimelineView(mountEl, plan) {
  if (!plan.schedule.length) {
    mountEl.innerHTML = `<div class="empty-state"><div>No scheduled blocks yet. Add a task to see your timeline.</div></div>`;
    return;
  }

  mountEl.innerHTML = `
    <div class="timeline-grid">
      ${plan.schedule
        .map((day) => {
          let cursor = 9 * 60;
          const blocksHtml = day.items
            .map((item) => {
              const { label, endMinutes } = formatTimeRange(cursor, item.hours);
              cursor = endMinutes;
              const pLower = String(item.priority || 'medium').toLowerCase();
              const flexGrow = Math.max(1, Math.round(item.hours * 2));
              return `
                <div class="time-block p-${pLower}" style="flex:${flexGrow} 1 150px;">
                  <span class="time-range">${label} · ${item.hours}h</span>
                  <strong style="font-size:0.86rem;">
                    ${escapeHtml(item.title)}${item.isSplit ? ` (${item.partIndex}/${item.totalParts})` : ''}
                  </strong>
                  <div style="display:flex;align-items:center;gap:6px;margin-top:2px;">
                    <span class="badge ${priorityBadgeClass(item.priority)}">${escapeHtml(item.priority)}</span>
                    ${item.isAtRisk ? `<span class="badge badge-risk">${icons.alert} At Risk</span>` : ''}
                  </div>
                </div>
              `;
            })
            .join('');

          return `
            <section class="timeline-day">
              <div class="day-head">
                <span class="day-name">${escapeHtml(formatDayLabel(day.date, plan.today))}</span>
                <span class="day-cap-text">${day.usedHours}h / ${day.capacityHours}h scheduled</span>
              </div>
              <div class="timeline-blocks">${blocksHtml}</div>
            </section>
          `;
        })
        .join('')}
    </div>
  `;
}
