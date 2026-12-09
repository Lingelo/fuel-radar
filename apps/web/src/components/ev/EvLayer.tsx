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

/** Rounded-square pin (fuel pins are round) + power label; dot = published availability. */
function makeEvPin(s: EvStation, selected: boolean) {
  const color = evColor(s);
  const level = evAvailabilityLevel(s);
  const dot = level
    ? `<span style="position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:50%;background:${DOT[level]};border:2px solid #fff;"></span>`
    : '';
  const border = selected ? 'var(--color-primary)' : '#ffffff';
  const shadow = selected
    ? '0 0 12px color-mix(in srgb, var(--color-primary) 45%, transparent), 0 4px 10px rgba(0,0,0,0.5)'
    : '0 3px 8px rgba(0,0,0,0.5)';
  return L.divIcon({
    html: `
      <div style="position:relative;display:flex;flex-direction:column;align-items:center;">
        <div style="position:relative;width:30px;height:30px;border-radius:9px;background:${color};border:2px solid ${border};box-shadow:${shadow};display:flex;align-items:center;justify-content:center;color:#fff;">
          <span class="material-symbols-outlined" style="font-size:19px;font-variation-settings:'FILL' 1;">bolt</span>
          ${dot}
        </div>
        <div style="margin-top:2px;background:var(--color-surface-container);border:1px solid var(--color-outline-variant);border-radius:6px;padding:1px 5px;font-weight:700;font-size:10px;line-height:1.2;color:var(--color-on-surface);white-space:nowrap;font-variant-numeric:tabular-nums;">${escapeHtml(String(Math.round(s.kw)))} kW</div>
      </div>`,
    className: '',
    iconSize: [44, 50],
    iconAnchor: [22, 15],
  });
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
    const cluster = L.markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 45,
      showCoverageOnHover: false,
      disableClusteringAtZoom: 14,
      iconCreateFunction(c) {
        return L.divIcon({
          html: `<div style="width:36px;height:36px;border-radius:10px;background:#0f766e;border:2px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;gap:1px;color:#fff;font-weight:700;font-size:12px;font-variant-numeric:tabular-nums;"><span class="material-symbols-outlined" style="font-size:14px;font-variation-settings:'FILL' 1;">bolt</span>${c.getChildCount()}</div>`,
          className: '',
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        });
      },
    });
    const markers = new Map<string, { marker: L.Marker; station: EvStation }>();
    for (const s of stations) {
      const marker = L.marker([s.lat, s.lng], { icon: makeEvPin(s, s.id === selectedRef.current), keyboard: true, title: s.name ?? s.op ?? '' });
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
