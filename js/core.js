/**
 * VOXIFY // Polyglot AI v5.4 — js/core.js
 * Core Infrastructure:
 *  - Dual-Slot Storage (primary + last_known_good) mit FNV-1a Checksum & Auto-Rollback
 *  - Global Error Boundary (window.onerror / unhandledrejection / safe guard)
 *  - 3 Themes (neon, high-contrast, daylight)
 *  - i18n Engine (de / en / es) mit Interpolation & Fallback-Kette
 *  - Fuzzy-Matcher (Damerau-Levenshtein, Diakritika-, Artikel- & Varianten-Aware)
 *  - ConnectivityGuard (Offline-First Strict Gate)
 *  - Field-Capture (+ Wortfang) mit Deduplizierung & Promotion-Pipeline
 */

export const CORE_VERSION = '5.4.0';

/* ============================================================================
 * 1. Checksum & Safe JSON Helpers
 * ========================================================================== */

export function fnv1a32(str) {
  let hash = 0x811c9dc5;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); },
    key(i) { return Array.from(store.keys())[i] ?? null; },
    get length() { return store.size; }
  };
}

function resolveStorage(backend) {
  if (backend) return backend;
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      const probe = '__veloz_probe__';
      globalThis.localStorage.setItem(probe, '1');
      globalThis.localStorage.removeItem(probe);
      return globalThis.localStorage;
    }
  } catch {
    // Fallback to in-memory storage (private mode / headless env)
  }
  return createMemoryStorage();
}

/* ============================================================================
 * 2. Dual-Slot-Speicher (primary + last_known_good)
 * ========================================================================== */

export class DualSlotStorage {
  constructor(options = {}) {
    this.namespace = options.namespace || 'voxify_v5';
    this.schemaVersion = options.schemaVersion || 2;
    this.primaryKey = `${this.namespace}::primary`;
    this.backupKey = `${this.namespace}::last_known_good`;
    this.backend = resolveStorage(options.backend);
    this.validator = typeof options.validator === 'function'
      ? options.validator
      : (data) => data !== null && typeof data === 'object' && !Array.isArray(data);
    this.onRecovery = typeof options.onRecovery === 'function' ? options.onRecovery : null;
    this.recoveryLog = [];
  }

  _wrap(payload) {
    const serialized = JSON.stringify(payload);
    return JSON.stringify({
      v: this.schemaVersion,
      ts: Date.now(),
      checksum: fnv1a32(serialized),
      payload
    });
  }

  _unwrap(raw) {
    if (!raw || typeof raw !== 'string') {
      return { ok: false, reason: 'empty' };
    }
    try {
      const env = JSON.parse(raw);
      if (!env || typeof env !== 'object' || !('payload' in env) || typeof env.checksum !== 'string') {
        return { ok: false, reason: 'malformed_envelope' };
      }
      const serialized = JSON.stringify(env.payload);
      const expected = fnv1a32(serialized);
      if (expected !== env.checksum) {
        return { ok: false, reason: 'checksum_mismatch', expected, actual: env.checksum };
      }
      if (!this.validator(env.payload)) {
        return { ok: false, reason: 'schema_validation_failed' };
      }
      return { ok: true, payload: env.payload, meta: { v: env.v, ts: env.ts, checksum: env.checksum } };
    } catch (err) {
      return { ok: false, reason: 'json_parse_error', error: String(err) };
    }
  }

  save(data) {
    if (!this.validator(data)) {
      return { ok: false, reason: 'invalid_payload_rejected' };
    }
    const wrapped = this._wrap(data);
    try {
      // 1. Rotate current valid primary into last_known_good BEFORE overwriting
      const existingRaw = this.backend.getItem(this.primaryKey);
      if (existingRaw) {
        const existingCheck = this._unwrap(existingRaw);
        if (existingCheck.ok) {
          this.backend.setItem(this.backupKey, existingRaw);
        }
      }

      // 2. Write new primary
      this.backend.setItem(this.primaryKey, wrapped);

      // 3. Read-back verification
      const verify = this._unwrap(this.backend.getItem(this.primaryKey));
      if (!verify.ok) {
        throw new Error(`Read-back verification failed: ${verify.reason}`);
      }

      // 4. Seed last_known_good on first-ever valid write
      if (!this.backend.getItem(this.backupKey)) {
        this.backend.setItem(this.backupKey, wrapped);
      }
      return { ok: true, meta: verify.meta };
    } catch (err) {
      return { ok: false, reason: 'write_failed', error: String(err) };
    }
  }

  load(defaultFactory = () => ({})) {
    const primaryRes = this._unwrap(this.backend.getItem(this.primaryKey));
    if (primaryRes.ok) {
      return { data: primaryRes.payload, source: 'primary', recovered: false, meta: primaryRes.meta };
    }

    const backupRes = this._unwrap(this.backend.getItem(this.backupKey));
    if (backupRes.ok) {
      const event = {
        ts: Date.now(),
        action: 'rollback_to_last_known_good',
        primaryReason: primaryRes.reason
      };
      this.recoveryLog.push(event);
      // Repair primary immediately from last_known_good
      try {
        this.backend.setItem(this.primaryKey, this.backend.getItem(this.backupKey));
      } catch {
        // Ignore secondary write error during recovery
      }
      if (this.onRecovery) this.onRecovery(event);
      return { data: backupRes.payload, source: 'last_known_good', recovered: true, meta: backupRes.meta };
    }

    const fresh = typeof defaultFactory === 'function' ? defaultFactory() : defaultFactory;
    if (primaryRes.reason !== 'empty' || backupRes.reason !== 'empty') {
      const event = {
        ts: Date.now(),
        action: 'factory_reset_both_corrupt',
        primaryReason: primaryRes.reason,
        backupReason: backupRes.reason
      };
      this.recoveryLog.push(event);
      if (this.onRecovery) this.onRecovery(event);
    }
    return { data: fresh, source: 'default', recovered: primaryRes.reason !== 'empty', meta: null };
  }

  exportSnapshot() {
    const loaded = this.load(() => ({}));
    return JSON.stringify({
      app: 'VOXIFY_POLYGLOT',
      version: CORE_VERSION,
      exportedAt: new Date().toISOString(),
      source: loaded.source,
      checksum: fnv1a32(JSON.stringify(loaded.data)),
      data: loaded.data
    }, null, 2);
  }

  importSnapshot(jsonString) {
    try {
      const parsed = JSON.parse(jsonString);
      if (!parsed || typeof parsed !== 'object' || !parsed.data) {
        return { ok: false, reason: 'invalid_snapshot_format' };
      }
      const expected = fnv1a32(JSON.stringify(parsed.data));
      if (parsed.checksum && parsed.checksum !== expected) {
        return { ok: false, reason: 'snapshot_checksum_mismatch' };
      }
      return this.save(parsed.data);
    } catch (err) {
      return { ok: false, reason: 'snapshot_parse_error', error: String(err) };
    }
  }

  clear() {
    this.backend.removeItem(this.primaryKey);
    this.backend.removeItem(this.backupKey);
  }
}

/* ============================================================================
 * 3. Globaler Error Boundary
 * ========================================================================== */

export class GlobalErrorBoundary {
  constructor(options = {}) {
    this.maxLogs = options.maxLogs || 50;
    this.logs = [];
    this.listeners = new Set();
    this.installed = false;
    this._boundOnError = null;
    this._boundOnRejection = null;
  }

  install(target = typeof globalThis !== 'undefined' ? globalThis : null) {
    if (this.installed || !target) return this;
    this._boundOnError = (message, source, lineno, colno, error) => {
      this.capture(error || new Error(String(message)), {
        type: 'uncaught_error',
        source,
        lineno,
        colno
      });
      return true;
    };
    this._boundOnRejection = (event) => {
      const reason = event && 'reason' in event ? event.reason : event;
      this.capture(reason instanceof Error ? reason : new Error(String(reason)), {
        type: 'unhandled_rejection'
      });
      if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    };

    if (typeof target.addEventListener === 'function') {
      target.addEventListener('error', (ev) => {
        this.capture(ev.error || new Error(ev.message || 'Unknown error'), {
          type: 'window_error',
          filename: ev.filename,
          lineno: ev.lineno,
          colno: ev.colno
        });
      });
      target.addEventListener('unhandledrejection', this._boundOnRejection);
    } else {
      target.onerror = this._boundOnError;
    }
    this.installed = true;
    return this;
  }

  capture(error, context = {}) {
    const entry = {
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ts: Date.now(),
      name: error?.name || 'Error',
      message: error?.message || String(error),
      stack: error?.stack || null,
      severity: context.severity || 'error',
      context
    };
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }
    for (const cb of this.listeners) {
      try { cb(entry); } catch { /* isolate listener failure */ }
    }
    return entry;
  }

  guard(fn, fallbackValue = null, context = {}) {
    try {
      const result = fn();
      if (result && typeof result.then === 'function') {
        return result.catch((err) => {
          this.capture(err, { ...context, async: true });
          return typeof fallbackValue === 'function' ? fallbackValue(err) : fallbackValue;
        });
      }
      return result;
    } catch (err) {
      this.capture(err, { ...context, async: false });
      return typeof fallbackValue === 'function' ? fallbackValue(err) : fallbackValue;
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getLogs(limit = 20) {
    return this.logs.slice(-limit);
  }

  clearLogs() {
    this.logs = [];
  }
}

/* ============================================================================
 * 4. Theme-Manager (3 Themes: neon, high-contrast, daylight)
 * ========================================================================== */

export const THEMES = Object.freeze({
  neon: {
    id: 'neon',
    labelKey: 'theme.neon',
    themeColor: '#090d1a',
    vars: {
      '--bg-primary': '#090d1a',
      '--bg-surface': '#11182c',
      '--bg-elevated': '#192340',
      '--text-primary': '#f1f5f9',
      '--text-muted': '#94a3b8',
      '--accent-primary': '#00f5d4',
      '--accent-secondary': '#ff2e93',
      '--accent-warn': '#ffb703',
      '--accent-danger': '#ff4d6d',
      '--border-color': 'rgba(0, 245, 212, 0.24)'
    }
  },
  'high-contrast': {
    id: 'high-contrast',
    labelKey: 'theme.high_contrast',
    themeColor: '#000000',
    vars: {
      '--bg-primary': '#000000',
      '--bg-surface': '#0a0a0a',
      '--bg-elevated': '#141414',
      '--text-primary': '#ffffff',
      '--text-muted': '#e5e5e5',
      '--accent-primary': '#ffea00',
      '--accent-secondary': '#00ffff',
      '--accent-warn': '#ff9900',
      '--accent-danger': '#ff3333',
      '--border-color': '#ffffff'
    }
  },
  daylight: {
    id: 'daylight',
    labelKey: 'theme.daylight',
    themeColor: '#f8fafc',
    vars: {
      '--bg-primary': '#f8fafc',
      '--bg-surface': '#ffffff',
      '--bg-elevated': '#e2e8f0',
      '--text-primary': '#0f172a',
      '--text-muted': '#475569',
      '--accent-primary': '#0284c7',
      '--accent-secondary': '#db2777',
      '--accent-warn': '#d97706',
      '--accent-danger': '#dc2626',
      '--border-color': '#cbd5e1'
    }
  }
});

export class ThemeManager {
  constructor(initialTheme = 'neon', doc = typeof document !== 'undefined' ? document : null) {
    this.doc = doc;
    this.listeners = new Set();
    this.current = THEMES[initialTheme] ? initialTheme : 'neon';
    this.apply(this.current);
  }

  apply(themeId) {
    if (!THEMES[themeId]) {
      throw new Error(`Unknown theme: ${themeId}`);
    }
    this.current = themeId;
    const def = THEMES[themeId];
    if (this.doc && this.doc.documentElement) {
      this.doc.documentElement.setAttribute('data-theme', def.id);
      for (const [k, v] of Object.entries(def.vars)) {
        this.doc.documentElement.style.setProperty(k, v);
      }
      const meta = this.doc.querySelector?.('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', def.themeColor);
    }
    for (const cb of this.listeners) cb(def);
    return def;
  }

  cycle() {
    const ids = Object.keys(THEMES);
    const next = ids[(ids.indexOf(this.current) + 1) % ids.length];
    return this.apply(next);
  }

  getTheme() {
    return THEMES[this.current];
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/* ============================================================================
 * 5. i18n Engine (de / en / es)
 * ========================================================================== */

export const I18N_MESSAGES = Object.freeze({
  de: {
    'app.title': 'VOXIFY // Polyglot AI',
    'status.offline': 'Flugmodus · 100% Offline',
    'status.online_ready': 'Online · Sync bereit',
    'status.online_blocked': 'Online blockiert (Offline-First aktiv)',
    'theme.neon': 'Neon',
    'theme.high_contrast': 'Hochkontrast',
    'theme.daylight': 'Tageslicht',
    'fsrs.stage.passive': 'Stufe 1: Passiv (Erkennen)',
    'fsrs.stage.context': 'Stufe 2: Kontext (Anwenden)',
    'fsrs.stage.active': 'Stufe 3: Aktiv (Frei abrufen)',
    'fsrs.rating.1': 'Nochmal',
    'fsrs.rating.2': 'Schwer',
    'fsrs.rating.3': 'Gut',
    'fsrs.rating.4': 'Leicht',
    'capture.title': '+ Wortfang',
    'capture.saved': '„{term}“ im Wortfang gesichert.',
    'capture.duplicate': '„{term}“ existiert bereits im Bestand.',
    'online.sync_title': 'Online dazulernen',
    'online.quarantine': 'Quarantäne ({score}/100)',
    'online.verified': 'Geprüft & freigabebereit ({score}/100)',
    'online.rejected': 'Abgelehnt ({score}/100)',
    'storage.recovered': 'Speicher automatisch aus last_known_good wiederhergestellt.',
    'grammar.stress_rule': 'Betonung: {type} ({highlighted})',
    'studio.deck_created': 'Deck „{name}“ angelegt.',
    'studio.import_ok': '{count} Karten erfolgreich importiert.',
    'backup.restored': 'Backup erfolgreich wiederhergestellt (FNV-1a geprüft).',
    'native.exit_hint': 'Noch einmal Zurück drücken zum Beenden.'
  },
  en: {
    'app.title': 'VOXIFY // Polyglot AI',
    'status.offline': 'Airplane Mode · 100% Offline',
    'status.online_ready': 'Online · Sync ready',
    'status.online_blocked': 'Online blocked (Offline-First active)',
    'theme.neon': 'Neon',
    'theme.high_contrast': 'High Contrast',
    'theme.daylight': 'Daylight',
    'fsrs.stage.passive': 'Stage 1: Passive (Recognition)',
    'fsrs.stage.context': 'Stage 2: Context (Cloze)',
    'fsrs.stage.active': 'Stage 3: Active (Free Recall)',
    'fsrs.rating.1': 'Again',
    'fsrs.rating.2': 'Hard',
    'fsrs.rating.3': 'Good',
    'fsrs.rating.4': 'Easy',
    'capture.title': '+ Word Catch',
    'capture.saved': 'Saved "{term}" to Field-Capture.',
    'capture.duplicate': '"{term}" already exists in your library.',
    'online.sync_title': 'Learn Online',
    'online.quarantine': 'Quarantine ({score}/100)',
    'online.verified': 'Verified & ready ({score}/100)',
    'online.rejected': 'Rejected ({score}/100)',
    'storage.recovered': 'State automatically restored from last_known_good.',
    'grammar.stress_rule': 'Stress: {type} ({highlighted})',
    'studio.deck_created': 'Deck "{name}" created.',
    'studio.import_ok': 'Imported {count} cards successfully.',
    'backup.restored': 'Backup restored successfully (FNV-1a verified).',
    'native.exit_hint': 'Press Back again to exit.'
  },
  es: {
    'app.title': 'VOXIFY // Polyglot AI',
    'status.offline': 'Modo Avión · 100% Offline',
    'status.online_ready': 'En línea · Listo para sincronizar',
    'status.online_blocked': 'Red bloqueada (Modo Offline-First activo)',
    'theme.neon': 'Neón',
    'theme.high_contrast': 'Alto Contraste',
    'theme.daylight': 'Luz de Día',
    'fsrs.stage.passive': 'Nivel 1: Pasivo (Reconocer)',
    'fsrs.stage.context': 'Nivel 2: Contexto (Oración)',
    'fsrs.stage.active': 'Nivel 3: Activo (Producción)',
    'fsrs.rating.1': 'Otra vez',
    'fsrs.rating.2': 'Difícil',
    'fsrs.rating.3': 'Bien',
    'fsrs.rating.4': 'Fácil',
    'capture.title': '+ Captura',
    'capture.saved': '«{term}» guardado en Captura rápida.',
    'capture.duplicate': '«{term}» ya existe en tu vocabulario.',
    'online.sync_title': 'Aprender en línea',
    'online.quarantine': 'Cuarentena ({score}/100)',
    'online.verified': 'Verificado y listo ({score}/100)',
    'online.rejected': 'Rechazado ({score}/100)',
    'storage.recovered': 'Estado recuperado automáticamente desde last_known_good.',
    'grammar.stress_rule': 'Acentuación: {type} ({highlighted})',
    'studio.deck_created': 'Mazo «{name}» creado.',
    'studio.import_ok': '{count} tarjetas importadas correctamente.',
    'backup.restored': 'Copia restaurada con éxito (FNV-1a verificado).',
    'native.exit_hint': 'Pulsa Atrás otra vez para salir.'
  }
});

export class I18n {
  constructor(locale = 'de', extraBundles = {}) {
    this.bundles = {
      de: { ...I18N_MESSAGES.de, ...(extraBundles.de || {}) },
      en: { ...I18N_MESSAGES.en, ...(extraBundles.en || {}) },
      es: { ...I18N_MESSAGES.es, ...(extraBundles.es || {}) }
    };
    this.locale = this.bundles[locale] ? locale : 'de';
    this.listeners = new Set();
  }

  setLocale(locale) {
    if (!this.bundles[locale]) {
      throw new Error(`Unsupported locale: ${locale}`);
    }
    this.locale = locale;
    for (const cb of this.listeners) cb(locale);
    return locale;
  }

  t(key, params = {}) {
    const raw =
      this.bundles[this.locale]?.[key] ??
      this.bundles.de?.[key] ??
      this.bundles.en?.[key] ??
      key;
    return String(raw).replace(/\{(\w+)\}/g, (_, name) =>
      params[name] !== undefined && params[name] !== null ? String(params[name]) : `{${name}}`
    );
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/* ============================================================================
 * 6. Fuzzy-Matcher (Damerau-Levenshtein + Diakritika/Artikel/Varianten)
 * ========================================================================== */

const LEADING_ARTICLES_RE = /^(der|die|das|den|dem|des|ein|eine|einen|einem|einer|el|la|los|las|un|una|unos|unas|the|a|an)\s+/i;

export function stripDiacritics(text) {
  return String(text ?? '')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function normalizeText(text, { keepDiacritics = false, stripArticle = false } = {}) {
  let s = String(text ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[¡!¿?.,;:„“”"'«»—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (stripArticle) {
    s = s.replace(LEADING_ARTICLES_RE, '').trim();
  }
  if (!keepDiacritics) {
    s = stripDiacritics(s);
  }
  return s;
}

export function damerauLevenshtein(a, b) {
  const s = String(a ?? '');
  const t = String(b ?? '');
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

export function extractVariants(expected) {
  if (Array.isArray(expected)) {
    return expected.flatMap((item) => extractVariants(item));
  }
  return String(expected ?? '')
    .split(/[\/;|]/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export function fuzzyMatch(input, expected, options = {}) {
  const {
    maxTolerance = null,
    requireArticle = false,
    strictAccents = false
  } = options;

  const rawInput = String(input ?? '').trim();
  const variants = extractVariants(expected);
  if (!rawInput || variants.length === 0) {
    return {
      match: false,
      exact: false,
      accentWarning: false,
      articleMissing: false,
      distance: Infinity,
      score: 0,
      matchedVariant: variants[0] || ''
    };
  }

  let best = null;
  const inExact = normalizeText(rawInput, { keepDiacritics: true, stripArticle: false });
  const inFolded = normalizeText(rawInput, { keepDiacritics: false, stripArticle: false });
  const inNoArt = normalizeText(rawInput, { keepDiacritics: false, stripArticle: true });

  for (const variant of variants) {
    const expExact = normalizeText(variant, { keepDiacritics: true, stripArticle: false });
    const expFolded = normalizeText(variant, { keepDiacritics: false, stripArticle: false });
    const expNoArt = normalizeText(variant, { keepDiacritics: false, stripArticle: true });
    const expectedHasArticle = expFolded !== expNoArt;
    const inputHasArticle = inFolded !== inNoArt;

    const exact = inExact === expExact;
    const foldedExact = inFolded === expFolded;
    const accentWarning = !exact && foldedExact;

    const compareIn = (!requireArticle && expectedHasArticle && !inputHasArticle) ? inNoArt : inFolded;
    const compareExp = (!requireArticle && expectedHasArticle && !inputHasArticle) ? expNoArt : expFolded;

    const distance = strictAccents
      ? damerauLevenshtein(inExact, expExact)
      : damerauLevenshtein(compareIn, compareExp);

    const maxLen = Math.max(compareIn.length, compareExp.length, 1);
    const allowed = maxTolerance !== null
      ? maxTolerance
      : (maxLen <= 3 ? 0 : maxLen <= 6 ? 1 : maxLen <= 12 ? 2 : 3);

    const articleMissing = expectedHasArticle && !inputHasArticle && damerauLevenshtein(inNoArt, expNoArt) <= allowed;
    const effectiveMatch = requireArticle
      ? (!articleMissing && distance <= allowed)
      : (distance <= allowed);

    let score = Math.max(0, 1 - distance / maxLen);
    if (accentWarning) score = Math.min(score, 0.92);
    if (articleMissing) score = Math.min(score, requireArticle ? 0.55 : 0.85);

    const candidate = {
      match: effectiveMatch,
      exact,
      accentWarning,
      articleMissing,
      distance,
      score: Number(score.toFixed(3)),
      matchedVariant: variant
    };

    if (!best || candidate.score > best.score || (candidate.score === best.score && candidate.distance < best.distance)) {
      best = candidate;
    }
  }

  return best;
}

/* ============================================================================
 * 7. ConnectivityGuard (Offline-First Gate)
 * ========================================================================== */

export class ConnectivityGuard {
  constructor(options = {}) {
    this.userOptIn = Boolean(options.userOptIn ?? false);
    this.minIntervalMs = options.minIntervalMs ?? 1500;
    this.lastRequestAt = 0;
    this.listeners = new Set();
    this._onlineOverride = typeof options.isOnline === 'boolean' ? options.isOnline : null;
    this._probeFn = typeof options.probeFn === 'function' ? options.probeFn : null;

    if (typeof globalThis !== 'undefined' && typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('online', () => this._emit());
      globalThis.addEventListener('offline', () => this._emit());
    }
  }

  isNetworkOnline() {
    if (this._onlineOverride !== null) return this._onlineOverride;
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return navigator.onLine;
    }
    return false;
  }

  setSimulatedOnline(flag) {
    this._onlineOverride = flag === null ? null : Boolean(flag);
    this._emit();
  }

  setUserOptIn(enabled) {
    this.userOptIn = Boolean(enabled);
    this._emit();
  }

  canGoOnline({ now = Date.now(), respectCooldown = true } = {}) {
    if (!this.userOptIn) {
      return { allowed: false, reason: 'user_opt_in_disabled' };
    }
    if (!this.isNetworkOnline()) {
      return { allowed: false, reason: 'device_offline' };
    }
    if (respectCooldown && now - this.lastRequestAt < this.minIntervalMs) {
      return {
        allowed: false,
        reason: 'rate_limited',
        retryAfterMs: this.minIntervalMs - (now - this.lastRequestAt)
      };
    }
    return { allowed: true, reason: 'ok' };
  }

  async guardRequest(fn, options = {}) {
    const check = this.canGoOnline(options);
    if (!check.allowed) {
      return { ok: false, blocked: true, reason: check.reason, retryAfterMs: check.retryAfterMs || 0 };
    }
    if (this._probeFn) {
      const alive = await this._probeFn();
      if (!alive) {
        return { ok: false, blocked: true, reason: 'probe_failed' };
      }
    }
    this.lastRequestAt = Date.now();
    try {
      const data = await fn();
      return { ok: true, blocked: false, data };
    } catch (err) {
      return { ok: false, blocked: false, reason: 'request_error', error: String(err) };
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    const state = {
      online: this.isNetworkOnline(),
      userOptIn: this.userOptIn,
      allowed: this.canGoOnline({ respectCooldown: false }).allowed
    };
    for (const cb of this.listeners) cb(state);
  }
}

/* ============================================================================
 * 8. Field-Capture (+ Wortfang)
 * ========================================================================== */

export class FieldCapture {
  constructor(initialItems = [], options = {}) {
    this.items = Array.isArray(initialItems) ? initialItems.map((x) => ({ ...x })) : [];
    this.maxItems = options.maxItems || 1000;
    this.onChange = typeof options.onChange === 'function' ? options.onChange : null;
  }

  _dedupeKey(term, lang) {
    return `${String(lang || 'es').toLowerCase()}::${normalizeText(term, { keepDiacritics: false, stripArticle: true })}`;
  }

  capture(entry, existingLookup = null) {
    const term = String(entry?.term ?? '').trim();
    const lang = String(entry?.lang ?? 'es').toLowerCase();
    if (!term || !['de', 'en', 'es'].includes(lang)) {
      return { ok: false, reason: 'invalid_entry' };
    }
    const key = this._dedupeKey(term, lang);
    const dupLocal = this.items.find((it) => it.status !== 'archived' && this._dedupeKey(it.term, it.lang) === key);
    if (dupLocal) {
      return { ok: false, reason: 'duplicate_in_capture', existing: dupLocal };
    }
    if (typeof existingLookup === 'function' && existingLookup(term, lang)) {
      return { ok: false, reason: 'duplicate_in_dictionary' };
    }

    const item = {
      id: `fc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      term,
      lang,
      translation: String(entry?.translation ?? '').trim(),
      context: String(entry?.context ?? '').trim(),
      note: String(entry?.note ?? '').trim(),
      accent: entry?.accent || (lang === 'es' ? 'es-CO' : lang === 'en' ? 'en-US' : 'de-DE'),
      tags: Array.isArray(entry?.tags) ? [...new Set(entry.tags.map((t) => String(t).trim()).filter(Boolean))] : [],
      status: 'inbox',
      createdAt: Date.now(),
      promotedAt: null
    };

    this.items.unshift(item);
    if (this.items.length > this.maxItems) {
      this.items.pop();
    }
    if (this.onChange) this.onChange(this.items);
    return { ok: true, item };
  }

  promote(id, targetLangs = {}) {
    const item = this.items.find((x) => x.id === id);
    if (!item) return { ok: false, reason: 'not_found' };
    item.status = 'promoted';
    item.promotedAt = Date.now();

    const vocabCard = {
      id: `custom_${item.id}`,
      source: 'field_capture',
      p: targetLangs.p || 'chunk',
      t: 1,
      de: item.lang === 'de' ? item.term : (targetLangs.de || item.translation || ''),
      en: item.lang === 'en' ? item.term : (targetLangs.en || ''),
      es: item.lang === 'es' ? item.term : (targetLangs.es || ''),
      ex: item.context || '',
      exLang: item.lang,
      accent: item.accent,
      tags: item.tags,
      note: item.note
    };
    if (this.onChange) this.onChange(this.items);
    return { ok: true, item, vocabCard };
  }

  archive(id) {
    const item = this.items.find((x) => x.id === id);
    if (!item) return false;
    item.status = 'archived';
    if (this.onChange) this.onChange(this.items);
    return true;
  }

  list(filter = {}) {
    return this.items.filter((it) => {
      if (filter.status && it.status !== filter.status) return false;
      if (filter.lang && it.lang !== filter.lang) return false;
      if (filter.query) {
        const q = normalizeText(filter.query);
        const hay = normalizeText(`${it.term} ${it.translation} ${it.context} ${it.note} ${it.tags.join(' ')}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  serialize() {
    return this.items.map((x) => ({ ...x }));
  }
}

/* ============================================================================
 * 9. Core Facade (VelozCore)
 * ========================================================================== */

export function createDefaultState() {
  return {
    version: CORE_VERSION,
    locale: 'de',
    theme: 'neon',
    onlineOptIn: false,
    fsrs: { cards: {}, heatmap: null },
    fieldCapture: [],
    customDecks: [],
    apiSettings: {
      provider: 'demo',
      geminiKey: '',
      geminiModel: 'gemini-2.5-flash',
      customEndpoint: ''
    },
    onlineLearn: { learned_online: [], promoted: [], rejectedCount: 0, protocol: [] }
  };
}

export class VelozCore {
  constructor(options = {}) {
    this.errorBoundary = new GlobalErrorBoundary(options.errorBoundary);
    this.storage = new DualSlotStorage({
      namespace: options.namespace || 'voxify_v5',
      backend: options.backend,
      onRecovery: (ev) => {
        this.errorBoundary.capture(new Error(`Storage recovery: ${ev.action}`), {
          severity: 'warn',
          recovery: ev
        });
      }
    });

    let loaded = this.storage.load(createDefaultState);
    if (loaded.source === 'default' && !options.namespace) {
      const legacy = new DualSlotStorage({ namespace: 'veloz_v5', backend: options.backend });
      const legacyLoaded = legacy.load(() => null);
      if (legacyLoaded.source !== 'default' && legacyLoaded.data) {
        loaded = legacyLoaded;
        this.storage.save(legacyLoaded.data);
      }
    }
    this.state = { ...createDefaultState(), ...loaded.data };
    this.bootInfo = { source: loaded.source, recovered: loaded.recovered };

    this.i18n = new I18n(this.state.locale, options.i18nBundles);
    this.theme = new ThemeManager(this.state.theme, options.document);
    this.connectivity = new ConnectivityGuard({
      userOptIn: this.state.onlineOptIn,
      isOnline: options.isOnline,
      probeFn: options.probeFn,
      minIntervalMs: options.minIntervalMs
    });
    this.fieldCapture = new FieldCapture(this.state.fieldCapture, {
      onChange: (items) => {
        this.state.fieldCapture = items;
        this.persist();
      }
    });
  }

  persist() {
    this.state.locale = this.i18n.locale;
    this.state.theme = this.theme.current;
    this.state.onlineOptIn = this.connectivity.userOptIn;
    this.state.fieldCapture = this.fieldCapture.serialize();
    return this.storage.save(this.state);
  }
}

export { VelozCore as VoxifyCore };
