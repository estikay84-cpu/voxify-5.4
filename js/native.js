/**
 * VOXIFY // Polyglot AI v5.3 — Etappe 4: js/native.js
 * Capacitor Native Bridge & Mobile PWA Hardening:
 *  - Android Hardware Back-Button Handler (Tab-Navigation + Double-Tap-to-Exit)
 *  - Theme-synchronisierte StatusBar (neon / high-contrast / daylight)
 *  - Capacitor SplashScreen Auto-Hide nach erfolgreichem Boot
 *  - Screen Wake Lock API (hält Display bei Audio-/Shadowing-Sessions wach)
 *  - Persistent Storage Request (schützt Offline-Cache & Dual-Slot-Speicher)
 */

const STATUSBAR_THEMES = Object.freeze({
  neon:            { color: '#090d1a', style: 'DARK' },
  'high-contrast': { color: '#000000', style: 'DARK' },
  daylight:        { color: '#f8fafc', style: 'LIGHT' }
});

export class VoxifyNativeBridge {
  constructor(options = {}) {
    this.win = options.window || (typeof window !== 'undefined' ? window : null);
    this.nav = options.navigator || (typeof navigator !== 'undefined' ? navigator : null);
    this.doc = options.document || (typeof document !== 'undefined' ? document : null);
    this.cap = options.capacitor || (typeof globalThis !== 'undefined' ? globalThis.Capacitor : null);
    this.onNotify = typeof options.onNotify === 'function' ? options.onNotify : null;
    this.wakeLockSentinel = null;
    this.storagePersisted = null;
    this.lastBackPressAt = 0;
    this._backListenerRegistered = false;
  }

  isNative() {
    try {
      if (this.cap && typeof this.cap.isNativePlatform === 'function') return Boolean(this.cap.isNativePlatform());
      return Boolean(this.cap?.isNative);
    } catch {
      return false;
    }
  }

  getPlatform() {
    try {
      if (this.cap && typeof this.cap.getPlatform === 'function') return this.cap.getPlatform();
    } catch { /* ignore */ }
    return 'web';
  }

  async syncStatusBar(themeId = 'neon') {
    const cfg = STATUSBAR_THEMES[themeId] || STATUSBAR_THEMES.neon;
    if (this.doc) {
      const meta = this.doc.querySelector?.('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', cfg.color);
    }
    const StatusBar = this.cap?.Plugins?.StatusBar;
    if (!StatusBar) return { applied: false, platform: 'web', color: cfg.color };
    try {
      if (typeof StatusBar.setBackgroundColor === 'function') {
        await StatusBar.setBackgroundColor({ color: cfg.color });
      }
      if (typeof StatusBar.setStyle === 'function') {
        await StatusBar.setStyle({ style: cfg.style });
      }
      return { applied: true, platform: this.getPlatform(), ...cfg };
    } catch (err) {
      return { applied: false, error: String(err) };
    }
  }

  async hideSplashScreen() {
    const Splash = this.cap?.Plugins?.SplashScreen;
    if (!Splash || typeof Splash.hide !== 'function') return false;
    try {
      await Splash.hide();
      return true;
    } catch {
      return false;
    }
  }

  registerBackButton({ getActiveTab, navigateToTab, exitMessage = 'Noch einmal Zurück drücken zum Beenden.' } = {}) {
    if (this._backListenerRegistered) return false;
    const CapApp = this.cap?.Plugins?.App;
    if (!CapApp || typeof CapApp.addListener !== 'function') return false;

    CapApp.addListener('backButton', () => {
      const current = typeof getActiveTab === 'function' ? getActiveTab() : 'study';
      if (current && current !== 'study' && typeof navigateToTab === 'function') {
        navigateToTab('study');
        return;
      }
      const now = Date.now();
      if (now - this.lastBackPressAt < 2000) {
        if (typeof CapApp.exitApp === 'function') CapApp.exitApp();
      } else {
        this.lastBackPressAt = now;
        if (this.onNotify) this.onNotify(exitMessage);
      }
    });
    this._backListenerRegistered = true;
    return true;
  }

  async requestPersistentStorage() {
    try {
      if (this.nav?.storage?.persisted && this.nav?.storage?.persist) {
        const already = await this.nav.storage.persisted();
        if (already) {
          this.storagePersisted = true;
          return { supported: true, persisted: true };
        }
        const granted = await this.nav.storage.persist();
        this.storagePersisted = Boolean(granted);
        return { supported: true, persisted: this.storagePersisted };
      }
    } catch { /* ignore */ }
    this.storagePersisted = false;
    return { supported: false, persisted: false };
  }

  async acquireWakeLock() {
    try {
      if (this.nav?.wakeLock && typeof this.nav.wakeLock.request === 'function') {
        this.wakeLockSentinel = await this.nav.wakeLock.request('screen');
        return { active: true };
      }
    } catch (err) {
      return { active: false, reason: String(err) };
    }
    return { active: false, reason: 'unsupported' };
  }

  async releaseWakeLock() {
    if (!this.wakeLockSentinel) return false;
    try {
      await this.wakeLockSentinel.release();
      this.wakeLockSentinel = null;
      return true;
    } catch {
      this.wakeLockSentinel = null;
      return false;
    }
  }

  async getStorageEstimate() {
    try {
      if (this.nav?.storage?.estimate) {
        const est = await this.nav.storage.estimate();
        return {
          usageMB: Number(((est.usage || 0) / (1024 * 1024)).toFixed(2)),
          quotaMB: Number(((est.quota || 0) / (1024 * 1024)).toFixed(1)),
          persisted: this.storagePersisted
        };
      }
    } catch { /* ignore */ }
    return { usageMB: 0, quotaMB: 0, persisted: this.storagePersisted };
  }

  getDiagnostics() {
    return {
      isNative: this.isNative(),
      platform: this.getPlatform(),
      wakeLockActive: Boolean(this.wakeLockSentinel),
      storagePersisted: this.storagePersisted,
      backHandlerReady: this._backListenerRegistered
    };
  }
}
