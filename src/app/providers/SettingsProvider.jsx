import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_SETTINGS, loadSettings, saveSetting } from '../../services/db/settings';
import { LANGUAGES } from '../../utils/i18n/dictionary';
import { localeFor, translate } from '../../utils/i18n/translate';
import { applyDocumentChrome } from '../../utils/dom';

const SettingsContext = createContext({
  settings: DEFAULT_SETTINGS,
  ready: false,
  update: async () => {},
  t: (key) => key,
  lang: DEFAULT_SETTINGS.language,
  dir: 'ltr',
  locale: 'en-GB',
});

export default function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    loadSettings().then((loaded) => {
      if (!active) return;
      setSettings(loaded);
      setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const lang = settings.language in LANGUAGES ? settings.language : DEFAULT_SETTINGS.language;
  const dir = LANGUAGES[lang].dir;
  const locale = localeFor(lang);

  useEffect(() => {
    applyDocumentChrome({ lang, dir, touch: settings.touchTarget, textScale: settings.textScale, contrast: settings.highContrast });
  }, [lang, dir, settings.touchTarget, settings.textScale, settings.highContrast]);

  const update = useCallback(async (key, value) => {
    setSettings((current) => ({ ...current, [key]: value }));
    try {
      await saveSetting(key, value);
    } catch {
      /* a rejected write keeps the in-memory value; the next successful save wins */
    }
  }, []);

  const value = useMemo(
    () => ({
      settings,
      ready,
      update,
      lang,
      dir,
      locale,
      t: (key, vars) => translate(lang, key, vars),
      tn: (value2) => new Intl.NumberFormat(locale).format(value2),
    }),
    [settings, ready, update, lang, dir, locale]
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useApp() {
  return useContext(SettingsContext);
}
