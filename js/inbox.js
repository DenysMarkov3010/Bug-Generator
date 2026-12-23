// ── inbox (bugs from Playwright Runner) ───────────────────────────────────
// Playwright Runner drops approved bugs into ./inbox/<id>/ (bug.json with the
// raw description + screenshot + screen recording). serve.py lists them at
// GET /api/inbox. Here we poll it, notify about new items, and "Load into
// report" fills Single Report — description into #tin, files into the 📎
// zone — so the user only reviews and presses Generate bug report.
//
// Needs the local server (serve.command / serve.py); on file:// or Vercel
// the endpoint is missing and the whole feature stays hidden.

let inboxItems = [];
let inboxAvailable = false;
const INBOX_POLL_MS = 4000;
const inboxSeen = new Set((() => {
  try { return JSON.parse(localStorage.getItem('bra_inbox_seen') || '[]'); } catch { return []; }
})());

function saveInboxSeen() {
  try { localStorage.setItem('bra_inbox_seen', JSON.stringify([...inboxSeen].slice(-200))); } catch {}
}

async function pollInbox() {
  if (location.protocol === 'file:') return;
  let data;
  try {
    const r = await fetch('/api/inbox', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    data = await r.json();
  } catch {
    if (inboxAvailable) { inboxAvailable = false; renderInboxBadge(); }
    return;
  }
  inboxAvailable = true;
  const items = Array.isArray(data.items) ? data.items : [];
  const fresh = items.filter(i => !inboxSeen.has(i.id));
  const changed = JSON.stringify(items.map(i => i.id)) !== JSON.stringify(inboxItems.map(i => i.id));
  inboxItems = items;
  if (changed) {
    renderInboxBadge();
    const page = document.getElementById('page-inbox');
    if (page && page.classList.contains('active')) renderInbox();
  }
  if (fresh.length) {
    fresh.forEach(i => inboxSeen.add(i.id));
    saveInboxSeen();
    notifyInbox(fresh);
  }
}

function notifyInbox(fresh) {
  const n = fresh.length;
  const msg = n === 1 ? `📥 New bug from Playwright Runner: ${fresh[0].title}` : `📥 ${n} new bugs from Playwright Runner`;
  toast(msg);
  if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
    try {
      const note = new Notification('Bug Report Agent — Inbox', { body: msg.replace(/^📥 /, ''), tag: 'bra-inbox' });
      note.onclick = () => { window.focus(); showPage('inbox'); note.close(); };
    } catch {}
  }
}

function renderInboxBadge() {
  const nav = document.getElementById('nav-inbox');
  const badge = document.getElementById('inboxBadge');
  const banner = document.getElementById('inboxBanner');
  const n = inboxItems.length;
  if (nav) nav.style.display = inboxAvailable ? '' : 'none';
  if (badge) { badge.textContent = n; badge.style.display = n ? '' : 'none'; }
  if (banner) {
    banner.style.display = n ? '' : 'none';
    const lbl = document.getElementById('inboxBannerLbl');
    if (lbl) lbl.textContent = n === 1 ? `1 bug from Playwright Runner is waiting: ${inboxItems[0].title}` : `${n} bugs from Playwright Runner are waiting`;
  }
  document.title = (n ? `(${n}) ` : '') + 'Bug Report Agent';
}

function renderInbox() {
  const list = document.getElementById('inboxList');
  if (!list) return;
  const perm = document.getElementById('inboxNotifyBtn');
  if (perm) perm.style.display = 'Notification' in window && Notification.permission === 'default' ? '' : 'none';
  if (!inboxItems.length) {
    list.innerHTML = '<div class="inbox-empty">No new bugs. Approved bugs from Playwright Runner appear here automatically.</div>';
    return;
  }
  list.innerHTML = inboxItems.map(it => {
    const img = it.files.find(f => /^image\//.test(f.type));
    const vids = it.files.filter(f => /^video\//.test(f.type)).length;
    const when = it.createdAt ? new Date(it.createdAt).toLocaleString() : '';
    return `<div class="inbox-item">
      ${img ? `<img class="inbox-thumb" src="${esc(img.url)}" alt="">` : '<div class="inbox-thumb inbox-thumb-empty">🐞</div>'}
      <div class="inbox-info">
        <div class="inbox-title">${esc(it.title)}</div>
        <div class="inbox-meta">${esc([it.severity, it.caseId && `${it.caseId} · ${it.caseTitle}`, when].filter(Boolean).join(' · '))}</div>
        <div class="inbox-meta">📎 ${it.files.length} file${it.files.length === 1 ? '' : 's'}${vids ? ` (incl. ${vids} recording${vids === 1 ? '' : 's'})` : ''}</div>
        <details class="inbox-text"><summary>Description from the runner</summary><pre>${esc(it.text)}</pre></details>
      </div>
      <div class="inbox-actions">
        <button class="btn btn-accent btn-sm" onclick="loadInboxItem('${esc(it.id)}')">↓ Load into report</button>
        <button class="btn btn-ghost btn-sm" onclick="dismissInboxItem('${esc(it.id)}')">✕ Dismiss</button>
      </div>
    </div>`;
  }).join('');
}

// ── linked work items of the loaded bug ───────────────────────────────────
// bug.json may carry `linkedWorkItems` (same shape as in Setup): the ticket
// the bug was found in. They belong to the description in #tin, so they go
// onto the report generated from it and are dropped once #tin is emptied or
// another bug is loaded — never into the project defaults.
let inboxLinks = [];

async function fetchInboxLinks(id) {
  try {
    const r = await fetch(`/inbox/${encodeURIComponent(id)}/bug.json`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return normalizeLinkedWorkItems((await r.json()).linkedWorkItems);
  } catch (e) {
    toast(`⚠ Could not read the linked work items: ${e.message}`);
    return [];
  }
}

function clearInboxLinks() { inboxLinks = []; }

// Called by generate(): the bug's own links first, then the Setup defaults
// that do not repeat them.
function applyInboxLinks(report) {
  if (!inboxLinks.length) return;
  const own = new Set(inboxLinks.map(l => l.key));
  const rest = (report.linkedWorkItems || []).filter(l => !l.key || !own.has(l.key));
  report.linkedWorkItems = [...inboxLinks.map(l => ({ ...l })), ...rest];
}

async function loadInboxItem(id) {
  const it = inboxItems.find(i => i.id === id);
  if (!it) return;
  const tin = document.getElementById('tin');
  if (tin && tin.value.trim() && !confirm('Replace the current description and attachments with this bug?')) return;

  showPage('report');
  showReportSubTab('single');
  if (typeof compositeMode !== 'undefined' && compositeMode) setCompositeMode(false);
  if (tin) tin.value = it.text;
  if (typeof clearAttachments === 'function') clearAttachments();
  clearInboxLinks();
  // Read before markInboxDone(): that moves the folder to inbox/_done.
  inboxLinks = await fetchInboxLinks(id);

  const files = [];
  for (const f of it.files) {
    try {
      const r = await fetch(f.url, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      files.push(new File([blob], f.name, { type: f.type || blob.type }));
    } catch (e) {
      toast(`⚠ Could not load ${f.name}: ${e.message}`);
    }
  }
  if (files.length && typeof addAttachmentFiles === 'function') addAttachmentFiles(files);

  await markInboxDone(id);
  const linked = inboxLinks.map(l => `${l.relation} ${l.key}`).join(', ');
  toast(`📥 Loaded${linked ? ` · 🔗 ${linked}` : ''} — review it and press Generate bug report`);
  const gen = document.getElementById('genBtn');
  if (gen) {
    gen.scrollIntoView({ behavior: 'smooth', block: 'center' });
    gen.classList.add('inbox-flash');
    setTimeout(() => gen.classList.remove('inbox-flash'), 2400);
  }
}

async function dismissInboxItem(id) {
  if (!confirm('Dismiss this bug? It is moved to inbox/_done and will not be loaded.')) return;
  await markInboxDone(id);
}

async function markInboxDone(id) {
  try { await fetch(`/api/inbox/${encodeURIComponent(id)}/done`, { method: 'POST' }); } catch {}
  inboxItems = inboxItems.filter(i => i.id !== id);
  renderInboxBadge();
  renderInbox();
}

function enableInboxNotifications() {
  if (!('Notification' in window)) return;
  Notification.requestPermission().then(() => renderInbox());
}

function initInbox() {
  const tin = document.getElementById('tin');
  if (tin) tin.addEventListener('input', () => { if (!tin.value.trim()) clearInboxLinks(); });
  if (location.protocol === 'file:') return;
  pollInbox();
  setInterval(pollInbox, INBOX_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollInbox(); });
}
