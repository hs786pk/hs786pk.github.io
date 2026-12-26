if (window.top !== window.self) { document.documentElement.remove(); throw new Error('Framed'); }
const $ = id => document.getElementById(id);
const KEYS = ['YT_REFRESH_TOKEN', 'YT_REFRESH_TOKEN_2', 'YT_REFRESH_TOKEN_3'];
let cfg = {}, timer;
const seen = new Set();
const jobLinks = {};
let vault = null, key, salt;
try { vault = JSON.parse(localStorage.getItem('uploader-vault')); } catch (e) {}

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const raw = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));
async function makeKey(secret) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256'}, base, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}

function say(text, cls = '') { $('msg').textContent = text; $('msg').className = cls; }
async function persist() {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, new TextEncoder().encode(JSON.stringify(cfg)));
  vault = {salt: b64(salt), iv: b64(iv), data: b64(data)};
  try { localStorage.setItem('uploader-vault', JSON.stringify(vault)); } catch (e) {}
}

function draw() {
  $('repo').value = cfg.repo || $('repo').value;
  $('token').value = '';
  $('token').placeholder = cfg.token ? 'Saved. Paste only to replace it.' : 'github_pat_...';
  $('channels').replaceChildren(...KEYS.map((key, i) => {
    const name = (cfg.names || [])[i] || 'Channel ' + (i + 1);
    $('n' + i).value = name;
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), {type: 'radio', name: 'ch', value: key, checked: i === 0});
    const span = document.createElement('span');
    span.textContent = name;
    label.append(input, span);
    return label;
  }));
}

async function api(path, options = {}) {
  if (!cfg.token) { $('setup').open = true; throw new Error('Add your GitHub token in Settings, then save.'); }
  const url = `https://api.github.com/repos/${cfg.repo}/actions/workflows/rutube-to-youtube.yml/${path}`;
  const res = await fetch(url, {...options, cache: 'no-cache', headers: {Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json'}});
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`GitHub said ${res.status}: ${data.message || 'request failed'}`);
  }
  return res;
}

async function progressOf(run) {
  const res = await fetch(`https://api.github.com/repos/${cfg.repo}/commits/${run.head_sha}/statuses?per_page=20`, {cache: 'no-cache', headers: {Authorization: 'Bearer ' + cfg.token}});
  if (!res.ok) return {text: 'To see progress, give the token “Commit statuses: Read-only”.'};
  const found = (await res.json()).find(s => s.context === 'progress/' + run.id);
  if (!found) return {text: 'Getting ready…'};
  return {text: found.description, value: Number((found.description.match(/(\d+)%/) || [])[1])};
}

async function load() {
  clearTimeout(timer);
  try {
    const data = await (await api('runs?per_page=5')).json();
    $('runs').replaceChildren(...await Promise.all(data.workflow_runs.map(async run => {
      const li = document.createElement('li');
      const link = Object.assign(document.createElement('a'), {href: run.html_url, target: '_blank', rel: 'noopener', textContent: `#${run.run_number} ${run.display_title}`});
      const state = document.createElement('span');
      const done = run.status === 'completed';
      state.textContent = !done ? 'Working' : run.conclusion === 'success' ? 'Done' : run.conclusion === 'cancelled' ? 'Cancelled' : 'Failed';
      state.className = run.conclusion === 'success' ? 'ok' : run.conclusion === 'failure' ? 'bad' : '';
      if (!done) state.className = 'work';
      if (!seen.has(run.id)) { li.className = 'new'; seen.add(run.id); }
      li.append(link, state);
      if (!done) {
        const info = await progressOf(run);
        const bar = Object.assign(document.createElement('progress'), {max: 100});
        if (info.value >= 0) bar.value = info.value;
        li.append(bar, Object.assign(document.createElement('small'), {textContent: info.text}));
        if (!jobLinks[run.id]) {
          const res = await fetch(`https://api.github.com/repos/${cfg.repo}/actions/runs/${run.id}/jobs`, {headers: {Authorization: 'Bearer ' + cfg.token}});
          if (res.ok) jobLinks[run.id] = (await res.json()).jobs[0]?.html_url;
        }
        if (jobLinks[run.id]) li.append(Object.assign(document.createElement('a'), {href: jobLinks[run.id], target: '_blank', rel: 'noopener', className: 'btn', textContent: 'Watch live log'}));
      }
      return li;
    })));
    const busy = data.workflow_runs.some(r => r.status !== 'completed');
    document.body.classList.toggle('busy', busy);
    if (busy) timer = setTimeout(load, 5000);
  } catch (e) { say(e.message, 'bad'); }
}

$('go').onclick = async () => {
  const urls = $('urls').value.trim().split(/\s+/).filter(Boolean);
  if (!urls.length || !urls.every(u => u.startsWith('https://rutube.ru/'))) return say('Paste links that start with https://rutube.ru/', 'bad');
  $('go').disabled = true;
  $('go').classList.add('loading');
  try {
    await api('dispatches', {method: 'POST', body: JSON.stringify({ref: 'main', inputs: {
      urls: urls.join(' '),
      channel: document.querySelector('[name=ch]:checked').value,
      made_for_kids: String($('kids').checked)
    }})});
    $('urls').value = '';
    $('urls').oninput();
    document.body.classList.add('busy');
    say('Upload started. It can take a few minutes.', 'ok');
    timer = setTimeout(load, 5000);
  } catch (e) { say(e.message, 'bad'); }
  $('go').disabled = false;
  $('go').classList.remove('loading');
};
$('save').onclick = async () => {
  const token = $('token').value.trim() || cfg.token;
  const repo = $('repo').value.trim();
  if (token && !token.startsWith('github_pat_')) return say('Use a fine-grained token (starts with github_pat_).', 'bad');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return say('Repository must look like name/repo.', 'bad');
  cfg = {repo, token, names: [0, 1, 2].map(i => $('n' + i).value.trim())};
  await persist(); draw(); say('Settings saved.', 'ok'); load();
};
$('forget').onclick = async () => { delete cfg.token; await persist(); clearTimeout(timer); $('runs').replaceChildren(); draw(); say('Token removed.'); };
$('refresh').onclick = load;
$('urls').oninput = () => {
  const n = $('urls').value.trim().split(/\s+/).filter(Boolean).length;
  $('count').textContent = n ? n + (n === 1 ? ' link ready' : ' links ready') : 'No links yet';
};
$('hint').textContent = vault ? 'Log in to continue.' : 'First time here: choose a username and a password of at least 8 characters.';
$('enter').textContent = vault ? 'Log in' : 'Create login';
$('reset').hidden = !vault;

$('enter').onclick = async () => {
  const user = $('user').value.trim(), pass = $('pass').value;
  if (!user || (!vault && pass.length < 8)) { $('err').textContent = 'Enter a username and a password of at least 8 characters.'; return; }
  $('enter').disabled = true;
  $('enter').classList.add('loading');
  try {
    salt = vault ? raw(vault.salt) : crypto.getRandomValues(new Uint8Array(16));
    key = await makeKey(user + '\n' + pass);
    if (vault) {
      const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: raw(vault.iv)}, key, raw(vault.data));
      cfg = JSON.parse(new TextDecoder().decode(plain));
    } else {
      try { cfg = JSON.parse(localStorage.getItem('uploader') || '{}'); } catch (e) {}
      await persist();
    }
    try { localStorage.removeItem('uploader'); } catch (e) {}
    $('pass').value = '';
    $('login').hidden = true;
    $('app').hidden = false;
    draw();
    if (cfg.token) load(); else $('setup').open = true;
  } catch (e) {
    $('err').textContent = 'Wrong username or password.';
    $('login').classList.remove('shake'); $('login').offsetWidth; $('login').classList.add('shake');
  }
  $('enter').disabled = false;
  $('enter').classList.remove('loading');
};
$('pass').onkeydown = e => { if (e.key === 'Enter') $('enter').click(); };
$('logout').onclick = () => location.reload();
$('reset').onclick = () => {
  if ($('reset').dataset.sure) { try { localStorage.removeItem('uploader-vault'); } catch (e) {} location.reload(); return; }
  $('reset').dataset.sure = '1';
  $('reset').textContent = 'Tap again to erase the saved token';
};

$('show').onchange = () => { $('pass').type = $('show').checked ? 'text' : 'password'; };
document.querySelector('.track').onclick = () => {
  const s = document.querySelector('.track s');
  s.style.animation = 'none'; s.offsetWidth; s.style.animation = '';
};
// Log out after 5 minutes without activity
let last = Date.now();
['pointerdown', 'keydown', 'input'].forEach(e => addEventListener(e, () => { last = Date.now(); }));
const lock = () => { if (!$('app').hidden && Date.now() - last > 300000 && (document.hidden || !document.body.classList.contains('busy'))) location.reload(); };
setInterval(lock, 15000);
addEventListener('visibilitychange', lock);

// Title and thumbnail preview for the first 3 links
const previews = new Map();
let typing, drawing = 0;

async function card(id) {
  const box = document.createElement('figure');
  try {
    const res = await fetch(`https://rutube.ru/api/video/${id}/?format=json`, {credentials: 'omit'});
    const video = await res.json();
    if (!res.ok || !video.thumbnail_url) throw new Error('No details');
    const src = video.thumbnail_url.replace(/^http:/, 'https:');
    const button = Object.assign(document.createElement('button'), {type: 'button', textContent: 'Download thumbnail'});
    button.onclick = async () => {
      try {
        const file = await fetch(src, {credentials: 'omit'});
        if (!file.ok) throw new Error('Failed');
        const href = URL.createObjectURL(await file.blob());
        Object.assign(document.createElement('a'), {href, download: id + '.jpg'}).click();
        setTimeout(() => URL.revokeObjectURL(href), 10000);
      } catch (e) {
        button.replaceWith(Object.assign(document.createElement('a'), {href: src, target: '_blank', rel: 'noopener', className: 'btn', textContent: 'Open image, then save it'}));
      }
    };
    box.append(Object.assign(document.createElement('img'), {src, alt: ''}), Object.assign(document.createElement('figcaption'), {textContent: video.title}), button);
  } catch (e) {
    // Rutube blocked the details request, so show its own player instead
    box.append(Object.assign(document.createElement('iframe'), {src: 'https://rutube.ru/play/embed/' + id, title: 'Video preview', loading: 'lazy'}),
      Object.assign(document.createElement('small'), {textContent: 'Thumbnail download isn’t available for this link.'}));
  }
  return box;
}

async function preview() {
  const turn = ++drawing;
  const ids = [...new Set([...$('urls').value.matchAll(/https:\/\/rutube\.ru\/(?:video|shorts)\/([0-9a-f]{32})/g)].map(m => m[1]))].slice(0, 3);
  const cards = await Promise.all(ids.map(id => previews.get(id) || previews.set(id, card(id)).get(id)));
  if (turn === drawing) $('preview').replaceChildren(...cards);
}

const countLinks = $('urls').oninput;
$('urls').oninput = () => {
  countLinks();
  clearTimeout(typing);
  typing = setTimeout(preview, 600);
};
