/** Per-stem display metadata, shared by the mixer UI and video exports. */

export const STEM_LABEL: Record<string, string> = {
  vocals: 'Vocals',
  drums: 'Drums',
  bass: 'Bass',
  other: 'Other',
  instrumental: 'Instrumental',
};

// A colour per stem so a glance at the waveforms tells you which row is which.
export const STEM_COLOR: Record<string, string> = {
  vocals: '#f0883e',
  drums: '#e5534b',
  bass: '#3fb950',
  other: '#a371f7',
  instrumental: '#2f81f7',
};
