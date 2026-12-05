/* Printable paper cards: reads the game from the host page (localStorage) and lays out A4 sheets. */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let G = null;
  try { G = JSON.parse(localStorage.getItem('hb2:print')); } catch (e) {}
  if (!G || !Array.isArray(G.prompts) || !G.prompts.length) {
    $('#sheets').innerHTML = '<p style="text-align:center;font-weight:600">Open this page from the host page’s “Print paper cards” button.</p>';
    $('.bar').hidden = true;
    return;
  }
  // Fonts follow the party theme (set per card in print.html); colors on paper are limited to one accent.
  // (No data-party here on purpose: the on-screen theme colors must not reach the paper.)
  const META = Theme.META[G.theme] || Theme.META.general;
  const MOTIF = { general: '👋', christmas: '🎄', fun: '🎉', team: '🤝', youth: '⚡', minimal: '' };
  const k = G.size * G.size;
  const free = !!G.free && G.size % 2 === 1;
  const rule = G.winMode === 'blackout' ? 'Win: fill every square' : 'Win: one full row, column or diagonal';
  $('#h').textContent = `Print bingo cards — ${G.title}`;
  $('#count').value = G.count || 20;
  $('#per').value = String(G.per || 2);
  let seed = Date.now();

  function rand() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
  function deal() {
    const a = G.prompts.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    const c = a.slice(0, k - (free ? 1 : 0)).map((t) => ({ t }));
    if (free) c.splice((k - 1) / 2, 0, { t: META.free.replace(/^\S+\s/, '') || 'Free', f: 1 });
    return c;
  }
  function cardHtml(n) {
    const cells = deal();
    return `<div class="card t-${esc(G.theme || 'general')}">
      <div class="head"><div><div class="band">${esc(META.band)}</div><div class="title">${esc(G.title)}</div></div><div class="motif">${MOTIF[G.theme] || ''}</div></div>
      <div class="meta"><span class="nameline">Name <i></i></span><span class="rule">${rule}</span></div>
      <div class="grid" style="grid-template-columns:repeat(${G.size},minmax(0,1fr));grid-template-rows:repeat(${G.size},minmax(0,1fr))">
        ${cells.map((c) => `<div class="sq${c.f ? ' free' : ''}"><span class="p">${esc(c.f ? (MOTIF[G.theme] ? MOTIF[G.theme] + ' ' : '') + c.t : c.t)}</span><span class="w"></span></div>`).join('')}
      </div>
      <div class="foot"><span>Find someone who fits each square and write their name.</span><span>#${n}${G.code ? ' · Room ' + esc(G.code) : ''}</span></div>
    </div>`;
  }
  function render() {
    const per = +$('#per').value;
    const count = Math.max(1, Math.min(600, +$('#count').value || 1));
    const saved = seed;
    let h = '';
    for (let s = 0; s * per < count; s++) {
      let cards = '';
      for (let i = 0; i < per; i++) {
        const n = s * per + i + 1;
        cards += n <= count ? cardHtml(n) : '<div></div>';
      }
      const cuts = per === 2 ? '<span class="cut" style="left:6mm;top:calc(50% - 1.8mm)">✂</span>' : '<span class="cut" style="left:6mm;top:calc(50% - 1.8mm)">✂</span><span class="cut" style="left:calc(50% - 1.8mm);top:5mm">✂</span>';
      h += `<section class="sheet ${per === 2 ? 'two' : 'four'}">${cards}${cuts}</section>`;
    }
    seed = saved; // same shuffle until “Reshuffle”
    $('#sheets').innerHTML = h;
    document.body.classList.toggle('bw', $('#bw').checked);
    const sheets = Math.ceil(count / per);
    $('#note').textContent = `${count} card${count === 1 ? '' : 's'} on ${sheets} A4 sheet${sheets === 1 ? '' : 's'} · every card is shuffled differently · print at 100% (no “fit to page”) and cut along the dashed lines.`;
    scale();
    if (document.fonts) document.fonts.ready.then(fit); else fit();
  }
  // Shrink each square's question until it fits above the writing line (minimum ~1.9 mm text).
  function fit() {
    document.querySelectorAll('.sq:not(.free)').forEach((sq) => {
      const p = sq.querySelector('.p');
      const w = sq.querySelector('.w');
      p.style.fontSize = '';
      const avail = sq.clientHeight - w.offsetHeight - 6;
      let size = parseFloat(getComputedStyle(p).fontSize);
      while (p.scrollHeight > avail && size > 7.2) { size -= 0.3; p.style.fontSize = size + 'px'; }
    });
  }
  // On screen, scale sheets down to fit narrow windows (printing always uses real A4 size).
  function scale() {
    const z = Math.min(1, (innerWidth - 24) / (210 * 3.7795));
    document.querySelectorAll('.sheet').forEach((s) => { s.style.zoom = z; });
  }
  addEventListener('resize', scale);
  addEventListener('beforeprint', () => { document.querySelectorAll('.sheet').forEach((s) => { s.style.zoom = 1; }); fit(); });
  addEventListener('afterprint', scale);
  ['#per', '#count', '#bw'].forEach((s) => $(s).addEventListener('change', () => {
    try { localStorage.setItem('hb2:print', JSON.stringify({ ...G, per: +$('#per').value, count: +$('#count').value })); } catch (e) {}
    render();
  }));
  $('#shuffle').addEventListener('click', () => { seed = Date.now(); render(); });
  $('#print').addEventListener('click', () => window.print());
  render();
})();
