import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, type Api, type Device } from './api';
import { buildInviteLink } from './invite';
import { withoutStore, withRenamedStore, withStoreOrder } from './listState';
import { AVATAR_COLORS, avatarColor, initial } from './people';
import { QrCode } from './QrCode';
import type { Session } from './session';
import type { ListsState } from './useLists';
import { applyTheme, loadPref, savePref, type ThemePref } from './theme';

const CHOICES: ThemePref[] = ['light', 'dark', 'auto'];

interface Props {
  api: Api;
  lists: ListsState;
  session: Session;
  onSignedOut: () => void;
  onRenamed: (name: string) => void;
  onPersonChanged: (person: string) => void;
  onBack: () => void;
}

export function Settings({ api, lists, session, onSignedOut, onRenamed, onPersonChanged, onBack }: Props) {
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [renamingDevice, setRenamingDevice] = useState<string | null>(null);
  const [editingPerson, setEditingPerson] = useState<string | null>(null);
  const [pickedColor, setPickedColor] = useState<string | null>(null);
  const [savingColor, setSavingColor] = useState(false);
  const renameInput = useRef<HTMLInputElement>(null);
  const personInput = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pref, setPref] = useState<ThemePref>(loadPref);
  const [devices, setDevices] = useState<Device[]>([]);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [recovery, setRecovery] = useState('');
  const [confirmingRecovery, setConfirmingRecovery] = useState(false);

  const myColor = pickedColor ?? avatarColor(session.person, lists.data?.colors);

  const refresh = () =>
    api.devices().then(setDevices, (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) onSignedOut(); // this device was revoked elsewhere
      else setNote('Could not load devices');
    });

  useEffect(() => {
    if (renamingDevice !== null) renameInput.current?.focus(); // once, when the form opens; not on every keystroke
  }, [renamingDevice === null]);

  useEffect(() => {
    if (editingPerson !== null) personInput.current?.focus();
  }, [editingPerson === null]);

  useEffect(() => {
    void refresh();
  }, []);

  const choose = (next: ThemePref) => {
    savePref(next);
    applyTheme(next);
    setPref(next);
  };

  const moveStore = (at: number, by: -1 | 1) => {
    const ids = lists.data?.stores.map((s) => s.id) ?? [];
    const [id] = ids.splice(at, 1);
    if (id === undefined) return;
    ids.splice(at + by, 0, id);
    void lists.mutate((d) => withStoreOrder(d, ids), { kind: 'orderStores', ids });
  };

  const invite = async () => {
    setNote('');
    try {
      const { code } = await api.invite();
      const url = buildInviteLink(location.href, code);
      setLink(url);
      if (navigator.share) await navigator.share({ title: 'Join our Grocery list', url }).catch(() => undefined);
    } catch {
      setNote('Could not create an invite');
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setNote('Link copied');
    } catch {
      setNote('Press and hold the link to copy it');
    }
  };

  const createRecovery = async () => {
    if (!confirmingRecovery) return setConfirmingRecovery(true);
    setConfirmingRecovery(false);
    setNote('');
    setRecovery(''); // never leave an old code on screen while a replacement may be going through
    try {
      setRecovery((await api.createRecovery()).code);
    } catch {
      setNote('Could not create a recovery code. If it may have gone through, the old code might no longer work: try again.');
    }
  };

  const copyRecovery = async () => {
    try {
      await navigator.clipboard.writeText(recovery);
      setNote('Recovery code copied');
    } catch {
      setNote('Press and hold the code to copy it');
    }
  };

  const revoke = async (device: Device) => {
    try {
      await api.revoke(device.deviceId);
      if (device.current) onSignedOut();
      else await refresh();
    } catch (err) {
      if (device.current && err instanceof ApiError && (err.status === 401 || err.status === 404)) onSignedOut(); // already gone
      else setNote(err instanceof ApiError && err.status === 409 ? err.message : 'Could not remove that device');
    }
  };

  const chooseColor = async (color: string) => {
    if (savingColor) return;
    setSavingColor(true); // one save at a time, so a slow first answer cannot undo a later pick
    setPickedColor(color); // shows at once; the lists pick it up from the next sync
    try {
      await api.setColor(color);
    } catch (err) {
      setPickedColor(null);
      setSavingColor(false);
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setNote('Could not save that color');
      return;
    }
    setSavingColor(false);
    try {
      await lists.refresh();
      setPickedColor(null); // the synced colors now say the same thing
    } catch {
      // Saved, just not refreshed yet: the pick stays on screen and the next poll catches up.
    }
  };

  const changePerson = async (name: string) => {
    if (!name) return;
    try {
      const done = await api.setPerson(name);
      setEditingPerson(null); // only close on success, so a failed save keeps what was typed
      setPickedColor(null); // a new name has its own color
      setNote('');
      onPersonChanged(done.person);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setNote('Could not change your name');
    }
  };

  const renameDevice = async (name: string) => {
    if (!name) return;
    try {
      const done = await api.renameDevice(session.deviceId, name);
      setRenamingDevice(null); // only close on success, so a failed save keeps what was typed
      setNote('');
      onRenamed(done.name);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignedOut();
      else setNote('Could not rename this device');
    }
  };

  return (
    <main class="app">
      <header class="top left">
        <button type="button" class="back" onClick={onBack}>
          ‹ Lists
        </button>
        <h1>Settings</h1>
      </header>
      <p class="muted">Signed in as {session.person}</p>

      <details
        class="card"
        onToggle={(e) => {
          if (!e.currentTarget.open) setEditingPerson(null); // closing the card drops an unsaved name edit
        }}
      >
        <summary>
          <strong>You</strong>
        </summary>
        {editingPerson !== null ? (
          <form
            class="add"
            onSubmit={(e) => {
              e.preventDefault();
              void changePerson(editingPerson.trim());
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.isComposing) setEditingPerson(null);
            }}
          >
            <input
              ref={personInput}
              value={editingPerson}
              maxLength={40}
              aria-label="Your name"
              onInput={(e) => setEditingPerson(e.currentTarget.value)}
            />
            <button type="button" onClick={() => setEditingPerson(null)}>
              Cancel
            </button>
            <button type="submit" disabled={!editingPerson.trim()}>
              Save
            </button>
          </form>
        ) : (
          <div class="row">
            <span class="who">
              <span class="av big" aria-hidden="true" style={{ background: myColor }}>
                {initial(session.person)}
              </span>
              {session.person}
            </span>
            <button type="button" onClick={() => setEditingPerson(session.person)}>
              Change name
            </button>
          </div>
        )}
        <div class="muted">Color</div>
        <div class="swatches" role="group" aria-label="Your color">
          {AVATAR_COLORS.map((c) => (
            <button
              type="button"
              class="sw"
              key={c.value}
              aria-label={c.name}
              aria-pressed={c.value === myColor}
              disabled={savingColor}
              style={{ background: c.value }}
              onClick={() => void chooseColor(c.value)}
            />
          ))}
        </div>
        <div class="muted">Shown on the items you add. Old items keep the name they had.</div>
      </details>

      <details class="card">
        <summary>
          <strong>Appearance</strong>
        </summary>
        <div class="muted">This device only</div>
        <div class="seg">
          {CHOICES.map((choice) => (
            <button key={choice} type="button" aria-pressed={pref === choice} onClick={() => choose(choice)}>
              {choice[0]?.toUpperCase() + choice.slice(1)}
            </button>
          ))}
        </div>
      </details>

      <details
        class="card"
        onToggle={(e) => {
          if (!e.currentTarget.open) {
            setRenaming(null); // closing the card drops an unsaved rename and a half-confirmed delete
            setConfirming(null);
          }
        }}
      >
        <summary>
          <strong>Stores</strong>
        </summary>
        {lists.data?.stores.map((store, at, all) => (
          <div class="row store" key={store.id}>
            {renaming?.id === store.id ? (
              <form
                class="add"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = renaming.name.trim();
                  setRenaming(null);
                  if (name) void lists.mutate((d) => withRenamedStore(d, store.id, name), { kind: 'renameStore', id: store.id, name });
                }}
              >
                <input value={renaming.name} maxLength={80} onInput={(e) => setRenaming({ id: store.id, name: e.currentTarget.value })} />
                <button type="submit">Save</button>
              </form>
            ) : (
              <>
                <span>{store.name}</span>
                <span class="acts">
                  <button type="button" aria-label={`Move ${store.name} up`} disabled={at === 0} onClick={() => moveStore(at, -1)}>
                    ↑
                  </button>
                  <button type="button" aria-label={`Move ${store.name} down`} disabled={at === all.length - 1} onClick={() => moveStore(at, 1)}>
                    ↓
                  </button>
                  <button type="button" onClick={() => setRenaming({ id: store.id, name: store.name })}>
                    Rename
                  </button>
                  <button
                    type="button"
                    class="danger"
                    onClick={() => {
                      if (confirming !== store.id) return setConfirming(store.id);
                      setConfirming(null);
                      void lists.mutate((d) => withoutStore(d, store.id), { kind: 'deleteStore', id: store.id });
                    }}
                  >
                    {confirming === store.id ? 'Delete it and its items?' : 'Delete'}
                  </button>
                </span>
              </>
            )}
          </div>
        ))}
      </details>

      <details class="card">
        <summary>
          <strong>Invite your partner</strong>
        </summary>
        <p class="muted">
          One-time link, valid for 24 hours. They scan the code in the app's first screen, or open the link on their iPhone.
        </p>
        <button class="primary" type="button" onClick={() => void invite()}>
          Create invite link
        </button>
        {link && (
          <>
            <QrCode text={link} label="QR code for the invite link" />
            <p class="link">{link}</p>
            <button type="button" onClick={() => void copy()}>
              Copy link
            </button>
          </>
        )}
      </details>

      <details class="card">
        <summary>
          <strong>Recovery code</strong>
        </summary>
        <p class="muted">
          If you ever lose all your devices, this code gets you back in. Keep it somewhere safe, like a password manager. Anyone
          with it can sign in to your household. Lost or sold a phone? Remove it under Devices, then create a new code here.
        </p>
        <button type="button" class={confirmingRecovery ? 'danger' : undefined} onClick={() => void createRecovery()}>
          {confirmingRecovery ? 'This replaces any older code. Create it?' : 'Create a recovery code'}
        </button>
        {recovery && (
          <>
            <p class="link recovery">{recovery}</p>
            <button type="button" onClick={() => void copyRecovery()}>
              Copy code
            </button>
            <p class="tip">Save it now. It will not be shown again.</p>
          </>
        )}
      </details>

      <section class="card">
        <strong>Devices</strong>
        {devices.map((device) => (
          <div class="row" key={device.deviceId}>
            {device.current && renamingDevice !== null ? (
              <form
                class="add"
                onSubmit={(e) => {
                  e.preventDefault();
                  void renameDevice(renamingDevice.trim());
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && !e.isComposing) setRenamingDevice(null);
                }}
              >
                <input ref={renameInput} value={renamingDevice} maxLength={40} onInput={(e) => setRenamingDevice(e.currentTarget.value)} />
                <button type="button" onClick={() => setRenamingDevice(null)}>
                  Cancel
                </button>
                <button type="submit" disabled={!renamingDevice.trim()}>
                  Save
                </button>
              </form>
            ) : (
              <>
                <span>
                  {device.name}
                  {device.current && <span class="muted"> (this device)</span>}
                  <br />
                  <span class="muted">{device.person || 'Not chosen yet'}</span>
                </span>
                <span>
                  {device.current && (
                    <>
                      <button type="button" onClick={() => setRenamingDevice(device.name)}>
                        Rename
                      </button>{' '}
                    </>
                  )}
                  <button type="button" class="danger" disabled={devices.length <= 1} onClick={() => void revoke(device)}>
                    {device.current ? 'Sign out' : 'Remove'}
                  </button>
                </span>
              </>
            )}
          </div>
        ))}
      </section>

      {note && <p class="muted">{note}</p>}
    </main>
  );
}
