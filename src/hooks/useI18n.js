import { createContext, createElement, useContext, useMemo } from 'react';
import {
  formatNumberForLanguage,
  localeForLanguage,
  translate,
} from '../utils/i18n.js';

function createI18nValue(language) {
  const lang = language === 'en' ? 'en' : 'vi';
  const locale = localeForLanguage(lang);
  return {
    lang,
    locale,
    t: (key, params) => translate(lang, key, params),
    formatNumber: (value, options) => formatNumberForLanguage(value, lang, options),
  };
}

const DEFAULT_I18N_VALUE = createI18nValue('vi');
const I18nContext = createContext(DEFAULT_I18N_VALUE);

export function I18nProvider({ language = 'vi', children }) {
  const value = useMemo(() => createI18nValue(language), [language]);
  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n() {
  return useContext(I18nContext);
}
