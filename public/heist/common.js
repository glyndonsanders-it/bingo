// Shared helpers for the Word Heist pages.
window.$ = (s, r = document) => r.querySelector(s);
window.$$ = (s, r = document) => [...r.querySelectorAll(s)];
window.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
window.CREW = { coral: 'Coral crew', teal: 'Teal crew' };
window.toast = (msg, bad) => {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 3200);
};
window.emit = (sock, ev, data) => new Promise((res) => sock.timeout(8000).emit(ev, data, (err, r) => res(err ? { ok: false, error: 'No answer from the server. Check your connection.' } : r)));
window.clueText = (c) => (c ? `${c.n === 99 ? '∞' : c.n}` : '');
// One card of the board. opts: { key: show Planner colours, tap: render as a button, mine: my pick, picks: names }
window.cardHtml = (c, i, opts = {}) => {
  const cls = ['card'];
  const L = c.w.replace(/-.*/, '').length;
  if (L >= 10) cls.push('l10'); else if (L >= 8) cls.push('l8'); else if (L >= 7) cls.push('l7');
  if (c.open) cls.push('open', `k-${c.k}`);
  else if (c.k) cls.push(opts.key ? `key-${c.k}` : `k-${c.k}`);
  const names = (opts.picks || {})[i] || [];
  if (names.length) cls.push('picked');
  if (opts.mine === i) cls.push('mine');
  const who = names.length ? `<span class="who">${esc(names.join(', '))}</span>` : '';
  const label = `${c.w}${c.open ? `, opened: ${c.k === 'alarm' ? 'alarm' : c.k === 'neutral' ? 'empty' : CREW[c.k]}` : c.k && opts.key ? `, ${c.k === 'alarm' ? 'alarm' : c.k === 'neutral' ? 'empty' : CREW[c.k]}` : ''}`;
  return opts.tap && !c.open
    ? `<button class="${cls.join(' ')}" data-i="${i}" aria-label="${esc(label)}"><span class="w">${esc(c.w)}</span>${who}</button>`
    : `<div class="${cls.join(' ')}" data-i="${i}" role="img" aria-label="${esc(label)}"><span class="w">${esc(c.w)}</span>${who}</div>`;
};
window.wakeLock = () => {
  let lock = null;
  const get = async () => { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen'); } catch (e) {} };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (!lock || lock.released)) get(); });
  get();
};
