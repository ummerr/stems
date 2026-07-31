/** Per-stem display metadata, shared by the mixer UI and video exports. */

export const STEM_LABEL: Record<string, string> = {
  vocals: 'Vocals',
  drums: 'Drums',
  bass: 'Bass',
  other: 'Other',
  instrumental: 'Instrumental',
};

// A colour per stem so a glance at the waveforms tells you which row is which.
// Saturated CRT hues — they have to hold up against the black LCD wells in the
// mixer, and they carry through to the video exports.
export const STEM_COLOR: Record<string, string> = {
  vocals: '#e0c018',
  drums: '#e03018',
  bass: '#18e018',
  other: '#d018e0',
  instrumental: '#18d0e0',
};
