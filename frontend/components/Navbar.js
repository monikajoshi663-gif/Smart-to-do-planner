import { icons } from './icons.js';

export function renderNavbar(mountEl, { theme, onToggleTheme, onExportICS, onPrintPDF, onResetDemo }) {
  mountEl.innerHTML = `
    <div class="navbar-inner">
      <div class="brand">
        <div class="brand-mark">${icons.logo}</div>
        <div>
          <h1 class="brand-title">Smart To-Do Planner</h1>
          <p class="brand-sub">Prioritize, schedule &amp; hit every deadline</p>
        </div>
      </div>

      <div class="nav-actions">
        <span id="ai-status-pill" class="ai-pill" aria-live="polite">
          <span class="ai-dot" aria-hidden="true"></span>
          <span id="ai-status-text">Checking AI…</span>
        </span>

        <button id="theme-toggle-btn" class="btn btn-ghost btn-icon" type="button" aria-label="Toggle dark mode" title="Toggle light/dark theme">
          ${theme === 'dark' ? icons.sun : icons.moon}
        </button>

        <div class="menu-wrap">
          <button id="export-menu-btn" class="btn btn-secondary btn-sm" type="button" aria-haspopup="menu" aria-expanded="false">
            ${icons.download}
            <span>Export</span>
            ${icons.chevronDown}
          </button>
          <div id="export-menu" class="dropdown-menu hidden" role="menu">
            <button type="button" class="menu-item" data-nav-action="ics" role="menuitem">
              ${icons.calendar} <span>Export Calendar (.ics)</span>
            </button>
            <button type="button" class="menu-item" data-nav-action="pdf" role="menuitem">
              ${icons.printer} <span>Print / Save PDF</span>
            </button>
          </div>
        </div>

        <div class="menu-wrap">
          <button id="more-menu-btn" class="btn btn-ghost btn-icon" type="button" aria-label="More actions" aria-haspopup="menu" aria-expanded="false">
            ${icons.more}
          </button>
          <div id="more-menu" class="dropdown-menu hidden" role="menu">
            <button type="button" class="menu-item is-danger" data-nav-action="reset" role="menuitem">
              ${icons.rotate} <span>Reset Demo Data</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  const themeBtn = mountEl.querySelector('#theme-toggle-btn');
  const exportBtn = mountEl.querySelector('#export-menu-btn');
  const exportMenu = mountEl.querySelector('#export-menu');
  const moreBtn = mountEl.querySelector('#more-menu-btn');
  const moreMenu = mountEl.querySelector('#more-menu');

  const closeMenus = () => {
    exportMenu.classList.add('hidden');
    moreMenu.classList.add('hidden');
    exportBtn.setAttribute('aria-expanded', 'false');
    moreBtn.setAttribute('aria-expanded', 'false');
  };

  themeBtn.addEventListener('click', () => {
    onToggleTheme();
  });

  exportBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !exportMenu.classList.contains('hidden');
    closeMenus();
    if (!isOpen) {
      exportMenu.classList.remove('hidden');
      exportBtn.setAttribute('aria-expanded', 'true');
    }
  });

  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !moreMenu.classList.contains('hidden');
    closeMenus();
    if (!isOpen) {
      moreMenu.classList.remove('hidden');
      moreBtn.setAttribute('aria-expanded', 'true');
    }
  });

  mountEl.addEventListener('click', (e) => {
    const actionBtn = e.target.closest('[data-nav-action]');
    if (!actionBtn) return;
    closeMenus();
    const action = actionBtn.dataset.navAction;
    if (action === 'ics') onExportICS();
    if (action === 'pdf') onPrintPDF();
    if (action === 'reset') onResetDemo();
  });

  document.addEventListener('click', closeMenus);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus();
  });
}

export function updateNavbarThemeIcon(mountEl, theme) {
  const btn = mountEl.querySelector('#theme-toggle-btn');
  if (btn) btn.innerHTML = theme === 'dark' ? icons.sun : icons.moon;
}

export function updateAIStatusPill(mountEl, health) {
  const pill = mountEl.querySelector('#ai-status-pill');
  const textEl = mountEl.querySelector('#ai-status-text');
  if (!pill || !textEl) return;

  pill.classList.remove('is-ready', 'is-warn');
  if (!health) {
    pill.classList.add('is-warn');
    textEl.textContent = 'AI Offline · Manual Mode';
    return;
  }

  if (health.geminiConfigured) {
    const rem = health.dailyBudget?.remaining ?? '—';
    const lim = health.dailyBudget?.limit ?? '—';
    if (rem === 0) {
      pill.classList.add('is-warn');
      textEl.textContent = `AI Limit (${lim}/${lim}) · Manual`;
    } else {
      pill.classList.add('is-ready');
      textEl.textContent = `${health.model} · ${rem}/${lim} left`;
    }
  } else {
    pill.classList.add('is-warn');
    textEl.textContent = 'Manual Mode (No API Key)';
  }
}
