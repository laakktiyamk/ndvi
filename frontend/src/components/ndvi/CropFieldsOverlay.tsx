// components/ndvi/CropFieldsOverlay.tsx
import { useEffect, useMemo } from 'react';
import type { ICropParcel } from '../../types';
import { cropParcelKey } from '../../utils/cropParcelChartUtils';
import { useCropTypeStore } from '../../store/cropTypeStore';

interface ImageBbox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Props {
  fields: ICropParcel[];
  bbox: ImageBbox;
  /** Valitun lohkon avain, cropParcelKey() */
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  // Koko boxin mitat
  width: number;
  height: number;
  // Kuvan todellinen sijainti boxin sisällä (objectFit: contain)
  offsetX: number;
  offsetY: number;
  imgWidth: number;
  imgHeight: number;
}

const getRings = (geometry: ICropParcel['geometry']): number[][][] => {
  if (geometry.type === 'Polygon') {
    return geometry.coordinates as number[][][];
  }
  return (geometry.coordinates as number[][][][]).flat();
};

// Varapaletti: käytetään, jos lohkolla ei ole kasvikoodia tai koodille ei ole väriä cropTypes-kokoelmassa
export const CROP_FIELD_COLORS = [
  '#4fc3f7', '#81c784', '#ffb74d', '#f06292',
  '#ce93d8', '#4db6ac', '#fff176', '#ff8a65',
];

/**
 * Väri per lohkoavain (cropParcelKey).
 * Ensisijaisesti kasvikoodin väri (cropTypes), muuten varapaletti järjestyksen mukaan.
 * Jaettu lähde: SVG-overlay, kartta, chip-lista ja chart käyttävät samaa väriä.
 */
export function getFieldColorMap(
  fields: ICropParcel[],
  colorMap: Map<string, string> = new Map()
): Record<string, string> {
  return Object.fromEntries(
    fields.map((f, i) => {
      const code = f.kasvikoodi != null ? String(f.kasvikoodi) : null;
      const color = (code && colorMap.get(code)) || CROP_FIELD_COLORS[i % CROP_FIELD_COLORS.length];
      return [cropParcelKey(f), color];
    })
  );
}

/** Hook komponenteille: päivittyy automaattisesti, kun kasvien värit latautuvat. */
export function useFieldColorMap(fields: ICropParcel[]): Record<string, string> {
  const colorMap = useCropTypeStore((s) => s.colorMap);
  const fetchCropTypes = useCropTypeStore((s) => s.fetchCropTypes);

  useEffect(() => {
    void fetchCropTypes();
  }, [fetchCropTypes]);

  return useMemo(() => getFieldColorMap(fields, colorMap), [fields, colorMap]);
}

// Valitun lohkon täytön läpinäkyvyys (aiempi hex-alpha "25" ≈ 0,15).
// Erillinen fillOpacity toimii kaikilla väriformaateilla (#rgb, #rrggbb, hsl(), nimetyt).
const SELECTED_FILL_OPACITY = 0.15;

export default function CropFieldsOverlay({
  fields, bbox, selectedKey, onSelect,
  width, height, offsetX, offsetY, imgWidth, imgHeight,
}: Props) {
  // Koordinaattimuunnos: WGS84 → pikselit kuvan sisällä → siirretään offsetilla
  const toPixel = (lon: number, lat: number): [number, number] => {
    const px = offsetX + ((lon - bbox.minX) / (bbox.maxX - bbox.minX)) * imgWidth;
    const py = offsetY + ((bbox.maxY - lat) / (bbox.maxY - bbox.minY)) * imgHeight;
    return [px, py];
  };

  const fieldColors = useFieldColorMap(fields);

  return (
    <svg
      width={width}
      height={height}
      style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }}
    >
      {fields.map((field) => {
        const key = cropParcelKey(field);
        const isSelected = key === selectedKey;
        const color = fieldColors[key];
        const rings = getRings(field.geometry);

        return rings.map((ring, ringIdx) => {
          const points = ring
            .map(([lon, lat]) => toPixel(lon, lat).join(','))
            .join(' ');

          return (
            <g key={`${key}-${ringIdx}`}>
              {/* Leveä näkymätön klikkialue — helpottaa osumista */}
              <polygon
                points={points}
                fill="transparent"
                stroke="transparent"
                strokeWidth={14}
                style={{ pointerEvents: 'all', cursor: 'pointer' }}
                onClick={() => onSelect(isSelected ? null : key)}
              />
              {/* Näkyvä viiva. Tieto valitusta lohkosta näytetään
                  erillisessä infopaneelissa (NdviMapViewer), ei
                  natiivina SVG title-tooltippina, koska se ei toimi
                  kosketuslaitteilla. */}
              <polygon
                points={points}
                fill={isSelected ? color : 'none'}
                fillOpacity={isSelected ? SELECTED_FILL_OPACITY : 0}
                stroke={color}
                strokeWidth={isSelected ? 2.5 : 1.5}
                strokeDasharray={isSelected ? undefined : '5 3'}
                style={{ pointerEvents: 'none' }}
              />
            </g>
          );
        });
      })}
    </svg>
  );
}