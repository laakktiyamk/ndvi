import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import { apiClient } from '../api/client';

interface CropTypeItem {
  kasvikoodi: string;
  color: string | null;
}

interface CropTypeState {
  colorMap: Map<string, string>;
  loaded: boolean;
  loading: boolean;
  fetchCropTypes: () => Promise<void>;
}

// Varaväri koodille, jolla ei ole väriä kannassa (sama logiikka kuin aiemmin dialogissa)
const fallbackColor = (kasvikoodi: string): string => {
  let hash = 0;
  for (const char of kasvikoodi) hash = char.charCodeAt(0) + ((hash << 5) - hash);
  return `hsl(${Math.abs(hash) % 360}, 65%, 55%)`;
};

export const useCropTypeStore = create<CropTypeState>((set, get) => ({
  colorMap: new Map(),
  loaded: false,
  loading: false,

  // Haetaan kerran koko sovellukselle; uudet kutsut eivät tee uutta pyyntöä
  fetchCropTypes: async () => {
    if (get().loaded || get().loading) return;
    set({ loading: true });
    try {
      const res = await apiClient.get<CropTypeItem[]>('/api/fields/crop-types');
      const map = new Map<string, string>();
      for (const ct of res.data) {
        if (ct.color) map.set(String(ct.kasvikoodi), ct.color);
      }
      set({ colorMap: map, loaded: true });
    } catch {
      // Haku epäonnistui: käytetään varavärejä, yritetään uudelleen seuraavalla kutsulla
    } finally {
      set({ loading: false });
    }
  },
}));

// Komponenteille: const getCropColor = useCropColor(); getCropColor("6130")
export function useCropColor() {
  const colorMap = useCropTypeStore((s) => s.colorMap);
  const fetchCropTypes = useCropTypeStore((s) => s.fetchCropTypes);

  useEffect(() => {
    void fetchCropTypes();
  }, [fetchCropTypes]);

  return useCallback(
    (kasvikoodi: string | number): string =>
      colorMap.get(String(kasvikoodi)) ?? fallbackColor(String(kasvikoodi)),
    [colorMap]
  );
}