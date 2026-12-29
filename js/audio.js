/**
 * VOXIFY // Polyglot AI v5.4 — Etappe 3: js/audio.js
 * VelozAudio v6 — Offline-First 3-Tier Audio & Haptics Engine:
 *  - Tier 1: Lokales Studio-Audio-Pack (Opus 20kbps / MP3 aus build_audio_pack.py via audio/manifest.json)
 *            inkl. exakt kompatiblem 14-Zeichen-SHA-1-Hash (auch ohne HTTPS / file://)
 *  - Tier 2: Capacitor Native TTS (@capacitor-community/text-to-speech) & Haptics (@capacitor/haptics)
 *  - Tier 3: Web Speech API Fallback mit intelligenter Akzent- & Geschlechtswahl (es-CO, es-ES, de-DE, en-US, en-GB)
 *  - Prozedurale Web-Audio-SFX (0 KB Assets, 100% offline)
 */

export const SUPPORTED_ACCENTS = Object.freeze({
  'es-CO': { lang: 'es', label: 'Kolumbien (es-CO)', flag: '🇨🇴', voices: { f: 'Salomé', m: 'Gonzalo' } },
  'es-ES': { lang: 'es', label: 'Spanien (es-ES)', flag: '🇪🇸', voices: { f: 'Elvira', m: 'Álvaro' } },
  'de-DE': { lang: 'de', label: 'Hochdeutsch (de-DE)', flag: '🇩🇪', voices: { f: 'Katja', m: 'Conrad' } },
  'en-US': { lang: 'en', label: 'US-Englisch (en-US)', flag: '🇺🇸', voices: { f: 'Jenny', m: 'Guy' } },
  'en-GB': { lang: 'en', label: 'UK-Englisch (en-GB)', flag: '🇬🇧', voices: { f: 'Sonia', m: 'Ryan' } }
});

// 1:1 synchronisiert mit build_audio_pack.py
export const SLANG_TTS_OVERRIDES = Object.freeze({
  de: {
    wyld: 'wild', cringe: 'krindsch', rizz: 'riss', AFK: 'A F K',
    RNG: 'R N G', OP: 'O P', GOAT: 'Gout', POV: 'P O V', NPC: 'N P C',
    FOMO: 'Fomo', JOMO: 'Jomo', YOLO: 'Yolo', 'TL;DR': 'T L D R', IYKYK: 'I Y K Y K',
    SMH: 'S M H', TBH: 'T B H', IRL: 'I R L', HODL: 'Hodel', FUD: 'Fadd'
  },
  en: { 'TL;DR': 'T L D R', IYKYK: 'if you know you know', SMH: 'S M H', AFK: 'A F K', NPC: 'N P C' },
  es: { 'TL;DR': 'T L D R', AFK: 'A F K', NPC: 'N P C', POV: 'P O V', GOAT: 'Gout', EPS: 'E P S', TRM: 'T R M', COP: 'pesos colombianos', quiubo: 'kiubo', sumercé: 'su mercé' }
});

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizeTts(text, lang = 'es') {
  let s = String(text ?? '')
    .replace(/\([^)]*\)/g, '')
    .split('/')[0]
    .trim()
    .replace(/\s+/g, ' ');
  const overrides = SLANG_TTS_OVERRIDES[lang] || {};
  for (const [k, v] of Object.entries(overrides)) {
    const re = new RegExp(`\\b${escapeRegExp(k)}\\b`, 'gi');
    s = s.replace(re, v);
  }
  return s.trim();
}

/**
 * Deterministisches, synchrones Pure-JS SHA-1 (RFC 3174) — 100% kompatibel zu Python hashlib.sha1,
 * funktioniert auch im Browser ohne Secure Context (HTTP / file:// / Capacitor WebView).
 */
export function sha1Hex(input) {
  const bytes = new TextEncoder().encode(String(input ?? ''));
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;

  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);
  const rotl = (v, n) => ((v << n) | (v >>> (32 - n))) >>> 0;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) {
        f = (b & c) | ((~b) & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4]
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Exaktes Gegenstück zu build_audio_pack.py: audio_hash(text, accent, gender)
 */
export function computeAudioHash(text, accent = 'es-CO', gender = 'f') {
  const key = `${accent}|${gender}|${String(text ?? '').trim().toLowerCase()}`;
  return sha1Hex(key).slice(0, 14);
}

/* ============================================================================
 * VelozAudio v6 Engine
 * ========================================================================== */

export class VelozAudio {
  constructor(options = {}) {
    this.accents = {
      es: options.esAccent || 'es-CO',
      en: options.enAccent || 'en-US',
      de: options.deAccent || 'de-DE'
    };
    this.gender = options.gender === 'm' ? 'm' : 'f';
    this.rate = options.rate ?? 1.0;
    this.sfxEnabled = options.sfxEnabled ?? true;
    this.hapticsEnabled = options.hapticsEnabled ?? true;
    this.manifestUrl = options.manifestUrl || './audio/manifest.json';
    this.packManifest = null;
    this.packLoaded = false;
    this.activeAudio = null;
    this._audioCtx = null;
    this._voices = [];
    this.lastPlaybackTier = null;

    this._initWebVoices();
  }

  _initWebVoices() {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    const load = () => {
      try {
        this._voices = window.speechSynthesis.getVoices() || [];
      } catch {
        this._voices = [];
      }
    };
    load();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', load);
    }
  }

  async initOfflinePack(fetchFn = typeof fetch === 'function' ? fetch.bind(globalThis) : null) {
    if (!fetchFn) return { loaded: false, count: 0 };
    try {
      const res = await fetchFn(this.manifestUrl, { cache: 'force-cache' });
      if (!res.ok) return { loaded: false, count: 0 };
      const data = await res.json();
      if (data && typeof data === 'object' && data.files && typeof data.files === 'object') {
        this.packManifest = data;
        this.packLoaded = true;
        return { loaded: true, format: data.format || 'opus', count: Object.keys(data.files).length };
      }
    } catch {
      // Optionales Studio-Pack nicht installiert -> sauberer Fallback auf Tier 2/3
    }
    return { loaded: false, count: 0 };
  }

  setAccent(lang, accent) {
    if (SUPPORTED_ACCENTS[accent] && SUPPORTED_ACCENTS[accent].lang === lang) {
      this.accents[lang] = accent;
      return true;
    }
    return false;
  }

  setGender(gender) {
    this.gender = gender === 'm' ? 'm' : 'f';
  }

  setRate(rate) {
    this.rate = Math.min(1.5, Math.max(0.6, Number(rate) || 1.0));
  }

  resolveAccent(lang, explicitAccent = null) {
    if (explicitAccent && SUPPORTED_ACCENTS[explicitAccent]) return explicitAccent;
    return this.accents[lang] || (lang === 'es' ? 'es-CO' : lang === 'en' ? 'en-US' : 'de-DE');
  }

  resolvePackPath(text, lang = 'es', explicitAccent = null) {
    if (!this.packManifest?.files) return null;
    const accent = this.resolveAccent(lang, explicitAccent);
    const cleaned = sanitizeTts(text, lang);
    const h = computeAudioHash(cleaned, accent, this.gender);
    if (this.packManifest.files[h]) return `./${this.packManifest.files[h]}`;
    // Fallback auf anderes Geschlecht im gleichen Akzent
    const altGender = this.gender === 'f' ? 'm' : 'f';
    const hAlt = computeAudioHash(cleaned, accent, altGender);
    if (this.packManifest.files[hAlt]) return `./${this.packManifest.files[hAlt]}`;
    return null;
  }

  stop() {
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
      } catch { /* ignore */ }
      this.activeAudio = null;
    }
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch { /* ignore */ }
    try {
      const capTts = globalThis?.Capacitor?.Plugins?.TextToSpeech;
      if (capTts?.stop) capTts.stop();
    } catch { /* ignore */ }
  }

  async speak(text, { lang = 'es', accent = null, rate = this.rate } = {}) {
    const cleaned = sanitizeTts(text, lang);
    if (!cleaned) return { ok: false, tier: 'none', reason: 'empty_text' };

    this.stop();
    const resolvedAccent = this.resolveAccent(lang, accent);

    // TIER 1: Lokales Studio-Audio-Pack (Opus / MP3)
    const packUrl = this.resolvePackPath(cleaned, lang, resolvedAccent);
    if (packUrl && typeof Audio !== 'undefined') {
      try {
        await this._playHtmlAudio(packUrl, rate);
        this.lastPlaybackTier = 'studio_pack';
        return { ok: true, tier: 'studio_pack', accent: resolvedAccent, url: packUrl };
      } catch {
        // Weiter zu Tier 2
      }
    }

    // TIER 2: Capacitor Native Offline TTS (Android / iOS APK)
    const capTts = globalThis?.Capacitor?.Plugins?.TextToSpeech;
    if (capTts && typeof capTts.speak === 'function') {
      try {
        await capTts.speak({
          text: cleaned,
          lang: resolvedAccent,
          rate,
          pitch: this.gender === 'm' ? 0.92 : 1.04,
          volume: 1.0,
          category: 'ambient'
        });
        this.lastPlaybackTier = 'capacitor_native';
        return { ok: true, tier: 'capacitor_native', accent: resolvedAccent };
      } catch {
        // Weiter zu Tier 3
      }
    }

    // TIER 3: Browser Web Speech API Fallback
    if (typeof window !== 'undefined' && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') {
      return new Promise((resolve) => {
        try {
          const utt = new SpeechSynthesisUtterance(cleaned);
          utt.lang = resolvedAccent;
          utt.rate = rate;
          utt.pitch = this.gender === 'm' ? 0.92 : 1.04;
          const voice = this._pickWebVoice(resolvedAccent, this.gender);
          if (voice) utt.voice = voice;
          utt.onend = () => {
            this.lastPlaybackTier = 'web_speech';
            resolve({ ok: true, tier: 'web_speech', accent: resolvedAccent, voice: voice?.name || 'default' });
          };
          utt.onerror = (ev) => {
            resolve({ ok: false, tier: 'web_speech', reason: ev?.error || 'speech_error' });
          };
          window.speechSynthesis.speak(utt);
        } catch (err) {
          resolve({ ok: false, tier: 'web_speech', reason: String(err) });
        }
      });
    }

    return { ok: false, tier: 'unavailable', reason: 'no_tts_backend' };
  }

  _playHtmlAudio(url, rate) {
    return new Promise((resolve, reject) => {
      const audio = new Audio(url);
      audio.playbackRate = rate;
      this.activeAudio = audio;
      audio.onended = () => {
        if (this.activeAudio === audio) this.activeAudio = null;
        resolve();
      };
      audio.onerror = (e) => reject(e);
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(reject);
    });
  }

  _pickWebVoice(accent, gender) {
    const voices = this._voices.length > 0
      ? this._voices
      : (typeof window !== 'undefined' && window.speechSynthesis ? window.speechSynthesis.getVoices() : []);
    if (!voices || voices.length === 0) return null;

    const accLow = accent.toLowerCase();
    const langPrefix = accLow.split('-')[0];
    const maleHints = /(male|guy|ryan|conrad|gonzalo|alvaro|álvaro|jorge|diego|carlos|stefan|markus|daniel)/i;
    const femaleHints = /(female|jenny|sonia|katja|salome|salomé|elvira|paulina|monica|mónica|anna|hedda|samantha)/i;
    const genderRe = gender === 'm' ? maleHints : femaleHints;

    const exact = voices.filter((v) => v.lang && v.lang.toLowerCase() === accLow);
    const exactGender = exact.find((v) => genderRe.test(v.name));
    if (exactGender) return exactGender;
    if (exact.length > 0) return exact[0];

    const sameLang = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith(langPrefix));
    const sameLangGender = sameLang.find((v) => genderRe.test(v.name));
    if (sameLangGender) return sameLangGender;
    return sameLang[0] || null;
  }

  /* ==========================================================================
   * Prozedurale Web-Audio-SFX & Capacitor Haptics
   * ======================================================================== */

  async haptic(type = 'light') {
    if (!this.hapticsEnabled) return;
    try {
      const capHaptics = globalThis?.Capacitor?.Plugins?.Haptics;
      if (capHaptics) {
        if (type === 'success' || type === 'error') {
          await capHaptics.notification({ type: type === 'success' ? 'SUCCESS' : 'ERROR' });
        } else {
          await capHaptics.impact({ style: type === 'heavy' ? 'HEAVY' : 'LIGHT' });
        }
        return;
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(type === 'error' ? [35, 30, 35] : type === 'success' ? [18, 20, 28] : 14);
      }
    } catch { /* ignore */ }
  }

  playSfx(kind = 'correct') {
    if (!this.sfxEnabled || typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this._audioCtx) this._audioCtx = new AudioCtx();
      const ctx = this._audioCtx;
      if (ctx.state === 'suspended') ctx.resume();

      const now = ctx.currentTime;
      const playTone = (freq, start, dur, type = 'sine', gainVal = 0.08) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + start);
        gain.gain.setValueAtTime(0.0001, now + start);
        gain.gain.exponentialRampToValueAtTime(gainVal, now + start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.02);
      };

      if (kind === 'correct') {
        playTone(587.33, 0, 0.11, 'triangle', 0.09);
        playTone(880.0, 0.08, 0.16, 'triangle', 0.09);
        this.haptic('success');
      } else if (kind === 'wrong') {
        playTone(220, 0, 0.14, 'sawtooth', 0.06);
        playTone(174.61, 0.11, 0.18, 'sawtooth', 0.06);
        this.haptic('error');
      } else if (kind === 'harden' || kind === 'levelup') {
        playTone(523.25, 0, 0.1, 'triangle', 0.09);
        playTone(659.25, 0.08, 0.1, 'triangle', 0.09);
        playTone(783.99, 0.16, 0.12, 'triangle', 0.09);
        playTone(1046.5, 0.25, 0.22, 'triangle', 0.1);
        this.haptic('heavy');
      } else {
        playTone(440, 0, 0.06, 'sine', 0.05);
        this.haptic('light');
      }
    } catch { /* ignore audio context errors */ }
  }

  getStatus() {
    return {
      packLoaded: this.packLoaded,
      packCount: this.packManifest?.files ? Object.keys(this.packManifest.files).length : 0,
      packFormat: this.packManifest?.format || null,
      accents: { ...this.accents },
      gender: this.gender,
      rate: this.rate,
      lastPlaybackTier: this.lastPlaybackTier
    };
  }
}

export { VelozAudio as VoxifyAudio };
