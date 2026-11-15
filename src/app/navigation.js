export const NAV_ITEMS = [
  { to: '/', key: 'nav.home', icon: 'home', group: 'teach', end: true },
  { to: '/open', key: 'nav.open', icon: 'filePlus', group: 'teach' },
  { to: '/recent', key: 'nav.recent', icon: 'clock', group: 'teach' },
  { to: '/workspace', key: 'nav.workspace', icon: 'pen', group: 'teach' },
  { to: '/settings', key: 'nav.settings', icon: 'settings', group: 'system' },
  { to: '/diagnostics', key: 'nav.diagnostics', icon: 'monitor', group: 'system' },
];

export const NAV_GROUPS = [
  { id: 'teach', labelKey: 'nav.section.teach' },
  { id: 'system', labelKey: 'nav.section.system' },
];
