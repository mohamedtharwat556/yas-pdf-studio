import Icon from './Icon';

const ICON_BY_TONE = {
  info: 'info',
  warn: 'alert',
  error: 'alert',
  plain: 'info',
};

export default function Notice({ tone = 'plain', title, children, icon }) {
  return (
    <div className={`notice notice--${tone}`} role={tone === 'error' ? 'alert' : 'note'}>
      <span className="notice__icon">
        <Icon name={icon || ICON_BY_TONE[tone]} size={22} />
      </span>
      <span className="stack" style={{ gap: '2px', flex: '1 1 auto' }}>
        {title ? <strong>{title}</strong> : null}
        {children ? <span style={{ fontSize: '0.94rem' }}>{children}</span> : null}
      </span>
    </div>
  );
}
