const FONT_SCALES = { small: 0.94, normal: 1, large: 1.12, xlarge: 1.26 };

export function applyDocumentChrome({ lang, dir, touch, textScale, contrast }) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.lang = lang;
  root.dir = dir;
  root.dataset.touch = touch;
  root.dataset.contrast = contrast ? 'high' : 'normal';
  root.style.setProperty('--font-scale', String(FONT_SCALES[textScale] ?? 1));
  syncThemeColor(contrast);
}

function syncThemeColor(contrast) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', contrast ? '#0b3a63' : '#0f4c81');
}
