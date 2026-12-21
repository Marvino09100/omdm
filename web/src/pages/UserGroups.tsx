import { useState } from 'react';
import { Plus, Pencil, Trash2, UsersRound } from 'lucide-react';
import { api, auth, useApi } from '../api';
import { Empty, Field, Modal, PageHead, TagInput, useConfirm, useToast } from '../components/ui';
import { AppPicker } from './PolicyEditor';
import type { App, UserGroup } from '../types';

export default function UserGroups() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, reload } = useApi<UserGroup[]>('/user-groups');
  const { data: apps } = useApi<App[]>('/apps');
  const [edit, setEdit] = useState<UserGroup | 'new' | null>(null);
  const canEdit = auth.can('operator');
  const label = (pkg: string) => apps?.find((a) => a.package_name === pkg)?.label ?? pkg;

  const del = async (g: UserGroup) => {
    if (!await confirm({ title: 'Nutzergruppe löschen', danger: true, confirm: 'Löschen',
      text: <>Gruppe „{g.name}" löschen? {g.user_count} Nutzer verlieren die Zuordnung und erhalten danach die Standard-Apps der Richtlinie.</> })) return;
    try { await api(`/user-groups/${g.id}`, { method: 'DELETE' }); reload(); } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <>
      <PageHead title="Nutzergruppen" sub="Welche Apps eine Person nach der Anmeldung am Tablet sieht"
        actions={canEdit && <button className="btn primary" onClick={() => setEdit('new')}><Plus size={16} />Neue Gruppe</button>} />
      <div className="card">
        {data && data.length === 0 ? (
          <Empty icon={<UsersRound size={36} />} title="Noch keine Nutzergruppen"
            text="Beispiel: „Pflege“ mit Dokumentations-App und „Verwaltung“ mit Mail und Browser. Nutzer ohne Gruppe erhalten die Standard-Apps aus der Richtlinie (Reiter „Anmeldung“)." />
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Gruppe</th><th>Apps</th><th>Nutzer</th><th>Externe Namen</th><th></th></tr></thead>
            <tbody>{data?.map((g) => (
              <tr key={g.id} className="clickable" onClick={() => canEdit && setEdit(g)}>
                <td><b>{g.name}</b>{g.description && <div className="muted small">{g.description}</div>}</td>
                <td>{g.packages.length ? g.packages.map(label).join(', ') : <span className="muted">keine</span>}</td>
                <td>{g.user_count}</td>
                <td>{g.external_names.length ? g.external_names.join(', ') : <span className="muted">–</span>}</td>
                <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                  {canEdit && <>
                    <button className="icon-btn" title="Bearbeiten" onClick={() => setEdit(g)}><Pencil size={16} /></button>
                    <button className="icon-btn danger" title="Löschen" onClick={() => del(g)}><Trash2 size={16} /></button>
                  </>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {edit && <EditGroup group={edit === 'new' ? null : edit} library={apps ?? []} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function EditGroup({ group, library, onClose, onDone }: { group: UserGroup | null; library: App[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [packages, setPackages] = useState<string[]>(group?.packages ?? []);
  const [externalNames, setExternalNames] = useState<string[]>(group?.external_names ?? []);
  const inLib = (p: string) => library.some((a) => a.package_name === p);

  const save = async () => {
    const body = { name, description, packages, external_names: externalNames };
    try {
      if (group) await api(`/user-groups/${group.id}`, { method: 'PUT', body });
      else await api('/user-groups', { body });
      toast('Gespeichert – Geräte im Login-Modus werden aktualisiert');
      onDone();
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <Modal wide title={group ? `Gruppe „${group.name}“` : 'Neue Nutzergruppe'} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={!name.trim()} onClick={save}>{group ? 'Speichern' : 'Anlegen'}</button>
    </>}>
      <div className="stack">
        <div className="grid2">
          <Field label="Name"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Beschreibung"><input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        </div>
        <div className="section-title">Apps nach der Anmeldung</div>
        <AppPicker library={library} value={packages} onChange={setPackages} />
        <Field label="Weitere Pakete" hint="Vorinstallierte Apps per Paketnamen, z. B. com.android.chrome – mit Enter bestätigen">
          <TagInput value={packages.filter((p) => !inLib(p))} onChange={(extra) => setPackages([...packages.filter(inLib), ...extra])} placeholder="paket.name eingeben …" />
        </Field>
        <div className="section-title">Zuordnung aus externen Quellen</div>
        <Field label="Gruppennamen in LDAP / REST / SQL / CSV" hint="Nutzer, deren Quelle einen dieser Gruppennamen liefert (z. B. AD-Gruppe „GG-Tablet-Pflege“), landen beim Abgleich automatisch in dieser Gruppe. Der eigene Name zählt immer.">
          <TagInput value={externalNames} onChange={setExternalNames} placeholder="Gruppenname eingeben …" />
        </Field>
      </div>
    </Modal>
  );
}
