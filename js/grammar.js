/**
 * VOXIFY // Polyglot AI v5.4 — Etappe 2: js/grammar.js
 *  - 6-Achsen-VelozGrammarEngine (DE / EN / ES)
 *    angebunden an data/morph_de_en_es.json, die 7.224 sem-Tags (23 Domänen)
 *    sowie data/false_friends_dialects.json
 *  - Deterministisches Spanisch-Betonungs-Highlight (ha-BLÓ) nach RAE-Silben- & Akzentregeln
 */

import { normalizeText, fuzzyMatch } from './core.js';

export const CANONICAL_SEM_DOMAINS = Object.freeze([
  'action_daily', 'body_health', 'clothing', 'cognitive', 'communication',
  'culture_sport', 'drink', 'emotion', 'finance', 'food', 'law_politics',
  'nature', 'object', 'person', 'place', 'quality_neg', 'quality_phys',
  'quality_pos', 'social_daily', 'tech', 'time', 'transport', 'work'
]);

export const GRAMMAR_AXES = Object.freeze([
  'article_gender',        // Achse 1: Artikel, Genus & Kasus-Formen (DE/ES/EN)
  'verb_conjugation',      // Achse 2: Verb-Konjugation & Tempus (morph_de_en_es + regulär)
  'plural_inflection',     // Achse 3: Pluralbildung & Flexion (morph_de_en_es + regulär)
  'syntax_case',           // Achse 4: Satzbau, Kasus-Präpositionen, ser/estar, por/para
  'semantic_field',        // Achse 5: 7.224 sem-Tags, Domänen-Kohärenz & smarte Distraktoren
  'false_friends_dialect'  // Achse 6: False Friends & Dialekt-Register (es-CO/es-ES, en-US/en-GB)
]);

/* ============================================================================
 * 1. Deterministisches Spanisch-Betonungs-Highlight (ha-BLÓ)
 * ========================================================================== */

const ES_STRONG_VOWELS = new Set(['a', 'e', 'o', 'á', 'é', 'ó']);
const ES_WEAK_ACCENTED = new Set(['í', 'ú']);
const ES_WEAK_PLAIN = new Set(['i', 'u', 'ü']);
const ES_ALL_VOWELS = new Set(['a', 'e', 'o', 'á', 'é', 'ó', 'i', 'u', 'ü', 'í', 'ú']);
const ES_ACCENTED_VOWELS = new Set(['á', 'é', 'í', 'ó', 'ú']);

const ES_INSEPARABLE_CLUSTERS = new Set([
  'bl', 'br', 'cl', 'cr', 'dr', 'fl', 'fr', 'gl', 'gr', 'pl', 'pr', 'tr',
  'ch', 'll', 'rr'
]);

const ES_UNSTRESSED_CLITICS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'de', 'del', 'al', 'a', 'en', 'con', 'sin', 'por', 'para',
  'y', 'e', 'o', 'u', 'que', 'se', 'me', 'te', 'le', 'les', 'lo', 'nos', 'os',
  'mi', 'tu', 'su', 'mis', 'tus', 'sus'
]);

function isEsVowel(ch) {
  return ES_ALL_VOWELS.has(ch);
}

function formsDiphthong(v1, v2) {
  // Akzentuierter schwacher Vokal (í, ú) bricht immer Diphthong -> Hiatus (pa-ís, dí-a)
  if (ES_WEAK_ACCENTED.has(v1) || ES_WEAK_ACCENTED.has(v2)) return false;
  // Zwei starke Vokale bilden immer Hiatus (po-e-ta, ca-er, te-a-tro)
  if (ES_STRONG_VOWELS.has(v1) && ES_STRONG_VOWELS.has(v2)) return false;
  // Stark + schwach, schwach + stark, schwach + schwach -> Diphthong
  return true;
}

/**
 * Zerlegt ein einzelnes spanisches Wort deterministisch in RAE-Silben.
 */
export function syllabifySpanish(rawWord) {
  const clean = String(rawWord ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[^a-záéíóúüñ]+|[^a-záéíóúüñ]+$/g, '');
  if (!clean) return [];

  // Tokenisierung mit Berücksichtigung von Digraphen (ch, ll, rr) und stummem u in qu/gu (+ e/i)
  const units = [];
  let i = 0;
  while (i < clean.length) {
    const two = clean.slice(i, i + 2);
    const next = clean[i + 2] || '';
    if ((two === 'qu' || two === 'gu') && ['e', 'i', 'é', 'í'].includes(next)) {
      units.push({ text: two, isVowel: false, isDigraph: true });
      i += 2;
      continue;
    }
    if (two === 'ch' || two === 'll' || two === 'rr') {
      units.push({ text: two, isVowel: false, isDigraph: true });
      i += 2;
      continue;
    }
    const ch = clean[i];
    // Finales 'y' nach Vokal verhält sich wie schwacher Vokal (hoy, rey, muy)
    const yAsVowel = ch === 'y' && i === clean.length - 1 && units.length > 0 && units[units.length - 1].isVowel;
    units.push({ text: ch, isVowel: isEsVowel(ch) || yAsVowel, isDigraph: false });
    i += 1;
  }

  // Finde Vokal-Nuklei (inkl. Diphthonge & Triphthonge, getrennt bei Hiatus)
  const nuclei = [];
  let idx = 0;
  while (idx < units.length) {
    if (!units[idx].isVowel) {
      idx += 1;
      continue;
    }
    let start = idx;
    let end = idx;
    while (end + 1 < units.length && units[end + 1].isVowel) {
      const prevV = units[end].text === 'y' ? 'i' : units[end].text;
      const nextV = units[end + 1].text === 'y' ? 'i' : units[end + 1].text;
      if (formsDiphthong(prevV, nextV)) {
        // Prüfe Triphthong-Plausibilität (max 3 Vokale: schwach + stark + schwach)
        if (end - start >= 2) break;
        end += 1;
      } else {
        break;
      }
    }
    nuclei.push({ start, end });
    idx = end + 1;
  }

  if (nuclei.length === 0) return [clean];
  if (nuclei.length === 1) return [clean];

  // Bestimme Silbengrenzen zwischen aufeinanderfolgenden Nuklei
  const cuts = [0];
  for (let n = 0; n < nuclei.length - 1; n++) {
    const cStart = nuclei[n].end + 1;
    const cEnd = nuclei[n + 1].start; // exklusiv
    const cCount = cEnd - cStart;

    if (cCount <= 0) {
      // Direkter Hiatus ohne Konsonant dazwischen (po-e-ta, pa-ís)
      cuts.push(cEnd);
    } else if (cCount === 1) {
      // Einzelkonsonant (oder Digraph ch/ll/rr/qu/gu) geht zur Folgesilbe
      cuts.push(cStart);
    } else if (cCount === 2) {
      const pair = units[cStart].text + units[cStart + 1].text;
      if (ES_INSEPARABLE_CLUSTERS.has(pair)) {
        cuts.push(cStart); // ha-bló, a-brir, li-bro
      } else {
        cuts.push(cStart + 1); // can-tar, ár-bol, ac-ción
      }
    } else if (cCount === 3) {
      const lastTwo = units[cEnd - 2].text + units[cEnd - 1].text;
      if (ES_INSEPARABLE_CLUSTERS.has(lastTwo)) {
        cuts.push(cEnd - 2); // es-tre-lla, com-prar, cons-truir
      } else {
        cuts.push(cEnd - 1); // ins-ta-lar, pers-pec-ti-va
      }
    } else {
      // 4+ Konsonanten -> letzte 2 wenn untrennbar, sonst 2-2 (abs-trac-to)
      const lastTwo = units[cEnd - 2].text + units[cEnd - 1].text;
      cuts.push(ES_INSEPARABLE_CLUSTERS.has(lastTwo) ? cEnd - 2 : cStart + 2);
    }
  }
  cuts.push(units.length);

  const syllables = [];
  for (let s = 0; s < cuts.length - 1; s++) {
    const chunk = units.slice(cuts[s], cuts[s + 1]).map((u) => u.text).join('');
    if (chunk) syllables.push(chunk);
  }
  return syllables;
}

/**
 * Deterministisches Spanisch-Betonungs-Highlight (z. B. "habló" -> "ha-BLÓ")
 */
export function highlightSpanishStress(input, options = {}) {
  const { separator = '-', highlightMonosyllables = true } = options;
  const raw = String(input ?? '').trim();
  if (!raw) {
    return { word: '', syllables: [], stressIndex: -1, stressType: 'none', highlighted: '', html: '', rule: '' };
  }

  // Mehrwort-Ausdruck (z. B. "el teléfono" oder "me gusta hablar")
  const tokens = raw.split(/\s+/);
  if (tokens.length > 1) {
    const analyzed = tokens.map((tok) => {
      const bare = tok.toLowerCase().replace(/[^a-záéíóúüñ]/g, '');
      if (ES_UNSTRESSED_CLITICS.has(bare)) {
        return { word: tok, highlighted: tok, html: tok, clitic: true };
      }
      return highlightSpanishStress(tok, { separator, highlightMonosyllables: false });
    });
    return {
      word: raw,
      isPhrase: true,
      tokens: analyzed,
      highlighted: analyzed.map((t) => t.highlighted).join(' '),
      html: analyzed.map((t) => t.html).join(' '),
      stressType: 'phrase',
      rule: 'Mehrwort-Betonung (Klitika unbetont)'
    };
  }

  // Einzelwort
  const prefixMatch = raw.match(/^([^a-záéíóúüñA-ZÁÉÍÓÚÜÑ]*)(.*?)([^a-záéíóúüñA-ZÁÉÍÓÚÜÑ]*)$/);
  const leadPunct = prefixMatch ? prefixMatch[1] : '';
  const coreWord = prefixMatch ? prefixMatch[2] : raw;
  const trailPunct = prefixMatch ? prefixMatch[3] : '';

  const syllables = syllabifySpanish(coreWord);
  if (syllables.length === 0) {
    return { word: raw, syllables: [], stressIndex: -1, stressType: 'none', highlighted: raw, html: raw, rule: '' };
  }

  // 1. Suche orthografischen Akzent (Tilde: á, é, í, ó, ú)
  let stressIndex = -1;
  let hasGraphicAccent = false;
  for (let i = 0; i < syllables.length; i++) {
    if ([...syllables[i]].some((ch) => ES_ACCENTED_VOWELS.has(ch))) {
      stressIndex = i;
      hasGraphicAccent = true;
      break;
    }
  }

  // 2. Falls keine Tilde: deterministische RAE-Endungsregel
  const lastChar = syllables[syllables.length - 1].slice(-1);
  let rule = '';
  if (syllables.length === 1) {
    stressIndex = 0;
    rule = 'Einsilber (monosílaba)';
  } else if (hasGraphicAccent) {
    rule = 'Tilde markiert die betonte Silbe direkt';
  } else if (['a', 'e', 'i', 'o', 'u', 'n', 's'].includes(lastChar)) {
    stressIndex = syllables.length - 2;
    rule = `Endung auf Vokal/n/s („${lastChar}“) → vorletzte Silbe (llana)`;
  } else {
    stressIndex = syllables.length - 1;
    rule = `Endung auf Konsonant ≠ n/s („${lastChar}“) → letzte Silbe (aguda)`;
  }

  const fromEnd = syllables.length - 1 - stressIndex;
  const stressType =
    syllables.length === 1 ? 'monosílaba' :
    fromEnd === 0 ? 'aguda' :
    fromEnd === 1 ? 'llana' :
    fromEnd === 2 ? 'esdrújula' : 'sobresdrújula';

  const shouldEmphasize = syllables.length > 1 || highlightMonosyllables;
  const highlightedParts = syllables.map((syl, i) =>
    shouldEmphasize && i === stressIndex ? syl.toUpperCase() : syl
  );
  const htmlParts = syllables.map((syl, i) =>
    shouldEmphasize && i === stressIndex
      ? `<strong class="veloz-stress">${syl.toUpperCase()}</strong>`
      : syl
  );

  return {
    word: raw,
    syllables,
    stressIndex,
    stressType,
    hasGraphicAccent,
    highlighted: `${leadPunct}${highlightedParts.join(separator)}${trailPunct}`,
    html: `${leadPunct}${htmlParts.join(separator)}${trailPunct}`,
    rule
  };
}

/* ============================================================================
 * 2. Grammatik-Tabellen (Kasus, Präpositionen, Artikel, Verb-Endungen)
 * ========================================================================== */

const DE_ARTICLES_BY_CASE = Object.freeze({
  m: { nom: 'der', akk: 'den', dat: 'dem', gen: 'des', indefNom: 'ein', indefAkk: 'einen', indefDat: 'einem' },
  f: { nom: 'die', akk: 'die', dat: 'der', gen: 'der', indefNom: 'eine', indefAkk: 'eine', indefDat: 'einer' },
  n: { nom: 'das', akk: 'das', dat: 'dem', gen: 'des', indefNom: 'ein', indefAkk: 'ein', indefDat: 'einem' }
});

const DE_PREP_CASES = Object.freeze({
  akk: ['für', 'durch', 'gegen', 'ohne', 'um', 'bis', 'entlang'],
  dat: ['aus', 'außer', 'bei', 'mit', 'nach', 'seit', 'von', 'zu', 'gegenüber'],
  wechsel: ['an', 'auf', 'hinter', 'in', 'neben', 'über', 'unter', 'vor', 'zwischen'],
  gen: ['wegen', 'trotz', 'während', 'statt', 'anstatt', 'außerhalb', 'innerhalb']
});

const ES_FEMININE_EL_NOUNS = new Set(['agua', 'águila', 'alma', 'arma', 'hacha', 'hambre', 'área', 'aula', 'ave']);

const ES_REGULAR_ENDINGS = Object.freeze({
  ar: {
    p:  ['o', 'as', 'a', 'amos', 'an'],
    pt: ['é', 'aste', 'ó', 'amos', 'aron'],
    imp: ['aba', 'abas', 'aba', 'ábamos', 'aban'],
    pp: 'ado',
    ger: 'ando'
  },
  er: {
    p:  ['o', 'es', 'e', 'emos', 'en'],
    pt: ['í', 'iste', 'ió', 'imos', 'ieron'],
    imp: ['ía', 'ías', 'ía', 'íamos', 'ían'],
    pp: 'ido',
    ger: 'iendo'
  },
  ir: {
    p:  ['o', 'es', 'e', 'imos', 'en'],
    pt: ['í', 'iste', 'ió', 'imos', 'ieron'],
    imp: ['ía', 'ías', 'ía', 'íamos', 'ían'],
    pp: 'ido',
    ger: 'iendo'
  }
});

/* ============================================================================
 * 3. 6-Achsen-VelozGrammarEngine
 * ========================================================================== */

export class VelozGrammarEngine {
  constructor({ morphData = null, dictionaries = [], falseFriendsData = null } = {}) {
    this.morph = morphData || { de: { verbs: {}, plurals: {} }, en: { verbs: {}, plurals: {} }, es: { verbs: {}, plurals: {} } };
    this.falseFriends = falseFriendsData?.false_friends || [];
    this.dialects = falseFriendsData?.dialects || { es_CO_ES: [], en_US_GB: [] };

    // Semantik-Index für alle 7.224 sem-Tags (Domäne -> Wörter, POS -> Wörter)
    this.vocab = [];
    this.semIndex = new Map();
    this.ffIndex = new Map();
    this.dialectIndex = new Map();

    this._indexFalseFriends();
    this._indexDialects();
    if (Array.isArray(dictionaries) && dictionaries.length > 0) {
      this.loadDictionaries(dictionaries);
    }
  }

  loadDictionaries(dictionaries) {
    this.vocab = [];
    this.semIndex.clear();
    for (const dict of dictionaries) {
      const list = Array.isArray(dict) ? dict : (Array.isArray(dict?.words) ? dict.words : []);
      for (const w of list) {
        this.vocab.push(w);
        if (Array.isArray(w.sem)) {
          for (const tag of w.sem) {
            if (!this.semIndex.has(tag)) this.semIndex.set(tag, []);
            this.semIndex.get(tag).push(w);
          }
        }
      }
    }
    return {
      totalWords: this.vocab.length,
      taggedWords: this.vocab.filter((w) => Array.isArray(w.sem) && w.sem.length > 0).length,
      domains: this.semIndex.size
    };
  }

  _indexFalseFriends() {
    this.ffIndex.clear();
    for (const ff of this.falseFriends) {
      const key = normalizeText(ff.word, { keepDiacritics: false, stripArticle: true });
      if (!this.ffIndex.has(key)) this.ffIndex.set(key, []);
      this.ffIndex.get(key).push(ff);
    }
  }

  _indexDialects() {
    this.dialectIndex.clear();
    for (const item of this.dialects.es_CO_ES || []) {
      for (const field of [item.co, item.es]) {
        const key = normalizeText(field, { keepDiacritics: false, stripArticle: true });
        if (key) this.dialectIndex.set(`es::${key}`, { pair: 'es-CO/es-ES', ...item });
      }
    }
    for (const item of this.dialects.en_US_GB || []) {
      for (const field of [item.us, item.gb]) {
        const key = normalizeText(field, { keepDiacritics: false, stripArticle: true });
        if (key) this.dialectIndex.set(`en::${key}`, { pair: 'en-US/en-GB', ...item });
      }
    }
  }

  /* --------------------------------------------------------------------------
   * ACHSE 1: Artikel & Genus (DE / ES / EN)
   * ------------------------------------------------------------------------ */
  analyzeArticle(wordObj, lang = 'de', grammaticalCase = 'nom') {
    const raw = String(typeof wordObj === 'string' ? wordObj : (wordObj?.[lang] || '')).split('/')[0].trim();
    const cleaned = raw.replace(/\([^)]*\)/g, '').trim();

    if (lang === 'de') {
      const match = cleaned.match(/^(der|die|das)\s+(.+)$/i);
      const artFromText = match ? match[1].toLowerCase() : null;
      const lemma = match ? match[2].trim() : cleaned;
      const gFromMeta = typeof wordObj === 'object' ? wordObj?.gram?.de?.g : null;
      const gender = gFromMeta || (artFromText === 'der' ? 'm' : artFromText === 'die' ? 'f' : artFromText === 'das' ? 'n' : null);

      if (!gender || !DE_ARTICLES_BY_CASE[gender]) {
        return { ok: false, lang: 'de', lemma, gender: null, article: null, reason: 'unknown_gender' };
      }
      const table = DE_ARTICLES_BY_CASE[gender];
      const c = ['nom', 'akk', 'dat', 'gen'].includes(grammaticalCase) ? grammaticalCase : 'nom';
      return {
        ok: true,
        axis: 'article_gender',
        lang: 'de',
        lemma,
        gender,
        case: c,
        definite: table[c],
        indefinite: table[`indef${c[0].toUpperCase()}${c.slice(1)}`] || null,
        phrase: `${table[c]} ${lemma}`,
        table
      };
    }

    if (lang === 'es') {
      const match = cleaned.match(/^(el|la|los|las)\s+(.+)$/i);
      const artFromText = match ? match[1].toLowerCase() : null;
      const lemma = match ? match[2].trim() : cleaned;
      const gFromMeta = typeof wordObj === 'object' ? wordObj?.gram?.es?.g : null;
      const isElFemException = ES_FEMININE_EL_NOUNS.has(lemma.toLowerCase());
      const gender = gFromMeta ||
        (isElFemException ? 'f' :
          artFromText === 'el' || artFromText === 'los' ? 'm' :
          artFromText === 'la' || artFromText === 'las' ? 'f' :
          lemma.endsWith('a') || lemma.endsWith('ción') || lemma.endsWith('sión') || lemma.endsWith('dad') ? 'f' : 'm');
      const definite = isElFemException ? 'el' : (gender === 'f' ? 'la' : 'el');
      const indefinite = isElFemException ? 'un' : (gender === 'f' ? 'una' : 'un');
      return {
        ok: true,
        axis: 'article_gender',
        lang: 'es',
        lemma,
        gender,
        definite,
        indefinite,
        euphonicException: isElFemException,
        phrase: `${definite} ${lemma}`,
        stress: highlightSpanishStress(lemma)
      };
    }

    if (lang === 'en') {
      const lemma = cleaned.replace(/^(the|a|an)\s+/i, '').trim();
      const lower = lemma.toLowerCase();
      const vowelSound = (/^[aeiou]/i.test(lower) && !/^(uni|use|eur|one|once)/i.test(lower)) ||
        /^(hour|honest|heir|honor|honour)/i.test(lower);
      const indefinite = vowelSound ? 'an' : 'a';
      return {
        ok: true,
        axis: 'article_gender',
        lang: 'en',
        lemma,
        definite: 'the',
        indefinite,
        phrase: `${indefinite} ${lemma}`
      };
    }

    return { ok: false, lang, reason: 'unsupported_lang' };
  }

  /* --------------------------------------------------------------------------
   * ACHSE 2: Verb-Konjugation & Tempus (angebunden an morph_de_en_es.json)
   * ------------------------------------------------------------------------ */
  conjugateVerb(verbInput, lang = 'es', extraMeta = null) {
    const raw = String(typeof verbInput === 'string' ? verbInput : (verbInput?.[lang] || ''))
      .split('/')[0]
      .replace(/\([^)]*\)/g, '')
      .trim()
      .toLowerCase();
    const lemma = lang === 'en' ? raw.replace(/^to\s+/, '') : raw;
    if (!lemma) return { ok: false, reason: 'empty_verb' };

    if (lang === 'de') {
      const irr = this.morph?.de?.verbs?.[lemma];
      if (irr) {
        const [ich, du, er, praet, pp, aux] = irr;
        return {
          ok: true,
          axis: 'verb_conjugation',
          lang: 'de',
          lemma,
          irregular: true,
          present: { ich, du, er, wir: lemma, ihr: lemma.endsWith('en') ? `${lemma.slice(0, -2)}t` : `${lemma}t`, sie: lemma },
          preterite: praet,
          participle: pp,
          auxiliary: aux || extraMeta?.gram?.de?.aux || 'haben',
          perfect: `${aux === 'sein' ? 'ist' : 'hat'} ${pp}`
        };
      }
      // Reguläre deutsche Konjugation
      const stem = lemma.endsWith('en') ? lemma.slice(0, -2) : lemma.endsWith('n') ? lemma.slice(0, -1) : lemma;
      const needsE = /[dt]$/.test(stem);
      const sEnding = /[sßxz]$/.test(stem) ? 't' : (needsE ? 'est' : 'st');
      const tEnding = needsE ? 'et' : 't';
      const aux = extraMeta?.gram?.de?.aux || 'haben';
      const noGe = /^(be|ge|er|ver|zer|ent|emp|miss)/.test(lemma) || lemma.endsWith('ieren');
      const pp = `${noGe ? '' : 'ge'}${stem}${tEnding}`;
      return {
        ok: true,
        axis: 'verb_conjugation',
        lang: 'de',
        lemma,
        irregular: false,
        present: {
          ich: `${stem}e`,
          du: `${stem}${sEnding}`,
          er: `${stem}${tEnding}`,
          wir: lemma,
          ihr: `${stem}${tEnding}`,
          sie: lemma
        },
        preterite: `${stem}${needsE ? 'ete' : 'te'}`,
        participle: pp,
        auxiliary: aux,
        perfect: `${aux === 'sein' ? 'ist' : 'hat'} ${pp}`
      };
    }

    if (lang === 'en') {
      const irr = this.morph?.en?.verbs?.[lemma];
      if (irr) {
        const [thirdSg, past, pp, gerund] = irr;
        return {
          ok: true,
          axis: 'verb_conjugation',
          lang: 'en',
          lemma,
          irregular: true,
          present: { i: lemma, you: lemma, he: thirdSg, we: lemma, they: lemma },
          past,
          participle: pp,
          gerund
        };
      }
      // Reguläre englische Konjugation
      const thirdSg = /(s|sh|ch|x|z|o)$/.test(lemma)
        ? `${lemma}es`
        : /[^aeiou]y$/.test(lemma) ? `${lemma.slice(0, -1)}ies` : `${lemma}s`;
      const past = lemma.endsWith('e')
        ? `${lemma}d`
        : /[^aeiou]y$/.test(lemma) ? `${lemma.slice(0, -1)}ied` : `${lemma}ed`;
      const gerund = lemma.endsWith('ie')
        ? `${lemma.slice(0, -2)}ying`
        : (lemma.endsWith('e') && !lemma.endsWith('ee')) ? `${lemma.slice(0, -1)}ing` : `${lemma}ing`;
      return {
        ok: true,
        axis: 'verb_conjugation',
        lang: 'en',
        lemma,
        irregular: false,
        present: { i: lemma, you: lemma, he: thirdSg, we: lemma, they: lemma },
        past,
        participle: past,
        gerund
      };
    }

    if (lang === 'es') {
      const irr = this.morph?.es?.verbs?.[lemma];
      if (irr) {
        const [yo, tu, el, nos, ellos] = irr.p;
        const [ptyo, pttu, ptel, ptnos, ptellos] = irr.pt;
        return {
          ok: true,
          axis: 'verb_conjugation',
          lang: 'es',
          lemma,
          irregular: true,
          present: { yo, tu, el, nosotros: nos, ellos },
          preterite: { yo: ptyo, tu: pttu, el: ptel, nosotros: ptnos, ellos: ptellos },
          participle: irr.pp,
          gerund: irr.ger,
          stressSamples: {
            infinitive: highlightSpanishStress(lemma),
            preterite3sg: highlightSpanishStress(ptel)
          }
        };
      }
      const group = lemma.slice(-2);
      const endings = ES_REGULAR_ENDINGS[group];
      if (!endings || lemma.length < 3) {
        return { ok: false, lang: 'es', lemma, reason: 'not_an_infinitive' };
      }
      const stem = lemma.slice(0, -2);
      const p = endings.p.map((e) => stem + e);
      const pt = endings.pt.map((e) => stem + e);
      const imp = endings.imp.map((e) => stem + e);
      return {
        ok: true,
        axis: 'verb_conjugation',
        lang: 'es',
        lemma,
        irregular: false,
        group,
        present: { yo: p[0], tu: p[1], el: p[2], nosotros: p[3], ellos: p[4] },
        preterite: { yo: pt[0], tu: pt[1], el: pt[2], nosotros: pt[3], ellos: pt[4] },
        imperfect: { yo: imp[0], tu: imp[1], el: imp[2], nosotros: imp[3], ellos: imp[4] },
        participle: stem + endings.pp,
        gerund: stem + endings.ger,
        stressSamples: {
          infinitive: highlightSpanishStress(lemma),
          preterite3sg: highlightSpanishStress(pt[2])
        }
      };
    }

    return { ok: false, lang, reason: 'unsupported_lang' };
  }

  /* --------------------------------------------------------------------------
   * ACHSE 3: Plural & Flexion (angebunden an morph_de_en_es.json)
   * ------------------------------------------------------------------------ */
  pluralize(nounInput, lang = 'de') {
    const raw = String(typeof nounInput === 'string' ? nounInput : (nounInput?.[lang] || ''))
      .split('/')[0]
      .replace(/\([^)]*\)/g, '')
      .trim();
    const lemma = raw.replace(/^(der|die|das|el|la|los|las|the|a|an)\s+/i, '').trim();
    if (!lemma) return { ok: false, reason: 'empty_noun' };

    if (lang === 'de') {
      const cap = lemma[0].toUpperCase() + lemma.slice(1);
      const irr = this.morph?.de?.plurals?.[cap] || this.morph?.de?.plurals?.[lemma];
      if (irr) {
        return { ok: true, axis: 'plural_inflection', lang: 'de', singular: cap, plural: irr, phrase: `die ${irr}`, irregular: true };
      }
      let plural = `${cap}e`;
      if (/(e)$/.test(cap)) plural = `${cap}n`;
      else if (/(ung|heit|keit|schaft|tion|tät)$/.test(cap)) plural = `${cap}en`;
      else if (/(er|el|en|chen|lein)$/.test(cap)) plural = cap;
      else if (/(a|i|o|u)$/.test(cap)) plural = `${cap}s`;
      return { ok: true, axis: 'plural_inflection', lang: 'de', singular: cap, plural, phrase: `die ${plural}`, irregular: false };
    }

    if (lang === 'en') {
      const lower = lemma.toLowerCase();
      const irr = this.morph?.en?.plurals?.[lower];
      if (irr) {
        return { ok: true, axis: 'plural_inflection', lang: 'en', singular: lower, plural: irr, irregular: true };
      }
      let plural = `${lower}s`;
      if (/(s|ss|sh|ch|x|z)$/.test(lower)) plural = `${lower}es`;
      else if (/[^aeiou]y$/.test(lower)) plural = `${lower.slice(0, -1)}ies`;
      else if (/fe?$/.test(lower) && /(leaf|wolf|knife|life|wife|shelf|half|thief|loaf)$/.test(lower)) {
        plural = lower.replace(/fe?$/, 'ves');
      }
      return { ok: true, axis: 'plural_inflection', lang: 'en', singular: lower, plural, irregular: false };
    }

    if (lang === 'es') {
      const lower = lemma.toLowerCase();
      const irr = this.morph?.es?.plurals?.[lower];
      const artInfo = this.analyzeArticle(nounInput, 'es');
      const pluralArt = artInfo.gender === 'f' ? 'las' : 'los';
      if (irr) {
        return {
          ok: true,
          axis: 'plural_inflection',
          lang: 'es',
          singular: lower,
          plural: irr,
          phrase: `${pluralArt} ${irr}`,
          irregular: true,
          stress: highlightSpanishStress(irr)
        };
      }
      let plural;
      if (lower.endsWith('z')) plural = `${lower.slice(0, -1)}ces`;
      else if (/[aeiouáéíóú]$/.test(lower)) plural = `${lower}s`;
      else if (lower.endsWith('ión')) plural = `${lower.slice(0, -3)}iones`;
      else plural = `${lower}es`;
      return {
        ok: true,
        axis: 'plural_inflection',
        lang: 'es',
        singular: lower,
        plural,
        phrase: `${pluralArt} ${plural}`,
        irregular: false,
        stress: highlightSpanishStress(plural)
      };
    }

    return { ok: false, lang, reason: 'unsupported_lang' };
  }

  /* --------------------------------------------------------------------------
   * ACHSE 4: Satzbau, Kasus-Präpositionen & ser/estar · por/para
   * ------------------------------------------------------------------------ */
  diagnoseSyntax(sentence, lang = 'de') {
    const text = String(sentence ?? '').trim();
    const tokens = normalizeText(text, { keepDiacritics: true }).split(' ').filter(Boolean);
    const findings = [];

    if (lang === 'de') {
      for (const tok of tokens) {
        if (DE_PREP_CASES.akk.includes(tok)) {
          findings.push({ rule: 'de_prep_akk', token: tok, expectedCase: 'Akkusativ', hint: `„${tok}“ verlangt immer Akkusativ (den / einen / die / das).` });
        } else if (DE_PREP_CASES.dat.includes(tok)) {
          findings.push({ rule: 'de_prep_dat', token: tok, expectedCase: 'Dativ', hint: `„${tok}“ verlangt immer Dativ (dem / einem / der).` });
        } else if (DE_PREP_CASES.wechsel.includes(tok)) {
          findings.push({ rule: 'de_prep_wechsel', token: tok, expectedCase: 'Dativ (Wo?) / Akkusativ (Wohin?)', hint: `Wechselpräposition „${tok}“: Ort = Dativ, Richtung = Akkusativ.` });
        } else if (DE_PREP_CASES.gen.includes(tok)) {
          findings.push({ rule: 'de_prep_gen', token: tok, expectedCase: 'Genitiv', hint: `„${tok}“ verlangt im Standarddeutschen den Genitiv.` });
        }
      }
      if (/\b(weil|dass|obwohl|wenn|damit)\b/i.test(text)) {
        findings.push({ rule: 'de_subordinate_verb_final', hint: 'Nebensatz-Konjunktion erkannt → finites Verb wandert ans Satzende.' });
      }
    } else if (lang === 'es') {
      if (/\b(soy|eres|es|somos|son|fui|fue|ser)\b/i.test(text)) {
        findings.push({ rule: 'es_ser', hint: 'SER: Identität, Beruf, Herkunft, dauerhafte Eigenschaft, Uhrzeit/Datum.' });
      }
      if (/\b(estoy|estás|está|estamos|están|estuve|estuvo|estar)\b/i.test(text)) {
        findings.push({ rule: 'es_estar', hint: 'ESTAR: Standort/Ort, vorübergehender Zustand, Emotion, Gerundio (estar + -ndo).' });
      }
      if (/\bpor\b/i.test(text)) {
        findings.push({ rule: 'es_por', hint: 'POR: Ursache/Grund, Dauer, Preis/Tausch, Weg „durch/entlang“, Mittel.' });
      }
      if (/\bpara\b/i.test(text)) {
        findings.push({ rule: 'es_para', hint: 'PARA: Ziel/Zweck („um zu“), Empfänger, Frist/Deadline, Richtung.' });
      }
      const coDiag = this.diagnoseColombianSpanish(text);
      for (const f of coDiag.findings) findings.push(f);
    } else if (lang === 'en') {
      if (/^(do|does|did)\b/i.test(text)) {
        findings.push({ rule: 'en_do_support', hint: 'Do-Support erkannt → Hauptverb bleibt im reinen Infinitiv ohne -s/-ed.' });
      }
      if (/\b(since|for)\b/i.test(text)) {
        findings.push({ rule: 'en_since_for', hint: 'SINCE + Zeitpunkt (since 2022) · FOR + Zeitspanne (for three years).' });
      }
    }

    return {
      ok: true,
      axis: 'syntax_case',
      lang,
      sentence: text,
      tokenCount: tokens.length,
      findings
    };
  }

/* --------------------------------------------------------------------------
   * KOLUMBIEN PRO (v5.4): Register-, Voseo-, Ustedeo- & Idiom-Diagnose (es-CO)
   * ------------------------------------------------------------------------ */
  diagnoseColombianSpanish(text) {
    const raw = String(text ?? '').trim();
    const findings = [];
    if (!raw) return { ok: true, isColombianMarked: false, regionHints: [], findings };

    const checks = [
      {
        re: /\b(vos\s+\w+|sabés|tenés|podés|querés|estás\s+bien\s+vos|vení|mirá|decime|contame|sentate|llamame|oíme)\b/i,
        rule: 'es_co_voseo',
        region: 'Medellín / Paisa · Cali / Valle',
        hint: 'Kolumbianischer Voseo erkannt (z. B. vos sabés, vení, mirá) — typisch & herzlich in Antioquia (Medellín) und Valle del Cauca (Cali). Betonung liegt auf der letzten Silbe!'
      },
      {
        re: /(?:^|[^\p{L}])sumerc[eé](?=$|[^\p{L}])/i,
        rule: 'es_co_sumerce',
        region: 'Bogotá / Boyacá',
        hint: '„Sumercé“ (von „su merced“) ist eine extrem herzliche und respektvolle Anrede im kolumbianischen Hochland (verbindet sich mit 3. Person Singular).'
      },
      {
        re: /\b(me\s+regala|reg[aá]leme|nos\s+regala)\b/i,
        rule: 'es_co_me_regala',
        region: 'Nacional (es-CO)',
        hint: 'Kolumbianische Höflichkeitsformel „¿Me regala...?“ — bedeutet beim Bestellen NICHT „schenken“, sondern „Könnten Sie mir bitte ... geben?“.'
      },
      {
        re: /\b(tinto|tintico)\b/i,
        rule: 'es_co_tinto',
        region: 'Nacional (es-CO)',
        hint: 'Kolumbien-Klassiker: „un tinto / tintico“ ist immer ein kleiner schwarzer Kaffee — kein Rotwein (der heißt „vino tinto“).'
      },
      {
        re: /\b(parce|parcero|parcera|qu[eé]\s+m[aá]s\s+pues|ave\s+mar[ií]a\s+pues|qu[eé]\s+chimba|h[aá]gale\s+pues)\b/i,
        rule: 'es_co_paisa_slang',
        region: 'Medellín / Paisa & Nacional',
        hint: 'Authentischer Paisa-/Kolumbien-Ausdruck erkannt (z. B. parce, qué más pues, hágale pues) — perfekt für informelle Gespräche, im formellen Business sparsam dosieren.'
      },
      {
        re: /\b(no\s+dar\s+papaya|diste\s+papaya|dar\s+papaya)\b/i,
        rule: 'es_co_papaya',
        region: 'Nacional (es-CO)',
        hint: 'Goldene Kolumbien-Regel „no dar papaya“: keine leichte Zielscheibe bieten / keine unvorsichtige Angriffsfläche zeigen.'
      },
      {
        re: /\b(corrientazo|[ñn]apa|guayabo|mecato|pandebono|patac[oó]n|arom[aá]tica|vuelta|embalado|rosca|quincena|domicilio|trancon|tranc[oó]n|boleta|jartera|mamera|mamar\s+gallo)\b/i,
        rule: 'es_co_vocab',
        region: 'Nacional (es-CO)',
        hint: 'Typisch kolumbianisches Alltagsvokabular erkannt — in Spanien oft unbekannt oder mit anderer Bedeutung!'
      },
      {
        re: /\b(veci|vecino|vecina|con\s+mucho\s+gusto|a\s+la\s+orden|qu[eé]\s+pena)\b/i,
        rule: 'es_co_courtesy',
        region: 'Bogotá / Rolo & Nacional',
        hint: 'Kolumbianische Höflichkeits-Etikette: „qué pena“ (= entschuldigung/tut mir leid), „a la orden“ (= jederzeit gerne), „veci“ (= freundliche Anrede im Laden).'
      }
    ];

    const regions = new Set();
    for (const c of checks) {
      if (c.re.test(raw)) {
        findings.push({ rule: c.rule, region: c.region, hint: c.hint });
        regions.add(c.region);
      }
    }

    return {
      ok: true,
      isColombianMarked: findings.length > 0,
      regionHints: Array.from(regions),
      findings
    };
  }

  /* --------------------------------------------------------------------------
   * ACHSE 5: Semantische Kohärenz & 7.224 sem-Tags (smarte Distraktoren)
   * ------------------------------------------------------------------------ */
  getSemanticNeighbors(wordObj, { limit = 4, samePos = true, excludeSelf = true } = {}) {
    const tags = Array.isArray(wordObj?.sem) ? wordObj.sem : [];
    if (tags.length === 0) {
      return { ok: true, axis: 'semantic_field', domains: [], neighbors: [] };
    }

    const candidates = new Map();
    for (const tag of tags) {
      const bucket = this.semIndex.get(tag) || [];
      for (const item of bucket) {
        if (excludeSelf && item.id === wordObj.id && item.de === wordObj.de && item.es === wordObj.es) continue;
        if (samePos && wordObj.p && item.p !== wordObj.p) continue;
        const key = `${item.de}|${item.en}|${item.es}`;
        const prev = candidates.get(key) || { word: item, overlap: 0, sharedTags: [] };
        prev.overlap += 1;
        prev.sharedTags.push(tag);
        candidates.set(key, prev);
      }
    }

    const ranked = Array.from(candidates.values())
      .sort((a, b) => b.overlap - a.overlap || (a.word.r || 9999) - (b.word.r || 9999))
      .slice(0, limit);

    return {
      ok: true,
      axis: 'semantic_field',
      domains: tags,
      neighbors: ranked
    };
  }

  getDomainStats() {
    const stats = {};
    for (const dom of CANONICAL_SEM_DOMAINS) {
      stats[dom] = (this.semIndex.get(dom) || []).length;
    }
    return stats;
  }

  /* --------------------------------------------------------------------------
   * ACHSE 6: False Friends & Dialekt-Register (es-CO/es-ES, en-US/en-GB)
   * ------------------------------------------------------------------------ */
  checkFalseFriendAndDialect(wordOrText, lang = 'es') {
    const key = normalizeText(wordOrText, { keepDiacritics: false, stripArticle: true });
    const ffMatches = this.ffIndex.get(key) || [];
    const dialectMatch = this.dialectIndex.get(`${lang}::${key}`) || null;

    // Falls kompletter Satz übergeben wurde, auch einzelne Wörter scannen
    const sentenceMatches = [];
    if (key.includes(' ')) {
      for (const tok of key.split(' ')) {
        if (this.ffIndex.has(tok)) {
          sentenceMatches.push(...this.ffIndex.get(tok));
        }
      }
    }

    const allFF = ffMatches.length > 0 ? ffMatches : sentenceMatches;
    return {
      ok: true,
      axis: 'false_friends_dialect',
      query: wordOrText,
      lang,
      hasFalseFriend: allFF.length > 0,
      falseFriends: allFF,
      hasDialectVariant: Boolean(dialectMatch),
      dialect: dialectMatch
    };
  }

  /* --------------------------------------------------------------------------
   * Unified 6-Achsen-Analyse & Drill-Generator
   * ------------------------------------------------------------------------ */
  analyzeWord(wordObj, targetLang = 'es') {
    const term = wordObj?.[targetLang] || '';
    const primary = String(term).split('/')[0].trim();
    const pos = wordObj?.p || 'n';

    return {
      word: wordObj,
      targetLang,
      axes: {
        article_gender: pos === 'n' ? this.analyzeArticle(wordObj, targetLang) : null,
        verb_conjugation: pos === 'v' ? this.conjugateVerb(wordObj, targetLang, wordObj) : null,
        plural_inflection: pos === 'n' ? this.pluralize(wordObj, targetLang) : null,
        syntax_case: wordObj?.ex ? this.diagnoseSyntax(wordObj.ex, wordObj.exLang || targetLang) : null,
        semantic_field: this.getSemanticNeighbors(wordObj, { limit: 4 }),
        false_friends_dialect: this.checkFalseFriendAndDialect(primary, targetLang)
      },
      spanishStress: wordObj?.es ? highlightSpanishStress(String(wordObj.es).split('/')[0].trim()) : null
    };
  }

  generateDrill(wordObj, axis = 'article_gender', targetLang = 'es') {
    if (axis === 'article_gender') {
      const info = this.analyzeArticle(wordObj, targetLang);
      if (!info.ok) return null;
      return {
        axis,
        lang: targetLang,
        prompt: `Welcher bestimmte Artikel passt zu „${info.lemma}“?`,
        expected: info.definite,
        fullSolution: info.phrase,
        hint: targetLang === 'de' ? `Genus: ${info.gender}` : targetLang === 'es' ? `Genus: ${info.gender}${info.euphonicException ? ' (betontes a- → el)' : ''}` : 'bestimmter Artikel'
      };
    }

    if (axis === 'verb_conjugation') {
      const info = this.conjugateVerb(wordObj, targetLang, wordObj);
      if (!info.ok) return null;
      if (targetLang === 'es') {
        const targetForm = info.preterite.el;
        return {
          axis,
          lang: 'es',
          prompt: `Konjugiere „${info.lemma}“ im Pretérito Indefinido (él/ella):`,
          expected: targetForm,
          stress: highlightSpanishStress(targetForm),
          irregular: info.irregular
        };
      }
      if (targetLang === 'de') {
        return {
          axis,
          lang: 'de',
          prompt: `Bilde das Perfekt (3. Pers. Sg.) von „${info.lemma}“:`,
          expected: info.perfect,
          irregular: info.irregular
        };
      }
      return {
        axis,
        lang: 'en',
        prompt: `Simple Past of "${info.lemma}":`,
        expected: info.past,
        irregular: info.irregular
      };
    }

    if (axis === 'plural_inflection') {
      const info = this.pluralize(wordObj, targetLang);
      if (!info.ok) return null;
      return {
        axis,
        lang: targetLang,
        prompt: `Bilde den Plural von „${info.singular}“:`,
        expected: info.plural,
        fullSolution: info.phrase || info.plural,
        irregular: info.irregular
      };
    }

    if (axis === 'semantic_field') {
      const sem = this.getSemanticNeighbors(wordObj, { limit: 3 });
      const distractors = sem.neighbors.map((n) => n.word?.[targetLang]).filter(Boolean);
      return {
        axis,
        lang: targetLang,
        domains: sem.domains,
        prompt: `Übersetze ins ${targetLang.toUpperCase()}: „${wordObj.de || wordObj.en}“`,
        expected: wordObj[targetLang],
        choices: [wordObj[targetLang], ...distractors]
      };
    }

    return null;
  }

  evaluateDrill(drill, userInput, options = {}) {
    if (!drill || !drill.expected) return { ok: false, reason: 'invalid_drill' };
    const verdict = fuzzyMatch(userInput, drill.expected, {
      strictAccents: Boolean(options.strictAccents),
      requireArticle: drill.axis === 'article_gender'
    });
    return {
      ok: true,
      axis: drill.axis,
      correct: verdict.match,
      ...verdict
    };
  }
}

export { VelozGrammarEngine as VoxifyGrammarEngine };
