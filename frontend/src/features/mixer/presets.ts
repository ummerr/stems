/**
 * Mix presets — one-click mute combinations for the things people actually use a
 * stem splitter for (sing over the backing track, learn a bassline, transcribe a
 * vocal). A preset is expressed as "which stems stay audible"; everything else is
 * muted. Presets that reference a stem this project doesn't have are hidden, so
 * a 2-stem split shows a smaller set than a 4-stem one.
 */

export interface MixPreset {
  id: string;
  label: string;
  hint: string;
  /** Stems left audible. `null` means "all of them" (the neutral full mix). */
  audible: string[] | null;
}

export const MIX_PRESETS: MixPreset[] = [
  { id: 'full', label: 'Full mix', hint: 'Every stem audible', audible: null },
  {
    id: 'karaoke',
    label: 'Karaoke',
    hint: 'Backing track only — vocals muted',
    audible: ['drums', 'bass', 'other', 'instrumental'],
  },
  {
    id: 'acapella',
    label: 'Acapella',
    hint: 'Vocals alone',
    audible: ['vocals'],
  },
  {
    id: 'rhythm',
    label: 'Rhythm',
    hint: 'Drums and bass — the pocket',
    audible: ['drums', 'bass'],
  },
  {
    id: 'nodrums',
    label: 'No drums',
    hint: 'Play along on kit',
    audible: ['vocals', 'bass', 'other', 'instrumental'],
  },
];

/**
 * A preset is applicable when it would leave at least one stem audible and would
 * actually mute something — otherwise it is either a no-op or silence, and
 * showing it just adds a dead button.
 */
export function isApplicable(preset: MixPreset, available: string[]): boolean {
  if (preset.audible === null) return true;
  const audible = available.filter((id) => preset.audible?.includes(id));
  return audible.length > 0 && audible.length < available.length;
}

export function applicablePresets(available: string[]): MixPreset[] {
  return MIX_PRESETS.filter((p) => isApplicable(p, available));
}

/** Resolve a preset to the mute state for every available stem. */
export function resolvePreset(preset: MixPreset, available: string[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const id of available) {
    out[id] = preset.audible === null ? false : !preset.audible.includes(id);
  }
  return out;
}

/** Which preset (if any) the current mute state corresponds to — used to light
 *  up the active chip when the user arrives at a preset by hand. */
export function matchPreset(
  muted: Record<string, boolean>,
  available: string[],
): MixPreset | null {
  for (const preset of applicablePresets(available)) {
    const target = resolvePreset(preset, available);
    if (available.every((id) => (target[id] ?? false) === (muted[id] ?? false))) return preset;
  }
  return null;
}
