// Shared client helpers for the Mafia screens. Nothing here holds or derives secret data:
// each screen renders only what the server sent to that screen.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const code = () => (location.pathname.split('/')[2] || '').toUpperCase();
  const hashParam = (k) => new URLSearchParams(location.hash.slice(1)).get(k) || '';

  // Original fedora-and-coat silhouette (not taken from any game art).
  const SIL = '<svg viewBox="0 0 100 110" aria-hidden="true"><path d="M50 14c-9 0-15 3-17 12l-3 11c-5 1-11 3-11 6 0 4 16 6 31 6s31-2 31-6c0-3-6-5-11-6l-3-11c-2-9-8-12-17-12z"/><path d="M36 50c1 11 6 21 14 21s13-10 14-21z"/><path d="M8 110c2-22 15-33 30-37l12 13 12-13c15 4 28 15 30 37z"/></svg>';
  const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  // Portrait: the player's own photo when they added one (temporary; deleted when the game ends), else the silhouette.
  // Pass a player object ({ id, name, photo }) to get their photo; a plain name always draws the silhouette.
  let photoAuth = null; // { code, qs } set by each screen: the big screen, the Game Master and players each prove access differently
  const setPhotoAuth = (code, qs) => { photoAuth = qs ? { code, qs } : null; };
  const photoSrc = (p) => (p && typeof p === 'object' && p.photo && photoAuth ? `/mafia/photo/${photoAuth.code}/${encodeURIComponent(p.id)}.jpg?${photoAuth.qs}&v=${p.photo}` : '');
  const portrait = (p, size) => { const src = photoSrc(p); return `<span class="portrait${src ? ' has-photo' : ''}" style="${size ? `--pz:${size}` : ''}" aria-hidden="true">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : SIL}</span>`; };

  // Procedural skyline (seeded so every refresh draws the same city).
  function skyline(seed = 7) {
    let s = seed;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    let x = 0, b = '', w = '';
    while (x < 1600) {
      const bw = 40 + rnd() * 90, bh = 120 + rnd() * 380;
      b += `<rect x="${x.toFixed(0)}" y="${(600 - bh).toFixed(0)}" width="${bw.toFixed(0)}" height="${bh.toFixed(0)}"/>`;
      if (rnd() > 0.7) b += `<rect x="${(x + bw / 2 - 2).toFixed(0)}" y="${(600 - bh - 40).toFixed(0)}" width="4" height="40"/>`;
      for (let wy = 600 - bh + 16; wy < 580; wy += 22) for (let wx = x + 8; wx < x + bw - 10; wx += 16) {
        if (rnd() > 0.83) w += `<rect x="${wx.toFixed(0)}" y="${wy.toFixed(0)}" width="6" height="9"/>`;
      }
      x += bw + 2 + rnd() * 6;
    }
    return `<svg class="sky" viewBox="0 0 1600 600" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g fill="#060505">${b}</g><g fill="#e8b866" opacity=".55">${w}</g><rect y="560" width="1600" height="40" fill="#060505"/></svg>`;
  }
  const sceneHTML = () => `<div class="moon"></div>${skyline()}<div class="rain"></div><div class="vig"></div>`;

  // Server-authoritative countdown: endsAt is server time; we correct by the clock offset sent with each state.
  let offset = 0;
  function syncClock(serverNow) { if (serverNow) offset = serverNow - Date.now(); }
  function remainingMs(t) {
    if (!t) return null;
    if (t.remaining != null) return t.remaining;
    if (!t.endsAt) return null;
    return Math.max(0, t.endsAt - (Date.now() + offset));
  }
  const fmt = (ms) => { const s = Math.ceil(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

  function toast(msg, bad) {
    let box = $('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : '');
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 3800);
  }
  // Polite screen-reader announcement for phase changes.
  function announce(msg) {
    let el = $('#sr-live');
    if (!el) { el = document.createElement('div'); el.id = 'sr-live'; el.className = 'sr'; el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    el.textContent = ''; setTimeout(() => { el.textContent = msg; }, 50);
  }
  function connBanner(socket) {
    const b = document.createElement('div');
    b.className = 'conn'; b.hidden = true; b.setAttribute('role', 'status');
    b.textContent = 'Reconnecting…';
    document.body.appendChild(b);
    socket.on('disconnect', () => { b.hidden = false; });
    socket.on('connect', () => { b.hidden = true; });
    return b;
  }
  // Emit with an ack and a busy button. Resolves with the server reply (or a network error).
  function call(socket, ev, data, btn) {
    if (btn) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true; }
    return new Promise((res) => {
      const t = setTimeout(() => res({ ok: false, error: 'No answer from the server. Check your connection.' }), 8000);
      socket.emit(ev, data, (r) => { clearTimeout(t); res(r || { ok: false, error: 'No answer' }); });
    }).finally(() => { if (btn) { btn.removeAttribute('aria-busy'); btn.disabled = false; } });
  }
  const PHASE_LABEL = { LOBBY: 'Lobby', INTRO: 'Introduction', NIGHT: 'Night', DAWN: 'Dawn', DISCUSSION: 'Discussion', NOMINATION: 'Nomination', VOTING: 'Voting', ELIMINATION: 'Elimination', GAME_OVER: 'Game over' };
  // The Mafia's display name is configurable per game; renders call setGang(state.rules.gangName).
  let gang = 'Mafia';
  const setGang = (g) => { if (g) gang = g; };
  const factionLabel = (f) => (f === 'mafia' ? gang : f === 'yakuza' ? 'Yakuza' : f === 'town' ? 'Civilians' : f === 'neutral' ? 'Independents' : 'Unknown');
  const isCriminal = (f) => f === 'mafia' || f === 'yakuza';
  // Role guide: every role in this game (every role in the catalog in Mystery mode), grouped by side, with card art.
  function guideHTML(list, { mystery, mine } = {}) {
    if (!list || !list.length) return '';
    const order = ['town', 'mafia', 'yakuza', 'neutral'];
    const groups = order.map((f) => [f, list.filter((r) => r.faction === f)]).filter(([, l]) => l.length);
    return `<div class="guide">${mystery ? '<p class="muted small">Mystery mode: these are all the roles that <em>might</em> be in play. Nobody knows which ones are.</p>' : ''}${groups.map(([f, l]) => `
      <section class="g-${f}"><h4>${esc(factionLabel(f))}</h4><ul>${l.map((r) => `<li${r.id === mine ? ' class="mine"' : ''}>${r.art ? `<img src="${esc(r.art)}" alt="" loading="lazy">` : `<span class="noimg" aria-hidden="true">${r.faction === 'mafia' ? '♠' : '✦'}</span>`}<div><b>${esc(r.name)}${r.count > 1 ? ` <span class="ct">×${r.count}</span>` : ''}${r.id === mine ? ' <span class="you">you</span>' : ''}</b><span>${esc(r.summary)}</span></div></li>`).join('')}</ul></section>`).join('')}</div>`;
  }

  window.Noir = { $, $$, esc, code, hashParam, portrait, setPhotoAuth, photoSrc, sceneHTML, syncClock, remainingMs, fmt, toast, announce, connBanner, call, PHASE_LABEL, factionLabel, setGang, isCriminal, guideHTML, initials };
})();
