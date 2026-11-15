import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import Icon from './Icon';

const Button = forwardRef(function Button(
  { variant = 'primary', size, icon, iconEnd, to, href, className = '', children, ...rest },
  ref
) {
  const classes = ['btn', `btn--${variant}`];
  if (size === 'wide') classes.push('btn--wide');
  if (size === 'block') classes.push('btn--block');
  if (!children) classes.push('btn--icon');
  const merged = `${classes.join(' ')} ${className}`.trim();

  const content = (
    <>
      {icon ? <Icon name={icon} size={22} /> : null}
      {children ? <span>{children}</span> : null}
      {iconEnd ? <Icon name={iconEnd} size={22} /> : null}
    </>
  );

  if (to) {
    return (
      <Link ref={ref} to={to} className={merged} {...rest}>
        {content}
      </Link>
    );
  }
  if (href) {
    return (
      <a ref={ref} href={href} className={merged} {...rest}>
        {content}
      </a>
    );
  }
  return (
    <button ref={ref} type={rest.type || 'button'} className={merged} {...rest}>
      {content}
    </button>
  );
});

export default Button;
