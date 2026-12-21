import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../api';

export interface MapMarker {
  id: string;
  lat: number;
  lon: number;
  accuracy?: number | null;
  color?: string;
  /** Text-Inhalt des Popups (wird als Text eingefügt, nicht als HTML) */
  title?: string;
  lines?: string[];
  onClick?: () => void;
}

interface Props {
  markers: MapMarker[];
  /** Wegverlauf als Linie */
  track?: [number, number][];
  height?: number | string;
  /** Kartenausschnitt automatisch anpassen, wenn sich dieser Schlüssel ändert */
  fitKey?: string;
  selectedId?: string | null;
}

interface MapSettings { tileUrl: string; attribution: string; isDefault: boolean }
const OSM: MapSettings = { tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '', isDefault: true };
let settingsPromise: Promise<MapSettings> | null = null;

/** Kachelserver aus den Server-Einstellungen (einmal je Seitenaufruf geladen). */
function mapSettings(): Promise<MapSettings> {
  settingsPromise ??= api<{ map?: MapSettings }>('/server-info').then((i) => i.map ?? OSM).catch(() => OSM);
  return settingsPromise;
}
export function resetMapSettings() { settingsPromise = null; }

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function attribution(s: MapSettings) {
  if (s.isDefault) return '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>-Mitwirkende';
  return escapeHtml(s.attribution);
}

function popupContent(m: MapMarker): HTMLElement {
  const el = document.createElement('div');
  el.className = 'map-popup';
  if (m.title) { const b = document.createElement('b'); b.textContent = m.title; el.appendChild(b); }
  for (const line of m.lines ?? []) { const d = document.createElement('div'); d.textContent = line; el.appendChild(d); }
  return el;
}

/** Karte mit Gerätepositionen, Genauigkeitskreisen und optionalem Wegverlauf. */
export default function MapView({ markers, track, height = 420, fitKey, selectedId }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const markerRefs = useRef(new Map<string, L.CircleMarker>());
  const lastFit = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView([51.16, 10.45], 6);
    let alive = true;
    mapSettings().then((s) => {
      if (!alive) return;
      // Die Oberfläche sendet sonst keinen Referer (Referrer-Policy: no-referrer). OpenStreetMap blockiert
      // Kachelanfragen ohne Referer (403 „Access blocked“), daher hier nur die Herkunft mitsenden.
      L.tileLayer(s.tileUrl, {
        maxZoom: 19, attribution: attribution(s), referrerPolicy: 'strict-origin-when-cross-origin',
        subdomains: 'abc', crossOrigin: false,
      } as L.TileLayerOptions).addTo(m);
    });
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    // Größe neu berechnen, falls der Container erst nach dem Rendern sichtbar wird (Tabs)
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current);
    return () => { alive = false; ro.disconnect(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    markerRefs.current.clear();
    const bounds: L.LatLngExpression[] = [];

    if (track && track.length > 1) {
      L.polyline(track, { color: '#2563eb', weight: 3, opacity: 0.7 }).addTo(g);
      for (const p of track) bounds.push(p);
    }
    for (const mk of markers) {
      const color = mk.color ?? '#2563eb';
      if (mk.accuracy && mk.accuracy > 0) {
        L.circle([mk.lat, mk.lon], { radius: mk.accuracy, color, weight: 1, fillOpacity: 0.12, interactive: false }).addTo(g);
      }
      const cm = L.circleMarker([mk.lat, mk.lon], { radius: 9, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 })
        .bindPopup(popupContent(mk))
        .addTo(g);
      if (mk.onClick) cm.on('click', mk.onClick);
      markerRefs.current.set(mk.id, cm);
      bounds.push([mk.lat, mk.lon]);
    }

    if (fitKey !== lastFit.current && bounds.length) {
      lastFit.current = fitKey;
      if (bounds.length === 1) m.setView(bounds[0], 16);
      else m.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 17 });
    }
  }, [markers, track, fitKey]);

  useEffect(() => {
    if (!selectedId || !map.current) return;
    const cm = markerRefs.current.get(selectedId);
    if (cm) { map.current.setView(cm.getLatLng(), Math.max(map.current.getZoom(), 15)); cm.openPopup(); }
  }, [selectedId, markers]);

  return <div ref={box} className="map" style={{ height }} />;
}
