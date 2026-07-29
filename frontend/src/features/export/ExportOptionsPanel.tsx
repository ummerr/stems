import type { ExportFormat, ExportOptions, QualityPreset } from '../../types';

const QUALITY_LABEL: Record<QualityPreset, string> = {
  standard: 'Standard',
  high: 'High',
  max: 'Max',
};

const TEMPOS = [0.5, 0.75, 1, 1.25, 1.5, 2];

// Lossless formats have no quality knob to show.
const LOSSLESS: ExportFormat[] = ['wav', 'flac'];

interface Props {
  format: ExportFormat;
  options: ExportOptions;
  onChange: (next: ExportOptions) => void;
}

/** Advanced export knobs: quality preset, loudness normalization, fades.
 *  Loudness/fades shape the mix export only — stem saves stay faithful. */
export function ExportOptionsPanel({ format, options, onChange }: Props) {
  const set = (patch: Partial<ExportOptions>) => onChange({ ...options, ...patch });

  return (
    <div className="card export-options" role="region" aria-label="Export options">
      {!LOSSLESS.includes(format) && (
        <div className="export-option-row">
          <span className="export-option-label">Quality</span>
          <div className="format-toggle" role="group" aria-label="Encoding quality">
            {(Object.keys(QUALITY_LABEL) as QualityPreset[]).map((q) => (
              <button
                key={q}
                className={options.quality === q ? 'active' : ''}
                onClick={() => set({ quality: q })}
              >
                {QUALITY_LABEL[q]}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="export-option-row">
        <label className="export-option-label" htmlFor="opt-loudnorm">
          <input
            id="opt-loudnorm"
            type="checkbox"
            checked={options.loudnessNormalize}
            onChange={(e) => set({ loudnessNormalize: e.target.checked })}
          />{' '}
          Normalize loudness
        </label>
        <span className="export-option-control">
          <input
            className="export-num"
            type="number"
            min={-30}
            max={-8}
            step={1}
            value={options.loudnessTargetLufs}
            disabled={!options.loudnessNormalize}
            onChange={(e) => set({ loudnessTargetLufs: Number(e.target.value) })}
            aria-label="Loudness target in LUFS"
          />
          <span className="faint">LUFS</span>
        </span>
      </div>

      <div className="export-option-row">
        <span className="export-option-label">Fade in / out</span>
        <span className="export-option-control">
          <input
            className="export-num"
            type="number"
            min={0}
            max={30}
            step={0.5}
            value={options.fadeInSeconds}
            onChange={(e) => set({ fadeInSeconds: Math.max(0, Number(e.target.value)) })}
            aria-label="Fade in seconds"
          />
          <span className="faint">/</span>
          <input
            className="export-num"
            type="number"
            min={0}
            max={30}
            step={0.5}
            value={options.fadeOutSeconds}
            onChange={(e) => set({ fadeOutSeconds: Math.max(0, Number(e.target.value)) })}
            aria-label="Fade out seconds"
          />
          <span className="faint">sec</span>
        </span>
      </div>

      <div className="export-option-row">
        <span className="export-option-label">Tempo</span>
        <select
          className="format-select"
          value={String(options.tempo)}
          onChange={(e) => set({ tempo: Number(e.target.value) })}
          aria-label="Export tempo (pitch preserved)"
          title="Change speed without changing pitch"
        >
          {TEMPOS.map((s) => (
            <option key={s} value={String(s)}>
              {s}×
            </option>
          ))}
        </select>
      </div>

      <div className="export-option-row">
        <span className="export-option-label">Pitch</span>
        <span className="export-option-control">
          <input
            className="export-num"
            type="number"
            min={-12}
            max={12}
            step={1}
            value={options.pitchSemitones}
            onChange={(e) =>
              set({ pitchSemitones: Math.max(-12, Math.min(12, Number(e.target.value))) })
            }
            aria-label="Pitch shift in semitones (duration preserved)"
            title="Shift pitch without changing speed"
          />
          <span className="faint">st</span>
        </span>
      </div>

      <div className="faint export-option-note">
        Loudness, fades, tempo and pitch apply to “Export mix”. Stem saves are untouched copies.
      </div>
    </div>
  );
}
