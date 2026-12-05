/* Big screen for the projector: view-only, no controls, no player details. */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const code = String(location.pathname.split('/')[2] || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  const key = new URLSearchParams(location.hash.slice(1)).get('d');
  let S = null;
  let photos = [];
  const seenNames = new Set();
  const seenWinners = new Set();
  let firstPaint = true;

  const setAll = (sel, txt) => document.querySelectorAll(sel).forEach((el) => (el.textContent = txt));
  function fail(msg) { const e = $('#err'); e.textContent = msg; e.style.display = 'grid'; document.querySelectorAll('.view').forEach((v) => v.classList.remove('on')); }

  const socket = io();
  socket.on('connect', auth);
  function auth() {
    if (!code || !key) return fail('This big-screen link is incomplete. Open it from the host page (“Open big screen”).');
    socket.timeout(10000).emit('screen:auth', { code, key }, (err, r) => {
      if (err || !r || !r.ok) return fail((r && r.error) || 'Can’t reach the game server.');
      $('#err').style.display = 'none';
      photos = r.photos || [];
      apply(r.state);
    });
  }
  socket.on('screen', (s) => {
    const photosTurnedOn = S && !S.showPhotos && s.showPhotos;
    apply(s);
    if (photosTurnedOn) auth(); // fetch the current photos
  });
  socket.on('fx', (fx) => {
    if (fx.type === 'photo') {
      photos = [fx].concat(photos.filter((p) => !(p.playerId === fx.playerId && p.cell === fx.cell))).slice(0, WALL_MAX);
      renderWall(fx);
    }
    if (fx.type === 'claim' && fx.pending) ping(`🔔 ${fx.name} called ${fx.kind === 'blackout' ? 'BLACKOUT' : 'BINGO'}! Checking their card…`);
    if (fx.type === 'winner') celebrate(fx); // the big moment waits for the host's confirmation
    if (fx.type === 'end') { photos = []; renderWall(); }
  });

  function apply(s) {
    S = s;
    Theme.apply(s.theme);
    const url = `${location.host}/join`;
    setAll('[data-title]', s.title);
    setAll('[data-code]', s.code);
    setAll('[data-url]', url);
    setAll('[data-count]', s.playerCount);
    setAll('[data-countl]', s.playerCount === 1 ? 'player in' : 'players in');
    setAll('[data-countp]', s.playerCount === 1 ? 'player' : 'players');
    setAll('[data-rule]', s.winMode === 'blackout' ? 'To win: fill EVERY square' : 'To win: one row, column or diagonal');
    setAll('[data-winh]', s.winMode === 'blackout' ? 'Blackout winners' : 'Bingo winners');
    const qr = `/qr/${s.code}.svg`;
    if ($('#qrL').getAttribute('src') !== qr) { $('#qrL').src = qr; $('#qrS').src = qr; }
    document.title = `${s.title} – Room ${s.code}`;
    const view = s.status === 'lobby' ? 'lobbyV' : s.status === 'live' ? 'liveV' : 'endV';
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.id === view));
    $('#liveV').classList.toggle('nophotos', !s.showPhotos);
    renderNames();
    renderWinners();
    const ch = $('#checking');
    ch.hidden = !s.checking.length;
    ch.textContent = `⏳ Checking: ${s.checking.join(', ')}`;
    renderEnd();
    if (s.status !== 'live') { photos = []; }
    renderWall();
    firstPaint = false;
  }

  function renderNames() {
    const many = (S.names || []).length >= 12;
    const recent = S.recent.slice(0, many ? 8 : 18);
    const box = $('#names');
    box.innerHTML = recent.map((n) => `<span class="${!firstPaint && !seenNames.has(n) ? 'new' : ''}">${esc(n)}</span>`).join('');
    S.recent.forEach((n) => seenNames.add(n));
    if (many) {
      // with the marquee showing, keep "Just joined" to one row of whole names
      const chips = [...box.querySelectorAll('span')];
      const top = chips[0] && chips[0].offsetTop;
      chips.forEach((c) => { if (c.offsetTop > top + 4) c.remove(); });
    }
    renderMarquee();
  }
  // Name marquee: everyone who joined, scrolling in 1–3 rows. Rebuilt at most every 6 s so it doesn't stutter
  // while hundreds of people join; the "Just joined" strip shows newcomers instantly.
  let mqBuilt = 0;
  let mqKey = '';
  let mqTimer = null;
  function renderMarquee(force) {
    const names = S && S.status === 'lobby' ? S.names || [] : [];
    const box = $('#marquee');
    const key = names.length + '|' + names[names.length - 1];
    if (names.length < 12) {
      box.hidden = true;
      document.documentElement.style.setProperty('--mq-h', '0px');
      mqKey = '';
      return;
    }
    if (key === mqKey && !force) return;
    const wait = 6000 - (Date.now() - mqBuilt);
    if (wait > 0 && mqKey && !force) {
      clearTimeout(mqTimer);
      mqTimer = setTimeout(() => renderMarquee(true), wait);
      return;
    }
    mqKey = key;
    mqBuilt = Date.now();
    const rows = names.length < 60 ? 1 : names.length < 200 ? 2 : 3;
    const lists = Array.from({ length: rows }, () => []);
    names.forEach((n, i) => lists[i % rows].push(n));
    box.hidden = false;
    box.innerHTML = lists.map((l) => {
      const chips = l.map((n) => `<span>${esc(n)}</span>`).join('');
      return `<div class="mq-row"><div class="mq-track">${chips}${chips}</div></div>`; // twice, for a seamless loop
    }).join('');
    const vmin = Math.min(innerWidth, innerHeight);
    box.querySelectorAll('.mq-track').forEach((t) => {
      const half = t.scrollWidth / 2;
      t.style.setProperty('--dur', `${Math.max(20, half / (vmin * 0.09))}s`); // about 9% of the screen per second
    });
    document.documentElement.style.setProperty('--mq-h', `${box.offsetHeight}px`);
  }
  addEventListener('resize', () => renderMarquee(true));
  function renderWinners() {
    const w = S.winners;
    const wl = $('#wl');
    wl.classList.toggle('compact', w.length > 8); // two columns when there are many winners
    wl.innerHTML = w.slice(0, 40).map((x, i) => {
      const k = x.name + x.at;
      const isNew = !firstPaint && !seenWinners.has(k);
      seenWinners.add(k);
      return `<li class="${isNew ? 'new' : ''}"><span class="o">#${i + 1}</span><span>${esc(x.name)}</span></li>`;
    }).join('') || `<li class="empty" style="background:none;color:#fff">No winners yet — who will be first?</li>`;
    w.forEach((x) => seenWinners.add(x.name + x.at));
    // Many winners: show as many as fit the panel, then "+ N more"
    const panel = wl.closest('.panelb');
    if (!panel || !panel.offsetParent) return;
    const limit = panel.getBoundingClientRect().bottom - parseFloat(getComputedStyle(panel).paddingBottom);
    const items = [...wl.querySelectorAll('li:not(.empty)')];
    const over = () => [...wl.children].some((li) => li.getBoundingClientRect().bottom > limit + 1);
    const total = S.winnerCount || w.length;
    if (items.length && (over() || total > items.length)) {
      let shown = items.length;
      const more = document.createElement('li');
      more.className = 'more-w';
      more.textContent = `+ ${total - shown} more winners`;
      wl.appendChild(more);
      while (shown > 1 && over()) {
        items[--shown].remove();
        more.textContent = `+ ${total - shown} more winners`;
      }
      if (total === shown) more.remove();
    }
  }
  function renderEnd() {
    const w = S.winners;
    const pod = [w[1], w[0], w[2]];
    const cls = ['p2', 'p1', 'p3'];
    const place = [2, 1, 3];
    $('#podium').innerHTML = w.length
      ? pod.map((x, i) => (x ? `<div class="${cls[i]}"><b>#${place[i]}</b><span>${esc(x.name)}</span></div>` : '')).join('')
      : `<p class="lbl">No winners this time — thanks for playing!</p>`;
    $('#rest').innerHTML = w.slice(3, 30).map((x, i) => `<span>#${i + 4} ${esc(x.name)}</span>`).join('');
  }
  // Which photo wall: the host's choice, or the theme default (a Christmas tree for the Christmas theme).
  const wallStyle = () => (S && S.photoStyle && S.photoStyle !== 'auto' ? S.photoStyle : S && S.theme === 'christmas' ? 'tree' : 'grid');
  const photoSrc = (p) => `/photo/${S.code}/${encodeURIComponent(p.playerId)}/${p.cell}.jpg?d=${encodeURIComponent(key)}&v=${p.at}`;
  const photoCap = (p) => `${p.player}${p.with ? ' with ' + p.with : ''} — ${p.prompt}`;
  function renderWall(fresh) {
    const el = $('#wall');
    if (!S || !S.showPhotos) { el.innerHTML = ''; el.className = 'wall'; return; }
    if (fresh) wallPage = 0; // a new photo jumps to the front
    const style = wallStyle();
    el.className = 'wall wall-' + style;
    if (style === 'scroll') { el.style.gridTemplateColumns = ''; el.style.gridTemplateRows = ''; return renderScroll(el, fresh); }
    if (style === 'tree') { el.style.gridTemplateColumns = ''; el.style.gridTemplateRows = ''; return renderTree(el, fresh); }
    scrollKey = '';
    const per = pageSize();
    const pages = Math.max(1, Math.ceil(photos.length / per));
    if (wallPage >= pages) wallPage = 0;
    $('#wallH').textContent = pages > 1 ? `Photo wall · ${wallPage + 1}/${pages}` : 'Photo wall';
    el.innerHTML = photos.slice(wallPage * per, wallPage * per + per).map((p) => {
      const cap = `${p.player}${p.with ? ' with ' + p.with : ''} — ${p.prompt}`;
      const src = `/photo/${S.code}/${encodeURIComponent(p.playerId)}/${p.cell}.jpg?d=${encodeURIComponent(key)}&v=${p.at}`;
      const isNew = fresh && fresh.playerId === p.playerId && fresh.cell === p.cell;
      return `<figure class="${isNew ? 'new' : ''}"><div class="pic"><img src="${esc(src)}" alt="${esc(cap)}"></div><figcaption>${esc(cap)}</figcaption></figure>`;
    }).join('') || '<p class="empty">Photos will appear here as people snap them.</p>';
    fitWall(Math.min(per, photos.length));
  }
  // Auto-grid: for n photos, try every column count and keep the one with the biggest tiles, so the wall fills
  // its panel and nothing overlaps (sized in pixels, which also suits iPad Safari). Photos are never cropped.
  // When there are more photos than fit at a comfortable size, the wall pages through them every 8 seconds.
  const WALL_MAX = 120; // the newest 120 photos take turns on the wall/tree
  let wallPage = 0;
  const vmin = () => Math.min(innerWidth, innerHeight);
  function layoutFor(n) {
    const el = $('#wall');
    const W = el.clientWidth;
    const H = el.clientHeight;
    if (!W || !H || !n) return null;
    const gap = vmin() * 0.012;
    const capH = vmin() * 0.06; // two-line caption under each photo
    let best = null;
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c);
      const w = (W - gap * (c - 1)) / c;
      const h = (H - gap * (r - 1)) / r;
      const s = Math.min(w, (h - capH) / 0.8); // photo area about 5:4 (fits portrait and landscape)
      if (!best || s > best.s) best = { s, c, r, capH };
    }
    return best;
  }
  // How many photos fit on one page while each tile stays at least ~16% of the screen's short side.
  function pageSize() {
    const min = vmin() * 0.16;
    for (let n = Math.min(photos.length, 24); n > 4; n--) {
      const b = layoutFor(n);
      if (!b || b.s >= min) return n;
    }
    return Math.max(1, Math.min(photos.length, 4));
  }
  setInterval(() => {
    if (!S || !S.showPhotos || S.status !== 'live') return;
    const style = wallStyle();
    if (style === 'scroll') return;
    if (photos.length <= (style === 'tree' ? TREE_MAX : pageSize())) return;
    wallPage++;
    renderWall();
  }, 8000);

  // ── Christmas tree: photos hang as round ornaments on a tree; a spotlight beside it shows each one in full ──
  const TREE_MAX = 21; // 6 rows: 1+2+3+4+5+6
  let spotIdx = 0;
  let treeList = [];
  function renderTree(el, fresh) {
    const pages = Math.max(1, Math.ceil(photos.length / TREE_MAX));
    if (wallPage >= pages) wallPage = 0;
    $('#wallH').textContent = pages > 1 ? `Photo tree · ${wallPage + 1}/${pages}` : 'Photo tree';
    treeList = photos.slice(wallPage * TREE_MAX, wallPage * TREE_MAX + TREE_MAX);
    const W = el.clientWidth;
    const H = el.clientHeight;
    if (!W || !H) return;
    const spotW = treeList.length ? Math.round(W * 0.38) : 0;
    const tw = W - spotW - (spotW ? Math.round(vmin() * 0.02) : 0);
    let R = 3;
    while (R < 6 && (R * (R + 1)) / 2 < treeList.length) R++;
    const star = H * 0.11;
    const trunk = H * 0.08;
    const d = Math.min(tw / (R + 0.6), (H - star - trunk) / (R * 0.9 + 0.2));
    const top = star;
    const baubles = ['#c8102e', '#f5c443', '#e8e8f0', '#c8102e', '#f5c443'];
    let i = 0;
    let orn = '';
    for (let r = 0; r < R; r++) {
      for (let j = 0; j <= r; j++) {
        const x = tw / 2 + (j - r / 2) * d - (d * 0.86) / 2;
        const y = top + r * d * 0.9;
        const p = treeList[i];
        const isNew = p && fresh && fresh.playerId === p.playerId && fresh.cell === p.cell;
        orn += p
          ? `<figure class="orn${isNew ? ' new' : ''}" data-i="${i}" style="left:${x}px;top:${y}px;width:${d * 0.86}px;height:${d * 0.86}px"><img src="${esc(photoSrc(p))}" alt="${esc(photoCap(p))}"></figure>`
          : `<span class="orn ball" style="left:${x + d * 0.18}px;top:${y + d * 0.18}px;width:${d * 0.5}px;height:${d * 0.5}px;--c:${baubles[(r + j) % baubles.length]}"></span>`;
        i++;
      }
    }
    const treeH = R * d * 0.9 + d * 0.25;
    const treeWd = R * d + d * 0.5;
    el.innerHTML = `<div class="xtree" style="width:${tw}px;height:${H}px">
        <div class="xt-bg" style="left:${(tw - treeWd) / 2}px;top:${top - d * 0.35}px;width:${treeWd}px;height:${treeH + d * 0.35}px"></div>
        <div class="xt-trunk" style="left:${tw / 2 - d * 0.35}px;top:${top + treeH - 2}px;width:${d * 0.7}px;height:${trunk}px"></div>
        <div class="xt-star" style="left:${tw / 2 - star * 0.6}px;top:${top - star - d * 0.1}px;font-size:${star * 1.1}px">⭐</div>
        ${orn}
      </div>${spotW ? `<figure class="xt-spot" style="width:${spotW}px;height:${H}px"><div class="pic"><img alt=""></div><figcaption></figcaption></figure>` : ''}`;
    if (!treeList.length) el.querySelector('.xtree').insertAdjacentHTML('beforeend', '<p class="empty xt-empty">Snap photos to decorate the tree! 🎄</p>');
    spotIdx = 0;
    spotlight();
  }
  // Spotlight: shows the photos on the tree one at a time, whole (never cropped), and lights up that ornament.
  function spotlight() {
    const spot = document.querySelector('.xt-spot');
    if (!spot || !treeList.length) return;
    const p = treeList[spotIdx % treeList.length];
    spot.querySelector('img').src = photoSrc(p);
    spot.querySelector('figcaption').textContent = photoCap(p);
    document.querySelectorAll('.orn.lit').forEach((o) => o.classList.remove('lit'));
    const o = document.querySelector(`.orn[data-i="${spotIdx % treeList.length}"]`);
    if (o) o.classList.add('lit');
  }
  setInterval(() => {
    if (!S || S.status !== 'live' || wallStyle() !== 'tree' || !treeList.length) return;
    spotIdx = (spotIdx + 1) % treeList.length;
    spotlight();
  }, 4000);

  // ── Scrolling photos: whole photos glide across in one or two rows ──
  let scrollKey = '';
  let scrollBuilt = 0;
  let scrollTimer = null;
  function renderScroll(el, fresh) {
    $('#wallH').textContent = 'Photo wall';
    const list = photos.slice(0, WALL_MAX);
    const key = list.map((p) => p.playerId + p.cell + p.at).join('|') + '|' + el.clientWidth + 'x' + el.clientHeight;
    if (key === scrollKey && el.querySelector('.ps-row, .empty')) return;
    const wait = 8000 - (Date.now() - scrollBuilt);
    if (scrollKey && wait > 0 && el.querySelector('.ps-row')) { // don't restart the scroll on every new photo
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => renderScroll(el), wait);
      return;
    }
    scrollKey = key;
    scrollBuilt = Date.now();
    if (!list.length) { el.innerHTML = '<p class="empty">Photos will appear here as people snap them.</p>'; return; }
    const rows = list.length > 6 ? 2 : 1;
    const H = el.clientHeight;
    const gap = vmin() * 0.014;
    const rh = Math.floor((H - gap * (rows - 1)) / rows);
    const lists = Array.from({ length: rows }, () => []);
    list.forEach((p, i) => lists[i % rows].push(p));
    el.innerHTML = lists.map((l) => {
      const figs = l.map((p) => `<figure><img src="${esc(photoSrc(p))}" alt="${esc(photoCap(p))}"><figcaption>${esc(photoCap(p))}</figcaption></figure>`).join('');
      return `<div class="ps-row" style="height:${rh}px"><div class="ps-track">${figs}${figs}</div></div>`;
    }).join('');
    // pace once images know their widths
    const pace = () => el.querySelectorAll('.ps-track').forEach((t) => t.style.setProperty('--dur', `${Math.max(25, t.scrollWidth / 2 / (vmin() * 0.07))}s`));
    pace();
    el.querySelectorAll('img').forEach((im) => im.addEventListener('load', pace, { once: true }));
  }
  function fitWall(n) {
    const el = $('#wall');
    if (!el.querySelector('figure')) { el.style.gridTemplateColumns = ''; el.style.gridTemplateRows = ''; return; }
    const best = layoutFor(n);
    if (!best) return;
    const capH = best.capH;
    const tw = Math.floor(best.s);
    const th = Math.floor(best.s * 0.8 + capH);
    el.style.gridTemplateColumns = `repeat(${best.c}, ${tw}px)`;
    el.style.gridTemplateRows = `repeat(${best.r}, ${th}px)`;
    el.style.setProperty('--capfs', `${Math.max(10, Math.min(capH * 0.36, tw / 15))}px`);
  }
  addEventListener('resize', () => renderWall());
  document.addEventListener('fullscreenchange', () => setTimeout(() => renderWall(), 100));

  // Full-screen celebration for each winner, one after another.
  const queue = [];
  let showing = false;
  function celebrate(fx) {
    queue.push(fx);
    if (!showing) next();
  }
  function next() {
    const fx = queue.shift();
    const box = $('#celebrate');
    if (!fx) { box.hidden = true; showing = false; return; }
    showing = true;
    const colors = ['#ffd93d', '#d62839', '#ffffff', '#7cf0ff', '#9fff7a'];
    let conf = '';
    for (let i = 0; i < 70; i++) conf += `<i class="conf" style="left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-duration:${2.2 + Math.random() * 2}s;animation-delay:${Math.random() * 0.8}s"></i>`;
    box.innerHTML = `${conf}<div><div class="word">${fx.kind === 'blackout' ? 'BLACKOUT!' : 'BINGO!'}</div><div class="who">${esc(fx.name)}</div><div class="place">✓ Confirmed · ${ordinal(fx.place)} place</div></div>`;
    box.hidden = false;
    setTimeout(next, queue.length > 3 ? 2200 : 4500); // speed up if many winners arrive at once
  }
  // Small, non-blocking note at the top of the screen.
  function ping(text) {
    const el = document.createElement('div');
    el.className = 'ping';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 5000);
  }
  function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

  // Full screen + hide the cursor when idle
  const fsBtn = $('#fsBtn');
  fsBtn.addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}));
  document.addEventListener('fullscreenchange', () => { fsBtn.hidden = !!document.fullscreenElement; });
  document.addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') fsBtn.click(); });
  let idle;
  document.addEventListener('mousemove', () => {
    document.body.classList.remove('idle');
    if (!document.fullscreenElement) fsBtn.hidden = false;
    clearTimeout(idle);
    idle = setTimeout(() => { document.body.classList.add('idle'); if (document.fullscreenElement) fsBtn.hidden = true; }, 2500);
  });
})();
