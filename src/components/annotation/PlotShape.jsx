import {
  plotAxesPath,
  plotCurvePath,
  plotFramePath,
  plotLabel,
  plotLabelPoint,
  plotTickText,
} from '../../engines/scientific/plot';

// One painter for the board and the panel preview: the paths come from the same engine the exporter uses,
// so a curve placed on a worksheet cannot drift from the curve the teacher approved in the calculator.
export default function PlotShape({ item }) {
  const color = item.color || '#1a73e8';
  const width = Number(item.width) || 2;
  const opacity = Number.isFinite(item.opacity) ? item.opacity : 1;
  const frame = plotFramePath(item);
  const axes = plotAxesPath(item);
  const curve = plotCurvePath(item);
  if (!frame) return null;
  const label = plotLabel(item);
  const labelPoint = label ? plotLabelPoint(item) : null;
  const ticks = plotTickText(item);

  return (
    <g className="ink__plot">
      <path d={frame} fill="none" stroke={color} strokeWidth={Math.max(0.6, width * 0.5)} strokeOpacity={opacity * 0.55} />
      {axes ? <path d={axes} fill="none" stroke={color} strokeWidth={Math.max(0.8, width * 0.6)} strokeOpacity={opacity} strokeLinecap="round" /> : null}
      {ticks.map((tick, index) => (
        <text
          key={`tick-${index}`}
          className="ink__plot-text"
          x={tick.x}
          y={tick.y}
          fontSize={tick.size}
          fill={color}
          fillOpacity={opacity}
          stroke="none"
          textAnchor={tick.anchor}
        >
          {tick.text}
        </text>
      ))}
      {curve ? <path d={curve} fill="none" stroke={color} strokeWidth={width} strokeOpacity={opacity} strokeLinecap="round" strokeLinejoin="round" /> : null}
      {labelPoint ? (
        <text
          className="ink__plot-text"
          x={labelPoint.x}
          y={labelPoint.y}
          fontSize={labelPoint.size}
          fill={color}
          fillOpacity={opacity}
          stroke="none"
          textAnchor="start"
        >
          {label}
        </text>
      ) : null}
    </g>
  );
}