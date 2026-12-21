import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth, type User } from '../api';

export default function Login() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ token: string; user: User }>('/auth/login', { body: { username, password } });
      auth.set(r.token, r.user);
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="card stack" onSubmit={submit}>
        <img src="/favicon.svg" alt="" />
        <div>
          <h1>OpenMDM</h1>
          <p className="muted" style={{ textAlign: 'center', margin: 0 }}>Verwaltung Ihrer Android-Geräte</p>
        </div>
        {error && <div className="error-box">{error}</div>}
        <label className="field"><span>Benutzername</span>
          <input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="field"><span>Passwort</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn primary" style={{ justifyContent: 'center' }} disabled={busy || !username || !password}>
          {busy ? 'Anmelden …' : 'Anmelden'}
        </button>
        {window.mdmDesktop && (
          <button type="button" className="btn" style={{ justifyContent: 'center' }} onClick={() => window.mdmDesktop!.changeServer()}>
            Anderen Server wählen
          </button>
        )}
      </form>
    </div>
  );
}
