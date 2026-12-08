import { memo, useCallback, useState } from 'react';
import Icon from '../../components/ui/Icon';
import Popover, { TapButton } from '../../components/ui/Popover';
import { useApp } from '../../app/providers/SettingsProvider';
import { ERASER_SIZE_KEYS, ERASER_SIZES, FINGER_MODES, PALM_ERASE_LEVEL_KEYS, PEN_BACK_ACTIONS, PEN_TIP_DETECTS } from '../../services/db/settings';
import PenCalibration from '../settings/PenCalibration';
import TouchTester from '../settings/TouchTester';
import { POLYGON_MAX_SIDES, POLYGON_MIN_SIDES } from '../../engines/geometry/shapes.js';

// One row of tools. Pressing a tool picks it AND opens everything that belongs to it right under it:
// the pen shows its colour, its thickness, what the back of the pen does and the palm wipe; the eraser
// shows its sizes and the palm wipe. Nothing has to be looked for anywhere else.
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

function Tool({ icon, label, active, disabled, onTap, dot }) {
  return (
    <TapButton className={`xo-tool${active ? ' is-on' : ''}`} aria-pressed={active ? 'true' : 'false'} disabled={disabled} title={label} onTap={onTap}>
      <span className="xo-tool__icon">
        <Icon name={icon} size={26} />
        {dot ? <span className="xo-tool__dot" style={{ backgroundColor: dot }} /> : null}
      </span>
      <span className="xo-tool__label">{label}</span>
    </TapButton>
  );
}

function Section({ title, children }) {
  return (
    <div className="xo-sec">
      <span className="xo-pop__label">{title}</span>
      {children}
    </div>
  );
}

function Swatches({ palette, current, onPick }) {
  return (
    <div className="xo-swatches">
      {palette.map((color) => (
        <TapButton key={color} className={`xo-swatch${current === color ? ' is-on' : ''}`} style={{ backgroundColor: color }} aria-label={color} onTap={() => onPick(color)} />
      ))}
    </div>
  );
}

function Choice({ options, value, onPick }) {
  return (
    <div className="xo-pop__row">
      {options.map((option) => (
        <TapButton key={option.value} className={`xo-chip${value === option.value ? ' is-on' : ''}`} onTap={() => onPick(option.value)}>
          {value === option.value ? <Icon name="check" size={18} /> : null}
          {option.label}
        </TapButton>
      ))}
    </div>
  );
}

function AnnotBar({ draw, enabled, boardOpen, onToggleBoard, calcOpen, onToggleCalc, onHide, onClearPage }) {
  const { t, settings, update } = useApp();
  const [menu, setMenu] = useState(null);
  const [testing, setTesting] = useState(false);
  const close = useCallback(() => {
    setMenu(null);
    setTesting(false);
  }, []);
  const { tool, style, palette, widths } = draw;

  // Every press on a tool picks it and opens its panel; pressing the same tool while its panel is open
  // closes the panel and keeps the tool.
  const openFor = (name, toolId) => (event) => {
    const anchor = event.currentTarget;
    if (toolId) draw.setTool(toolId);
    setMenu((current) => (current?.name === name ? null : { name, anchor }));
  };
  const pick = (id) => draw.setTool(id);
  const inGroup = (list) => list.find((entry) => entry.id === tool);
  const shape = inGroup(SHAPES);
  const geo = inGroup(GEOMETRY);
  const pres = inGroup(PRESENT);

  const colorBlock = (
    <Section title={t('ws.tools.frontColor')}>
      <Swatches palette={palette} current={style.color} onPick={(color) => draw.updateStyle({ color })} />
    </Section>
  );
  const widthBlock = (
    <Section title={t('ws.tools.width')}>
      <div className="xo-pop__row">
        {widths.map((width) => (
          <TapButton key={width} className={`xo-size${style.width === width ? ' is-on' : ''}`} onTap={() => draw.updateStyle({ width })}>
            <span className="xo-dot" style={{ backgroundColor: style.color, inlineSize: Math.max(4, Math.min(22, width * 1.6)), blockSize: Math.max(4, Math.min(22, width * 1.6)) }} />
          </TapButton>
        ))}
      </div>
    </Section>
  );
  const palmBlock = (
    <Section title={t('xo.palm')}>
      <p className="xo-pop__note">
        <Icon name="check" size={18} /> {t('xo.palmAuto')}
      </p>
      <Choice
        options={PALM_ERASE_LEVEL_KEYS.map((key) => ({ value: key, label: t(`palm.${key}`) }))}
        value={settings.palmSensitivity || 'balanced'}
        onPick={(value) => update('palmSensitivity', value)}
      />
    </Section>
  );
  const eraserSizes = (
    <Section title={t('ws.eraser.size')}>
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
    </Section>
  );
  const backBlock = (
    <Section title={t('xo.back')}>
      <Choice
        options={PEN_BACK_ACTIONS.map((key) => ({ value: key, label: t(`penback.${key}`) }))}
        value={draw.penBackAction}
        onPick={(value) => update('penBackAction', value)}
      />
      {draw.penBackAction === 'color' ? (
        <>
          <span className="xo-pop__sub">{t('ws.tools.backColor')}</span>
          <Swatches palette={palette} current={style.altColor} onPick={(color) => draw.updateStyle({ altColor: color })} />
        </>
      ) : null}
      <TapButton className={`xo-chip xo-chip--wide${draw.manualBack ? ' is-on' : ''}`} onTap={draw.toggleManualBack}>
        <span className="xo-dot" style={{ backgroundColor: style.altColor, inlineSize: 16, blockSize: 16 }} />
        {draw.manualBack ? t('xo.backNowOn') : t('xo.backNowOff')}
      </TapButton>
      <span className="xo-pop__sub">{t('settings.penTip')}</span>
      <Choice
        options={PEN_TIP_DETECTS.map((key) => ({ value: key, label: t(`pentip.${key}`) }))}
        value={settings.penTipDetect === 'size' ? 'size' : 'button'}
        onPick={(value) => update('penTipDetect', value)}
      />
      {settings.penTipDetect === 'size' ? (
        <PenCalibration t={t} current={Number(settings.penTipSize) || 0} onSave={(size) => update('penTipSize', size)} />
      ) : null}
    </Section>
  );
  const fingerBlock = (
    <Section title={t('settings.finger')}>
      <Choice
        options={FINGER_MODES.filter((key) => settings.penTipDetect !== 'size' || key === 'write').map((key) => ({ value: key, label: t(`finger.${key}`) }))}
        value={settings.penTipDetect === 'size' ? 'write' : settings.fingerMode === 'pan' ? 'pan' : 'write'}
        onPick={(value) => update('fingerMode', value)}
      />
    </Section>
  );
  const testBlock = (
    <Section title={t('touchtest.title')}>
      {testing ? (
        <TouchTester t={t} settings={settings} />
      ) : (
        <TapButton className="xo-chip xo-chip--wide" onTap={() => setTesting(true)}>
          <Icon name="touch" size={18} /> {t('xo.tryBoard')}
        </TapButton>
      )}
    </Section>
  );
  const gridMenu = (list) => (
    <div className="xo-grid">
      {list.map((entry) => (
        <Tool key={entry.id} icon={entry.icon} label={t(entry.label)} active={tool === entry.id} onTap={() => pick(entry.id)} />
      ))}
    </div>
  );
  const head = (title) => (
    <div className="xo-pop__head">
      <strong>{title}</strong>
      <TapButton className="xo-pop__done" onTap={close}>
        {t('xo.done')}
      </TapButton>
    </div>
  );

  let panel = null;
  if (menu?.name === 'pen') {
    panel = (
      <>
        {head(t('ws.tool.pen'))}
        {colorBlock}
        {widthBlock}
        {backBlock}
        {fingerBlock}
        {palmBlock}
        <TapButton className={`xo-chip xo-chip--wide${draw.shapeAssist ? ' is-on' : ''}`} onTap={draw.toggleShapeAssist}>
          {draw.shapeAssist ? <Icon name="check" size={18} /> : null}
          {t('ws.shapes.label')}
        </TapButton>
      </>
    );
  } else if (menu?.name === 'highlighter') {
    panel = (
      <>
        {head(t('ws.tool.highlighter'))}
        {colorBlock}
        {widthBlock}
      </>
    );
  } else if (menu?.name === 'eraser') {
    panel = (
      <>
        {head(t('ws.tool.eraser'))}
        {eraserSizes}
        {onClearPage ? (
          <TapButton
            className="xo-chip xo-chip--wide xo-chip--danger"
            onTap={() => {
              onClearPage();
              close();
            }}
          >
            <Icon name="trash" size={18} /> {t('xo.clearPage')}
          </TapButton>
        ) : null}
        {palmBlock}
        {testBlock}
      </>
    );
  } else if (menu?.name === 'text') {
    panel = (
      <>
        {head(t('ws.tool.text'))}
        {colorBlock}
      </>
    );
  } else if (menu?.name === 'shapes') {
    panel = (
      <>
        {head(t('xo.shapes'))}
        {gridMenu(SHAPES)}
        {colorBlock}
        {widthBlock}
      </>
    );
  } else if (menu?.name === 'geo') {
    panel = (
      <>
        {head(t('xo.geometry'))}
        {gridMenu(GEOMETRY)}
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
        {colorBlock}
      </>
    );
  } else if (menu?.name === 'present') {
    panel = (
      <>
        {head(t('xo.present'))}
        {gridMenu(PRESENT)}
      </>
    );
  }

  return (
    <div className="xo-bar" role="toolbar" aria-label={t('ws.tools.label')}>
      <div className="xo-bar__row">
        <Tool icon="cursor" label={t('ws.tool.select')} active={enabled && tool === 'select'} disabled={!enabled} onTap={() => { pick('select'); close(); }} />
        <Tool icon="pen" label={t('ws.tool.pen')} dot={style.color} active={enabled && tool === 'pen'} disabled={!enabled} onTap={openFor('pen', 'pen')} />
        <Tool icon="marker" label={t('ws.tool.highlighter')} active={enabled && tool === 'highlighter'} disabled={!enabled} onTap={openFor('highlighter', 'highlighter')} />
        <Tool icon="eraser" label={t('ws.tool.eraser')} active={enabled && tool === 'eraser'} disabled={!enabled} onTap={openFor('eraser', 'eraser')} />
        <Tool icon="textTool" label={t('ws.tool.text')} active={enabled && tool === 'text'} disabled={!enabled} onTap={openFor('text', 'text')} />
        <Tool icon={shape?.icon || 'shapes'} label={t('xo.shapes')} active={enabled && Boolean(shape)} disabled={!enabled} onTap={openFor('shapes', shape ? null : 'line')} />
        <Tool icon={geo?.icon || 'angle'} label={t('xo.geometry')} active={enabled && Boolean(geo)} disabled={!enabled} onTap={openFor('geo')} />
        <Tool icon={pres?.icon || 'laser'} label={t('xo.present')} active={enabled && Boolean(pres)} disabled={!enabled} onTap={openFor('present')} />
        <span className="xo-bar__sep" />
        <Tool icon="board" label={t('ws.tool.board')} active={enabled && boardOpen} disabled={!enabled} onTap={() => { close(); onToggleBoard(); }} />
        <Tool icon="calculator" label={t('calc.title')} active={calcOpen} disabled={!enabled} onTap={() => { close(); onToggleCalc(); }} />
        <span className="xo-bar__sep" />
        <Tool icon="chevronUp" label={t('xo.hide')} onTap={() => { close(); onHide(); }} />
      </div>
      {panel ? (
        <Popover anchor={menu.anchor} onClose={close} width={420}>
          {panel}
        </Popover>
      ) : null}
    </div>
  );
}

export default memo(AnnotBar);
