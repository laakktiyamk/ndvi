// ─── kunnat ──────────────────────────────────────
export interface IMunicipalityListItem {
  kunta: string; // kuntakoodi, esim. "005"
  nimi: string;
  bbox: [number, number, number, number]; // [minX, minY, maxX, maxY] (lng, lat)
}

export interface IMunicipality extends IMunicipalityListItem {
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
}

// ─── CropParcel ──────────────────────────────────────
export interface ICropParcel {
  tunnus: string;
  lohkonumero: string;
  kasvikoodi: string;  
  pinta_ala: number;
  luomuviljely: string;
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown[];
  };
}

// ─── Field ───────────────────────────────────────────
export interface IField {
  _id: string;
  id: string;
  name: string;
  area: number;
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown[];
  };
  kasvulohkot?: ICropParcel[];  // ← lisäys
}

// ─── NDVI ────────────────────────────────────────────

export interface NdviImage {
  _id: string;
  id: string;
  average: number;
  max: number;
  min: number;
  std: number;
  image: {
    dataUrl: string;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  scale: { color: string; amount: number; from: number }[];
}

export interface INdviResult {
  _id: string;
  sentinelid: string;
  fieldId: string;
  date: string;
  ndviMean: number;
  ndviMin: number;
  ndviMax: number;
  ndviStd: number;
  classPercentages: Record<string, number>;
  createdAt: string;
}

// ─── Dates (per-päivä stats + sentinelid) ────────────
export interface DateEntry {
  generationtime: string;
  sentinelid: string;
  stats: {
    average: number;
    max: number;
    min: number;
    std: number;
  };
}

// ─── Yhdistetty näkymämalli: dates + images ──────────
export interface MergedNdviEntry {
  sentinelid: string;
  generationtime: string;
  stats: { average: number; max: number; min: number; std: number };
  image: NdviImage | undefined;
  name?: string;
}

export interface IWeather {
  _id: string;
  sentinelid: string;
  fieldId: string;
  date: string;
  temperature_2m_mean: number | null;
  temperature_2m_max: number | null;
  temperature_2m_min: number | null;
  relative_humidity_2m_mean: number | null;
  precipitation_sum: number | null;
  wind_speed_10m_mean: number | null;
  windspeed_10m_max: number | null;
  shortwave_radiation_sum: number | null;
  et0_fao_evapotranspiration: number | null;
  createdAt: string;
}

export type Lang = 'fi' | 'en';

/** Yhden päivän NDVI-keskiarvo kasvulohkolle. */
export interface ICropParcelStatPoint {
  date: string; // "YYYY-MM-DD"
  mean: number;
}

/** Kasvulohkon NDVI-tilastot yhdeltä kaudelta. */
export interface ICropParcelStats {
  peruslohkotunnus: string;
  lohkonumero: string;
  /** Tilastokausi merkkijonona, esim. "2026" (käyttää 2025:n lohkoja). */
  vuosi: string;
  kasvikoodi?: string;
  stats: ICropParcelStatPoint[];
}

export interface DateEntry {
  generationtime: string;
  sentinelid: string;
  stats: {
    average: number;
    max: number;
    min: number;
    std: number;
  };
  /** Pellon pilvetön osuus 0–1; puuttuu ennen pilvimaskia haetusta datasta. */
  clearFraction?: number;
}

export interface MergedNdviEntry {
  sentinelid: string;
  generationtime: string;
  stats: { average: number; max: number; min: number; std: number };
  image: NdviImage | undefined;
  name?: string;
  /** Pellon pilvetön osuus 0–1; puuttuu ennen pilvimaskia haetusta datasta. */
  clearFraction?: number;
}

