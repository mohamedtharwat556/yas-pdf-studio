import { dictionary, DEFAULT_LANGUAGE } from './dictionary';

export function localeFor(lang) {
  // Latin digits keep measurements readable on projected Arabic interfaces.
  return lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
}

export function translate(lang, key, vars) {
  const table = dictionary[lang] || dictionary[DEFAULT_LANGUAGE];
  let text = table?.[key];
  if (text === undefined) text = dictionary[DEFAULT_LANGUAGE][key];
  if (text === undefined) return key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}
