const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let state = null;
let editing = null; // rule being edited (or defaults for a new one)

async function api(method, url, body) {
  // location.origin never contains user:pass, so this works even if the page was opened as http://user:pass@host
  const res = await fetch(new URL(url, location.origin), {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    location.href = '/login';
    throw new Error('Login required');
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// ── Render ──

async function refresh() {
  state = await api('GET', '/api/state');
  renderHeader();
  renderConnect();
  renderStats();
  renderRules();
  renderLog();
}

const label = (a) => (a.mode === 'fbpage' ? `${a.username} · Facebook` : `@${a.username}`);
const accName = (id) => {
  const a = state.accounts.find((x) => x.id === id);
  return a ? label(a) : '⚠ compte ma connectach';
};

function renderHeader() {
  const accs = state.accounts;
  $('#account').innerHTML =
    (state.dryRun ? '<span class="badge">DRY RUN</span>' : '') +
    (accs.length
      ? `Connected: ${accs.map((a) => `<b>${esc(label(a))}</b>`).join(', ')}`
      : '<span style="color:var(--err)">Ma connectach</span>');

  let banner = '';
  if (!accs.length) {
    banner = 'Zid compte Instagram b access token dyal Meta f section <b>Connexion Meta</b> lte7t.';
  } else if (!state.rules.length) {
    banner = 'Connected ✅ Daba dir awel automation b "+ Automation jdida".';
  }
  $('#banner').innerHTML = banner ? `<div class="banner">${banner}</div>` : '';
}

function renderConnect() {
  $('#webhook-url').textContent = state.webhookUrl;
  $('#verify-token').textContent = state.verifyToken || '(VERIFY_TOKEN khawi f .env)';
  $('#accounts-list').innerHTML = state.accounts.length
    ? state.accounts
        .map((a) => {
          const n = state.rules.filter((r) => r.accountId === a.id).length;
          return `<div class="account-row" data-acc="${esc(a.id)}">
            <div class="grow"><b>${esc(label(a))}</b><small>${a.mode === 'fbpage' ? 'Page Facebook (Messenger)' : 'Instagram'} · ${n} automation${n === 1 ? '' : 's'}</small></div>
            <button type="button" class="btn small ghost danger" data-act="remove-acc">7iyed</button>
          </div>`;
        })
        .join('')
    : '<div class="empty" style="padding:12px">Ma kayn 7tta compte.</div>';
  const ok = state.accounts.length && state.hasAppSecret;
  $('#connect-status').innerHTML = ok
    ? `<span class="ok-pill">✓ ${state.accounts.length} compte${state.accounts.length > 1 ? 's' : ''}</span>`
    : `<span class="bad-pill">${!state.accounts.length ? 'Token khass' : 'App secret khass'}</span>`;
  if (!ok && !$('#connect').dataset.touched) $('#connect').open = true;
}

$('#accounts-list').addEventListener('click', async (e) => {
  if (e.target.dataset.act !== 'remove-acc') return;
  const id = e.target.closest('[data-acc]').dataset.acc;
  if (!confirm(`T7iyed ${accName(id)}? Automations dyalo ghaywe9fo.`)) return;
  await api('DELETE', `/api/accounts/${id}`);
  refresh();
});

$('#account-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Kan-connecta…';
  try {
    const { accounts } = await api('POST', '/api/accounts', { token: f.token.value });
    f.reset();
    await refresh();
    alert(`Connected ✅ ${accounts.map(label).join(', ')}`);
  } catch (err) {
    alert(`Error: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Zid compte';
  }
});

$('#connect').addEventListener('toggle', () => ($('#connect').dataset.touched = '1'));

$('#connect').addEventListener('click', async (e) => {
  const id = e.target.dataset.copy;
  if (!id) return;
  await navigator.clipboard.writeText($(`#${id}`).textContent);
  e.target.textContent = 'Copié ✓';
  setTimeout(() => (e.target.textContent = 'Copier'), 1500);
});

$('#settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Kan-connecta…';
  try {
    await api('POST', '/api/settings', { appSecret: f.appSecret.value });
    f.reset();
    await refresh();
  } catch (err) {
    alert(`Error: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Enregistrer secret';
  }
});

function renderStats() {
  const s = state.stats;
  $('#s-comments').textContent = s.comments;
  $('#s-dms').textContent = s.dmsOpened;
  $('#s-gate').textContent = s.notFollowing;
  $('#s-links').textContent = s.linksSent;
}

function renderRules() {
  if (!state.rules.length) {
    $('#rules').innerHTML = '<div class="empty">Ma kayna 7tta automation ba9i.</div>';
    return;
  }
  $('#rules').innerHTML = state.rules
    .map((r) => {
      const thumb = r.mediaThumb
        ? `<img class="thumb" src="${esc(r.mediaThumb)}" alt="" />`
        : `<div class="thumb">${r.mediaId ? 'Post' : 'Kol l-posts'}</div>`;
      const kws = r.keywords.length ? r.keywords.map((k) => `<span class="chip">${esc(k)}</span>`).join('') : '<span class="chip">ay comment</span>';
      return `
      <div class="rule ${r.enabled ? '' : 'off'}" data-id="${r.id}">
        ${thumb}
        <div>
          <div class="rule-name">${esc(r.name)}</div>
          <div class="rule-meta"><span class="chip acc">${esc(accName(r.accountId))}</span>${kws}${r.requireFollow ? '<span class="chip">🔒 follow gate</span>' : ''}${r.dmTrigger ? '<span class="chip">DM</span>' : ''}</div>
          <div class="rule-meta">→ ${esc(r.linkUrl)}</div>
        </div>
        <div class="rule-actions">
          <label class="switch" title="On/Off"><input type="checkbox" data-act="toggle" ${r.enabled ? 'checked' : ''} /><span></span></label>
          <button class="btn small" data-act="edit">Modifier</button>
          <button class="btn small ghost danger" data-act="delete">Supprimer</button>
        </div>
      </div>`;
    })
    .join('');
}

function renderLog() {
  const items = state.log.slice(0, 60);
  $('#log').innerHTML = items.length
    ? items
        .map((l) => {
          const t = new Date(l.at);
          return `<li class="t-${esc(l.type)}"><time>${t.toLocaleDateString()} ${t.toLocaleTimeString()}</time><span>${esc(l.text)}</span></li>`;
        })
        .join('')
    : '<li><span style="color:var(--muted)">Walo ba9i.</span></li>';
}

// ── Rule list actions ──

$('#rules').addEventListener('click', async (e) => {
  const act = e.target.dataset.act;
  const id = e.target.closest('.rule')?.dataset.id;
  if (!act || !id || act === 'toggle') return;
  const rule = state.rules.find((r) => r.id === id);
  if (act === 'edit') openEditor(rule);
  if (act === 'delete' && confirm(`Tmse7 "${rule.name}"?`)) {
    await api('DELETE', `/api/rules/${id}`);
    refresh();
  }
});

$('#rules').addEventListener('change', async (e) => {
  if (e.target.dataset.act !== 'toggle') return;
  const id = e.target.closest('.rule').dataset.id;
  await api('PUT', `/api/rules/${id}`, { enabled: e.target.checked });
  refresh();
});

// ── Editor ──

const form = $('#rule-form');

function openEditor(rule) {
  editing = rule ? { ...rule } : { ...state.ruleDefaults, accountId: state.accounts[0]?.id || '' };
  $('#editor-title').textContent = rule ? 'Modifier automation' : 'Automation jdida';
  $('#account-select').innerHTML = state.accounts
    .map((a) => `<option value="${esc(a.id)}">${esc(label(a))}</option>`)
    .join('');
  for (const el of form.elements) {
    if (!el.name) continue;
    const v = editing[el.name];
    if (el.type === 'checkbox') el.checked = Boolean(v);
    else if (el.name === 'keywords') el.value = (v || []).join(', ');
    else if (el.name === 'publicReplies') el.value = (v || []).join('\n');
    else el.value = v ?? '';
  }
  setPost(editing.mediaId, editing.mediaThumb, editing.mediaCaption);
  syncGate();
  renderPreview();
  $('#editor').showModal();
}

function readForm() {
  const data = { ...editing };
  for (const el of form.elements) {
    if (!el.name) continue;
    data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return data;
}

function setPost(id, thumb, caption) {
  editing.mediaId = id || '';
  editing.mediaThumb = thumb || '';
  editing.mediaCaption = caption || '';
  $('#post-thumb').src = editing.mediaThumb;
  $('#post-label').textContent = editing.mediaId ? editing.mediaCaption || `Post ${editing.mediaId}` : 'Kol l-posts (ay post / reel)';
}

function syncGate() {
  $('#gate-fields').style.display = form.elements.requireFollow.checked ? '' : 'none';
}

form.addEventListener('input', () => {
  syncGate();
  renderPreview();
});

// A post belongs to one account: switching account resets the chosen post.
$('#account-select').addEventListener('change', (e) => {
  editing.accountId = e.target.value;
  setPost('');
});

$('#cancel').addEventListener('click', () => $('#editor').close());

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = readForm();
  try {
    if (editing.id) await api('PUT', `/api/rules/${editing.id}`, data);
    else await api('POST', '/api/rules', data);
    $('#editor').close();
    refresh();
  } catch (err) {
    alert(`Error: ${err.message}`);
  }
});

$('#all-posts').addEventListener('click', () => {
  setPost('');
  renderPreview();
});

// ── Post picker ──

$('#pick-post').addEventListener('click', async () => {
  $('#media').innerHTML = '<p style="color:var(--muted)">Kan-chargi l-posts…</p>';
  $('#picker').showModal();
  try {
    const items = await api('GET', `/api/media?account=${encodeURIComponent(form.elements.accountId.value)}`);
    $('#media').innerHTML = items.length
      ? items
          .map((m) => {
            const src = m.thumbnail_url || m.media_url || '';
            return `<button type="button" data-id="${esc(m.id)}" data-src="${esc(src)}" data-caption="${esc((m.caption || '').slice(0, 80))}" title="${esc(m.caption || '')}"><img src="${esc(src)}" alt="" loading="lazy" /></button>`;
          })
          .join('')
      : '<p>Ma l9it 7tta post.</p>';
  } catch (err) {
    $('#media').innerHTML = `<p style="color:var(--err)">${esc(err.message)}</p>`;
  }
});

$('#media').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setPost(b.dataset.id, b.dataset.src, b.dataset.caption);
  $('#picker').close();
  renderPreview();
});

$('#close-picker').addEventListener('click', () => $('#picker').close());

// ── Live preview of the conversation ──

function renderPreview() {
  const r = readForm();
  const fill = (t) => String(t || '').replaceAll('{username}', 'sara.m');
  const kw = String(r.keywords).split(',')[0]?.trim() || 'wow 😍';
  const firstReply = String(r.publicReplies).split('\n').find((s) => s.trim());
  const bot = (text, buttons = []) =>
    `<div class="msg bot">${esc(fill(text))}${buttons.length ? `<div class="btns">${buttons.map((b) => `<span>${esc(b)}</span>`).join('')}</div>` : ''}</div>`;
  const user = (text) => `<div class="msg user">${esc(text)}</div>`;
  const note = (text) => `<div class="note">${esc(text)}</div>`;

  let html = `<div class="comment-card"><b>sara.m</b> ${esc(kw)}${firstReply ? `<div class="reply"><b>Nta</b> ${esc(fill(firstReply))}</div>` : ''}</div>`;
  html += note('— f DM —');
  if (r.requireFollow) {
    html += bot(r.openingMessage, [r.buttonText]);
    html += user(r.buttonText);
    html += note('ila ma dayrch follow');
    html += bot(r.notFollowingMessage, [r.followedButtonText]);
    html += user(r.followedButtonText);
    html += note('dar follow ✅');
    html += bot(r.linkMessage, [r.linkButtonText]);
  } else {
    html += bot(r.openingMessage, [r.linkButtonText]);
  }
  $('#chat').innerHTML = html;
}

$('#new-rule').addEventListener('click', () => openEditor(null));

refresh();
setInterval(() => {
  if (!$('#editor').open && !$('#picker').open) refresh().catch(() => {});
}, 8000);
