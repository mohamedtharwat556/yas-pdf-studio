import { arrowHeadPath, rectFromPoints, strokePath } from '../../engines/drawing';
import { angleInfo, anglePath, polygonPath, polygonVertices } from '../../engines/geometry';
import { TEXT_LINE_HEIGHT } from '../../engines/annotation/inkLayout';
import PlotShape from './PlotShape';

// Painting is separated from the gesture that produces it: a stroke being dragged and a stroke already
// committed are drawn by the same function, so what the teacher sees mid-gesture is exactly what lands in
// the file. Nothing here reads a ref or a state — an item in, shapes out.

// The grid is two paths, not a hundred lines: on a page with dozens of slots mounted at once, the element
// count is what costs, and a sheet of graph paper reads exactly the same either way.
export function GridShape({ grid, width, height }) {
  const vertical = grid.vertical.map((x) => `M ${x} 0 V ${height}`).join(' ');
  const horizontal = grid.horizontal.map((y) => `M 0 ${y} H ${width}`).join(' ');
  return (
    <g className="ink__grid" pointerEvents="none">
      <path d={vertical} vectorEffect="non-scaling-stroke" />
      <path d={horizontal} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

export default function InkItem({ item }) {
  const color = item.color || '#111111';
  const width = Number(item.width) || 2;
  const opacity = Number.isFinite(item.opacity) ? item.opacity : 1;

  if (item.tool === 'text') {
    const size = Number(item.fontSize) || 22;
    const lines = String(item.text || '').split('\n');
    return (
      <text className="ink__text" fontSize={size} fill={color} fillOpacity={opacity} stroke="none">
        {lines.map((line, index) => (
          <tspan key={`line-${index}`} x={item.x} y={item.y + size * 0.8 + index * size * TEXT_LINE_HEIGHT}>
            {line || ' '}
          </tspan>
        ))}
      </text>
    );
  }

  if (item.tool === 'plot') return <PlotShape item={item} />;

  const points = item.points || [];
  if (points.length === 0) return null;
  const stroke = {
    fill: 'none',
    stroke: color,
    strokeWidth: width,
    strokeOpacity: opacity,
    strokeLinecap: item.tool === 'highlighter' ? 'butt' : 'round',
    strokeLinejoin: 'round',
  };

  if (item.tool === 'rectangle') {
    const box = rectFromPoints(points[0], points[points.length - 1]);
    return <rect {...stroke} x={box.x} y={box.y} width={box.width} height={box.height} />;
  }
  if (item.tool === 'ellipse') {
    const box = rectFromPoints(points[0], points[points.length - 1]);
    return <ellipse {...stroke} cx={box.x + box.width / 2} cy={box.y + box.height / 2} rx={box.width / 2} ry={box.height / 2} />;
  }
  if (item.tool === 'polygon') {
    if (points.length < 2) return null;
    return <path {...stroke} d={polygonPath(polygonVertices(points[0], points[1], item.sides))} />;
  }
  if (item.tool === 'angle') {
    const d = anglePath(item);
    if (!d) return null;
    // The number is set as text, not as a stroke: a student who zooms into a board photo still reads a
    // crisp digit, and the exporter writes the same string into the file.
    const info = angleInfo(item);
    if (!info) return <path {...stroke} d={d} />;
    return (
      <g>
        <path {...stroke} d={d} />
        <text
          className="ink__angle"
          x={info.baseline.x}
          y={info.baseline.y}
          fontSize={info.fontSize}
          fill={color}
          fillOpacity={opacity}
          stroke="none"
          textAnchor="middle"
        >
          {info.label}
        </text>
      </g>
    );
  }
  if (item.tool === 'arrow') {
    const a = points[0];
    const b = points[points.length - 1];
    return (
      <g {...stroke}>
        <path d={strokePath([a, b])} />
        <path d={arrowHeadPath(a, b, width)} />
      </g>
    );
  }
  if (item.tool === 'highlighter') {
    return <path {...stroke} d={strokePath(points)} style={{ mixBlendMode: 'multiply' }} />;
  }
  return <path {...stroke} d={strokePath(points)} />;
}
