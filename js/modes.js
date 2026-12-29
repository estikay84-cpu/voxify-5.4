/**
 * VOXIFY // Polyglot AI v5.4 — js/modes.js
 * Zentrale Lern- & Arcade-Engine:
 *  - VelozAppController: lädt alle v3-Wörterbücher, Morphologie, False Friends, Slang & Stories
 *  - FSRS-Adaptive-Session (Passiv MCQ -> Kontext Cloze/Grammatik -> Aktiv Freitext)
 *  - 6-Achsen-Grammatik-Arena inkl. Spanisch-Betonungs-Explorer (ha-BLÓ)
 *  - Wordox-Duell (Offline-KI-Gegner auf echtem v3-Wortschatz)
 *  - Slang- & Speed-Arcade (slang_memes_v2.json)
 *  - Stories, Branching Dialogues (negotiate / flirt), Briefings & Shadowing
 *  - „🌐 Online dazulernen“-Sync (mit realistischem Demo-Feed & konfigurierbarem Custom-Endpoint)
 */

import { VelozCore, fuzzyMatch, normalizeText } from './core.js';
import { VelozFSRS, ErrorHeatmap, RATINGS } from './fsrs.js';
import { VelozGrammarEngine, highlightSpanishStress, GRAMMAR_AXES } from './grammar.js';
import { StrictQualityGate, OnlineLearnSync, LiveSourceRouter } from './online_learn.js';
import { VoxifyStudioManager } from './studio.js';
import { VoxifyNativeBridge } from './native.js';
import { VelozAudio } from './audio.js';

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function cleanPrimary(str) {
  return String(str ?? '').split('/')[0].replace(/\([^)]*\)/g, '').trim();
}

/* ============================================================================
 * 1. Wordox-Duell (Offline-Bot auf v3-Wortschatz)
 * ========================================================================== */

export class WordoxDuelEngine {
  constructor(vocabPool = [], lang = 'es') {
    this.lang = lang;
    this.wordSet = new Set();
    this.wordLookup = new Map();
    this._indexPool(vocabPool, lang);
    this.reset();
  }

  _indexPool(pool, lang) {
    this.wordSet.clear();
    this.wordLookup.clear();
    for (const item of pool) {
      const raw = cleanPrimary(item?.[lang] || '');
      const clean = normalizeText(raw, { keepDiacritics: false, stripArticle: true });
      if (clean && /^[a-z]{3,10}$/.test(clean) && !clean.includes(' ')) {
        this.wordSet.add(clean);
        if (!this.wordLookup.has(clean)) this.wordLookup.set(clean, item);
      }
    }
  }

  reset() {
    this.rack = this._dealLetters(9);
    this.playerScore = 0;
    this.botScore = 0;
    this.round = 1;
    this.maxRounds = 6;
    this.history = [];
    this.usedWords = new Set();
    this.finished = false;
    return this.getState();
  }

  _dealLetters(count = 9) {
    const vowels = 'aaeeiioou';
    const cons = this.lang === 'es'
      ? 'bcdfghlmnprstvzrlns'
      : this.lang === 'de'
        ? 'bcdfghklmnprstzrnst'
        : 'bcdfghklmnprstvwyrns';
    const out = [];
    for (let i = 0; i < count; i++) {
      const src = i < 4 ? vowels : cons;
      out.push(src[Math.floor(Math.random() * src.length)]);
    }
    return shuffle(out);
  }

  _canBuildFromRack(word, rack) {
    const counts = {};
    for (const ch of rack) counts[ch] = (counts[ch] || 0) + 1;
    for (const ch of word) {
      if (!counts[ch]) return false;
      counts[ch] -= 1;
    }
    return true;
  }

  _scoreWord(word) {
    const base = word.length * 10;
    const bonus = word.length >= 6 ? 25 : word.length >= 5 ? 10 : 0;
    return base + bonus;
  }

  playPlayerWord(rawInput) {
    if (this.finished) return { ok: false, reason: 'match_finished' };
    const word = normalizeText(rawInput, { keepDiacritics: false, stripArticle: true });
    if (word.length < 3) return { ok: false, reason: 'too_short' };
    if (this.usedWords.has(word)) return { ok: false, reason: 'already_used' };
    if (!this._canBuildFromRack(word, this.rack)) return { ok: false, reason: 'invalid_letters' };
    if (!this.wordSet.has(word)) return { ok: false, reason: 'not_in_dictionary' };

    const pts = this._scoreWord(word);
    this.playerScore += pts;
    this.usedWords.add(word);
    const entry = this.wordLookup.get(word);

    // Bot-Zug auf demselben Rack (sucht 1 gültiges, unbenutztes Wort)
    const botPlay = this._botTurn();
    this.history.unshift({
      round: this.round,
      player: { word, pts, translation: entry?.de || entry?.en || '' },
      bot: botPlay
    });

    this.round += 1;
    if (this.round > this.maxRounds) {
      this.finished = true;
    } else {
      this.rack = this._dealLetters(9);
    }
    return { ok: true, pts, entry, botPlay, state: this.getState() };
  }

  passTurn() {
    if (this.finished) return { ok: false, reason: 'match_finished' };
    const botPlay = this._botTurn();
    this.history.unshift({
      round: this.round,
      player: { word: '— (Pass)', pts: 0, translation: '' },
      bot: botPlay
    });
    this.round += 1;
    if (this.round > this.maxRounds) {
      this.finished = true;
    } else {
      this.rack = this._dealLetters(9);
    }
    return { ok: true, botPlay, state: this.getState() };
  }

  _botTurn() {
    const candidates = [];
    for (const w of this.wordSet) {
      if (w.length >= 3 && w.length <= 7 && !this.usedWords.has(w) && this._canBuildFromRack(w, this.rack)) {
        candidates.push(w);
        if (candidates.length >= 25) break;
      }
    }
    if (candidates.length === 0) return { word: '— (Bot passt)', pts: 0, translation: '' };
    // Wähle ein mittelstarkes Wort (fair & fordernd)
    candidates.sort((a, b) => b.length - a.length);
    const pick = candidates[Math.min(candidates.length - 1, Math.floor(Math.random() * Math.min(4, candidates.length)))];
    const pts = this._scoreWord(pick);
    this.botScore += pts;
    this.usedWords.add(pick);
    const entry = this.wordLookup.get(pick);
    return { word: pick, pts, translation: entry?.de || entry?.en || '' };
  }

  getHint() {
    for (const w of this.wordSet) {
      if (w.length >= 3 && !this.usedWords.has(w) && this._canBuildFromRack(w, this.rack)) {
        return { length: w.length, firstLetter: w[0].toUpperCase(), translation: this.wordLookup.get(w)?.de || '' };
      }
    }
    return null;
  }

  getState() {
    return {
      lang: this.lang,
      rack: [...this.rack],
      playerScore: this.playerScore,
      botScore: this.botScore,
      round: Math.min(this.round, this.maxRounds),
      maxRounds: this.maxRounds,
      finished: this.finished,
      winner: this.finished
        ? (this.playerScore > this.botScore ? 'player' : this.playerScore < this.botScore ? 'bot' : 'draw')
        : null,
      history: this.history
    };
  }
}

/* ============================================================================
 * 2. Demo-Online-Feed für „🌐 Online dazulernen“ (falls kein Custom-API-Key aktiv)
 * ========================================================================== */

export const CURATED_ONLINE_PACK = Object.freeze([
  {
    de: 'der Kaffeebecher',
    en: 'coffee mug',
    es: 'la taza de café',
    p: 'n',
    ex: 'Necesito una taza de café caliente antes de empezar el día.',
    exLang: 'es',
    sem: ['drink', 'object'],
    gram: { de: { g: 'm' }, es: { g: 'f' } },
    accent: 'es-CO',
    provenance: { provider: 'rae', confidence: 0.96, corroboratedBy: ['dwds'] }
  },
  {
    de: 'die Sprachnachricht',
    en: 'voice message',
    es: 'la nota de voz',
    p: 'n',
    ex: 'Te mando una nota de voz porque voy caminando por la calle.',
    exLang: 'es',
    sem: ['communication', 'tech'],
    gram: { de: { g: 'f' }, es: { g: 'f' } },
    accent: 'es-CO',
    provenance: { provider: 'rae', confidence: 0.95, corroboratedBy: ['wiktionary'] }
  },
  {
    de: 'das Reisebudget',
    en: 'travel budget',
    es: 'el presupuesto de viaje',
    p: 'n',
    ex: 'Nuestro presupuesto de viaje incluye vuelos, hostales y comida local.',
    exLang: 'es',
    sem: ['finance', 'transport'],
    gram: { de: { g: 'n' } }, // bewusst unvollständig -> Score 91 -> Quarantäne (85..91)
    accent: 'es-CO',
    provenance: { provider: 'community_feed', confidence: 0.79, corroboratedBy: [] }
  },
  {
    de: 'peinlich berührt',
    en: 'embarrassed',
    es: 'embarazada',
    p: 'adj',
    ex: 'Ella estaba muy embarazada por el error.',
    exLang: 'es',
    sem: ['emotion'],
    provenance: { provider: 'gemini_verified', confidence: 0.94, corroboratedBy: ['wiktionary'] }
    // Bewusster False-Friend-Köder -> wird vom Gate 4 (G4_FALSE_FRIEND_TRAP) live abgefangen!
  },
  {
    de: 'die Zeit',
    en: 'time',
    es: 'el tiempo',
    p: 'n',
    ex: 'No tengo mucho tiempo hoy.',
    exLang: 'es',
    sem: ['time'],
    gram: { de: { g: 'f' }, es: { g: 'm' } },
    provenance: { provider: 'rae', confidence: 0.99, corroboratedBy: ['dwds'] }
    // Bewusstes Duplikat -> wird vom Gate 3 (G3_EXACT_DUPLICATE_IN_CORE) abgefangen!
  }
]);

/* ============================================================================
 * 3. VelozAppController — Unified Facade für UI & Tests
 * ========================================================================== */

export class VelozAppController {
  constructor(options = {}) {
    this.core = new VelozCore(options.coreOptions || {});
    this.fsrs = new VelozFSRS(options.fsrsOptions || { requestRetention: 0.90 });
    this.heatmap = new ErrorHeatmap(this.core.state.fsrs?.heatmap || null);
    this.audio = new VelozAudio(options.audioOptions || {});
    this.targetLang = options.targetLang || 'es';
    this.sourceLang = options.sourceLang || 'de';

    this.datasets = {
      de: [],
      en: [],
      es: [],
      slang: [],
      morph: null,
      falseFriends: null,
      storiesPack: null
    };

    this.grammar = null;
    this.qualityGate = null;
    this.onlineSync = null;
    this.wordox = null;
    this.studio = null;
    this.native = new VoxifyNativeBridge(options.nativeOptions || {});
    this.liveRouter = null;
    this.activeCustomDeckId = null;
    this.ready = false;
  }

  async boot({ dataLoader = null } = {}) {
    const loadJson = dataLoader || (async (path) => {
      const res = await fetch(path);
      if (!res.ok) throw new Error(`Failed to load ${path}: HTTP ${res.status}`);
      return res.json();
    });

    const [deDict, enDict, esDict, slangDict, morphData, ffData, storiesPack] = await Promise.all([
      loadJson('./data/german_top5000_v3.json'),
      loadJson('./data/english_top5000_v3.json'),
      loadJson('./data/spanish_top5000_v3.json'),
      loadJson('./data/slang_memes_v2.json'),
      loadJson('./data/morph_de_en_es.json'),
      loadJson('./data/false_friends_dialects.json'),
      loadJson('./data/offline_stories_dialogues_v2.json')
    ]);

    this.datasets = {
      de: deDict.words || [],
      en: enDict.words || [],
      es: esDict.words || [],
      slang: slangDict.words || [],
      morph: morphData,
      falseFriends: ffData,
      storiesPack
    };

    this.grammar = new VelozGrammarEngine({
      morphData,
      falseFriendsData: ffData,
      dictionaries: [deDict, enDict, esDict]
    });

    this.qualityGate = new StrictQualityGate({
      grammarEngine: this.grammar,
      dictionaries: [deDict, enDict, esDict, slangDict]
    });

    this.onlineSync = new OnlineLearnSync({
      connectivityGuard: this.core.connectivity,
      qualityGate: this.qualityGate,
      initialState: this.core.state.onlineLearn || null,
      autoPromoteVerified: false,
      onStateChange: (serialized) => {
        this.core.state.onlineLearn = serialized;
        this.core.persist();
      }
    });

    this.studio = new VoxifyStudioManager({
      initialDecks: this.core.state.customDecks || [],
      onChange: (decks) => {
        this.core.state.customDecks = decks;
        this.core.persist();
      }
    });

    this.liveRouter = new LiveSourceRouter({
      demoPack: CURATED_ONLINE_PACK
    });

    this._seedInitialFsrsDeck(this.targetLang, 30);
    this.wordox = new WordoxDuelEngine(this.getActivePool(this.targetLang), this.targetLang);

    // Optionales Studio-Audio-Pack suchen (fehlerfrei, falls nicht vorhanden)
    await this.audio.initOfflinePack();
    this.ready = true;

    return {
      ready: true,
      vocabTotal: this.datasets.de.length + this.datasets.en.length + this.datasets.es.length + this.datasets.slang.length,
      semTagged: this.grammar.vocab.filter((w) => Array.isArray(w.sem) && w.sem.length > 0).length,
      audioPack: this.audio.getStatus()
    };
  }

  getActivePool(lang = this.targetLang) {
    const base = this.datasets[lang] || this.datasets.es || [];
    const promotedOnline = this.onlineSync ? this.onlineSync.getPromotedEntries() : [];
    const promotedCaptures = this.core.fieldCapture
      .list({ status: 'promoted' })
      .map((item) => ({
        id: `fc_${item.id}`,
        de: item.lang === 'de' ? item.term : item.translation,
        en: item.lang === 'en' ? item.term : '',
        es: item.lang === 'es' ? item.term : item.translation,
        p: 'chunk',
        t: 1,
        ex: item.context || '',
        exLang: item.lang
      }));
    return [...promotedOnline, ...promotedCaptures, ...base];
  }

  setTargetLang(lang) {
    if (!['de', 'en', 'es'].includes(lang)) return;
    this.targetLang = lang;
    this.sourceLang = lang === 'de' ? 'en' : 'de';
    this._seedInitialFsrsDeck(lang, 30);
    this.wordox = new WordoxDuelEngine(this.getActivePool(lang), lang);
  }

  _cardKey(lang, word) {
    return `${lang}_${word.id}`;
  }

  _seedInitialFsrsDeck(lang, count = 30) {
    if (!this.core.state.fsrs) this.core.state.fsrs = { cards: {}, heatmap: null };
    const cards = this.core.state.fsrs.cards;
    const pool = (this.datasets[lang] || []).filter((w) => w.p === 'n' || w.p === 'v' || w.p === 'adj');
    let seeded = 0;
    for (const w of pool) {
      if (seeded >= count) break;
      const key = this._cardKey(lang, w);
      if (!cards[key]) {
        cards[key] = this.fsrs.createCard(key, {
          lang,
          pos: w.p,
          sem: w.sem || [],
          tier: w.t || 1
        });
      }
      seeded += 1;
    }
  }

  findWordByCardId(cardId) {
    const str = String(cardId);
    if (str.startsWith('deck_') && this.studio) {
      const targetId = str.slice(5);
      for (const d of this.studio.decks) {
        const hit = d.cards.find((c) => String(c.id) === targetId);
        if (hit) return hit;
      }
    }
    const [lang, rawId] = str.split('_');
    const pool = this.getActivePool(lang || this.targetLang);
    return pool.find((w) => String(w.id) === String(rawId)) || null;
  }

  /**
   * Liefert die nächste adaptive FSRS-Aufgabe (Stufe 0: Passiv-MCQ, Stufe 1: Kontext-Cloze, Stufe 2: Aktiv-Freitext)
   */
  getNextStudyTask(now = Date.now()) {
    const langCards = Object.values(this.core.state.fsrs.cards || {})
      .filter((c) => c.meta?.lang === this.targetLang);
    const { queue, dueCount, newCount } = this.fsrs.buildSessionQueue(langCards, { now, limit: 15, newLimit: 8 });
    const card = queue[0] || langCards[0];
    if (!card) return null;

    const word = this.findWordByCardId(card.id);
    if (!word) return null;

    const rec = this.fsrs.getRecommendedMode(card);
    const targetTerm = word[this.targetLang] || '';
    const sourceTerm = word[this.sourceLang] || word.en || word.de || '';
    const stress = this.targetLang === 'es' ? highlightSpanishStress(cleanPrimary(targetTerm)) : null;

    // Semantische Distraktoren aus den 7.224 sem-Tags (oder POS-Fallback)
    const semNeighbors = this.grammar.getSemanticNeighbors(word, { limit: 6, samePos: true }).neighbors;
    const distractorSet = new Set();
    const normTarget = normalizeText(cleanPrimary(targetTerm));
    for (const n of semNeighbors) {
      const cand = n.word?.[this.targetLang];
      if (cand && normalizeText(cleanPrimary(cand)) !== normTarget) {
        distractorSet.add(cand);
      }
      if (distractorSet.size >= 3) break;
    }
    // Falls zu wenige sem-Nachbarn, mit gleicher Wortart aus Pool auffüllen
    const pool = this.datasets[this.targetLang] || [];
    for (let guard = 0; distractorSet.size < 3 && guard < 120; guard++) {
      const pick = pool[Math.floor(Math.random() * Math.min(pool.length, 600))];
      if (pick && pick.p === word.p && pick[this.targetLang] && normalizeText(cleanPrimary(pick[this.targetLang])) !== normTarget) {
        distractorSet.add(pick[this.targetLang]);
      }
    }

    const choices = shuffle([targetTerm, ...Array.from(distractorSet).slice(0, 3)]);
    const preview = this.fsrs.previewRatings(card, now);

    // Kontext-Cloze für Stufe 1
    let clozeSentence = null;
    if (word.ex && word.exLang === this.targetLang) {
      const core = cleanPrimary(targetTerm).replace(/^(der|die|das|el|la|los|las|to)\s+/i, '').trim();
      if (core.length >= 3) {
        const re = new RegExp(`\\b${core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-záéíóúüñäöüß]*\\b`, 'i');
        if (re.test(word.ex)) {
          clozeSentence = word.ex.replace(re, '_____');
        }
      }
    }

    return {
      card,
      word,
      queueStats: { dueCount, newCount },
      hardening: rec,
      prompt: sourceTerm,
      expected: targetTerm,
      choices,
      clozeSentence,
      stress,
      preview,
      analysis: this.grammar.analyzeWord(word, this.targetLang)
    };
  }

  /**
   * Bewertet eine Benutzer-Antwort (MCQ oder Freitext), loggt in FSRS + Heatmap & persistiert via Dual-Slot-Storage
   */
  submitStudyAnswer(task, userInput, explicitRating = null, now = Date.now()) {
    const verdict = fuzzyMatch(userInput, task.expected, {
      requireArticle: task.card.stage >= 2 && task.word.p === 'n',
      strictAccents: false
    });

    const autoRating = explicitRating ?? (
      !verdict.match ? RATINGS.AGAIN :
      verdict.exact ? RATINGS.GOOD :
      (verdict.accentWarning || verdict.articleMissing) ? RATINGS.HARD : RATINGS.GOOD
    );

    const reviewRes = this.fsrs.review(task.card, autoRating, now);
    this.core.state.fsrs.cards[task.card.id] = reviewRes.card;

    const axis = verdict.articleMissing
      ? 'article_gender'
      : (task.word.p === 'v' ? 'verb_conjugation' : 'semantic_field');

    this.heatmap.recordEvent({
      cardId: task.card.id,
      isError: !verdict.match || autoRating === RATINGS.AGAIN,
      axis,
      sem: task.word.sem || [],
      pos: task.word.p || 'n',
      timestamp: now,
      detail: verdict.match ? '' : `input:${userInput}`
    });
    this.core.state.fsrs.heatmap = this.heatmap.serialize();
    this.core.persist();

    if (reviewRes.log.hardeningTransition?.direction === 'up') {
      this.audio.playSfx('harden');
    } else {
      this.audio.playSfx(verdict.match ? 'correct' : 'wrong');
    }

    return {
      verdict,
      rating: autoRating,
      review: reviewRes
    };
  }

  /**
   * Erzeugt einen gezielten 6-Achsen-Grammatik-Drill (inkl. False Friends / Dialekte / Syntax)
   */
  getGrammarDrill(axis = 'article_gender', lang = this.targetLang) {
    if (axis === 'false_friends_dialect') {
      const ffs = this.datasets.falseFriends?.false_friends || [];
      const pick = ffs[Math.floor(Math.random() * ffs.length)];
      if (!pick) return null;
      const distractors = shuffle(ffs.filter((x) => x.id !== pick.id)).slice(0, 3).map((x) => x.de);
      return {
        axis,
        lang: pick.lang,
        prompt: `False-Friend-Alarm (${pick.pair}): Was bedeutet „${pick.word}“ wirklich? (Falle: ${pick.trap})`,
        expected: pick.de,
        choices: shuffle([pick.de, ...distractors]),
        extra: `Stattdessen sagen: ${pick.instead}`,
        stress: pick.lang === 'es' ? highlightSpanishStress(pick.word) : null
      };
    }

    if (axis === 'syntax_case') {
      const pool = (this.datasets[lang] || []).filter((w) => w.ex && w.exLang === lang);
      const pick = pool[Math.floor(Math.random() * Math.min(pool.length, 400))];
      if (!pick) return null;
      const diag = this.grammar.diagnoseSyntax(pick.ex, lang);
      return {
        axis,
        lang,
        prompt: `Satzbau-Analyse: „${pick.ex}“`,
        expected: pick[lang],
        diagnosis: diag,
        word: pick,
        stress: lang === 'es' ? highlightSpanishStress(pick.ex) : null
      };
    }

    const posFilter = axis === 'verb_conjugation' ? 'v' : (axis === 'article_gender' || axis === 'plural_inflection') ? 'n' : null;
    const pool = (this.datasets[lang] || []).filter((w) => (!posFilter || w.p === posFilter) && w[lang]);
    for (let tries = 0; tries < 40; tries++) {
      const w = pool[Math.floor(Math.random() * Math.min(pool.length, 500))];
      if (!w) continue;
      const drill = this.grammar.generateDrill(w, axis, lang);
      if (drill) return { ...drill, word: w };
    }
    return null;
  }

  getSlangQuizItem() {
    const pool = this.datasets.slang || [];
    if (pool.length === 0) return null;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const lang = this.targetLang;
    const distractors = shuffle(pool.filter((x) => x.id !== pick.id && x[lang])).slice(0, 3).map((x) => x[lang]);
    return {
      item: pick,
      prompt: pick[this.sourceLang] || pick.de,
      expected: pick[lang],
      choices: shuffle([pick[lang], ...distractors]),
      category: pick.cat || 'Slang',
      example: pick.ex || '',
      exLang: pick.exLang || lang,
      accent: pick.accent || this.audio.resolveAccent(lang)
    };
  }

getColombiaRegions() {
    const list = this.datasets.falseFriends?.dialects?.es_CO_ES || [];
    return Array.from(new Set(list.map((x) => x.region || 'Nacional'))).sort();
  }

  getColombiaDialectQuiz(regionFilter = '') {
    const all = this.datasets.falseFriends?.dialects?.es_CO_ES || [];
    const pool = regionFilter ? all.filter((x) => (x.region || 'Nacional') === regionFilter) : all;
    if (pool.length === 0) return null;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const distractors = shuffle(all.filter((x) => x.id !== pick.id)).slice(0, 3).map((x) => x.de);
    return {
      item: pick,
      coTerm: pick.co,
      esSpain: pick.es,
      region: pick.region || 'Nacional',
      expected: pick.de,
      en: pick.en,
      note: pick.note || '',
      choices: shuffle([pick.de, ...distractors]),
      stress: highlightSpanishStress(cleanPrimary(pick.co))
    };
  }

  getColombiaSlangQuiz() {
    const pool = (this.datasets.slang || []).filter((w) => w.accent === 'es-CO' || w.cat === 'CO-Slang');
    if (pool.length === 0) return null;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const distractors = shuffle(pool.filter((x) => x.id !== pick.id)).slice(0, 3).map((x) => x.de);
    return {
      item: pick,
      prompt: pick.es,
      expected: pick.de,
      en: pick.en,
      choices: shuffle([pick.de, ...distractors]),
      example: pick.ex || '',
      stress: highlightSpanishStress(cleanPrimary(pick.es))
    };
  }

  analyzeColombianText(text) {
    return this.grammar ? this.grammar.diagnoseColombianSpanish(text) : { ok: false, findings: [] };
  }

  getFullCatalog() {
    return [
      ...(this.datasets.es || []),
      ...(this.datasets.de || []),
      ...(this.datasets.en || []),
      ...(this.datasets.slang || [])
    ];
  }

  activateCustomDeckForStudy(deckId) {
    const deck = this.studio?.getDeck(deckId);
    if (!deck || deck.cards.length === 0) return { ok: false, reason: 'deck_empty_or_missing' };
    this.activeCustomDeckId = deckId;
    const cards = this.core.state.fsrs.cards;
    for (const c of deck.cards) {
      const key = `deck_${c.id}`;
      if (!cards[key]) {
        cards[key] = this.fsrs.createCard(key, {
          lang: deck.targetLang || this.targetLang,
          pos: c.p || 'chunk',
          sem: c.sem || [],
          tier: 1,
          deckId
        });
      }
    }
    this.core.persist();
    return { ok: true, count: deck.cards.length, deckName: deck.name };
  }

  restoreBackupSnapshot(jsonString) {
    const res = this.core.storage.importSnapshot(jsonString);
    if (!res.ok) return res;
    const reloaded = this.core.storage.load();
    this.core.state = { ...this.core.state, ...reloaded.data };
    this.core.i18n.setLocale(this.core.state.locale || 'de');
    this.core.theme.apply(this.core.state.theme || 'neon');
    this.core.connectivity.setUserOptIn(Boolean(this.core.state.onlineOptIn));
    this.heatmap = new ErrorHeatmap(this.core.state.fsrs?.heatmap || null);
    this.studio = new VoxifyStudioManager({
      initialDecks: this.core.state.customDecks || [],
      onChange: (decks) => {
        this.core.state.customDecks = decks;
        this.core.persist();
      }
    });
    return { ok: true, restoredCards: Object.keys(this.core.state.fsrs?.cards || {}).length };
  }

  saveApiSettings(partial) {
    this.core.state.apiSettings = {
      ...(this.core.state.apiSettings || {}),
      ...(partial || {})
    };
    this.core.persist();
    return this.core.state.apiSettings;
  }

  async runOnlineLearnSync({
    provider = null,
    topic = 'everyday',
    apiKey = null,
    geminiModel = null,
    customEndpoint = null,
    limit = 5
  } = {}) {
    const saved = this.core.state.apiSettings || {};
    const activeProvider = provider || (customEndpoint ? 'custom' : (saved.provider || 'demo'));
    const fetcher = this.liveRouter.createFetcher({
      provider: activeProvider,
      apiKey: apiKey ?? saved.geminiKey ?? '',
      geminiModel: geminiModel || saved.geminiModel || 'gemini-2.5-flash',
      customEndpoint: customEndpoint ?? saved.customEndpoint ?? ''
    });
    return this.onlineSync.sync({ topic, lang: this.targetLang, limit, provider: activeProvider }, fetcher);
  }
}

export { GRAMMAR_AXES };

export { VelozAppController as VoxifyAppController };
