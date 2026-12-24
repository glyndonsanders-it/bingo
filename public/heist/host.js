(() => {
  const m = location.pathname.match(/^\/heist\/([A-Z0-9]{3,5})\/host/i);
  const CODE = m ? m[1].toUpperCase() : null;
  const KEY = new URLSearchParams(location.hash.slice(1)).get('k');
  let S = null, lastN = -1, prevOpen = new Set();

  // ── New room ──
  if (!CODE) {
    $('#setup').hidden = false;
    const cnt = () => { const n = new Set($('#custom').value.split(/[\n,;]+/).map((w) => w.trim().toLowerCase()).filter(Boolean)).size; $('#customCount').textContent = `${n} word${n === 1 ? '' : 's'}${n < 25 ? ` · ${25 - n} more needed` : ''}`; };
    $('#pack').onchange = () => { $('#customField').hidden = $('#pack').value !== 'custom'; };
    $('#custom').oninput = cnt; cnt();
    $('#setupForm').onsubmit = async (e) => {
      e.preventDefault();
      $('#createBtn').disabled = true;
      const r = await fetch('/api/heist/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: $('#title').value, settings: { pack: $('#pack').value, timer: $('#timer').value, custom: $('#custom').value } }) }).then((x) => x.json()).catch(() => ({ error: 'Could not reach the server.' }));
      $('#createBtn').disabled = false;
      if (!r.code) return toast(r.error || 'Could not create the room.', true);
      try {
        const list = JSON.parse(localStorage.getItem('wh:rooms') || '[]').filter((x) => x.code !== r.code);
        list.unshift({ code: r.code, key: r.hostKey, title: $('#title').value.trim() || 'Word Heist', at: Date.now() });
        localStorage.setItem('wh:rooms', JSON.stringify(list.slice(0, 12)));
      } catch (e2) {}
      location.href = `/heist/${r.code}/host#k=${r.hostKey}`;
    };
    return;
  }

  // ── Running room ──
  const socket = io('/heist');
  const auth = async () => {
    const r = await emit(socket, 'host:auth', { code: CODE, key: KEY });
    if (!r.ok) { $('#bad').hidden = false; $('#lobby').hidden = $('#game').hidden = true; return; }
    render(r.state);
  };
  socket.on('connect', auth);
  socket.on('state', render);
  socket.on('fx', (fx) => { if (fx.type === 'alarm') { const d = document.createElement('div'); d.className = 'alarm-fx'; document.body.appendChild(d); setTimeout(() => d.remove(), 1800); } });
  $('#codeTxt').textContent = CODE; $('#codeTop').hidden = false;
  $('#codeBig').textContent = CODE;
  $('#qr').src = `/qr/${CODE}.svg`;
  $('#joinUrl').textContent = `${location.host}/join`;
  if (document.fullscreenEnabled) { $('#fsBtn').hidden = false; $('#fsBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()); }
  const act = async (ev, data) => { const r = await emit(socket, ev, data); if (!r.ok) toast(r.error, true); return r; };

  function prow(p) {
    return `<div class="prow"><span class="${p.online ? 'on' : 'off'}" title="${p.online ? 'Connected' : 'Offline'}"></span><span class="nm">${esc(p.name)}</span>${p.planner ? '<span class="tag">Planner</span>' : ''}
      ${S.phase !== 'PLAY' ? `${p.planner ? '' : `<button class="x" data-pl="${p.id}" title="Make Planner">★ Planner</button>`}<button class="x" data-mv="${p.id}" title="Move to the other crew">⇄</button><button class="x" data-kick="${p.id}" title="Remove from the room">✕</button>` : ''}</div>`;
  }
  function render(s) {
    if (!s || (s.n === lastN && S)) return;
    S = s; lastN = s.n;
    document.title = `Word Heist – ${s.code}`;
    const inLobby = s.phase === 'LOBBY';
    $('#lobby').hidden = !inLobby; $('#game').hidden = inLobby;
    $('#setup').hidden = true;
    const crew = (t) => s.players.filter((p) => p.team === t);
    if (inLobby) {
      for (const [t, el, n] of [['coral', '#pCoral', '#nCoral'], ['teal', '#pTeal', '#nTeal']]) {
        const c = crew(t);
        $(el).innerHTML = c.length ? c.map(prow).join('') : '<p class="muted small">Nobody yet</p>';
        $(n).textContent = `${c.length} player${c.length === 1 ? '' : 's'}`;
      }
      const none = s.players.filter((p) => !p.team);
      $('#unBox').hidden = !none.length;
      $('#pNone').innerHTML = none.map((p) => `<span class="chip">${esc(p.name)} <button class="x" style="border:0;background:none;color:inherit;cursor:pointer" data-to="coral" data-id="${p.id}" title="Put in Coral crew">→ Coral</button><button class="x" style="border:0;background:none;color:inherit;cursor:pointer" data-to="teal" data-id="${p.id}" title="Put in Teal crew">→ Teal</button></span>`).join('');
      const short = ['coral', 'teal'].filter((t) => crew(t).length < 2);
      $('#startHint').textContent = short.length ? `Each crew needs at least 2 players (${short.map((t) => CREW[t]).join(' and ')} short).` : ['coral', 'teal'].some((t) => !crew(t).some((p) => p.planner)) ? 'A crew without a Planner gets one picked automatically.' : 'Ready when you are.';
      $('#startBtn').disabled = !!short.length;
      return;
    }
    // Game / game over
    const over = s.phase === 'OVER';
    $('#game').classList.toggle('over', over);
    $('#banner').hidden = !over;
    if (over) {
      $('#banner').className = `banner t-${s.winner || 'coral'}`;
      $('#winTitle').textContent = s.winner ? `${CREW[s.winner]} wins!` : 'Heist called off';
      $('#winReason').textContent = `${s.reason}  ·  Games won: Coral ${s.score.coral}, Teal ${s.score.teal}`;
    }
    $('#rCoral').textContent = s.remaining ? s.remaining.coral : '–';
    $('#rTeal').textContent = s.remaining ? s.remaining.teal : '–';
    $('#sCoral').classList.toggle('on', !over && s.turn === 'coral');
    $('#sTeal').classList.toggle('on', !over && s.turn === 'teal');
    const planner = s.players.find((p) => p.team === s.turn && p.planner);
    $('#clue').className = `clue t-${s.turn}`;
    $('#clue').innerHTML = over ? '' : s.stage === 'clue'
      ? `<p class="status"><b>${esc(CREW[s.turn])}</b>: ${esc(planner ? planner.name : 'the Planner')} is thinking of a clue…</p>`
      : `<span class="word">${esc(s.clue.word)}</span><span class="num">${clueText(s.clue)}</span><p class="status" style="flex-basis:100%;margin:4px 0 0">${s.left === 99 ? 'Open as many as you dare' : `${s.left} guess${s.left === 1 ? '' : 'es'} left`}</p>`;
    $('#board').innerHTML = s.board.map((c, i) => cardHtml(c, i, { picks: s.picks })).join('');
    if (shownRound === s.round) for (const [i, c] of s.board.entries()) if (c.open && !prevOpen.has(i)) $(`#board [data-i="${i}"]`).classList.add('flash');
    prevOpen = new Set(s.board.map((c, i) => (c.open ? i : -1)).filter((i) => i >= 0)); shownRound = s.round;
    $('#log').innerHTML = s.log.slice(-6).map((l) => `<span class="chip t-${l.team}"><span class="dot"></span>${esc(l.word)} ${l.n === 99 ? '∞' : l.n}${l.picks.length ? ` · ${l.picks.filter((p) => p.k === l.team).length}/${l.picks.length}` : ''}</span>`).join('');
    $('#passBtn').hidden = $('#endBtn').hidden = over;
    $('#againBtn').hidden = $('#lobbyBtn').hidden = !over;
    tickTimer();
  }
  let shownRound = -1;
  function tickTimer() {
    const el = $('#timer');
    if (!S || !S.endsAt || S.phase !== 'PLAY') { el.textContent = ''; return; }
    const sec = Math.max(0, Math.ceil((S.endsAt - Date.now()) / 1000));
    el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    el.classList.toggle('low', sec <= 15);
  }
  setInterval(tickTimer, 500);

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pl) act('host:planner', { id: b.dataset.pl, on: true });
    else if (b.dataset.mv) { const p = S.players.find((x) => x.id === b.dataset.mv); act('host:team', { id: p.id, team: p.team === 'coral' ? 'teal' : 'coral' }); }
    else if (b.dataset.kick) { const p = S.players.find((x) => x.id === b.dataset.kick); if (confirm(`Remove ${p.name} from the room?`)) act('host:kick', { id: p.id }); }
    else if (b.dataset.to) act('host:team', { id: b.dataset.id, team: b.dataset.to });
  });
  $('#startBtn').onclick = () => act('host:start');
  $('#shuffleBtn').onclick = () => act('host:shuffle');
  $('#passBtn').onclick = () => act('host:endturn');
  $('#endBtn').onclick = () => { if (confirm('End this game now? The board will be revealed.')) act('host:abandon'); };
  $('#againBtn').onclick = () => act('host:start');
  $('#lobbyBtn').onclick = () => act('host:lobby');
  // Settings
  $('#settingsBtn').onclick = () => {
    $('#sTitle').value = S.title; $('#sPack').value = S.settings.pack; $('#sTimer').value = String(S.settings.timer); $('#sCustom').value = S.custom || '';
    $('#sCustomField').hidden = S.settings.pack !== 'custom';
    $('#setDlg').showModal();
  };
  $('#sPack').onchange = () => { $('#sCustomField').hidden = $('#sPack').value !== 'custom'; };
  $('#sCancel').onclick = () => $('#setDlg').close();
  $('#sSave').onclick = async () => {
    const r = await act('host:settings', { title: $('#sTitle').value, pack: $('#sPack').value, timer: $('#sTimer').value, custom: $('#sCustom').value });
    if (r.ok) { $('#setDlg').close(); toast('Settings saved.'); }
  };
  wakeLock();
})();
