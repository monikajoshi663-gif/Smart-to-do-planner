import { icons } from './icons.js';

function animateCount(el, target, suffix = '') {
  if (!el) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    el.textContent = `${target}${suffix}`;
    return;
  }
  const from = Number(el.dataset.lastVal ?? 0);
  const start = performance.now();
  const duration = 260;

  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const val = from + (target - from) * t;
    const formatted = Number.isInteger(target) ? Math.round(val) : Math.round(val * 10) / 10;
    el.textContent = `${formatted}${suffix}`;
    if (t < 1) {
      requestAnimationFrame(step);
    } else {
      el.dataset.lastVal = String(target);
    }
  };
  requestAnimationFrame(step);
}

export function renderStatsGrid(mountEl, plan) {
  const { stats, schedule } = plan;
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (stats.completionRate / 100) * circumference;

  if (!mountEl.dataset.initialized) {
    mountEl.dataset.initialized = 'true';
    mountEl.innerHTML = `
      <article class="stat-card">
        <div>
          <div class="stat-label">Tasks Done</div>
          <div class="stat-value"><span id="stat-done">0</span> / <span id="stat-total">0</span></div>
          <div class="stat-sub" id="stat-done-sub">0% completed</div>
        </div>
        <div class="ring-wrap" aria-hidden="true">
          <svg class="ring-svg" width="56" height="56" viewBox="0 0 56 56">
            <circle class="ring-track" cx="28" cy="28" r="${radius}"></circle>
            <circle id="stat-ring" class="ring-progress" cx="28" cy="28" r="${radius}"
              stroke-dasharray="${circumference}" stroke-dashoffset="${circumference}"></circle>
          </svg>
          <span id="stat-ring-text" class="ring-text">0%</span>
        </div>
      </article>

      <article class="stat-card">
        <div>
          <div class="stat-label">Open Work</div>
          <div class="stat-value" id="stat-hours">0h</div>
          <div class="stat-sub" id="stat-open-sub">0 open tasks</div>
        </div>
        <div class="stat-icon-box">${icons.clock}</div>
      </article>

      <article class="stat-card">
        <div>
          <div class="stat-label">At Risk</div>
          <div class="stat-value" id="stat-risk">0</div>
          <div class="stat-sub" id="stat-overdue-sub">0 overdue</div>
        </div>
        <div class="stat-icon-box is-warn" id="stat-risk-icon">${icons.alert}</div>
      </article>

      <article class="stat-card">
        <div>
          <div class="stat-label">Scheduled Days</div>
          <div class="stat-value" id="stat-days">0</div>
          <div class="stat-sub" id="stat-cap-sub">${plan.dailyHours}h / day capacity</div>
        </div>
        <div class="stat-icon-box">${icons.calendar}</div>
      </article>
    `;
  }

  animateCount(mountEl.querySelector('#stat-done'), stats.completedCount);
  mountEl.querySelector('#stat-total').textContent = String(stats.totalCount);
  mountEl.querySelector('#stat-done-sub').textContent = `${stats.completionRate}% completed`;

  const ring = mountEl.querySelector('#stat-ring');
  ring.style.strokeDashoffset = String(offset);
  mountEl.querySelector('#stat-ring-text').textContent = `${stats.completionRate}%`;

  animateCount(mountEl.querySelector('#stat-hours'), stats.totalOpenHours, 'h');
  mountEl.querySelector('#stat-open-sub').textContent = `${stats.openCount} open task${stats.openCount === 1 ? '' : 's'}`;

  animateCount(mountEl.querySelector('#stat-risk'), stats.atRiskCount);
  mountEl.querySelector('#stat-overdue-sub').textContent = `${stats.overdueCount} overdue`;

  animateCount(mountEl.querySelector('#stat-days'), schedule.length);
  mountEl.querySelector('#stat-cap-sub').textContent = `${plan.dailyHours}h / day capacity`;
}
