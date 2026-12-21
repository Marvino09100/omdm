import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { X, BatteryCharging, BatteryLow, BatteryMedium, BatteryFull, Battery } from 'lucide-react';

// ---------- Toasts ----------
type Toast = { id: number; text: string; kind: 'ok' | 'error' };
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- Modal ----------
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Schließen"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Bestätigungsdialog als Promise: `if (await confirm({...})) ...` */
type ConfirmOpts = { title: string; text: ReactNode; confirm?: string; danger?: boolean; typeToConfirm?: string };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [typed, setTyped] = useState('');
  const ask = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => { setTyped(''); setState({ ...o, resolve }); }), []);
  const close = (v: boolean) => { state?.resolve(v); setState(null); };
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      {state && (
        <Modal title={state.title} onClose={() => close(false)} footer={<>
          <button className="btn" onClick={() => close(false)}>Abbrechen</button>
          <button className={`btn ${state.danger ? 'danger' : 'primary'}`} disabled={!!state.typeToConfirm && typed !== state.typeToConfirm}
            onClick={() => close(true)}>{state.confirm ?? 'Bestätigen'}</button>
        </>}>
          <div>{state.text}</div>
          {state.typeToConfirm && (
            <label className="field" style={{ marginTop: 16 }}>
              <span>Zur Bestätigung <b>{state.typeToConfirm}</b> eingeben</span>
              <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
          )}
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}

// ---------- Formular-Bausteine ----------
export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`toggle ${disabled ? 'disabled' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track"><span className="thumb" /></span>
      <span className="toggle-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Eingabe einer Liste von Paketnamen o. Ä. */
export function TagInput({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState('');
  const add = () => {
    const parts = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean).filter((s) => !value.includes(s));
    if (parts.length) onChange([...value, ...parts]);
    setText('');
  };
  return (
    <div className="tag-input">
      {value.map((v) => (
        <span key={v} className="tag">{v}<button type="button" onClick={() => onChange(value.filter((x) => x !== v))}><X size={12} /></button></span>
      ))}
      <input value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={add}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} />
    </div>
  );
}

// ---------- Anzeige ----------
export function StatusDot({ online }: { online: boolean }) {
  return <span className={`dot ${online ? 'on' : 'off'}`} title={online ? 'Online' : 'Offline'} />;
}

export function BatteryView({ level, charging }: { level: number | null; charging: number | null | boolean }) {
  if (level == null) return <span className="muted">–</span>;
  const Icon = charging ? BatteryCharging : level < 15 ? BatteryLow : level < 50 ? BatteryMedium : level < 90 ? BatteryFull : Battery;
  return (
    <span className={`battery ${level < 20 && !charging ? 'low' : ''}`}><Icon size={16} /> {level}%</span>
  );
}

export function Badge({ children, kind = 'neutral' }: { children: ReactNode; kind?: 'neutral' | 'ok' | 'warn' | 'error' | 'info' }) {
  return <span className={`badge ${kind}`}>{children}</span>;
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h4>{title}</h4>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export const commandStatus: Record<string, { label: string; kind: 'neutral' | 'ok' | 'warn' | 'error' | 'info' }> = {
  pending: { label: 'Wartend', kind: 'neutral' },
  sent: { label: 'Gesendet', kind: 'info' },
  done: { label: 'Ausgeführt', kind: 'ok' },
  failed: { label: 'Fehlgeschlagen', kind: 'error' },
};
