// Player mobile. Receives only this player's own view (playerView) from the server.
(function () {
  const { $, $$, esc, code, portrait, syncClock, remainingMs, fmt, toast, announce, connBanner, call, PHASE_LABEL, factionLabel } = Noir;
  let CODE = code();
  const tokenKey = () => 'mf:' + CODE;
  const socket = io('/mafia');
  connBanner(socket);
  let S = null, tab = 'action', lastPhase = '', lastHist = 0, picked = null;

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
    if (location.pathname !== `/room/${CODE}/play`) history.replaceState(null, '', `/room/${CODE}/play`);
    render(r.state);
  });
  function token() { try { return localStorage.getItem(tokenKey()) || sessionStorage.getItem(tokenKey()); } catch (e) { return sessionStorage.getItem(tokenKey()); } }
  function resume() {
    const t = CODE && token();
    if (!t) return showJoin();
    socket.emit('player:resume', { code: CODE, token: t }, (r) => {
      if (r && r.ok) return render(r.state);
      try { localStorage.removeItem(tokenKey()); } catch (e) {}
      showJoin(r && r.error === 'revoked' ? 'The host removed you from this room.' : '');
    });
  }
  socket.on('connect', resume);
  socket.on('state', render);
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
    S = s; syncClock(s.serverNow);
    if (!s.me) return showJoin('Your seat is no longer in this game.');
    $('#joinView').hidden = true; $('#gameView').hidden = false; $('#tabs').hidden = false;
    $('#who').textContent = s.me.name + (s.me.alive ? '' : ' · eliminated');
    if (s.phase !== lastPhase) {
      announce(`${PHASE_LABEL[s.phase]}: ${s.narration.title}`);
      if (s.phase === 'INTRO' && !s.me.seenRole) setTab('role');
      else if (lastPhase) setTab('action');
      lastPhase = s.phase; picked = null;
      if (navigator.vibrate && ['NIGHT', 'VOTING', 'NOMINATION'].includes(s.phase) && s.me.alive) navigator.vibrate(120);
    }
    $('#chap').textContent = s.phase === 'NIGHT' ? `Night ${s.round}` : s.round ? `Day ${s.round}` : s.title;
    $('#phTitle').textContent = s.narration.title;
    $('#phNarr').textContent = s.narration.text;
    renderAction(s);
    renderRole(s);
    $('#history').innerHTML = s.me.history.length ? s.me.history.slice().reverse().map((h) => `<li><time>${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>${esc(h.text)}</li>`).join('') : '<li class="empty">Nothing yet. Results of your night actions appear here.</li>';
    $('#log').innerHTML = s.log.slice().reverse().map((l) => `<li class="${l.kind === 'death' ? 'death' : ''}"><time>${new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>${esc(l.text)}</li>`).join('');
    badge();
    tick();
  }

  const state = (cls, icon, title, text) => `<div class="state ${cls}" role="status"><span class="ic" aria-hidden="true">${icon}</span><div><b>${esc(title)}</b>${text ? `<span class="muted">${esc(text)}</span>` : ''}</div></div>`;
  const P = (id) => S.players.find((p) => p.id === id) || { name: '?' };
  function targetGrid(ids, { selected, locked, note } = {}) {
    return `<div class="targets" role="group">${ids.map((id) => `<button class="tgt" data-id="${esc(id)}" aria-pressed="${selected === id}" ${locked ? 'disabled' : ''}>${portrait(P(id).name)}<span class="n">${esc(P(id).name)}${note && note[id] ? `<small>${esc(note[id])}</small>` : ''}</span></button>`).join('')}</div>`;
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
        h += state(me.ready ? 'ok' : 'wait', me.ready ? '✓' : '…', me.ready ? 'You are ready' : 'You are in', `${s.players.length} players have joined. The Game Master starts the game.`);
        h += `<button class="btn ${me.ready ? 'ghost' : 'gold'} big block" id="readyBtn">${me.ready ? 'Not ready yet' : 'I’m ready'}</button>`;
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
        const won = o.winner && myF === o.winner;
        h += `<div class="card result"><p class="eyebrow">${o.winner ? (won ? 'Victory' : 'Defeat') : 'Case closed'}</p><h3>${esc(s.narration.title)}</h3><p class="muted">${me.role ? `You were the ${esc(me.role.name)} (${factionLabel(myF)}).` : ''}</p></div>`;
        break;
      }
      default: break;
    }
    box.innerHTML = h;
    wireAction(s);
  }

  function nightHTML(s) {
    const n = s.me.night;
    if (!n) return state('wait', '☾', 'Night', 'Keep your eyes closed.');
    const pick = n.pick || picked;
    if (n.kind === 'team_kill') {
      const team = (n.teamPicks || []).map((t) => `${esc(t.name)}: ${t.pick ? esc(P(t.pick).name) : '…'}`).join(' · ');
      if (!n.killAllowed) {
        return state(n.done ? 'ok' : 'wait', '☾', 'The family meets', 'No kill on the first night. Silently find your teammates in the room.') +
          (s.me.team && s.me.team.length ? `<div class="team">Your family: ${s.me.team.map((t) => esc(t.name)).join(', ')}</div>` : '<div class="team">You work alone.</div>') +
          (n.done ? '' : '<button class="btn gold big block" id="sleep">Ready for morning</button>');
      }
      let h = n.agreed ? state('ok', '🔒', `Agreed: ${P(n.agreed).name}`, 'Your family agreed. The choice is locked.') :
        state('wait', '☾', 'Choose your target', 'Every living Mafioso must pick the same person. If you disagree, nobody is attacked.');
      if (team) h += `<div class="team">Family picks: ${team}</div>`;
      h += targetGrid(n.targets, { selected: n.agreed || pick, locked: !!n.agreed });
      if (!n.agreed) h += `<button class="btn red big block" id="submit" ${picked && picked !== n.pick ? '' : 'disabled'}>${n.pick && !picked ? 'Waiting for your family…' : 'Mark ' + (picked ? esc(P(picked).name) : 'a target')}</button>`;
      return h;
    }
    if (!n.targets.length) {
      return state(n.done ? 'ok' : 'wait', '☾', 'Nothing to do tonight', 'Rest. Your ability starts next night.') + (n.done ? '' : '<button class="btn gold big block" id="sleep">Sleep</button>');
    }
    const verb = { investigate: ['Investigate someone', 'Investigate', 'The result appears in History at dawn.'], protect: ['Protect someone', 'Protect', 'If the Mafia target them tonight, they survive.'], none: ['Note a suspect', 'Note', 'Just for you. It changes nothing, but keeps every phone looking busy.'] }[n.kind];
    if (n.done) return state('ok', '🔒', `${verb[1]}: ${P(n.pick).name}`, 'Locked for tonight. Keep your eyes closed.');
    return state('wait', '☾', verb[0], verb[2]) + targetGrid(n.targets, { selected: picked }) + `<button class="btn gold big block" id="submit" ${picked ? '' : 'disabled'}>${verb[1]}${picked ? ' ' + esc(P(picked).name) : ''}</button>`;
  }

  function wireAction(s) {
    const box = $('#action');
    box.querySelectorAll('.tgt:not(:disabled)').forEach((b) => b.addEventListener('click', () => { picked = b.dataset.id; renderAction(S); }));
    const go = box.querySelector('[data-go]');
    if (go) go.onclick = () => setTab(go.dataset.go);
    const rb = $('#readyBtn');
    if (rb) rb.onclick = async () => { const r = await call(socket, 'player:ready', { ready: !s.me.ready }, rb); if (!r.ok) toast(r.error, true); };
    const sleep = $('#sleep');
    if (sleep) sleep.onclick = async () => { const r = await call(socket, 'player:night', { target: null }, sleep); if (!r.ok) toast(r.error, true); };
    const sub = $('#submit');
    if (sub) sub.onclick = async () => {
      if (!picked) return;
      const name = P(picked).name;
      let ev, title, text;
      if (s.phase === 'NIGHT') { ev = 'player:night'; title = s.me.night.kind === 'team_kill' ? `Mark ${name}?` : `Choose ${name}?`; text = s.me.night.kind === 'team_kill' ? 'Your family sees your pick. It locks once you all agree.' : 'You can’t change this tonight.'; }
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
    if (!r) { box.innerHTML = '<div class="cover"><p class="serif" style="font-size:1.6rem">Roles are dealt when the game starts.</p></div>'; return; }
    if (box.dataset.for === r.id + s.me.seenRole + (s.me.team || []).map((t) => t.alive).join()) return;
    box.dataset.for = r.id + s.me.seenRole + (s.me.team || []).map((t) => t.alive).join();
    const icon = { mafia: '♠', town: '⚖' }[r.faction] || '?';
    const team = s.me.team ? (s.me.team.length ? `<div class="team" style="margin-top:12px">Your family: ${s.me.team.map((t) => esc(t.name) + (t.alive ? '' : ' (out)')).join(', ')}</div>` : '<div class="team" style="margin-top:12px">You are the only Mafioso.</div>') : '';
    box.innerHTML = `
      <div class="cover" id="cover">
        <p class="eyebrow">Private</p>
        <button class="hold" id="hold" aria-describedby="holdHelp">Press &amp; hold<br>to reveal</button>
        <p class="muted small" id="holdHelp">Shield your screen. The card hides when you let go. Keyboard: hold Space.</p>
        ${s.me.seenRole ? '' : '<button class="btn gold block" id="gotit" disabled>Got it</button>'}
      </div>
      <div class="rolecard ${r.faction === 'mafia' ? 'mafia' : ''}" id="card" hidden aria-live="polite">
        <div class="art">${portrait(s.me.name)}<span class="badge">${icon}</span></div>
        <div class="body">
          <h3>${esc(r.name)}</h3>
          <div class="fac">${esc(factionLabel(r.faction))} · ${esc(r.category)}</div>
          <div class="abil"><p class="eyebrow">Your ability</p><p style="margin:6px 0 0">${esc(r.summary)}</p></div>
          ${team}
          ${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}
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

  function tick() {
    if (!S) return;
    const ms = remainingMs(S.timer);
    const el = $('#tmr');
    el.textContent = ms == null ? '' : ms === 0 ? '0:00' : fmt(ms);
    el.classList.toggle('low', ms != null && ms <= 10000);
  }
  setInterval(tick, 500);

  $('#leave').onclick = async () => {
    if (!(await confirmBox('Leave this seat?', 'This device forgets your seat. You can’t rejoin a game that has started.', 'Leave'))) return;
    try { localStorage.removeItem(tokenKey()); } catch (e) {}
    sessionStorage.removeItem(tokenKey());
    location.href = '/';
  };

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
