// The note editor is a plain textarea pinned over the page. It owns none of the ink: it reports every
// keystroke upward and the layer decides whether that becomes a new item, an edit, or nothing at all.
export default function InkTextEditor({ value, style, label, placeholder, onChange, onBlur, onKeyDown }) {
  return (
    <textarea
      className="ink__editor"
      style={style}
      value={value}
      dir="auto"
      aria-label={label}
      placeholder={placeholder}
      autoFocus
      spellCheck={false}
      onChange={onChange}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    />
  );
}
