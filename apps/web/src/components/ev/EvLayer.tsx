import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet.markercluster';
import { useMap } from 'react-leaflet';
import { useI18n } from '../../i18n';
import { EV_CLUSTER_ANCHOR, EV_PIN_ANCHOR, EV_PIN_SIZE, evClusterHtml, evPinHtml, evPinTitle, isActivationKey, type EvPinLabels } from '../../lib/evPin';
import type { EvStation } from '../../types';

/*
 * Charging pins, shown only in « Bornes » mode (the fuel pins are unmounted
 * then), loaded on demand (React.lazy). Same pin and cluster design as the
 * fuel stations; the HTML lives in lib/evPin.ts (tested by node --test).
 */

interface Props {
  stations: EvStation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Reference time for « N libres » (data load time, not render time). */
  now: number;
  /** HTML added to the map attribution while the layer is shown. */
  attribution: string;
}

type EvMarkerOptions = L.MarkerOptions & { evKw: number };

function icon(s: EvStation, selected: boolean, now: number, labels: EvPinLabels) {
  return L.divIcon({ html: evPinHtml(s, { selected, now, labels }), className: '', iconSize: EV_PIN_SIZE, iconAnchor: EV_PIN_ANCHOR });
}

export function EvLayer({ stations, selectedId, onSelect, now, attribution }: Props) {
  const map = useMap();
  const { t } = useI18n();
  const labels = useMemo<EvPinLabels>(() => ({ free: (n) => t('ev.free', { n }), full: t('ev.full') }), [t]);
  const fallbackName = t('ev.fallbackName');
  const markersRef = useRef<Map<string, { marker: L.Marker; station: EvStation }>>(new Map());
  const selectedRef = useRef(selectedId);
  useEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const ctl = map.attributionControl;
    if (!ctl || !attribution) return;
    ctl.addAttribution(attribution);
    return () => {
      ctl.removeAttribution(attribution);
    };
  }, [map, attribution]);

  useEffect(() => {
    // Same clustering as the fuel pins (MapScreen › StationsCluster).
    const cluster = L.markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 50,
      showCoverageOnHover: false,
      disableClusteringAtZoom: 15,
      iconCreateFunction(c) {
        const kws = c.getAllChildMarkers().map((m) => (m.options as EvMarkerOptions).evKw);
        return L.divIcon({ html: evClusterHtml(c.getChildCount(), Math.max(...kws)), className: '', iconSize: EV_PIN_SIZE, iconAnchor: EV_CLUSTER_ANCHOR });
      },
    });
    const markers = new Map<string, { marker: L.Marker; station: EvStation }>();
    for (const s of stations) {
      const marker = L.marker([s.lat, s.lng], {
        icon: icon(s, s.id === selectedRef.current, now, labels),
        keyboard: true,
        title: evPinTitle(s, now, labels, fallbackName),
        evKw: s.kw,
      } as EvMarkerOptions);
      marker.on('click', () => onSelect(s.id));
      marker.on('keypress', (e: L.LeafletKeyboardEvent) => {
        if (!isActivationKey(e.originalEvent)) return;
        e.originalEvent.preventDefault();
        onSelect(s.id);
      });
      cluster.addLayer(marker);
      markers.set(s.id, { marker, station: s });
    }
    markersRef.current = markers;
    map.addLayer(cluster);
    return () => {
      map.removeLayer(cluster);
    };
  }, [map, stations, onSelect, now, labels, fallbackName]);

  // Selection changes only re-render the two affected pins.
  const prevSelected = useRef<string | null>(null);
  useEffect(() => {
    for (const id of [prevSelected.current, selectedId]) {
      if (!id) continue;
      const m = markersRef.current.get(id);
      if (m) m.marker.setIcon(icon(m.station, id === selectedId, now, labels));
    }
    prevSelected.current = selectedId;
  }, [selectedId, now, labels]);

  return null;
}

export default EvLayer;
