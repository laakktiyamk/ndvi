import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Box, Paper, Typography, IconButton, Chip,
  CircularProgress, Alert, Skeleton,
  Select, MenuItem, FormControl, InputLabel,
  useTheme, useMediaQuery,
  Accordion, AccordionSummary, AccordionDetails,
  Tooltip as MuiTooltip,
} from '@mui/material';
import ArrowBackIosNewIcon from '@mui/icons-material/ArrowBackIosNew';
import ArrowForwardIosIcon from '@mui/icons-material/ArrowForwardIos';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ImageIcon from '@mui/icons-material/Image';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import BarChartIcon from '@mui/icons-material/BarChart';
import MapIcon from '@mui/icons-material/Map';
import LocationOnIcon from '@mui/icons-material/LocationOn';
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary';
import { useAppStore } from '../../store/appStore';
import NdviDatePicker from './NdviDatePicker';
import NdviTimelineChart from './NdviTimelineChart';
import NdviViewPanel from './NdviViewPanel';
import StatisticsTab from './tabs/StatisticsTab';
import OnMapTab from './tabs/OnMapTab';
import LocationTab from './tabs/LocationTab';
import VegetationDistribution from './VegetationDistribution';
import CropFieldsOverlay, { useFieldColorMap } from './CropFieldsOverlay';
import NdviFilmrollDialog from './NdviFilmrollDialog';
import { cropParcelKey, buildCropParcelSeries } from '../../utils/cropParcelChartUtils';
import { useVisibleEntries } from '../../hooks/useVisibleEntries';

interface Props {
  fieldId: string;
  fieldName?: string;
  geometry?: { type: string; coordinates: unknown[] };
}

const dateLocaleMap: Record<string, string> = {
  fi: 'fi-FI',
  en: 'en-GB',
};

const getFmt = (language: string) => {
  const locale = dateLocaleMap[language] ?? language;
  return (date: string) =>
    new Date(date).toLocaleDateString(locale, {
      day: 'numeric', month: 'numeric', year: 'numeric',
    });
};

const getYear = (date: string) => new Date(date).getFullYear();

// Laskee kuvan todellisen sijainnin ja koon "object-fit: contain" -tilassa
const getContainRect = (boxW: number, boxH: number, imgW: number, imgH: number) => {
  const imgRatio = imgW / imgH;
  const boxRatio = boxW / boxH;
  const w = imgRatio > boxRatio ? boxW : boxH * imgRatio;
  const h = imgRatio > boxRatio ? boxW / imgRatio : boxH;
  return { w, h, offsetX: (boxW - w) / 2, offsetY: (boxH - h) / 2 };
};

interface LeafletAccordionProps {
  id: string;
  label: string;
  icon: React.ReactNode;
  expanded: boolean;
  onChange: (id: string) => void;
  children: React.ReactNode;
  contentHeight?: number;
}

function LeafletAccordion({
  id, label, icon, expanded, onChange, children, contentHeight = 340,
}: LeafletAccordionProps) {
  const [everExpanded, setEverExpanded] = useState(false);

  useEffect(() => {
    if (expanded) setEverExpanded(true);
  }, [expanded]);

  return (
    <Accordion
      expanded={expanded}
      onChange={() => onChange(id)}
      disableGutters
      elevation={0}
      sx={{
        border: 1, borderColor: 'divider',
        borderRadius: '8px !important',
        '&:before': { display: 'none' },
        overflow: 'hidden',
      }}
    >
      <AccordionSummary
        expandIcon={<ExpandMoreIcon />}
        sx={{ minHeight: 44, '& .MuiAccordionSummary-content': { my: 0.5 } }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          {icon}
          <Typography variant="body2" sx={{ fontWeight: 500 }}>{label}</Typography>
        </Box>
      </AccordionSummary>
      <AccordionDetails sx={{ p: 0, height: contentHeight, display: 'flex', flexDirection: 'column' }}>
        {everExpanded && children}
      </AccordionDetails>
    </Accordion>
  );
}

export default function NdviMapViewer({ fieldId, fieldName, geometry }: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const fmt = getFmt(i18n.language);
  const numLocale = i18n.language === 'fi' ? 'fi-FI' : 'en-GB';
  const fmtHa = (v: number | string) =>
    Number(v).toLocaleString(numLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtNdvi = (v: number) =>
    v.toLocaleString(numLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const currentYear = new Date().getFullYear();
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [index, setIndex] = useState(0);
  // Suurennustila storessa, jotta navin Fields-painike voi sulkea sen
  const isFullscreen = useAppStore(s => s.imageExpanded);
  const setIsFullscreen = useAppStore(s => s.setImageExpanded);
  const [imageBoxEl, setImageBoxEl] = useState<HTMLDivElement | null>(null);
  const imageBoxRef = useCallback((el: HTMLDivElement | null) => {
    setImageBoxEl(el);
  }, []);
  const [expanded, setExpanded] = useState<string>('image');

  const [displayUrl, setDisplayUrl] = useState<string | undefined>(undefined);
  const [isFirstLoad, setIsFirstLoad] = useState(true);
  const preloadRef = useRef<HTMLImageElement | null>(null);

  // ── Kasvulohko-overlay ────────────────────────────
  // Valinta elää storessa (selectedParcelKey), jotta kuva, kartta ja chart
  // näkevät saman valinnan. Avain: cropParcelKey(peruslohkotunnus, lohkonumero).
  const selectedParcelKey = useAppStore(s => s.selectedParcelKey);
  const toggleSelectedParcel = useAppStore(s => s.toggleSelectedParcel);
  const [imageSize, setImageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);

  // ── Filmroll-dialogi ──────────────────────────────
  const [filmrollOpen, setFilmrollOpen] = useState(false);

  const { imagesLoading, imagesError, activeGeometryHash, weatherData, cropParcels, cropParcelStats, setSelectedYear, fetchCropParcelsForYear } = useAppStore();
  const selectedYear = useAppStore(s => s.selectedYear) ?? currentYear;
  // Käyttäjän selkeysrajalla suodatetut päivät (raakadata pysyy storessa)
  const visibleEntries = useVisibleEntries();

  const loading = imagesLoading && activeGeometryHash !== fieldId;
  const error = imagesError;
  const allEntries = activeGeometryHash === fieldId ? visibleEntries : [];

  const filteredImages = allEntries
    .filter(e => getYear(e.generationtime) === selectedYear)
    .sort((a, b) => new Date(a.generationtime).getTime() - new Date(b.generationtime).getTime());

  const selectedDate = filteredImages.length > 0
    ? new Date(filteredImages[Math.min(index, filteredImages.length - 1)].generationtime)
    : null;

  // ── Suurennus pois kun näkymästä poistutaan ───────
  useEffect(() => () => setIsFullscreen(false), []);

  // ── Pelto vaihtuu → nollataan edellisen pellon näyttötila ─────
  // displayUrl ja kuvan koko ovat komponentin omaa tilaa, eivätkä ne tyhjene
  // storen mukana. Ilman nollausta vanha kuva näkyisi, kunnes uusi on esiladattu.
  useEffect(() => {
    toggleSelectedParcel(null);
    setDisplayUrl(undefined);
    setIsFirstLoad(true);      // Skeleton näkyviin, kunnes uusi kuva on ladattu
    setNaturalSize(null);      // overlay ei piirry vanhan kuvan mitoilla
    setIndex(0);
    setAvailableYears([]);
  }, [fieldId]);

  // ── Seurataan imageBoxin kokoa ResizeObserverilla ─
  // Huom: imageBoxRef on callback-ref (imageBoxEl-state), ei useRef,
  // koska pelkkä useRef + useEffect([]) ajaisi tämän vain kerran
  // ensimmäisellä renderillä — jolloin box ei vielä ole DOM:issa
  // (komponentti palauttaa loading-spinnerin sillä hetkellä). Callback-ref
  // laukeaa aina kun noodi oikeasti kiinnittyy, myös myöhemmin.
  useEffect(() => {
    if (!imageBoxEl) return;
    const ro = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      setImageSize({ width, height });
    });
    ro.observe(imageBoxEl);
    return () => ro.disconnect();
  }, [imageBoxEl]);

  useEffect(() => {
    if (allEntries.length === 0) return;
    const years = [...new Set(allEntries.map(e => getYear(e.generationtime)))].sort((a, b) => b - a);
    setAvailableYears(years);

    // Asetetaan uusin vuosi vain jos vuotta ei ole valittu tai se ei löydy tämän pellon vuosista
    const stored = useAppStore.getState().selectedYear;
    if (stored === null || !years.includes(stored)) {
      setSelectedYear(years[0]);
    }
  }, [allEntries.length]);

  useEffect(() => {
    setIndex(filteredImages.length > 0 ? filteredImages.length - 1 : 0);
  }, [selectedYear, allEntries.length]);

  const prev = () => setIndex(i => Math.max(0, i - 1));
  const next = () => setIndex(i => Math.min(filteredImages.length - 1, i + 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filteredImages.length]);

  useEffect(() => {
    const el = imageBoxEl;
    if (!el) return;

    let startX = 0;

    const onTouchStart = (e: TouchEvent) => {
      startX = e.touches[0].clientX;
    };

    const onTouchEnd = (e: TouchEvent) => {
      const diff = startX - e.changedTouches[0].clientX;
      if (Math.abs(diff) > 50) {
        e.preventDefault();
        if (diff > 0) next();
        else prev();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: false });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [imageBoxEl, filteredImages.length]);

  const handleDateChange = (date: Date | null) => {
    if (!date) return;
    const targetIdx = filteredImages.findIndex(
      e => new Date(e.generationtime).toDateString() === date.toDateString()
    );
    if (targetIdx !== -1) setIndex(targetIdx);
  };

  const handleAccordion = (id: string) => {
    setExpanded(prev => prev === id ? '' : id);
  };

  const safeIndex = Math.min(index, Math.max(0, filteredImages.length - 1));
  const current = filteredImages[safeIndex];
  const dataUrl = current?.image?.image.dataUrl;

  useEffect(() => {
    if (!dataUrl) return;

    if (isFirstLoad) {
      const img = new Image();
      img.onload = () => {
        setDisplayUrl(dataUrl);
        setIsFirstLoad(false);
      };
      img.src = dataUrl;
      preloadRef.current = img;
      return;
    }

    const img = new Image();
    img.onload = () => {
      setDisplayUrl(dataUrl);
    };
    img.src = dataUrl;
    preloadRef.current = img;

    return () => {
      img.src = '';
    };
  }, [dataUrl]);

  // ── Haetaan valitun vuoden kasvulohkot ────────────
  useEffect(() => {
    if (activeGeometryHash !== fieldId) return;
    void fetchCropParcelsForYear(fieldId, selectedYear);
  }, [fieldId, selectedYear, activeGeometryHash]);

  // ── Lohkojen värit kasvikoodin mukaan (hook ennen ehdollisia returneja) ──
  const fieldColors = useFieldColorMap(cropParcels);

  // ── Pallukkarivin leveys → montako pallukkaa mahtuu ──
  // Pallukan paikka: 6 px + 2 × 10 px padding = 26 px; aktiivinen vie 4 px enemmän
  const DOT_SLOT = 26;
  const [dotsEl, setDotsEl] = useState<HTMLDivElement | null>(null);
  const dotsRef = useCallback((el: HTMLDivElement | null) => setDotsEl(el), []);
  const [maxDots, setMaxDots] = useState(15);

  useEffect(() => {
    if (!dotsEl) return;
    const ro = new ResizeObserver(([entry]) => {
      setMaxDots(Math.max(3, Math.floor((entry.contentRect.width - 4) / DOT_SLOT)));
    });
    ro.observe(dotsEl);
    return () => ro.disconnect();
  }, [dotsEl]);

  if (loading) return (
    <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
      <CircularProgress />
    </Box>
  );
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!filteredImages.length) return <Alert severity="info">{t('noImages')}</Alert>;

  if (!current) return null;
  const imageDate = current.generationtime;

  const isFirst = index === 0;
  const isLast = index === filteredImages.length - 1;
  const currentWeather = weatherData.find(w => w.sentinelid === current.sentinelid);

  const showOverlay =
    displayUrl &&
    cropParcels.length > 0 &&
    imageSize.width > 0 &&
    !!current?.image?.image;

  //const fieldColors = getFieldColorMap(cropParcels);

  // ── Kasvulohkojen NDVI-keskiarvo näytetyn kuvan päivältä ──
  // avain → mean; puuttuu, jos lohkolla ei ole arvoa tältä päivältä
  const currentDay = current.generationtime.slice(0, 10);
  const parcelMeans = new Map(
    buildCropParcelSeries(cropParcelStats, selectedYear)
      .map(s => [s.key, s.values.get(currentDay)] as const)
      .filter((e): e is readonly [string, number] => e[1] != null)
  );

  // ── Filmroll-dialogi (jaettu mobiili- ja desktop-näkymän kesken) ──
  const filmrollDialog = (
    <NdviFilmrollDialog
      open={filmrollOpen}
      onClose={() => setFilmrollOpen(false)}
      fieldName={fieldName}
      entries={filteredImages}
      onSelect={setIndex}
      activeDate={current.generationtime}
    />
  );

  const imageViewer = (
    <>
      <Box sx={{
        px: 2, py: 1,
        borderBottom: 1, borderColor: 'divider',
        display: 'flex', alignItems: 'center', gap: 1.5,
        flexWrap: 'wrap', flexShrink: 0,
      }}>
        <FormControl size="small" sx={{ minWidth: 100 }}>
          <InputLabel>{t('year')}</InputLabel>
          <Select
            value={selectedYear}
            label={t('year')}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
          >
            {availableYears.map(y => <MenuItem key={y} value={y}>{y}</MenuItem>)}
          </Select>
        </FormControl>
        <NdviDatePicker
          value={selectedDate}
          selectedYear={selectedYear}
          onChange={handleDateChange}
          availableDates={filteredImages.map(e => new Date(e.generationtime))}
        />

        <MuiTooltip title={t('filmroll.openButton', 'Selaa kuvia')}>
          <IconButton
            size="small"
            onClick={() => setFilmrollOpen(true)}
            aria-label={t('filmroll.openButton', 'Selaa kuvia')}
            color={filmrollOpen ? 'primary' : 'default'}
          >
            <PhotoLibraryIcon fontSize="small" />
          </IconButton>
        </MuiTooltip>

        <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
          {t('imageCount', { count: filteredImages.length })}
        </Typography>
        {!isMobile && (
          <IconButton
            onClick={() => setIsFullscreen(!isFullscreen)}
            size="small"
            sx={{ ml: 'auto' }}
            aria-label={isFullscreen ? t('fullscreenClose') : t('fullscreenOpen')}
          >
            {isFullscreen ? <CloseFullscreenIcon fontSize="small" /> : <OpenInFullIcon fontSize="small" />}
          </IconButton>
        )}
      </Box>

      <Box
        ref={imageBoxRef}
        sx={{
          flex: { xs: '0 0 auto', md: 1 },
          height: { xs: 300, md: 'auto' },
          position: 'relative',
          bgcolor: 'background.default',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'hidden',
          userSelect: 'none',
          overscrollBehaviorX: 'none',
          touchAction: 'pan-y',
          WebkitTapHighlightColor: 'transparent',
          '& svg:focus, & svg *:focus': { outline: 'none' },
        }}
      >
        {isFirstLoad && (
          <Skeleton
            variant="rectangular"
            sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
          />
        )}

        {displayUrl && (
          <Box
            component="img"
            src={displayUrl}
            alt={`NDVI ${fmt(imageDate)}`}
            onLoad={(e) => {
              const el = e.currentTarget as HTMLImageElement;
              setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
            }}
            sx={{
              width: '100%', height: '100%',
              objectFit: 'contain',
              pointerEvents: 'none',
              imageRendering: 'pixelated',
            }}
          />
        )}

        {/* ── Kasvulohkojen SVG-overlay ── */}
        {showOverlay && naturalSize && (() => {
          const rect = getContainRect(imageSize.width, imageSize.height, naturalSize.w, naturalSize.h);
          return (
            <CropFieldsOverlay
              fields={cropParcels}
              bbox={{
                minX: current.image!.image.minX,
                minY: current.image!.image.minY,
                maxX: current.image!.image.maxX,
                maxY: current.image!.image.maxY,
              }}
              selectedKey={selectedParcelKey}
              onSelect={toggleSelectedParcel}
              width={imageSize.width}
              height={imageSize.height}
              offsetX={rect.offsetX}
              offsetY={rect.offsetY}
              imgWidth={rect.w}
              imgHeight={rect.h}
            />
          );
        })()}

        <Chip
          label={fmt(imageDate)}
          size="small"
          sx={{
            position: 'absolute', bottom: 12, left: '50%',
            transform: 'translateX(-50%)',
            bgcolor: 'rgba(0,0,0,0.65)', color: '#fff',
            fontWeight: 600, backdropFilter: 'blur(4px)',
            pointerEvents: 'none',
          }}
        />
      </Box>

      {(() => {
        // Kiinteän kokoinen ikkuna, valittu kuva keskellä; reunoilla ikkuna ei kutistu
        const total = filteredImages.length;
        const windowSize = Math.min(maxDots, total);
        const start = Math.min(
          Math.max(0, safeIndex - Math.floor(windowSize / 2)),
          total - windowSize,
        );
        const visible = filteredImages.slice(start, start + windowSize);

        return (
          <Box sx={{
            display: 'flex', alignItems: 'center',
            px: 2, py: 1.5, borderTop: 1, borderColor: 'divider', flexShrink: 0,
          }}>
            <IconButton onClick={prev} disabled={isFirst} size="small" aria-label={t('prevImage')}>
              <ArrowBackIosNewIcon fontSize="small" />
            </IconButton>
            <Box
              ref={dotsRef}
              sx={{
                flex: 1, minWidth: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexWrap: 'nowrap', overflow: 'hidden',
              }}
            >
              {visible.map((entry, i) => {
                const realIdx = start + i;
                const isActive = realIdx === safeIndex;
                return (
                  <Box
                    key={entry.sentinelid}
                    onClick={() => setIndex(realIdx)}
                    role="button"
                    aria-label={t('image', { n: realIdx + 1 })}
                    sx={{
                      p: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      cursor: 'pointer', userSelect: 'none', WebkitTapHighlightColor: 'transparent',
                      flexShrink: 0,
                    }}
                  >
                    <Box sx={{
                      width: isActive ? 10 : 6, height: isActive ? 10 : 6,
                      borderRadius: '50%',
                      bgcolor: isActive ? 'primary.main' : 'action.disabled',
                      transition: 'all 0.2s', flexShrink: 0,
                    }} />
                  </Box>
                );
              })}
            </Box>
            <IconButton onClick={next} disabled={isLast} size="small" aria-label={t('nextImage')}>
              <ArrowForwardIosIcon fontSize="small" />
            </IconButton>
          </Box>
        );
      })()}

      <VegetationDistribution
        scale={current.image?.scale}
        avgValue={current.stats.average}
        clearFraction={current.clearFraction}
      />

      {/* ── Kasvulohkojen valinta ── */}
      {cropParcels.length > 0 && (
        <Box sx={{ p: 1, display: 'flex', gap: 1, flexWrap: 'wrap', borderTop: 1, borderColor: 'divider' }}>
          {cropParcels.map(p => {
            const key = cropParcelKey(p);
            const isSelected = selectedParcelKey === key;
            const mean = parcelMeans.get(key);
            return (
              <Chip
                key={key}
                icon={
                  <Box
                    sx={{
                      width: 10, height: 10, borderRadius: '50%',
                      bgcolor: fieldColors[key], ml: '6px', flexShrink: 0,
                    }}
                  />
                }
                label={`${p.lohkonumero} · ${t(`crop:${p.kasvikoodi}`)} · ${fmtHa(p.pinta_ala)} ha${p.luomuviljely === '1' ? ' 🌿' : ''}${mean != null ? ` · NDVI ${fmtNdvi(mean)}` : ''}`}
                size="small"
                onClick={() => toggleSelectedParcel(key)}
                onDelete={isSelected ? () => toggleSelectedParcel(null) : undefined}
                color={isSelected ? 'primary' : 'default'}
                variant={isSelected ? 'filled' : 'outlined'}
              />
            );
          })}
        </Box>
      )}
    </>
  );


  // ── MOBIILI ───────────────────────────────────────────────────────────────
  if (isMobile) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>

        <Accordion
          expanded={expanded === 'image'}
          onChange={() => handleAccordion('image')}
          disableGutters elevation={0}
          sx={{ border: 1, borderColor: 'divider', borderRadius: '8px !important', '&:before': { display: 'none' }, overflow: 'hidden' }}
        >
          <AccordionSummary
            expandIcon={<ExpandMoreIcon />}
            sx={{ minHeight: 44, '& .MuiAccordionSummary-content': { my: 0.5 } }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ImageIcon fontSize="small" color="primary" />
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {t('ndviImageLabel', { date: fmt(imageDate) })}
              </Typography>
            </Box>
          </AccordionSummary>
          <AccordionDetails sx={{ p: 0 }}>
            {imageViewer}
          </AccordionDetails>
        </Accordion>

        <Accordion
          expanded={expanded === 'chart'}
          onChange={() => handleAccordion('chart')}
          disableGutters elevation={0}
          sx={{ border: 1, borderColor: 'divider', borderRadius: '8px !important', '&:before': { display: 'none' } }}
        >
          <AccordionSummary
            expandIcon={<ExpandMoreIcon />}
            sx={{ minHeight: 44, '& .MuiAccordionSummary-content': { my: 0.5 } }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ShowChartIcon fontSize="small" color="primary" />
              <Typography variant="body2" sx={{ fontWeight: 500 }}>{t('chart')}</Typography>
            </Box>
          </AccordionSummary>
          <AccordionDetails sx={{ p: 0 }}>
            <NdviTimelineChart
              entries={filteredImages}
              selectedIndex={index}
              onSelect={setIndex}
              chartHeight={200}
            />
          </AccordionDetails>
        </Accordion>

        <Accordion
          expanded={expanded === 'statistics'}
          onChange={() => handleAccordion('statistics')}
          disableGutters elevation={0}
          sx={{ border: 1, borderColor: 'divider', borderRadius: '8px !important', '&:before': { display: 'none' } }}
        >
          <AccordionSummary
            expandIcon={<ExpandMoreIcon />}
            sx={{ minHeight: 44, '& .MuiAccordionSummary-content': { my: 0.5 } }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <BarChartIcon fontSize="small" color="primary" />
              <Typography variant="body2" sx={{ fontWeight: 500 }}>{t('statistics')}</Typography>
            </Box>
          </AccordionSummary>
          <AccordionDetails sx={{ p: 0 }}>
            <StatisticsTab entry={current} weather={currentWeather} />
          </AccordionDetails>
        </Accordion>

        <LeafletAccordion
          id="onmap"
          label={t('onMap')}
          icon={<MapIcon fontSize="small" color="primary" />}
          expanded={expanded === 'onmap'}
          onChange={handleAccordion}
          contentHeight={580}
        >
          <OnMapTab
            entry={current}
            entries={filteredImages}
            selectedIndex={index}
            onSelect={setIndex}
            cropParcels={cropParcels}
            selectedParcelKey={selectedParcelKey}
            onSelectParcel={toggleSelectedParcel}
          />
        </LeafletAccordion>

        <LeafletAccordion
          id="location"
          label={t('location')}
          icon={<LocationOnIcon fontSize="small" color="primary" />}
          expanded={expanded === 'location'}
          onChange={handleAccordion}
          contentHeight={580}
        >
          {geometry
            ? <LocationTab geometry={geometry} fieldName={fieldName} />
            : <Alert severity="info" sx={{ m: 2 }}>{t('noGeometry')}</Alert>
          }
        </LeafletAccordion>

        {filmrollDialog}
      </Box>
    );
  }

  // ── DESKTOP ───────────────────────────────────────────────────────────────
  return (
    <Box sx={{ display: 'flex', flexDirection: 'row', gap: 2, height: '100%' }}>
      <Paper
        sx={{
          ...(isFullscreen ? {
            position: 'fixed', inset: 0,
            zIndex: theme.zIndex.modal, borderRadius: 0,
          } : {
            flex: '1 1 65%',
            height: '100%', minHeight: 0,
          }),
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }}
      >
        {imageViewer}
      </Paper>

      {/* Piilotetaan display:none eikä unmountata, jotta aktiivinen välilehti säilyy */}
      <Box sx={{
        flex: '0 0 35%', height: '100%', minHeight: 0,
        display: isFullscreen ? 'none' : 'flex', flexDirection: 'column',
      }}>
        <NdviViewPanel
          fieldId={fieldId}
          fieldName={fieldName}
          geometry={geometry}
          entry={current}
          entries={filteredImages}
          allEntries={allEntries}
          selectedIndex={index}
          onSelect={setIndex}
          cropParcels={cropParcels}
          selectedParcelKey={selectedParcelKey}
          onSelectParcel={toggleSelectedParcel}
        />
      </Box>

      {filmrollDialog}
    </Box>
  );
}