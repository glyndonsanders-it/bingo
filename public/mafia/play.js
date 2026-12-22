// Player mobile. Receives only this player's own view (playerView) from the server.
(function () {
  const { $, $$, esc, code, portrait, setPhotoAuth, syncClock, remainingMs, fmt, toast, announce, connBanner, call, PHASE_LABEL, factionLabel, setGang, isCriminal, guideHTML } = Noir;
  let CODE = code();

  // Keep the phone screen awake while a game is open (where the browser allows it), so nobody misses their turn.
  (function keepAwake() {
    if (!('wakeLock' in navigator)) return;
    let lock = null;
    const ask = () => { if (document.visibilityState === 'visible' && !lock) navigator.wakeLock.request('screen').then((l) => { lock = l; l.addEventListener('release', () => { lock = null; }); }).catch(() => {}); };
    document.addEventListener('visibilitychange', ask);
    document.addEventListener('pointerdown', ask, { passive: true });
    ask();
  })();
  const tokenKey = () => 'mf:' + CODE;
  // A rejoin link from the Game Master (…/play#t=TOKEN) puts this device back in that player's seat.
  const handed = new URLSearchParams(location.hash.slice(1)).get('t');
  if (handed && CODE) {
    try { localStorage.setItem(tokenKey(), handed); } catch (e) {}
    sessionStorage.setItem(tokenKey(), handed);
    history.replaceState(null, '', location.pathname);
  }
  let pendingPhoto = null; // chosen on the join form, sent once the seat exists
  const socket = io('/mafia');
  connBanner(socket);
  let S = null, tab = 'action', lastPhase = '', lastHist = 0, picked = null, pickedPart = null, picked2 = null, mode = null;

  // ── Join / resume ──
  function showJoin(msg) {
    $('#joinView').hidden = false; $('#gameView').hidden = true; $('#tabs').hidden = true;
    $('#jcode').value = CODE;
    if (msg) $('#jerr').textContent = msg;
    (CODE ? $('#jname') : $('#jcode')).focus();
  }
  $('#jcode').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); });
  $('#jf').addEventListener('submit', async (e) => {
    e.preventDefault();
    CODE = $('#jcode').value;
    if (!CODE) return ($('#jerr').textContent = 'Type the room code.');
    const r = await call(socket, 'player:join', { code: CODE, name: $('#jname').value }, $('#jbtn'));
    if (!r.ok) return ($('#jerr').textContent = r.error);
    try { localStorage.setItem(tokenKey(), r.token); } catch (err) { /* private mode: seat lasts this tab */ }
    sessionStorage.setItem(tokenKey(), r.token);
    setPhotoAuth(CODE, 't=' + encodeURIComponent(r.token));
    if (pendingPhoto) { uploadPhoto(pendingPhoto); pendingPhoto = null; }
    if (location.pathname !== `/room/${CODE}/play`) history.replaceState(null, '', `/room/${CODE}/play`);
    render(r.state);
  });
  function token() { try { return localStorage.getItem(tokenKey()) || sessionStorage.getItem(tokenKey()); } catch (e) { return sessionStorage.getItem(tokenKey()); } }
  function resume() {
    const t = CODE && token();
    if (!t) return showJoin();
    socket.emit('player:resume', { code: CODE, token: t }, (r) => {
      if (r && r.ok) { setPhotoAuth(CODE, 't=' + encodeURIComponent(t)); return render(r.state); }
      try { localStorage.removeItem(tokenKey()); } catch (e) {}
      showJoin(r && r.error === 'revoked' ? 'The host removed you from this room.' : handed ? 'That rejoin code has already been replaced. Ask the Game Master for a new one.' : '');
    });
  }
  socket.on('connect', resume);
  socket.on('state', render);
  socket.on('moved', () => { try { localStorage.removeItem(tokenKey()); } catch (e) {} sessionStorage.removeItem(tokenKey()); S = null; showJoin('Your seat moved to another device with a rejoin code from the Game Master.'); });
  socket.on('kicked', () => { try { localStorage.removeItem(tokenKey()); } catch (e) {} showJoin('The host removed you from this room.'); });
  socket.on('fx', (fx) => {
    if ((fx.type === 'dawn' || fx.type === 'verdict') && fx.victim && S && fx.victim.id === S.me.id) toast('You have been eliminated.', true);
  });
  socket.on('disconnect', () => setNet(false));
  socket.on('connect', () => setNet(true));
  function setNet(on) {
    $('#net').className = 'pill ' + (on ? 'ok' : 'bad');
    $('#net').innerHTML = `<span class="dot ${on ? 'on' : ''}"></span><span>${on ? 'Live' : 'Offline'}</span>`;
    $('#connInfo').textContent = on ? `Connected to room ${CODE}. Your seat is saved on this device, so you can close the page and come back.` : 'Reconnecting… your seat and choices are kept on the server.';
  }

  // ── Tabs ──
  $$('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  function setTab(t) {
    tab = t;
    $$('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    $$('.tab').forEach((s) => { s.hidden = s.id !== 'tab-' + t; });
    if (t === 'history' && S) { lastHist = S.me.history.length; badge(); }
  }
  function badge() {
    const b = $('#t-history');
    const has = S && S.me && S.me.history.length > lastHist && tab !== 'history';
    let dot = b.querySelector('.badge');
    if (has && !dot) { dot = document.createElement('span'); dot.className = 'badge'; dot.setAttribute('aria-label', 'new'); b.appendChild(dot); }
    if (!has && dot) dot.remove();
  }

  // ── Confirm dialog ──
  function confirmBox(title, text, yes = 'Confirm') {
    const d = $('#confirm');
    $('#cTitle').textContent = title; $('#cText').textContent = text; $('#cYes').textContent = yes;
    return new Promise((res) => {
      $('#cYes').onclick = () => { d.close(); res(true); };
      $('#cNo').onclick = () => { d.close(); res(false); };
      d.oncancel = () => res(false);
      d.showModal();
    });
  }

  // ── Render ──
  function render(s) {
    if (!s) return;
    S = s; syncClock(s.serverNow); setGang(s.rules && s.rules.gangName);
    if (!s.me) return showJoin('Your seat is no longer in this game.');
    $('#joinView').hidden = true; $('#gameView').hidden = false; $('#tabs').hidden = false;
    $('#who').textContent = s.me.name + (s.me.alive ? '' : ' · eliminated');
    if (s.phase !== lastPhase) {
      announce(`${PHASE_LABEL[s.phase]}: ${s.narration.title}`);
      if (s.phase === 'INTRO' && !s.me.seenRole) setTab('role');
      else if (lastPhase) setTab('action');
      lastPhase = s.phase; picked = null; pickedPart = null; picked2 = null; mode = null;
      if (navigator.vibrate && ['NIGHT', 'VOTING', 'NOMINATION'].includes(s.phase) && s.me.alive) navigator.vibrate(120);
    }
    $('#chap').textContent = s.phase === 'NIGHT' ? `Night ${s.round}` : s.round ? `Day ${s.round}` : s.title;
    $('#phTitle').textContent = s.narration.title;
    $('#phNarr').textContent = s.phase === 'LOBBY' ? 'Waiting for the game to begin.' : s.narration.text;
    renderAction(s);
    renderRole(s);
    $('#history').innerHTML = s.me.history.length ? s.me.history.slice().reverse().map((h) => `<li><time>${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>${esc(h.text)}</li>`).join('') : '<li class="empty">Nothing yet. Results of your night actions appear here.</li>';
    $('#log').innerHTML = s.log.slice().reverse().map((l) => `<li class="${l.kind === 'death' ? 'death' : ''}"><time>${new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>${esc(l.text)}</li>`).join('');
    badge();
    tick();
  }

  const state = (cls, icon, title, text) => `<div class="state ${cls}" role="status"><span class="ic" aria-hidden="true">${icon}</span><div><b>${esc(title)}</b>${text ? `<span class="muted">${esc(text)}</span>` : ''}</div></div>`;
  const P = (id) => S.players.find((p) => p.id === id) || { name: '?' };
  function targetGrid(ids, { selected, locked, note, part } = {}) {
    return `<div class="targets" role="group">${ids.map((id) => `<button class="tgt" data-id="${esc(id)}" ${part ? `data-part="${part}"` : ''} aria-pressed="${selected === id}" ${locked ? 'disabled' : ''}>${portrait(P(id))}<span class="n">${esc(P(id).name)}${note && note[id] ? `<small>${esc(note[id])}</small>` : ''}</span></button>`).join('')}</div>`;
  }

  function renderAction(s) {
    const me = s.me;
    const box = $('#action');
    let h = '';
    if (s.paused) h += state('wait', '⏸', 'Paused', 'The Game Master paused the game.');
    if (!me.alive && s.phase !== 'GAME_OVER') {
      box.innerHTML = h + state('dead', '✕', 'You are eliminated', 'Stay quiet and watch the story unfold. You can follow the public log.');
      return;
    }
    switch (s.phase) {
      case 'LOBBY':
        h += state(me.ready ? 'ok' : 'wait', me.ready ? '✓' : '…', me.ready ? 'You are ready' : 'You’re in, ' + me.name, me.ready ? 'The Game Master starts the game when everyone is in.' : 'Tap “I’m ready” when you’re set.');
        h += `<button class="btn ${me.ready ? 'ghost' : 'gold'} big block" id="readyBtn">${me.ready ? 'Not ready yet' : 'I’m ready'}</button>`;
        h += `<div class="here"><p class="eyebrow">At the table · ${s.players.length}</p><ul>${s.players.map((p) => `<li class="${p.ready ? 'rd' : ''}">${portrait(p)}<span>${esc(p.name)}${p.id === me.id ? ' <small>(you)</small>' : ''}</span></li>`).join('')}</ul></div>`;
        h += `<ol class="howto"><li><b>Get a secret role.</b> It appears on this phone. Keep the screen to yourself.</li><li><b>At night,</b> everyone taps something on their phone, so nobody stands out.</li><li><b>By day,</b> talk, nominate suspects and vote someone out.</li></ol>`;
        break;
      case 'INTRO':
        h += me.seenRole ? state('ok', '✓', 'You know your role', 'Keep it secret. Night falls soon.') : state('wait', '!', 'Learn your role', 'Open “My role” and press and hold to reveal it.');
        if (!me.seenRole) h += '<button class="btn gold big block" data-go="role">See my role</button>';
        break;
      case 'NIGHT': h += nightHTML(s); break;
      case 'DAWN': h += state('wait', '☀', 'The city wakes', 'Listen to the Game Master. Discussion opens next.'); break;
      case 'DISCUSSION': h += state('wait', '🗣', 'Discuss', 'Talk it out. Nominations open next.'); break;
      case 'NOMINATION': {
        const mine = me.nomination && me.nomination.mine;
        const others = s.players.filter((p) => p.alive && p.id !== me.id).map((p) => p.id);
        const note = Object.fromEntries(Object.entries(s.nominations).map(([id, k]) => [id, `${k}/${s.threshold} nomination${s.threshold === 1 ? '' : 's'}`]));
        h += mine ? state('ok', '🔒', `You nominated ${P(mine).name}`, 'Locked. Waiting for the others.') : state('wait', '?', 'Nominate a suspect', 'Optional. Tap a name, then confirm.');
        h += targetGrid(others, { selected: mine || picked, locked: !!mine, note });
        if (!mine) h += `<button class="btn gold big block" id="submit" ${picked ? '' : 'disabled'}>Nominate${picked ? ' ' + esc(P(picked).name) : ''}</button>`;
        break;
      }
      case 'VOTING': {
        const mine = me.vote && me.vote.mine;
        h += mine ? state('ok', '🔒', mine === 'abstain' ? 'You abstained' : `You voted for ${P(mine).name}`, `Your vote is final. ${s.votesIn} of ${s.players.filter((p) => p.alive).length} votes in.`) : state('wait', '?', s.revote ? 'Second vote' : 'Cast your vote', 'Votes are secret and final.');
        h += targetGrid(s.ballot.filter((id) => id !== me.id || true), { selected: mine || picked, locked: !!mine });
        if (!mine) {
          h += `<button class="btn gold big block" id="submit" ${picked ? '' : 'disabled'}>Vote${picked ? ' for ' + esc(P(picked).name) : ''}</button>`;
          if (s.rules.allowAbstain) h += '<button class="btn ghost block" id="abstain" style="margin-top:10px">Abstain</button>';
        }
        break;
      }
      case 'ELIMINATION': h += state('wait', '⚖', s.narration.title, s.narration.text); break;
      case 'GAME_OVER': {
        const o = s.outcome || {};
        const myF = me.role && me.role.faction;
        const won = o.winner && (myF === o.winner || (me.role && me.role.id === o.winner) || (o.survivors || []).includes(me.id));
        h += `<div class="card result"><p class="eyebrow">${o.winner ? (won ? 'Victory' : 'Defeat') : 'Case closed'}</p><h3>${esc(s.narration.title)}</h3><p class="muted">${me.role ? `You were the ${esc(me.role.name)} (${factionLabel(myF)}).` : ''}</p></div>`;
        break;
      }
      default: break;
    }
    box.innerHTML = h;
    wireAction(s);
  }

  // Your gang: every teammate is shown by side only ("Mafia"), never by their exact card.
  function teamHTML(me, fam) {
    if (!me.team || !me.team.length) return `<div class="team"><b>Your ${fam}</b><p class="muted small" style="margin:4px 0 0">You are the only member. You work alone.</p></div>`;
    const side = esc(me.team[0].side || factionLabel(me.role.faction));
    return `<div class="team"><b>Your ${fam} · ${me.team.length + 1} members</b><ul class="mates">${[{ name: me.name + ' (you)', alive: me.alive, side: me.team[0].side }, ...me.team].map((t) => `<li class="${t.alive ? '' : 'out'}">${portrait(t.id ? P(t.id) : P(me.id))}<span>${esc(t.name)}${t.alive ? '' : ' <small>out</small>'}</span><em>${side}</em></li>`).join('')}</ul><p class="muted small" style="margin:6px 0 0">Everyone here shows as ${side}. Their exact cards stay secret, even from you.</p></div>`;
  }

  function nightHTML(s) {
    const n = s.me.night;
    if (!n) return state('wait', '☾', 'Night', 'Wait for the morning.');
    let h = '';
    const k = n.kill, a = n.ability;
    const fam = s.me.role && s.me.role.faction === 'yakuza' ? 'clan' : 'family';
    if (k) {
      h += '<div class="actsec">';
      const team = k.teamPicks.map((t) => `${esc(t.name)}: ${t.pick ? esc(P(t.pick).name) : '…'}`).join(' · ');
      if (!k.allowed) {
        h += state('ok', '☾', `The ${fam} meets`, 'No kill on the first night. Take note of who your teammates are, without giving them away.') +
          teamHTML(s.me, fam);
      } else if (k.decided) {
        h += state('ok', '🔒', `Target: ${P(k.decided).name}`, `Your ${fam} has decided. The choice is locked.`);
      } else {
        const rule = (k.weight > 1 ? 'Your pick counts twice. ' : k.hasLeader ? 'The Godfather’s pick counts twice. ' : '') + 'A name wins with a majority of the family. If everyone has picked and it is a tie, nobody is attacked. You can change your pick until it is decided.';
        h += k.stuck ? state('wait', '⚖', 'It’s a tie', 'Everyone has picked, but no name has a majority. Someone has to change their pick, or nobody is attacked.') : state('wait', '☾', 'Choose your victim', rule);
        if (team) h += `<div class="team">${fam === 'clan' ? 'Clan' : 'Family'} picks: ${team}</div>`;
        h += targetGrid(k.targets, { selected: pickedPart === 'kill' ? picked : k.pick, part: 'kill' });
        h += `<button class="btn red big block" data-submit="kill" ${pickedPart === 'kill' && picked !== k.pick ? '' : 'disabled'}>${k.pick && pickedPart !== 'kill' ? `Waiting for your ${fam}…` : 'Mark ' + (pickedPart === 'kill' ? esc(P(picked).name) : 'a target')}</button>`;
      }
      h += '</div>';
    }
    if (!k && s.me.team && s.round === 1) h += state('ok', '☾', 'You work with the Mafia', 'Take note of your allies. They know you too, and they can’t target you.') + teamHTML(s.me, 'family');
    if (a) {
      if (k && k.allowed) h += '<div class="sep"></div>';
      h += '<div class="actsec">';
      const m = a.modes.find((x) => x.mode === mode) || a.modes.find((x) => x.targets.length) || a.modes[0];
      const any = a.modes.some((x) => x.targets.length);
      if (a.done) {
        const who = a.pick && a.pick !== 'skip' ? P(a.pick).name + (a.pick2nd ? ` and ${P(a.pick2nd).name}` : '') : '';
        h += state('ok', '🔒', a.pick === 'skip' ? 'You held back tonight' : who ? `${a.used.verb}: ${who}` : 'Resting', 'Locked for tonight. Results appear in History in the morning.');
      } else if (!any) {
        if (!(k && k.allowed)) {
          h += state('wait', '☾', 'Nothing to do tonight', 'Your power is not available tonight.');
          h += '<button class="btn gold big block" id="sleep">Ready for morning</button>';
        }
      } else {
        if (a.modes.length > 1) h += `<div class="modes" role="radiogroup" aria-label="Choose your action">${a.modes.map((x) => `<button role="radio" aria-checked="${x === m}" data-mode="${x.mode}" ${x.targets.length ? '' : 'disabled'}>${esc(x.verb)}${x.usesLeft != null ? `<small>${x.usesLeft ? `${x.usesLeft} left` : 'used'}${!x.targets.length && x.usesLeft ? ' · not yet' : ''}</small>` : ''}</button>`).join('')}</div>`;
        h += state('wait', '☾', m.title, m.help + (m.usesLeft != null ? ` (${m.usesLeft} use${m.usesLeft === 1 ? '' : 's'} left)` : ''));
        h += targetGrid(m.targets, { selected: pickedPart === 'ability' ? picked : null, part: 'ability' });
        const p1 = pickedPart === 'ability' ? picked : null;
        if (m.pick2 && p1) {
          h += `<p class="eyebrow" style="margin:14px 0 6px">${esc(m.pick2)}</p>` + targetGrid(m.second[p1] || [], { selected: picked2, part: 'second' });
        }
        const ready = p1 && (!m.pick2 || picked2);
        h += `<button class="btn ${m.kind === 'shoot' ? 'red' : 'gold'} big block" data-submit="ability" ${ready ? '' : 'disabled'}>${esc(m.verb)}${p1 ? ' ' + esc(P(p1).name) : ''}${m.pick2 && picked2 ? ' & ' + esc(P(picked2).name) : ''}</button>`;
        if (a.canSkip) h += '<button class="btn ghost block" id="skip" style="margin-top:10px">Not tonight</button>';
      }
      h += '</div>';
    }
    if (n.sleep && !n.done && !(a)) h += '<button class="btn gold big block" id="sleep">Ready for morning</button>';
    if (n.done && !(k && k.allowed && !k.decided)) h += '<p class="muted small" style="text-align:center">You are done for tonight.</p>';
    return h;
  }

  function wireAction(s) {
    const box = $('#action');
    box.querySelectorAll('.tgt:not(:disabled)').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.part === 'second') picked2 = b.dataset.id;
      else { picked = b.dataset.id; pickedPart = b.dataset.part || null; picked2 = null; }
      renderAction(S);
    }));
    box.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; picked = pickedPart = picked2 = null; renderAction(S); }));
    const go = box.querySelector('[data-go]');
    if (go) go.onclick = () => setTab(go.dataset.go);
    const rb = $('#readyBtn');
    if (rb) rb.onclick = async () => { const r = await call(socket, 'player:ready', { ready: !s.me.ready }, rb); if (!r.ok) toast(r.error, true); };
    const sleep = $('#sleep');
    if (sleep) sleep.onclick = async () => { const r = await call(socket, 'player:night', { target: null }, sleep); if (!r.ok) toast(r.error, true); };
    const skip = $('#skip');
    if (skip) skip.onclick = async () => { const r = await call(socket, 'player:night', { target: 'skip' }, skip); if (!r.ok) toast(r.error, true); else picked = pickedPart = null; };
    box.querySelectorAll('[data-submit]').forEach((btn) => { btn.onclick = async () => {
      if (!picked || pickedPart !== btn.dataset.submit) return;
      const name = P(picked).name;
      const kill = pickedPart === 'kill';
      const k = s.me.night.kill;
      const a = s.me.night.ability;
      const m = a && ((a.modes.find((x) => x.mode === mode)) || a.modes.find((x) => x.targets.length) || a.modes[0]);
      const both = !kill && m && m.pick2 && picked2 ? `${name} and ${P(picked2).name}` : name;
      const ok = await confirmBox(kill ? `Mark ${name}?` : `${m.verb} ${both}?`, kill ? (k.weight > 1 ? 'Your pick counts twice. Your teammates see it. You can change it until the family decides.' : 'Your teammates see your pick. You can change it until the family decides.') : 'You can’t change this tonight.');
      if (!ok) return;
      const r = await call(socket, 'player:night', { target: picked, part: pickedPart, mode: m && !kill ? m.mode : undefined, target2: kill ? undefined : picked2 || undefined }, btn);
      if (!r.ok) toast(r.error, true); else { toast('Submitted.'); picked = pickedPart = picked2 = null; renderAction(S); }
    }; });
    const sub = $('#submit');
    if (sub) sub.onclick = async () => {
      if (!picked) return;
      const name = P(picked).name;
      let ev, title, text;
      if (s.phase === 'NOMINATION') { ev = 'player:nominate'; title = `Nominate ${name}?`; text = 'Your nomination can’t be withdrawn.'; }
      if (s.phase === 'VOTING') { ev = 'player:vote'; title = `Vote for ${name}?`; text = 'Votes are final and can’t be changed.'; }
      if (!(await confirmBox(title, text))) return;
      const r = await call(socket, ev, { target: picked }, sub);
      if (!r.ok) toast(r.error, true); else { toast('Submitted.'); picked = null; }
    };
    const ab = $('#abstain');
    if (ab) ab.onclick = async () => {
      if (!(await confirmBox('Abstain?', 'You won’t vote this round. This is final.', 'Abstain'))) return;
      const r = await call(socket, 'player:vote', { target: 'abstain' }, ab);
      if (!r.ok) toast(r.error, true);
    };
  }

  // ── Private role reveal: press and hold; hides again on release ──
  function renderRole(s) {
    const box = $('#role');
    const r = s.me.role;
    if (!r) { box.innerHTML = '<div class="cover"><p class="serif" style="font-size:1.6rem">Roles are dealt when the game starts.</p></div>'; renderGuide(s); return; }
    renderGuide(s);
    if (box.dataset.for === r.id + s.me.seenRole + (s.me.team || []).map((t) => t.alive).join()) return;
    box.dataset.for = r.id + s.me.seenRole + (s.me.team || []).map((t) => t.alive).join();
    const fam = r.faction === 'yakuza' ? 'clan' : 'family';
    const team = s.me.team ? teamHTML(s.me, fam) : '';
    box.innerHTML = `
      <div class="cover" id="cover">
        <p class="eyebrow">Private</p>
        <button class="hold" id="hold" aria-describedby="holdHelp">Press &amp; hold<br>to reveal</button>
        <p class="muted small" id="holdHelp">Shield your screen. The card hides when you let go. Keyboard: hold Space.</p>
        ${s.me.seenRole ? '' : '<button class="btn gold block" id="gotit" disabled>Got it</button>'}
      </div>
      <div class="rolecard f-${esc(r.faction)}" id="card" hidden aria-live="polite">
        ${r.art ? `<img class="art" src="${esc(r.art)}" alt="${esc(r.name)} card artwork">` : `<div class="art noart" aria-hidden="true"><span class="suit">♠</span><span class="t">The ${esc(r.name)}</span></div>`}
        <div class="body">
          <h3>${esc(r.name)}</h3>
          <div class="fac">${esc(factionLabel(r.faction))} · ${esc(r.category)}</div>
          <div class="abil"><p class="eyebrow">Your ability</p><p style="margin:6px 0 0">${esc(r.summary)}</p></div>
          ${team}
        </div>
      </div>`;
    const hold = $('#hold'), card = $('#card'), cover = $('#cover');
    let t;
    const show = () => { hold.classList.add('holding'); t = setTimeout(() => { card.hidden = false; cover.hidden = true; const g = $('#gotit'); if (g) g.disabled = false; }, 450); };
    const hide = () => { clearTimeout(t); hold.classList.remove('holding'); card.hidden = true; cover.hidden = false; };
    hold.addEventListener('pointerdown', (e) => { e.preventDefault(); show(); });
    hold.addEventListener('keydown', (e) => { if (e.key === ' ' && !e.repeat) { e.preventDefault(); show(); } });
    hold.addEventListener('keyup', (e) => { if (e.key === ' ') hide(); });
    window.addEventListener('pointerup', hide);
    window.addEventListener('pointercancel', hide);
    hold.addEventListener('contextmenu', (e) => e.preventDefault());
    const g = $('#gotit');
    if (g) g.onclick = async () => { const res = await call(socket, 'player:seen', {}, g); if (!res.ok) toast(res.error, true); else setTab('action'); };
  }

  // Every role in this game, so players can review what each card does at any time.
  function renderGuide(s) {
    const key = JSON.stringify([s.guide.map((r) => r.id + r.count), s.mystery, s.rules.gangName, s.me.role && s.me.seenRole]);
    const el = $('#guide');
    if (el.dataset.k === key) return;
    el.dataset.k = key;
    el.innerHTML = guideHTML(s.guide, { mystery: s.mystery });
    $('#guideHead').textContent = s.mystery ? 'Possible roles' : s.deck ? 'Roles in this game' : 'Roles you might get';
  }

  function tick() {
    if (!S) return;
    const ms = remainingMs(S.timer);
    const el = $('#tmr');
    el.textContent = ms == null ? '' : ms === 0 ? '0:00' : fmt(ms);
    el.classList.toggle('low', ms != null && ms <= 10000);
  }
  setInterval(tick, 500);

  // ── Photo (optional, temporary): resized on the phone, deleted from the server when the game ends ──
  function shrink(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => {
        const z = 360, k = Math.min(img.width, img.height), c = document.createElement('canvas');
        c.width = c.height = z;
        c.getContext('2d').drawImage(img, (img.width - k) / 2, (img.height - k) / 2, k, k, 0, 0, z, z);
        URL.revokeObjectURL(img.src);
        c.toBlob((b) => (b ? res(b) : rej(new Error('Could not read that photo.'))), 'image/jpeg', 0.82);
      };
      img.onerror = () => rej(new Error('Could not read that photo.'));
      img.src = URL.createObjectURL(file);
    });
  }
  async function uploadPhoto(blob) {
    try {
      const r = await fetch('/api/mafia/photo', { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-player-token': token() || '' }, body: blob });
      const j = await r.json().catch(() => ({}));
      toast(r.ok ? 'Photo added. It is deleted when the game ends.' : j.error || 'Upload failed.', !r.ok);
    } catch (e) { toast('Upload failed. Check your connection.', true); }
  }
  async function pick(input, after) {
    const f = input.files && input.files[0];
    input.value = '';
    if (!f) return;
    try { after(await shrink(f)); } catch (e) { toast(e.message, true); }
  }
  $('#jphoto').addEventListener('change', (e) => pick(e.target, (b) => {
    pendingPhoto = b;
    $('#jphotoPrev').innerHTML = `<img src="${URL.createObjectURL(b)}" alt="Your photo">`;
    $('#jphotoLbl').textContent = 'Change photo';
  }));
  $('#gphoto').addEventListener('change', (e) => pick(e.target, uploadPhoto));

  $('#leave').onclick = async () => {
    if (!(await confirmBox('Leave this seat?', 'This device forgets your seat. To get back into a started game you will need a rejoin QR code from the Game Master.', 'Leave'))) return;
    try { localStorage.removeItem(tokenKey()); } catch (e) {}
    sessionStorage.removeItem(tokenKey());
    location.href = '/';
  };

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
