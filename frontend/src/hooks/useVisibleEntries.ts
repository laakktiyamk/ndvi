import { useMemo } from 'react';
import { useAppStore } from '../store/appStore';
import { useAuthStore } from '../store/authStore';
import { filterEntries } from '../utils/filterEntries';
import type { MergedNdviEntry } from '../types';

/**
 * Aktiivisen pellon NDVI-päivät käyttäjän asetusten mukaan suodatettuna.
 *
 * @remarks
 * Raakadata pysyy storessa (`ndviEntries`); suodatus lasketaan uudelleen
 * vain, kun data tai selkeysraja muuttuu.
 */
export function useVisibleEntries(): MergedNdviEntry[] {
  const entries = useAppStore(s => s.ndviEntries);
  const minClear = useAuthStore(s => s.minClearFraction);
  return useMemo(() => filterEntries(entries, minClear), [entries, minClear]);
}