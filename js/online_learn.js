/**
 * VOXIFY // Polyglot AI v5.3 — js/online_learn.js
 *  - „🌐 Online dazulernen“-Sync (strictly gated via ConnectivityGuard)
 *  - 6-stufiges Strict Quality Gate (0–100 Punkte + Hard-Blocker)
 *  - Isolierte Quarantäne „learned_online“:
 *      * Score < 85 oder Hard-Blocker  -> rejected
 *      * 85 <= Score < 92              -> quarantine (manuelle Freigabe / Zweitquelle)
 *      * Score >= 92 (ohne Blocker)    -> verified (Auto-Promote optional / 1-Klick)
 *  - Revisionssicheres Transparenz-Protokoll (FNV-1a Hash-Chain + vollständige Gate-Diagnose)
 */

import { fnv1a32, normalizeText, fuzzyMatch } from './core.js';
import { CANONICAL_SEM_DOMAINS, highlightSpanishStress } from './grammar.js';

export const QUALITY_THRESHOLDS = Object.freeze({
  QUARANTINE_MIN: 85,
  AUTO_VERIFY_MIN: 92
});

export const ALLOWED_POS = Object.freeze([
  'n', 'v', 'adj', 'adv', 'art', 'chunk', 'conj', 'det', 'intj', 'num', 'prep', 'pron'
]);

const PLACEHOLDER_RE = /\b(tbd|todo|n\/a|none|null|undefined|placeholder|lorem ipsum|example here|\?\?\?)\b/i;
const INJECTION_RE = /(<\s*script|javascript:|onerror\s*=|onload\s*=|ignore previous instructions|system prompt)/i;
const VALID_LATIN_RE = /^[\p{L}\p{N}\s.,;:!?¡¿'"„“”«»()\/\-–—+&%€$@]+$/u;
const DE_ARTICLE_RE = /^(der|die|das)\s+[A-ZÄÖÜ]/;
const ES_ARTICLE_RE = /^(el|la|los|las)\s+[a-záéíóúüñA-ZÁÉÍÓÚÜÑ]/;

const TRUSTED_PROVIDERS = new Set([
  'wiktionary', 'rae', 'dwds', 'duden', 'wordreference', 'tatoeba', 'veloz_curated', 'gemini_verified', 'openai_verified'
]);

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function cleanPrimary(str) {
  return String(str ?? '').split('/')[0].replace(/\([^)]*\)/g, '').trim();
}

/* ============================================================================
 * 1. 6-stufiges Strict Quality Gate
 * ========================================================================== */

export class StrictQualityGate {
  constructor(options = {}) {
    this.quarantineMin = options.quarantineMin ?? QUALITY_THRESHOLDS.QUARANTINE_MIN;
    this.autoVerifyMin = options.autoVerifyMin ?? QUALITY_THRESHOLDS.AUTO_VERIFY_MIN;
    this.grammarEngine = options.grammarEngine || null;
    this.existingIndex = new Set();
    if (Array.isArray(options.dictionaries)) {
      this.indexExistingDictionaries(options.dictionaries);
    }
  }

  _entryKeys(entry) {
    const keys = [];
    for (const lang of ['de', 'en', 'es']) {
      if (entry?.[lang]) {
        const primary = cleanPrimary(entry[lang]);
        const norm = normalizeText(primary, { keepDiacritics: false, stripArticle: true });
        if (norm) keys.push(`${lang}::${norm}`);
      }
    }
    return keys;
  }

  indexExistingDictionaries(dictionaries) {
    for (const dict of dictionaries) {
      const list = Array.isArray(dict) ? dict : (Array.isArray(dict?.words) ? dict.words : []);
      for (const w of list) {
        for (const k of this._entryKeys(w)) {
          this.existingIndex.add(k);
        }
      }
    }
    return this.existingIndex.size;
  }

  addToExistingIndex(entry) {
    for (const k of this._entryKeys(entry)) {
      this.existingIndex.add(k);
    }
  }

  /**
   * Führt alle 6 Quality-Gates deterministisch aus und liefert Score, Verdict & Diagnose.
   */
  evaluate(candidate, extraContext = {}) {
    const gates = [];
    const hardBlockers = [];

    // ------------------------------------------------------------------------
    // GATE 1: Schema-, Typ- & Längen-Integrität (max. 15 Punkte)
    // ------------------------------------------------------------------------
    let g1Score = 0;
    const g1Notes = [];
    const hasDe = typeof candidate?.de === 'string' && candidate.de.trim().length >= 1;
    const hasEn = typeof candidate?.en === 'string' && candidate.en.trim().length >= 1;
    const hasEs = typeof candidate?.es === 'string' && candidate.es.trim().length >= 1;
    const pos = String(candidate?.p ?? '').trim().toLowerCase();
    const validPos = ALLOWED_POS.includes(pos);

    if (hasDe && hasEn && hasEs) {
      g1Score += 9;
    } else {
      hardBlockers.push('G1_MISSING_TRANSLATIONS');
      g1Notes.push('Mindestens eine der Pflichtsprachen (de/en/es) fehlt.');
    }

    if (validPos) {
      g1Score += 3;
    } else {
      hardBlockers.push('G1_INVALID_POS');
      g1Notes.push(`Ungültige Wortart „${pos || 'leer'}“.`);
    }

    const combinedFields = [candidate?.de, candidate?.en, candidate?.es, candidate?.ex, candidate?.note]
      .filter(Boolean).join(' ');
    const lengthsOk = [candidate?.de, candidate?.en, candidate?.es].every((s) => {
      const len = String(s ?? '').trim().length;
      return len >= 1 && len <= 120;
    });

    if (lengthsOk && !PLACEHOLDER_RE.test(combinedFields)) {
      g1Score += 3;
    } else {
      hardBlockers.push('G1_PLACEHOLDER_OR_LENGTH');
      g1Notes.push('Platzhalter erkannt oder Feldlänge außerhalb 1..120 Zeichen.');
    }

    gates.push({
      gate: 1,
      id: 'schema_integrity',
      name: 'Schema & Längen-Integrität',
      score: g1Score,
      maxScore: 15,
      passed: g1Score >= 12 && !hardBlockers.some((b) => b.startsWith('G1_')),
      notes: g1Notes
    });

    // ------------------------------------------------------------------------
    // GATE 2: Sprach-, Orthografie- & Artikel-Plausibilität (max. 20 Punkte)
    // ------------------------------------------------------------------------
    let g2Score = 0;
    const g2Notes = [];
    const scriptsValid = [candidate?.de, candidate?.en, candidate?.es].every((s) =>
      typeof s === 'string' && VALID_LATIN_RE.test(s.trim())
    );
    if (scriptsValid) {
      g2Score += 6;
    } else {
      hardBlockers.push('G2_INVALID_CHARSET');
      g2Notes.push('Ungültige Zeichen oder korrupte Kodierung erkannt.');
    }

    const dePrimary = cleanPrimary(candidate?.de);
    const enPrimary = cleanPrimary(candidate?.en);
    const esPrimary = cleanPrimary(candidate?.es);

    if (pos === 'n') {
      if (DE_ARTICLE_RE.test(dePrimary)) {
        g2Score += 7;
      } else {
        g2Notes.push(`DE-Nomen „${dePrimary}“ fehlt bestimmter Artikel oder Großschreibung.`);
        g2Score += 2;
      }
      if (ES_ARTICLE_RE.test(esPrimary)) {
        g2Score += 7;
      } else {
        g2Notes.push(`ES-Nomen „${esPrimary}“ fehlt bestimmter Artikel (el/la/los/las).`);
        g2Score += 2;
      }
    } else if (pos === 'v') {
      const deVerbOk = /(en|eln|ern|tun|sein)$/i.test(dePrimary);
      const esVerbOk = /(ar|er|ir|arse|erse|irse|ír|írse)$/i.test(esPrimary);
      const enVerbOk = enPrimary.length >= 2 && !/\d/.test(enPrimary);
      g2Score += deVerbOk ? 5 : 2;
      g2Score += esVerbOk ? 5 : 2;
      g2Score += enVerbOk ? 4 : 1;
      if (!deVerbOk) g2Notes.push(`DE-Verb „${dePrimary}“ untypische Infinitiv-Endung.`);
      if (!esVerbOk) g2Notes.push(`ES-Verb „${esPrimary}“ untypische Infinitiv-Endung.`);
    } else {
      // Adjektive, Chunks, Slang, Adverbien etc.
      const nonEmptyClean = dePrimary.length >= 1 && enPrimary.length >= 1 && esPrimary.length >= 1;
      g2Score += nonEmptyClean ? 14 : 5;
    }

    gates.push({
      gate: 2,
      id: 'orthography_articles',
      name: 'Orthografie & Artikel-Check',
      score: clamp(g2Score, 0, 20),
      maxScore: 20,
      passed: g2Score >= 14 && !hardBlockers.includes('G2_INVALID_CHARSET'),
      notes: g2Notes
    });

    // ------------------------------------------------------------------------
    // GATE 3: Deduplizierung & Anti-Kollision (max. 15 Punkte)
    // ------------------------------------------------------------------------
    let g3Score = 15;
    const g3Notes = [];
    const candidateKeys = this._entryKeys(candidate);
    const localKnown = extraContext.quarantineKeys || new Set();
    const matchedBaseKeys = candidateKeys.filter((k) => this.existingIndex.has(k));
    const matchedQuarantineKeys = candidateKeys.filter((k) => localKnown.has(k));

    if (matchedQuarantineKeys.length >= 2) {
      g3Score = 0;
      hardBlockers.push('G3_DUPLICATE_IN_QUARANTINE');
      g3Notes.push(`Bereits in Quarantäne vorhanden (${matchedQuarantineKeys.join(', ')}).`);
    } else if (matchedBaseKeys.length === candidateKeys.length && candidateKeys.length >= 2) {
      // Alle Sprach-Schlüssel existieren bereits exakt -> echtes Duplikat
      g3Score = 0;
      hardBlockers.push('G3_EXACT_DUPLICATE_IN_CORE');
      g3Notes.push(`Exaktes Duplikat im Basis-Wörterbuch (${matchedBaseKeys.join(', ')}).`);
    } else if (matchedBaseKeys.length > 0) {
      // Teil-Überschneidung (z. B. neues Homonym / neuer Dialekt-Ausdruck) -> leichter Malus
      g3Score = 11;
      g3Notes.push(`Teil-Überschneidung mit Bestand (${matchedBaseKeys.join(', ')}) – als Variante prüfbar.`);
    }

    gates.push({
      gate: 3,
      id: 'deduplication',
      name: 'Deduplizierung & Anti-Kollision',
      score: g3Score,
      maxScore: 15,
      passed: g3Score >= 10 && !hardBlockers.some((b) => b.startsWith('G3_')),
      notes: g3Notes
    });

    // ------------------------------------------------------------------------
    // GATE 4: Semantik- & Grammatik-Kohärenz + False-Friend-Schutz (max. 20 Punkte)
    // ------------------------------------------------------------------------
    let g4Score = 0;
    const g4Notes = [];
    const semTags = Array.isArray(candidate?.sem) ? candidate.sem : [];
    const validSemTags = semTags.filter((t) => CANONICAL_SEM_DOMAINS.includes(t));

    if (validSemTags.length > 0 && validSemTags.length === semTags.length) {
      g4Score += 8;
    } else if (validSemTags.length > 0) {
      g4Score += 5;
      g4Notes.push('Einige sem-Tags sind nicht kanonisch und wurden gefiltert.');
    } else {
      g4Score += 2;
      g4Notes.push('Kein kanonisches sem-Tag angegeben.');
    }

    // Grammatik-Metadaten (gram.de.g / gram.es.g / gram.de.aux)
    if (pos === 'n') {
      const deG = candidate?.gram?.de?.g;
      const esG = candidate?.gram?.es?.g;
      const gramOk = ['m', 'f', 'n'].includes(deG) && ['m', 'f'].includes(esG);
      g4Score += gramOk ? 6 : 3;
      if (!gramOk) g4Notes.push('gram-Genus-Metadaten (de.g / es.g) unvollständig.');
    } else if (pos === 'v') {
      const auxOk = ['haben', 'sein'].includes(candidate?.gram?.de?.aux);
      g4Score += auxOk ? 6 : 3;
      if (!auxOk) g4Notes.push('DE-Perfekt-Hilfsverb (gram.de.aux) fehlt.');
    } else {
      g4Score += 6;
    }

    // False-Friend-Falle prüfen + Spanisch-Betonung deterministisch auflösen
    let ffTrapDetected = false;
    if (this.grammarEngine) {
      const ffCheck = this.grammarEngine.checkFalseFriendAndDialect(esPrimary, 'es');
      if (ffCheck.hasFalseFriend) {
        for (const ff of ffCheck.falseFriends) {
          const trapNorm = normalizeText(ff.trap);
          const deNorm = normalizeText(candidate?.de);
          const enNorm = normalizeText(candidate?.en);
          if (
            (trapNorm && deNorm && trapNorm.includes(deNorm) && deNorm.length >= 4) ||
            (trapNorm && enNorm && trapNorm.includes(enNorm) && enNorm.length >= 4)
          ) {
            ffTrapDetected = true;
            hardBlockers.push('G4_FALSE_FRIEND_TRAP');
            g4Notes.push(`False-Friend-Falle erkannt: „${ff.word}“ bedeutet „${ff.de}“, NICHT „${ff.trap}“!`);
          }
        }
      }
    }

    const stressPreview = highlightSpanishStress(esPrimary);
    if (!ffTrapDetected && stressPreview.highlighted) {
      g4Score += 6;
    } else if (ffTrapDetected) {
      g4Score = 0;
    }

    gates.push({
      gate: 4,
      id: 'semantic_grammar_coherence',
      name: 'Semantik, Grammatik & False-Friend-Schutz',
      score: clamp(g4Score, 0, 20),
      maxScore: 20,
      passed: g4Score >= 14 && !ffTrapDetected,
      notes: g4Notes,
      meta: { validSemTags, stressPreview: stressPreview.highlighted }
    });

    // ------------------------------------------------------------------------
    // GATE 5: Kontextsatz- & Cross-Language-Qualität (max. 15 Punkte)
    // ------------------------------------------------------------------------
    let g5Score = 0;
    const g5Notes = [];
    const ex = String(candidate?.ex ?? '').trim();
    const exLang = String(candidate?.exLang ?? '').trim().toLowerCase();
    const exWords = ex ? ex.split(/\s+/).filter(Boolean) : [];

    if (ex && ['de', 'en', 'es'].includes(exLang) && exWords.length >= 4 && exWords.length <= 24) {
      g5Score += 7;
      // Prüfe, ob das Zielwort (oder dessen Stamm) im Beispielsatz vorkommt
      const targetWord = normalizeText(cleanPrimary(candidate?.[exLang] || ''), { stripArticle: true });
      const stem = targetWord.length >= 5 ? targetWord.slice(0, Math.max(4, targetWord.length - 2)) : targetWord;
      const exNorm = normalizeText(ex);
      if (stem && exNorm.includes(stem)) {
        g5Score += 5;
      } else {
        g5Score += 2;
        g5Notes.push('Zielwort oder Stamm nicht eindeutig im Beispielsatz gefunden.');
      }
    } else {
      g5Score += 2;
      g5Notes.push('Beispielsatz fehlt, ungültiges exLang oder unpassende Satzlänge (4–24 Wörter).');
    }

    // Cross-Language-Plausibilität: keine triviale 3-Fach-Kopie (außer expliziter Slang/Tag)
    const dN = normalizeText(dePrimary, { stripArticle: true });
    const eN = normalizeText(enPrimary, { stripArticle: true });
    const sN = normalizeText(esPrimary, { stripArticle: true });
    const isSlangOrBrand = candidate?.cat || (candidate?.tags || []).includes('slang');
    if (dN && dN === eN && eN === sN && !isSlangOrBrand) {
      g5Notes.push('Alle 3 Sprachen identisch – mögliches Übersetzungs-Echo.');
      g5Score += 0;
    } else {
      g5Score += 3;
    }

    gates.push({
      gate: 5,
      id: 'context_crosslang',
      name: 'Kontextsatz & Cross-Language-Qualität',
      score: clamp(g5Score, 0, 15),
      maxScore: 15,
      passed: g5Score >= 10,
      notes: g5Notes
    });

    // ------------------------------------------------------------------------
    // GATE 6: Provenienz, Konfidenz & Sicherheits-Filter (max. 15 Punkte)
    // ------------------------------------------------------------------------
    let g6Score = 0;
    const g6Notes = [];

    if (INJECTION_RE.test(combinedFields)) {
      hardBlockers.push('G6_SECURITY_INJECTION');
      g6Notes.push('Sicherheitsverstoß: Skript- oder Prompt-Injection-Muster blockiert.');
    } else {
      g6Score += 5;
    }

    const provider = String(candidate?.provenance?.provider || candidate?.source || '').toLowerCase().trim();
    const confidence = Number(candidate?.provenance?.confidence ?? 0);
    const corroborated = Array.isArray(candidate?.provenance?.corroboratedBy)
      ? candidate.provenance.corroboratedBy.length
      : 0;

    if (provider) {
      g6Score += TRUSTED_PROVIDERS.has(provider) ? 4 : 2;
      if (!TRUSTED_PROVIDERS.has(provider)) {
        g6Notes.push(`Provider „${provider}“ nicht auf der Trusted-Liste (reduzierter Vertrauens-Score).`);
      }
    } else {
      g6Notes.push('Quellen-Provider fehlt.');
    }

    if (confidence >= 0.90) g6Score += 4;
    else if (confidence >= 0.75) g6Score += 2;
    else g6Notes.push(`Niedrige Quellen-Konfidenz (${confidence}).`);

    if (corroborated >= 1) {
      g6Score += 2;
    } else {
      g6Notes.push('Keine Zweitquelle zur Kreuzbestätigung.');
    }

    gates.push({
      gate: 6,
      id: 'provenance_security',
      name: 'Provenienz, Konfidenz & Sicherheit',
      score: hardBlockers.includes('G6_SECURITY_INJECTION') ? 0 : clamp(g6Score, 0, 15),
      maxScore: 15,
      passed: !hardBlockers.includes('G6_SECURITY_INJECTION') && g6Score >= 10,
      notes: g6Notes
    });

    // ------------------------------------------------------------------------
    // Gesamtbewertung & Schwellen-Entscheidung (85 / 92)
    // ------------------------------------------------------------------------
    const totalScore = gates.reduce((sum, g) => sum + g.score, 0);
    let decision = 'rejected';
    let bucket = 'rejected';
    if (hardBlockers.length === 0) {
      if (totalScore >= this.autoVerifyMin) {
        decision = 'verified';
        bucket = 'learned_online';
      } else if (totalScore >= this.quarantineMin) {
        decision = 'quarantine';
        bucket = 'learned_online';
      }
    }

    return {
      score: totalScore,
      maxScore: 100,
      thresholds: { quarantineMin: this.quarantineMin, autoVerifyMin: this.autoVerifyMin },
      decision, // 'verified' | 'quarantine' | 'rejected'
      bucket,
      hardBlockers,
      gates,
      normalizedSem: validSemTags,
      spanishStress: stressPreview.highlighted || null
    };
  }
}

/* ============================================================================
 * 2. Revisionssicheres Transparenz-Protokoll (Hash-Chain)
 * ========================================================================== */

export class TransparencyProtocol {
  constructor(initialEntries = []) {
    this.entries = Array.isArray(initialEntries) ? initialEntries.map((e) => ({ ...e })) : [];
  }

  append(action, payload = {}) {
    const prevHash = this.entries.length > 0 ? this.entries[this.entries.length - 1].hash : 'GENESIS_00000000';
    const record = {
      seq: this.entries.length + 1,
      ts: new Date().toISOString(),
      action,
      prevHash,
      payload
    };
    record.hash = fnv1a32(JSON.stringify(record));
    this.entries.push(record);
    return record;
  }

  verifyChain() {
    let expectedPrev = 'GENESIS_00000000';
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      if (e.prevHash !== expectedPrev) {
        return { valid: false, brokenAt: i, reason: 'prev_hash_mismatch' };
      }
      const { hash, ...rest } = e;
      const computed = fnv1a32(JSON.stringify(rest));
      if (computed !== hash) {
        return { valid: false, brokenAt: i, reason: 'entry_hash_mismatch' };
      }
      expectedPrev = hash;
    }
    return { valid: true, length: this.entries.length, tipHash: expectedPrev };
  }

  getRecent(limit = 50) {
    return this.entries.slice(-limit);
  }

  exportReport() {
    return {
      protocol: 'VOXIFY_TRANSPARENCY_LOG_V1',
      integrity: this.verifyChain(),
      totalEvents: this.entries.length,
      entries: this.entries
    };
  }
}

/* ============================================================================
 * 3. „🌐 Online dazulernen“-Sync + Quarantäne-Manager (learned_online)
 * ========================================================================== */

export class OnlineLearnSync {
  constructor({
    connectivityGuard,
    qualityGate,
    initialState = null,
    autoPromoteVerified = false,
    onStateChange = null
  } = {}) {
    if (!connectivityGuard) throw new Error('OnlineLearnSync requires a ConnectivityGuard instance.');
    this.connectivity = connectivityGuard;
    this.gate = qualityGate || new StrictQualityGate();
    this.autoPromoteVerified = Boolean(autoPromoteVerified);
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;

    this.store = {
      // Isolierte Quarantäne „learned_online“: trennt unbestätigte & verifizierte Online-Karten strikt vom Core
      learned_online: Array.isArray(initialState?.learned_online) ? initialState.learned_online.map((x) => ({ ...x })) : [],
      promoted: Array.isArray(initialState?.promoted) ? initialState.promoted.map((x) => ({ ...x })) : [],
      rejectedCount: Number(initialState?.rejectedCount || 0)
    };
    this.protocol = new TransparencyProtocol(initialState?.protocol || []);
  }

  _collectQuarantineKeys() {
    const keys = new Set();
    for (const item of [...this.store.learned_online, ...this.store.promoted]) {
      for (const k of this.gate._entryKeys(item.entry || item)) {
        keys.add(k);
      }
    }
    return keys;
  }

  _notify() {
    if (this.onStateChange) this.onStateChange(this.serialize());
  }

  /**
   * Führt einen Online-Lern-Sync aus (strikt durch ConnectivityGuard abgesichert).
   * fetcher(request): Promise<Array<Candidate>>
   */
  async sync(request, fetcher) {
    if (typeof fetcher !== 'function') {
      throw new Error('OnlineLearnSync.sync requires a fetcher function.');
    }

    const syncId = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.protocol.append('SYNC_REQUESTED', {
      syncId,
      topic: request?.topic || 'general',
      lang: request?.lang || 'es',
      requestedCount: request?.limit || 10
    });

    const guarded = await this.connectivity.guardRequest(() => fetcher(request));
    if (!guarded.ok) {
      this.protocol.append('SYNC_BLOCKED_OR_FAILED', {
        syncId,
        blocked: guarded.blocked,
        reason: guarded.reason,
        error: guarded.error || null
      });
      this._notify();
      return {
        ok: false,
        syncId,
        blocked: guarded.blocked,
        reason: guarded.reason,
        summary: { fetched: 0, verified: 0, quarantined: 0, rejected: 0, autoPromoted: 0 }
      };
    }

    const rawCandidates = Array.isArray(guarded.data) ? guarded.data : [];
    const results = this.ingestCandidates(rawCandidates, { syncId });
    return {
      ok: true,
      syncId,
      blocked: false,
      ...results
    };
  }

  /**
   * Verarbeitet empfangene Kandidaten durch das 6-stufige Strict Quality Gate
   * und legt zulässige Treffer isoliert in `learned_online` ab.
   */
  ingestCandidates(candidates, { syncId = 'manual_ingest' } = {}) {
    const quarantineKeys = this._collectQuarantineKeys();
    const accepted = [];
    const rejected = [];
    let verifiedCount = 0;
    let quarantinedCount = 0;
    let autoPromotedCount = 0;

    for (const raw of candidates) {
      const report = this.gate.evaluate(raw, { quarantineKeys });

      if (report.decision === 'rejected') {
        this.store.rejectedCount += 1;
        rejected.push({ candidate: raw, report });
        this.protocol.append('CANDIDATE_REJECTED', {
          syncId,
          de: raw?.de || null,
          es: raw?.es || null,
          en: raw?.en || null,
          score: report.score,
          hardBlockers: report.hardBlockers,
          failedGates: report.gates.filter((g) => !g.passed).map((g) => ({ gate: g.gate, id: g.id, score: g.score, notes: g.notes }))
        });
        continue;
      }

      const itemId = `lo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const sanitizedEntry = {
        id: itemId,
        origin: 'learned_online',
        p: String(raw.p).toLowerCase().trim(),
        de: String(raw.de).trim(),
        en: String(raw.en).trim(),
        es: String(raw.es).trim(),
        ex: String(raw.ex || '').trim(),
        exLang: raw.exLang || 'es',
        sem: report.normalizedSem,
        gram: raw.gram ? JSON.parse(JSON.stringify(raw.gram)) : undefined,
        accent: raw.accent || 'es-CO',
        stress: report.spanishStress,
        provenance: {
          provider: raw.provenance?.provider || raw.source || 'unknown',
          sourceUrl: raw.provenance?.sourceUrl || null,
          confidence: Number(raw.provenance?.confidence ?? 0),
          corroboratedBy: Array.isArray(raw.provenance?.corroboratedBy) ? [...raw.provenance.corroboratedBy] : [],
          fetchedAt: raw.provenance?.fetchedAt || new Date().toISOString()
        }
      };

      const record = {
        id: itemId,
        bucket: 'learned_online',
        status: report.decision === 'verified' ? 'verified_ready' : 'quarantine_review',
        score: report.score,
        gates: report.gates,
        entry: sanitizedEntry,
        ingestedAt: Date.now(),
        promotedAt: null
      };

      for (const k of this.gate._entryKeys(sanitizedEntry)) {
        quarantineKeys.add(k);
      }

      if (report.decision === 'verified') {
        verifiedCount += 1;
      } else {
        quarantinedCount += 1;
      }

      this.store.learned_online.push(record);
      accepted.push(record);

      this.protocol.append(
        report.decision === 'verified' ? 'CANDIDATE_VERIFIED_IN_QUARANTINE' : 'CANDIDATE_QUARANTINED',
        {
          syncId,
          id: itemId,
          de: sanitizedEntry.de,
          es: sanitizedEntry.es,
          score: report.score,
          provider: sanitizedEntry.provenance.provider,
          gateScores: report.gates.map((g) => ({ g: g.gate, s: g.score, max: g.maxScore }))
        }
      );

      if (report.decision === 'verified' && this.autoPromoteVerified) {
        const promo = this.approveAndPromote(itemId, { actor: 'auto_gate_92' });
        if (promo.ok) autoPromotedCount += 1;
      }
    }

    this._notify();
    return {
      summary: {
        fetched: candidates.length,
        verified: verifiedCount,
        quarantined: quarantinedCount,
        rejected: rejected.length,
        autoPromoted: autoPromotedCount
      },
      accepted,
      rejected
    };
  }

  /**
   * Gibt einen Eintrag aus `learned_online` kontrolliert in den aktiven Lernbestand frei.
   */
  approveAndPromote(id, { actor = 'user_manual', force = false } = {}) {
    const idx = this.store.learned_online.findIndex((x) => x.id === id);
    if (idx === -1) return { ok: false, reason: 'not_found_in_quarantine' };

    const record = this.store.learned_online[idx];
    if (!force && record.score < this.gate.quarantineMin) {
      return { ok: false, reason: 'below_quarantine_threshold' };
    }

    this.store.learned_online.splice(idx, 1);
    const promotedRecord = {
      ...record,
      status: 'promoted',
      promotedAt: Date.now(),
      promotedBy: actor
    };
    this.store.promoted.push(promotedRecord);
    this.gate.addToExistingIndex(promotedRecord.entry);

    this.protocol.append('QUARANTINE_PROMOTED', {
      id: record.id,
      de: record.entry.de,
      es: record.entry.es,
      score: record.score,
      actor
    });
    this._notify();
    return { ok: true, record: promotedRecord, entry: promotedRecord.entry };
  }

  /**
   * Verwirft einen Eintrag aus `learned_online` und protokolliert die Begründung.
   */
  discardFromQuarantine(id, reason = 'user_discarded') {
    const idx = this.store.learned_online.findIndex((x) => x.id === id);
    if (idx === -1) return { ok: false, reason: 'not_found' };

    const [removed] = this.store.learned_online.splice(idx, 1);
    this.store.rejectedCount += 1;
    this.protocol.append('QUARANTINE_DISCARDED', {
      id: removed.id,
      de: removed.entry.de,
      es: removed.entry.es,
      score: removed.score,
      reason
    });
    this._notify();
    return { ok: true, removed };
  }

  /**
   * Rollback: Zieht eine bereits promovierte Online-Karte zurück in die Quarantäne.
   */
  rollbackPromoted(id, reason = 'user_rollback') {
    const idx = this.store.promoted.findIndex((x) => x.id === id);
    if (idx === -1) return { ok: false, reason: 'not_found_in_promoted' };

    const [item] = this.store.promoted.splice(idx, 1);
    const restored = {
      ...item,
      status: 'quarantine_review',
      promotedAt: null
    };
    this.store.learned_online.push(restored);
    this.protocol.append('PROMOTED_ROLLBACK', {
      id: item.id,
      de: item.entry.de,
      es: item.entry.es,
      reason
    });
    this._notify();
    return { ok: true, restored };
  }

  getQuarantineList(filter = {}) {
    return this.store.learned_online.filter((item) => {
      if (filter.status && item.status !== filter.status) return false;
      if (filter.minScore && item.score < filter.minScore) return false;
      return true;
    });
  }

  getPromotedEntries() {
    return this.store.promoted.map((p) => p.entry);
  }

  getTransparencyLog(limit = 50) {
    return this.protocol.getRecent(limit);
  }

  verifyTransparencyIntegrity() {
    return this.protocol.verifyChain();
  }

  serialize() {
    return {
      learned_online: this.store.learned_online,
      promoted: this.store.promoted,
      rejectedCount: this.store.rejectedCount,
      protocol: this.protocol.entries
    };
  }
}
/* ============================================================================
 * 4. Live-API-Konnektoren (Etappe 4: Wiktionary 0 € + Gemini API + Router)
 * ========================================================================== */

function stripHtmlTags(html) {
  return String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapWiktionaryPos(rawPos) {
  const s = String(rawPos ?? '').toLowerCase();
  if (s.includes('noun') || s.includes('substantiv') || s.includes('sustantivo')) return 'n';
  if (s.includes('verb')) return 'v';
  if (s.includes('adj')) return 'adj';
  if (s.includes('adv')) return 'adv';
  if (s.includes('prep')) return 'prep';
  if (s.includes('conj')) return 'conj';
  if (s.includes('pron')) return 'pron';
  if (s.includes('interj')) return 'intj';
  return 'chunk';
}

/**
 * Kostenloser Wiktionary Live-Konnektor (Wikimedia REST API, CORS-fähig, 0 € / kein Key).
 * Parst Definitionen & Beispiele aus en.wiktionary.org und bereitet Kandidaten für das StrictQualityGate auf.
 */
export class WiktionaryLiveConnector {
  constructor(options = {}) {
    this.fetchFn = options.fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.baseUrl = options.baseUrl || 'https://en.wiktionary.org/api/rest_v1/page/definition';
  }

  /**
   * Parst eine Wiktionary-REST-Antwort deterministisch in Voxify-Kandidaten (testbar ohne Netzwerk).
   */
  parseResponse(term, targetLang, data, fallbackTranslations = {}) {
    if (!data || typeof data !== 'object') return [];
    const langKey = ['de', 'en', 'es'].includes(targetLang) ? targetLang : 'es';
    const blocks = data[langKey] || data.es || data.de || data.en || [];
    if (!Array.isArray(blocks) || blocks.length === 0) return [];

    const out = [];
    for (const blk of blocks.slice(0, 3)) {
      const pos = mapWiktionaryPos(blk.partOfSpeech);
      const defs = Array.isArray(blk.definitions) ? blk.definitions : [];
      if (defs.length === 0) continue;

      const firstDef = defs[0];
      const defText = stripHtmlTags(firstDef.definition || '').split(';')[0].trim().slice(0, 90);
      const firstEx = Array.isArray(firstDef.examples) && firstDef.examples.length > 0
        ? stripHtmlTags(firstDef.examples[0])
        : (Array.isArray(firstDef.parsedExamples) && firstDef.parsedExamples.length > 0
          ? stripHtmlTags(firstDef.parsedExamples[0].example || '')
          : '');

      if (!defText) continue;

      const candidate = {
        de: langKey === 'de' ? term : (fallbackTranslations.de || defText),
        en: langKey === 'en' ? term : (fallbackTranslations.en || defText),
        es: langKey === 'es' ? term : (fallbackTranslations.es || defText),
        p: pos,
        ex: firstEx || '',
        exLang: langKey,
        sem: Array.isArray(fallbackTranslations.sem) ? fallbackTranslations.sem : [],
        gram: fallbackTranslations.gram,
        provenance: {
          provider: 'wiktionary',
          sourceUrl: `https://en.wiktionary.org/wiki/${encodeURIComponent(term)}`,
          confidence: firstEx ? 0.88 : 0.82,
          corroboratedBy: [],
          fetchedAt: new Date().toISOString()
        }
      };
      out.push(candidate);
    }
    return out;
  }

  async fetchTerm(term, { targetLang = 'es', fallbackTranslations = {} } = {}) {
    if (!this.fetchFn) throw new Error('Fetch API unavailable.');
    const clean = String(term ?? '').trim();
    if (!clean) return [];
    const url = `${this.baseUrl}/${encodeURIComponent(clean)}?redirect=true`;
    const res = await this.fetchFn(url, {
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      throw new Error(`Wiktionary HTTP ${res.status} für „${clean}“`);
    }
    const json = await res.json();
    return this.parseResponse(clean, targetLang, json, fallbackTranslations);
  }
}

/**
 * Gemini Live-API-Konnektor (BYOK: eigener lokal gespeicherter API-Key, striktes JSON-Output-Schema).
 * Jeder generierte Eintrag läuft danach zwingend durch das 6-stufige StrictQualityGate + Quarantäne!
 */
export class GeminiLiveConnector {
  constructor(options = {}) {
    this.fetchFn = options.fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.model = options.model || 'gemini-2.5-flash';
  }

  buildPrompt({ topic = 'everyday', lang = 'es', limit = 5 } = {}) {
    const domains = CANONICAL_SEM_DOMAINS.join(', ');
    return [
      `Generate ${Math.min(10, Math.max(1, limit))} high-utility trilingual (DE/EN/ES) vocabulary items for topic "${topic}" focused on target language "${lang}".`,
      'Return ONLY a valid JSON array of objects with exact schema:',
      '[{"de":"der/die/das Nomen or verb","en":"English","es":"el/la sustantivo or verbo","p":"n|v|adj|adv|chunk","ex":"Natural example sentence (6-14 words) in target language containing the word","exLang":"de|en|es","sem":["one_or_two_canonical_tags"],"gram":{"de":{"g":"m|f|n"},"es":{"g":"m|f"}},"accent":"es-CO|es-ES|de-DE|en-US|en-GB"}]',
      `Allowed sem tags ONLY: ${domains}.`,
      'Mandatory rules: German nouns MUST start with der/die/das + Capitalized noun. Spanish nouns MUST start with el/la/los/las. Verbs must include gram.de.aux ("haben" or "sein"). No false friends mistakes, no placeholders.'
    ].join('\n');
  }

  parseGeminiPayload(apiJson) {
    const text = apiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) return [];
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.words) ? parsed.words : []);
    return list
      .filter((x) => x && typeof x === 'object')
      .map((item) => ({
        ...item,
        provenance: {
          provider: 'gemini_verified',
          sourceUrl: `https://generativelanguage.googleapis.com/v1beta/models/${this.model}`,
          confidence: Number(item?.provenance?.confidence ?? 0.92),
          corroboratedBy: Array.isArray(item?.provenance?.corroboratedBy) ? item.provenance.corroboratedBy : ['voxify_schema_v5'],
          fetchedAt: new Date().toISOString()
        }
      }));
  }

  async fetchTopic({ apiKey, topic = 'everyday', lang = 'es', limit = 5, model = this.model } = {}) {
    if (!this.fetchFn) throw new Error('Fetch API unavailable.');
    const key = String(apiKey ?? '').trim();
    if (!key) throw new Error('Kein Gemini API-Key hinterlegt.');
    const activeModel = model || this.model;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(key)}`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: this.buildPrompt({ topic, lang, limit }) }] }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json'
      }
    };
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}`);
    }
    const json = await res.json();
    return this.parseGeminiPayload(json);
  }
}

/**
 * Zentrale Weiche für OnlineLearnSync.sync(): demo | wiktionary | gemini | custom
 */
export class LiveSourceRouter {
  constructor(options = {}) {
    this.wiktionary = options.wiktionary || new WiktionaryLiveConnector({ fetchFn: options.fetchFn });
    this.gemini = options.gemini || new GeminiLiveConnector({ fetchFn: options.fetchFn });
    this.fetchFn = options.fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.demoPack = options.demoPack || [];
  }

  createFetcher({ provider = 'demo', apiKey = '', geminiModel = 'gemini-2.5-flash', customEndpoint = '' } = {}) {
    return async (req) => {
      if (provider === 'wiktionary') {
        const terms = String(req.topic || '').split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
        const queryTerms = terms.length > 0 ? terms.slice(0, 5) : ['café'];
        const collected = [];
        for (const t of queryTerms) {
          const items = await this.wiktionary.fetchTerm(t, { targetLang: req.lang || 'es' });
          collected.push(...items);
        }
        return collected;
      }
      if (provider === 'gemini') {
        return this.gemini.fetchTopic({
          apiKey,
          topic: req.topic || 'everyday',
          lang: req.lang || 'es',
          limit: req.limit || 5,
          model: geminiModel
        });
      }
      if (provider === 'custom' && customEndpoint) {
        if (!this.fetchFn) throw new Error('Fetch API unavailable.');
        const res = await this.fetchFn(customEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req)
        });
        if (!res.ok) throw new Error(`Custom Endpoint HTTP ${res.status}`);
        return res.json();
      }
      return this.demoPack;
    };
  }
}
