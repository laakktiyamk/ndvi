import { create } from 'zustand';
import type { IField, IWeather, MergedNdviEntry, ICropParcel, ICropParcelStats } from '../types';
import { getFields } from '../services/fieldService';
import { getDatesForGeometry, fetchImagesByIds } from '../services/ndviService';
import { getWeatherForGeometry } from '../services/weatherService';
import { deleteField as deleteFieldService } from '../services/fieldService';
import { getGrowingSeason } from '../services/growingSeasonService';
import type { IGrowingSeason } from '../services/growingSeasonService';
import i18n from '../i18n/i18n';
import { fetchCropParcelsByGeometry } from '../services/cropParcelsService';


interface AppState {
  // ── Fields (lista) ──────────────────────────────
  fields: IField[];
  fieldsFetched: boolean;
  fieldsLoading: boolean;
  fieldsError: string | null;
  selectedFieldId: string | null;
  recentFieldIds: string[];
  deleteField: (id: string) => Promise<boolean>;

  // ── Aktiivinen AOI:n NDVI-data ───────────────────
  activeGeometryHash: string | null;
  ndviEntries: MergedNdviEntry[];
  imagesLoading: boolean;
  imagesError: string | null;

  // ── Säätiedot ────────────────────────────────────
  weatherData: IWeather[];
  weatherLoading: boolean;
  weatherError: string | null;

  // ── Kasvukausi ───────────────────────────────────
  growingSeason: IGrowingSeason | null;
  growingSeasonLoading: boolean;
  growingSeasonError: string | null;

  // ── GeoJSON-syöte ────────────────────────────────
  geoJsonInput: string;
  validGeoJson: object | null;
  startDate: string;

  // ── UI-tila ──────────────────────────────────────
  newFieldAdded: boolean;
  selectedYear: number | null; // NDVI-kuvien ja sään yhteinen vuosi
  imageExpanded: boolean;      // NDVI-kuvan suurennus (desktop)

  // ── Actionit ─────────────────────────────────────
  fetchFields: () => Promise<void>;
  setSelectedField: (id: string | null) => void;
  fetchImagesForField: (
    field: IField,
    startDate: string,
    endDate: string
  ) => Promise<void>;
  fetchImagesForGeometry: (
    geometry: object,
    startDate: string,
    endDate: string,
    name?: string,
    cropParcels?: ICropParcel[]
  ) => Promise<string | null>;
  fetchGrowingSeason: () => Promise<void>;
  setGeoJsonInput: (text: string) => void;
  setValidGeoJson: (gj: object | null) => void;
  setStartDate: (d: string) => void;
  setNewFieldAdded: (v: boolean) => void;
  setSelectedYear: (year: number | null) => void;
  setImageExpanded: (v: boolean) => void;
  resetFields: () => void;

  // ── Kasvulohkot ──────────────────────────────────
  cropParcels: ICropParcel[];
  cropParcelsCache: Record<string, ICropParcel[]>; // avain: `${fieldId}:${vuosi}`
  fetchCropParcelsForYear: (fieldId: string, year: number) => Promise<void>;
  /** Kaikki kaudet, suodatus vuodella komponentissa */
  cropParcelStats: ICropParcelStats[];
  /** Valittu kasvulohko, avain parcelKey(peruslohkotunnus, lohkonumero) */
  selectedParcelKey: string | null;
  /** Toggle: sama avain uudelleen → valinta pois */
  toggleSelectedParcel: (key: string | null) => void;
}

const MAX_PARCEL_YEAR = 2025; // uusin vuosi, jolta kasvulohkoja on kannassa
let latestParcelKey = '';     // suojaa hitaan vastauksen ylikirjoitukselta
let latestImagesKey = '';     // viimeksi pyydetty pelto; vanhentuneet vastaukset hylätään

export const useAppStore = create<AppState>((set, get) => ({
  fields: [],
  fieldsFetched: false,
  fieldsLoading: false,
  fieldsError: null,
  selectedFieldId: null,
  recentFieldIds: [],

  activeGeometryHash: null,
  ndviEntries: [],
  imagesLoading: false,
  imagesError: null,

  cropParcels: [],
  cropParcelsCache: {},
  cropParcelStats: [],
  selectedParcelKey: null,
  weatherData: [],
  weatherLoading: false,
  weatherError: null,

  growingSeason: null,
  growingSeasonLoading: false,
  growingSeasonError: null,

  geoJsonInput: '',
  validGeoJson: null,
  startDate: `${new Date().getFullYear()}-04-01`,

  newFieldAdded: false,
  selectedYear: null,
  imageExpanded: false,

  fetchFields: async () => {
    if (get().fieldsFetched) return;
    set({ fieldsLoading: true, fieldsError: null });
    try {
      const res = await getFields();
      set({ fields: res.data, fieldsFetched: true, fieldsLoading: false });
    } catch (err: unknown) {
      set({
        fieldsError: err instanceof Error ? err.message : i18n.t('fetchFailed'),
        fieldsLoading: false,
      });
    }
  },

  setSelectedField: (id) => {
    const changed = id !== get().selectedFieldId;
    set({
      selectedFieldId: id,
      // Uusi pelto → vuosi ja lohkovalinta nollataan
      ...(changed ? { selectedYear: null, selectedParcelKey: null } : {}),
    });
    if (!id) return;
    set((state) => ({
      recentFieldIds: [id, ...state.recentFieldIds.filter((x) => x !== id)].slice(0, 5),
    }));
  },

  fetchImagesForField: async (field, startDate, endDate) => {
    if (get().activeGeometryHash === field.id) return;
    // Sama pelto on jo haussa (esim. StrictMode ajaa effectin kahdesti)
    if (get().imagesLoading && latestImagesKey === field.id) return;

    latestImagesKey = field.id;
    const isLatest = () => latestImagesKey === field.id;

    set({ imagesLoading: true, imagesError: null });
    try {
      const datesRes = await getDatesForGeometry(field.geometry, startDate, endDate);
      if (!isLatest()) return;
      const ids = datesRes.dates.map((d) => d.sentinelid);

      const imagesRes = await fetchImagesByIds(ids);
      if (!isLatest()) return;
      const imagesById = imagesRes.data;

      const merged: MergedNdviEntry[] = datesRes.dates.map((d) => ({
        sentinelid: d.sentinelid,
        generationtime: d.generationtime,
        stats: d.stats,
        image: imagesById[d.sentinelid],
        clearFraction: d.clearFraction,
      }));

      set({
        activeGeometryHash: field.id,
        ndviEntries: merged,
        imagesLoading: false,
        cropParcels: field.kasvulohkot ?? [],
        cropParcelStats: datesRes.cropParcelStats ?? [],
      });

      set({ weatherLoading: true, weatherError: null });
      getWeatherForGeometry(field.id)
        .then((data) => {
          if (isLatest()) set({ weatherData: data, weatherLoading: false });
        })
        .catch((e: unknown) => {
          if (!isLatest()) return;
          set({
            weatherError: e instanceof Error ? e.message : i18n.t('weatherFailed'),
            weatherLoading: false,
          });
        });

    } catch (e: unknown) {
      if (!isLatest()) return;   // vanhan pellon virhe ei saa näkyä uudessa
      set({
        imagesLoading: false,
        imagesError: e instanceof Error ? e.message : i18n.t('fetchFailed'),
      });
    }
  },

  fetchImagesForGeometry: async (geometry, startDate, endDate, name, cropParcels) => {
    if (get().imagesLoading) return null;
    set({ imagesLoading: true, imagesError: null });
    try {
      const datesRes = await getDatesForGeometry(
        geometry, startDate, endDate, name, cropParcels
      );
      const ids = datesRes.dates.map((d) => d.sentinelid);

      const imagesRes = await fetchImagesByIds(ids);
      const imagesById = imagesRes.data;

      const merged: MergedNdviEntry[] = datesRes.dates.map((d) => ({
        sentinelid: d.sentinelid,
        generationtime: d.generationtime,
        stats: d.stats,
        image: imagesById[d.sentinelid],
        name,
        clearFraction: d.clearFraction,
      }));

      set({
        activeGeometryHash: datesRes.id,
        ndviEntries: merged,
        imagesLoading: false,
        fieldsFetched: false,
        cropParcels: cropParcels ?? [],
        cropParcelStats: datesRes.cropParcelStats ?? [],
        selectedParcelKey: null,
      });

      set({ weatherLoading: true, weatherError: null });
      getWeatherForGeometry(datesRes.id)
        .then((data) => set({ weatherData: data, weatherLoading: false }))
        .catch((e: unknown) => set({
          weatherError: e instanceof Error ? e.message : i18n.t('weatherFailed'),
          weatherLoading: false,
        }));

      return datesRes.id;
    } catch (e: unknown) {
      set({
        imagesLoading: false,
        imagesError: e instanceof Error ? e.message : i18n.t('fetchFailed'),
      });
      return null;
    }
  },

  fetchCropParcelsForYear: async (fieldId, year) => {
    const queryYear = Math.min(year, MAX_PARCEL_YEAR);
    const key = `${fieldId}:${queryYear}`;
    latestParcelKey = key;

    const cached = get().cropParcelsCache[key];
    if (cached) {
      set({ cropParcels: cached });
      return;
    }

    const field = get().fields.find((f) => f.id === fieldId);
    if (!field) return;

    try {
      const parcels = await fetchCropParcelsByGeometry(
        field.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
        queryYear
      );
      set((state) => ({
        cropParcelsCache: { ...state.cropParcelsCache, [key]: parcels },
        // Näytetään vain, jos tämä on yhä viimeisin pyyntö
        ...(latestParcelKey === key ? { cropParcels: parcels } : {}),
      }));
    } catch (e) {
      console.warn(`Kasvulohkohaku epäonnistui (${key})`, e);
    }
  },

  fetchGrowingSeason: async () => {
    set({ growingSeasonLoading: true, growingSeasonError: null });
    try {
      const data = await getGrowingSeason();
      set({ growingSeason: data, growingSeasonLoading: false });
    } catch (e: unknown) {
      set({
        growingSeasonError: e instanceof Error ? e.message : i18n.t('fetchFailed'),
        growingSeasonLoading: false,
      });
    }
  },

  setGeoJsonInput: (text) => set({ geoJsonInput: text }),
  setValidGeoJson: (gj) => set({ validGeoJson: gj }),
  setStartDate: (d) => set({ startDate: d }),
  setNewFieldAdded: (v) => set({ newFieldAdded: v }),
  setSelectedYear: (year) => set({ selectedYear: year }),
  setImageExpanded: (v) => set({ imageExpanded: v }),

  toggleSelectedParcel: (key) =>
    set((state) => ({
      selectedParcelKey: key && state.selectedParcelKey !== key ? key : null,
    })),

  resetFields: () =>
    set({
      fields: [],
      fieldsFetched: false,
      fieldsError: null,
      selectedFieldId: null,
      recentFieldIds: [],
      activeGeometryHash: null,
      ndviEntries: [],
      imagesLoading: false,
      imagesError: null,
      cropParcels: [],
      weatherData: [],
      weatherLoading: false,
      weatherError: null,
      startDate: `${new Date().getFullYear()}-04-01`,
      newFieldAdded: false,
      selectedYear: null,
      imageExpanded: false,
      cropParcelsCache: {},
      cropParcelStats: [],
      selectedParcelKey: null,
    }),

  deleteField: async (id) => {
    try {
      await deleteFieldService(id);

      if (get().selectedFieldId === id) {
        set({
          selectedFieldId: null,
          activeGeometryHash: null,
          ndviEntries: [],
          cropParcels: [],
          weatherData: [],
          cropParcelStats: [],
          selectedParcelKey: null,
        });
      }

      set((state) => ({
        fields: state.fields.filter((f) => f.id !== id),
        recentFieldIds: state.recentFieldIds.filter((x) => x !== id),
      }));

      return true;
    } catch (err: unknown) {
      console.error('deleteField error:', err);
      return false;
    }
  },
}));