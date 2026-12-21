import { useState } from 'react';
import { Plus, Pencil, Trash2, Search, CreditCard, Lock, Unlock, UserRound } from 'lucide-react';
import { api, auth, useApi, fmtDate, fmtAgo } from '../api';
import { Badge, Empty, Field, Modal, PageHead, Toggle, useConfirm, useToast } from '../components/ui';
import type { DeviceUser, SessionRow, UserGroup, UserSource } from '../types';

export default function People() {
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [source, setSource] = useState('');
  const [withoutCard, setWithoutCard] = useState(false);
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (group) params.set('group', group);
  if (source) params.set('source', source);
  if (withoutCard) params.set('card', 'without');
  const { data, reload } = useApi<DeviceUser[]>(`/people?${params}`, ['sessions']);
  const { data: groups } = useApi<UserGroup[]>('/user-groups');
  const { data: sources } = useApi<UserSource[]>('/user-sources');
  const [edit, setEdit] = useState<DeviceUser | 'new' | null>(null);
  const canEdit = auth.can('operator');

  const del = async (u: DeviceUser) => {
    if (!await confirm({ title: 'Nutzer löschen', danger: true, confirm: 'Löschen', text: <>„{u.display_name}" ({u.username}) endgültig löschen? Der Anmeldeverlauf bleibt erhalten.</> })) return;
    try { await api(`/people/${u.id}`, { method: 'DELETE' }); toast('Nutzer gelöscht'); reload(); } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <>
      <PageHead title="Gerätenutzer" sub="Personen, die sich im Login-Modus an Tablets anmelden"
        actions={canEdit && <button className="btn primary" onClick={() => setEdit('new')}><Plus size={16} />Neuer Nutzer</button>} />
      <div className="toolbar">
        <div className="search"><Search size={16} /><input placeholder="Name, Nutzername oder Ausweisnummer …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select style={{ width: 'auto' }} value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">Alle Gruppen</option>
          <option value="none">Ohne Gruppe</option>
          {groups?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <select style={{ width: 'auto' }} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Alle Quellen</option>
          <option value="local">Im MDM angelegt</option>
          {sources?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <Toggle checked={withoutCard} onChange={setWithoutCard} label="Ohne Ausweis" />
      </div>
      <div className="card">
        {data && data.length === 0 ? (
          <Empty icon={<UserRound size={36} />} title="Keine Nutzer gefunden"
            text="Legen Sie Nutzer hier an, importieren Sie eine CSV-Datei oder binden Sie eine externe Quelle an (LDAP, REST, SQL). Ausweise lassen sich am bequemsten mit der Admin-App einscannen." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Ausweis</th><th>Gruppe</th><th>Quelle</th><th>Status</th><th>Letzte Anmeldung</th><th></th></tr></thead>
              <tbody>
                {data?.map((u) => (
                  <tr key={u.id} className="clickable" onClick={() => setEdit(u)}>
                    <td><b>{u.display_name}</b><div className="muted small">{u.username}</div></td>
                    <td>{u.card_uid ? <code>{u.card_uid}</code> : <span className="muted">–</span>}</td>
                    <td>{u.group_name ?? <span className="muted">–</span>}</td>
                    <td>{u.source_name ?? 'OpenMDM'}</td>
                    <td>
                      {!u.active ? <Badge>Deaktiviert</Badge> : u.locked ? <Badge kind="error">Gesperrt</Badge> : <Badge kind="ok">Aktiv</Badge>}
                      {!u.has_pin && u.source_type !== 'ldap' && u.source_type !== 'rest' && <> <Badge kind="warn">Keine PIN</Badge></>}
                    </td>
                    <td>{fmtAgo(u.last_login)}</td>
                    <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                      <button className="icon-btn" title="Bearbeiten" onClick={() => setEdit(u)}><Pencil size={16} /></button>
                      {canEdit && u.source_id == null && <button className="icon-btn danger" title="Löschen" onClick={() => del(u)}><Trash2 size={16} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && <EditPerson user={edit === 'new' ? null : edit} groups={groups ?? []} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function EditPerson({ user, groups, onClose, onDone }: { user: DeviceUser | null; groups: UserGroup[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const external = user?.source_id != null;
  const canEdit = auth.can('operator');
  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.display_name ?? '');
  const [groupId, setGroupId] = useState<string>(user?.group_id?.toString() ?? '');
  const [card, setCard] = useState(user?.card_uid ?? '');
  const [pin, setPin] = useState('');
  const [active, setActive] = useState(user ? !!user.active : true);
  const [busy, setBusy] = useState(false);
  const { data: sessions } = useApi<SessionRow[]>(user ? `/people/${user.id}/sessions` : null);

  const pinOk = pin === '' || /^\d{4,12}$/.test(pin);
  const save = async (force = false) => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { display_name: displayName, group_id: groupId ? Number(groupId) : null, active };
      if (!external) body.username = username;
      if (pin) body.pin = pin;
      if (user) {
        if (card.trim() !== (user.card_uid ?? '')) {
          if (card.trim()) await api(`/people/${user.id}/card`, { body: { card_uid: card.trim(), force } });
          else await api(`/people/${user.id}/card`, { method: 'DELETE' });
        }
        await api(`/people/${user.id}`, { method: 'PATCH', body });
      } else {
        await api('/people', { body: { ...body, card_uid: card.trim() || null } });
      }
      toast(user ? 'Gespeichert' : 'Nutzer angelegt');
      onDone();
    } catch (e) {
      const msg = (e as Error).message;
      if (user && msg.includes('bereits') && msg.includes('zugeordnet') && !force) {
        setBusy(false);
        if (await confirm({ title: 'Ausweis neu zuordnen', confirm: 'Neu zuordnen', text: <>{msg}. Soll der Ausweis stattdessen „{displayName}" zugeordnet werden?</> })) return save(true);
        return;
      }
      toast(msg, 'error');
    } finally { setBusy(false); }
  };

  const removePin = async () => {
    if (!user || !await confirm({ title: 'PIN entfernen', danger: true, confirm: 'Entfernen', text: 'Ohne PIN kann sich die Person nicht mehr anmelden (außer bei Quellen, die die PIN selbst prüfen).' })) return;
    try { await api(`/people/${user.id}`, { method: 'PATCH', body: { pin: null } }); toast('PIN entfernt'); onDone(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  const unlock = async () => {
    try { await api(`/people/${user!.id}/unlock`, { body: {} }); toast('Sperre aufgehoben'); onDone(); } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <Modal wide title={user ? user.display_name : 'Neuer Gerätenutzer'} onClose={onClose} footer={canEdit ? <>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={busy || !pinOk || (!external && username.trim().length < 2)} onClick={() => save()}>{user ? 'Speichern' : 'Anlegen'}</button>
    </> : <button className="btn" onClick={onClose}>Schließen</button>}>
      <fieldset disabled={!canEdit} style={{ border: 'none', padding: 0, margin: 0 }} className="stack">
        {external && <div className="hint-box">Dieser Nutzer stammt aus der Quelle „{user!.source_name}“. Nutzername und Name werden beim Abgleich überschrieben; Ausweis, Gruppe und PIN können Sie hier ergänzen, falls die Quelle sie nicht liefert.</div>}
        {user?.locked && <div className="hint-box row" style={{ justifyContent: 'space-between' }}>
          <span><Lock size={15} /> Nach zu vielen Fehlversuchen gesperrt bis {fmtDate(user.locked_until)}</span>
          <button type="button" className="btn small" onClick={unlock}><Unlock size={15} />Entsperren</button>
        </div>}
        <div className="grid2">
          <Field label="Nutzername"><input autoFocus={!user} value={username} disabled={external} onChange={(e) => setUsername(e.target.value)} /></Field>
          <Field label="Anzeigename"><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={username} /></Field>
          <Field label="Nutzergruppe" hint="Bestimmt, welche Apps nach der Anmeldung erscheinen">
            <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">– keine (Standard-Apps der Richtlinie) –</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          <Field label={<><CreditCard size={14} /> Ausweisnummer (NFC-UID)</>} hint="Hex, z. B. 04A1B2C3D4. Am einfachsten mit der Admin-App einscannen.">
            <input value={card} onChange={(e) => setCard(e.target.value.toUpperCase())} placeholder="nicht zugeordnet" />
          </Field>
          <Field label={user?.has_pin ? 'Neue PIN' : 'PIN'} hint={pinOk ? (user?.has_pin ? 'Leer lassen, um die PIN zu behalten' : '4 bis 12 Ziffern') : 'Nur 4 bis 12 Ziffern'}>
            <input type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder={user?.has_pin ? '••••' : ''} />
          </Field>
          <div style={{ paddingTop: 22 }}>
            <Toggle checked={active} onChange={setActive} label="Konto aktiv" hint="Deaktivierte Nutzer können sich nicht anmelden" />
          </div>
        </div>
        {user?.has_pin && <div><button type="button" className="btn small" onClick={removePin}>PIN entfernen</button></div>}
      </fieldset>
      {user && <>
        <div className="section-title">Letzte Anmeldungen</div>
        {sessions?.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Gerät</th><th>Art</th><th>Beginn</th><th>Ende</th></tr></thead>
            <tbody>{sessions.slice(0, 10).map((s) => (
              <tr key={s.id}><td>{s.device_name ?? s.device_id}</td><td>{s.method === 'card' ? 'Ausweis' : 'Nutzername'}</td>
                <td>{fmtDate(s.started_at)}</td><td>{s.ended_at ? <>{fmtDate(s.ended_at)} <span className="muted small">{s.end_reason}</span></> : <Badge kind="ok">angemeldet</Badge>}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <p className="muted">Noch keine Anmeldungen.</p>}
      </>}
    </Modal>
  );
}
