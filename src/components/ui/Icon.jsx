import { memo } from 'react';
import { ICONS } from './icons';

function IconBase({ name, size = 24, strokeWidth = 1.75, className, title }) {
  const shape = ICONS[name];
  if (!shape) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={title ? 'img' : 'presentation'}
      aria-hidden={title ? undefined : 'true'}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {(shape.d || []).map((path, index) => (
        <path key={`p${index}`} d={path} />
      ))}
      {(shape.c || []).map((circle, index) => (
        <circle key={`c${index}`} cx={circle.cx} cy={circle.cy} r={circle.r} />
      ))}
    </svg>
  );
}

export const Icon = memo(IconBase);
export default Icon;
