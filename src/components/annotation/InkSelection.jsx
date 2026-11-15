import Icon from '../ui/Icon';

// The selection UI is presentational: the machine decides what is selected and where its box is, this file
// only draws that decision. Keeping the box, the handles and the delete chip together is what lets the
// viewer swap the whole affordance without touching a gesture.

export function SelectionOverlay({ selection, handleSize }) {
  return (
    <g className="ink__selection">
      <rect
        className="ink__box"
        x={selection.x}
        y={selection.y}
        width={selection.width}
        height={selection.height}
        vectorEffect="non-scaling-stroke"
        strokeWidth={1}
        strokeDasharray="5 3"
      />
      {[
        [selection.x, selection.y],
        [selection.x + selection.width, selection.y],
        [selection.x, selection.y + selection.height],
        [selection.x + selection.width, selection.y + selection.height],
      ].map(([cx, cy], index) => (
        <rect
          key={`handle-${index}`}
          className="ink__handle"
          x={cx - handleSize}
          y={cy - handleSize}
          width={handleSize * 2}
          height={handleSize * 2}
          vectorEffect="non-scaling-stroke"
          strokeWidth={1.5}
        />
      ))}
    </g>
  );
}

// The chip is a DOM button, not SVG, so it keeps a real hit target and a real focus ring outside the
// page's clipped coordinate space.
export function DeleteChip({ chip, label, onClick }) {
  return (
    <button
      type="button"
      className="ink__delete"
      style={{ left: `${chip.left}px`, top: `${chip.top}px` }}
      onClick={onClick}
      title={label}
      aria-label={label}
    >
      <Icon name="close" size={13} />
    </button>
  );
}
