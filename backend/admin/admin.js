// Hello Music release admin. Holds no secret: the password is typed here,
// kept in sessionStorage for this tab only, and sent as a Bearer token.
// Release text is always written with textContent, never as HTML.
'use strict';

const KEY = 'hm-admin-token';
const $ = (id) => document.getElementById(id);
let editing = null; // id of the release being edited, or null for a new one
let releases = [];

function token() { return sessionStorage.getItem(KEY) || ''; }

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 3200);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const c of children) if (c != null) node.append(c);
  return node;
}

function showLogin(message = '') {
  $('app').hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = message;
  $('token').focus();
}

async function load() {
  try {
    const data = await api('/api/admin/releases');
    releases = data.releases;
    $('login').hidden = true;
    $('app').hidden = false;
    renderActive(data.active, data.listening || {});
    renderList();
  } catch (err) {
    if (err.status === 401 || err.status === 429) {
      sessionStorage.removeItem(KEY);
      showLogin(err.message);
    } else {
      showLogin(err.message);
    }
  }
}

function renderActive(active, listening) {
  const box = $('active');
  box.replaceChildren();
  for (const platform of ['android', 'web']) {
    const st = active[platform] || {};
    const r = st.latest;
    box.append(
      el('div', {},
        el('div', { className: 'label', textContent: `${platform === 'android' ? 'Android' : 'Web'} · live now` }),
        el('div', { className: 'ver', textContent: r ? `v${r.version}` : 'None published' }),
        el('div', { className: 'muted', textContent: r ? r.title : 'Apps see no update.' }),
        st.requiredVersion ? el('div', { className: 'muted', textContent: `Required: v${st.requiredVersion} or newer` }) : null,
        el('div', { className: 'muted', textContent: `${listening[platform] || 0} app(s) connected live` }),
      ),
    );
  }
  const total = Object.values(listening).reduce((a, b) => a + b, 0);
  $('listening').textContent = `${total} connected`;
}

function renderList() {
  const list = $('list');
  list.replaceChildren();
  if (!releases.length) {
    list.append(el('p', { className: 'muted', textContent: 'No releases yet. Write one above and press Publish update.' }));
    return;
  }
  for (const r of releases) {
    const title = el('h3', { textContent: `${r.platform === 'android' ? 'Android' : 'Web'} v${r.version} · ${r.title}` });
    title.append(el('span', { className: `pill ${r.published ? 'live' : 'draft'}`, textContent: r.published ? 'Published' : 'Draft' }));
    if (r.mandatory) title.append(el('span', { className: 'pill mandatory', textContent: 'Mandatory' }));
    const info = el('div', {}, title);
    if (r.description) info.append(el('div', { className: 'muted', textContent: r.description }));
    if (r.features?.length) info.append(el('ul', {}, ...r.features.map((f) => el('li', { textContent: f }))));
    const when = r.publishedAt ? `Published ${new Date(r.publishedAt).toLocaleString()}` : `Created ${new Date(r.createdAt).toLocaleString()}`;
    info.append(el('div', { className: 'muted', textContent: when }));

    const buttons = el('div', { className: 'buttons' },
      el('button', { className: 'ghost', type: 'button', textContent: 'Edit', onclick: () => startEdit(r) }),
      el('button', {
        className: r.published ? 'ghost' : 'primary', type: 'button',
        textContent: r.published ? 'Unpublish' : 'Publish',
        onclick: () => act(`/api/admin/releases/${encodeURIComponent(r.id)}/${r.published ? 'unpublish' : 'publish'}`,
          r.published ? `v${r.version} unpublished` : `v${r.version} is live: connected apps are being notified`),
      }),
      el('button', {
        className: 'danger', type: 'button', textContent: 'Delete',
        onclick: () => {
          if (confirm(`Delete ${r.platform} v${r.version}? This cannot be undone.`)) {
            act(`/api/admin/releases/${encodeURIComponent(r.id)}/delete`, `v${r.version} deleted`);
          }
        },
      }),
    );
    list.append(el('div', { className: 'release' }, info, buttons));
  }
}

async function act(path, done) {
  try {
    await api(path, { method: 'POST' });
    toast(done);
    await load();
  } catch (err) {
    toast(err.message);
  }
}

function syncPlatformFields() {
  $('android-fields').hidden = $('platform').value !== 'android';
  $('web-hint').hidden = $('platform').value !== 'web';
}

function formInput() {
  const num = (id) => (Number.parseInt($(id).value, 10) || 0);
  return {
    platform: $('platform').value,
    version: $('version').value.trim(),
    title: $('title').value.trim(),
    description: $('description').value.trim(),
    features: $('features').value.split('\n').map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean),
    mandatory: $('mandatory').checked,
    downloadUrl: $('downloadUrl').value.trim(),
    sha256: $('sha256').value.trim(),
    size: num('size'),
    versionCode: num('versionCode'),
  };
}

function startEdit(r) {
  editing = r.id;
  $('form-title').textContent = `Edit ${r.platform} v${r.version}`;
  $('platform').value = r.platform;
  $('version').value = r.version;
  $('platform').disabled = $('version').disabled = true;
  $('title').value = r.title;
  $('description').value = r.description || '';
  $('features').value = (r.features || []).join('\n');
  $('mandatory').checked = r.mandatory;
  $('downloadUrl').value = r.downloadUrl || '';
  $('sha256').value = r.sha256 || '';
  $('size').value = r.size || '';
  $('versionCode').value = r.versionCode || '';
  $('save-draft').textContent = 'Save changes';
  $('publish').hidden = r.published;
  $('cancel-edit').hidden = false;
  syncPlatformFields();
  $('release-form').scrollIntoView({ behavior: 'smooth' });
}

function resetForm() {
  editing = null;
  $('release-form').reset();
  $('platform').disabled = $('version').disabled = false;
  $('form-title').textContent = 'New release';
  $('save-draft').textContent = 'Save draft';
  $('publish').hidden = false;
  $('cancel-edit').hidden = true;
  $('form-error').textContent = '';
  syncPlatformFields();
}

async function submitRelease(event) {
  event.preventDefault();
  const publish = event.submitter?.value === 'publish';
  const input = formInput();
  $('form-error').textContent = '';
  const buttons = [$('save-draft'), $('publish')];
  buttons.forEach((b) => (b.disabled = true));
  try {
    if (editing) {
      const saved = await api(`/api/admin/releases/${encodeURIComponent(editing)}`, { method: 'POST', body: input });
      if (publish && !saved.published) await api(`/api/admin/releases/${encodeURIComponent(editing)}/publish`, { method: 'POST' });
      toast(publish ? `v${saved.version} is live: connected apps are being notified` : `v${saved.version} saved`);
    } else {
      const saved = await api('/api/admin/releases', { method: 'POST', body: { ...input, publish } });
      toast(publish ? `v${saved.version} is live: connected apps are being notified` : `Draft v${saved.version} saved`);
    }
    resetForm();
    await load();
  } catch (err) {
    $('form-error').textContent = err.message;
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

$('login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  sessionStorage.setItem(KEY, $('token').value);
  $('token').value = '';
  load();
});
$('signout').addEventListener('click', () => { sessionStorage.removeItem(KEY); showLogin(); });
$('refresh').addEventListener('click', load);
$('cancel-edit').addEventListener('click', resetForm);
$('platform').addEventListener('change', syncPlatformFields);
$('release-form').addEventListener('submit', submitRelease);
syncPlatformFields();
if (token()) load(); else showLogin();
