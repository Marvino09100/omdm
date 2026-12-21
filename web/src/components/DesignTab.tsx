import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Calculator, Calendar, Camera, Check, FileText, Globe, ImageIcon, ImagePlus, LogOut, Nfc, RefreshCw, Settings as Gear,
  StickyNote, Trash2, Upload, X,
} from 'lucide-react';
import { api, auth, uploadFile, useApi } from '../api';
import { Field, Modal, Toggle, useToast } from './ui';
import { PRESETS, backgroundCss, presetCss, FONT_CSS } from '../design';
import type { App, Appearance, Background, MediaImage, PolicyConfig } from '../types';

// ---------- Bilder mit Anmeldung laden (img-Tags können keinen Authorization-Header senden) ----------
const blobCache = new Map<string, Promise<string>>();

function authImage(id: string): Promise<string> {
  let p = blobCache.get(id);
  if (!p) {
    p = fetch(`/api/images/${encodeURIComponent(id)}/file`, { headers: { Authorization: `Bearer ${auth.token ?? ''}` } })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      .then((b) => URL.createObjectURL(b));
    p.catch(() => blobCache.delete(id));
    blobCache.set(id, p);
  }
  return p;
}

export function useAuthImage(id: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (id) authImage(id).then((u) => alive && setUrl(u)).catch(() => {});
    return () => { alive = false; };
  }, [id]);
  return url;
}

function Thumb({ id, style }: { id: string; style?: CSSProperties }) {
  const url = useAuthImage(id);
  return <div className="thumb" style={{ ...style, backgroundImage: url ? `url("${url}")` : undefined }} />;
}

interface DailyStatus { image: MediaImage | null; lastCheck: number | null; lastError: string | null }

// ---------- Auswahl-Elemente ----------
function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, ReactNode][] }) {
  return (
    <div className="segmented">
      {options.map(([v, l]) => <button type="button" key={v} className={v === value ? 'active' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

const BG_TYPES: [Background['type'], string][] = [
  ['preset', 'Vordefiniert'], ['daily', 'Bild des Tages'], ['image', 'Eigenes Bild'], ['slideshow', 'Diashow'], ['gradient', 'Farbverlauf'], ['color', 'Volltonfarbe'],
];

// ---------- Bildbibliothek ----------
function ImageLibrary({ selected, multiple, onPick, onClose }: {
  selected: string[]; multiple?: boolean; onPick: (ids: string[]) => void; onClose: () => void;
}) {
  const toast = useToast();
  const { data: images, reload } = useApi<MediaImage[]>('/images', ['images']);
  const [sel, setSel] = useState<string[]>(selected);
  const [progress, setProgress] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const added: string[] = [];
    for (const file of Array.from(files)) {
      const form = new FormData();
      form.append('image', file);
      try {
        setProgress(0);
        const img = await uploadFile<MediaImage>('/images', form, setProgress);
        added.push(img.id);
      } catch (e) { toast(`${file.name}: ${(e as Error).message}`, 'error'); }
    }
    setProgress(null);
    if (input.current) input.current.value = '';
    if (added.length) {
      toast(added.length === 1 ? 'Bild hochgeladen' : `${added.length} Bilder hochgeladen`);
      setSel((s) => multiple ? [...s, ...added] : [added[0]]);
      reload();
    }
  };

  const remove = async (img: MediaImage) => {
    if (!confirm(`Bild „${img.name}“ löschen?`)) return;
    try { await api(`/images/${img.id}`, { method: 'DELETE' }); setSel((s) => s.filter((i) => i !== img.id)); reload(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };

  const toggle = (id: string) => setSel((s) => multiple ? (s.includes(id) ? s.filter((i) => i !== id) : [...s, id]) : [id]);

  return (
    <Modal title="Bildbibliothek" wide onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={!sel.length} onClick={() => { onPick(sel); onClose(); }}>
        <Check size={16} />{multiple ? `${sel.length} Bilder verwenden` : 'Bild verwenden'}
      </button>
    </>}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <span className="muted">JPEG, PNG oder WebP bis 15 MB. Für Tablets eignen sich Querformat-Bilder ab 1920 × 1200 Pixel.</span>
        <button className="btn" onClick={() => input.current?.click()}><Upload size={16} />Bilder hochladen</button>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => upload(e.target.files)} />
      </div>
      {progress !== null && <div className="progress" style={{ marginBottom: 12 }}><div style={{ width: `${progress}%` }} /></div>}
      {images?.length === 0 && <div className="empty-images"><ImagePlus size={32} /><div>Noch keine Bilder – laden Sie Hintergründe oder Ihr Logo hoch.</div></div>}
      <div className="image-grid">
        {images?.map((img) => (
          <div key={img.id} className={`image-item ${sel.includes(img.id) ? 'selected' : ''}`} onClick={() => toggle(img.id)}>
            <Thumb id={img.id} />
            {sel.includes(img.id) && <span className="image-check">{multiple ? sel.indexOf(img.id) + 1 : <Check size={14} />}</span>}
            <div className="image-meta">
              <span title={img.name}>{img.name}</span>
              <small className="muted">{img.width && img.height ? `${img.width} × ${img.height}` : ''}{img.usedBy?.length ? ` · in ${img.usedBy.length} Richtl.` : ''}</small>
            </div>
            <button type="button" className="icon-btn danger image-del" title={img.usedBy?.length ? `Verwendet in: ${img.usedBy.join(', ')}` : 'Löschen'}
              onClick={(e) => { e.stopPropagation(); remove(img); }}><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ---------- Hintergrund bearbeiten ----------
function BackgroundEditor({ bg, onChange, allowSame, onPreset }: {
  bg: Background; onChange: (p: Partial<Background>) => void; allowSame?: boolean; onPreset?: (light: boolean) => void;
}) {
  const toast = useToast();
  const [picker, setPicker] = useState<null | 'single' | 'multi'>(null);
  const { data: daily, reload: reloadDaily } = useApi<DailyStatus>(bg.type === 'daily' ? '/daily-image' : null);
  const [loadingDaily, setLoadingDaily] = useState(false);

  const fetchDaily = async () => {
    setLoadingDaily(true);
    try {
      const r = await api<DailyStatus>('/daily-image?refresh=1');
      if (!r.image) toast(r.lastError ? `Bild des Tages nicht verfügbar: ${r.lastError}` : 'Kein Bild des Tages verfügbar', 'error');
      reloadDaily();
      window.dispatchEvent(new Event('mdm-daily'));
    } catch (e) { toast((e as Error).message, 'error'); }
    setLoadingDaily(false);
  };

  const types = allowSame ? [['same', 'Wie Startbildschirm'] as [Background['type'], string], ...BG_TYPES] : BG_TYPES;
  const photo = bg.type === 'image' || bg.type === 'slideshow' || bg.type === 'daily';

  return (
    <div className="stack">
      <div className="chip-row">
        {types.map(([t, l]) => <button type="button" key={t} className={`chip ${bg.type === t ? 'active' : ''}`} onClick={() => onChange({ type: t })}>{l}</button>)}
      </div>

      {bg.type === 'preset' && (
        <div className="preset-grid">
          {PRESETS.map((p) => (
            <button type="button" key={p.id} className={`preset ${bg.preset === p.id ? 'active' : ''}`} onClick={() => { onChange({ preset: p.id }); onPreset?.(p.light); }}>
              <span style={{ background: presetCss(p) }} />
              <small>{p.name}</small>
            </button>
          ))}
        </div>
      )}

      {bg.type === 'color' && (
        <Field label="Farbe"><div className="row" style={{ flexWrap: 'nowrap' }}>
          <input type="color" value={bg.color} onChange={(e) => onChange({ color: e.target.value })} />
          <input className="mono" value={bg.color} onChange={(e) => /^#[0-9a-f]{0,6}$/i.test(e.target.value) && onChange({ color: e.target.value })} style={{ maxWidth: 120 }} />
        </div></Field>
      )}

      {bg.type === 'gradient' && (
        <div className="grid3">
          <Field label="Farbe 1"><input type="color" value={bg.color} onChange={(e) => onChange({ color: e.target.value })} /></Field>
          <Field label="Farbe 2"><input type="color" value={bg.color2} onChange={(e) => onChange({ color2: e.target.value })} /></Field>
          <Field label={`Richtung (${bg.angle}°)`}><input type="range" min={0} max={359} step={15} value={bg.angle} onChange={(e) => onChange({ angle: Number(e.target.value) })} /></Field>
        </div>
      )}

      {bg.type === 'image' && (
        <div className="row">
          {bg.imageId ? <Thumb id={bg.imageId} style={{ width: 160, height: 100 }} /> : <div className="thumb empty"><ImageIcon size={22} /></div>}
          <button type="button" className="btn" onClick={() => setPicker('single')}><ImagePlus size={16} />{bg.imageId ? 'Anderes Bild' : 'Bild wählen oder hochladen'}</button>
        </div>
      )}

      {bg.type === 'slideshow' && (
        <>
          <div className="row">
            {bg.imageIds.slice(0, 6).map((id) => <Thumb key={id} id={id} style={{ width: 96, height: 60 }} />)}
            {bg.imageIds.length > 6 && <span className="muted">+{bg.imageIds.length - 6}</span>}
            <button type="button" className="btn" onClick={() => setPicker('multi')}><ImagePlus size={16} />{bg.imageIds.length ? 'Bilder ändern' : 'Bilder wählen'}</button>
          </div>
          <Field label="Bildwechsel alle (Minuten)"><input type="number" min={1} max={1440} value={bg.intervalMin} onChange={(e) => onChange({ intervalMin: Number(e.target.value) })} style={{ maxWidth: 120 }} /></Field>
        </>
      )}

      {bg.type === 'daily' && (
        <div className="daily-box">
          {daily?.image ? <Thumb id={daily.image.id} style={{ width: 180, height: 112 }} /> : <div className="thumb empty"><ImageIcon size={22} /></div>}
          <div className="stack" style={{ gap: 6 }}>
            <span>Jeden Tag ein neues, frei lizenziertes Foto aus Wikimedia Commons – ähnlich wie „Windows-Blickpunkt“. Der Server lädt das Bild und verteilt es an die Geräte.</span>
            {daily?.image && <small className="muted">{daily.image.caption}</small>}
            {daily?.lastError && <small className="text-error">Letzter Fehler: {daily.lastError}</small>}
            <div><button type="button" className="btn" disabled={loadingDaily} onClick={fetchDaily}><RefreshCw size={15} />{loadingDaily ? 'Lädt …' : daily?.image ? 'Aktualisieren' : 'Jetzt laden'}</button></div>
            <Toggle checked={bg.showCaption} onChange={(v) => onChange({ showCaption: v })} label="Bildbeschreibung und Urheber anzeigen" hint="Die Lizenzen der Fotos verlangen in der Regel eine Quellenangabe." />
          </div>
        </div>
      )}

      {photo && (
        <Field label={`Abdunkeln (${bg.dim} %)`} hint="Verbessert die Lesbarkeit von Uhr und App-Namen auf hellen Bildern.">
          <input type="range" min={0} max={80} step={5} value={bg.dim} onChange={(e) => onChange({ dim: Number(e.target.value) })} />
        </Field>
      )}

      {picker && <ImageLibrary multiple={picker === 'multi'} selected={picker === 'multi' ? bg.imageIds : bg.imageId ? [bg.imageId] : []}
        onClose={() => setPicker(null)} onPick={(ids) => onChange(picker === 'multi' ? { imageIds: ids } : { imageId: ids[0] })} />}
    </div>
  );
}

// ---------- Vorschau ----------
const SAMPLE = [
  { label: 'Browser', icon: Globe, color: '#2563EB' }, { label: 'Kamera', icon: Camera, color: '#0F766E' },
  { label: 'Dokumente', icon: FileText, color: '#EA580C' }, { label: 'Kalender', icon: Calendar, color: '#DC2626' },
  { label: 'Notizen', icon: StickyNote, color: '#CA8A04' }, { label: 'Rechner', icon: Calculator, color: '#4B5563' },
  { label: 'Galerie', icon: ImageIcon, color: '#9333EA' }, { label: 'Einstellungen', icon: Gear, color: '#475569' },
];

const ICON = { small: 48, medium: 64, large: 88 };

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

function Scaled({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useLayoutEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / 1280));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="tablet-screen">
      <div style={{ position: 'absolute', top: 0, left: 0, width: 1280, height: 800, transform: `scale(${scale})`, transformOrigin: 'top left' }}>{children}</div>
    </div>
  );
}

function BackgroundLayer({ bg, children }: { bg: Background; children: ReactNode }) {
  const imageId = bg.type === 'image' ? bg.imageId : bg.type === 'slideshow' ? bg.imageIds[0] : null;
  const { data: daily, reload } = useApi<DailyStatus>(bg.type === 'daily' ? '/daily-image' : null);
  useEffect(() => {
    window.addEventListener('mdm-daily', reload);
    return () => window.removeEventListener('mdm-daily', reload);
  }, [reload]);
  const url = useAuthImage(bg.type === 'daily' ? daily?.image?.id : imageId);
  const photo = bg.type === 'image' || bg.type === 'slideshow' || bg.type === 'daily';
  return (
    <div className="pv-bg" style={{ background: backgroundCss(bg, url) }}>
      {photo && bg.dim > 0 && <div className="pv-dim" style={{ background: `rgba(0,0,0,${bg.dim / 100})` }} />}
      {children}
      {bg.type === 'daily' && bg.showCaption && daily?.image && <div className="pv-caption">{daily.image.caption}</div>}
    </div>
  );
}

function Logo({ id, height }: { id: string; height: number }) {
  const url = useAuthImage(id || null);
  return url ? <img src={url} alt="" style={{ height, maxWidth: height * 4, objectFit: 'contain' }} /> : null;
}

function LauncherPreview({ a, kiosk, loginEnabled, library }: { a: Appearance; kiosk: PolicyConfig['kiosk']; loginEnabled: boolean; library: App[] }) {
  const now = useNow();
  const fg = a.textColor === 'light' ? '#fff' : '#0f172a';
  const sub = a.textColor === 'light' ? 'rgba(255,255,255,.75)' : 'rgba(15,23,42,.65)';
  const labels = kiosk.packages.map((p) => library.find((x) => x.package_name === p)?.label ?? p.split('.').pop() ?? p);
  const apps = (labels.length ? labels : SAMPLE.map((s) => s.label)).slice(0, kiosk.columns * 2).map((l, i) => ({ ...SAMPLE[i % SAMPLE.length], label: l }));
  const size = ICON[a.iconSize];
  const r = a.cornerRadius;
  const tile = (): CSSProperties => {
    switch (a.iconStyle) {
      case 'solid': return { background: a.textColor === 'light' ? 'rgba(255,255,255,.94)' : 'rgba(15,23,42,.88)', boxShadow: '0 6px 18px rgba(0,0,0,.18)' };
      case 'outline': return { border: `2px solid ${a.textColor === 'light' ? 'rgba(255,255,255,.55)' : 'rgba(15,23,42,.4)'}` };
      case 'plain': return {};
      default: return { background: a.textColor === 'light' ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.55)', border: `1px solid ${a.textColor === 'light' ? 'rgba(255,255,255,.18)' : 'rgba(15,23,42,.08)'}`, backdropFilter: 'blur(12px)' };
    }
  };
  const labelColor = a.iconStyle === 'solid' ? (a.textColor === 'light' ? '#0f172a' : '#fff') : fg;
  const time = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <BackgroundLayer bg={a.background}>
      <div className="pv-launcher" style={{ color: fg, ...FONT_CSS[a.font] }}>
        <div className="pv-header">
          {a.logoImageId && <Logo id={a.logoImageId} height={44} />}
          <div style={{ fontSize: 28, fontWeight: 500, flex: 1 }}>{kiosk.mode === 'multi' ? kiosk.title : ''}</div>
          {loginEnabled && <div className="pv-user" style={{ color: fg, borderColor: sub }}><span>Max Muster · Pflege</span><span className="pv-logout" style={{ background: a.accentColor }}><LogOut size={18} />Abmelden</span></div>}
          {a.clock === 'compact' && <div style={{ fontSize: 30, fontWeight: 300 }}>{time}</div>}
        </div>
        {a.clock === 'large' && (
          <div className="pv-hero">
            <div style={{ fontSize: 112, fontWeight: 200, lineHeight: 1 }}>{time}</div>
            {a.showDate && <div style={{ fontSize: 26, color: sub, marginTop: 6 }}>{date}</div>}
            {a.greeting && <div style={{ fontSize: 24, marginTop: 10 }}>{a.greeting}</div>}
          </div>
        )}
        {a.clock !== 'large' && (a.greeting || (a.showDate && a.clock === 'compact')) && (
          <div style={{ padding: '8px 0 0', fontSize: 22, color: sub }}>{[a.greeting, a.showDate && a.clock === 'compact' ? date : ''].filter(Boolean).join(' · ')}</div>
        )}
        {a.layout === 'grid' ? (
          <div className="pv-grid" style={{ gridTemplateColumns: `repeat(${kiosk.columns}, 1fr)`, gap: a.iconStyle === 'plain' ? 12 : 20 }}>
            {apps.map((app, i) => (
              <div key={i} className="pv-tile" style={{ ...tile(), borderRadius: r, padding: a.iconStyle === 'plain' ? 6 : 18 }}>
                <div className="pv-icon" style={{ width: size, height: size, background: app.color, borderRadius: size * 0.28 }}><app.icon size={size * 0.5} color="#fff" /></div>
                {a.showLabels && <div style={{ color: labelColor, fontSize: a.iconSize === 'large' ? 20 : 17, marginTop: 10, textShadow: a.iconStyle === 'plain' && a.textColor === 'light' ? '0 1px 4px rgba(0,0,0,.6)' : undefined }}>{app.label}</div>}
              </div>
            ))}
          </div>
        ) : (
          <div className="pv-list">
            {apps.map((app, i) => (
              <div key={i} className="pv-row" style={{ ...tile(), borderRadius: r }}>
                <div className="pv-icon" style={{ width: size * 0.8, height: size * 0.8, background: app.color, borderRadius: size * 0.22 }}><app.icon size={size * 0.4} color="#fff" /></div>
                <span style={{ color: labelColor, fontSize: 22 }}>{app.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </BackgroundLayer>
  );
}

function LoginPreview({ a, login }: { a: Appearance; login: PolicyConfig['login'] }) {
  const now = useNow();
  const bg = a.loginBackground.type === 'same' ? a.background : a.loginBackground;
  const glass = a.loginCard === 'glass';
  const dark = a.textColor === 'light';
  const cardBg = glass ? (dark ? 'rgba(15,23,42,.55)' : 'rgba(255,255,255,.62)') : (dark ? '#0f172a' : '#ffffff');
  const fg = dark ? '#fff' : '#0f172a';
  const sub = dark ? 'rgba(255,255,255,.7)' : 'rgba(15,23,42,.6)';
  const justify = a.loginPosition === 'left' ? 'flex-start' : a.loginPosition === 'right' ? 'flex-end' : 'center';
  const card = login.allowCard;
  return (
    <BackgroundLayer bg={bg}>
      <div className="pv-login" style={{ justifyContent: justify, ...FONT_CSS[a.font] }}>
        <div className="pv-card" style={{ background: cardBg, color: fg, backdropFilter: glass ? 'blur(18px)' : undefined, borderRadius: Math.max(16, a.cornerRadius + 8) }}>
          {a.logoImageId && <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><Logo id={a.logoImageId} height={52} /></div>}
          <div style={{ fontSize: 64, fontWeight: 200, textAlign: 'center', lineHeight: 1 }}>{now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</div>
          {a.showDate && <div style={{ textAlign: 'center', color: sub, fontSize: 18, marginTop: 4 }}>{now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</div>}
          <div style={{ textAlign: 'center', fontSize: 26, fontWeight: 500, margin: '18px 0 4px' }}>{login.title || 'Anmeldung'}</div>
          {a.loginMessage && <div style={{ textAlign: 'center', color: sub, fontSize: 17, marginBottom: 6 }}>{a.loginMessage}</div>}
          {login.allowCard && login.allowUsername && (
            <div className="pv-tabs"><span style={{ background: a.accentColor, color: '#fff' }}>Ausweis</span><span style={{ color: sub }}>Nutzername</span></div>
          )}
          {card ? (
            <div className="pv-nfc" style={{ borderColor: dark ? 'rgba(255,255,255,.2)' : 'rgba(15,23,42,.15)' }}>
              <div className="pv-nfc-ring" style={{ borderColor: a.accentColor }}><Nfc size={44} color={a.accentColor} /></div>
              <div style={{ fontSize: 19 }}>Ausweis an das Gerät halten</div>
            </div>
          ) : (
            <div className="pv-input" style={{ borderColor: sub, color: sub }}>Nutzername</div>
          )}
          {a.pinPad && (
            <div className="pv-pad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) => (
                <span key={i} style={{ visibility: k ? 'visible' : 'hidden', background: dark ? 'rgba(255,255,255,.1)' : 'rgba(15,23,42,.06)' }}>{k}</span>
              ))}
            </div>
          )}
        </div>
      </div>
    </BackgroundLayer>
  );
}

// ---------- Reiter ----------
export default function DesignTab({ cfg, set, library }: {
  cfg: PolicyConfig; set: (p: Partial<Appearance>) => void; library: App[];
}) {
  const a = cfg.appearance;
  const [view, setView] = useState<'launcher' | 'login'>('launcher');
  const [logoPicker, setLogoPicker] = useState(false);
  const setBg = (key: 'background' | 'loginBackground') => (p: Partial<Background>) => set({ [key]: { ...a[key], ...p } } as Partial<Appearance>);
  const autoText = (light: boolean) => set({ textColor: light ? 'dark' : 'light' });

  return (
    <div className="design-layout">
      <div className="design-preview">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <Segmented value={view} onChange={setView} options={[['launcher', 'Startbildschirm'], ['login', 'Anmeldebildschirm']]} />
          <span className="muted small">Live-Vorschau</span>
        </div>
        <div className="tablet-frame">
          <Scaled>{view === 'launcher'
            ? <LauncherPreview a={a} kiosk={cfg.kiosk} loginEnabled={cfg.login.enabled} library={library} />
            : <LoginPreview a={a} login={cfg.login} />}</Scaled>
        </div>
        {!cfg.kiosk.enabled && !cfg.login.enabled && <p className="muted small">Hinweis: Die Gestaltung wird sichtbar, sobald in dieser Richtlinie der Kiosk- oder Login-Modus eingeschaltet ist.</p>}
      </div>

      <div className="stack">
        <div className="card">
          <div className="card-head"><h2>Hintergrund Startbildschirm</h2></div>
          <div className="card-body"><BackgroundEditor bg={a.background} onChange={setBg('background')} onPreset={autoText} /></div>
        </div>

        <div className="card">
          <div className="card-head"><h2>Apps</h2></div>
          <div className="card-body stack">
            <div className="grid2">
              <Field label="Anordnung"><Segmented value={a.layout} onChange={(v) => set({ layout: v })} options={[['grid', 'Raster'], ['list', 'Liste']]} /></Field>
              <Field label="Symbolgröße"><Segmented value={a.iconSize} onChange={(v) => set({ iconSize: v })} options={[['small', 'Klein'], ['medium', 'Mittel'], ['large', 'Groß']]} /></Field>
            </div>
            <Field label="Darstellung">
              <Segmented value={a.iconStyle} onChange={(v) => set({ iconStyle: v })} options={[['glass', 'Glas'], ['solid', 'Kachel'], ['outline', 'Rahmen'], ['plain', 'Nur Symbol']]} />
            </Field>
            <div className="grid2">
              <Field label={`Ecken (${a.cornerRadius} px)`}><input type="range" min={0} max={40} step={2} value={a.cornerRadius} onChange={(e) => set({ cornerRadius: Number(e.target.value) })} /></Field>
              <Field label="Spalten (Raster)"><input type="number" min={2} max={8} value={cfg.kiosk.columns} disabled title="Im Reiter Kiosk-Modus einstellbar" /></Field>
            </div>
            <Toggle checked={a.showLabels} onChange={(v) => set({ showLabels: v })} label="App-Namen anzeigen" />
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h2>Farben, Schrift und Uhr</h2></div>
          <div className="card-body stack">
            <div className="grid2">
              <Field label="Schriftfarbe"><Segmented value={a.textColor} onChange={(v) => set({ textColor: v })} options={[['light', 'Hell'], ['dark', 'Dunkel']]} /></Field>
              <Field label="Akzentfarbe" hint="Knöpfe, Auswahl, NFC-Symbol"><input type="color" value={a.accentColor} onChange={(e) => set({ accentColor: e.target.value })} /></Field>
            </div>
            <Field label="Schriftart">
              <Segmented value={a.font} onChange={(v) => set({ font: v })} options={[['modern', 'Modern'], ['light', 'Leicht'], ['condensed', 'Schmal'], ['serif', 'Serif'], ['mono', 'Mono']]} />
            </Field>
            <Field label="Uhr"><Segmented value={a.clock} onChange={(v) => set({ clock: v })} options={[['large', 'Groß'], ['compact', 'Klein'], ['none', 'Keine']]} /></Field>
            <Toggle checked={a.showDate} onChange={(v) => set({ showDate: v })} label="Datum anzeigen" />
            <Field label="Begrüßung" hint="Erscheint unter der Uhr, z. B. „Willkommen in der Station 3“."><input value={a.greeting} maxLength={120} onChange={(e) => set({ greeting: e.target.value })} /></Field>
            <Field label="Logo" hint="Wird in der Kopfzeile und auf dem Anmeldebildschirm angezeigt. Am besten PNG mit transparentem Hintergrund.">
              <div className="row">
                {a.logoImageId ? <Thumb id={a.logoImageId} style={{ width: 120, height: 48, backgroundSize: 'contain', backgroundColor: '#e5e7eb' }} /> : <span className="muted">Kein Logo</span>}
                <button type="button" className="btn" onClick={() => setLogoPicker(true)}><ImagePlus size={16} />{a.logoImageId ? 'Ändern' : 'Logo wählen'}</button>
                {a.logoImageId && <button type="button" className="btn" onClick={() => set({ logoImageId: '' })}><X size={16} />Entfernen</button>}
              </div>
            </Field>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h2>Anmeldebildschirm</h2>{!cfg.login.enabled && <span className="muted small">Login-Modus ist aus</span>}</div>
          <div className="card-body stack">
            <BackgroundEditor bg={a.loginBackground} onChange={setBg('loginBackground')} allowSame onPreset={autoText} />
            <div className="grid2">
              <Field label="Anmeldekarte"><Segmented value={a.loginCard} onChange={(v) => set({ loginCard: v })} options={[['glass', 'Transparent'], ['solid', 'Deckend']]} /></Field>
              <Field label="Position"><Segmented value={a.loginPosition} onChange={(v) => set({ loginPosition: v })} options={[['left', 'Links'], ['center', 'Mitte'], ['right', 'Rechts']]} /></Field>
            </div>
            <Field label="Hinweistext" hint="z. B. „Bei Problemen: IT-Hotline 1234“"><input value={a.loginMessage} maxLength={300} onChange={(e) => set({ loginMessage: e.target.value })} /></Field>
            <Toggle checked={a.pinPad} onChange={(v) => set({ pinPad: v })} label="PIN über große Zifferntasten eingeben" hint="Statt der Bildschirmtastatur; angenehmer auf Tablets und mit Handschuhen." />
          </div>
        </div>
      </div>
      {logoPicker && <ImageLibrary selected={a.logoImageId ? [a.logoImageId] : []} onClose={() => setLogoPicker(false)} onPick={(ids) => set({ logoImageId: ids[0] })} />}
    </div>
  );
}

