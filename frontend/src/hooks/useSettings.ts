import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { SettingsInfo } from '../types';

/** Loads persisted user settings once, so screens can honor saved defaults. */
export function useSettings(): SettingsInfo | null {
  const [settings, setSettings] = useState<SettingsInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .getSettings()
      .then((s) => {
        if (!cancelled) setSettings(s);
      })
      .catch(() => {
        // Non-fatal — screens fall back to built-in defaults.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return settings;
}
