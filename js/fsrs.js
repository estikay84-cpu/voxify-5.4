/**
 * VOXIFY // Polyglot AI v5.3 — Etappe 2: js/fsrs.js
 *  - FSRS-Scheduler (Free Spaced Repetition Scheduler v4.5/v5-kompatibel)
 *    mit Difficulty (D), Stability (S), Retrievability (R)
 *  - 3-Stufen-Härtung: Passiv (0) -> Kontext (1) -> Aktiv (2)
 *  - Lokale Fehler-Heatmap (nach Wort, Grammatik-Achse, Semantik-Domäne, POS, Tageszeit & 30-Tage-Fenster)
 */

export const MS_PER_DAY = 86_400_000;

// Default FSRS-4.5 17-parameter weights (tuned on large SRS recall datasets)
export const DEFAULT_FSRS_WEIGHTS = Object.freeze([
  0.4872, 1.4003, 3.7145, 13.8206, // w0..w3: initial stability for Again, Hard, Good, Easy
  5.1618, 1.2298, 0.8975, 0.031,   // w4..w7: initial difficulty & difficulty update / mean reversion
  1.6474, 0.1367, 1.0461,          // w8..w10: stability recall growth
  2.1072, 0.0793, 0.3246, 1.587,   // w11..w14: post-lapse stability
  0.2272, 2.8755                   // w15: hard penalty, w16: easy bonus
]);

export const RATINGS = Object.freeze({
  AGAIN: 1,
  HARD: 2,
  GOOD: 3,
  EASY: 4
});

export const HARDENING_STAGES = Object.freeze([
  { id: 0, key: 'passive', label: 'Passiv', modes: ['mcq', 'audio_match', 'flash_peek'] },
  { id: 1, key: 'context', label: 'Kontext', modes: ['cloze', 'grammar_drill', 'story_spot'] },
  { id: 2, key: 'active',  label: 'Aktiv',   modes: ['free_type', 'speak_shadow', 'wordox_duel'] }
]);

const FSRS_FACTOR = 19 / 81;
const FSRS_DECAY = -0.5;

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function round(val, digits = 4) {
  const f = Math.pow(10, digits);
  return Math.round(val * f) / f;
}

/* ============================================================================
 * 1. FSRS-Scheduler + 3-Stufen-Härtung
 * ========================================================================== */

export class VelozFSRS {
  constructor(options = {}) {
    this.w = Array.isArray(options.weights) && options.weights.length >= 17
      ? options.weights.slice(0, 17)
      : [...DEFAULT_FSRS_WEIGHTS];
    this.requestRetention = clamp(options.requestRetention ?? 0.90, 0.70, 0.98);
    this.maximumInterval = options.maximumInterval ?? 3650; // 10 Jahre
    this.enableFuzz = Boolean(options.enableFuzz ?? false);
    this.stageConfig = {
      // Härtungs-Schwellen: Passiv -> Kontext -> Aktiv
      passiveToContext: { minStreak: 2, minStabilityDays: 1.2 },
      contextToActive:  { minStreak: 2, minStabilityDays: 4.0 },
      ...(options.stageConfig || {})
    };
  }

  createCard(cardId, meta = {}, now = Date.now()) {
    return {
      id: String(cardId),
      state: 'new', // new | learning | review | relearning
      difficulty: 0,
      stability: 0,
      reps: 0,
      lapses: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      lastReview: null,
      due: now,
      // 3-Stufen-Härtung: 0 = Passiv, 1 = Kontext, 2 = Aktiv
      stage: 0,
      stageKey: 'passive',
      stageStreak: 0,
      mastered: false,
      meta: {
        lang: meta.lang || 'es',
        pos: meta.p || meta.pos || 'n',
        sem: Array.isArray(meta.sem) ? [...meta.sem] : [],
        tier: meta.t || meta.tier || 1
      }
    };
  }

  /**
   * Retrievability R(t, S) = (1 + (19/81) * (t / S)) ^ (-0.5)
   * Bei t = S ergibt sich exakt R = 0.90.
   */
  retrievability(elapsedDays, stability) {
    if (!stability || stability <= 0) return 0;
    const t = Math.max(0, elapsedDays);
    return round(Math.pow(1 + FSRS_FACTOR * (t / stability), FSRS_DECAY), 6);
  }

  /**
   * Umkehrfunktion: Intervall in Tagen für gewünschte Retention r
   */
  nextInterval(stability, desiredRetention = this.requestRetention) {
    const r = clamp(desiredRetention, 0.70, 0.98);
    const raw = (stability / FSRS_FACTOR) * (Math.pow(r, 1 / FSRS_DECAY) - 1);
    let days = Math.max(1, Math.round(raw));
    if (this.enableFuzz && days >= 4) {
      const spread = Math.max(1, Math.round(days * 0.05));
      days += Math.floor(Math.random() * (spread * 2 + 1)) - spread;
    }
    return clamp(days, 1, this.maximumInterval);
  }

  initStability(rating) {
    return Math.max(0.1, this.w[clamp(rating, 1, 4) - 1]);
  }

  initDifficulty(rating) {
    const g = clamp(rating, 1, 4);
    return clamp(this.w[4] - (g - 3) * this.w[5], 1, 10);
  }

  nextDifficulty(d, rating) {
    const g = clamp(rating, 1, 4);
    const nextD = d - this.w[6] * (g - 3);
    // Mean reversion towards D0(3)
    const d0Good = this.initDifficulty(RATINGS.GOOD);
    const reverted = this.w[7] * d0Good + (1 - this.w[7]) * nextD;
    return round(clamp(reverted, 1, 10), 4);
  }

  nextRecallStability(d, s, r, rating) {
    const hardPenalty = rating === RATINGS.HARD ? this.w[15] : 1;
    const easyBonus = rating === RATINGS.EASY ? this.w[16] : 1;
    const growth =
      Math.exp(this.w[8]) *
      (11 - d) *
      Math.pow(s, -this.w[9]) *
      (Math.exp((1 - r) * this.w[10]) - 1) *
      hardPenalty *
      easyBonus;
    return round(Math.max(0.1, s * (1 + growth)), 4);
  }

  nextForgetStability(d, s, r) {
    const nextS =
      this.w[11] *
      Math.pow(d, -this.w[12]) *
      (Math.pow(s + 1, this.w[13]) - 1) *
      Math.exp((1 - r) * this.w[14]);
    return round(clamp(nextS, 0.1, s), 4);
  }

  /**
   * 3-Stufen-Härtung (Passiv -> Kontext -> Aktiv)
   * - Bei Good/Easy steigt stageStreak; bei Erreichen von Streak & Stability wird gehärtet.
   * - Bei Hard bleibt Stage stabil, Streak wird leicht gedämpft.
   * - Bei Again (Lapse) weicht die Karte max. 1 Stufe zurück (keine komplette Vernichtung).
   */
  _updateHardening(card, rating) {
    let stage = Number.isInteger(card.stage) ? card.stage : 0;
    let streak = card.stageStreak || 0;
    let transition = null;

    if (rating === RATINGS.AGAIN) {
      streak = 0;
      if (stage > 0) {
        const prev = stage;
        stage -= 1;
        transition = { from: HARDENING_STAGES[prev].key, to: HARDENING_STAGES[stage].key, direction: 'down' };
      }
    } else if (rating === RATINGS.HARD) {
      streak = Math.max(0, streak);
    } else {
      // GOOD oder EASY
      streak += rating === RATINGS.EASY ? 2 : 1;
      if (
        stage === 0 &&
        streak >= this.stageConfig.passiveToContext.minStreak &&
        card.stability >= this.stageConfig.passiveToContext.minStabilityDays
      ) {
        stage = 1;
        streak = 0;
        transition = { from: 'passive', to: 'context', direction: 'up' };
      } else if (
        stage === 1 &&
        streak >= this.stageConfig.contextToActive.minStreak &&
        card.stability >= this.stageConfig.contextToActive.minStabilityDays
      ) {
        stage = 2;
        streak = 0;
        transition = { from: 'context', to: 'active', direction: 'up' };
      }
    }

    card.stage = stage;
    card.stageKey = HARDENING_STAGES[stage].key;
    card.stageStreak = streak;
    card.mastered = stage === 2 && card.stability >= 21 && card.lapses <= 2;
    return transition;
  }

  /**
   * Führt ein Review durch und liefert eine neue, unveränderlich geklonte Karte + Review-Log
   */
  review(cardInput, rating, now = Date.now()) {
    const g = clamp(Number(rating), 1, 4);
    const card = {
      ...cardInput,
      meta: { ...(cardInput.meta || {}) }
    };

    const elapsedDays = card.lastReview
      ? Math.max(0, (now - card.lastReview) / MS_PER_DAY)
      : 0;
    card.elapsedDays = round(elapsedDays, 4);

    let rNow = 1;
    if (card.state === 'new' || card.reps === 0) {
      card.difficulty = round(this.initDifficulty(g), 4);
      card.stability = round(this.initStability(g), 4);
      rNow = 1;
      if (g === RATINGS.AGAIN) {
        card.state = 'learning';
        card.lapses += 1;
        card.scheduledDays = 0;
        card.due = now + 10 * 60 * 1000; // 10 Min Re-Check
      } else if (g === RATINGS.HARD) {
        card.state = 'learning';
        card.scheduledDays = 0.5;
        card.due = now + 12 * 60 * 60 * 1000; // 12h
      } else {
        card.state = 'review';
        const ivl = this.nextInterval(card.stability);
        card.scheduledDays = ivl;
        card.due = now + ivl * MS_PER_DAY;
      }
    } else {
      rNow = this.retrievability(elapsedDays, card.stability);
      card.difficulty = this.nextDifficulty(card.difficulty, g);
      if (g === RATINGS.AGAIN) {
        card.lapses += 1;
        card.stability = this.nextForgetStability(card.difficulty, card.stability, rNow);
        card.state = 'relearning';
        card.scheduledDays = 0;
        card.due = now + 15 * 60 * 1000; // 15 Min Relearning
      } else {
        card.stability = this.nextRecallStability(card.difficulty, card.stability, rNow, g);
        card.state = 'review';
        const ivl = this.nextInterval(card.stability);
        card.scheduledDays = ivl;
        card.due = now + ivl * MS_PER_DAY;
      }
    }

    card.reps += 1;
    card.lastReview = now;
    const hardeningTransition = this._updateHardening(card, g);

    return {
      card,
      log: {
        cardId: card.id,
        rating: g,
        reviewedAt: now,
        elapsedDays: card.elapsedDays,
        retrievabilityBefore: rNow,
        newStability: card.stability,
        newDifficulty: card.difficulty,
        scheduledDays: card.scheduledDays,
        stage: card.stageKey,
        hardeningTransition
      }
    };
  }

  /**
   * Vorschau aller 4 Bewertungs-Optionen (für UI-Buttons: Nochmal / Schwer / Gut / Leicht)
   */
  previewRatings(card, now = Date.now()) {
    const out = {};
    for (const r of [1, 2, 3, 4]) {
      const res = this.review(card, r, now);
      out[r] = {
        scheduledDays: res.card.scheduledDays,
        due: res.card.due,
        stability: res.card.stability,
        difficulty: res.card.difficulty,
        stageKey: res.card.stageKey,
        hardeningTransition: res.log.hardeningTransition
      };
    }
    return out;
  }

  getRecommendedMode(card) {
    const stageDef = HARDENING_STAGES[card.stage || 0] || HARDENING_STAGES[0];
    const modeIdx = (card.reps || 0) % stageDef.modes.length;
    return {
      stage: stageDef.id,
      stageKey: stageDef.key,
      stageLabel: stageDef.label,
      recommendedMode: stageDef.modes[modeIdx],
      availableModes: stageDef.modes
    };
  }

  /**
   * Erzeugt eine priorisierte Lern-Queue (fällige Karten nach niedrigster Retrievability zuerst,
   * gemischt mit neuen Karten & Heatmap-Schwachstellen).
   */
  buildSessionQueue(cardsMap, options = {}) {
    const now = options.now ?? Date.now();
    const limit = options.limit ?? 20;
    const newLimit = options.newLimit ?? 5;
    const cards = Array.isArray(cardsMap) ? cardsMap : Object.values(cardsMap || {});

    const due = [];
    const fresh = [];

    for (const c of cards) {
      if (c.state === 'new' || c.reps === 0) {
        fresh.push(c);
      } else if (c.due <= now) {
        const elapsed = c.lastReview ? (now - c.lastReview) / MS_PER_DAY : 0;
        const r = this.retrievability(elapsed, c.stability);
        due.push({ card: c, r });
      }
    }

    // Niedrigste Retrievability + höchste Lapses zuerst (dringendster Vergessensschutz)
    due.sort((a, b) => a.r - b.r || b.card.lapses - a.card.lapses);
    fresh.sort((a, b) => (a.meta?.tier || 1) - (b.meta?.tier || 1));

    const selectedDue = due.slice(0, limit).map((x) => x.card);
    const remainingSlots = Math.max(0, limit - selectedDue.length);
    const selectedNew = fresh.slice(0, Math.min(newLimit, remainingSlots));

    return {
      dueCount: due.length,
      newCount: fresh.length,
      queue: [...selectedDue, ...selectedNew]
    };
  }
}

/* ============================================================================
 * 2. Lokale Fehler-Heatmap
 * ========================================================================== */

export class ErrorHeatmap {
  constructor(initialData = null) {
    this.data = initialData ? this._clone(initialData) : {
      byWord: {},
      byAxis: {},
      bySem: {},
      byPos: {},
      byHour: new Array(24).fill(0),
      byDay: {}, // YYYY-MM-DD -> { errors, reviews }
      totals: { reviews: 0, errors: 0 }
    };
  }

  _clone(d) {
    return {
      byWord: JSON.parse(JSON.stringify(d.byWord || {})),
      byAxis: JSON.parse(JSON.stringify(d.byAxis || {})),
      bySem: JSON.parse(JSON.stringify(d.bySem || {})),
      byPos: JSON.parse(JSON.stringify(d.byPos || {})),
      byHour: Array.isArray(d.byHour) && d.byHour.length === 24 ? [...d.byHour] : new Array(24).fill(0),
      byDay: JSON.parse(JSON.stringify(d.byDay || {})),
      totals: { reviews: d.totals?.reviews || 0, errors: d.totals?.errors || 0 }
    };
  }

  _dayKey(ts) {
    return new Date(ts).toISOString().slice(0, 10);
  }

  _ensureDay(dayKey) {
    if (!this.data.byDay[dayKey]) {
      this.data.byDay[dayKey] = { errors: 0, reviews: 0 };
    }
    return this.data.byDay[dayKey];
  }

  _bumpBucket(map, key, isError) {
    if (!key) return;
    if (!map[key]) map[key] = { errors: 0, reviews: 0, errorRate: 0 };
    map[key].reviews += 1;
    if (isError) map[key].errors += 1;
    map[key].errorRate = round(map[key].errors / map[key].reviews, 4);
  }

  recordEvent({
    cardId,
    isError = false,
    axis = 'meaning',
    sem = [],
    pos = 'n',
    timestamp = Date.now(),
    detail = ''
  }) {
    this.data.totals.reviews += 1;
    if (isError) this.data.totals.errors += 1;

    const dayKey = this._dayKey(timestamp);
    const dayBucket = this._ensureDay(dayKey);
    dayBucket.reviews += 1;
    if (isError) {
      dayBucket.errors += 1;
      const hour = new Date(timestamp).getHours();
      this.data.byHour[hour] = (this.data.byHour[hour] || 0) + 1;
    }

    if (cardId) {
      if (!this.data.byWord[cardId]) {
        this.data.byWord[cardId] = { errors: 0, reviews: 0, axes: {}, lastErrorAt: null, lastDetail: '' };
      }
      const w = this.data.byWord[cardId];
      w.reviews += 1;
      if (isError) {
        w.errors += 1;
        w.axes[axis] = (w.axes[axis] || 0) + 1;
        w.lastErrorAt = timestamp;
        w.lastDetail = detail;
      }
    }

    this._bumpBucket(this.data.byAxis, axis, isError);
    this._bumpBucket(this.data.byPos, pos, isError);
    const semList = Array.isArray(sem) ? sem : (sem ? [sem] : []);
    for (const s of semList) {
      this._bumpBucket(this.data.bySem, s, isError);
    }

    // Halte byDay auf maximal 60 Tage kompakt
    const days = Object.keys(this.data.byDay).sort();
    while (days.length > 60) {
      const oldest = days.shift();
      delete this.data.byDay[oldest];
    }
  }

  getWeakestAxes(limit = 5, minReviews = 1) {
    return Object.entries(this.data.byAxis)
      .filter(([, v]) => v.reviews >= minReviews && v.errors > 0)
      .map(([axis, v]) => ({ axis, ...v, heatScore: round(v.errorRate * Math.log2(v.errors + 1), 4) }))
      .sort((a, b) => b.heatScore - a.heatScore || b.errors - a.errors)
      .slice(0, limit);
  }

  getWeakestDomains(limit = 5, minReviews = 1) {
    return Object.entries(this.data.bySem)
      .filter(([, v]) => v.reviews >= minReviews && v.errors > 0)
      .map(([domain, v]) => ({ domain, ...v, heatScore: round(v.errorRate * Math.log2(v.errors + 1), 4) }))
      .sort((a, b) => b.heatScore - a.heatScore || b.errors - a.errors)
      .slice(0, limit);
  }

  getHotspotCards(limit = 10) {
    return Object.entries(this.data.byWord)
      .filter(([, v]) => v.errors > 0)
      .map(([cardId, v]) => ({
        cardId,
        errors: v.errors,
        reviews: v.reviews,
        errorRate: round(v.errors / Math.max(1, v.reviews), 4),
        topAxis: Object.entries(v.axes).sort((a, b) => b[1] - a[1])[0]?.[0] || 'meaning',
        lastErrorAt: v.lastErrorAt
      }))
      .sort((a, b) => b.errors - a.errors || b.errorRate - a.errorRate)
      .slice(0, limit);
  }

  getPeakErrorHour() {
    let bestHour = 0;
    let bestCount = -1;
    for (let h = 0; h < 24; h++) {
      if (this.data.byHour[h] > bestCount) {
        bestCount = this.data.byHour[h];
        bestHour = h;
      }
    }
    return { hour: bestHour, errors: Math.max(0, bestCount) };
  }

  getSummary() {
    const { reviews, errors } = this.data.totals;
    return {
      totalReviews: reviews,
      totalErrors: errors,
      overallAccuracy: reviews > 0 ? round(1 - errors / reviews, 4) : 1,
      weakestAxes: this.getWeakestAxes(3),
      weakestDomains: this.getWeakestDomains(3),
      hotspotCards: this.getHotspotCards(5),
      peakErrorHour: this.getPeakErrorHour()
    };
  }

  serialize() {
    return this._clone(this.data);
  }
}

export { VelozFSRS as VoxifyFSRS };
