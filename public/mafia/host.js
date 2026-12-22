// Game Master dashboard. Receives hostView: public state plus counts. When the Game Master also plays (or only
// organizes) it never receives roles. In "Game Master only" mode the GM isn't playing, so the server adds every
// player's role (state.roles) and who has finished the night (state.acted); nothing else secret is sent.
(function () {
  const { $, $$, esc, code, hashParam, portrait, setPhotoAuth, sceneHTML, syncClock, remainingMs, fmt, toast, announce, connBanner, call, PHASE_LABEL, factionLabel, setGang, guideHTML } = Noir;
  const CODE = location.pathname.startsWith('/room/') ? code() : '';
  let KEY = hashParam('k');
  let S = null, displayKey = '', evTab = 'log', lastPhase = '', showRoles = true;
  try { showRoles = localStorage.getItem('mf:gmRoles') !== 'hide'; } catch (e) {}

  const PH = ['LOBBY', 'INTRO', 'NIGHT', 'DAWN', 'DISCUSSION', 'NOMINATION', 'VOTING', 'ELIMINATION', 'GAME_OVER'];

  // ── Settings form (create + lobby edits) ──
  function readForm() {
    return {
      title: $('#title').value,
      mode: ($$('input[name=mode]').find((r) => r.checked) || {}).value,
      config: {
        city: $('#city').value, preset: $('#preset').value,
        custom: Object.fromEntries($$('#customRoles input').map((i) => [i.dataset.role, i.type === 'checkbox' ? (i.checked ? 1 : 0) : +i.value || 0])),
        gangName: $('#gang').value === '__custom' ? ($('#gangCustom').value.trim() || 'Mafia') : $('#gang').value,
        revealMode: $('#reveal').value, tieRule: $('#tie').value, nominationThreshold: +$('#thr').value, tallyDisplay: $('#tally').value,
        allowAbstain: $('#abst').checked, detectiveFirstNight: $('#detN1').checked, nurseSelf: $('#nSelf').checked, nurseRepeat: $('#nRep').checked,
        discussionSec: Math.round(+$('#tDisc').value * 60), nominationSec: +$('#tNom').value, votingSec: +$('#tVote').value, nightSec: +$('#tNight').value,
      },
    };
  }
  function fillForm(s) {
    const c = s.config;
    $('#title').value = s.title; $('#city').value = c.city; $('#preset').value = c.preset;
    $$('input[name=mode]').forEach((r) => { r.checked = r.value === s.mode; });
    $$('#customRoles input').forEach((i) => { if (i.type === 'checkbox') i.checked = !!c.custom[i.dataset.role]; else i.value = c.custom[i.dataset.role] || 0; });
    if (GANG_NAMES.includes(c.gangName)) { $('#gang').value = c.gangName; $('#gangCustom').hidden = true; } else { $('#gang').value = '__custom'; $('#gangCustom').hidden = false; $('#gangCustom').value = c.gangName; }
    $('#reveal').value = c.revealMode; $('#tie').value = c.tieRule; $('#thr').value = c.nominationThreshold; $('#tally').value = c.tallyDisplay;
    $('#abst').checked = c.allowAbstain; $('#detN1').checked = c.detectiveFirstNight; $('#nSelf').checked = c.nurseSelf; $('#nRep').checked = c.nurseRepeat;
    $('#tDisc').value = c.discussionSec / 60; $('#tNom').value = c.nominationSec; $('#tVote').value = c.votingSec; $('#tNight').value = c.nightSec;
    presetUI();
  }
  // Presets, roles and gang names come from the server catalog (/api/mafia/catalog).
  let PRESETS = {}, ROLES = [], GANG_NAMES = ['Mafia'];
  function presetUI() {
    const v = PRESETS[$('#preset').value] || {};
    $('#presetBlurb').textContent = v.blurb || '';
    $('#customBox').hidden = $('#preset').value !== 'custom';
    checkDeck();
  }
  // Live deck check: the server runs the same validation it uses when the game starts.
  let deckT, deckN = 0;
  function checkDeck() {
    clearTimeout(deckT);
    deckT = setTimeout(async () => {
      const n = S && S.phase === 'LOBBY' && S.players.length ? S.players.length : +$('#planN').value || 0;
      const seq = ++deckN;
      const r = await fetch('/api/mafia/deck', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ players: n, config: readForm().config }) }).then((x) => x.json()).catch(() => null);
      if (!r || seq !== deckN) return;
      const nm = (id) => (ROLES.find((x) => x.id === id) || { name: id }).name;
      const fac = (f) => Object.entries(r.counts).filter(([id]) => (ROLES.find((x) => x.id === id) || {}).faction === f).reduce((a, [, k]) => a + k, 0);
      const sides = r.hidden ? '' : ['town', 'mafia', 'yakuza', 'neutral'].filter((f) => fac(f)).map((f) => `<span class="side f-${f}">${esc(factionLabel(f))} <b>${fac(f)}</b></span>`).join('');
      const list = r.hidden ? 'Secret (Mystery)' : Object.entries(r.counts).filter(([, k]) => k).map(([id, k]) => `${k > 1 ? k + '× ' : ''}${esc(nm(id))}`).join(' · ');
      $('#deckCheck').className = 'deckcheck ' + (r.errors.length ? 'bad' : r.warnings.length ? 'warn' : 'ok');
      $('#deckCheck').innerHTML = `<div class="dk-head"><b>${r.errors.length ? '✕ This deck can’t start' : r.warnings.length ? '! Playable, with notes' : '✓ Deck is valid'}</b><span class="muted small">for ${r.players} player${r.players === 1 ? '' : 's'}</span></div>${sides ? `<div class="sides">${sides}</div>` : ''}<p class="small" style="margin:6px 0 0">${list}</p>${[...r.errors.map((e) => `<li class="e">${esc(e)}</li>`), ...r.warnings.map((e) => `<li>${esc(e)}</li>`)].length ? `<ul>${[...r.errors.map((e) => `<li class="e">${esc(e)}</li>`), ...r.warnings.map((e) => `<li>${esc(e)}</li>`)].join('')}</ul>` : ''}`;
      $('#createBtn').disabled = !S && r.errors.length > 0 && r.players >= 5;
      const cb = $('#cbStatus');
      cb.className = 'cb-status ' + (r.errors.length ? 'bad' : r.warnings.length ? 'warn' : 'ok');
      cb.innerHTML = `<b>${r.errors.length ? '✕ Fix the deck first' : r.warnings.length ? '! Deck playable, with notes' : '✓ Ready'}</b> <span class="muted">· ${esc((PRESETS[$('#preset').value] || {}).label || '')} · ${r.players} players${r.errors.length ? ` · ${esc(r.errors[0])}` : ''}</span>`;
    }, 150);
  }
  function gangUI() {
    $('#gangCustom').hidden = $('#gang').value !== '__custom';
    setGang($('#gang').value === '__custom' ? ($('#gangCustom').value.trim() || 'Mafia') : $('#gang').value);
    $('#roleGuide').innerHTML = guideHTML(ROLES);
  }
  const catalogReady = fetch('/api/mafia/catalog').then((r) => r.json()).then((c) => {
    PRESETS = c.presets; ROLES = c.roles; GANG_NAMES = c.gangNames;
    $('#preset').innerHTML = Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${esc(v.label)}${v.min ? ` (${v.min}–${v.max} players)` : ''}</option>`).join('');
    $('#preset').value = 'standard';
    $('#gang').innerHTML = GANG_NAMES.map((g) => `<option>${esc(g)}</option>`).join('') + '<option value="__custom">Your own name…</option>';
    // Role picker grouped like the cards: Civilian leaders, specialists; Mafia mobsters, thugs; rival gang; independents.
    const groups = [['town', 'Leader', 'Civilian leaders'], ['town', 'Specialist', 'Civilian specialists'], ['mafia', 'Mobster', 'Mobsters'], ['mafia', 'Thug', 'Thugs'], ['yakuza', null, 'Rival gang'], ['neutral', null, 'Independents']];
    const start = { godfather: 1, thug: 1, detective: 1, nurse: 1 };
    $('#customRoles').innerHTML = groups.map(([f, cat, label]) => `<h4 data-f="${f}" class="f-${f}">${esc(label)}</h4><div class="picks">${ROLES.filter((r) => r.faction === f && (!cat || r.category === cat)).map((r) => r.multi
      ? `<label class="pick f-${f}">${r.art ? `<img src="${esc(r.art)}" alt="" loading="lazy">` : ''}<span><b>${esc(r.name)}</b><small>${esc(r.summary)}</small></span><input type="number" min="0" max="20" value="${start[r.id] || 0}" data-role="${r.id}" aria-label="How many ${esc(r.name)}s"></label>`
      : `<label class="pick f-${f}">${r.art ? `<img src="${esc(r.art)}" alt="" loading="lazy">` : ''}<span><b>${esc(r.name)}</b><small>${esc(r.summary)}</small></span><input type="checkbox" data-role="${r.id}" ${start[r.id] ? 'checked' : ''} aria-label="Use the ${esc(r.name)}"></label>`).join('')}</div>`).join('');
    $('#customRoles').addEventListener('input', checkDeck);
    presetUI(); gangUI();
  }).catch(() => { $('#serr').textContent = 'Could not load the role list. Reload the page.'; });
  $('#preset').addEventListener('change', presetUI);
  $('#planN').addEventListener('input', checkDeck);
  $('#gang').addEventListener('change', gangUI);
  $('#gangCustom').addEventListener('input', gangUI);
  $('#code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); });

  $('#sf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#createBtn');
    $('#serr').textContent = '';
    if (S) { // editing settings in the lobby
      const r = await call(socket, 'host:config', readForm(), btn);
      if (!r.ok) return ($('#serr').textContent = r.error);
      toast('Settings saved.'); showDash();
      return;
    }
    btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
    const body = { ...readForm(), code: $('#code').value };
    const res = await fetch('/api/mafia/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    btn.removeAttribute('aria-busy'); btn.disabled = false;
    const j = res ? await res.json().catch(() => ({})) : { error: 'No connection. Try again.' };
    if (!res || !res.ok) return ($('#serr').textContent = j.error || 'Could not create the room.');
    try {
      const list = JSON.parse(localStorage.getItem('mf:rooms') || '[]').filter((x) => x.code !== j.code);
      list.unshift({ code: j.code, key: j.hostKey, title: body.title, at: Date.now() });
      localStorage.setItem('mf:rooms', JSON.stringify(list.slice(0, 12)));
    } catch (err) { /* ignore */ }
    location.href = `/room/${j.code}/host#k=${j.hostKey}`;
  });

  // ── Dashboard ──
  let socket;
  if (!CODE) { $('#setup').hidden = false; $('#createBtn').textContent = 'Create room'; return; }
  socket = io('/mafia');
  connBanner(socket);
  $('#atmo').innerHTML = sceneHTML();
  socket.on('connect', () => {
    socket.emit('host:auth', { code: CODE, key: KEY }, (r) => {
      if (!r || !r.ok) { $('#badKey').hidden = false; $('#dash').hidden = true; $('#setup').hidden = true; return; }
      displayKey = r.displayKey;
      setPhotoAuth(CODE, 'k=' + encodeURIComponent(KEY));
      $('#openScreen').hidden = $('#copyScreen').hidden = false;
      render(r.state);
      if ($('#setup').hidden) showDash();
    });
  });
  socket.on('state', render);
  const screenUrl = () => `${location.origin}/room/${CODE}/display#d=${displayKey}`;
  $('#openScreen').onclick = () => window.open(screenUrl(), 'mafia-screen');
  $('#copyScreen').onclick = () => navigator.clipboard.writeText(screenUrl()).then(() => toast('Big-screen link copied.'), () => prompt('Big-screen link', screenUrl()));
  function showDash() { $('#setup').hidden = true; $('#dash').hidden = false; }
  $('#settingsBtn').onclick = () => {
    if (S.phase !== 'LOBBY') return toast('Settings lock when the game starts.', true);
    catalogReady.then(() => fillForm(S)); $('#codeField').hidden = true; $('#createBtn').textContent = 'Save settings';
    $('#setup').hidden = false; $('#dash').hidden = true; $('.intro h2').textContent = 'Game settings';
  };

  function dialog(title, html, yes = 'Continue') {
    const d = $('#dlg');
    $('#dTitle').textContent = title; $('#dBody').innerHTML = html; $('#dYes').textContent = yes;
    return new Promise((res) => {
      $('#dYes').onclick = () => { d.close(); res(true); };
      $('#dNo').onclick = () => { d.close(); res(false); };
      d.oncancel = () => res(false);
      d.showModal();
    });
  }

  function render(s) {
    if (!s) return;
    S = s; syncClock(s.serverNow);
    setGang(s.rules.gangName);
    document.title = `${s.code} · ${s.title} – Mafia GM`;
    $('#roomTitle').textContent = `Game room: ${s.code}`;
    $('#live').className = 'pill ' + (s.phase === 'GAME_OVER' ? 'bad' : 'ok');
    $('#live').innerHTML = `<span class="dot ${s.phase === 'GAME_OVER' ? '' : 'on'}"></span>${s.phase === 'GAME_OVER' ? 'Finished' : s.paused ? 'Paused' : 'Live'}`;
    $('#rules').textContent = `${s.ruleset} · ${s.mode === 'host_player' ? 'GM plays too' : s.mode === 'organizer_only' ? 'Organizer' : 'GM only'}`;
    if (s.phase !== lastPhase) { announce(`Phase: ${PHASE_LABEL[s.phase]}`); lastPhase = s.phase; }
    // Track
    const at = PH.indexOf(s.phase);
    $('#track').innerHTML = PH.map((p, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}" ${i === at ? 'aria-current="step"' : ''}>${PHASE_LABEL[p]}</li>`).join('');
    // Stage card
    document.body.classList.toggle('night', s.phase === 'NIGHT');
    $('#hChap').textContent = s.phase === 'NIGHT' ? `Night ${s.round}` : s.round ? `Day ${s.round}` : s.title;
    $('#hTitle').textContent = s.narration.title;
    $('#hNarr').textContent = s.narration.text;
    $('#check').innerHTML = checkHTML(s);
    // Players: public status, plus every role when the Game Master isn't playing (server decides; see hostView)
    $('#plCount').textContent = `(${s.check.alive}/${s.players.length} alive)`;
    const R = s.roles;
    $('#roleBar').hidden = !R;
    // Night sequence and the last night's resolution (only for a Game Master who isn't playing)
    const plan = showRoles && s.nightPlan, rep = showRoles && s.nightReports && s.nightReports.at(-1);
    $('#nightBox').innerHTML = (plan ? `<div class="card nightplan"><p class="eyebrow">Night ${s.round} · resolution order</p><ol>${plan.map((r) => `<li class="${r.done ? 'done' : ''} f-${esc(r.faction)}"><span class="rl">${esc(r.role)}</span><span class="who">${esc(r.player)}</span><span class="what">${esc(r.action)}${r.choice ? `: <b>${esc(r.choice)}</b>` : ' <i>…choosing</i>'}</span></li>`).join('')}</ol><small class="muted">Everything resolves at once when you wake the city: blocks and jail first, then protection and investigations, then attacks.</small></div>` : '')
      + (rep && s.phase !== 'NIGHT' && s.phase !== 'LOBBY' && rep.round === s.round ? `<details class="card nightplan" open><summary class="eyebrow">What happened on night ${rep.round}</summary><ol>${rep.lines.map((l) => `<li>${l.actor ? `<span class="rl">${esc(l.role)}</span><span class="who">${esc(l.actor)}</span>` : '<span class="rl">Result</span><span class="who"></span>'}<span class="what">${esc(l.text)}</span></li>`).join('')}</ol></details>` : '');
    if (R) { $('#roleToggle').textContent = showRoles ? 'Hide roles' : 'Show roles'; $('#roleToggle').setAttribute('aria-pressed', String(showRoles)); }
    $('#plist').innerHTML = s.players.map((p) => {
      let st = p.online ? 'online' : 'offline';
      if (s.phase === 'LOBBY') st += p.ready ? ' · ready' : ' · not ready';
      if (s.phase === 'INTRO') st += p.seenRole ? ' · seen role' : ' · hasn’t looked yet';
      if (!p.alive) st = (p.out === 'left' ? 'left' : 'eliminated') + (p.revealed ? ` · ${p.revealed.roleName || factionLabel(p.revealed.faction)}` : '');
      if (s.phase === 'GAME_OVER' && p.revealed) st = `${p.revealed.roleName} · ${p.alive ? 'survived' : 'eliminated'}`;
      if (p.bot) st = 'practice bot · ' + st.replace(/^(online|offline) · ?/, '');
      const btn = s.phase === 'LOBBY' ? `<button data-kick="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">Remove</button>` : (p.alive && s.phase !== 'GAME_OVER' ? `<button data-left="${esc(p.id)}" aria-label="Mark ${esc(p.name)} as left">Player left</button>` : '');
      const role = R && R[p.id];
      if (s.acted && p.id in s.acted) st += s.acted[p.id] ? ' · done for tonight ✓' : ' · still choosing';
      const tag = role ? `<span class="rtag f-${esc(role.faction)}" ${showRoles ? '' : 'hidden'}>${esc(role.name)} <i>${esc(factionLabel(role.faction))}</i></span>` : '';
      const rj = p.bot || s.phase === 'GAME_OVER' ? '' : `<button data-rejoin="${esc(p.id)}" aria-label="Rejoin code for ${esc(p.name)}" title="Lost connection? Show a QR code that puts ${esc(p.name)} back in their seat">Rejoin</button>`;
      return `<li class="${p.alive ? '' : 'dead'}"><span class="dot ${p.online ? 'on' : ''}" aria-hidden="true"></span>${portrait(p)}<span class="nm">${esc(p.name)}${tag}<small>${esc(st)}</small></span>${rj || btn ? `<span class="acts">${rj}${btn}</span>` : ''}</li>`;
    }).join('') || '<li class="muted">Nobody yet. Share the code.</li>';
    // Lobby box
    if (s.phase === 'LOBBY') {
      const d = s.deckPreview;
      const nm = (id) => (s.guide.find((r) => r.id === id) || { name: id }).name;
      const deck = d && d.hidden ? 'secret (Mystery)' : d ? Object.entries(d.counts).filter(([, k]) => k).map(([id, k]) => `${k} ${k > 1 ? nm(id) + 's' : nm(id)}`).join(' · ') : '';
      const bots = s.players.filter((p) => p.bot).length;
      const hint = s.mode === 'host_player' ? '<p class="small">Playing too? Join on <b>your phone</b> with this code. Your role stays on your phone; this dashboard never shows it.</p>' : s.mode === 'moderator_only' ? '<p class="small">You are not playing, so once roles are dealt this dashboard shows <b>everyone\'s role</b>. Keep this screen to yourself.</p>' : s.mode === 'organizer_only' ? '<p class="small">When the room is set up, use <b>More controls → Hand off control</b> to give the Game Master link to someone else. Your link then stops working.</p>' : '';
      $('#lobbyBox').innerHTML = `<div class="card lobby"><img src="/qr/${s.code}.svg" alt="QR code to join room ${esc(s.code)}"><div><p class="eyebrow">Players join at</p><div class="code num">${esc(s.code)}</div><p class="muted small">${esc(location.host)}/join/${esc(s.code)}</p><p class="deck">Deck for ${s.players.length}: <b>${esc(deck || '—')}</b></p>${hint}<p class="botrow"><button class="btn ghost" id="addBots" ${bots >= 15 ? 'disabled' : ''}>Add 5 practice bots</button><small class="muted">Testing alone? Bots join, act and vote by themselves. ${bots ? `${bots} in the room.` : ''}</small></p></div></div>`;
      $('#addBots').onclick = async (e) => { const r = await call(socket, 'host:addBots', { n: 5 }, e.currentTarget); if (!r.ok) toast(r.error, true); else toast('Practice bots joined.'); };
    } else $('#lobbyBox').innerHTML = '';
    // Warnings / blockers (counts and rule problems only)
    const w = $('#warns');
    if (s.blockers.length) { w.className = 'warns'; w.innerHTML = `<b>Can’t continue yet</b><ul>${s.blockers.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`; }
    else if (s.warnings.length) { w.className = 'warns soft'; w.innerHTML = `<b>Before you continue</b><ul>${s.warnings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`; }
    else w.innerHTML = '';
    // Controls
    const nb = $('#nextBtn');
    const label = s.phase === 'LOBBY' ? 'Deal roles & begin' : s.phase === 'GAME_OVER' ? 'Game over' : s.next === 'DAWN' ? 'Wake the city (resolve night) →' : s.next === 'ELIMINATION' ? 'Close voting & count →' : s.phase === 'NOMINATION' && s.next === 'NIGHT' ? 'End day without a vote →' : `Next: ${PHASE_LABEL[s.next]} →`;
    nb.textContent = label;
    nb.disabled = s.phase === 'GAME_OVER' || !!s.blockers.length || s.paused;
    $('#pauseBtn').textContent = s.paused ? 'Resume' : 'Pause';
    $('#pauseBtn').disabled = s.phase === 'GAME_OVER';
    $('#extBtn').disabled = s.phase === 'GAME_OVER' || s.phase === 'LOBBY';
    $('#settingsBtn').disabled = s.phase !== 'LOBBY';
    $('#endBtn').disabled = s.phase === 'GAME_OVER';
    $('#handoffBtn').hidden = s.mode !== 'organizer_only';
    renderFeed();
    tick();
  }
  function checkHTML(s) {
    const c = s.check;
    const meter = (a, b, label) => `<span>${label}</span><span class="meter" aria-hidden="true"><i style="width:${b ? (a / b) * 100 : 0}%"></i></span><span class="num">${a} / ${b}</span>`;
    switch (s.phase) {
      case 'LOBBY': return meter(c.ready, c.total, 'Ready');
      case 'INTRO': return meter(c.seen, c.total, 'Seen their role');
      case 'NIGHT': return meter(c.done, c.alive, 'Finished tonight');
      case 'NOMINATION': return meter(c.nominated, c.alive, 'Nominated');
      case 'VOTING': return meter(c.voted, c.alive, 'Voted');
      case 'GAME_OVER': return s.outcome && s.outcome.winner ? `<span>${esc({ town: 'Town', mafia: factionLabel('mafia'), yakuza: 'Yakuza', psycho: 'The Psycho', loner: 'The Loner' }[s.outcome.winner] || 'Someone')} ${['mafia', 'yakuza'].includes(s.outcome.winner) ? 'win' : 'wins'}</span>` : '<span>Ended by host</span>';
      default: return '';
    }
  }
  function renderFeed() {
    const items = evTab === 'log' ? S.log : S.audit;
    $('#feed').innerHTML = items.slice().reverse().map((l) => `<li class="${l.kind === 'death' ? 'death' : ''}"><time>${new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>${esc(l.text)}</li>`).join('');
  }
  $$('.evtabs button').forEach((b) => b.addEventListener('click', () => {
    evTab = b.dataset.ev;
    $$('.evtabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    renderFeed();
  }));

  // Next: the server validates; warnings come back for an explicit confirm.
  $('#nextBtn').onclick = async () => {
    const btn = $('#nextBtn');
    let r = await call(socket, 'host:advance', { seq: S.seq }, btn);
    if (r.needsConfirm) {
      if (!(await dialog('Continue anyway?', `<ul>${r.warnings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`))) return;
      r = await call(socket, 'host:advance', { seq: S.seq, force: true }, btn);
    }
    if (!r.ok && !r.stale) toast(r.error, true);
  };
  $('#pauseBtn').onclick = async (e) => { const r = await call(socket, S.paused ? 'host:resume' : 'host:pause', {}, e.currentTarget); if (!r.ok) toast(r.error, true); };
  $('#extBtn').onclick = async (e) => { const r = await call(socket, 'host:extend', { sec: 60 }, e.currentTarget); if (!r.ok) toast(r.error, true); };
  $('#replayBtn').onclick = async (e) => { await call(socket, 'host:replay', {}, e.currentTarget); toast('Narration replayed on the big screen.'); };
  $('#editBtn').onclick = () => { $('#nT').value = S.narration.title; $('#nX').value = S.narration.text; $('#narrDlg').showModal(); };
  $('#nNo').onclick = () => $('#narrDlg').close();
  $('#nYes').onclick = async (e) => { const r = await call(socket, 'host:narrate', { title: $('#nT').value, text: $('#nX').value }, e.currentTarget); if (r.ok) $('#narrDlg').close(); else toast(r.error, true); };
  $('#endBtn').onclick = async () => {
    if (!(await dialog('End the game now?', 'Every role will be revealed to everyone. This can’t be undone.', 'End game'))) return;
    const r = await call(socket, 'host:end', { confirm: true }); if (!r.ok) toast(r.error, true);
  };
  $('#handoffBtn').onclick = async () => {
    if (!(await dialog('Hand off control?', 'You get a new Game Master link to give to the person running the game. <b>This page and your current link stop working.</b> You still won’t see any roles.', 'Create new link'))) return;
    const r = await call(socket, 'host:handoff', {});
    if (!r.ok) return toast(r.error, true);
    const url = `${location.origin}/room/${CODE}/host#k=${r.hostKey}`;
    try { localStorage.setItem('mf:rooms', JSON.stringify(JSON.parse(localStorage.getItem('mf:rooms') || '[]').filter((x) => x.code !== CODE))); } catch (e) {}
    document.body.innerHTML = `<main class="setup"><div class="card"><h2 class="serif">Control handed off</h2><p>Send this link to the new Game Master. It's the only working host link now.</p><p><input style="width:100%" readonly value="${esc(url)}" onclick="this.select()"></p><button class="btn gold" onclick="navigator.clipboard.writeText('${esc(url)}')">Copy link</button> <a class="btn ghost" href="/">Back to games</a></div></main>`;
  };
  $('#plist').addEventListener('click', async (e) => {
    const k = e.target.closest('[data-kick]'), l = e.target.closest('[data-left]'), rj = e.target.closest('[data-rejoin]');
    if (rj) return rejoin(S.players.find((x) => x.id === rj.dataset.rejoin));
    if (k) {
      const p = S.players.find((x) => x.id === k.dataset.kick);
      if (!(await dialog(`Remove ${p.name}?`, 'They leave the lobby and their seat stops working.', 'Remove'))) return;
      const r = await call(socket, 'host:kick', { playerId: p.id }); if (!r.ok) toast(r.error, true);
    }
    if (l) {
      const p = S.players.find((x) => x.id === l.dataset.left);
      if (!(await dialog(`Mark ${p.name} as left?`, `Use this only if ${esc(p.name)} has really left. They are removed from play like an elimination, and the reveal setting applies. It's written to the audit log.`, 'Mark as left'))) return;
      const r = await call(socket, 'host:left', { playerId: p.id, confirm: true }); if (!r.ok) toast(r.error, true);
    }
  });

  $('#roleToggle').onclick = () => {
    showRoles = !showRoles;
    try { localStorage.setItem('mf:gmRoles', showRoles ? 'show' : 'hide'); } catch (e) {}
    render(S);
  };
  // Rejoin: for a player who lost their seat on this device (new phone, other browser, cleared data, an in-app
  // QR scanner browser). A fresh link replaces the old one, so only whoever scans this QR code gets the seat.
  async function rejoin(p) {
    if (!p) return;
    if (!(await dialog(`Rejoin code for ${p.name}?`, `Use this when ${esc(p.name)} can't get back in on their own (reopening the join link on the same phone usually works). A new QR code is made for their seat; any old page they still have open stops working.`, 'Make QR code'))) return;
    const r = await call(socket, 'host:rejoin', { playerId: p.id, origin: location.origin });
    if (!r.ok) return toast(r.error, true);
    const d = $('#rejoinDlg');
    $('#rjName').textContent = r.name;
    $('#rjQr').innerHTML = r.svg;
    $('#rjUrl').value = r.url;
    d.showModal();
  }
  $('#rjCopy').onclick = () => { navigator.clipboard.writeText($('#rjUrl').value).then(() => toast('Link copied. Send it to that player only.')).catch(() => $('#rjUrl').select()); };
  $('#rjClose').onclick = () => { $('#rejoinDlg').close(); $('#rjQr').innerHTML = ''; $('#rjUrl').value = ''; };

  function tick() {
    if (!S) return;
    const ms = remainingMs(S.timer);
    $('#hTimer').textContent = ms == null ? '' : ms === 0 ? "Time's up" : fmt(ms);
    $('#hTimer').classList.toggle('low', ms != null && ms <= 10000);
  }
  setInterval(tick, 250);
  document.addEventListener('keydown', (e) => { if (e.key === 'n' && e.altKey) $('#nextBtn').click(); });
})();
