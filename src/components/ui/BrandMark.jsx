import { memo } from 'react';

function BrandMark({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M5 4h3.6l3.4 6.2L15.4 4H19l-5.6 9.4V20h-2.8v-6.6z" fill="currentColor" />
      <rect x="3.2" y="19.2" width="17.6" height="2.2" rx="1" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

export default memo(BrandMark);
