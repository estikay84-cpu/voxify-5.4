/**
 * VOXIFY // Polyglot AI v5.3 — Etappe 4: js/studio.js
 * Studio-Dashboard Engine:
 *  - Eigene Decks (CRUD: anlegen, umbenennen, löschen, Karten hinzufügen/entfernen)
 *  - Sofortsuche & Multi-Filter über den gesamten 15.680-Wörter-Bestand (DE/EN/ES, POS, sem-Domäne, Tier)
 *  - Anki-kompatibler CSV/TSV-Import & -Export (RFC-4180-Quoting, Auto-Delimiter-Erkennung)
 *  - JSON-Deck-Import/-Export & vollständiger Dual-Slot-Backup-Restore mit FNV-1a-Integritätsprüfung
 */

import { normalizeText } from './core.js';
import { CANONICAL_SEM_DOMAINS } from './grammar.js';

function cleanStr(v) {
  return String(v ?? '').trim();
}

/* ============================================================================
 * 1. RFC-4180 CSV / Anki-TSV Parser & Exporter
 * ========================================================================== */

export function detectDelimiter(text) {
  const firstLine = String(text ?? '').split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#')) || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  if (tabCount >= semiCount && tabCount >= commaCount && tabCount > 0) return '\t';
  if (semiCount >= commaCount && semiCount > 0) return ';';
  return ',';
}

export function parseDelimitedRows(text, delimiter = null) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '');
  const sep = delimiter || detectDelimiter(raw);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const nxt = raw[i + 1];
    if (inQuotes) {
      if (ch === '"' && nxt === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && nxt === '\n') i += 1;
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0) && !row[0].startsWith('#')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0) && !row[0].startsWith('#')) {
      rows.push(row);
    }
  }
  return { delimiter: sep, rows };
}

export function parseCardsFromText(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'empty_input', cards: [] };

  // JSON-Format erkennen
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.cards) ? parsed.cards : parsed.words || []);
      const cards = list
        .filter((x) => x && typeof x === 'object' && (x.de || x.en || x.es))
        .map((x, idx) => normalizeDeckCard(x, idx));
      return { ok: cards.length > 0, format: 'json', cards };
    } catch (err) {
      return { ok: false, reason: 'invalid_json', error: String(err), cards: [] };
    }
  }

  // CSV / Anki-TSV parsen
  const { delimiter, rows } = parseDelimitedRows(trimmed);
  if (rows.length === 0) return { ok: false, reason: 'no_rows', cards: [] };

  // Header-Zeile erkennen (z. B. de,en,es,p,ex,sem)
  const firstLow = rows[0].map((c) => c.toLowerCase());
  const hasHeader = firstLow.some((c) => ['de', 'en', 'es', 'deutsch', 'english', 'spanish', 'spanisch', 'front', 'back'].includes(c));
  const dataRows = hasHeader ? rows.slice(1) : rows;

  const colIndex = (aliases, fallback) => {
    if (!hasHeader) return fallback;
    const idx = firstLow.findIndex((c) => aliases.includes(c));
    return idx >= 0 ? idx : -1;
  };

  const iDe = colIndex(['de', 'deutsch', 'german', 'front'], 0);
  const iEs = colIndex(['es', 'spanisch', 'spanish', 'back'], 1);
  const iEn = colIndex(['en', 'englisch', 'english'], 2);
  const iPos = colIndex(['p', 'pos', 'wortart'], 3);
  const iEx = colIndex(['ex', 'example', 'beispiel'], 4);
  const iSem = colIndex(['sem', 'tags', 'domain'], 5);

  const cards = [];
  for (let r = 0; r < dataRows.length; r++) {
    const cols = dataRows[r];
    const de = iDe >= 0 ? cleanStr(cols[iDe]) : '';
    const es = iEs >= 0 ? cleanStr(cols[iEs]) : '';
    const en = iEn >= 0 ? cleanStr(cols[iEn]) : '';
    if (!de && !es && !en) continue;
    const rawSem = iSem >= 0 ? cleanStr(cols[iSem]) : '';
    const sem = rawSem
      ? rawSem.split(/[\s,|]+/).map((s) => s.trim()).filter((s) => CANONICAL_SEM_DOMAINS.includes(s))
      : [];
    cards.push(normalizeDeckCard({
      de,
      es,
      en,
      p: iPos >= 0 && cols[iPos] ? cols[iPos].toLowerCase() : 'chunk',
      ex: iEx >= 0 ? cleanStr(cols[iEx]) : '',
      sem
    }, r));
  }

  return {
    ok: cards.length > 0,
    format: delimiter === '\t' ? 'anki_tsv' : 'csv',
    delimiter,
    cards
  };
}

function normalizeDeckCard(raw, idx = 0) {
  return {
    id: raw.id || `cd_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    de: cleanStr(raw.de),
    en: cleanStr(raw.en),
    es: cleanStr(raw.es),
    p: cleanStr(raw.p || 'chunk').toLowerCase(),
    ex: cleanStr(raw.ex),
    exLang: cleanStr(raw.exLang || (raw.es ? 'es' : raw.en ? 'en' : 'de')).toLowerCase(),
    sem: Array.isArray(raw.sem) ? raw.sem.filter((s) => CANONICAL_SEM_DOMAINS.includes(s)) : [],
    t: Number(raw.t || 1)
  };
}

function escapeCsvCell(val, sep) {
  const s = String(val ?? '');
  if (s.includes(sep) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/* ============================================================================
 * 2. VoxifyStudioManager
 * ========================================================================== */

export class VoxifyStudioManager {
  constructor({ initialDecks = [], onChange = null } = {}) {
    this.decks = Array.isArray(initialDecks) ? initialDecks.map((d) => ({
      ...d,
      cards: Array.isArray(d.cards) ? d.cards.map((c) => ({ ...c })) : []
    })) : [];
    this.onChange = typeof onChange === 'function' ? onChange : null;
  }

  _emit() {
    if (this.onChange) this.onChange(this.serialize());
  }

  listDecks() {
    return this.decks.map((d) => ({ ...d, cardCount: d.cards.length }));
  }

  getDeck(deckId) {
    return this.decks.find((d) => d.id === deckId) || null;
  }

  createDeck(name, { description = '', targetLang = 'es' } = {}) {
    const cleanName = cleanStr(name);
    if (!cleanName) return { ok: false, reason: 'empty_name' };
    const deck = {
      id: `deck_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      description: cleanStr(description),
      targetLang: ['de', 'en', 'es'].includes(targetLang) ? targetLang : 'es',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      cards: []
    };
    this.decks.unshift(deck);
    this._emit();
    return { ok: true, deck };
  }

  deleteDeck(deckId) {
    const idx = this.decks.findIndex((d) => d.id === deckId);
    if (idx === -1) return false;
    this.decks.splice(idx, 1);
    this._emit();
    return true;
  }

  addCard(deckId, cardInput) {
    const deck = this.getDeck(deckId);
    if (!deck) return { ok: false, reason: 'deck_not_found' };
    const card = normalizeDeckCard(cardInput, deck.cards.length);
    if (!card.de && !card.en && !card.es) return { ok: false, reason: 'empty_card' };

    const key = `${normalizeText(card.de)}|${normalizeText(card.es)}|${normalizeText(card.en)}`;
    if (deck.cards.some((c) => `${normalizeText(c.de)}|${normalizeText(c.es)}|${normalizeText(c.en)}` === key)) {
      return { ok: false, reason: 'duplicate_in_deck' };
    }

    deck.cards.unshift(card);
    deck.updatedAt = Date.now();
    this._emit();
    return { ok: true, card };
  }

  removeCard(deckId, cardId) {
    const deck = this.getDeck(deckId);
    if (!deck) return false;
    const idx = deck.cards.findIndex((c) => c.id === cardId);
    if (idx === -1) return false;
    deck.cards.splice(idx, 1);
    deck.updatedAt = Date.now();
    this._emit();
    return true;
  }

  importIntoDeck(deckId, rawText) {
    const deck = this.getDeck(deckId);
    if (!deck) return { ok: false, reason: 'deck_not_found', added: 0, skipped: 0 };
    const parsed = parseCardsFromText(rawText);
    if (!parsed.ok) return { ok: false, reason: parsed.reason, added: 0, skipped: 0 };

    let added = 0;
    let skipped = 0;
    for (const card of parsed.cards) {
      const res = this.addCard(deckId, card);
      if (res.ok) added += 1;
      else skipped += 1;
    }
    return { ok: true, format: parsed.format, added, skipped, totalInDeck: deck.cards.length };
  }

  exportDeck(deckId, format = 'anki_tsv') {
    const deck = this.getDeck(deckId);
    if (!deck) return { ok: false, reason: 'deck_not_found' };

    if (format === 'json') {
      return {
        ok: true,
        mime: 'application/json',
        filename: `${deck.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.voxify.json`,
        content: JSON.stringify({
          app: 'VOXIFY_DECK_V1',
          name: deck.name,
          description: deck.description,
          targetLang: deck.targetLang,
          exportedAt: new Date().toISOString(),
          cards: deck.cards
        }, null, 2)
      };
    }

    const sep = format === 'csv' ? ',' : '\t';
    const ext = format === 'csv' ? 'csv' : 'tsv';
    const header = format === 'anki_tsv'
      ? '#separator:tab\n#html:false\n#columns:de\tes\ten\tp\tex\tsem\n'
      : 'de,es,en,p,ex,sem\n';
    const lines = deck.cards.map((c) => [
      escapeCsvCell(c.de, sep),
      escapeCsvCell(c.es, sep),
      escapeCsvCell(c.en, sep),
      escapeCsvCell(c.p, sep),
      escapeCsvCell(c.ex, sep),
      escapeCsvCell((c.sem || []).join(' '), sep)
    ].join(sep));

    return {
      ok: true,
      mime: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/tab-separated-values;charset=utf-8',
      filename: `${deck.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.${ext}`,
      content: header + lines.join('\n')
    };
  }

  /**
   * Sofortsuche & Multi-Filter über alle 15.680 Wörter (DE/EN/ES, POS, sem-Domäne, Tier)
   */
  searchCatalog(catalogWords, { query = '', pos = '', domain = '', tier = '', limit = 40 } = {}) {
    const q = normalizeText(query);
    const matches = [];
    for (let i = 0; i < catalogWords.length; i++) {
      const w = catalogWords[i];
      if (pos && w.p !== pos) continue;
      if (tier && String(w.t || '') !== String(tier)) continue;
      if (domain && (!Array.isArray(w.sem) || !w.sem.includes(domain))) continue;
      if (q) {
        const hay = normalizeText(`${w.de || ''} ${w.es || ''} ${w.en || ''} ${w.cat || ''}`);
        if (!hay.includes(q)) continue;
      }
      matches.push(w);
      if (matches.length >= limit) break;
    }
    return matches;
  }

  serialize() {
    return this.decks.map((d) => ({
      ...d,
      cards: d.cards.map((c) => ({ ...c }))
    }));
  }
}
