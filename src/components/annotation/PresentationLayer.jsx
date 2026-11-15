import { PRESENTATION_TOOLS } from '../../engines/annotation';

const LASER_PX = 8;
const SPOTLIGHT_PX = 150;
const CURTAIN_GRAB_PX = 22;

// The presentation tools are painted, never stored. Everything here is derived from two numbers — where the
// pointer last was and how far the curtain has been pulled — so there is nothing to persist and nothing the
// exporter can possibly pick up: an item is only ever made by the ink tools, and none of these are one.
export default function PresentationLayer({ tool, present, pageNumber, width, height, unit }) {
  if (!PRESENTATION_TOOLS.includes(tool) || !(width > 0) || !(height > 0)) return null;

  const here = present && present.pointPage === pageNumber ? present.point : null;
  const curtainPage = present ? present.curtainPage : null;
  const curtain = present ? present.curtain : 1;

  const showCurtain = curtainPage === pageNumber && curtain < 1;
  // No point, no light: the spotlight and the laser are the same idea — a lamp that is only on where the
  // teacher is actually pointing. A ring left glowing over a page nobody is touching is a lamp that cannot
  // be switched off, and the leave handler has no way to put it out if the sheet still paints it.
  const spotId = `ink-spot-${pageNumber}`;

  return (
    <g className="ink__present" pointerEvents="none">
      {showCurtain ? (
        <g className="ink__curtain">
          <rect className="ink__curtain-shade" x={0} y={curtain * height} width={width} height={Math.max(0, height - curtain * height)} />
          <line className="ink__curtain-edge" x1={0} y1={curtain * height} x2={width} y2={curtain * height} />
          <circle className="ink__curtain-grab" cx={width / 2} cy={Math.min(height - unit(CURTAIN_GRAB_PX) / 2, curtain * height)} r={unit(CURTAIN_GRAB_PX) / 2} />
        </g>
      ) : null}

      {tool === 'spotlight' && here ? (
        <g className="ink__spot">
          <defs>
            <mask id={spotId} maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
              <rect x={0} y={0} width={width} height={height} fill="#ffffff" />
              <circle cx={here.x} cy={here.y} r={unit(SPOTLIGHT_PX)} fill="#000000" />
            </mask>
          </defs>
          <rect className="ink__spot-dim" x={0} y={0} width={width} height={height} mask={`url(#${spotId})`} />
          <circle className="ink__spot-ring" cx={here.x} cy={here.y} r={unit(SPOTLIGHT_PX)} vectorEffect="non-scaling-stroke" />
        </g>
      ) : null}

      {tool === 'laser' && here ? (
        <g className="ink__laser">
          <circle className="ink__laser-halo" cx={here.x} cy={here.y} r={unit(LASER_PX * 2.6)} />
          <circle className="ink__laser-dot" cx={here.x} cy={here.y} r={unit(LASER_PX)} />
        </g>
      ) : null}
    </g>
  );
}
