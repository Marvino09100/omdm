import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, ChevronLeft, Circle, Square, Bell, Lock, Keyboard, RotateCw, Maximize, Send, Power,
} from 'lucide-react';
import { auth, useApi } from '../api';
import { StatusDot } from '../components/ui';
import type { DeviceDetail } from '../types';

type RemoteState = { state: string; message?: string; inputAvailable?: boolean; width?: number; height?: number };

const QUALITY: Record<string, { quality: number; maxSize: number; fps: number; label: string }> = {
  low: { quality: 40, maxSize: 800, fps: 5, label: 'Niedrig' },
  medium: { quality: 60, maxSize: 1280, fps: 8, label: 'Mittel' },
  high: { quality: 80, maxSize: 1920, fps: 12, label: 'Hoch' },
};

const STATE_TEXT: Record<string, string> = {
  connecting: 'Verbindung zum Server …',
  requesting: 'Verbindung wird aufgebaut …',
  waiting_consent: 'Warte auf Freigabe am Gerät …',
  streaming: '',
  stopped: 'Übertragung beendet',
  denied: 'Freigabe abgelehnt',
  offline: 'Gerät ist offline',
  error: 'Fehler',
  closed: 'Verbindung getrennt',
};

/** Bildschirm eines Geräts ansehen und bedienen. */
export default function RemoteControl() {
  const { id } = useParams();
  const { data: d } = useApi<DeviceDetail>(`/devices/${id}`, ['device']);
  const ws = useRef<WebSocket | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const lastUrl = useRef<string | null>(null);
  const [state, setState] = useState<RemoteState>({ state: 'connecting' });
  const [hasFrame, setHasFrame] = useState(false);
  const [fps, setFps] = useState(0);
  const frames = useRef(0);
  const [quality, setQuality] = useState('medium');
  const [text, setText] = useState('');
  const [attempt, setAttempt] = useState(0);
  const textBuffer = useRef('');
  const textTimer = useRef<number | undefined>(undefined);

  const send = useCallback((msg: Record<string, unknown>) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg));
  }, []);
  const input = useCallback((msg: Record<string, unknown>) => send({ type: 'input', ...msg }), [send]);

  // Verbindung aufbauen
  useEffect(() => {
    if (!id || !auth.token) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${proto}://${location.host}/ws/remote?token=${encodeURIComponent(auth.token)}&device=${encodeURIComponent(id)}`);
    sock.binaryType = 'blob';
    ws.current = sock;
    setState({ state: 'connecting' });
    sock.onopen = () => {
      const q = QUALITY[quality];
      sock.send(JSON.stringify({ type: 'settings', quality: q.quality, maxSize: q.maxSize, fps: q.fps }));
    };
    sock.onmessage = (e) => {
      if (e.data instanceof Blob) {
        const url = URL.createObjectURL(e.data);
        const el = img.current;
        if (el) {
          const old = lastUrl.current;
          el.onload = () => { if (old) URL.revokeObjectURL(old); };
          el.src = url;
        }
        lastUrl.current = url;
        frames.current++;
        setHasFrame(true);
        return;
      }
      try {
        const m = JSON.parse(e.data as string) as RemoteState & { type: string };
        if (m.type === 'state') setState((s) => ({ ...s, ...m, inputAvailable: m.inputAvailable ?? s.inputAvailable }));
      } catch { /* ignorieren */ }
    };
    sock.onclose = (e) => {
      if (ws.current !== sock) return;
      setState({ state: e.code === 4003 ? 'error' : 'closed', message: e.reason || undefined });
    };
    return () => {
      ws.current = null;
      sock.close();
      if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
      lastUrl.current = null;
    };
    // Qualität wird separat gesendet; neu verbinden nur bei Geräte- oder Versuchswechsel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt]);

  // Bildrate anzeigen
  useEffect(() => {
    const t = setInterval(() => { setFps(frames.current); frames.current = 0; }, 1000);
    return () => clearInterval(t);
  }, []);

  const changeQuality = (q: string) => {
    setQuality(q);
    const s = QUALITY[q];
    send({ type: 'settings', quality: s.quality, maxSize: s.maxSize, fps: s.fps });
  };

  // ---- Maus / Touch ----
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  const norm = (e: React.PointerEvent | React.WheelEvent) => {
    const r = img.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    img.current?.focus();
    (e.target as Element).setPointerCapture(e.pointerId);
    down.current = { ...norm(e), t: performance.now() };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = down.current;
    down.current = null;
    if (!start) return;
    const end = norm(e);
    const elapsed = performance.now() - start.t;
    const dist = Math.hypot(end.x - start.x, end.y - start.y);
    if (dist < 0.012) input({ action: elapsed > 600 ? 'long_press' : 'tap', x: start.x, y: start.y });
    else input({ action: 'swipe', x: start.x, y: start.y, x2: end.x, y2: end.y, duration: Math.min(Math.max(elapsed, 80), 2000) });
  };
  const lastWheel = useRef(0);
  const onWheel = (e: React.WheelEvent) => {
    const now = performance.now();
    if (now - lastWheel.current < 350) return;
    lastWheel.current = now;
    const p = norm(e);
    const dy = e.deltaY > 0 ? -0.3 : 0.3;
    input({ action: 'swipe', x: p.x, y: p.y, x2: p.x, y2: Math.min(0.98, Math.max(0.02, p.y + dy)), duration: 250 });
  };

  // ---- Tastatur ----
  const flushText = useCallback(() => {
    if (textBuffer.current) input({ action: 'text', text: textBuffer.current });
    textBuffer.current = '';
  }, [input]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) {
      textBuffer.current += e.key;
      clearTimeout(textTimer.current);
      textTimer.current = window.setTimeout(flushText, 120);
    } else if (e.key === 'Backspace') { flushText(); input({ action: 'key', key: 'backspace' }); }
    else if (e.key === 'Enter') { flushText(); input({ action: 'key', key: 'enter' }); }
    else if (e.key === 'Escape') input({ action: 'key', key: 'back' });
    else return;
    e.preventDefault();
  };

  const sendText = () => {
    if (!text) return;
    input({ action: 'text', text });
    setText('');
  };

  const overlay = state.state !== 'streaming' || !hasFrame;
  const key = (k: string) => () => input({ action: 'key', key: k });

  return (
    <div className="remote-page">
      <div className="remote-head">
        <Link to={`/devices/${id}`} className="muted row" style={{ gap: 4 }}><ArrowLeft size={15} />Zurück zum Gerät</Link>
        <div className="row" style={{ gap: 8 }}>
          {d && <><StatusDot online={d.online} /><b>{d.name}</b></>}
          {state.state === 'streaming' && hasFrame && <span className="muted">{fps} Bilder/s{state.width ? ` · ${state.width}×${state.height}` : ''}</span>}
        </div>
        <div className="row">
          <select value={quality} style={{ width: 'auto' }} onChange={(e) => changeQuality(e.target.value)}>
            {Object.entries(QUALITY).map(([k, q]) => <option key={k} value={k}>Qualität: {q.label}</option>)}
          </select>
          <button className="btn" onClick={() => { setHasFrame(false); setAttempt((a) => a + 1); }}><RotateCw size={16} />Neu verbinden</button>
          <button className="btn" onClick={() => stage.current?.requestFullscreen?.()}><Maximize size={16} />Vollbild</button>
        </div>
      </div>

      {state.inputAvailable === false && state.state === 'streaming' && (
        <div className="warn-box">
          Nur Ansicht: Die Eingabesteuerung ist auf dem Gerät nicht eingeschaltet. Einmalig auf dem Tablet unter
          <b> Einstellungen → Bedienungshilfen → MDM Fernsteuerung</b> einschalten oder per ADB:
          <code> adb shell pm grant org.openmdm.agent android.permission.WRITE_SECURE_SETTINGS</code>
        </div>
      )}

      <div className="remote-body">
        <div className="remote-stage" ref={stage}>
          <img
            ref={img}
            alt=""
            tabIndex={0}
            draggable={false}
            className={hasFrame ? '' : 'hidden'}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => { down.current = null; }}
            onWheel={onWheel}
            onKeyDown={onKeyDown}
            onContextMenu={(e) => { e.preventDefault(); input({ action: 'key', key: 'back' }); }}
          />
          {overlay && (
            <div className="remote-overlay">
              <div className="spinner-text">
                <b>{STATE_TEXT[state.state] ?? state.state}</b>
                {state.message && state.message !== STATE_TEXT[state.state] && <div>{state.message}</div>}
                {['closed', 'denied', 'error', 'stopped', 'offline'].includes(state.state) &&
                  <button className="btn" style={{ marginTop: 14 }} onClick={() => { setHasFrame(false); setAttempt((a) => a + 1); }}><RotateCw size={16} />Erneut versuchen</button>}
              </div>
            </div>
          )}
        </div>

        <div className="remote-side card">
          <div className="card-head"><h2>Steuerung</h2></div>
          <div className="card-body stack">
            <div className="remote-keys">
              <button className="btn" onClick={key('back')} title="Zurück (Esc / Rechtsklick)"><ChevronLeft size={18} />Zurück</button>
              <button className="btn" onClick={key('home')}><Circle size={16} />Start</button>
              <button className="btn" onClick={key('recents')}><Square size={15} />Übersicht</button>
              <button className="btn" onClick={key('notifications')}><Bell size={16} />Mitteilungen</button>
              <button className="btn" onClick={key('lock')}><Lock size={16} />Sperren</button>
              <button className="btn" onClick={key('power')}><Power size={16} />Ein/Aus-Menü</button>
            </div>
            <div className="field">
              <span><Keyboard size={14} /> Text in das aktive Feld eingeben</span>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendText()} placeholder="Text …" />
                <button className="btn" onClick={sendText} disabled={!text}><Send size={16} /></button>
              </div>
            </div>
            <div className="muted small">
              <b>Bedienung:</b> Klicken = Tippen, gedrückt halten = langes Tippen, ziehen = Wischen, Mausrad = Blättern,
              Rechtsklick/Esc = Zurück. Nach einem Klick auf das Bild können Sie direkt tippen.
              <br />Jede Sitzung wird im Protokoll festgehalten, auf dem Gerät ist eine Benachrichtigung sichtbar.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
