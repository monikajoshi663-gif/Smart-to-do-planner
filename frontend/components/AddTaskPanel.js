import { icons } from './icons.js';

export function renderAddTaskPanel(mountEl) {
  mountEl.innerHTML = `
    <article class="surface-card" id="add-task-card">
      <div class="card-head">
        <h2 class="section-title" id="form-heading">Add Task</h2>
        <div style="display:flex;gap:6px;">
          <button id="cancel-edit-btn" class="btn btn-ghost btn-sm hidden" type="button">Cancel Edit</button>
          <button id="close-sheet-btn" class="btn btn-ghost btn-sm hidden" type="button" aria-label="Close panel">Close</button>
        </div>
      </div>

      <!-- AI Natural-Language Prompt Box -->
      <div class="ai-prompt-box" id="ai-prompt-box">
        <div class="ai-head">
          <label for="nl-input" class="ai-title">${icons.sparkles} <span>Natural-Language Entry</span></label>
          <span id="nl-char-count" class="char-counter">0/300</span>
        </div>
        <div class="ai-input-row">
          <input
            id="nl-input"
            class="input"
            type="text"
            maxlength="300"
            placeholder='e.g. "Finish report by Friday, 3 hours, high"'
            autocomplete="off"
          />
          <button id="nl-parse-btn" class="btn btn-gradient" type="button">
            ${icons.sparkles}
            <span>Parse with Gemini</span>
          </button>
        </div>

        <div class="example-chips">
          <button type="button" class="example-chip" data-sample="Finish report by Friday, about 3 hours, high priority">
            Finish report by Friday, 3h
          </button>
          <button type="button" class="example-chip" data-sample="Study for exam in 3 days, 6 hours, medium priority">
            Study for exam in 3d, 6h
          </button>
        </div>

        <div id="parsed-preview" class="parsed-preview hidden" aria-live="polite">
          <div class="parsed-preview-title">${icons.check} <span>Parsed fields ready — edit below or click Add Task</span></div>
          <div id="parsed-chips" class="parsed-chips"></div>
        </div>
        <p id="nl-feedback" class="field-err" style="margin:6px 0 0;color:var(--text-muted);" aria-live="polite"></p>
      </div>

      <!-- Manual Task Form -->
      <form id="task-form" novalidate>
        <input type="hidden" id="task-id" />

        <div class="form-group" id="group-title">
          <label for="task-title" class="form-label">Task Title *</label>
          <input id="task-title" class="input" type="text" maxlength="200" placeholder="What needs to get done?" required />
          <span id="err-title" class="field-err"></span>
        </div>

        <div class="form-group">
          <label for="task-description" class="form-label">Notes (optional)</label>
          <textarea id="task-description" class="textarea" rows="2" placeholder="Deliverables, context, or links"></textarea>
        </div>

        <div class="form-group" id="group-priority">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="form-label">Priority</span>
            <span style="font-size:0.72rem;color:var(--text-muted);">Choose Auto to AI-suggest</span>
          </div>
          <input type="hidden" id="task-priority" value="Medium" />
          <div class="segmented" id="priority-segment" role="group" aria-label="Task priority">
            <button type="button" class="seg-option" data-priority="">Auto</button>
            <button type="button" class="seg-option" data-priority="Low">Low</button>
            <button type="button" class="seg-option is-active" data-priority="Medium">Medium</button>
            <button type="button" class="seg-option" data-priority="High">High</button>
          </div>
          <span id="err-priority" class="field-err"></span>
        </div>

        <div class="form-row-2">
          <div class="form-group" id="group-effort">
            <label for="task-effort" class="form-label">Effort (hours) *</label>
            <input id="task-effort" class="input" type="number" step="0.25" min="0.25" max="500" placeholder="e.g. 2.5" />
            <div class="quick-row">
              <button type="button" class="quick-btn" data-effort="0.5">0.5h</button>
              <button type="button" class="quick-btn" data-effort="1">1h</button>
              <button type="button" class="quick-btn" data-effort="2">2h</button>
              <button type="button" class="quick-btn" data-effort="4">4h</button>
            </div>
            <span id="err-effort" class="field-err"></span>
          </div>

          <div class="form-group" id="group-deadline">
            <label for="task-deadline" class="form-label">Deadline *</label>
            <input id="task-deadline" class="input" type="date" required />
            <div class="quick-row">
              <button type="button" class="quick-btn" data-days="0">Today</button>
              <button type="button" class="quick-btn" data-days="1">Tomorrow</button>
              <button type="button" class="quick-btn" data-days="7">Next week</button>
            </div>
            <span id="err-deadline" class="field-err"></span>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <button id="ai-suggest-btn" class="btn btn-secondary btn-block" type="button">
            ${icons.sparkles}
            <span>AI Suggest Priority &amp; Effort</span>
          </button>
          <button id="save-task-btn" class="btn btn-primary btn-block" type="submit">
            Add Task
          </button>
        </div>
        <p id="form-feedback" class="field-err" style="margin:8px 0 0;color:var(--text-muted);" aria-live="polite"></p>
      </form>
    </article>

    <!-- Schedule Settings Card -->
    <article class="surface-card">
      <div class="card-head">
        <h2 class="section-title">Schedule Settings</h2>
        <span id="daily-hours-badge" class="badge badge-neutral" style="font-family:var(--font-mono);">6h/day</span>
      </div>

      <div class="form-group" id="group-daily-hours">
        <label for="daily-hours" class="form-label">Available Hours / Day</label>
        <div style="display:grid;grid-template-columns:1fr 74px;gap:10px;align-items:center;">
          <input id="daily-hours-range" type="range" min="1" max="16" step="0.5" value="6" aria-label="Available hours slider" style="accent-color:var(--primary);" />
          <input id="daily-hours" class="input" type="number" min="0.5" max="24" step="0.5" value="6" />
        </div>
        <span id="err-daily-hours" class="field-err"></span>
      </div>

      <div class="form-group">
        <label class="toggle-switch">
          <span>Add +20% effort safety buffer</span>
          <input id="apply-buffer" type="checkbox" style="width:18px;height:18px;accent-color:var(--primary);" />
        </label>
      </div>

      <div class="form-group" style="margin-bottom:0;">
        <span class="form-label">Working Days</span>
        <div id="working-days-group" class="days-grid">
          <label class="day-chip"><input type="checkbox" value="1" checked /><span>Mon</span></label>
          <label class="day-chip"><input type="checkbox" value="2" checked /><span>Tue</span></label>
          <label class="day-chip"><input type="checkbox" value="3" checked /><span>Wed</span></label>
          <label class="day-chip"><input type="checkbox" value="4" checked /><span>Thu</span></label>
          <label class="day-chip"><input type="checkbox" value="5" checked /><span>Fri</span></label>
          <label class="day-chip"><input type="checkbox" value="6" checked /><span>Sat</span></label>
          <label class="day-chip"><input type="checkbox" value="0" checked /><span>Sun</span></label>
        </div>
      </div>
    </article>
  `;
}
