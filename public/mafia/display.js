// Public Story Display. Receives displayView only (sanitized on the server).
(function () {
  const { $, esc, code, hashParam, portrait, setPhotoAuth, sceneHTML, syncClock, remainingMs, fmt, announce, PHASE_LABEL, factionLabel, setGang, isCriminal } = Noir;
  const artOf = (role) => (S && S.guide.find((r) => r.id === role) || {}).art || (role && role !== 'mafioso' ? `/mafia/cards/${role}.jpg` : '');
  const CODE = code();
  const KEY = hashParam('d');
  setPhotoAuth(CODE, 'd=' + encodeURIComponent(KEY));
  const socket = io('/mafia');
  let S = null, lastN = 0, lastPhase = '';

  $('#atmo').innerHTML = sceneHTML();
  $('#code').textContent = CODE;

  const ICON = {
    sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
    moon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/></svg>',
    scale: '<svg viewBox="0 0 24 24"><path d="M12 3v18M7 21h10M4 7h16M6 7l-3 7a3 3 0 0 0 6 0zM18 7l-3 7a3 3 0 0 0 6 0z"/></svg>',
    door: '<svg viewBox="0 0 24 24"><path d="M5 21V4h11v17M3 21h18M13 12h.01"/></svg>',
    crown: '<svg viewBox="0 0 24 24"><path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/></svg>',
  };
  const iconFor = (p) => ({ LOBBY: 'door', INTRO: 'door', NIGHT: 'moon', DAWN: 'sun', DISCUSSION: 'sun', NOMINATION: 'scale', VOTING: 'scale', ELIMINATION: 'scale', GAME_OVER: 'crown' }[p]);
  const CYCLE = ['NIGHT', 'DAWN', 'DISCUSSION', 'NOMINATION', 'VOTING', 'ELIMINATION'];

  function auth() {
    socket.emit('display:auth', { code: CODE, key: KEY }, (r) => {
      if (!r || !r.ok) { $('#bad').hidden = false; return; }
      $('#bad').hidden = true;
      render(r.state);
    });
  }
  socket.on('connect', auth);
  socket.on('state', render);
  socket.on('fx', (fx) => {
    if ((fx.type === 'dawn' || fx.type === 'verdict') && fx.victim) showReveal(fx.victim, fx.type === 'dawn' ? 'Found at dawn' : 'Eliminated by the town');
  });

  function chapter(s) {
    if (s.phase === 'LOBBY') return s.title;
    if (s.phase === 'INTRO') return 'Prologue';
    if (s.phase === 'GAME_OVER') return 'Epilogue';
    return s.phase === 'NIGHT' ? `Night ${s.round}` : `Day ${s.round}`;
  }
  const bigLabel = (s) => ({ NIGHT: 'Night phase', DAWN: 'Day phase', DISCUSSION: 'Day phase', NOMINATION: 'Day phase', VOTING: 'Day phase', ELIMINATION: 'Verdict' }[s.phase] || '');

  function render(s) {
    if (!s) return;
    S = s; syncClock(s.serverNow);
    document.body.classList.toggle('night', s.phase === 'NIGHT');
    document.body.classList.toggle('lobby', s.phase === 'LOBBY');
    $('#chapter').textContent = chapter(s);
    if (s.narration.n !== lastN) {
      lastN = s.narration.n;
      for (const el of [$('#title'), $('#narr')]) { el.classList.remove('fade'); void el.offsetWidth; el.classList.add('fade'); }
    }
    setGang(s.rules.gangName);
    $('#title').textContent = s.narration.title;
    $('#narr').textContent = s.narration.text;
    if (s.phase !== lastPhase) { announce(`${PHASE_LABEL[s.phase]}. ${s.narration.title}`); lastPhase = s.phase; }
    $('#phIcon').innerHTML = ICON[iconFor(s.phase)] || '';
    $('#phLabel').textContent = s.phase === 'GAME_OVER' ? 'Game over' : (s.phase === 'NIGHT' ? 'Nighttime' : s.phase === 'LOBBY' || s.phase === 'INTRO' ? PHASE_LABEL[s.phase] : 'Daytime');
    // Timeline
    const items = s.phase === 'LOBBY' || s.phase === 'INTRO' ? ['LOBBY', 'INTRO', 'NIGHT', 'DAWN', 'DISCUSSION'] : s.phase === 'GAME_OVER' ? ['ELIMINATION', 'GAME_OVER'] : CYCLE;
    const at = items.indexOf(s.phase);
    $('#timeline').innerHTML = items.map((p, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}">${PHASE_LABEL[p]}${i === at ? '<span class="sr"> (now)</span>' : ''}</li>`).join('');
    const nm = (id, k) => (k > 1 ? (id === 'mafioso' ? 'Mafiosi' : (s.guide.find((r) => r.id === id) || { name: id }).name + 's') : (s.guide.find((r) => r.id === id) || { name: id }).name);
    $('#deck').innerHTML = s.mystery ? 'In this city:<br><b>Mystery</b> · the roles are secret' : s.deck ? 'In this city:<br>' + Object.entries(s.deck).filter(([, k]) => k).map(([id, k]) => `<b>${k}</b> ${esc(nm(id, k))}`).join(' · ') : '';
    $('#pause').hidden = !s.paused;
    panel(s);
    people(s);
    tick();
  }

  function panel(s) {
    const P = (id) => s.players.find((p) => p.id === id) || { name: '?' };
    let h = '';
    if (s.phase === 'LOBBY') {
      const url = `${location.host}/join/${s.code}`;
      // The seat row is hidden in the lobby so nothing can ever cover the QR code; newest arrivals are listed here instead.
      const recent = s.players.slice(-12).reverse();
      const more = s.players.length - recent.length;
      h = `<div class="join"><img src="/qr/${s.code}.svg" alt="QR code to join"><div class="jside"><div class="eyebrow">Room code</div><div class="code num">${esc(s.code)}</div><div class="url">${esc(url)}</div><div class="cnt">${s.players.length} ${s.players.length === 1 ? 'player has' : 'players have'} taken a seat</div>${recent.length ? `<ul class="arrivals">${recent.map((p) => `<li>${portrait(p)}<span>${esc(p.name)}</span></li>`).join('')}${more > 0 ? `<li class="more">+${more} more</li>` : ''}</ul>` : ''}</div></div>`;
    } else if (s.phase === 'INTRO') {
      h = `<div class="big-note">${s.check.alive} players · roles dealt in secret</div>${s.mystery ? '' : cast(s)}`;
    } else if (s.phase === 'NIGHT') {
      h = '<div class="big-note">The city sleeps. Eyes closed, phones low.</div>';
    } else if (s.phase === 'NOMINATION') {
      const noms = Object.entries(s.nominations).sort((a, b) => b[1] - a[1]);
      h = noms.length ? `<div class="ballot">${noms.map(([id, k]) => `<div class="cand">${portrait(P(id))}<div class="nm">${esc(P(id).name)}</div><div class="ct num">${k}/${s.threshold}</div></div>`).join('')}</div>` : '<div class="big-note">No nominations yet</div>';
    } else if (s.phase === 'VOTING') {
      h = `<div class="ballot">${s.ballot.map((id) => `<div class="cand">${portrait(P(id))}<div class="nm">${esc(P(id).name)}</div></div>`).join('')}</div><div class="big-note num" style="flex-basis:100%;max-width:max-content">${s.votesIn} of ${s.check.alive} votes in</div>`;
    } else if (s.phase === 'ELIMINATION' && s.tally) {
      if (s.tally.counts) {
        const max = Math.max(1, ...Object.values(s.tally.counts));
        h = `<div class="ballot">${Object.entries(s.tally.counts).map(([id, k]) => `<div class="cand ${s.tally.result === id ? 'win' : ''}">${portrait(P(id))}<div class="nm">${esc(P(id).name)}</div><div class="ct num">${k}</div><div class="bar"><i style="width:${(k / max) * 100}%"></i></div></div>`).join('')}</div>${s.rules.allowAbstain ? `<p class="muted" style="font-size:1.6em;flex-basis:100%;margin:0">${s.tally.abstain} abstained</p>` : ''}`;
      }
    } else if (s.phase === 'GAME_OVER') {
      h = `<div class="final">${s.players.map((p) => `<div class="row f-${p.revealed ? esc(p.revealed.faction) : ''}">${p.revealed && artOf(p.revealed.role) ? `<img src="${esc(artOf(p.revealed.role))}" alt="">` : portrait(p)}<div>${esc(p.name)}<small>${p.revealed ? esc(p.revealed.roleName || factionLabel(p.revealed.faction)) : ''}${p.alive ? '' : ' · eliminated'}</small></div></div>`).join('')}</div>`;
    }
    $('#panel').innerHTML = h;
  }
  // The roles in play, as a row of cards (counts only; never who holds them).
  function cast(s) {
    return `<div class="cast">${s.guide.map((r) => `<figure class="f-${esc(r.faction)}">${r.art ? `<img src="${esc(r.art)}" alt="">` : '<span class="noimg">♠</span>'}<figcaption>${r.count > 1 ? `${r.count}× ` : ''}${esc(r.name)}</figcaption></figure>`).join('')}</div>`;
  }

  function people(s) {
    const n = s.players.length;
    const box = $('#people');
    box.hidden = s.phase === 'GAME_OVER' || s.phase === 'LOBBY' || n === 0;
    const z = n > 24 ? 3.4 : n > 16 ? 4.2 : 5.6;
    box.style.setProperty('--pz-d', z + 'em');
    box.style.setProperty('--w', (z + 1.8) + 'em');
    box.innerHTML = s.players.map((p) => {
      const st = !p.alive ? (p.revealed ? esc(p.revealed.roleName || factionLabel(p.revealed.faction)) : 'Eliminated') : '';
      return `<div class="person ${p.alive ? '' : 'dead'} ${p.revealed && isCriminal(p.revealed.faction) ? 'mafia' : ''}">${portrait(p)}<span class="nm">${esc(p.name)}</span>${st ? `<span class="st">${p.alive ? '' : '✕ '}${st}</span>` : ''}</div>`;
    }).join('');
  }

  function tick() {
    if (!S) return;
    const ms = remainingMs(S.timer);
    const el = $('#timer');
    if (ms == null) { el.textContent = ''; return; }
    el.textContent = ms === 0 ? "Time's up" : fmt(ms);
    el.classList.toggle('low', ms <= 10000);
  }
  setInterval(tick, 250);

  let revealTimer;
  function showReveal(v, label) {
    const box = $('#reveal');
    const r = v.revealed;
    const what = r ? (r.roleName ? `They were the ${r.roleName}` : r.faction === 'town' ? 'They were with the town' : r.faction === 'neutral' ? 'They played for themselves' : `They were ${factionLabel(r.faction)}`) : 'Their secret goes with them';
    box.innerHTML = `<div class="reveal-card ${r && artOf(r.role) ? 'has-art' : ''}"><span class="lbl">${esc(label)}</span>${portrait((S && S.players.find((x) => x.id === v.id)) || v)}${r && artOf(r.role) ? `<img class="rart" src="${esc(artOf(r.role))}" alt="${esc(r.roleName)} card">` : ''}<div class="who">${esc(v.name)}</div><div class="what">${esc(what)}</div></div>`;
    box.hidden = false;
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => { box.hidden = true; }, 7000);
  }

  // Full screen + hide the cursor when idle
  const fs = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  $('#fs').onclick = fs;
  document.addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') fs(); });
  let idle;
  document.addEventListener('mousemove', () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 2500); });
})();
