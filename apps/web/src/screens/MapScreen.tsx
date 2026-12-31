import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { useFilters } from '../state/FiltersContext';
import { useViewNav } from '../state/ViewContext';
import { useFavorites } from '../state/FavoritesContext';
import { useNearbyStations } from '../hooks/useNearbyStations';
import { useViewportStations } from '../hooks/useViewportStations';
import { retryMeta } from '../hooks/useMeta';
import { chargerStatus, emptyListReason, fitStep, mapStatus, viewportPins, type Bounds } from '../lib/viewportStations';
import { useI18n } from '../i18n';
import { haversineKm, formatDistance } from '../lib/distance';
import { darkTiles } from '../lib/tiles';
import { usePriceAgeView } from '../hooks/usePriceAgeView';
import { formatPrice } from '../lib/format';
import { getBrowserLocation, reverseGeocodeLabel } from '../lib/geocode';
import { cheapestStationId, priceStations, sortStations, type PricedStation } from '../lib/stationList';
import { nearestFitBox } from '../lib/mapFit';
import { buildZoneShareUrl } from '../lib/shareUrl';
import { brandColor, brandLogoUrl, monogramLetter } from '../lib/brands';
import { fetchRoute, formatDuration, type RouteResult } from '../lib/routing';
import { ACCENT } from '../lib/theme';
import { SearchBar } from '../components/SearchBar';
import { FilterSheet } from '../components/FilterSheet';
import { StationPopover } from '../components/StationPopover';
import { StationListItem } from '../components/StationListItem';
import { InstallButton } from '../components/InstallButton';
import { LoadNotice } from '../components/LoadNotice';
import { StaleDataBanner } from '../components/StaleDataBanner';
import { Icon } from '../components/Icon';
import { useEv } from '../state/EvContext';
import { ModeSwitch } from '../components/ModeSwitch';
import { EvListItem } from '../components/ev/EvListItem';
import { modeView } from '../lib/mapMode';
import { isActivationKey } from '../lib/evPin';
import { logoDiscHtml } from '../lib/pinDisc';
import { useNearbyEvStations } from '../hooks/useNearbyEvStations';
import { EV_CONNECTOR_LABEL, evAttributionHtml, evCountryOf, evFreeNowState, evSourceOf, matchesEvFilters } from '../lib/ev';
import { evNetworkLabelOfKey } from '../lib/evNetworks';
import { FUEL_LABELS, FUEL_TYPES, type CountryCode, type EvMinKw, type EvNetwork, type EvStation, type FuelType, type Station } from '../types';

// Charging layer: code fetched only once the user turns the layer on.
const EvLayer = lazy(() => import('../components/ev/EvLayer'));
const EvStationCard = lazy(() => import('../components/ev/EvStationCard'));


/**
 * Circular brand pin (spec §3): white 38 px disc with the brand logo
 * (favicon at runtime, monogram fallback baked underneath so a failed image
 * simply reveals it), price badge pill below, tier-colored text.
 * Pure HTML — no React inside Leaflet divIcons.
 */
function makeBrandPin(opts: {
  id: number;
  brand?: string;
  price: number;
  tierColor: string;
  selected: boolean;
  cheapest: boolean;
}) {
  const { id, brand, price, tierColor, selected, cheapest } = opts;
  const badgeBorder = cheapest ? 'var(--color-primary)' : 'var(--color-outline-variant)';
  // Logo disc shared with the charging pins (lib/pinDisc.ts).
  const disc = logoDiscHtml({
    logoUrl: brandLogoUrl(brand),
    color: brandColor(brand),
    letter: monogramLetter(brand),
    icon: 'local_gas_station',
    selected,
  });
  return L.divIcon({
    html: `
      <div class="${selected ? 'fuel-pin fuel-pin-selected' : 'fuel-pin'}" data-station-id="${id}" style="position:relative;display:flex;flex-direction:column;align-items:center;">
        ${selected ? '<div class="fuel-pin-pulse"></div>' : ''}
        ${disc}
        <div style="margin-top:3px;background:var(--color-surface-container);border:1px solid ${badgeBorder};border-radius:8px;padding:2px 7px;font-weight:600;font-size:11px;line-height:1.2;color:${tierColor};white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);font-variant-numeric:tabular-nums;">${formatPrice(price)} €</div>
      </div>
    `,
    className: '',
    iconSize: [64, 64],
    // Anchor at the disc center so the pin sits on the station point.
    iconAnchor: [32, 19],
  });
}

const userIcon = L.divIcon({
  html: `<div style="width:18px;height:18px;border-radius:50%;background:var(--color-primary);border:3px solid #fff;box-shadow:0 0 12px color-mix(in srgb, var(--color-primary) 45%, transparent),0 2px 6px rgba(0,0,0,0.5);"></div>`,
  className: '',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

function MapRecenter({
  lat,
  lng,
  trigger,
}: {
  lat: number;
  lng: number;
  trigger: number;
}) {
  const map = useMap();
  useEffect(() => {
    // `trigger` lets callers force a re-center even when lat/lng are
    // numerically identical to the previous render — e.g. tapping "Me
    // localiser" again after the user panned away.
    map.flyTo([lat, lng], Math.max(13, map.getZoom()), { duration: 0.6 });
  }, [lat, lng, trigger, map]);
  return null;
}

/** Keys with which Leaflet moves or zooms the focused map. */
const MAP_KEYS = /^(Arrow|[+=-]$)/;

/**
 * Calls back when the USER moves the map. Leaflet's movestart/zoomstart also
 * fire for our own flyTo, so the gestures themselves are listened to.
 */
function onUserMove(map: L.Map, callback: () => void): () => void {
  const el = map.getContainer();
  const onTouch = (e: TouchEvent) => {
    if (e.touches.length > 1) callback(); // pinch; one finger = dragstart
  };
  const onKey = (e: KeyboardEvent) => {
    if (MAP_KEYS.test(e.key)) callback();
  };
  map.on('dragstart', callback);
  el.addEventListener('wheel', callback, { passive: true });
  el.addEventListener('dblclick', callback);
  el.addEventListener('touchstart', onTouch, { passive: true });
  el.addEventListener('keydown', onKey);
  return () => {
    map.off('dragstart', callback);
    el.removeEventListener('wheel', callback);
    el.removeEventListener('dblclick', callback);
    el.removeEventListener('touchstart', onTouch);
    el.removeEventListener('keydown', onKey);
  };
}

/**
 * Frames a new position and its nearest stations once their data is ready
 * (SPEC R2), once per `fitKey`: afterwards the user keeps control of the map.
 * After a total failure it waits for « Réessayer » (fitStep).
 * The paddings keep the stations clear of the mobile overlays (search + chips
 * on top, list pill + nav bar at the bottom).
 */
function FitToNearest({
  fitKey,
  origin,
  points,
  ready,
  failed,
}: {
  fitKey: string | null;
  origin: { lat: number; lng: number } | null;
  points: readonly { lat: number; lng: number }[];
  ready: boolean;
  /** The load ended with something missing. */
  failed: boolean;
}) {
  const map = useMap();
  // Every key already framed: going back to a mode never re-frames.
  const done = useRef<Set<string>>(new Set());
  /** Key waiting for a retry after a total failure, and whether the user has moved the map since. */
  const held = useRef<{ key: string; moved: boolean } | null>(null);
  useEffect(
    () =>
      onUserMove(map, () => {
        if (held.current) held.current.moved = true;
      }),
    [map],
  );
  useEffect(() => {
    if (!fitKey || !origin || done.current.has(fitKey)) return;
    if (held.current?.key !== fitKey) held.current = null; // another position, or « locate me » again
    const step = fitStep({ ready, failed, points: points.length, movedSinceFailure: held.current?.moved ?? false });
    if (step === 'wait') return;
    if (step === 'hold') {
      held.current ??= { key: fitKey, moved: false };
      return;
    }
    held.current = null;
    done.current.add(fitKey);
    if (step === 'drop') return;
    const box = nearestFitBox(origin, points);
    if (!box) return; // nothing around: MapRecenter's view stays
    const mobile = map.getSize().x < 768;
    map.fitBounds(
      [
        [box.south, box.west],
        [box.north, box.east],
      ],
      {
        paddingTopLeft: mobile ? [32, 140] : [56, 56],
        paddingBottomRight: mobile ? [32, 160] : [56, 56],
        maxZoom: 15,
      },
    );
  }, [fitKey, origin, points, ready, failed, map]);
  return null;
}

/** Pans/zooms the map to a station when its id changes. */
function PanToStation({
  station,
}: {
  station: { lat: number; lng: number } | null;
}) {
  const map = useMap();
  useEffect(() => {
    if (!station) return;
    map.flyTo([station.lat, station.lng], Math.max(15, map.getZoom()), {
      duration: 0.6,
    });
  }, [station, map]);
  return null;
}

/**
 * Reports the visible area on every moveend/zoomend (so also after a flyTo or
 * an automatic framing) and once at mount (SPEC R5). Only reports: it never
 * moves the map nor the searched position (A7).
 */
function ViewportWatcher({ onChange }: { onChange: (b: Bounds) => void }) {
  const map = useMapEvents({
    moveend: () => onChange(boundsOf(map)),
    zoomend: () => onChange(boundsOf(map)),
  });
  useEffect(() => {
    onChange(boundsOf(map));
  }, [map, onChange]);
  return null;
}

function boundsOf(map: L.Map): Bounds {
  const b = map.getBounds();
  return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
}

/** A pin on the map: radius station (R1) or station of the view (A6). */
interface MapPin {
  station: Station;
  price: number;
  color: string;
}

function SearchRadiusCircle({ lat, lng, radiusKm }: { lat: number; lng: number; radiusKm: number }) {
  const map = useMap();
  const circleRef = useRef<L.Circle | null>(null);
  const markerRef = useRef<L.Marker | null>(null);

  useEffect(() => {
    if (circleRef.current) {
      map.removeLayer(circleRef.current);
      circleRef.current = null;
    }
    if (markerRef.current) {
      map.removeLayer(markerRef.current);
      markerRef.current = null;
    }
    const circle = L.circle([lat, lng], {
      radius: radiusKm * 1000,
      color: ACCENT,
      weight: 2,
      opacity: 0.45,
      fillColor: ACCENT,
      fillOpacity: 0.05,
      interactive: false,
    });
    circle.addTo(map);
    circleRef.current = circle;

    const marker = L.marker([lat, lng], { icon: userIcon, interactive: false });
    marker.addTo(map);
    markerRef.current = marker;

    return () => {
      if (circleRef.current) map.removeLayer(circleRef.current);
      if (markerRef.current) map.removeLayer(markerRef.current);
    };
  }, [map, lat, lng, radiusKm]);

  return null;
}

/** Neon route: wide translucent glow + thin vivid accent line (spec §3). */
function RouteLayer({ route }: { route: RouteResult | null }) {
  const map = useMap();
  useEffect(() => {
    if (!route) return;
    const glow = L.polyline(route.coords, {
      color: ACCENT,
      weight: 12,
      opacity: 0.25,
      interactive: false,
    });
    const line = L.polyline(route.coords, {
      color: ACCENT,
      weight: 4,
      opacity: 0.95,
      interactive: false,
    });
    glow.addTo(map);
    line.addTo(map);
    map.fitBounds(line.getBounds(), { padding: [56, 56] });
    return () => {
      map.removeLayer(glow);
      map.removeLayer(line);
    };
  }, [map, route]);
  return null;
}

function StationsCluster({
  priced,
  cheapestId,
  selectedId,
  onSelect,
}: {
  priced: readonly MapPin[];
  cheapestId: number | null;
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  const map = useMap();
  const clusterRef = useRef<L.MarkerClusterGroup | null>(null);
  const markersRef = useRef<Map<number, L.Marker>>(new Map());
  const dataRef = useRef<Map<number, { price: number; color: string; brand?: string }>>(new Map());
  // Declared before the cluster-build effect so it is up to date when the
  // build runs (same-component effects fire in declaration order).
  const cheapestRef = useRef<number | null>(null);
  useEffect(() => {
    cheapestRef.current = cheapestId;
  }, [cheapestId]);

  useEffect(() => {
    if (clusterRef.current) {
      map.removeLayer(clusterRef.current);
    }
    const cluster = L.markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 50,
      showCoverageOnHover: false,
      disableClusteringAtZoom: 15,
      iconCreateFunction(c) {
        const children = c.getAllChildMarkers();
        const datas = children.map((m) => m.options as Record<string, unknown>);
        const minPrice = Math.min(...datas.map((d) => d.fuelPrice as number));
        const minColor =
          (datas.find((d) => d.fuelPrice === minPrice)?.fuelColor as string) ??
          'var(--color-on-surface)';
        const count = c.getChildCount();
        // Same visual language as the single pins: circle on the point,
        // price badge below — the circle carries the station count.
        return L.divIcon({
          html: `
            <div data-station-cluster="${count}" style="position:relative;display:flex;flex-direction:column;align-items:center;">
              <div style="width:40px;height:40px;border-radius:50%;background:var(--color-surface-container);border:2px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;">
                <span style="font-weight:700;font-size:14px;color:var(--color-on-surface);font-variant-numeric:tabular-nums;">${count}</span>
              </div>
              <div style="margin-top:3px;background:var(--color-surface-container);border:1px solid var(--color-outline-variant);border-radius:8px;padding:2px 7px;font-weight:600;font-size:11px;line-height:1.2;color:${minColor};white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);font-variant-numeric:tabular-nums;">${formatPrice(minPrice)} €</div>
            </div>`,
          className: '',
          iconSize: [64, 64],
          iconAnchor: [32, 22],
        });
      },
    });

    const newMarkers = new Map<number, L.Marker>();
    const newData = new Map<number, { price: number; color: string; brand?: string }>();
    for (const { station, price, color } of priced) {
      const icon = makeBrandPin({
        id: station.id,
        brand: station.brand,
        price,
        tierColor: color,
        selected: station.id === selectedId,
        cheapest: station.id === cheapestRef.current,
      });
      const marker = L.marker([station.lat, station.lng], {
        icon,
        // Accessible name of the focusable pin (role="button"), like the charging pins.
        title: `${station.brand ?? station.city ?? ''} · ${formatPrice(price)} €`.replace(/^ · /, ''),
        fuelPrice: price,
        fuelColor: color,
      } as L.MarkerOptions);
      marker.on('click', () => onSelect(station.id));
      marker.on('keypress', (e: L.LeafletKeyboardEvent) => {
        if (!isActivationKey(e.originalEvent)) return;
        e.originalEvent.preventDefault();
        onSelect(station.id);
      });
      cluster.addLayer(marker);
      newMarkers.set(station.id, marker);
      newData.set(station.id, { price, color, brand: station.brand });
    }
    markersRef.current = newMarkers;
    dataRef.current = newData;

    clusterRef.current = cluster;
    map.addLayer(cluster);

    return () => {
      if (clusterRef.current) {
        map.removeLayer(clusterRef.current);
      }
    };
    // We deliberately depend only on `priced` and `onSelect` — selection
    // changes are handled below without rebuilding the entire cluster.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, priced, onSelect]);

  // Update only the affected markers without rebuilding the cluster when
  // the selection or the cheapest-in-view changes.
  useEffect(() => {
    for (const [id, marker] of markersRef.current) {
      const data = dataRef.current.get(id);
      if (!data) continue;
      marker.setIcon(
        makeBrandPin({
          id,
          brand: data.brand,
          price: data.price,
          tierColor: data.color,
          selected: id === selectedId,
          cheapest: id === cheapestId,
        }),
      );
    }
  }, [selectedId, cheapestId]);

  return null;
}

/** Compact dropdown chip (Fuel ▾ / Sort ▾) for the sidebar controls row. */
function DropdownChip<T extends string>({
  label,
  value,
  options,
  open,
  onToggle,
  onSelect,
}: {
  label: string;
  value: string;
  options: { id: T; label: string }[];
  open: boolean;
  onToggle: () => void;
  onSelect: (id: T) => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onToggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onToggle]);

  return (
    <div className="relative min-w-0">
      <button
        onClick={onToggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        title={label}
        className={[
          'w-full flex items-center justify-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors active:scale-95',
          open
            ? 'bg-surface-container-high text-on-surface border border-outline-strong'
            : 'bg-surface-container text-on-surface border border-outline-variant hover:border-outline-strong',
        ].join(' ')}
      >
        <span className="truncate">{value}</span>
        <Icon name="expand_more" size={14} className="shrink-0 text-on-surface-variant" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[590]" onClick={onToggle} aria-hidden="true" />
          <ul
            role="listbox"
            aria-label={label}
            className="absolute z-[600] top-full mt-1 left-0 min-w-[150px] bg-surface-container-high border border-outline-variant rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.45)] overflow-hidden py-1"
          >
            {options.map((o) => {
              const active = o.label === value;
              return (
                <li key={o.id}>
                  <button
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onSelect(o.id);
                      onToggle();
                    }}
                    className={[
                      'w-full text-left px-3 py-2 text-body-sm flex items-center justify-between gap-2',
                      active
                        ? 'text-primary font-semibold'
                        : 'text-on-surface hover:bg-surface-container',
                    ].join(' ')}
                  >
                    {o.label}
                    {active && <Icon name="check" size={16} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

export function MapScreen() {
  // The list rows carry the country alert themselves (no StaleReading on a row).
  const ageOf = usePriceAgeView({ countryShownElsewhere: false });
  const f = useFilters();
  const { t } = useI18n();
  const nav = useViewNav();
  const fav = useFavorites();
  const { stations, loading, loadedFor, outcome: radiusOutcome, retry: retryRadius } = useNearbyStations();
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [popupId, setPopupId] = useState<number | null>(null);
  const [panTarget, setPanTarget] = useState<{ lat: number; lng: number; key: number } | null>(null);
  const [openMenu, setOpenMenu] = useState<'fuel' | 'sort' | 'kw' | 'network' | null>(null);
  // Mobile: height of the « old prices » banner in the floating top column, so
  // the status chips anchored under that column (top-32…) move down instead of
  // covering it. 0 when hidden, and always 0 on desktop (banner in the sidebar).
  const [staleBannerH, setStaleBannerH] = useState(0);
  /** 'hidden' = sheet is fully tucked away (default; small pill to reopen).
   *  'collapsed' = ~200 px peek with horizontal carousel.
   *  'expanded'  = ~60vh full vertical scrollable list. */
  const [sheetState, setSheetState] = useState<'hidden' | 'collapsed' | 'expanded'>('hidden');
  const sheetExpanded = sheetState === 'expanded';
  const sheetHidden = sheetState === 'hidden';
  const [pendingFocusId, setPendingFocusId] = useState<number | null>(null);
  const [locationDenied, setLocationDenied] = useState(false);
  const [locating, setLocating] = useState(false);
  // Bumped to force a fly-to on the user's position even when coords didn't
  // change (e.g. tapping "Me localiser" after panning away, or returning to
  // the map after refreshing the location from Settings).
  const [recenterKey, setRecenterKey] = useState(0);
  const sidePanelRef = useRef<HTMLDivElement>(null);
  const carouselRef = useRef<HTMLDivElement>(null);

  // OSRM route state (spec §4). `routeSeq` guards against a stale response
  // overwriting a newer request or a request cancelled by the user.
  // `origin` pins the route to the user position it was computed from: when
  // the position object changes, the route silently expires (no effect needed).
  const [route, setRoute] = useState<
    (RouteResult & { stationId: number | string; origin: typeof f.userLocation }) | null
  >(null);

  // Map mode: fuel pins OR charging pins, never both (SPEC B10). Charging data
  // is only requested in « Bornes » mode.
  const ev = useEv();
  const view = modeView(ev.mode);
  const evData = useNearbyEvStations();
  const [evPopupId, setEvPopupId] = useState<string | null>(null);
  // A card belongs to the mode it was opened in: any mode change (segment,
  // filter sheet, favorite) closes both, so a back-and-forth never revives a
  // card the user had left. State adjusted during render, no effect needed.
  const [popupMode, setPopupMode] = useState(ev.mode);
  if (popupMode !== ev.mode) {
    setPopupMode(ev.mode);
    setPopupId(null);
    setEvPopupId(null);
  }
  // « Libre maintenant » only applies where recent availability exists: in
  // ES/PT (never published) or when every reading is too old (robot late), it
  // would hide every charger, so it is ignored and the filter sheet says why.
  // Evaluated against the load time, not the render time.
  const evFreeNow = useMemo(() => evFreeNowState(evData.stations, evData.loadedAt), [evData.stations, evData.loadedAt]);
  const evFilters = useMemo(
    () => ({
      network: ev.network,
      minKw: ev.minKw,
      operators: ev.operators,
      connectors: ev.connectors,
      freeNow: ev.freeNow && evFreeNow === 'ok',
    }),
    [ev.network, ev.minKw, ev.operators, ev.connectors, ev.freeNow, evFreeNow],
  );
  const evVisible = useMemo(
    () => (view.evPins ? evData.stations.filter((s) => matchesEvFilters(s, evFilters, evData.loadedAt)) : []),
    [view.evPins, evFilters, evData.stations, evData.loadedAt],
  );
  // Active EV filters, quoted by the « no charger » toast.
  const evFilterSummary = useMemo(() => {
    const parts = [`≥ ${evFilters.minKw} kW`];
    if (evFilters.network !== 'all') parts.push(t(evFilters.network === 'tesla' ? 'ev.networkTesla' : 'ev.networkOthers'));
    if (evFilters.operators.length > 0) parts.push(evFilters.operators.map(evNetworkLabelOfKey).join(', '));
    if (evFilters.connectors.length > 0) parts.push(evFilters.connectors.map((c) => EV_CONNECTOR_LABEL[c]).join(', '));
    if (evFilters.freeNow) parts.push(t('ev.freeNow').toLowerCase());
    return parts.join(' · ');
  }, [evFilters, t]);
  const evPopup = evPopupId ? evVisible.find((s) => s.id === evPopupId) ?? null : null;
  // Joined string key: the attribution only changes when the set of countries does.
  const evCountriesKey = useMemo(
    () => [...new Set(evData.stations.map(evCountryOf))].sort().join(','),
    [evData.stations],
  );
  const evAttribution = useMemo(
    () => evAttributionHtml(evData.meta, t('ev.attribution'), new Set(evCountriesKey.split(',').filter(Boolean) as CountryCode[])),
    [evData.meta, evCountriesKey, t],
  );
  const onSelectEv = useCallback((id: string) => {
    setPopupId(null);
    setEvPopupId(id);
    const el = carouselRef.current?.querySelector(`[data-ev-station="${CSS.escape(id)}"]`);
    if (el) (el as HTMLElement).scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, []);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const routeSeqRef = useRef(0);
  const activeRoute = route && route.origin === f.userLocation ? route : null;

  // Position for which the automatic framing must not run: the one shown when
  // a station was asked for (favorites, details) — the pan to it wins.
  const [noFitFor, setNoFitFor] = useState<typeof f.userLocation>(null);

  // On mount, pick up any focus-station id passed by the previous screen.
  useEffect(() => {
    const id = nav.consumeFocusStation();
    if (id !== null) {
      setPendingFocusId(id);
      setNoFitFor(f.userLocation);
      // A fuel station was asked for (favorites, details): invisible in « Bornes » mode.
      if (ev.mode !== 'fuel') ev.setMode('fuel');
    }
    // Run once when MapScreen mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Once stations finish loading, fly to the requested focus station.
  useEffect(() => {
    if (pendingFocusId === null) return;
    const match = stations.find((s) => s.id === pendingFocusId);
    if (!match) return;
    setSelectedId(match.id);
    setPanTarget({ lat: match.lat, lng: match.lng, key: Date.now() });
    setPendingFocusId(null);
  }, [pendingFocusId, stations]);

  // Stable identity: StationsCluster rebuilds every marker when it changes,
  // and the charging layer now re-renders this screen more often.
  const onSelectFuel = useCallback((id: number) => {
    setSelectedId(id);
    setPopupId(id);
    setEvPopupId(null);
    const el = carouselRef.current?.querySelector(`[data-station="${id}"]`);
    if (el) (el as HTMLElement).scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, []);

  // ONE set (SPEC R1): stations of the radius around the searched position,
  // filters applied. Pins, colours, list, « Moins cher » and the « N km »
  // label all use it; panning the map never narrows it.
  const priced: PricedStation[] = useMemo(() => {
    if (!f.userLocation) return [];
    return priceStations(stations, {
      fuel: f.selectedFuel,
      brands: f.selectedBrands,
      h24Only: f.openH24Only,
      origin: f.userLocation,
      radiusKm: f.radiusKm,
    });
  }, [stations, f.selectedFuel, f.selectedBrands, f.openH24Only, f.userLocation, f.radiusKm]);

  // List order (the active sort) over the same set.
  const visible = useMemo(() => sortStations(priced, f.sortBy), [priced, f.sortBy]);

  /** Cheapest station of the radius (accent badge on pin + list). */
  const cheapestId = useMemo(() => cheapestStationId(priced), [priced]);

  // SECOND set (SPEC A6): the stations of the visible area, loaded as the map
  // moves (fuel mode only, A11). Extra pins only — the list, « Moins cher »
  // and « N km » stay on the radius above. The searched position is never
  // changed here (A7).
  const [viewBounds, setViewBounds] = useState<Bounds | null>(null);
  const viewport = useViewportStations(viewBounds, view.fuelPins);
  const viewPins = useMemo(
    () =>
      view.fuelPins
        ? viewportPins(viewport.stations, {
            fuel: f.selectedFuel,
            brands: f.selectedBrands,
            h24Only: f.openH24Only,
            origin: f.userLocation,
            radiusKm: f.radiusKm,
            excludeIds: new Set(priced.map((p) => p.station.id)),
          })
        : [],
    [view.fuelPins, viewport.stations, f.selectedFuel, f.selectedBrands, f.openH24Only, f.userLocation, f.radiusKm, priced],
  );
  // Rebuilt only when one of the two sets changes, not on every pan (C11).
  const mapPins = useMemo<MapPin[]>(() => [...priced, ...viewPins], [priced, viewPins]);

  useEffect(() => {
    // A pin of the view is a valid selection too: without this, a click on a
    // station outside the radius was taken back at once.
    const known = (id: number) =>
      visible.some((p) => p.station.id === id) || viewPins.some((p) => p.station.id === id);
    if (visible.length > 0 && (selectedId === null || !known(selectedId))) {
      setSelectedId(visible[0].station.id);
    }
  }, [visible, viewPins, selectedId]);

  // « Bornes » mode list: chargers of the radius (same set as the pins and the
  // « N km » label), nearest first (no price to sort on).
  const evInView = useMemo(() => {
    const loc = f.userLocation;
    return evVisible
      .map((s) => ({ station: s, distance: loc ? haversineKm(loc.lat, loc.lng, s.lat, s.lng) : 0 }))
      .sort((a, b) => a.distance - b.distance);
  }, [evVisible, f.userLocation]);
  // Automatic framing (SPEC R2): once per position (and « locate me » tap) and
  // per mode, when the data of THAT position is loaded.
  const fitKey =
    f.userLocation && f.userLocation !== noFitFor
      ? `${ev.mode}|${f.userLocation.lat},${f.userLocation.lng}|${recenterKey}`
      : null;
  const fitPoints = useMemo(
    () => (view.evPins ? evVisible : priced.map((p) => p.station)),
    [view.evPins, evVisible, priced],
  );
  const fitReady = view.evPins ? !evData.loading : !loading && loadedFor === f.userLocation;
  const listCount = view.evPins ? evInView.length : visible.length;
  const listLoading = view.evPins ? evData.loading : loading;
  const listFailed = (view.evPins ? evData.outcome : radiusOutcome) === 'failed';

  // When the user-driven inputs change, reset both scroll containers to the
  // start so the first station of the list is the first card the user sees.
  // Panning the map does not change the list (SPEC R1), so it does not reset.
  useEffect(() => {
    if (carouselRef.current) {
      carouselRef.current.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
    }
    if (sidePanelRef.current) {
      sidePanelRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [f.selectedFuel, f.selectedBrands, f.radiusKm, f.openH24Only, f.userLocation, f.sortBy, ev.mode, evFilters]);

  const [shareToast, setShareToast] = useState<string | null>(null);
  useEffect(() => {
    if (!shareToast) return;
    const t = setTimeout(() => setShareToast(null), 2500);
    return () => clearTimeout(t);
  }, [shareToast]);

  // Route error toast auto-dismiss.
  useEffect(() => {
    if (!routeError) return;
    const t = setTimeout(() => setRouteError(null), 3500);
    return () => clearTimeout(t);
  }, [routeError]);

  const onShareZone = async () => {
    if (!f.userLocation) return;
    const url = buildZoneShareUrl({
      coords: f.userLocation,
      fuel: f.selectedFuel,
      radiusKm: f.radiusKm,
      brands: [...f.selectedBrands],
      openH24Only: f.openH24Only,
    });
    const zoneLabel = f.searchLabel ?? `${f.userLocation.lat.toFixed(3)}, ${f.userLocation.lng.toFixed(3)}`;
    const payload = {
      title: t('map.shareZoneTitle'),
      text: t('map.shareZoneText', { fuel: FUEL_LABELS[f.selectedFuel], radius: f.radiusKm, label: zoneLabel }),
      url,
    };
    if (navigator.share) {
      try {
        await navigator.share(payload);
        return;
      } catch {
        // user cancelled → fall through to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareToast(t('common.linkCopied'));
    } catch {
      window.prompt(t('common.copyLink'), url);
    }
  };

  const onLocateMe = async () => {
    setLocating(true);
    try {
      const { coords, denied } = await getBrowserLocation();
      if (coords) {
        f.setUserLocation(coords);
        f.setSearchLabel(await reverseGeocodeLabel(coords));
        setLocationDenied(false);
        setRecenterKey((k) => k + 1);
      } else {
        setLocationDenied(denied);
      }
    } finally {
      setLocating(false);
    }
  };

  const onRoute = async (station: { id: number | string; lat: number; lng: number }) => {
    const origin = f.userLocation;
    if (!origin) {
      setRouteError(t('route.needLocation'));
      return;
    }
    const seq = ++routeSeqRef.current;
    setRouteLoading(true);
    try {
      const r = await fetchRoute(origin, { lat: station.lat, lng: station.lng });
      if (routeSeqRef.current !== seq) return;
      setRoute({ ...r, stationId: station.id, origin });
      // Clear the overlays so the neon route is actually visible.
      setPopupId(null);
      setEvPopupId(null);
      setSheetState('hidden');
    } catch {
      if (routeSeqRef.current === seq) setRouteError(t('route.error'));
    } finally {
      if (routeSeqRef.current === seq) setRouteLoading(false);
    }
  };

  const selectStation = (p: PricedStation) => {
    setSelectedId(p.station.id);
    setPanTarget({ lat: p.station.lat, lng: p.station.lng, key: Date.now() });
    setPopupId(p.station.id);
    setEvPopupId(null);
  };

  // New object each time, so PanToStation flies again to the same place.
  const panTo = (lat: number, lng: number) => setPanTarget((prev) => ({ lat, lng, key: (prev?.key ?? 0) + 1 }));
  const selectEv = (s: EvStation) => {
    setPopupId(null);
    setEvPopupId(s.id);
    panTo(s.lat, s.lng);
  };

  // Gated on the mode at render time: covers every way of switching (segment,
  // filter sheet, focus from favorites).
  // A station of the radius first; otherwise a pin of the view (SPEC A6),
  // coloured against the view, with no distance when there is no position.
  const popupInRadius = view.fuelPins && popupId !== null ? priced.find((p) => p.station.id === popupId) : undefined;
  const popupStation =
    popupInRadius ?? (view.fuelPins && popupId !== null ? viewPins.find((p) => p.station.id === popupId) : undefined);
  const popupReferences = popupInRadius ? priced : viewPins;
  const hasLocation = f.userLocation !== null;
  // The ONE status chip of the map (SPEC A10).
  const status = mapStatus({
    viewport: viewport.status,
    loading: listLoading && hasLocation,
    hasLocation,
    noStationsForFuel: view.fuelPins && !loading && stations.length > 0 && priced.length === 0 && hasLocation,
    viewportStale: viewport.stale,
    radius: radiusOutcome,
    fuelMode: view.fuelPins,
  });
  const evStatus = view.evPins && hasLocation && !activeRoute
    ? chargerStatus({ loading: evData.loading, outcome: evData.outcome, visible: evVisible.length })
    : null;
  // The radius and the view share the chip, so its button loads both again
  // (and meta.json, which has no message of its own: SPEC D4).
  const retryStations = () => {
    retryRadius();
    viewport.retry();
    void retryMeta();
  };
  const emptyReason = emptyListReason({ hasLocation, loading: listLoading, failed: listFailed });
  /** `hint` adds what to do next (desktop list only: the phone's peek has no room). */
  const emptyListText = (hint: boolean): string => {
    switch (emptyReason) {
      case 'welcome':
        return t('map.welcome');
      case 'loading':
        return t(view.evPins ? 'ev.loading' : 'map.loadingStations');
      case 'failed':
        return t(view.evPins ? 'ev.unavailable' : 'map.viewportError');
      case 'none':
        if (view.evPins) return t(hint ? 'map.noVisibleChargersHint' : 'map.noVisibleChargers', { km: f.radiusKm });
        return t(hint ? 'map.noVisibleHint' : 'map.noVisible', { km: f.radiusKm });
    }
  };
  // Default view: rough center of metropolitan France, zoomed out to a country-level view.
  const center: [number, number] = hasLocation
    ? [f.userLocation!.lat, f.userLocation!.lng]
    : [46.6, 2.5];
  const zoom = hasLocation ? 13 : 6;

  const sortOptions = [
    { id: 'price' as const, label: t('stations.sortPrice') },
    { id: 'distance' as const, label: t('stations.sortDistance') },
  ];
  const fuelOptions = FUEL_TYPES.map((fuel) => ({ id: fuel as FuelType, label: FUEL_LABELS[fuel] }));
  const kwOptions = ([50, 150, 250] as const).map((kw) => ({ id: String(kw) as `${EvMinKw}`, label: `≥ ${kw} kW` }));
  const networkOptions = (['all', 'tesla', 'others'] as const).map((n) => ({
    id: n as EvNetwork,
    label: t(n === 'all' ? 'ev.networkAll' : n === 'tesla' ? 'ev.networkTesla' : 'ev.networkOthers'),
  }));

  const renderEvItem = ({ station: s, distance }: { station: EvStation; distance: number }) => (
    <EvListItem
      key={s.id}
      station={s}
      distanceKm={distance}
      selected={evPopupId === s.id}
      onSelect={() => selectEv(s)}
      onLocate={() => panTo(s.lat, s.lng)}
    />
  );

  const renderListItem = (p: PricedStation) => (
    <StationListItem
      key={p.station.id}
      station={p.station}
      price={p.price}
      distanceKm={p.distance}
      priceColor={p.color}
      selected={selectedId === p.station.id}
      cheapest={cheapestId === p.station.id}
      isFavorite={fav.isFavorite(p.station.id)}
      age={ageOf(p.station, p.station.fuels[f.selectedFuel])}
      onSelect={() => selectStation(p)}
      onToggleFavorite={() => fav.toggle(p.station.id)}
      onLocate={() => {
        setSelectedId(p.station.id);
        setPanTarget({ lat: p.station.lat, lng: p.station.lng, key: Date.now() });
      }}
    />
  );

  return (
    <div className="h-full flex">
      {/* ============ Desktop sidebar (spec §4 web) ============ */}
      <aside className="hidden md:flex w-[340px] shrink-0 flex-col bg-surface-container-low border-r border-outline-variant z-[500] h-full">
        {/* Header: logo + title + info→settings */}
        <div className="flex items-center gap-2.5 px-4 pt-4 pb-3 shrink-0">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="w-8 h-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <h1 className="text-headline-md font-bold text-on-surface tracking-tight leading-6">
              FuelRadar
            </h1>
            <p className="text-[11px] text-on-surface-variant truncate">{t('app.subtitle')}</p>
          </div>
          <button
            onClick={nav.goSettings}
            className="p-2 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container active:scale-95 transition-transform shrink-0"
            aria-label={t('nav.settings')}
            title={t('nav.settings')}
          >
            <Icon name="info" size={20} />
          </button>
        </div>

        {/* Search */}
        <div className="px-4 pb-3 shrink-0">
          <SearchBar
            initialLabel={f.searchLabel}
            onResult={(r) => {
              f.setUserLocation({ lat: r.lat, lng: r.lng });
              f.setSearchLabel([r.postcode, r.city].filter(Boolean).join(' '));
              setSelectedId(null);
            }}
          />
        </div>

        {/* Map mode first: the single switch between fuel and charging pins */}
        <div className="px-4 pb-2 shrink-0">
          <ModeSwitch mode={ev.mode} onChange={ev.setMode} />
        </div>

        {/* Controls: fuel ▾ / sort ▾ / filters — or power ▾ / network ▾ / filters */}
        <div className="px-4 pb-3 grid grid-cols-3 gap-2 shrink-0">
          {view.fuelFilters ? (
            <>
              <DropdownChip
                label={t('chips.fuel')}
                value={FUEL_LABELS[f.selectedFuel]}
                options={fuelOptions}
                open={openMenu === 'fuel'}
                onToggle={() => setOpenMenu((m) => (m === 'fuel' ? null : 'fuel'))}
                onSelect={(fuel) => f.setSelectedFuel(fuel)}
              />
              <DropdownChip
                label={t('chips.sort')}
                value={sortOptions.find((o) => o.id === f.sortBy)?.label ?? ''}
                options={sortOptions}
                open={openMenu === 'sort'}
                onToggle={() => setOpenMenu((m) => (m === 'sort' ? null : 'sort'))}
                onSelect={(s) => f.setSortBy(s)}
              />
            </>
          ) : (
            <>
              <DropdownChip
                label={t('ev.minPower')}
                value={`≥ ${ev.minKw} kW`}
                options={kwOptions}
                open={openMenu === 'kw'}
                onToggle={() => setOpenMenu((m) => (m === 'kw' ? null : 'kw'))}
                onSelect={(kw) => ev.setFilters({ minKw: Number(kw) as EvMinKw })}
              />
              <DropdownChip
                label={t('ev.network')}
                value={networkOptions.find((o) => o.id === ev.network)?.label ?? ''}
                options={networkOptions}
                open={openMenu === 'network'}
                onToggle={() => setOpenMenu((m) => (m === 'network' ? null : 'network'))}
                onSelect={(n) => ev.setFilters({ network: n })}
              />
            </>
          )}
          <button
            onClick={() => setFilterOpen(true)}
            className="flex items-center justify-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-semibold bg-surface-container text-on-surface border border-outline-variant hover:border-outline-strong transition-colors active:scale-95 whitespace-nowrap"
          >
            <Icon name="tune" size={14} className="text-on-surface-variant" />
            {t('common.filters')}
          </button>
        </div>

        {/* Prices of a country on screen not refreshed (isCountryLate); never in « Bornes » mode */}
        <StaleDataBanner countries={viewport.countries} className="mx-4 mb-3 shrink-0" />

        {/* List header */}
        <div className="px-4 pb-2 flex items-center justify-between gap-2 shrink-0">
          <span className="text-body-sm text-on-surface-variant truncate">
            {view.evPins
              ? `${t('ev.count', { n: evInView.length })} · ${f.radiusKm} km · ${t('map.sortedByDistance')}`
              : `${t('common.stationsCount', { n: visible.length })} · ${f.radiusKm} km`}
          </span>
          {hasLocation && view.shareZone && (
            <button
              onClick={onShareZone}
              className="p-1.5 rounded-full text-on-surface-variant hover:text-primary hover:bg-surface-container active:scale-95 transition-transform shrink-0"
              aria-label={t('map.shareZone')}
              title={t('map.shareZone')}
            >
              <Icon name="share" size={16} />
            </button>
          )}
        </div>

        {/* Scrollable list: fuel stations or chargers, by mode */}
        <div
          ref={sidePanelRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-3 flex flex-col gap-2"
        >
          {listCount === 0 && (
            <p className="text-center text-body-sm text-on-surface-variant py-lg px-2">{emptyListText(true)}</p>
          )}
          {view.evPins ? evInView.slice(0, 50).map(renderEvItem) : visible.slice(0, 50).map(renderListItem)}
        </div>

        {/* Footer nav: Favorites · Trends · Settings */}
        <footer className="border-t border-outline-variant px-2 py-2 flex items-center justify-around shrink-0">
          <button
            onClick={nav.goFavorites}
            className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
            aria-label={t('nav.favorites')}
          >
            <Icon name="star" size={20} />
            <span className="text-[10px] font-medium">{t('nav.favorites')}</span>
          </button>
          <button
            onClick={nav.goTrends}
            className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
            aria-label={t('nav.trends')}
          >
            <Icon name="insights" size={20} />
            <span className="text-[10px] font-medium">{t('nav.trends')}</span>
          </button>
          <button
            onClick={nav.goSettings}
            className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
            aria-label={t('nav.settings')}
          >
            <Icon name="settings" size={20} />
            <span className="text-[10px] font-medium">{t('nav.settings')}</span>
          </button>
          <InstallButton />
        </footer>
      </aside>

      {/* ============ Map area ============ */}
      <div
        className="flex-1 relative min-w-0 h-full"
        // + the column's gap-2 (8 px) when the banner is shown.
        style={{ '--stale-h': `${staleBannerH ? staleBannerH + 8 : 0}px` } as CSSProperties}
      >
        <MapContainer
          center={center}
          zoom={zoom}
          scrollWheelZoom
          zoomControl={false}
          className="absolute inset-0 z-0"
        >
          <TileLayer
            attribution={darkTiles.attribution}
            url={darkTiles.url}
            tileSize={darkTiles.tileSize}
            zoomOffset={darkTiles.zoomOffset}
          />
          {hasLocation && (
            <>
              <MapRecenter
                lat={f.userLocation!.lat}
                lng={f.userLocation!.lng}
                trigger={recenterKey}
              />
              <SearchRadiusCircle
                lat={f.userLocation!.lat}
                lng={f.userLocation!.lng}
                radiusKm={f.radiusKm}
              />
            </>
          )}
          <FitToNearest fitKey={fitKey} origin={f.userLocation} points={fitPoints} ready={fitReady} failed={listFailed} />
          <PanToStation station={panTarget} />
          <ViewportWatcher onChange={setViewBounds} />
          <RouteLayer route={activeRoute} />
          {/* Exclusive: one family of pins at a time (SPEC B10). */}
          {view.fuelPins && (
            <StationsCluster
              priced={mapPins}
              cheapestId={cheapestId}
              selectedId={selectedId}
              onSelect={onSelectFuel}
            />
          )}
          {view.evPins && (
            <Suspense fallback={null}>
              <EvLayer stations={evVisible} selectedId={evPopupId} onSelect={onSelectEv} attribution={evAttribution} />
            </Suspense>
          )}
        </MapContainer>

        {/* Mobile: floating search + quick chips over the map */}
        <div className="md:hidden absolute top-3 left-3 right-3 z-[400] flex flex-col gap-2">
          <SearchBar
            initialLabel={f.searchLabel}
            onResult={(r) => {
              f.setUserLocation({ lat: r.lat, lng: r.lng });
              f.setSearchLabel([r.postcode, r.city].filter(Boolean).join(' '));
              setSelectedId(null);
            }}
            onOpenFilters={() => setFilterOpen(true)}
          />
          {(() => {
            const QUICK: typeof FUEL_TYPES = ['Gazole', 'SP95', 'E10', 'SP98'];
            const quickList = QUICK.includes(f.selectedFuel)
              ? QUICK
              : [f.selectedFuel, ...QUICK];
            const chip = 'shrink-0 px-3 py-1 rounded-full text-label-caps font-bold tracking-wider whitespace-nowrap shadow-[0_2px_8px_rgba(0,0,0,0.35)]';
            const idle = 'bg-surface-container text-on-surface border border-outline-variant';
            return (
              // One scrollable row so the chips never pile up over the map.
              <div className="flex gap-2 overflow-x-auto no-scrollbar">
                {/* First: the map mode, visible without scrolling at 375 px;
                    the chips after it belong to the current mode only. */}
                <ModeSwitch mode={ev.mode} onChange={ev.setMode} variant="chip" />
                {view.fuelFilters &&
                  quickList.map((fuel) => {
                    const active = f.selectedFuel === fuel;
                    return (
                      <button
                        key={fuel}
                        onClick={() => f.setSelectedFuel(fuel)}
                        className={[chip, 'transition-colors active:scale-95', active ? 'bg-primary text-on-primary' : idle].join(' ')}
                      >
                        {FUEL_LABELS[fuel]}
                      </button>
                    );
                  })}
                {view.evFilters &&
                  ([50, 150, 250] as const).map((kw) => {
                    const active = ev.minKw === kw;
                    return (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => ev.setFilters({ minKw: kw })}
                        aria-pressed={active}
                        className={[chip, 'transition-colors active:scale-95 tabular-nums', active ? 'bg-[#0f766e] text-white border border-[#14b8a6]' : idle].join(' ')}
                      >
                        ≥ {kw} kW
                      </button>
                    );
                  })}
                <span className={[chip, idle].join(' ')}>{f.radiusKm} km</span>
                {view.fuelFilters && f.selectedBrands.size > 0 && (
                  <span className={[chip, idle].join(' ')}>{t('map.brandsCount', { n: f.selectedBrands.size })}</span>
                )}
                {view.fuelFilters && f.openH24Only && (
                  <span className={[chip, 'bg-tertiary-container text-on-tertiary-container border border-primary/30 flex items-center gap-1'].join(' ')}>
                    <Icon name="schedule" size={12} filled /> 24/7
                  </span>
                )}
                {view.evFilters && ev.network !== 'all' && (
                  <span className={[chip, idle].join(' ')}>{t(ev.network === 'tesla' ? 'ev.networkTesla' : 'ev.networkOthers')}</span>
                )}
                {view.evFilters && evFilters.freeNow && (
                  <span className={[chip, idle, 'flex items-center gap-1'].join(' ')}>
                    <span className="inline-block w-2 h-2 rounded-full bg-[#22c55e]" aria-hidden /> {t('ev.freeNow')}
                  </span>
                )}
                {hasLocation && view.shareZone && (
                  <button
                    type="button"
                    onClick={onShareZone}
                    className="shrink-0 bg-surface-container text-primary border border-outline-variant px-3 py-1 rounded-full text-label-caps font-bold tracking-wider whitespace-nowrap flex items-center gap-1 active:scale-95 transition-transform"
                    aria-label={t('map.shareZone')}
                    title={t('map.shareZone')}
                  >
                    <Icon name="share" size={12} /> {t('common.share')}
                  </button>
                )}
              </div>
            );
          })()}
          <StaleDataBanner countries={viewport.countries} onHeightChange={setStaleBannerH} />
        </div>

        {/* ONE status chip at a time (SPEC A10), chosen by mapStatus. The
            live region stays mounted so screen readers hear each change. */}
        <div
          role="status"
          aria-live="polite"
          className="absolute top-32 md:top-6 max-md:mt-[var(--stale-h)] left-1/2 -translate-x-1/2 z-[400] max-w-[90%] w-max flex justify-center"
        >
          {status === 'viewportError' && (
            <LoadNotice kind="error" mapStatus={status} text={t('map.viewportError')} retryLabel={t('common.retry')} onRetry={retryStations} />
          )}
          {status === 'stalePrices' && (
            <LoadNotice kind="stale" mapStatus={status} text={t('load.stale')} retryLabel={t('common.retry')} onRetry={retryStations} />
          )}
          {status === 'loading' && (
            <div
              data-map-status="loading"
              className="bg-surface-container text-on-surface px-4 py-1 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-body-sm border border-outline-variant whitespace-nowrap"
            >
              {t(view.evPins ? 'ev.loading' : 'map.loadingStations')}
            </div>
          )}
          {status === 'welcome' && (
            <div
              data-map-status="welcome"
              className="bg-surface-container text-on-surface px-4 py-2 rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-body-sm border border-outline-variant flex items-center gap-2 min-w-0"
            >
              <Icon name="location_searching" size={16} className="text-primary shrink-0" />
              <span className="truncate">{t('map.welcome')}</span>
            </div>
          )}
          {status === 'tooWide' && (
            <div
              data-map-status="tooWide"
              className="bg-surface-container text-on-surface px-4 py-1.5 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-body-sm border border-outline-variant flex items-center gap-1.5 whitespace-nowrap"
            >
              <Icon name="zoom_in" size={16} className="text-primary shrink-0" />
              {t('map.viewportTooWide')}
            </div>
          )}
          {status === 'noStationsFuel' && (
            <div
              data-map-status="noStationsFuel"
              className="bg-surface-container text-on-surface px-4 py-2 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-body-sm border border-outline-variant text-center"
            >
              {f.openH24Only
                ? t('map.noStationsH24', { fuel: FUEL_LABELS[f.selectedFuel] })
                : t('map.noStationsFuel', { fuel: FUEL_LABELS[f.selectedFuel] })}
            </div>
          )}
        </div>

        {/* Route summary chip */}
        {activeRoute && (
          <div className="absolute top-32 md:top-6 max-md:mt-[var(--stale-h)] left-1/2 -translate-x-1/2 z-[450] bg-surface-container border border-primary/40 rounded-full pl-4 pr-2 py-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)] flex items-center gap-2 whitespace-nowrap">
            <Icon name="directions" size={18} className="text-primary" />
            <span className="text-body-sm font-semibold text-on-surface tabular-nums">
              {formatDistance(activeRoute.distanceM / 1000)} • {formatDuration(activeRoute.durationS)}
            </span>
            <button
              onClick={() => setRoute(null)}
              className="p-1 rounded-full text-on-surface-variant hover:bg-surface-container-high active:scale-95 transition-transform"
              aria-label={t('route.clear')}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        )}

        <button
          onClick={onLocateMe}
          disabled={locating}
          className={[
            'absolute right-4 md:bottom-6 p-md rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95 transition-all z-[400] flex items-center justify-center border',
            locationDenied
              ? 'bg-error-container text-on-error-container border-error'
              : 'bg-surface-container text-primary border-outline-variant',
            sheetExpanded ? 'bottom-[60vh]' : sheetHidden ? 'bottom-24' : 'bottom-48',
          ].join(' ')}
          aria-label={
            locationDenied ? t('map.locateDenied') : locating ? t('map.locating') : t('map.locate')
          }
          title={locationDenied ? t('map.locateDeniedTitle') : t('map.locate')}
        >
          <Icon
            name={locating ? 'sync' : locationDenied ? 'location_disabled' : 'my_location'}
            filled
          />
          {locationDenied && (
            <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-error border-2 border-surface-container" />
          )}
        </button>
        {locationDenied && (
          <div
            role="status"
            aria-live="polite"
            className={[
              'absolute right-4 z-[400] max-w-[280px] bg-error-container text-on-error-container px-3 py-2 rounded-lg shadow-[0_8px_24px_rgba(0,0,0,0.45)] border border-error text-body-sm flex items-start gap-2',
              sheetExpanded
                ? 'bottom-[calc(60vh+72px)]'
                : sheetHidden
                  ? 'bottom-[140px]'
                  : 'bottom-[260px]',
              'md:bottom-24',
            ].join(' ')}
          >
            <Icon name="info" size={16} />
            <span>{t('map.locateDeniedToast')}</span>
          </div>
        )}

        {/* Route error toast */}
        {routeError && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[1200] bg-error-container text-on-error-container border border-error px-4 py-2.5 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] flex items-center gap-2 text-body-sm font-medium animate-[slideUp_220ms_ease-out] max-w-[92vw]"
          >
            <Icon name="warning" size={18} />
            {routeError}
          </div>
        )}

        {/* Mobile: floating pill to re-open the sheet when fully hidden */}
        {sheetHidden && (
          <button
            onClick={() => setSheetState('collapsed')}
            className="md:hidden fixed bottom-20 left-1/2 -translate-x-1/2 z-[450] bg-primary text-on-primary rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] px-4 py-2.5 flex items-center gap-2 text-body-sm font-semibold active:scale-95 transition-transform"
            aria-label={t(view.evPins ? 'map.showChargerList' : 'map.showList')}
          >
            <Icon name="expand_less" size={18} />
            {t(view.evPins ? 'map.seeChargers' : 'map.seeStations', { n: listCount })}
          </button>
        )}

        {/* Mobile: bottom sheet with drag handle, collapsible */}
        <div
          className={[
            'md:hidden fixed left-0 right-0 bottom-16 z-[450] bg-surface-container-low rounded-t-2xl shadow-[0_-8px_24px_rgba(0,0,0,0.45)] border-t border-outline-variant transition-[height] duration-300 ease-out flex flex-col overflow-hidden',
            sheetHidden ? 'h-0 border-t-0 shadow-none' : sheetExpanded ? 'h-[60vh]' : 'h-[210px]',
          ].join(' ')}
          aria-hidden={sheetHidden}
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2 shrink-0 border-b border-outline-variant">
            <button
              onClick={() => setSheetState((s) => (s === 'expanded' ? 'collapsed' : 'expanded'))}
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left active:scale-[0.98] transition-transform"
              aria-label={sheetExpanded ? t('map.collapseList') : t('map.expandList')}
            >
              <Icon name={sheetExpanded ? 'expand_more' : 'expand_less'} size={20} className="text-primary shrink-0" />
              <span className="text-body-lg font-semibold text-on-surface truncate">
                {view.evPins ? t('ev.count', { n: listCount }) : t('common.stationsCount', { n: listCount })}
              </span>
              <span className="text-body-sm text-primary truncate">
                {sheetExpanded ? t('map.collapse') : t('map.expandAll')}
              </span>
            </button>
            <button
              onClick={() => setSheetState('hidden')}
              className="text-body-sm font-semibold text-on-surface-variant px-2.5 py-1 rounded-lg hover:bg-surface-container active:scale-95 transition-transform shrink-0 flex items-center gap-1"
              aria-label={t('map.hideList')}
            >
              <Icon name="close" size={16} />
              {t('map.hide')}
            </button>
          </div>
          <div
            ref={carouselRef}
            className={[
              'flex-1 px-md pb-3 pt-2 gap-gutter overscroll-contain',
              sheetExpanded
                ? 'overflow-y-auto flex flex-col touch-pan-y'
                : 'overflow-x-auto snap-x snap-mandatory flex no-scrollbar touch-pan-x',
            ].join(' ')}
          >
            {listCount === 0 && (
              <p className="text-center text-body-sm text-on-surface-variant py-lg w-full">{emptyListText(false)}</p>
            )}
            {view.evPins &&
              evInView.slice(0, sheetExpanded ? 50 : 20).map((e) =>
                sheetExpanded ? (
                  renderEvItem(e)
                ) : (
                  <div key={e.station.id} className="snap-center shrink-0 w-[85%] max-w-[340px] flex">
                    {renderEvItem(e)}
                  </div>
                ),
              )}
            {view.fuelPins && visible.slice(0, sheetExpanded ? 50 : 20).map((p) =>
              sheetExpanded ? (
                renderListItem(p)
              ) : (
                <div key={p.station.id} className="snap-center shrink-0 w-[85%] max-w-[340px] flex">
                  {renderListItem(p)}
                </div>
              ),
            )}
          </div>
        </div>

        {/* Station popover — floating card bottom-left on desktop, bottom card on mobile */}
        {popupStation && (
          <div className="max-md:fixed max-md:left-3 max-md:right-3 max-md:bottom-[calc(4rem+env(safe-area-inset-bottom)+16px)] md:absolute md:left-6 md:bottom-6 md:w-[380px] md:max-w-[calc(100%-3rem)] z-[1000] md:z-[600]">
            <StationPopover
              station={popupStation.station}
              distanceKm={popupStation.distance}
              selectedFuel={f.selectedFuel}
              referencePrices={popupReferences.map((p) => p.price)}
              isFavorite={fav.isFavorite(popupStation.station.id)}
              routeLoading={routeLoading}
              onToggleFavorite={() => fav.toggle(popupStation.station.id)}
              onOpenDetails={() => {
                setPopupId(null);
                nav.goDetails(popupStation.station.id);
              }}
              onRoute={() => onRoute(popupStation.station)}
              onClose={() => setPopupId(null)}
            />
          </div>
        )}

        {/* Charging station card — same slot as the fuel popover (they are exclusive) */}
        {evPopup && (
          <div className="max-md:fixed max-md:left-3 max-md:right-3 max-md:bottom-[calc(4rem+env(safe-area-inset-bottom)+16px)] md:absolute md:left-6 md:bottom-6 md:w-[380px] md:max-w-[calc(100%-3rem)] z-[1000] md:z-[600]">
            <Suspense fallback={null}>
              <EvStationCard
                station={evPopup}
                distanceKm={f.userLocation ? haversineKm(f.userLocation.lat, f.userLocation.lng, evPopup.lat, evPopup.lng) : null}
                source={evSourceOf(evData.meta, evPopup)}
                now={evData.loadedAt}
                routeLoading={routeLoading}
                onRoute={() => onRoute(evPopup)}
                onClose={() => setEvPopupId(null)}
              />
            </Suspense>
          </div>
        )}

        {/* Charging layer status: data unavailable or from a copy, or nothing in the radius */}
        {(evStatus === 'failed' || evStatus === 'stale') && (
          <LoadNotice
            kind={evStatus === 'failed' ? 'error' : 'stale'}
            text={t(evStatus === 'failed' ? 'ev.unavailable' : 'ev.stale')}
            retryLabel={t('common.retry')}
            onRetry={evData.retry}
            className="absolute top-[10.5rem] md:top-16 max-md:mt-[var(--stale-h)] left-1/2 -translate-x-1/2 z-[400] w-max max-w-[90%]"
          />
        )}
        {evStatus === 'none' && (
          <div
            role="status"
            className="absolute top-[10.5rem] md:top-16 max-md:mt-[var(--stale-h)] left-1/2 -translate-x-1/2 z-[400] bg-surface-container text-on-surface px-3 py-1.5 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-[12px] border border-[#14b8a6]/60 max-w-[90%] text-center flex items-center gap-1.5"
          >
            <Icon name="bolt" size={14} filled className="text-[#2dd4bf] shrink-0" />
            {t('ev.noneWith', { filters: evFilterSummary })}
          </div>
        )}

        {shareToast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[1200] bg-inverse-surface text-inverse-on-surface px-4 py-2.5 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] flex items-center gap-2 text-body-sm font-medium animate-[slideUp_220ms_ease-out]"
          >
            <Icon name="check_circle" filled size={18} />
            {shareToast}
          </div>
        )}
      </div>

      {/* Mounted per opening so its local draft starts from the current
          filters (quick chips may have changed them meanwhile). */}
      {filterOpen && <FilterSheet open onClose={() => setFilterOpen(false)} evStations={view.evPins ? evData.stations : undefined} evFreeNow={view.evPins ? evFreeNow : 'none'} />}
    </div>
  );
}
