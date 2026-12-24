(() => {
  const CODE = (location.pathname.match(/^\/heist\/([A-Z0-9]{3,5})\/play/i) || [])[1].toUpperCase();
  const TK = `wh:t:${CODE}`;
  let token = null; try { token = localStorage.getItem(TK); } catch (e) {}
  let S = null, clueN = 1, busy = false;
  const socket = io('/heist');
  $('#roomTxt').textContent = `Room ${CODE}`;
  $('#joinCode').textContent = CODE;

  socket.on('connect', async () => {
    if (!token) { $('#joinForm').hidden = false; $('#name').focus(); return; }
    const r = await emit(socket, 'player:resume', { code: CODE, token });
    if (r.ok) render(r.state);
    else { token = null; try { localStorage.removeItem(TK); } catch (e) {} $('#joinForm').hidden = false; $('#app').hidden = true; }
  });
  socket.on('state', render);
  socket.on('kicked', () => { try { localStorage.removeItem(TK); } catch (e) {} token = null; $('#app').hidden = true; $('#dock').hidden = true; $('#joinForm').hidden = false; toast('The host removed you from the room.', true); });
  $('#joinForm').onsubmit = async (e) => {
    e.preventDefault();
    $('#joinBtn').disabled = true;
    const r = await emit(socket, 'player:join', { code: CODE, name: $('#name').value });
    $('#joinBtn').disabled = false;
    if (!r.ok) return toast(r.error, true);
    token = r.token; try { localStorage.setItem(TK, token); } catch (e2) {}
    $('#joinForm').hidden = true;
    render(r.state);
  };
  const act = async (ev, data) => { if (busy) return {}; busy = true; const r = await emit(socket, ev, data); busy = false; if (!r.ok) toast(r.error, true); return r; };

  function render(s) {
    if (!s || !s.me) return;
    S = s;
    const me = s.me;
    $('#app').hidden = false;
    document.body.className = me.team ? `t-${me.team}` : '';
    $('#me').className = `me ${me.team ? `t-${me.team}` : ''}`;
    $('#me').innerHTML = `<span><b>${esc(me.name)}</b><br><span class="role">${me.team ? `${esc(CREW[me.team])} · ${me.planner ? 'Planner' : 'Crew'}` : 'Pick a crew'}</span></span><span class="sp"></span>${s.phase === 'PLAY' ? `<span class="chip">${s.remaining[me.team || 'coral'] ?? ''} left</span>` : ''}`;
    const lobby = s.phase === 'LOBBY' || (s.phase === 'OVER' && false);
    $('#lobby').hidden = !lobby; $('#play').hidden = lobby;
    if (lobby) return renderLobby(s);
    renderPlay(s);
  }

  function renderLobby(s) {
    const me = s.me;
    for (const t of ['coral', 'teal']) {
      const c = s.players.filter((p) => p.team === t);
      $(`#m${t === 'coral' ? 'Coral' : 'Teal'}`).textContent = c.length ? c.map((p) => p.name + (p.planner ? ' ★' : '')).join(', ') : 'Nobody yet';
      $(`.crewbtn[data-team="${t}"]`).classList.toggle('on', me.team === t);
      $(`.crewbtn[data-team="${t}"]`).setAttribute('aria-pressed', String(me.team === t));
    }
    const pl = me.team && s.players.find((p) => p.team === me.team && p.planner);
    $('#plannerBtn').hidden = !me.team || (pl && pl.id !== me.id);
    $('#plannerBtn').textContent = me.planner ? 'Step down as Planner' : '★ I’ll be the Planner';
    $('#lobbyMsg').textContent = me.team ? (me.planner ? 'You’re the Planner: you’ll see the key and give the clues.' : pl ? `${pl.name} is your Planner. Waiting for the host to start.` : 'Waiting for the host to start. Want to give the clues? Be the Planner.') : 'Tap a crew to join it.';
    $('#dock').hidden = true;
  }

  function renderPlay(s) {
    const me = s.me, over = s.phase === 'OVER';
    const myTurn = !over && me.team === s.turn;
    const guesser = myTurn && !me.planner && s.stage === 'guess';
    const keyView = me.planner && !over;
    $('#play').classList.toggle('over', over);
    $('#legend').hidden = !keyView;
    $('#board').innerHTML = s.board.map((c, i) => cardHtml(c, i, { key: keyView, tap: guesser, picks: s.picks, mine: me.myPick })).join('');
    // Status line
    const pl = s.players.find((p) => p.team === s.turn && p.planner);
    let msg;
    if (over) msg = s.winner ? `<b class="t-${s.winner}" style="color:var(--crew)">${esc(CREW[s.winner])} wins!</b> ${esc(s.reason)}` : esc(s.reason);
    else if (!me.team) msg = 'You’re watching this game. You’ll join a crew next round.';
    else if (s.stage === 'clue') msg = myTurn ? (me.planner ? 'Your turn: give your crew a clue.' : `Your turn. ${esc(pl ? pl.name : 'Your Planner')} is thinking of a clue…`) : `<b class="t-${s.turn}" style="color:var(--crew)">${esc(CREW[s.turn])}</b> is getting a clue.`;
    else {
      const cl = `“${esc(s.clue.word)}” ${clueText(s.clue)}`;
      const left = s.left === 99 ? 'as many as you dare' : `${s.left} guess${s.left === 1 ? '' : 'es'} left`;
      msg = myTurn ? (me.planner ? `Your crew is guessing ${cl}. Keep a straight face! (${left})` : `Clue: ${cl}. Tap a word, then open it. ${left}.`) : `<b class="t-${s.turn}" style="color:var(--crew)">${esc(CREW[s.turn])}</b> is guessing ${cl}.`;
    }
    $('#playMsg').innerHTML = msg;
    // Clue form for the Planner
    const giving = myTurn && me.planner && s.stage === 'clue';
    $('#clueForm').hidden = !giving;
    if (giving && !$('#nums').children.length) {
      $('#nums').innerHTML = [...Array(10).keys()].map((n) => `<button type="button" data-n="${n}">${n}</button>`).join('') + '<button type="button" data-n="any" style="grid-column:span 2">∞ any</button>';
    }
    if (giving) $$('#nums button').forEach((b) => b.setAttribute('aria-pressed', String(String(clueN) === b.dataset.n)));
    // Dock
    const dock = $('#dock');
    if (giving) {
      dock.innerHTML = '<button class="btn pri big" id="sendClue">Send clue</button>';
    } else if (guesser) {
      const sel = me.myPick != null ? s.board[me.myPick] : null;
      dock.innerHTML = `<button class="btn ${sel ? 'pri' : ''} big" id="openBtn" ${sel ? '' : 'disabled'}>${sel ? `Open “${esc(sel.w)}”` : 'Tap a word'}</button><button class="btn big" id="stopBtn" ${s.guessed ? '' : 'disabled'} style="max-width:150px">Stop</button>`;
    } else dock.innerHTML = '';
    dock.hidden = !dock.innerHTML;
  }

  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t || !S) return;
    if (t.classList.contains('crewbtn')) act('player:team', { team: t.dataset.team });
    else if (t.id === 'plannerBtn') act('player:planner', { on: !S.me.planner });
    else if (t.dataset.n !== undefined) { clueN = t.dataset.n === 'any' ? 'any' : Number(t.dataset.n); render(S); }
    else if (t.id === 'sendClue') {
      const r = await act('player:clue', { word: $('#clueWord').value, n: clueN });
      if (r.ok) { $('#clueWord').value = ''; clueN = 1; }
    } else if (t.classList.contains('card')) act('player:pick', { idx: Number(t.dataset.i) });
    else if (t.id === 'openBtn' && S.me.myPick != null) {
      const r = await act('player:open', { idx: S.me.myPick });
      if (r.ok && navigator.vibrate) navigator.vibrate(r.result === 'hit' || r.result === 'win' ? 40 : [80, 60, 80]);
      if (r.ok && r.result) toast({ hit: 'Cracked it! Your box.', win: 'That’s the last one. You win!', empty: 'Empty box. Turn over.', rival: 'That was the other crew’s box. Turn over.', alarm: 'ALARM! The heist is blown.', gift: 'That was their last box…' }[r.result], !['hit', 'win'].includes(r.result));
    } else if (t.id === 'stopBtn') act('player:stop');
  });
  $('#clueForm').onsubmit = (e) => { e.preventDefault(); $('#sendClue') && $('#sendClue').click(); };
  wakeLock();
})();
