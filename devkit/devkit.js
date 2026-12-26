/* The hub kit's dev switch and review layer (hub kit, ADR-006). Load it last in any web page of an app:
 *   <script src="devkit/devkit.js" data-app="garde-manger" data-version="0.20.0"><\/script>
 *   (the closing tag is escaped in this comment so the file can be inlined into a one-file page, an artifact's)
 * - The use face is the default. The dev switch (bottom right) turns the dev face on: <html data-dev="on"> and a
 *   "hubkit:dev" event, so the app shows its dev panels ([data-dev-only] elements are hidden otherwise).
 * - The hub decides where the switch lives (machine file dev.switch): the hub's parameter =hub hides it in the app, the hub's parameter =on
 *   opens the app with the dev face on, the hub's parameter =apps shows it again. The choice is kept per browser.
 * - Review: pin any frame or object, comment it, then "Send to Claude" builds a review record. A click on a pinned
 *   element unpins it (one with a comment is focused instead), each pin of the list has a × that removes it, and an
 *   element is never pinned twice (kit 0.13.0). The app sends it with
 *   window.hubKit.sendReview(record) when it defines one (its backend drops it in the bucket's inbox); in a Claude
 *   artifact that declares the db capability, data-reviews="<collection>" on this script tag adds the record to that
 *   collection of the artifact's database (Claude reads it with the artifact's db tools); otherwise the record is
 *   copied to the clipboard and kept in this browser. Nothing is sent without the button.
 * - Day/night (ADR-008): a button beside the dev switch sets <html data-theme="light|dark"> and its color-scheme,
 *   and sends a "hubkit:theme" event. With no choice, the page follows the system (no data-theme). The hub passes the
 *   machine's ui.theme as ?hubtheme=light|dark (the default until the user chooses) and hides the button with
 *   ?hubthemetoggle=hide. The user's choice is kept per browser; window.hubKit.setTheme('auto') forgets it.
 *   Style the app with :root[data-theme=dark] (or light-dark() under color-scheme) so the button takes effect.
 * - Backlog (kit 0.13.0, ADR-032): on the dev face, a "Backlog" button opens the app's open items, what waits on
 *   the owner and its docs, read from the app's own server (GET /api/hub/dev, @hub/web-kit/dev/node: the brain's reads,
 *   on 127.0.0.1 only, never a write). data-backlog="<path>" on this script tag names another same-origin path,
 *   data-backlog="off" reads none; data-project names the brain project when it is not data-app. Without that
 *   route (a file, an artifact, another host), the panel says why and points to the hub page's dev face: a link when
 *   the hub passed its page as ?hubpage=http://127.0.0.1:<port>/ (kept per browser), else the command to open it.
 * - Layout (kit 0.17.0, ADR-049): on the dev face, a "Layout" button checks every view the app declares
 *   (window.hubKit.views: hashes or { id, label, show }; else data-views="#a #b" on this tag) for an element passing
 *   its parent's edge by more than 2 px while the parent does not scroll, a text passing its box, a control cut by a
 *   parent that clips, and the page scrolling sideways; it outlines each offender and lists it, copyable as text.
 *   window.hubKit.layoutScan(opts) (the view on screen, synchronous) and layoutScanAll(opts) (every view, async)
 *   return the same JSON ({ kind: 'hubkit.layout/v1', views, count, offenders }) for tests and sessions;
 *   layoutText(result) is its text. window.HubKit is the same object.
 */
(() => {
  const me = document.currentScript;
  const APP = (me && me.dataset.app) || document.title || 'app';
  const VERSION = (me && me.dataset.version) || '';
  const REVIEWS = (me && me.dataset.reviews) || '';
  const PROJECT = (me && me.dataset.project) || APP;
  // The backlog's route: a same-origin path only (never another host), or off.
  const logAttr = (me && me.dataset.backlog) || '/api/hub/dev';
  const BACKLOG = /^\/(?!\/)[A-Za-z0-9/_.-]*$/.test(logAttr) ? logAttr : null;
  // The artifact database's review collection (kit 0.4.0): null when the page is not an artifact with db.
  const artifactReviews = async () => {
    if (!REVIEWS || !window.claude || typeof window.claude.use !== 'function') return null;
    const db = await window.claude.use('db');
    return db ? db.collection(REVIEWS) : null;
  };
  const store = { get: k => { try { return localStorage.getItem('hubkit:' + k) } catch (_) { return null } },
                  set: (k, v) => { try { localStorage.setItem('hubkit:' + k, v) } catch (_) {} } };
  const param = new URLSearchParams(location.search).get('hub' + 'dev');
  if (param === 'hub' || param === 'apps') store.set('switch', param);
  if (param === 'on') store.set('dev', '1');
  const switchHere = store.get('switch') !== 'hub';
  let dev = store.get('dev') === '1';
  const qs = new URLSearchParams(location.search);
  const tParam = qs.get('hubtheme'), tgParam = qs.get('hubthemetoggle');
  if (tParam === 'light' || tParam === 'dark' || tParam === 'auto') store.set('theme-default', tParam);
  if (tgParam === 'show' || tgParam === 'hide') store.set('theme-toggle', tgParam);
  const themeHere = store.get('theme-toggle') !== 'hide';
  const hubPage = qs.get('hubpage');
  if (hubPage && /^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(hubPage)) store.set('hubpage', hubPage);
  const loopback = /^https?:$/.test(location.protocol) && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
  const dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let reviewing = false;
  const pins = [];

  const css = `
  [data-dev-only]{display:none!important}
  html[data-dev=on] [data-dev-only]{display:revert!important}
  .hk-bar{position:fixed;right:16px;bottom:16px;z-index:2147483000;display:flex;gap:8px;font:600 14px/1.2 system-ui,sans-serif}
  .hk-bar button{min-height:40px;padding:0 14px;border-radius:999px;border:2px solid #111;background:#fff;color:#111;cursor:pointer}
  .hk-bar button[aria-pressed=true]{background:#111;color:#fff}
  .hk-bar button:focus-visible{outline:3px solid #0a5cff;outline-offset:2px}
  .hk-hover{outline:2px dashed #0a5cff!important;outline-offset:2px!important;cursor:crosshair!important}
  .hk-pin{outline:3px solid #e6261f!important;outline-offset:2px!important}
  .hk-overflow{outline:3px dashed #d4009b!important;outline-offset:-1px!important}
  .hk-panel{position:fixed;right:16px;bottom:68px;z-index:2147483000;width:min(380px,calc(100vw - 32px));max-height:60vh;overflow:auto;background:#fff;color:#111;border:2px solid #111;border-radius:12px;padding:12px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.18)}
  .hk-panel h2{font-size:16px;margin:0 0 8px}
  .hk-panel ol{margin:0 0 10px;padding-left:20px}
  .hk-panel li{margin-bottom:8px}
  .hk-panel code{font-size:12px;overflow-wrap:anywhere;background:#f2f2f2;padding:0 4px;border-radius:4px}
  .hk-panel textarea{box-sizing:border-box;width:100%;min-height:52px;font:inherit;font-size:16px;margin-top:4px;border:1px solid #999;border-radius:6px;padding:6px}
  .hk-panel .hk-actions{display:flex;gap:8px;flex-wrap:wrap}
  .hk-panel .hk-actions button{min-height:40px;padding:0 12px;border-radius:8px;border:2px solid #111;background:#111;color:#fff;font:inherit;font-weight:600;cursor:pointer}
  .hk-panel .hk-actions button.hk-ghost{background:#fff;color:#111}
  .hk-msg{margin-top:8px;font-weight:600}
  .hk-panel h3{font-size:14px;margin:10px 0 4px}
  .hk-panel .hk-x{float:right;min-width:32px;min-height:32px;margin-left:6px;border:1px solid #999;border-radius:6px;background:#fff;color:#111;font:600 16px/1 system-ui,sans-serif;cursor:pointer}
  .hk-panel .hk-x:focus-visible{outline:3px solid #0a5cff;outline-offset:2px}
  .hk-panel .hk-meta{margin:0 0 6px;color:#555;font-size:13px}
  .hk-panel .hk-why{color:#555;font-size:13px}
  .hk-panel a{color:#0a4fd6}
  .hk-bar button.hk-theme{min-width:40px;padding:0 10px;font-size:17px;line-height:1}
  html[data-theme=dark] .hk-bar button{border-color:#eee;background:#111;color:#eee}
  html[data-theme=dark] .hk-bar button[aria-pressed=true]{background:#eee;color:#111}`;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  const bar = document.createElement('div'); bar.className = 'hk-bar';
  const bDev = button('Dev', () => setDev(!dev));
  const bRev = button('Review', () => setReview(!reviewing));
  const bLog = button('Backlog', () => setBacklog(logPanel.hidden));
  const bLay = button('Layout', () => setLayout(layPanel.hidden));
  bLay.title = 'Check the layout: what passes its box, in every view';
  const bTheme = button('', () => setTheme(resolved() === 'dark' ? 'light' : 'dark'));
  bTheme.className = 'hk-theme'; bTheme.hidden = !themeHere;
  bar.append(bTheme, bLay, bLog, bRev, bDev);
  const panel = document.createElement('div'); panel.className = 'hk-panel'; panel.hidden = true;
  const logPanel = document.createElement('div'); logPanel.className = 'hk-panel hk-log'; logPanel.hidden = true;
  logPanel.setAttribute('role', 'region'); logPanel.setAttribute('aria-label', 'Backlog of ' + APP);
  const layPanel = document.createElement('div'); layPanel.className = 'hk-panel hk-layout'; layPanel.hidden = true;
  layPanel.setAttribute('role', 'region'); layPanel.setAttribute('aria-label', 'Layout of ' + APP);
  document.body.append(panel, logPanel, layPanel, bar);

  function button(label, onClick) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
    b.setAttribute('aria-pressed', 'false'); b.addEventListener('click', onClick); return b;
  }
  function setDev(on) {
    dev = on; store.set('dev', on ? '1' : '0');
    document.documentElement.dataset.dev = on ? 'on' : 'off';
    bDev.setAttribute('aria-pressed', String(on));
    bDev.hidden = !switchHere && !on;
    bRev.hidden = !on; if (!on) setReview(false);
    bLog.hidden = !on; if (!on) setBacklog(false);
    bLay.hidden = !on; if (!on) setLayout(false);
    bar.hidden = bDev.hidden && bTheme.hidden;
    document.dispatchEvent(new CustomEvent('hubkit:dev', { detail: { on } }));
  }
  // The theme: the user's choice, else the machine's default (?hubtheme), else the system.
  function chosen() { const t = store.get('theme') || store.get('theme-default'); return t === 'light' || t === 'dark' ? t : 'auto'; }
  function resolved() { const t = chosen(); return t !== 'auto' ? t : (dark && dark.matches ? 'dark' : 'light'); }
  function setTheme(t) {
    if (t === 'light' || t === 'dark') store.set('theme', t);
    else { try { localStorage.removeItem('hubkit:theme') } catch (_) {} }
    applyTheme();
  }
  function applyTheme() {
    const t = chosen(), r = resolved(), root = document.documentElement;
    if (t === 'auto') { delete root.dataset.theme; root.style.colorScheme = ''; }
    else { root.dataset.theme = t; root.style.colorScheme = t; }
    bTheme.textContent = r === 'dark' ? '☀' : '☾';
    const label = r === 'dark' ? 'Switch to day (light theme)' : 'Switch to night (dark theme)';
    bTheme.setAttribute('aria-label', label); bTheme.title = label;
    bTheme.setAttribute('aria-pressed', String(r === 'dark'));
    document.dispatchEvent(new CustomEvent('hubkit:theme', { detail: { theme: t, resolved: r } }));
  }
  if (dark && dark.addEventListener) dark.addEventListener('change', () => { if (chosen() === 'auto') applyTheme(); });
  function setReview(on) {
    reviewing = on; bRev.setAttribute('aria-pressed', String(on));
    if (on && !logPanel.hidden) setBacklog(false);
    if (on) setLayout(false);
    panel.hidden = (!on && pins.length === 0) || !logPanel.hidden || !layPanel.hidden; draw();
  }
  // The backlog panel: one read when it opens (the server keeps its answer a while), Refresh reads again.
  let logData = null, logSeq = 0;
  function setBacklog(on) {
    if (!on && logPanel.hidden) return;
    logPanel.hidden = !on; bLog.setAttribute('aria-pressed', String(on));
    if (on) { if (reviewing) setReview(false); setLayout(false); panel.hidden = true; loadBacklog(false); }
    else { panel.hidden = (!reviewing && pins.length === 0) || !layPanel.hidden; draw(); }
  }
  async function readBacklog(refresh) {
    if (!BACKLOG) return { ok: false, why: logAttr === 'off' ? 'this page reads no backlog (data-backlog="off")' : 'data-backlog is not a path of this page\'s own server' };
    if (!loopback) return { ok: false, why: 'the backlog is read from the app\'s own server on this PC (127.0.0.1); this page is not served by it' };
    let r = null, j = null;
    try { r = await fetch(BACKLOG + (refresh ? '?refresh=1' : ''), { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } }); } catch (_) { r = null; }
    if (!r) return { ok: false, why: 'the app\'s server did not answer' };
    try { j = await r.json(); } catch (_) { j = null; }
    if (j && typeof j.ok === 'boolean') return j;
    return { ok: false, why: r.status === 404 ? 'the app\'s server has no backlog route (@hub/web-kit/dev/node, kit 0.13.0)' : 'the app\'s server answered ' + r.status };
  }
  async function loadBacklog(refresh) {
    const seq = ++logSeq; logData = null; drawLog();
    const d = await readBacklog(refresh);
    if (seq !== logSeq) return;
    logData = d; drawLog();
    document.dispatchEvent(new CustomEvent('hubkit:backlog', { detail: d }));
  }
  function el(tag, text, cls) { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; }
  function drawLog() {
    if (logPanel.hidden) return;
    logPanel.textContent = '';
    const d = logData;
    logPanel.append(el('h2', 'Backlog of ' + APP));
    if (!d) { logPanel.append(el('p', 'Reading the brain…', 'hk-meta')); }
    else if (!d.ok) { logPanel.append(el('p', 'No backlog here: ' + (d.why || 'unknown') + '.')); }
    else {
      logPanel.append(el('p', 'Project ' + d.project + (d.at ? ', read ' + new Date(d.at).toLocaleString() : ''), 'hk-meta'));
      const list = (title, rows, line) => {
        logPanel.append(el('h3', title + ' (' + rows.length + ')'));
        if (!rows.length) { logPanel.append(el('p', 'None.', 'hk-why')); return; }
        const ol = el('ol');
        rows.slice(0, 40).forEach(x => { const li = el('li'); line(li, x); ol.append(li); });
        logPanel.append(ol);
        if (rows.length > 40) logPanel.append(el('p', (rows.length - 40) + ' more: brain --project ' + d.project + ' items', 'hk-why'));
      };
      list('Waiting on the owner', d.waiting || [], (li, w) => {
        li.append(el('b', w.kind + ': '), document.createTextNode(w.title || w.id));
        if (w.why) li.append(el('div', w.why, 'hk-why'));
        li.append(el('code', w.id));
      });
      list('Open items', d.items || [], (li, i) => {
        li.append(el('b', i.status + (i.priority ? ' ' + i.priority : '') + ': '), document.createTextNode(i.title || i.id), document.createTextNode(' '), el('code', i.id));
      });
    }
    const docs = (d && d.docs) || [];
    if (docs.length) {
      logPanel.append(el('h3', 'Docs'));
      const ul = el('ul');
      docs.forEach(x => {
        const li = el('li');
        if (x.url && /^https:\/\//.test(x.url)) { const a = el('a', x.title || x.url); a.href = x.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; li.append(a); }
        else { li.append(el('code', x.path || '')); if (x.exists === false) li.append(el('span', ' (missing)', 'hk-why')); }
        ul.append(li);
      });
      logPanel.append(ul);
    }
    // The hub page's dev face holds the same backlog, with its docs opened: a link when the hub said where it is.
    const way = el('p', '', 'hk-why'), page = store.get('hubpage'), anchor = '#dev-' + PROJECT;
    if (page && /^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(page)) {
      const a = el('a', 'the hub page\'s dev face'); a.href = page + anchor; a.target = '_blank'; a.rel = 'noopener';
      way.append(document.createTextNode('Also on '), a, document.createTextNode('.'));
    } else way.textContent = 'Also on the hub page\'s dev face: .\\hub.ps1 open in hub, then Dev, ' + PROJECT + ' (' + anchor + ').';
    logPanel.append(way);
    const actions = el('div', '', 'hk-actions');
    const refresh = el('button', 'Refresh'); refresh.type = 'button'; refresh.disabled = !d;
    refresh.addEventListener('click', () => loadBacklog(true));
    const copy = el('button', 'Copy brain command', 'hk-ghost'); copy.type = 'button';
    const msg = el('div', '', 'hk-msg'); msg.setAttribute('role', 'status');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText('brain --project ' + PROJECT + ' next'); msg.textContent = 'Copied.'; }
      catch (err) { msg.textContent = 'Copy refused (' + err.message + ').'; }
    });
    const close = el('button', 'Close', 'hk-ghost'); close.type = 'button'; close.addEventListener('click', () => setBacklog(false));
    actions.append(refresh, copy, close);
    logPanel.append(actions, msg);
  }
  function inKit(n) { return n.closest && (n.closest('.hk-bar') || n.closest('.hk-panel')); }
  function selector(el) {
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.body && parts.length < 6; n = n.parentElement) {
      if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
      const sibs = n.parentElement ? [...n.parentElement.children].filter(c => c.tagName === n.tagName) : [];
      parts.unshift(n.tagName.toLowerCase() + (sibs.length > 1 ? `:nth-of-type(${sibs.indexOf(n) + 1})` : ''));
    }
    return parts.join(' > ');
  }
  let hovered = null;
  document.addEventListener('mouseover', e => {
    if (!reviewing || inKit(e.target)) return;
    if (hovered) hovered.classList.remove('hk-hover');
    hovered = e.target; hovered.classList.add('hk-hover');
  }, true);
  document.addEventListener('click', e => {
    if (!reviewing || inKit(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    const el = e.target, sel = selector(el); el.classList.remove('hk-hover');
    // One pin per element (kit 0.13.0): a click on a pinned element unpins it, unless it holds a comment, which is
    // then focused (its x removes it); another element with the same selector focuses the pin it already has.
    const same = pins.find(p => p.el === el), twin = same || pins.find(p => p.selector === sel);
    if (same && !same.comment.trim()) { unpin(same); return; }
    if (twin) { draw(); if (twin.ta) twin.ta.focus(); return; }
    el.classList.add('hk-pin');
    pins.push({ el, selector: sel, text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 200), comment: '' });
    draw();
  }, true);
  function unpin(p) {
    const i = pins.indexOf(p); if (i < 0) return;
    pins.splice(i, 1); p.el.classList.remove('hk-pin');
    if (!reviewing && !pins.length) { panel.hidden = true; return; }
    draw();
    const next = pins[Math.min(i, pins.length - 1)];
    if (next && next.x) next.x.focus();
  }
  function draw() {
    if (panel.hidden) return;
    panel.textContent = '';
    const h = document.createElement('h2'); h.textContent = `Review of ${APP} (${pins.length} pin${pins.length === 1 ? '' : 's'})`;
    const ol = document.createElement('ol');
    pins.forEach((p, i) => {
      const li = document.createElement('li');
      const c = document.createElement('code'); c.textContent = p.selector;
      const t = document.createElement('div'); t.textContent = p.text ? '« ' + p.text.slice(0, 80) + ' »' : '';
      const ta = document.createElement('textarea'); ta.value = p.comment; ta.placeholder = 'Comment';
      ta.id = 'hk-comment-' + i; ta.addEventListener('input', () => { p.comment = ta.value; });
      const x = document.createElement('button'); x.type = 'button'; x.className = 'hk-x'; x.textContent = '×';
      x.setAttribute('aria-label', 'Remove pin ' + (i + 1) + ' (' + p.selector + ')'); x.title = 'Remove this pin';
      x.addEventListener('click', () => unpin(p));
      p.ta = ta; p.x = x;
      li.append(x, c, t, ta); ol.append(li);
    });
    const help = document.createElement('p'); help.textContent = pins.length ? '' : 'Click any frame or object of the page to pin it.';
    const actions = document.createElement('div'); actions.className = 'hk-actions';
    const send = document.createElement('button'); send.type = 'button'; send.textContent = 'Send to Claude'; send.disabled = pins.length === 0;
    const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'hk-ghost'; clear.textContent = 'Clear';
    const msg = document.createElement('div'); msg.className = 'hk-msg'; msg.setAttribute('role', 'status');
    send.addEventListener('click', async () => {
      const record = { kind: 'hubkit.review/v1', app: APP, kit_version: VERSION, url: location.href, title: document.title,
        created: new Date().toISOString(), viewport: { w: innerWidth, h: innerHeight },
        pins: pins.map(p => ({ selector: p.selector, text: p.text, comment: p.comment })) };
      store.set('last-review', JSON.stringify(record));
      try {
        const col = (window.hubKit && typeof window.hubKit.sendReview === 'function') ? null : await artifactReviews();
        if (!col && window.hubKit && typeof window.hubKit.sendReview === 'function') { await window.hubKit.sendReview(record); msg.textContent = 'Sent to the app\'s inbox.'; }
        else if (col) { await col.add(JSON.parse(JSON.stringify(Object.assign({}, record, { status: 'open' })))); msg.textContent = 'Sent to the artifact\'s ' + REVIEWS + ' collection.'; }
        else { await navigator.clipboard.writeText(JSON.stringify(record, null, 2)); msg.textContent = 'Copied: paste it to Claude, or drop it in the bucket\'s inbox.'; }
      } catch (err) { msg.textContent = 'Kept in this browser; copy refused (' + err.message + ').'; }
    });
    clear.addEventListener('click', () => { pins.splice(0).forEach(p => p.el.classList.remove('hk-pin')); setReview(false); });
    actions.append(send, clear);
    panel.append(h, help, ol, actions, msg);
  }
  // The layout check (kit 0.17.0, ADR-049): an element whose box passes its parent's edge by more than the tolerance
  // (2 px) while the parent does not scroll, a text that passes its element's box, an element cut by a parent that
  // clips, and the page scrolling sideways. layoutScan() measures the view on screen, synchronously, and returns
  // plain JSON; layoutScanAll() shows each view the app declares (window.hubKit.views, set before or after this
  // script: hashes such as '#roadmap', or { id, label, show } with an async show; else data-views="#a #b" on this
  // tag), scans it, then shows the first view again (or the one window.hubKit.currentView() names).
  const LAYOUT_SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|OPTION|OPTGROUP|HEAD|META|LINK|TITLE|BR|WBR|svg|SVG)$/;
  const LAYOUT_LEAF = /^(IMG|VIDEO|CANVAS|IFRAME|PICTURE|OBJECT|EMBED|INPUT|SELECT|TEXTAREA)$/;
  const LAYOUT_MEDIA = /^(IMG|VIDEO|CANVAS|PICTURE|svg|SVG)$/;
  const scrolls = v => v === 'auto' || v === 'scroll';
  const clips = v => v === 'hidden' || v === 'clip';
  function squash(t, n) { return String(t || '').replace(/\s+/g, ' ').trim().slice(0, n); }
  function layoutScan(opts) {
    const o = opts || {}, tol = typeof o.tolerance === 'number' ? o.tolerance : 2, max = o.max || 200;
    // Up and down, a few pixels are a line height or a margin, not a cut: 8 px by default.
    const tolY = typeof o.toleranceY === 'number' ? o.toleranceY : 8;
    const root = o.root || document.body, view = o.view == null ? null : String(o.view);
    const offenders = [], nodes = [];
    const add = (node, entry) => { if (offenders.length < max) { offenders.push(Object.assign({ view }, entry)); nodes.push(node); } };
    // How far the box r passes the box p on each side the host lets it pass without scrolling.
    // A text is measured sideways only: its glyphs pass its line box up and down by design.
    function passes(r, host, isText) {
      const p = host.rect, s = host.style, out = {};
      const d = { left: p.left - r.left, right: r.right - p.right, top: p.top - r.top, bottom: r.bottom - p.bottom };
      for (const side of ['left', 'right', 'top', 'bottom']) {
        const x = side === 'left' || side === 'right', flow = x ? s.overflowX : s.overflowY;
        if ((x || !isText) && d[side] > (x ? tol : tolY) && !scrolls(flow)) out[side] = Math.round(d[side]);
      }
      return out;
    }
    function measure(node, r, host, isText) {
      const sides = passes(r, host, isText), keys = Object.keys(sides);
      if (!keys.length) return;
      const cut = keys.some(k => clips(k === 'left' || k === 'right' ? host.style.overflowX : host.style.overflowY));
      // A clipped text is an ellipsis, a clipped picture a crop: both meant. A clipped control or block is not.
      if (cut && (isText || LAYOUT_MEDIA.test(node.tagName))) return;
      const el = isText ? host.el : node;
      add(el, { kind: isText ? 'text' : (cut ? 'clipped' : 'element'), selector: selector(el), parent: isText ? null : selector(host.el),
        text: squash(isText ? node.textContent : (node.innerText || node.textContent || node.getAttribute('aria-label')), 80),
        sides, px: Math.max(...keys.map(k => sides[k])) });
    }
    function walk(el, host) {
      for (const n of el.childNodes || []) {
        if (n.nodeType === 3) {
          if (!host || !/\S/.test(n.textContent)) continue;
          const range = document.createRange(); range.selectNodeContents(n);
          const r = range.getBoundingClientRect();
          if (r.width || r.height) measure(n, r, host, true);
          continue;
        }
        if (n.nodeType !== 1 || LAYOUT_SKIP.test(n.tagName) || inKit(n)) continue;
        const s = getComputedStyle(n);
        if (s.display === 'none') continue;
        if (s.display === 'contents') { walk(n, host); continue; }
        if (!n.getClientRects().length) continue;
        const r = n.getBoundingClientRect();
        // A fixed or absolute box is placed on purpose (a badge, a menu, a tooltip): its children are still measured.
        if (host && s.visibility === 'visible' && s.position !== 'fixed' && s.position !== 'absolute' && (r.width || r.height)) measure(n, r, host, false);
        // A closed <details> shows its summary only.
        if (n.tagName === 'DETAILS' && !n.open) { for (const c of n.children) if (c.tagName === 'SUMMARY') walk({ childNodes: [c] }, { el: n, rect: r, style: s }); }
        else if (!LAYOUT_LEAF.test(n.tagName)) walk(n, { el: n, rect: r, style: s });
      }
    }
    walk(root, root === document.body || root === document.documentElement ? null : { el: root, rect: root.getBoundingClientRect(), style: getComputedStyle(root) });
    const de = document.documentElement, side = Math.round(de.scrollWidth - de.clientWidth);
    if (side > tol) { offenders.unshift({ view, kind: 'page', selector: 'html', parent: null, text: '', sides: { right: side }, px: side }); nodes.unshift(null); }
    const result = { kind: 'hubkit.layout/v1', app: APP, kit_version: VERSION, url: location.href, at: new Date().toISOString(),
      viewport: { w: innerWidth, h: innerHeight }, tolerance: tol, tolerance_y: tolY, views: [view], count: offenders.length, offenders };
    Object.defineProperty(result, 'nodes', { value: nodes, enumerable: false });
    return result;
  }
  // The views the app declares: hashes, or { id, label, show }; window.hubKit.views may be a list or a function.
  function layoutViews() {
    let v = window.hubKit && window.hubKit.views;
    if (typeof v === 'function') v = v();
    if (!Array.isArray(v) || !v.length) v = ((me && me.dataset.views) || '').split(/[\s,]+/).filter(Boolean);
    return v.map(x => typeof x === 'string'
      ? { id: x, label: x, show: () => { location.hash = x.replace(/^#?/, '#'); } }
      : { id: String(x.id), label: x.label || String(x.id), show: typeof x.show === 'function' ? x.show : () => {} });
  }
  async function layoutScanAll(opts) {
    const o = opts || {}, list = layoutViews(), wait = typeof o.settle === 'number' ? o.settle : 80;
    const pause = () => new Promise(r => setTimeout(r, wait));
    if (!list.length) return layoutScan(o);
    const cur = window.hubKit && typeof window.hubKit.currentView === 'function' ? window.hubKit.currentView() : null;
    const back = list.find(v => v.id === cur) || list[0];
    const all = [], nodes = [];
    for (const v of list) {
      await v.show(); await pause();
      const r = layoutScan(Object.assign({}, o, { view: v.id }));
      all.push(...r.offenders); nodes.push(...r.nodes);
    }
    await back.show(); await pause();
    const result = { kind: 'hubkit.layout/v1', app: APP, kit_version: VERSION, url: location.href, at: new Date().toISOString(),
      viewport: { w: innerWidth, h: innerHeight }, tolerance: typeof o.tolerance === 'number' ? o.tolerance : 2, tolerance_y: typeof o.toleranceY === 'number' ? o.toleranceY : 8,
      views: list.map(v => v.id), count: all.length, offenders: all };
    Object.defineProperty(result, 'nodes', { value: nodes, enumerable: false });
    return result;
  }
  // The scan as text, one line per offender, to paste in a pull request.
  function layoutText(r) {
    const head = 'Layout of ' + r.app + ' at ' + r.viewport.w + 'x' + r.viewport.h + ' px, ' + r.views.length + ' view' + (r.views.length === 1 ? '' : 's') + ': ' + (r.count ? r.count + ' offender' + (r.count === 1 ? '' : 's') : 'no offender');
    return [head].concat(r.offenders.map(x => '- ' + (x.view ? '[' + x.view + '] ' : '') + layoutLine(x))).join('\n');
  }
  function layoutLine(x) { return x.kind === 'page' ? layoutWhat(x) : x.selector + ' ' + layoutWhat(x); }
  function layoutWhat(x) {
    const sides = Object.keys(x.sides).map(k => k + ' ' + x.sides[k] + ' px').join(', ');
    const said = x.text ? '« ' + squash(x.text, 60) + ' » ' : '';
    if (x.kind === 'page') return 'the page scrolls sideways by ' + x.px + ' px';
    if (x.kind === 'text') return said + 'its text passes its box (' + sides + ')';
    return said + (x.kind === 'clipped' ? 'is cut by ' : 'passes ') + x.parent + ' (' + sides + ')';
  }
  // The dev face's Layout button: every view scanned, each offender outlined and listed, the list copyable.
  let layData = null, laySeq = 0, outlined = [];
  function unmark() { outlined.forEach(n => n.classList.remove('hk-overflow')); outlined = []; }
  function setLayout(on) {
    if (!on && layPanel.hidden) return;
    layPanel.hidden = !on; bLay.setAttribute('aria-pressed', String(on));
    if (on) { if (reviewing) setReview(false); setBacklog(false); panel.hidden = true; runLayout(); }
    else { unmark(); panel.hidden = !reviewing && pins.length === 0; draw(); }
  }
  async function runLayout() {
    const seq = ++laySeq; unmark(); layData = null; drawLayout();
    let r;
    try { r = await layoutScanAll(); } catch (err) { r = { error: err.message }; }
    if (seq !== laySeq || layPanel.hidden) return;
    layData = r;
    if (r.nodes) r.nodes.forEach(n => { if (n && n.classList) { n.classList.add('hk-overflow'); outlined.push(n); } });
    drawLayout();
    document.dispatchEvent(new CustomEvent('hubkit:layout', { detail: r }));
  }
  function drawLayout() {
    if (layPanel.hidden) return;
    layPanel.textContent = '';
    const r = layData;
    layPanel.append(el('h2', 'Layout of ' + APP));
    if (!r) layPanel.append(el('p', 'Checking every view…', 'hk-meta'));
    else if (r.error) layPanel.append(el('p', 'The check failed: ' + r.error + '.'));
    else {
      layPanel.append(el('p', r.views.length + ' view' + (r.views.length === 1 ? '' : 's') + ' at ' + r.viewport.w + 'x' + r.viewport.h + ' px, tolerance ' + r.tolerance + ' px (' + r.tolerance_y + ' px up and down): ' + (r.count ? r.count + ' offender' + (r.count === 1 ? '' : 's') + ', outlined in magenta' : 'nothing passes its box') + '.', 'hk-meta'));
      if (r.count) {
        const ol = el('ol');
        r.offenders.forEach(x => { const li = el('li'); if (x.view) li.append(el('b', x.view + ' ')); li.append(el('code', x.selector), el('div', layoutWhat(x), 'hk-why')); ol.append(li); });
        layPanel.append(ol);
      }
    }
    const actions = el('div', '', 'hk-actions'), msg = el('div', '', 'hk-msg'); msg.setAttribute('role', 'status');
    const again = el('button', 'Check again'); again.type = 'button'; again.disabled = !r; again.addEventListener('click', runLayout);
    const copy = el('button', 'Copy as text', 'hk-ghost'); copy.type = 'button'; copy.disabled = !r || !!r.error;
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(layoutText(r)); msg.textContent = 'Copied.'; }
      catch (err) { msg.textContent = 'Copy refused (' + err.message + ').'; }
    });
    const close = el('button', 'Close', 'hk-ghost'); close.type = 'button'; close.addEventListener('click', () => setLayout(false));
    actions.append(again, copy, close);
    layPanel.append(actions, msg);
  }
  window.hubKit = Object.assign(window.hubKit || {}, { setDev, setTheme, setBacklog, setLayout, layoutScan, layoutScanAll, layoutText, theme: () => ({ theme: chosen(), resolved: resolved() }), backlog: () => logData, layout: () => layData, version: VERSION, app: APP });
  window.HubKit = window.hubKit;
  applyTheme();
  setDev(dev);
})();
