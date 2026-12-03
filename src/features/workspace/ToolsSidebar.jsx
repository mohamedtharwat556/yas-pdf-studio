import { memo, useCallback, useState } from 'react';
import Icon from '../../components/ui/Icon';
import EraserControls from './EraserControls';
import ToolOptions, { TOOLS_WITH_OPTIONS } from './ToolOptions';
import { useApp } from '../../app/providers/SettingsProvider';
import { GRID_SPACINGS } from '../../engines/geometry/overlays.js';
import { POLYGON_MAX_SIDES, POLYGON_MIN_SIDES } from '../../engines/geometry/shapes.js';

const TOOLS = [
  { id: 'select', icon: 'cursor', key: 'V', labelKey: 'ws.tool.select' },
  { id: 'pen', icon: 'pen', key: 'B', labelKey: 'ws.tool.pen' },
  { id: 'highlighter', icon: 'marker', key: 'M', labelKey: 'ws.tool.highlighter' },
  { id: 'line', icon: 'line', key: 'L', labelKey: 'ws.tool.line' },
  { id: 'rectangle', icon: 'square', key: 'R', labelKey: 'ws.tool.rectangle' },
  { id: 'ellipse', icon: 'ellipse', key: 'O', labelKey: 'ws.tool.ellipse' },
  { id: 'arrow', icon: 'arrowTool', key: 'A', labelKey: 'ws.tool.arrow' },
  { id: 'text', icon: 'textTool', key: 'N', labelKey: 'ws.tool.text' },
  { id: 'eraser', icon: 'eraser', key: 'E', labelKey: 'ws.tool.eraser' },
];

// The geometry keys are the letters the viewer does not already answer for: W P F S T H are page and
// chrome controls, and the rest of the home row belongs to the ink tools above.
const GEOMETRY = [
  { id: 'angle', icon: 'angle', key: 'G', labelKey: 'ws.tool.angle' },
  { id: 'polygon', icon: 'polygon', key: 'X', labelKey: 'ws.tool.polygon' },
  { id: 'parallel', icon: 'parallel', key: 'U', labelKey: 'ws.tool.parallel' },
  { id: 'perpendicular', icon: 'perpendicular', key: 'D', labelKey: 'ws.tool.perpendicular' },
  { id: 'bisector', icon: 'bisector', key: 'K', labelKey: 'ws.tool.bisector' },
  { id: 'midpoint', icon: 'midpoint', key: 'I', labelKey: 'ws.tool.midpoint' },
  { id: 'ruler', icon: 'ruler', key: 'C', labelKey: 'ws.tool.ruler', aid: true },
  { id: 'protractor', icon: 'protractor', key: 'Q', labelKey: 'ws.tool.protractor', aid: true },
];

const PRESENTATION = [
  { id: 'laser', icon: 'laser', labelKey: 'ws.tool.laser', tipKey: 'ws.present.laser.tip' },
  { id: 'spotlight', icon: 'spotlight', labelKey: 'ws.tool.spotlight', tipKey: 'ws.present.spotlight.tip' },
  { id: 'curtain', icon: 'curtain', labelKey: 'ws.tool.curtain', tipKey: 'ws.present.curtain.tip' },
];

function RailButton({ id, icon, caption, hint, active, disabled, onPick }) {
  return (
    <button
      type="button"
      className="ws__rail-btn"
      aria-pressed={active ? 'true' : 'false'}
      disabled={disabled}
      title={hint}
      onClick={(event) => onPick(id, event)}
    >
      <Icon name={icon} size={24} />
      <span className="ws__rail-caption">{caption}</span>
    </button>
  );
}

// A geometry tile is the same decision as a rail button but read at arm's length on a board: the glyph
// carries the meaning, the caption is secondary, and two of them fit the width of the rail.
function RailTile({ id, icon, caption, hint, active, disabled, onPick }) {
  return (
    <button
      type="button"
      className="ws__rail-tile"
      aria-pressed={active ? 'true' : 'false'}
      disabled={disabled}
      title={hint}
      onClick={() => onPick(id)}
    >
      <Icon name={icon} size={20} />
      <span className="ws__rail-caption">{caption}</span>
    </button>
  );
}

function ToolsSidebar({ draw, enabled, boardOpen, onToggleBoard }) {
  const { t } = useApp();
  const { tool, style, widths, palette, sides, setSides, snapOn, gridOn, gridStep, penBackAction } = draw;
  const gridLabel = GRID_SPACINGS.find((entry) => entry.pt === gridStep)?.labelKey || 'ws.grid.normal';
  // The second colour only means something while the back of the pen is a second tip; when the teacher has
  // asked that end to erase or to highlight, a row of swatches it can never use would be a lie.
  const showBackColor = penBackAction === 'color';
  // Picking a pen, a shape or the eraser opens its settings right beside the button; picking it again
  // while the panel is open closes it.
  const [options, setOptions] = useState(null);
  const closeOptions = useCallback(() => setOptions(null), []);
  const pickTool = useCallback(
    (id, event) => {
      draw.setTool(id);
      if (!TOOLS_WITH_OPTIONS.includes(id) || !event?.currentTarget) {
        setOptions(null);
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      setOptions((open) => (open && open.tool === id ? null : { tool: id, anchor: { top: rect.top, left: rect.left, right: rect.right } }));
    },
    [draw]
  );
  const swatches = (current, onPick, label) => (
    <div className="ws__swatches" role="group" aria-label={label}>
      {palette.map((color) => (
        <button
          key={color}
          type="button"
          className={`ws__swatch${current === color ? ' ws__swatch--on' : ''}`}
          style={{ backgroundColor: color }}
          aria-pressed={current === color ? 'true' : 'false'}
          disabled={!enabled}
          title={`${label} · ${color}`}
          onClick={() => onPick(color)}
        >
          <span className="sr-only">{color}</span>
        </button>
      ))}
    </div>
  );

  return (
    <aside className="ws__sidebar" aria-label={t('ws.tools.label')} aria-disabled={enabled ? undefined : 'true'}>
      <span className="ws__sidebar-label">{t('ws.tools.label')}</span>

      <div className="ws__rail-group">
        {TOOLS.map((entry) => (
          <RailButton
            key={entry.id}
            id={entry.id}
            icon={entry.icon}
            caption={t(entry.labelKey)}
            hint={enabled ? `${t(entry.labelKey)} · ${entry.key}` : `${t(entry.labelKey)} · ${t('ws.tools.needdoc')}`}
            active={enabled && tool === entry.id}
            disabled={!enabled}
            onPick={pickTool}
          />
        ))}
      </div>
      {options ? <ToolOptions tool={options.tool} anchor={options.anchor} draw={draw} onClose={closeOptions} /> : null}

      {/* The nib and the other end of the pen carry a colour each, and both are set here so a teacher can
          finish a sentence in black and write the correction in green without leaving the board. */}
      <span className="ws__sidebar-label">{t('ws.tools.frontColor')}</span>
      {swatches(style.color, (color) => draw.updateStyle({ color }), t('ws.tools.frontColor'))}

      {showBackColor ? (
        <>
          <span className="ws__sidebar-label">{t('ws.tools.backColor')}</span>
          {swatches(style.altColor, (color) => draw.updateStyle({ altColor: color }), t('ws.tools.backColor'))}
        </>
      ) : null}
      <button
        type="button"
        className="ws__flip"
        aria-pressed={draw.manualBack ? 'true' : 'false'}
        disabled={!enabled}
        onClick={draw.toggleManualBack}
        title={t('ws.flip.hint')}
        style={{ '--flip-color': draw.manualBack ? style.altColor : style.color }}
      >
        <span className="ws__flip-dot" aria-hidden="true" />
        {draw.manualBack ? t('ws.flip.on') : t('ws.flip.off')}
      </button>

      <div className="ws__widths" role="group" aria-label={t('ws.tools.width')}>
        {widths.map((width) => (
          <button
            key={width}
            type="button"
            className="ws__width"
            aria-pressed={style.width === width ? 'true' : 'false'}
            disabled={!enabled}
            title={`${t('ws.tools.width')} · ${width}`}
            onClick={() => draw.updateStyle({ width })}
          >
            <span
              className="ws__width-dot"
              style={{
                backgroundColor: style.color,
                blockSize: `${Math.max(3, Math.min(16, width + 1))}px`,
              }}
            />
          </button>
        ))}
      </div>

      <EraserControls draw={draw} enabled={enabled} />

      <span className="ws__sidebar-label ws__sidebar-label--group">{t('ws.geometry.label')}</span>

      <div className="ws__rail-grid">
        {GEOMETRY.map((entry) => (
          <RailTile
            key={entry.id}
            id={entry.id}
            icon={entry.icon}
            caption={t(entry.labelKey)}
            hint={
              enabled
                ? entry.aid
                  ? `${t(entry.labelKey)} · ${t('ws.aid.tip')}`
                  : `${t(entry.labelKey)} · ${entry.key}`
                : `${t(entry.labelKey)} · ${t('ws.tools.needdoc')}`
            }
            active={enabled && tool === entry.id}
            disabled={!enabled}
            onPick={draw.setTool}
          />
        ))}
      </div>

      <span className="ws__sidebar-label ws__sidebar-label--group">{t('ws.present.label')}</span>

      <div className="ws__rail-grid">
        {PRESENTATION.map((entry) => (
          <RailTile
            key={entry.id}
            id={entry.id}
            icon={entry.icon}
            caption={t(entry.labelKey)}
            hint={enabled ? `${t(entry.labelKey)} · ${t(entry.tipKey)}` : `${t(entry.labelKey)} · ${t('ws.tools.needdoc')}`}
            active={enabled && tool === entry.id}
            disabled={!enabled}
            onPick={draw.setTool}
          />
        ))}
      </div>

      {/* The board is a place to write, not another way of pointing, so it is a switch rather than a tile:
          pressed it lifts a blank surface over the page, pressed again it puts the teacher back on the page
          they were reading — with the pen still in hand either way. */}
      <button
        type="button"
        className="ws__rail-toggle ws__board-switch"
        aria-pressed={enabled && boardOpen ? 'true' : 'false'}
        disabled={!enabled}
        title={enabled ? t('ws.board.tip') : `${t('ws.tool.board')} · ${t('ws.tools.needdoc')}`}
        onClick={onToggleBoard}
      >
        <Icon name="board" size={20} />
        <span className="ws__rail-caption">{t('ws.tool.board')}</span>
      </button>

      <div className="ws__rail-row">
        <button
          type="button"
          className="ws__rail-toggle"
          aria-pressed={enabled && snapOn ? 'true' : 'false'}
          disabled={!enabled}
          title={`${t('ws.geometry.snap')} · ${t('ws.geometry.snap.tip')}`}
          onClick={draw.toggleSnap}
        >
          <Icon name="magnet" size={20} />
          <span className="ws__rail-caption">{t('ws.geometry.snap')}</span>
        </button>
        <button
          type="button"
          className="ws__rail-toggle"
          aria-pressed={enabled && gridOn ? 'true' : 'false'}
          disabled={!enabled}
          title={`${t('ws.grid.label')} · ${t('ws.grid.tip')}`}
          onClick={draw.toggleGrid}
        >
          <Icon name="grid" size={20} />
          <span className="ws__rail-caption">{t('ws.grid.label')}</span>
        </button>
        <button
          type="button"
          className="ws__rail-step"
          disabled={!enabled || !gridOn}
          title={t(gridLabel)}
          onClick={draw.cycleGridStep}
        >
          {gridStep}
        </button>
      </div>

      <div className="ws__rail-row" role="group" aria-label={t('ws.polygon.sides')}>
        <button
          type="button"
          className="ws__rail-step"
          disabled={!enabled || sides <= POLYGON_MIN_SIDES}
          title={`${t('ws.polygon.sides')} −1`}
          onClick={() => draw.setSides(sides - 1)}
        >
          −
        </button>
        <span className="ws__rail-value" title={t('ws.polygon.sides.tip')}>
          {sides}
          <span className="ws__rail-caption">{t('ws.polygon.sides')}</span>
        </span>
        <button
          type="button"
          className="ws__rail-step"
          disabled={!enabled || sides >= POLYGON_MAX_SIDES}
          title={`${t('ws.polygon.sides')} +1`}
          onClick={() => draw.setSides(sides + 1)}
        >
          +
        </button>
      </div>

      <p className="ws__sidebar-note">{t('ws.tools.note')}</p>
      <p className="ws__sidebar-note ws__sidebar-note--keys">{t('ws.tools.shortcuts')}</p>
    </aside>
  );
}

export default memo(ToolsSidebar);
