import { memo, useCallback, useState } from 'react';
import Icon from '../../components/ui/Icon';
import Popover, { TapButton } from '../../components/ui/Popover';
import { useApp } from '../../app/providers/SettingsProvider';
import { ERASER_SIZE_KEYS, ERASER_SIZES } from '../../services/db/settings';
import { POLYGON_MAX_SIDES, POLYGON_MIN_SIDES } from '../../engines/geometry/shapes.js';

// The annotation strip under the title bar, laid out like Xodo or Acrobat: the tools a teacher uses all the
// time sit in one row, and the rarer ones (shapes, geometry, presenting) open a small menu under their button.
const MAIN = [
  { id: 'select', icon: 'cursor', label: 'ws.tool.select' },
  { id: 'pen', icon: 'pen', label: 'ws.tool.pen' },
  { id: 'highlighter', icon: 'marker', label: 'ws.tool.highlighter' },
  { id: 'eraser', icon: 'eraser', label: 'ws.tool.eraser' },
  { id: 'text', icon: 'textTool', label: 'ws.tool.text' },
];
const SHAPES = [
  { id: 'line', icon: 'line', label: 'ws.tool.line' },
  { id: 'arrow', icon: 'arrowTool', label: 'ws.tool.arrow' },
  { id: 'rectangle', icon: 'square', label: 'ws.tool.rectangle' },
  { id: 'ellipse', icon: 'ellipse', label: 'ws.tool.ellipse' },
];
const GEOMETRY = [
  { id: 'angle', icon: 'angle', label: 'ws.tool.angle' },
  { id: 'polygon', icon: 'polygon', label: 'ws.tool.polygon' },
  { id: 'parallel', icon: 'parallel', label: 'ws.tool.parallel' },
  { id: 'perpendicular', icon: 'perpendicular', label: 'ws.tool.perpendicular' },
  { id: 'bisector', icon: 'bisector', label: 'ws.tool.bisector' },
  { id: 'midpoint', icon: 'midpoint', label: 'ws.tool.midpoint' },
  { id: 'ruler', icon: 'ruler', label: 'ws.tool.ruler' },
  { id: 'protractor', icon: 'protractor', label: 'ws.tool.protractor' },
];
const PRESENT = [
  { id: 'laser', icon: 'laser', label: 'ws.tool.laser' },
  { id: 'spotlight', icon: 'spotlight', label: 'ws.tool.spotlight' },
  { id: 'curtain', icon: 'curtain', label: 'ws.tool.curtain' },
];

function Tool({ icon, label, active, disabled, onTap, caret, style, ...rest }) {
  return (
    <TapButton className={`xo-tool${active ? ' is-on' : ''}`} aria-pressed={active ? 'true' : 'false'} disabled={disabled} title={label} onTap={onTap} {...rest}>
      <span className="xo-tool__icon" style={style}>
        <Icon name={icon} size={26} />
        {caret ? <span className="xo-tool__caret" aria-hidden="true">▾</span> : null}
      </span>
      <span className="xo-tool__label">{label}</span>
    </TapButton>
  );
}

function Swatches({ palette, current, onPick }) {
  return (
    <div className="xo-swatches">
      {palette.map((color) => (
        <TapButton
          key={color}
          className={`xo-swatch${current === color ? ' is-on' : ''}`}
          style={{ backgroundColor: color }}
          aria-label={color}
          onTap={() => onPick(color)}
        />
      ))}
    </div>
  );
}

function AnnotBar({ draw, enabled, boardOpen, onToggleBoard, calcOpen, onToggleCalc }) {
  const { t } = useApp();
  const [menu, setMenu] = useState(null);
  const close = useCallback(() => setMenu(null), []);
  const open = (name) => (event) => {
    const anchor = event.currentTarget;
    setMenu((current) => (current?.name === name ? null : { name, anchor }));
  };
  const pick = (id) => {
    draw.setTool(id);
    setMenu(null);
  };
  const { tool, style, palette, widths } = draw;
  const inGroup = (list) => list.find((entry) => entry.id === tool);
  const shape = inGroup(SHAPES);
  const geo = inGroup(GEOMETRY);
  const pres = inGroup(PRESENT);

  const groupMenu = (list) => (
    <div className="xo-grid">
      {list.map((entry) => (
        <Tool key={entry.id} icon={entry.icon} label={t(entry.label)} active={tool === entry.id} onTap={() => pick(entry.id)} />
      ))}
    </div>
  );

  return (
    <div className="xo-bar" role="toolbar" aria-label={t('ws.tools.label')}>
      <div className="xo-bar__row">
        {MAIN.map((entry) => (
          <Tool
            key={entry.id}
            icon={entry.icon}
            label={t(entry.label)}
            active={enabled && tool === entry.id}
            disabled={!enabled}
            onTap={(event) => {
              // A second press on the pen or the eraser opens its colour and size, as in every reader.
              if (tool === entry.id && entry.id !== 'select') open('style')(event);
              else {
                draw.setTool(entry.id);
                setMenu(null);
              }
            }}
          />
        ))}
        <Tool icon={shape?.icon || 'shapes'} label={t('xo.shapes')} caret active={enabled && Boolean(shape)} disabled={!enabled} onTap={open('shapes')} />
        <Tool icon={geo?.icon || 'angle'} label={t('xo.geometry')} caret active={enabled && Boolean(geo)} disabled={!enabled} onTap={open('geo')} />
        <Tool icon={pres?.icon || 'laser'} label={t('xo.present')} caret active={enabled && Boolean(pres)} disabled={!enabled} onTap={open('present')} />

        <span className="xo-bar__sep" />

        <TapButton className="xo-tool" disabled={!enabled} title={t('xo.style')} onTap={open('style')}>
          <span className="xo-tool__icon">
            <span className="xo-color" style={{ backgroundColor: draw.manualBack ? style.altColor : style.color }} />
          </span>
          <span className="xo-tool__label">{t('xo.style')}</span>
        </TapButton>

        <span className="xo-bar__sep" />

        <Tool icon="board" label={t('ws.tool.board')} active={enabled && boardOpen} disabled={!enabled} onTap={onToggleBoard} />
        <Tool icon="calculator" label={t('calc.title')} active={calcOpen} disabled={!enabled} onTap={onToggleCalc} />
      </div>

      {menu?.name === 'shapes' ? (
        <Popover anchor={menu.anchor} onClose={close} width={300}>
          {groupMenu(SHAPES)}
        </Popover>
      ) : null}
      {menu?.name === 'geo' ? (
        <Popover anchor={menu.anchor} onClose={close} width={340}>
          {groupMenu(GEOMETRY)}
          <div className="xo-pop__row">
            <TapButton className={`xo-chip${draw.snapOn ? ' is-on' : ''}`} onTap={draw.toggleSnap}>
              <Icon name="magnet" size={18} /> {t('xo.snap')}
            </TapButton>
            <TapButton className={`xo-chip${draw.gridOn ? ' is-on' : ''}`} onTap={draw.toggleGrid}>
              <Icon name="grid" size={18} /> {t('xo.grid')}
            </TapButton>
          </div>
          <div className="xo-pop__row">
            <span className="xo-pop__label">{t('xo.sides')}</span>
            <TapButton className="xo-step" disabled={draw.sides <= POLYGON_MIN_SIDES} onTap={() => draw.setSides(draw.sides - 1)}>
              −
            </TapButton>
            <strong>{draw.sides}</strong>
            <TapButton className="xo-step" disabled={draw.sides >= POLYGON_MAX_SIDES} onTap={() => draw.setSides(draw.sides + 1)}>
              +
            </TapButton>
          </div>
        </Popover>
      ) : null}
      {menu?.name === 'present' ? (
        <Popover anchor={menu.anchor} onClose={close} width={300}>
          {groupMenu(PRESENT)}
        </Popover>
      ) : null}
      {menu?.name === 'style' ? (
        <Popover anchor={menu.anchor} onClose={close} width={320}>
          {tool === 'eraser' ? (
            <>
              <span className="xo-pop__label">{t('ws.eraser.size')}</span>
              <div className="xo-pop__row">
                {ERASER_SIZE_KEYS.map((key) => {
                  const ring = Math.round(8 + (ERASER_SIZES[key] / ERASER_SIZES.xlarge) * 24);
                  return (
                    <TapButton key={key} className={`xo-size${draw.eraserSize === key ? ' is-on' : ''}`} title={t(`ws.eraser.${key}`)} onTap={() => draw.setEraserSize(key)}>
                      <span className="xo-ring" style={{ inlineSize: ring, blockSize: ring }} />
                    </TapButton>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <span className="xo-pop__label">{t('ws.tools.frontColor')}</span>
              <Swatches palette={palette} current={style.color} onPick={(color) => draw.updateStyle({ color })} />
              <span className="xo-pop__label">{t('ws.tools.width')}</span>
              <div className="xo-pop__row">
                {widths.map((width) => (
                  <TapButton key={width} className={`xo-size${style.width === width ? ' is-on' : ''}`} onTap={() => draw.updateStyle({ width })}>
                    <span className="xo-dot" style={{ backgroundColor: style.color, inlineSize: Math.max(4, Math.min(22, width * 1.6)), blockSize: Math.max(4, Math.min(22, width * 1.6)) }} />
                  </TapButton>
                ))}
              </div>
              {draw.penBackAction === 'color' ? (
                <>
                  <span className="xo-pop__label">{t('ws.tools.backColor')}</span>
                  <Swatches palette={palette} current={style.altColor} onPick={(color) => draw.updateStyle({ altColor: color })} />
                </>
              ) : null}
              <div className="xo-pop__row">
                <TapButton className={`xo-chip${draw.manualBack ? ' is-on' : ''}`} onTap={draw.toggleManualBack}>
                  <span className="xo-dot" style={{ backgroundColor: style.altColor, inlineSize: 14, blockSize: 14 }} /> {t('ws.flip.on')}
                </TapButton>
                <TapButton className={`xo-chip${draw.shapeAssist ? ' is-on' : ''}`} onTap={draw.toggleShapeAssist}>
                  {t('ws.shapes.label')}
                </TapButton>
              </div>
            </>
          )}
        </Popover>
      ) : null}
    </div>
  );
}

export default memo(AnnotBar);
