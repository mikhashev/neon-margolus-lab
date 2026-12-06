import type { Locale } from '../core/types.ts';
import { TRANSLATIONS, type TranslationKey } from './translations.ts';

const STORAGE_KEY = 'neon-margolus-lang';

export function isValidLocale(val: unknown): val is Locale {
  return val === 'en' || val === 'ru' || val === 'zh';
}

export function resolveInitialLocale(): Locale {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get('lang');
    if (isValidLocale(urlLang)) {
      return urlLang;
    }
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (isValidLocale(saved)) {
        return saved;
      }
    } catch {
      // ignore storage errors in restricted contexts
    }
  }
  return 'en';
}

class I18nService {
  private locale: Locale = 'en';

  public getLocale(): Locale {
    return this.locale;
  }

  public setLocale(next: Locale, persist = true): void {
    this.locale = next;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
      document.title = this.t('doc.title');
      this.applyDomTranslations();
    }
    if (persist && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
    }
  }

  public t(key: TranslationKey, vars?: Record<string, string | number>): string {
    const dict = TRANSLATIONS[this.locale] ?? TRANSLATIONS.en;
    let text: string = dict[key] ?? TRANSLATIONS.en[key] ?? key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  }

  public applyDomTranslations(): void {
    if (typeof document === 'undefined') return;

    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n as TranslationKey | undefined;
      if (key) {
        el.textContent = this.t(key);
      }
    });

    document.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => {
      const key = el.dataset.i18nHtml as TranslationKey | undefined;
      if (key) {
        el.innerHTML = this.t(key);
      }
    });

    document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
      const key = el.dataset.i18nTitle as TranslationKey | undefined;
      if (key) {
        el.title = this.t(key);
      }
    });

    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((el) => {
      const key = el.dataset.i18nPlaceholder as TranslationKey | undefined;
      if (key) {
        el.placeholder = this.t(key);
      }
    });

    document.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => {
      const key = el.dataset.i18nAria as TranslationKey | undefined;
      if (key) {
        el.setAttribute('aria-label', this.t(key));
      }
    });
  }
}

export const i18n = new I18nService();
