import { useEffect, useMemo, useRef } from 'react';
import {
  EQ_FREQUENCIES,
  EQ_PRESETS,
  EQ_RANGE_DB,
  bandLabel,
  eqCurve,
  matchEqPreset,
  resolveEqPreset,
} from '../../lib/equalizer';
import type { EqState } from './useTransport';

const CURVE_STEPS = 76;
const CURVE_H = 32;

interface Props {
  eq: EqState;
  onToggle: (on: boolean) => void;
  onBand: (index: number, db: number) => void;
  onPreamp: (db: number) => void;
  onCurve: (preamp: number, bands: number[]) => void;
  onReset: () => void;
  /** Announce changes to assistive tech via the mixer's live region. */
  announce: (message: string) => void;
}

function fmtDb(db: number): string {
  const r = Math.round(db * 10) / 10;
  return `${r > 0 ? '+' : ''}${r.toFixed(1)}`;
}

/** The response curve, drawn into the LCD well above the sliders. */
function CurveDisplay({ bands, enabled }: { bands: number[]; enabled: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const curve = useMemo(() => eqCurve(bands, CURVE_STEPS), [bands]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = CURVE_STEPS;
    canvas.height = CURVE_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const styles = getComputedStyle(document.documentElement);
    const cssVar = (n: string, f: string) => styles.getPropertyValue(n).trim() || f;

    ctx.clearRect(0, 0, CURVE_STEPS, CURVE_H);
    // 0 dB reference line
    ctx.fillStyle = cssVar('--lcd-dim', '#0a7a0a');
    for (let x = 0; x < CURVE_STEPS; x += 2) ctx.fillRect(x, CURVE_H / 2, 1, 1);

    ctx.fillStyle = enabled ? cssVar('--lcd', '#18e018') : cssVar('--lcd-dim', '#0a7a0a');
    for (let x = 0; x < CURVE_STEPS; x++) {
      const db = curve[x] ?? 0;
      const y = Math.round(CURVE_H / 2 - (db / EQ_RANGE_DB) * (CURVE_H / 2 - 1));
      ctx.fillRect(x, Math.max(0, Math.min(CURVE_H - 1, y)), 1, 1);
    }
  }, [curve, enabled]);

  return <canvas ref={ref} className="eq-curve" aria-hidden />;
}

/** Winamp's graphic equalizer: preamp, ten bands, presets, and the response
 *  curve. These are real BiquadFilterNodes on the master bus — the sliders
 *  change what you hear, they are not decoration. */
export function EqualizerPanel({
  eq,
  onToggle,
  onBand,
  onPreamp,
  onCurve,
  onReset,
  announce,
}: Props) {
  const activePreset = useMemo(
    () => matchEqPreset(eq.preamp, eq.bands),
    [eq.preamp, eq.bands],
  );

  return (
    <div className="eq card">
      <div className="eq-head">
        <button
          className={`btn eq-power ${eq.enabled ? 'active' : ''}`}
          onClick={() => {
            onToggle(!eq.enabled);
            announce(eq.enabled ? 'Equalizer off' : 'Equalizer on');
          }}
          aria-pressed={eq.enabled}
          title="Bypass or engage the equalizer"
        >
          {eq.enabled ? 'On' : 'Off'}
        </button>

        <CurveDisplay bands={eq.bands} enabled={eq.enabled} />

        <select
          className="format-select eq-preset"
          value={activePreset?.id ?? ''}
          onChange={(e) => {
            const preset = EQ_PRESETS.find((p) => p.id === e.target.value);
            if (!preset) return;
            const { preamp, bands } = resolveEqPreset(preset);
            onCurve(preamp, bands);
            announce(`${preset.label} equalizer preset`);
          }}
          aria-label="Equalizer preset"
          title="Load a preset curve"
        >
          {!activePreset && <option value="">Custom</option>}
          {EQ_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>

        <button
          className="btn"
          onClick={() => {
            onReset();
            announce('Equalizer flattened');
          }}
          title="Return every band to 0 dB"
        >
          Flat
        </button>
      </div>

      <div className={`eq-sliders ${eq.enabled ? '' : 'eq-bypassed'}`}>
        <div className="eq-slot eq-slot-preamp">
          <input
            className="eq-fader"
            type="range"
            min={-EQ_RANGE_DB}
            max={EQ_RANGE_DB}
            step={0.5}
            value={eq.preamp}
            onChange={(e) => onPreamp(parseFloat(e.target.value))}
            aria-label="Preamp"
            aria-valuetext={`${fmtDb(eq.preamp)} decibels`}
            title={`Preamp ${fmtDb(eq.preamp)} dB`}
          />
          <span className="eq-label">Pre</span>
        </div>

        <div className="eq-divider" aria-hidden />

        {EQ_FREQUENCIES.map((hz, i) => (
          <div key={hz} className="eq-slot">
            <input
              className="eq-fader"
              type="range"
              min={-EQ_RANGE_DB}
              max={EQ_RANGE_DB}
              step={0.5}
              value={eq.bands[i] ?? 0}
              onChange={(e) => onBand(i, parseFloat(e.target.value))}
              aria-label={`${bandLabel(hz)} hertz`}
              aria-valuetext={`${fmtDb(eq.bands[i] ?? 0)} decibels`}
              title={`${bandLabel(hz)} Hz — ${fmtDb(eq.bands[i] ?? 0)} dB`}
            />
            <span className="eq-label">{bandLabel(hz)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
