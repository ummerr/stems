import { describe, expect, it } from 'vitest';
import { MIX_PRESETS, applicablePresets, matchPreset, resolvePreset } from './presets';

const FOUR = ['vocals', 'drums', 'bass', 'other'];
const TWO = ['vocals', 'instrumental'];

const byId = (id: string) => MIX_PRESETS.find((p) => p.id === id)!;

describe('applicablePresets', () => {
  it('offers the full four-stem set for a four-stem split', () => {
    const ids = applicablePresets(FOUR).map((p) => p.id);
    expect(ids).toEqual(['full', 'karaoke', 'acapella', 'rhythm', 'nodrums']);
  });

  it('hides presets that need stems a two-stem split does not have', () => {
    const ids = applicablePresets(TWO).map((p) => p.id);
    // Rhythm needs drums+bass; "no drums" would mute nothing here.
    expect(ids).toEqual(['full', 'karaoke', 'acapella']);
  });

  it('never offers a preset that would mute everything', () => {
    for (const preset of applicablePresets(['vocals'])) {
      const muted = resolvePreset(preset, ['vocals']);
      expect(Object.values(muted).some((m) => !m)).toBe(true);
    }
  });
});

describe('resolvePreset', () => {
  it('karaoke mutes only the vocals', () => {
    expect(resolvePreset(byId('karaoke'), FOUR)).toEqual({
      vocals: true,
      drums: false,
      bass: false,
      other: false,
    });
  });

  it('acapella leaves only the vocals audible', () => {
    expect(resolvePreset(byId('acapella'), FOUR)).toEqual({
      vocals: false,
      drums: true,
      bass: true,
      other: true,
    });
  });

  it('full mix unmutes everything', () => {
    expect(resolvePreset(byId('full'), FOUR)).toEqual({
      vocals: false,
      drums: false,
      bass: false,
      other: false,
    });
  });
});

describe('matchPreset', () => {
  it('recognises a mix the user built by hand', () => {
    const muted = { vocals: true, drums: false, bass: false, other: false };
    expect(matchPreset(muted, FOUR)?.id).toBe('karaoke');
  });

  it('returns full mix when nothing is muted', () => {
    const muted = { vocals: false, drums: false, bass: false, other: false };
    expect(matchPreset(muted, FOUR)?.id).toBe('full');
  });

  it('returns null for a combination no preset describes', () => {
    const muted = { vocals: true, drums: true, bass: false, other: false };
    expect(matchPreset(muted, FOUR)).toBeNull();
  });
});
