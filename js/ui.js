/**
 * VOXIFY // Polyglot AI v5.4 — js/ui.js
 * Interaktive PWA-Oberfläche (verbindet index.html mit js/modes.js, core, fsrs, grammar, online_learn, audio)
 */

import { VelozAppController, GRAMMAR_AXES } from './modes.js';
import { highlightSpanishStress, CANONICAL_SEM_DOMAINS } from './grammar.js';
import { SUPPORTED_ACCENTS } from './audio.js';

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const app = new VelozAppController({
  targetLang: 'es',
  sourceLang: 'de',
  coreOptions: { document }
});

let currentStudyTask = null;
let currentGrammarDrill = null;
let currentSlangItem = null;
let currentDialogue = null;
let currentDialogueNodeIdx = 0;
let currentDialogueMeter = 50;
let selectedStudioDeckId = null;
let activeTabId = 'study';

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

/* ============================================================================
 * Header, Connectivity, Themes & Navigation
 * ========================================================================== */

function updateHeaderStatus() {
  const online = app.core.connectivity.isNetworkOnline();
  const optIn = app.core.connectivity.userOptIn;
  const badge = $('conn-badge');
  if (badge) {
    if (!optIn) {
      badge.textContent = app.core.i18n.t('status.offline');
      badge.className = 'status-badge offline';
    } else if (online) {
      badge.textContent = app.core.i18n.t('status.online_ready');
      badge.className = 'status-badge online';
    } else {
      badge.textContent = app.core.i18n.t('status.offline');
      badge.className = 'status-badge offline';
    }
  }
  const optBtn = $('online-optin-toggle');
  if (optBtn) {
    optBtn.textContent = optIn ? '🌐 Online-Opt-In: AKTIV' : '✈️ Online-Opt-In: AUS (Offline-First)';
    optBtn.className = optIn ? 'warn' : '';
  }
  const themeBtn = $('btn-theme');
  if (themeBtn) {
    const t = app.core.theme.getTheme();
    themeBtn.textContent = `🎨 ${app.core.i18n.t(t.labelKey)}`;
  }
}

function populateAccents() {
  const sel = $('sel-accent');
  if (!sel) return;
  const lang = app.targetLang;
  const matching = Object.entries(SUPPORTED_ACCENTS).filter(([, meta]) => meta.lang === lang);
  sel.innerHTML = matching
    .map(([code, meta]) => `<option value="${code}">${meta.flag} ${meta.label}</option>`)
    .join('');
  sel.value = app.audio.resolveAccent(lang);
}

function switchTab(tabId) {
  activeTabId = tabId;
  document.querySelectorAll('.nav-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });
  document.querySelectorAll('.panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${tabId}`);
  });
  if (tabId === 'studio') renderStudio();
  if (tabId === 'heatmap') renderHeatmap();
  if (tabId === 'capture') renderCaptureList();
  if (tabId === 'online') renderOnlinePanel();
}

/* ============================================================================
 * TAB 1: FSRS & 3-Stufen-Härtung (Passiv -> Kontext -> Aktiv)
 * ========================================================================== */

function renderStudyTask() {
  currentStudyTask = app.getNextStudyTask();
  const box = $('study-stage-box');
  if (!currentStudyTask || !box) return;

  const { card, word, queueStats, hardening, prompt, choices, clozeSentence, stress, preview } = currentStudyTask;
  const stageIdx = card.stage || 0;

  $('study-meta').textContent =
    `Fällig: ${queueStats.dueCount} · Neu: ${queueStats.newCount} · S=${card.stability.toFixed(1)}d · D=${card.difficulty.toFixed(1)} · Reps=${card.reps}`;

  $('stage-bar').innerHTML = [
    { id: 0, label: app.core.i18n.t('fsrs.stage.passive') },
    { id: 1, label: app.core.i18n.t('fsrs.stage.context') },
    { id: 2, label: app.core.i18n.t('fsrs.stage.active') }
  ].map((s) => {
    const cls = s.id === stageIdx ? 'current' : s.id < stageIdx ? 'done' : '';
    return `<div class="stage-step ${cls}">${esc(s.label)}</div>`;
  }).join('');

  const semBadges = (word.sem || []).map((t) => `<span class="tag">${esc(t)}</span>`).join(' ');
  const stressHtml = stress && stress.highlighted
    ? `<div style="margin-top:6px;"><span class="stress-pill" title="${esc(stress.rule)}">Betonung: ${stress.html}</span></div>`
    : '';

  let interactionHtml = '';
  if (stageIdx === 0) {
    interactionHtml = `
      <div class="choice-grid">
        ${choices.map((ch) => `<button class="choice-btn" data-choice="${esc(ch)}">${esc(ch)}</button>`).join('')}
      </div>`;
  } else {
    const ctxLine = clozeSentence
      ? `<p class="muted"><strong>Kontext:</strong> ${esc(clozeSentence)}</p>`
      : (word.ex ? `<p class="muted"><strong>Beispiel (${esc(word.exLang || app.targetLang)}):</strong> ${esc(word.ex)}</p>` : '');
    interactionHtml = `
      ${ctxLine}
      <div class="row" style="margin-top:10px;">
        <input id="study-free-input" type="text" placeholder="Übersetzung auf ${app.targetLang.toUpperCase()} eingeben…" style="flex:1; min-width:200px;" />
        <button id="btn-study-check" class="primary">Prüfen</button>
      </div>`;
  }

  box.innerHTML = `
    <div class="row-between">
      <div class="row">${semBadges} <span class="tag good">POS: ${esc(word.p || 'n')}</span> <span class="tag">Modus: ${esc(hardening.recommendedMode)}</span></div>
      <div class="row">
        <button id="btn-study-speak" class="ghost">🔊 Anhören</button>
        <button id="btn-study-capture" class="ghost">+ Wortfang</button>
      </div>
    </div>
    <div class="prompt-word">${esc(prompt)}</div>
    <div class="muted">Zielsprache: <strong>${app.targetLang.toUpperCase()}</strong> · Nächstes Intervall (Gut): ${preview[3].scheduledDays}d</div>
    <div id="study-stress-slot" style="display:none;">${stressHtml}</div>
    ${interactionHtml}
    <div id="study-feedback"></div>
  `;

  $('btn-study-speak')?.addEventListener('click', () => {
    app.audio.speak(currentStudyTask.expected, { lang: app.targetLang });
  });
  $('btn-study-capture')?.addEventListener('click', () => {
    const res = app.core.fieldCapture.capture({
      term: currentStudyTask.expected,
      lang: app.targetLang,
      translation: currentStudyTask.prompt,
      context: word.ex || ''
    });
    toast(res.ok
      ? app.core.i18n.t('capture.saved', { term: currentStudyTask.expected })
      : app.core.i18n.t('capture.duplicate', { term: currentStudyTask.expected }));
  });

  if (stageIdx === 0) {
    box.querySelectorAll('.choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => handleStudySubmission(btn.dataset.choice, btn));
    });
  } else {
    const inp = $('study-free-input');
    const submitFree = () => handleStudySubmission(inp?.value || '');
    $('btn-study-check')?.addEventListener('click', submitFree);
    inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitFree(); });
    inp?.focus();
  }
}

function handleStudySubmission(answer, clickedBtn = null) {
  if (!currentStudyTask) return;
  const res = app.submitStudyAnswer(currentStudyTask, answer);
  const slot = $('study-stress-slot');
  if (slot) slot.style.display = 'block';

  const fb = $('study-feedback');
  const { verdict, review } = res;
  const trans = review.log.hardeningTransition;
  const transNote = trans
    ? `<div style="margin-top:4px;"><strong>${trans.direction === 'up' ? '🔥 Gehärtet' : '↩️ Rückgestuft'}:</strong> ${esc(trans.from)} → ${esc(trans.to)}</div>`
    : '';
  const warnNote = [
    verdict.accentWarning ? '⚠️ Akzent/Tilde beachten.' : '',
    verdict.articleMissing ? '⚠️ Artikel fehlt (für Stufe 3 Aktiv verpflichtend).' : ''
  ].filter(Boolean).join(' ');

  if (clickedBtn) {
    clickedBtn.classList.add(verdict.match ? 'ok' : 'bad');
    document.querySelectorAll('#study-stage-box .choice-btn').forEach((b) => { b.disabled = true; });
  }

  if (fb) {
    fb.innerHTML = `
      <div class="feedback-box ${verdict.match ? (warnNote ? 'warn' : '') : 'error'}">
        <div><strong>${verdict.match ? '✅ Richtig!' : '❌ Nicht ganz.'}</strong> Lösung: <strong>${esc(currentStudyTask.expected)}</strong></div>
        ${warnNote ? `<div class="muted">${esc(warnNote)}</div>` : ''}
        ${currentStudyTask.word.ex ? `<div class="muted" style="margin-top:4px;">Beispiel: ${esc(currentStudyTask.word.ex)}</div>` : ''}
        ${transNote}
        <div class="row" style="margin-top:10px;">
          <button id="btn-next-card" class="primary">Nächste Karte →</button>
          <button id="btn-speak-sol" class="ghost">🔊 Lösung sprechen</button>
        </div>
      </div>`;
    $('btn-next-card')?.addEventListener('click', renderStudyTask);
    $('btn-speak-sol')?.addEventListener('click', () => app.audio.speak(currentStudyTask.expected, { lang: app.targetLang }));
  }
}

/* ============================================================================
 * TAB 2: 6-Achsen-Grammatik-Arena & ha-BLÓ Stress-Explorer
 * ========================================================================== */

function renderGrammarDrill() {
  const axis = $('sel-grammar-axis')?.value || 'article_gender';
  currentGrammarDrill = app.getGrammarDrill(axis, app.targetLang);
  const box = $('grammar-drill-box');
  if (!box) return;
  if (!currentGrammarDrill) {
    box.innerHTML = `<p class="muted">Für diese Achse & Zielsprache wurde gerade kein Eintrag gefunden. Bitte Achse oder Sprache wechseln.</p>`;
    return;
  }

  const d = currentGrammarDrill;
  if (d.axis === 'syntax_case' && d.diagnosis) {
    const findingsHtml = d.diagnosis.findings.length > 0
      ? d.diagnosis.findings.map((f) => `<li><strong>${esc(f.rule)}</strong>: ${esc(f.hint)}</li>`).join('')
      : '<li>Keine speziellen Kasus-/Präpositions-Fallen im Satz erkannt.</li>';
    box.innerHTML = `
      <div class="prompt-word" style="font-size:1.2rem;">${esc(d.prompt)}</div>
      ${d.stress ? `<div style="margin:6px 0;"><span class="stress-pill">${d.stress.html}</span></div>` : ''}
      <ul>${findingsHtml}</ul>
      <button id="btn-next-drill" class="primary">Nächster Satz →</button>
    `;
    $('btn-next-drill')?.addEventListener('click', renderGrammarDrill);
    return;
  }

  const choicesHtml = Array.isArray(d.choices) && d.choices.length > 0
    ? `<div class="choice-grid">${d.choices.map((c) => `<button class="choice-btn" data-gchoice="${esc(c)}">${esc(c)}</button>`).join('')}</div>`
    : `<div class="row" style="margin-top:10px;">
         <input id="grammar-input" type="text" placeholder="Antwort eingeben…" style="flex:1;" />
         <button id="btn-grammar-check" class="primary">Prüfen</button>
       </div>`;

  box.innerHTML = `
    <div class="row-between">
      <span class="tag good">Achse: ${esc(d.axis)}</span>
      ${d.irregular ? '<span class="tag warn">Unregelmäßig (morph_de_en_es.json)</span>' : ''}
    </div>
    <div class="prompt-word" style="font-size:1.25rem;">${esc(d.prompt)}</div>
    ${d.hint ? `<div class="muted">Hinweis: ${esc(d.hint)}</div>` : ''}
    ${choicesHtml}
    <div id="grammar-feedback"></div>
  `;

  const evaluate = (val) => {
    const verdict = app.grammar.evaluateDrill(d, val);
    app.heatmap.recordEvent({
      cardId: d.word ? `${d.lang}_${d.word.id}` : `gram_${d.axis}`,
      isError: !verdict.correct,
      axis: d.axis,
      sem: d.word?.sem || [],
      pos: d.word?.p || 'n'
    });
    app.core.state.fsrs.heatmap = app.heatmap.serialize();
    app.core.persist();
    app.audio.playSfx(verdict.correct ? 'correct' : 'wrong');

    $('grammar-feedback').innerHTML = `
      <div class="feedback-box ${verdict.correct ? '' : 'error'}">
        <div><strong>${verdict.correct ? '✅ Korrekt!' : '❌ Falsch.'}</strong> Erwartet: <strong>${esc(d.fullSolution || d.expected)}</strong></div>
        ${d.stress ? `<div style="margin-top:6px;"><span class="stress-pill">${d.stress.html}</span> <span class="muted">${esc(d.stress.rule)}</span></div>` : ''}
        ${d.extra ? `<div class="muted" style="margin-top:4px;">${esc(d.extra)}</div>` : ''}
        <button id="btn-next-drill" class="primary" style="margin-top:10px;">Nächster Drill →</button>
      </div>`;
    $('btn-next-drill')?.addEventListener('click', renderGrammarDrill);
  };

  box.querySelectorAll('[data-gchoice]').forEach((b) => {
    b.addEventListener('click', () => evaluate(b.dataset.gchoice));
  });
  $('btn-grammar-check')?.addEventListener('click', () => evaluate($('grammar-input')?.value || ''));
  $('grammar-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') evaluate($('grammar-input')?.value || '');
  });
}

function updateStressExplorer() {
  const inp = $('stress-explorer-input')?.value || '';
  const out = $('stress-explorer-out');
  if (!out) return;
  if (!inp.trim()) {
    out.innerHTML = '<span class="muted">Gib ein spanisches Wort oder einen Satz ein (z. B. habló, teléfono, el país, construir).</span>';
    return;
  }
  const res = highlightSpanishStress(inp);
  out.innerHTML = `
    <div class="row">
      <span class="stress-pill">${res.html}</span>
      <span class="tag good">${esc(res.stressType)}</span>
      <button id="btn-stress-speak" class="ghost">🔊 Sprechen</button>
    </div>
    <div class="muted" style="margin-top:6px;">${esc(res.rule)}</div>
  `;
  $('btn-stress-speak')?.addEventListener('click', () => app.audio.speak(inp, { lang: 'es' }));
}

/* ============================================================================
 * TAB 3: Stories, Branching Dialogues, Shadowing, Slang & Wordox-Duell
 * ========================================================================== */

function renderArcadeSubView(mode) {
  const box = $('arcade-content');
  if (!box) return;
  const pack = app.datasets.storiesPack;
  const lang = app.targetLang;

  if (mode === 'wordox') {
    const st = app.wordox.getState();
    const hint = app.wordox.getHint();
    box.innerHTML = `
      <div class="row-between">
        <h3>⚔️ Wordox-Duell (${lang.toUpperCase()}) — Runde ${st.round}/${st.maxRounds}</h3>
        <div class="row">
          <span class="tag good">Du: ${st.playerScore} Pkt</span>
          <span class="tag warn">Bot: ${st.botScore} Pkt</span>
        </div>
      </div>
      <div class="tile-rack">
        ${st.rack.map((ch) => `<button class="tile" data-letter="${esc(ch)}">${esc(ch)}</button>`).join('')}
      </div>
      ${st.finished
        ? `<div class="feedback-box"><strong>Match beendet!</strong> Sieger: <strong>${st.winner === 'player' ? '🏆 Du!' : st.winner === 'bot' ? '🤖 Bot' : '🤝 Unentschieden'}</strong>
             <div style="margin-top:8px;"><button id="btn-wx-reset" class="primary">Neues Duell</button></div></div>`
        : `<div class="row">
             <input id="wx-input" type="text" placeholder="Wort aus den Buchstaben bilden (mind. 3 Buchstaben)…" style="flex:1;" />
             <button id="btn-wx-play" class="primary">Spielen</button>
             <button id="btn-wx-pass" class="ghost">Passen</button>
             <button id="btn-wx-hint" class="ghost">💡 Tipp</button>
           </div>
           <div id="wx-msg" class="muted" style="margin-top:6px;"></div>`
      }
      <div style="margin-top:12px;">
        ${st.history.map((h) => `
          <div class="muted">R${h.round}: Du <strong>${esc(h.player.word)}</strong> (+${h.player.pts}) · Bot <strong>${esc(h.bot.word)}</strong> (+${h.bot.pts})</div>
        `).join('')}
      </div>
    `;

    box.querySelectorAll('.tile').forEach((t) => {
      t.addEventListener('click', () => {
        const inp = $('wx-input');
        if (inp) { inp.value += t.dataset.letter; inp.focus(); }
      });
    });
    const submitWordox = () => {
      const val = $('wx-input')?.value || '';
      const r = app.wordox.playPlayerWord(val);
      if (!r.ok) {
        const reasons = {
          too_short: 'Mindestens 3 Buchstaben nötig.',
          already_used: 'Wort wurde in diesem Match schon gespielt.',
          invalid_letters: 'Nur Buchstaben aus dem aktuellen Rack verwenden!',
          not_in_dictionary: `„${val}“ nicht im lokalen ${lang.toUpperCase()}-Wörterbuch.`
        };
        if ($('wx-msg')) $('wx-msg').textContent = '⚠️ ' + (reasons[r.reason] || r.reason);
        app.audio.playSfx('wrong');
      } else {
        app.audio.playSfx('correct');
        renderArcadeSubView('wordox');
      }
    };
    $('btn-wx-play')?.addEventListener('click', submitWordox);
    $('wx-input')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitWordox(); });
    $('btn-wx-pass')?.addEventListener('click', () => { app.wordox.passTurn(); renderArcadeSubView('wordox'); });
    $('btn-wx-hint')?.addEventListener('click', () => {
      if ($('wx-msg')) {
        $('wx-msg').textContent = hint
          ? `💡 Mögliches Wort: ${hint.length} Buchstaben, startet mit „${hint.firstLetter}“ (${hint.translation})`
          : 'Kein Tipp für dieses Rack verfügbar — einfach passen.';
      }
    });
    $('btn-wx-reset')?.addEventListener('click', () => { app.wordox.reset(); renderArcadeSubView('wordox'); });
    return;
  }

  if (mode === 'slang') {
    currentSlangItem = app.getSlangQuizItem();
    if (!currentSlangItem) return;
    box.innerHTML = `
      <div class="row-between">
        <h3>🔥 Slang & Kultur-Arcade (${esc(currentSlangItem.category)})</h3>
        <button id="btn-slang-speak" class="ghost">🔊 Anhören (${esc(currentSlangItem.accent)})</button>
      </div>
      <div class="prompt-word" style="font-size:1.3rem;">${esc(currentSlangItem.prompt)}</div>
      <div class="choice-grid">
        ${currentSlangItem.choices.map((c) => `<button class="choice-btn" data-schoice="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
      <div id="slang-fb"></div>
    `;
    $('btn-slang-speak')?.addEventListener('click', () => app.audio.speak(currentSlangItem.expected, { lang, accent: currentSlangItem.accent }));
    box.querySelectorAll('[data-schoice]').forEach((b) => {
      b.addEventListener('click', () => {
        const ok = b.dataset.schoice === currentSlangItem.expected;
        app.audio.playSfx(ok ? 'correct' : 'wrong');
        b.classList.add(ok ? 'ok' : 'bad');
        $('slang-fb').innerHTML = `
          <div class="feedback-box ${ok ? '' : 'error'}">
            <strong>${ok ? '✅ Volltreffer!' : '❌ Lösung:'}</strong> ${esc(currentSlangItem.expected)}
            ${currentSlangItem.example ? `<div class="muted" style="margin-top:4px;">„${esc(currentSlangItem.example)}“</div>` : ''}
            <button id="btn-slang-next" class="primary" style="margin-top:8px;">Nächster Slang →</button>
          </div>`;
        $('btn-slang-next')?.addEventListener('click', () => renderArcadeSubView('slang'));
      });
    });
    return;
  }

  if (mode === 'stories') {
    const stories = pack?.stories?.[lang] || [];
    const story = stories[0];
    if (!story) { box.innerHTML = '<p class="muted">Keine Stories verfügbar.</p>'; return; }
    box.innerHTML = `
      <div class="row-between">
        <h3>📖 Offline-Stories (${lang.toUpperCase()})</h3>
        <select id="sel-story-pick">
          ${stories.map((s, i) => `<option value="${i}">[${esc(s.level)}] ${esc(s.title)}</option>`).join('')}
        </select>
      </div>
      <div id="story-body" style="margin-top:12px;"></div>
    `;
    const drawStory = (idx) => {
      const s = stories[idx] || stories[0];
      $('story-body').innerHTML = s.sentences.map((sent, i) => {
        const tr = sent[app.sourceLang] || sent.en || sent.de || '';
        return `
          <div class="card" style="padding:12px; margin-bottom:8px;">
            <div class="row-between">
              <strong>${i + 1}. ${esc(sent.t)}</strong>
              <button class="ghost" data-say="${esc(sent.t)}">🔊</button>
            </div>
            <div class="muted">${esc(tr)}</div>
          </div>`;
      }).join('');
      $('story-body').querySelectorAll('[data-say]').forEach((btn) => {
        btn.addEventListener('click', () => app.audio.speak(btn.dataset.say, { lang }));
      });
    };
    drawStory(0);
    $('sel-story-pick')?.addEventListener('change', (e) => drawStory(Number(e.target.value)));
    return;
  }

  if (mode === 'shadowing') {
    const items = pack?.shadowing?.[lang] || [];
    box.innerHTML = `
      <h3>🎙️ Shadowing-Trainer (${items.length} Sätze · ${lang.toUpperCase()})</h3>
      <div class="muted" style="margin-bottom:10px;">Höre den Satz ab (auch auf 0.75x Tempo) und sprich ihn rhythmisch laut nach.</div>
      ${items.slice(0, 8).map((sh) => `
        <div class="card" style="padding:12px; margin-bottom:8px;">
          <div class="row-between">
            <strong>${esc(sh.t)}</strong>
            <div class="row">
              <button class="ghost" data-sh="${esc(sh.t)}" data-rate="0.78">🐢 0.78x</button>
              <button class="primary" data-sh="${esc(sh.t)}" data-rate="1.0">🔊 1.0x</button>
            </div>
          </div>
          <div class="muted">${esc(sh[app.sourceLang] || sh.de || sh.en || '')}</div>
          ${sh.tip ? `<div class="tag warn" style="margin-top:6px;">💡 ${esc(sh.tip)}</div>` : ''}
        </div>
      `).join('')}
    `;
    box.querySelectorAll('[data-sh]').forEach((btn) => {
      btn.addEventListener('click', () => app.audio.speak(btn.dataset.sh, { lang, rate: Number(btn.dataset.rate) }));
    });
    return;
  }

  if (mode === 'dialogue') {
    const negs = pack?.dialogues?.negotiate?.[lang] || [];
    const flirts = pack?.dialogues?.flirt?.[lang] || [];
    const allD = [...negs, ...flirts];
    if (!currentDialogue || !allD.includes(currentDialogue)) {
      currentDialogue = allD[0];
      currentDialogueNodeIdx = 0;
      currentDialogueMeter = currentDialogue?.startMeter || 50;
    }
    if (!currentDialogue) { box.innerHTML = '<p class="muted">Keine Dialoge gefunden.</p>'; return; }
    const node = currentDialogue.nodes?.[currentDialogueNodeIdx];
    const loc = app.core.i18n.locale || 'de';
    const title = currentDialogue.title?.[loc] || currentDialogue.title?.de || currentDialogue.id;
    const nodeOpts = node?.opts || node?.options || [];

    box.innerHTML = `
      <div class="row-between" style="margin-bottom:8px;">
        <h3>💬 Branching-Dialog (${allD.length} Szenarien)</h3>
        <div class="row">
          <select id="sel-dlg-pick">
            ${allD.map((d, i) => `<option value="${i}" ${d === currentDialogue ? 'selected' : ''}>${esc(d.title?.[loc] || d.title?.de || d.id)}</option>`).join('')}
          </select>
          <span class="tag good">Vibe-Meter: ${currentDialogueMeter}%</span>
        </div>
      </div>
      <div class="muted"><strong>${esc(title)}</strong> · Rolle: ${esc(currentDialogue.role || 'NPC')}</div>
      ${node
        ? `<div class="feedback-box" style="margin-bottom:12px;">
             <strong>NPC:</strong> ${esc(node.npc)}
             <button id="btn-npc-speak" class="ghost" style="margin-left:8px;">🔊</button>
           </div>
           <div class="choice-grid">
             ${nodeOpts.map((opt, idx) => `
               <button class="choice-btn" data-dopt="${idx}">${esc(opt.text || opt.t || '')}</button>
             `).join('')}
           </div>`
        : `<div class="feedback-box">
             <strong>Dialog abgeschlossen!</strong> Endstand Vibe-Meter: <strong>${currentDialogueMeter}%</strong>
             <div style="margin-top:8px;"><button id="btn-dlg-restart" class="primary">Neu starten</button></div>
           </div>`
      }
    `;
    $('sel-dlg-pick')?.addEventListener('change', (e) => {
      currentDialogue = allD[Number(e.target.value)] || allD[0];
      currentDialogueNodeIdx = 0;
      currentDialogueMeter = currentDialogue?.startMeter || 50;
      renderArcadeSubView('dialogue');
    });
    $('btn-npc-speak')?.addEventListener('click', () => app.audio.speak(node.npc, { lang }));
    box.querySelectorAll('[data-dopt]').forEach((b) => {
      b.addEventListener('click', () => {
        const opt = nodeOpts[Number(b.dataset.dopt)];
        currentDialogueMeter = Math.min(100, Math.max(0, currentDialogueMeter + (opt?.delta || 0)));
        const feedback = opt?.coach?.[loc] || opt?.coach?.de || opt?.fb || '';
        if (feedback) toast(feedback);
        currentDialogueNodeIdx += 1;
        renderArcadeSubView('dialogue');
      });
    });
    $('btn-dlg-restart')?.addEventListener('click', () => {
      currentDialogueNodeIdx = 0;
      currentDialogueMeter = currentDialogue.startMeter || 50;
      renderArcadeSubView('dialogue');
    });
    return;
  }

  if (mode === 'colombia') {
    const regions = app.getColombiaRegions();
    const selRegion = $('sel-co-region')?.value || '';
    const quiz = app.getColombiaDialectQuiz(selRegion);
    const totalCoPairs = (app.datasets.falseFriends?.dialects?.es_CO_ES || []).length;
    const totalCoSlang = (app.datasets.slang || []).filter((w) => w.accent === 'es-CO' || w.cat === 'CO-Slang').length;

    box.innerHTML = `
      <div class="row-between" style="margin-bottom:10px;">
        <h3>🇨🇴 Kolumbien Pro Trainer (es-CO · ${totalCoPairs} Dialekt-Paare · ${totalCoSlang} Slang-Karten)</h3>
        <select id="sel-co-region">
          <option value="">Alle Regionen (${totalCoPairs})</option>
          ${regions.map((r) => `<option value="${esc(r)}" ${r === selRegion ? 'selected' : ''}>${esc(r)}</option>`).join('')}
        </select>
      </div>
      ${quiz ? `
        <div class="card" style="background:var(--bg-primary); margin-bottom:12px;">
          <div class="row-between">
            <div class="row">
              <span class="tag good">🇨🇴 ${esc(quiz.region)}</span>
              <span class="tag">🇪🇸 Spanien: ${esc(quiz.esSpain)}</span>
            </div>
            <button id="btn-co-speak" class="primary">🔊 es-CO sprechen</button>
          </div>
          <div class="prompt-word">${esc(quiz.coTerm)}</div>
          ${quiz.stress?.highlighted ? `<div style="margin-bottom:8px;"><span class="stress-pill">${quiz.stress.html}</span></div>` : ''}
          <div class="choice-grid">
            ${quiz.choices.map((c) => `<button class="choice-btn" data-cochoice="${esc(c)}">${esc(c)}</button>`).join('')}
          </div>
          <div id="co-quiz-fb"></div>
        </div>
      ` : '<p class="muted">Keine Einträge für diese Region.</p>'}

      <div class="card" style="background:var(--bg-primary); margin:0;">
        <h3>🧠 Kolumbien-Register-Scanner (Voseo · Sumercé · ¿Me regala? · Idiome)</h3>
        <input id="co-diag-input" type="text" value="¡Quiubo parce! ¿Me regala un tinto y un pandebono? Si querés vení a las cinco." style="width:100%; margin-bottom:8px;" />
        <div id="co-diag-out"></div>
      </div>
    `;

    $('sel-co-region')?.addEventListener('change', () => renderArcadeSubView('colombia'));
    $('btn-co-speak')?.addEventListener('click', () => app.audio.speak(quiz.coTerm, { lang: 'es', accent: 'es-CO' }));
    box.querySelectorAll('[data-cochoice]').forEach((b) => {
      b.addEventListener('click', () => {
        const ok = b.dataset.cochoice === quiz.expected;
        app.audio.playSfx(ok ? 'correct' : 'wrong');
        b.classList.add(ok ? 'ok' : 'bad');
        $('co-quiz-fb').innerHTML = `
          <div class="feedback-box ${ok ? '' : 'error'}">
            <div><strong>${ok ? '✅ ¡Qué chimba! Richtig!' : '❌ Bedeutung:'}</strong> ${esc(quiz.expected)} <em>(${esc(quiz.en)})</em></div>
            ${quiz.note ? `<div class="muted" style="margin-top:4px;">💡 ${esc(quiz.note)}</div>` : ''}
            <button id="btn-co-next" class="primary" style="margin-top:8px;">Nächster Kolumbien-Begriff →</button>
          </div>`;
        $('btn-co-next')?.addEventListener('click', () => renderArcadeSubView('colombia'));
      });
    });

    const renderCoDiag = () => {
      const txt = $('co-diag-input')?.value || '';
      const diag = app.analyzeColombianText(txt);
      const out = $('co-diag-out');
      if (!out) return;
      out.innerHTML = diag.findings.length === 0
        ? '<span class="muted">Neutrales Standard-Spanisch erkannt (keine spezifischen Kolumbien-Marker).</span>'
        : diag.findings.map((f) => `<div class="studio-result"><span class="tag good">${esc(f.region)}</span> ${esc(f.hint)}</div>`).join('');
    };
    renderCoDiag();
    $('co-diag-input')?.addEventListener('input', renderCoDiag);
  }
}

/* ============================================================================
 * TAB 4: Fehler-Heatmap & Dual-Slot-Speicher Backup
 * ========================================================================== */

function renderHeatmap() {
  const s = app.heatmap.getSummary();
  const box = $('heatmap-body');
  if (!box) return;

  const renderBars = (list, labelKey) => list.length === 0
    ? '<p class="muted">Noch keine Fehler-Hotspots erfasst — starte ein paar FSRS- oder Grammatik-Runden!</p>'
    : list.map((item) => `
        <div class="bar-row">
          <div class="row-between">
            <span><strong>${esc(item[labelKey])}</strong></span>
            <span class="muted">${item.errors}/${item.reviews} Fehler (${Math.round(item.errorRate * 100)}%)</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, Math.round(item.errorRate * 100))}%"></div></div>
        </div>
      `).join('');

  box.innerHTML = `
    <div class="grid-3" style="margin-bottom:14px;">
      <div class="card" style="margin:0;"><div class="muted">Gesamt-Reviews</div><div class="prompt-word">${s.totalReviews}</div></div>
      <div class="card" style="margin:0;"><div class="muted">Trefferquote</div><div class="prompt-word">${Math.round(s.overallAccuracy * 100)}%</div></div>
      <div class="card" style="margin:0;"><div class="muted">Fehler-Stoßzeit</div><div class="prompt-word">${String(s.peakErrorHour.hour).padStart(2, '0')}:00 Uhr</div></div>
    </div>
    <div class="grid-2">
      <div class="card" style="margin:0;">
        <h3>🎯 Schwächste Grammatik-Achsen</h3>
        ${renderBars(s.weakestAxes, 'axis')}
      </div>
      <div class="card" style="margin:0;">
        <h3>🧠 Schwächste Semantik-Domänen</h3>
        ${renderBars(s.weakestDomains, 'domain')}
      </div>
    </div>
  `;
}

/* ============================================================================
 * TAB 5: + Wortfang (Field-Capture)
 * ========================================================================== */

function renderCaptureList() {
  const list = app.core.fieldCapture.list();
  const box = $('capture-list');
  if (!box) return;
  if (list.length === 0) {
    box.innerHTML = '<p class="muted">Noch keine Wörter im Wortfang. Fange Begriffe im Alltag oder direkt beim Lernen ein.</p>';
    return;
  }
  box.innerHTML = list.map((it) => `
    <div class="card" style="padding:12px; margin-bottom:8px;">
      <div class="row-between">
        <div>
          <strong>${esc(it.term)}</strong> <span class="tag">${esc(it.lang.toUpperCase())}</span>
          <span class="tag ${it.status === 'promoted' ? 'good' : ''}">${esc(it.status)}</span>
          ${it.translation ? `<div class="muted">${esc(it.translation)}</div>` : ''}
          ${it.context ? `<div class="muted">„${esc(it.context)}“</div>` : ''}
        </div>
        <div class="row">
          <button class="ghost" data-cspeak="${esc(it.term)}" data-clang="${esc(it.lang)}">🔊</button>
          ${it.status === 'inbox' ? `<button class="primary" data-cpromo="${esc(it.id)}">In Deck aufnehmen</button>` : ''}
        </div>
      </div>
    </div>
  `).join('');

  box.querySelectorAll('[data-cspeak]').forEach((b) => {
    b.addEventListener('click', () => app.audio.speak(b.dataset.cspeak, { lang: b.dataset.clang }));
  });
  box.querySelectorAll('[data-cpromo]').forEach((b) => {
    b.addEventListener('click', () => {
      app.core.fieldCapture.promote(b.dataset.cpromo);
      toast('Eintrag in den aktiven Lernbestand übernommen!');
      renderCaptureList();
    });
  });
}

/* ============================================================================
 * TAB 6: 🌐 Online dazulernen (Strict Quality Gate 85/92 & Transparenz-Protokoll)
 * ========================================================================== */

function renderOnlinePanel() {
  const qList = app.onlineSync.getQuarantineList();
  const promoted = app.onlineSync.getPromotedEntries();
  const chain = app.onlineSync.verifyTransparencyIntegrity();
  const logEntries = app.onlineSync.getTransparencyLog(20).reverse();

  $('online-stats').innerHTML = `
    <span class="tag good">Quarantäne (learned_online): ${qList.length}</span>
    <span class="tag">Freigegeben: ${promoted.length}</span>
    <span class="tag ${chain.valid ? 'good' : 'bad'}">Hash-Chain: ${chain.valid ? '✅ Intakt' : '❌ Manipuliert'} (${chain.length} Events)</span>
  `;

  const qBox = $('online-quarantine-list');
  qBox.innerHTML = qList.length === 0
    ? '<p class="muted">Quarantäne „learned_online“ ist leer. Aktiviere Online-Opt-In und starte den Sync, um das 6-stufige Quality Gate live zu testen.</p>'
    : qList.map((rec) => `
        <div class="card" style="padding:12px; margin-bottom:8px;">
          <div class="row-between">
            <div>
              <strong>${esc(rec.entry.es)}</strong> · ${esc(rec.entry.de)} · <em>${esc(rec.entry.en)}</em>
              <div class="row" style="margin-top:4px;">
                <span class="tag ${rec.score >= 92 ? 'good' : 'warn'}">Score: ${rec.score}/100 (${rec.score >= 92 ? 'Verified ≥92' : 'Quarantäne 85–91'})</span>
                <span class="tag">Quelle: ${esc(rec.entry.provenance.provider)}</span>
                ${rec.entry.stress ? `<span class="tag">${esc(rec.entry.stress)}</span>` : ''}
              </div>
              ${rec.entry.ex ? `<div class="muted" style="margin-top:4px;">„${esc(rec.entry.ex)}“</div>` : ''}
            </div>
            <div class="row">
              <button class="primary" data-oapprove="${esc(rec.id)}">✅ Freigeben</button>
              <button class="danger" data-odiscard="${esc(rec.id)}">Verwerfen</button>
            </div>
          </div>
        </div>
      `).join('');

  qBox.querySelectorAll('[data-oapprove]').forEach((b) => {
    b.addEventListener('click', () => {
      app.onlineSync.approveAndPromote(b.dataset.oapprove);
      toast('Aus Quarantäne freigegeben & im Transparenz-Protokoll verankert.');
      renderOnlinePanel();
    });
  });
  qBox.querySelectorAll('[data-odiscard]').forEach((b) => {
    b.addEventListener('click', () => {
      app.onlineSync.discardFromQuarantine(b.dataset.odiscard);
      toast('Kandidat verworfen & protokolliert.');
      renderOnlinePanel();
    });
  });

  $('online-protocol-log').innerHTML = logEntries.length === 0
    ? '<div class="muted">Noch keine Sync-Ereignisse protokolliert.</div>'
    : logEntries.map((e) => `<div>#${e.seq} [${esc(e.ts.slice(11, 19))}] <strong>${esc(e.action)}</strong> · hash:${esc(e.hash)} · ${esc(JSON.stringify(e.payload))}</div>`).join('');
}


/* ============================================================================
 * TAB 4 (v5.3): Studio-Dashboard (Eigene Decks, 15.680-Wort-Suche, Anki & Restore)
 * ========================================================================== */

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

async function renderStudio() {
  if (!app.studio) return;
  const decks = app.studio.listDecks();
  if (!selectedStudioDeckId && decks.length > 0) selectedStudioDeckId = decks[0].id;

  const est = await app.native.getStorageEstimate();
  const badge = $('studio-storage-badge');
  if (badge) {
    badge.textContent = `Speicher: ${est.usageMB} MB · ${est.persisted ? '🔒 Persistent' : 'Standard'} · ${app.native.getPlatform()}`;
  }

  const listBox = $('studio-decks-list');
  if (listBox) {
    listBox.innerHTML = decks.length === 0
      ? '<p class="muted">Noch keine eigenen Decks angelegt. Erstelle oben dein erstes Deck oder importiere eine Anki-TSV/CSV-Datei.</p>'
      : decks.map((d) => `
          <div class="deck-item ${d.id === selectedStudioDeckId ? 'active-deck' : ''}">
            <div class="row-between">
              <div>
                <strong>${esc(d.name)}</strong>
                <span class="tag good">${d.cardCount} Karten</span>
                <span class="tag">${esc(d.targetLang.toUpperCase())}</span>
              </div>
              <div class="row">
                <button class="ghost" data-sselect="${esc(d.id)}">Öffnen</button>
                <button class="primary" data-sstudy="${esc(d.id)}">⚡ Lernen</button>
                <button class="ghost" data-simport="${esc(d.id)}">⬆️ CSV/Anki</button>
                <button class="ghost" data-sexport="${esc(d.id)}">⬇️ Anki TSV</button>
                <button class="danger" data-sdel="${esc(d.id)}">✕</button>
              </div>
            </div>
          </div>
        `).join('');

    listBox.querySelectorAll('[data-sselect]').forEach((b) => {
      b.addEventListener('click', () => { selectedStudioDeckId = b.dataset.sselect; renderStudio(); });
    });
    listBox.querySelectorAll('[data-sstudy]').forEach((b) => {
      b.addEventListener('click', () => {
        const res = app.activateCustomDeckForStudy(b.dataset.sstudy);
        if (res.ok) {
          toast(`Deck „${res.deckName}“ (${res.count} Karten) in FSRS aktiviert!`);
          renderStudyTask();
          switchTab('study');
        } else {
          toast('Deck ist noch leer — füge zuerst mindestens eine Karte hinzu.');
        }
      });
    });
    listBox.querySelectorAll('[data-simport]').forEach((b) => {
      b.addEventListener('click', () => {
        selectedStudioDeckId = b.dataset.simport;
        $('file-import-deck')?.click();
      });
    });
    listBox.querySelectorAll('[data-sexport]').forEach((b) => {
      b.addEventListener('click', () => {
        const exp = app.studio.exportDeck(b.dataset.sexport, 'anki_tsv');
        if (exp.ok) {
          downloadTextFile(exp.filename, exp.content, exp.mime);
          toast(`Anki-TSV exportiert: ${exp.filename}`);
        }
      });
    });
    listBox.querySelectorAll('[data-sdel]').forEach((b) => {
      b.addEventListener('click', () => {
        app.studio.deleteDeck(b.dataset.sdel);
        if (selectedStudioDeckId === b.dataset.sdel) selectedStudioDeckId = null;
        toast('Deck gelöscht.');
        renderStudio();
      });
    });
  }

  renderDeckEditor();
  renderStudioCatalogSearch();
}

function renderDeckEditor() {
  const ed = $('studio-deck-editor');
  if (!ed) return;
  const deck = selectedStudioDeckId ? app.studio.getDeck(selectedStudioDeckId) : null;
  if (!deck) {
    ed.innerHTML = '';
    return;
  }

  ed.innerHTML = `
    <div class="card" style="margin:0; background:var(--bg-primary);">
      <div class="row-between" style="margin-bottom:8px;">
        <h3>📝 Deck bearbeiten: ${esc(deck.name)} (${deck.cards.length} Karten)</h3>
        <button id="btn-export-deck-json" class="ghost">⬇️ JSON Export</button>
      </div>
      <div class="grid-3" style="margin-bottom:8px;">
        <input id="ed-card-de" type="text" placeholder="Deutsch (z. B. der Kaffee)" />
        <input id="ed-card-es" type="text" placeholder="Spanisch (z. B. el tinto)" />
        <input id="ed-card-en" type="text" placeholder="Englisch (z. B. black coffee)" />
      </div>
      <div class="row" style="margin-bottom:10px;">
        <input id="ed-card-ex" type="text" placeholder="Beispielsatz (optional)" style="flex:1;" />
        <button id="btn-ed-add-card" class="primary">+ Karte hinzufügen</button>
      </div>
      <div>
        ${deck.cards.slice(0, 15).map((c) => `
          <div class="row-between studio-result">
            <div><strong>${esc(c.es || c.en || c.de)}</strong> · ${esc(c.de)} · <em>${esc(c.en)}</em></div>
            <button class="ghost" data-rmcard="${esc(c.id)}">✕</button>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  $('btn-export-deck-json')?.addEventListener('click', () => {
    const exp = app.studio.exportDeck(deck.id, 'json');
    if (exp.ok) downloadTextFile(exp.filename, exp.content, exp.mime);
  });
  $('btn-ed-add-card')?.addEventListener('click', () => {
    const res = app.studio.addCard(deck.id, {
      de: $('ed-card-de')?.value,
      es: $('ed-card-es')?.value,
      en: $('ed-card-en')?.value,
      ex: $('ed-card-ex')?.value
    });
    if (res.ok) {
      toast('Karte zum Deck hinzugefügt.');
      renderStudio();
    } else {
      toast(`Nicht hinzugefügt (${res.reason}).`);
    }
  });
  ed.querySelectorAll('[data-rmcard]').forEach((b) => {
    b.addEventListener('click', () => {
      app.studio.removeCard(deck.id, b.dataset.rmcard);
      renderStudio();
    });
  });
}

function renderStudioCatalogSearch() {
  const box = $('studio-search-results');
  if (!box || !app.studio) return;
  const query = $('studio-search-q')?.value || '';
  const pos = $('studio-search-pos')?.value || '';
  const domain = $('studio-search-domain')?.value || '';
  const hits = app.studio.searchCatalog(app.getFullCatalog(), { query, pos, domain, limit: 25 });

  box.innerHTML = hits.length === 0
    ? '<p class="muted">Keine Treffer im 15.720-Wörter-Katalog.</p>'
    : hits.map((w, i) => `
        <div class="row-between studio-result">
          <div>
            <strong>${esc(w.es || '')}</strong> · ${esc(w.de || '')} · <em>${esc(w.en || '')}</em>
            <div class="row" style="margin-top:3px;">
              <span class="tag">${esc(w.p || '')}</span>
              ${(w.sem || []).map((t) => `<span class="tag good">${esc(t)}</span>`).join('')}
            </div>
          </div>
          <div class="row">
            <button class="ghost" data-cat-speak="${esc(w[app.targetLang] || w.es || w.en || w.de)}">🔊</button>
            <button class="primary" data-cat-add="${i}">+ Deck</button>
          </div>
        </div>
      `).join('');

  box.querySelectorAll('[data-cat-speak]').forEach((b) => {
    b.addEventListener('click', () => app.audio.speak(b.dataset.catSpeak, { lang: app.targetLang }));
  });
  box.querySelectorAll('[data-cat-add]').forEach((b) => {
    b.addEventListener('click', () => {
      const word = hits[Number(b.dataset.catAdd)];
      if (!selectedStudioDeckId) {
        const created = app.studio.createDeck('Mein Voxify Deck', { targetLang: app.targetLang });
        if (created.ok) selectedStudioDeckId = created.deck.id;
      }
      const res = app.studio.addCard(selectedStudioDeckId, word);
      toast(res.ok ? `„${word[app.targetLang] || word.de}“ zum Deck hinzugefügt.` : 'Bereits im Deck enthalten.');
      renderDeckEditor();
    });
  });
}

function updateOnlineProviderVisibility() {
  const prov = $('online-provider')?.value || 'demo';
  if ($('online-gemini-box')) $('online-gemini-box').style.display = prov === 'gemini' ? 'block' : 'none';
  if ($('online-custom-box')) $('online-custom-box').style.display = prov === 'custom' ? 'block' : 'none';
}

function handleBackupRestoreFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const res = app.restoreBackupSnapshot(String(reader.result || ''));
    if (res.ok) {
      toast(app.core.i18n.t('backup.restored'));
      updateHeaderStatus();
      renderStudyTask();
      renderHeatmap();
      renderStudio();
      renderCaptureList();
      renderOnlinePanel();
    } else {
      toast(`Backup abgelehnt: ${res.reason}`);
    }
  };
  reader.readAsText(file);
}

/* ============================================================================
 * Bootstrap
 * ========================================================================== */

async function bootstrap() {
  app.core.errorBoundary.install(window);
  app.core.errorBoundary.subscribe((err) => toast(`⚠️ Fehler abgefangen: ${err.message}`));

  // Service Worker für 100% Flugmodus registrieren
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const info = await app.boot();
  $('boot-summary').textContent =
    `${info.vocabTotal.toLocaleString('de-DE')} Wörter · ${info.semTagged.toLocaleString('de-DE')} sem-Tags · Audio: ${info.audioPack.packLoaded ? `Studio-Pack (${info.audioPack.packCount})` : 'Native/Web-TTS'}`;

  populateAccents();
  updateHeaderStatus();

  // Header Controls
  $('sel-target-lang')?.addEventListener('change', (e) => {
    app.setTargetLang(e.target.value);
    populateAccents();
    renderStudyTask();
    renderGrammarDrill();
    renderArcadeSubView('wordox');
  });
  $('sel-accent')?.addEventListener('change', (e) => {
    app.audio.setAccent(app.targetLang, e.target.value);
    toast(`Akzent: ${e.target.value}`);
  });
  $('btn-gender')?.addEventListener('click', (e) => {
    app.audio.setGender(app.audio.gender === 'f' ? 'm' : 'f');
    e.target.textContent = app.audio.gender === 'f' ? '♀ Stimme' : '♂ Stimme';
  });
  $('btn-theme')?.addEventListener('click', () => {
    app.core.theme.cycle();
    app.core.persist();
    updateHeaderStatus();
  });
  $('sel-ui-lang')?.addEventListener('change', (e) => {
    app.core.i18n.setLocale(e.target.value);
    app.core.persist();
    updateHeaderStatus();
    renderStudyTask();
  });

  // Tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Grammatik Controls
  $('sel-grammar-axis').innerHTML = GRAMMAR_AXES.map((a) => `<option value="${a}">${a}</option>`).join('');
  $('sel-grammar-axis')?.addEventListener('change', renderGrammarDrill);
  $('stress-explorer-input')?.addEventListener('input', updateStressExplorer);

  // Arcade Sub-Tabs
  document.querySelectorAll('[data-arcade]').forEach((b) => {
    b.addEventListener('click', () => renderArcadeSubView(b.dataset.arcade));
  });

  // Wortfang Form
  $('btn-add-capture')?.addEventListener('click', () => {
    const term = $('cap-term')?.value || '';
    const lang = $('cap-lang')?.value || app.targetLang;
    const translation = $('cap-trans')?.value || '';
    const context = $('cap-ctx')?.value || '';
    const res = app.core.fieldCapture.capture({ term, lang, translation, context });
    if (res.ok) {
      $('cap-term').value = '';
      $('cap-trans').value = '';
      $('cap-ctx').value = '';
      toast(app.core.i18n.t('capture.saved', { term }));
      renderCaptureList();
    } else {
      toast(app.core.i18n.t('capture.duplicate', { term: term || '?' }));
    }
  });

  // Backup Export / Import
  $('btn-export-backup')?.addEventListener('click', () => {
    const snap = app.core.storage.exportSnapshot();
    const blob = new Blob([snap], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `voxify_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    toast('Dual-Slot-Backup exportiert (mit FNV-1a-Checksumme).');
  });

  // Native Capacitor & PWA Hardening (StatusBar, Back-Button, Persistent Storage, SplashScreen)
  app.native.onNotify = toast;
  await app.native.syncStatusBar(app.core.theme.current);
  await app.native.requestPersistentStorage();
  app.native.registerBackButton({
    getActiveTab: () => activeTabId,
    navigateToTab: (t) => switchTab(t),
    exitMessage: app.core.i18n.t('native.exit_hint')
  });
  app.core.theme.subscribe((t) => app.native.syncStatusBar(t.id));
  await app.native.hideSplashScreen();

  // Wake Lock Toggle (Shadowing / Audio)
  $('btn-wakelock')?.addEventListener('click', async (e) => {
    if (app.native.wakeLockSentinel) {
      await app.native.releaseWakeLock();
      e.target.textContent = '💡 Wach halten: AUS';
    } else {
      const r = await app.native.acquireWakeLock();
      e.target.textContent = r.active ? '💡 Wach halten: AKTIV' : '💡 Nicht unterstützt';
    }
  });

  // Studio Controls
  const domSel = $('studio-search-domain');
  if (domSel) {
    domSel.innerHTML = '<option value="">Alle 23 Domänen</option>' +
      CANONICAL_SEM_DOMAINS.map((d) => `<option value="${d}">${d}</option>`).join('');
  }
  $('btn-create-deck')?.addEventListener('click', () => {
    const name = $('studio-deck-name')?.value || '';
    const lang = $('studio-deck-lang')?.value || app.targetLang;
    const res = app.studio.createDeck(name, { targetLang: lang });
    if (res.ok) {
      $('studio-deck-name').value = '';
      selectedStudioDeckId = res.deck.id;
      toast(app.core.i18n.t('studio.deck_created', { name: res.deck.name }));
      renderStudio();
    }
  });
  $('studio-search-q')?.addEventListener('input', renderStudioCatalogSearch);
  $('studio-search-pos')?.addEventListener('change', renderStudioCatalogSearch);
  $('studio-search-domain')?.addEventListener('change', renderStudioCatalogSearch);

  $('file-import-deck')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file || !selectedStudioDeckId) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = app.studio.importIntoDeck(selectedStudioDeckId, String(reader.result || ''));
      toast(res.ok ? app.core.i18n.t('studio.import_ok', { count: res.added }) + ` (${res.skipped} übersprungen)` : `Import fehlgeschlagen (${res.reason}).`);
      renderStudio();
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Backup Export & Restore (Studio + Heatmap)
  const triggerExport = () => {
    const snap = app.core.storage.exportSnapshot();
    downloadTextFile(`voxify_backup_${new Date().toISOString().slice(0, 10)}.json`, snap, 'application/json');
    toast('Dual-Slot-Backup exportiert (mit FNV-1a-Checksumme).');
  };
  $('btn-studio-export-backup')?.addEventListener('click', triggerExport);
  $('btn-studio-import-backup')?.addEventListener('click', () => $('file-import-backup')?.click());
  $('btn-import-backup-hm')?.addEventListener('click', () => $('file-import-backup')?.click());
  $('file-import-backup')?.addEventListener('change', (e) => {
    handleBackupRestoreFile(e.target.files?.[0]);
    e.target.value = '';
  });

  // Online dazulernen Controls (Live-APIs: Demo / Wiktionary / Gemini / Custom)
  const savedApi = app.core.state.apiSettings || {};
  if ($('online-provider') && savedApi.provider) $('online-provider').value = savedApi.provider;
  if ($('online-gemini-key') && savedApi.geminiKey) $('online-gemini-key').value = savedApi.geminiKey;
  if ($('online-gemini-model') && savedApi.geminiModel) $('online-gemini-model').value = savedApi.geminiModel;
  if ($('online-endpoint') && savedApi.customEndpoint) $('online-endpoint').value = savedApi.customEndpoint;
  updateOnlineProviderVisibility();

  $('online-provider')?.addEventListener('change', () => {
    updateOnlineProviderVisibility();
    app.saveApiSettings({ provider: $('online-provider').value });
  });
  $('online-optin-toggle')?.addEventListener('click', () => {
    app.core.connectivity.setUserOptIn(!app.core.connectivity.userOptIn);
    app.core.persist();
    updateHeaderStatus();
  });
  $('btn-run-online-sync')?.addEventListener('click', async () => {
    const provider = $('online-provider')?.value || 'demo';
    const topic = $('online-topic')?.value.trim() || 'everyday';
    const apiKey = $('online-gemini-key')?.value.trim() || '';
    const geminiModel = $('online-gemini-model')?.value || 'gemini-2.5-flash';
    const customEndpoint = $('online-endpoint')?.value.trim() || '';
    app.saveApiSettings({ provider, geminiKey: apiKey, geminiModel, customEndpoint });

    const res = await app.runOnlineLearnSync({ provider, topic, apiKey, geminiModel, customEndpoint });
    if (!res.ok) {
      toast(`Sync blockiert/Fehler (${res.reason}) — im Transparenz-Protokoll vermerkt.`);
    } else {
      toast(`Live-Sync (${provider}): ${res.summary.verified} Verified (≥92), ${res.summary.quarantined} Quarantäne (85–91), ${res.summary.rejected} geblockt!`);
    }
    renderOnlinePanel();
  });

  // Initial Render
  renderStudyTask();
  renderGrammarDrill();
  updateStressExplorer();
  renderArcadeSubView('wordox');
  renderStudio();
  renderCaptureList();
  renderOnlinePanel();

  if (app.core.bootInfo.recovered) {
    toast(app.core.i18n.t('storage.recovered'));
  }
}

bootstrap().catch((err) => {
  const el = $('boot-summary');
  if (el) el.textContent = `Startfehler (bitte über lokalen HTTP-Server öffnen): ${err.message}`;
});
