import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet.markercluster';
import { useMap } from 'react-leaflet';
import { evAvailabilityLevel, evColor } from '../../lib/ev';
import type { EvStation } from '../../types';

/*
 * Charging layer, loaded on demand (React.lazy) the first time the user turns
 * it on. Its own cluster group: the fuel cluster computes the cheapest price
 * of its children and must never see a charging marker.
 */

const DOT: Record<'free' | 'busy' | 'down', string> = { free: '#22c55e', busy: '#f59e0b', down: '#ef4444' };

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/*
 * Overlap with the fuel pins (stations often share a site): priority to fuel.
 * The charging markers live in their own pane BELOW the marker pane, and are
 * drawn as a "flag": a small dot on the exact location, the label offset up
 * and to the right — clear of a round fuel pin (r ≈ 22 px, price label below)
 * sitting on the same spot, so both stay readable and tappable.
 */
const EV_PANE = 'evPane';
const EV_PANE_Z = '590'; // Leaflet markerPane = 600, overlayPane = 400

/** Flag pin: dot = exact location, pill = power (+ published availability dot). */
function makeEvPin(s: EvStation, selected: boolean) {
  const color = evColor(s);
  const level = evAvailabilityLevel(s);
  const dot = level
    ? `<span style="position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:50%;background:${DOT[level]};border:2px solid #fff;"></span>`
    : '';
  const border = selected ? 'var(--color-primary)' : '#ffffff';
  const shadow = selected
    ? '0 0 12px color-mix(in srgb, var(--color-primary) 45%, transparent), 0 3px 8px rgba(0,0,0,0.5)'
    : '0 2px 6px rgba(0,0,0,0.5)';
  return L.divIcon({
    html: `
      <div style="position:relative;width:80px;height:46px;">
        <svg width="26" height="46" style="position:absolute;left:0;top:0;overflow:visible" aria-hidden="true"><line x1="5" y1="41" x2="22" y2="22" stroke="${color}" stroke-width="2" stroke-linecap="round"/></svg>
        <span style="position:absolute;left:0;top:36px;width:10px;height:10px;border-radius:50%;background:${color};border:2px solid #fff;box-sizing:border-box;box-shadow:0 1px 3px rgba(0,0,0,0.5);"></span>
        <div style="position:absolute;left:20px;top:0;height:24px;box-sizing:border-box;padding:0 7px 0 3px;border-radius:8px 8px 8px 3px;background:${color};border:2px solid ${border};box-shadow:${shadow};display:flex;align-items:center;gap:1px;color:#fff;font-weight:700;font-size:11px;line-height:1;white-space:nowrap;font-variant-numeric:tabular-nums;">
          <span class="material-symbols-outlined" style="font-size:15px;font-variation-settings:'FILL' 1;">bolt</span>${escapeHtml(String(Math.round(s.kw)))}<span style="font-size:9px;font-weight:600;margin-left:1px;opacity:.9">kW</span>
          ${dot}
        </div>
      </div>`,
    className: '',
    iconSize: [80, 46],
    iconAnchor: [5, 41],
  });
}

function ensureEvPane(map: L.Map): void {
  if (map.getPane(EV_PANE)) return;
  const pane = map.createPane(EV_PANE);
  pane.style.zIndex = EV_PANE_Z;
}

interface Props {
  stations: EvStation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** HTML added to the map attribution while the layer is shown. */
  attribution: string;
}

export function EvLayer({ stations, selectedId, onSelect, attribution }: Props) {
  const map = useMap();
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
    ensureEvPane(map);
    const cluster = L.markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 45,
      showCoverageOnHover: false,
      disableClusteringAtZoom: 14,
      clusterPane: EV_PANE,
      iconCreateFunction(c) {
        // Same offset as the pins: up and to the right of the centroid, so a
        // fuel cluster on the same spot stays readable.
        return L.divIcon({
          html: `<div style="width:34px;height:28px;border-radius:9px 9px 9px 3px;background:#0f766e;border:2px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;gap:1px;color:#fff;font-weight:700;font-size:12px;font-variant-numeric:tabular-nums;box-sizing:border-box;"><span class="material-symbols-outlined" style="font-size:13px;font-variation-settings:'FILL' 1;">bolt</span>${c.getChildCount()}</div>`,
          className: '',
          iconSize: [34, 28],
          iconAnchor: [-12, 40],
        });
      },
    });
    const markers = new Map<string, { marker: L.Marker; station: EvStation }>();
    for (const s of stations) {
      const marker = L.marker([s.lat, s.lng], { icon: makeEvPin(s, s.id === selectedRef.current), keyboard: true, title: s.name ?? s.op ?? '', pane: EV_PANE });
      marker.on('click', () => onSelect(s.id));
      cluster.addLayer(marker);
      markers.set(s.id, { marker, station: s });
    }
    markersRef.current = markers;
    map.addLayer(cluster);
    return () => {
      map.removeLayer(cluster);
    };
  }, [map, stations, onSelect]);

  // Selection changes only re-render the two affected pins.
  const prevSelected = useRef<string | null>(null);
  useEffect(() => {
    for (const id of [prevSelected.current, selectedId]) {
      if (!id) continue;
      const m = markersRef.current.get(id);
      if (m) m.marker.setIcon(makeEvPin(m.station, id === selectedId));
    }
    prevSelected.current = selectedId;
  }, [selectedId]);

  return null;
}

export default EvLayer;
