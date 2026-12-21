import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Tablet, ShieldCheck, Package, FolderTree, QrCode, ScrollText, Users, Settings, LogOut, Map as MapIcon, UserRound, UsersRound, Database, History } from 'lucide-react';
import { auth, useLive } from './api';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Devices from './pages/Devices';
import DeviceDetail from './pages/DeviceDetail';
import Policies from './pages/Policies';
import PolicyEditor from './pages/PolicyEditor';
import Apps from './pages/Apps';
import Groups from './pages/Groups';
import Enrollment from './pages/Enrollment';
import Events from './pages/Events';
import UsersPage from './pages/Users';
import SettingsPage from './pages/Settings';
import MapPage from './pages/MapPage';
import RemoteControl from './pages/RemoteControl';
import People from './pages/People';
import UserGroups from './pages/UserGroups';
import UserSources from './pages/UserSources';
import Sessions from './pages/Sessions';

declare global {
  interface Window { mdmDesktop?: { isDesktop: true; changeServer: () => void; notify: (title: string, body: string) => void; version: string } }
}

function Layout() {
  const navigate = useNavigate();
  const user = auth.user;

  // Desktop-App: Benachrichtigung, wenn ein Gerät offline geht
  useLive((m) => {
    if (window.mdmDesktop && m.type === 'device' && m.online === false && m.deviceId) {
      window.mdmDesktop.notify('Gerät offline', `Ein Gerät hat die Verbindung verloren.`);
    }
  }, ['device']);

  const logout = () => { auth.clear(); navigate('/login'); };
  const link = (to: string, icon: React.ReactNode, label: string) => (
    <NavLink to={to} end={to === '/'}>{icon}<span>{label}</span></NavLink>
  );

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <img src="/favicon.svg" alt="" />
          <span>OpenMDM<small>Geräteverwaltung</small></span>
        </div>
        <nav className="nav">
          {link('/', <LayoutDashboard size={18} />, 'Übersicht')}
          {link('/devices', <Tablet size={18} />, 'Geräte')}
          {link('/groups', <FolderTree size={18} />, 'Gruppen')}
          {link('/map', <MapIcon size={18} />, 'Karte')}
          <div className="section">Login-Modus</div>
          {link('/people', <UserRound size={18} />, 'Gerätenutzer')}
          {link('/user-groups', <UsersRound size={18} />, 'Nutzergruppen')}
          {link('/sessions', <History size={18} />, 'Anmeldungen')}
          {auth.can('admin') && link('/user-sources', <Database size={18} />, 'Nutzerquellen')}
          <div className="section">Konfiguration</div>
          {link('/policies', <ShieldCheck size={18} />, 'Richtlinien')}
          {link('/apps', <Package size={18} />, 'Apps')}
          {link('/enrollment', <QrCode size={18} />, 'Registrierung')}
          <div className="section">System</div>
          {link('/events', <ScrollText size={18} />, 'Protokoll')}
          {auth.can('admin') && link('/users', <Users size={18} />, 'Benutzer')}
          {link('/settings', <Settings size={18} />, 'Einstellungen')}
        </nav>
        <div className="side-foot">
          <div className="user">{user?.username}<small>{{ admin: 'Administrator', operator: 'Operator', viewer: 'Nur lesen' }[user?.role ?? 'viewer']}</small></div>
          <button onClick={logout} title="Abmelden"><LogOut size={17} /></button>
        </div>
      </aside>
      <main className="main">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/devices" element={<Devices />} />
          <Route path="/devices/:id" element={<DeviceDetail />} />
          <Route path="/devices/:id/remote" element={<RemoteControl />} />
          <Route path="/groups" element={<Groups />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/policies" element={<Policies />} />
          <Route path="/policies/:id" element={<PolicyEditor />} />
          <Route path="/apps" element={<Apps />} />
          <Route path="/enrollment" element={<Enrollment />} />
          <Route path="/events" element={<Events />} />
          <Route path="/users" element={<UsersPage />} />
          <Route path="/people" element={<People />} />
          <Route path="/user-groups" element={<UserGroups />} />
          <Route path="/user-sources" element={<UserSources />} />
          <Route path="/sessions" element={<Sessions />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}

/** Prüft die Anmeldung bei jedem Seitenwechsel neu (useLocation abonniert Navigationen). */
function RequireAuth() {
  useLocation();
  return auth.token ? <Layout /> : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/*" element={<RequireAuth />} />
    </Routes>
  );
}
