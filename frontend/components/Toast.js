import { escapeHtml } from './icons.js';

export function showToast(container, message, type = 'info', durationMs = 3600) {
  const toast = document.createElement('div');
  toast.className = `toast is-${type}`;
  toast.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button type="button" class="btn btn-icon btn-sm" style="color:inherit;border:0;background:transparent;" aria-label="Dismiss notification">×</button>
  `;
  toast.querySelector('button').addEventListener('click', () => toast.remove());
  container.appendChild(toast);
  setTimeout(() => toast.remove(), durationMs);
}

export function showConfirmDialog({ title, message, confirmLabel = 'Delete' }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.innerHTML = `
      <div class="modal-dialog">
        <h3 class="section-title">${escapeHtml(title)}</h3>
        <p style="margin:8px 0 0;color:var(--text-muted);font-size:0.9rem;">${escapeHtml(message)}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-choice="cancel">Cancel</button>
          <button type="button" class="btn btn-primary" style="background:var(--high-fg);" data-choice="confirm">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;

    const cleanup = (result) => {
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
      resolve(result);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };

    document.addEventListener('keydown', onKeyDown);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cleanup(false);
    });
    backdrop.querySelector('[data-choice="cancel"]').addEventListener('click', () => cleanup(false));
    backdrop.querySelector('[data-choice="confirm"]').addEventListener('click', () => cleanup(true));

    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-choice="confirm"]').focus();
  });
}

export function triggerConfetti(layer) {
  if (!layer) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const colors = ['#4f46e5', '#7c3aed', '#10b981', '#f59e0b', '#ec4899'];
  for (let i = 0; i < 28; i += 1) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.top = `${-10 - Math.random() * 20}px`;
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = `${Math.random() * 220}ms`;
    layer.appendChild(piece);
    setTimeout(() => piece.remove(), 1500);
  }
}
