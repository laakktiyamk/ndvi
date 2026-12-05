import type { MergedNdviEntry } from '../types';

/** Liukuvan mediaanin ikkuna (havaintoja, keskitetty). */
const MEDIAN_WINDOW = 5;
/** Kuinka paljon mediaania alempi arvo tulkitaan pilven/usvan notkahdukseksi. */
const MAX_DIP = 0.1;

/** Ikkunassa oltava vähintään näin monta havaintoa (pandas min_periods). */
const MIN_PERIODS = 3;

// Kentät, joista aikasarjasuodatus lukee arvot.
const getTime = (e: MergedNdviEntry): number => new Date(e.generationtime).getTime();
const getNdvi = (e: MergedNdviEntry): number | undefined => {
  const v = e.stats?.average;
  return Number.isFinite(v) ? v : undefined;
};

/**
 * Pudottaa päivät, joina pellosta on pilvetöntä alle `minClear`.
 *
 * @remarks
 * Päivä, jolta `clearFraction` puuttuu (haettu ennen pilvimaskia), näytetään,
 * koska sen pilvisyydestä ei ole tietoa.
 */
export function filterByClearFraction(
  entries: MergedNdviEntry[],
  minClear: number
): MergedNdviEntry[] {
  return entries.filter(e => e.clearFraction == null || e.clearFraction >= minClear);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Poistaa yksittäiset notkahdukset, joita SCL-maski ei tunnista (ohut pilvi, usva).
 *
 * @remarks
 * Sama sääntö kuin notebookissa (crop_classification.ipynb, solu 15):
 * `rolling(5, center=True, min_periods=3).median()`, poikkeama jos mediaani − NDVI > `maxDip`.
 * Kausi (vuosi) käsitellään erikseen. Reunoilla ikkuna lyhenee, mutta siinä on oltava
 * vähintään 3 havaintoa. Vain alaspäin, koska pilvi laskee NDVI:tä. Pisteet, joilta
 * NDVI puuttuu, eivät osallistu eivätkä putoa. Palauttaa pisteet alkuperäisessä järjestyksessä.
 */
export function filterByTimeSeries(
  entries: MergedNdviEntry[],
  maxDip: number = MAX_DIP
): MergedNdviEntry[] {
  const half = Math.floor(MEDIAN_WINDOW / 2);
  const dropped = new Set<MergedNdviEntry>();

  const bySeason = new Map<number, MergedNdviEntry[]>();
  for (const e of entries) {
    if (getNdvi(e) === undefined) continue;
    const year = new Date(getTime(e)).getFullYear();
    const list = bySeason.get(year) ?? [];
    list.push(e);
    bySeason.set(year, list);
  }

  for (const season of bySeason.values()) {
    season.sort((a, b) => getTime(a) - getTime(b));
    for (let i = 0; i < season.length; i++) {
      const window = season
        .slice(Math.max(0, i - half), i + half + 1)
        .map(e => getNdvi(e) as number);
      if (window.length < MIN_PERIODS) continue;
      const value = getNdvi(season[i]) as number;
      if (median(window) - value > maxDip) dropped.add(season[i]);
    }
  }

  return entries.filter(e => !dropped.has(e));
}

/**
 * Kaikki näkymän suodatukset yhdessä paikassa.
 * Järjestys: ensin selkeysraja, sitten aikasarjasuodatus jäljelle jääneistä.
 */
export function filterEntries(
  entries: MergedNdviEntry[],
  minClear: number
): MergedNdviEntry[] {
  return filterByTimeSeries(filterByClearFraction(entries, minClear));
}