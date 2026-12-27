import { useEffect, useRef, useState } from 'preact/hooks';
import { aisleFor, byAisle, loadShut, saveShut } from './aisle';
import type { Api, Item, ItemUpdate } from './api';
import { Celebration } from './Celebration';
import { EditSheet, type ItemChanges } from './EditSheet';
import { emojiFor } from './emoji';
import { newId } from './ids';
import { arrivalFromOthers } from './news';
import { avatarColor, firstWord, greeting, initial } from './people';
import { DAY_MS, forStore, isLastToBuy, isResting, withItemUpdate, nextStore, pickStore, suggestionsFor, withChecked, withNewItem, withNewStore, withoutChecked, withEditedItem, withoutFrequent, withoutItem, withPinned, findExisting, splitNames, splitParts, pasteNames, MAX_NAME, MAX_ADD_TEXT, type Match } from './listState';
import type { Session } from './session';
import { ScanSheet } from './ScanSheet';
import { SwipeRow } from './SwipeRow';
import type { ListsState } from './useLists';
import { useWakeLock } from './useWakeLock';

const repeatLabel = (days: number) => (days === 7 ? 'weekly' : days === 14 ? 'every 2 weeks' : days === 30 ? 'monthly' : '');
const dayLabel = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

const changes = (n: number) => `${n} change${n === 1 ? '' : 's'}`;

const LAST_STORE = 'grocery.store';
const ALL = 'all'; // the consolidated tab; remembered in the same place as a store id
const TOAST_MS = 5000;
const FRESH_MS = 4000;
const CLEARED_MS = 6000;
const UNDO_MS = 6000; // a delete is only sent once this has passed without Undo

function remembered(): string | null {
  try {
    return localStorage.getItem(LAST_STORE);
  } catch {
    return null;
  }
}

interface Props {
  api: Api;
  lists: ListsState;
  session: Session;
  onOpenSettings: () => void;
}

export function Lists({ api, lists, session, onOpenSettings }: Props) {
  const [wanted, setWanted] = useState<string | null>(remembered);
  const [text, setText] = useState('');
  const [addingStore, setAddingStore] = useState(false);
  const [editingOften, setEditingOften] = useState(false);
  const [storeName, setStoreName] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [notice, setNotice] = useState('');
  const [toast, setToast] = useState<{ text: string; storeId?: string; undo?: () => void } | null>(null);
  const [undoBar, setUndoBar] = useState<{ text: string; run: () => void } | null>(null);
  const [showResting, setShowResting] = useState(false);
  const [shut, setShut] = useState(loadShut); // to-buy sections collapsed on this device
  const [hushed, setHushed] = useState<Set<string>>(new Set()); // highlighted rows whose section was tapped shut anyway
  const [gone, setGone] = useState<Set<string>>(new Set()); // ids deleted on screen that Undo can still bring back
  const [fresh, setFresh] = useState<string[]>([]); // ids another person just added, highlighted for a moment
  const [celebrating, setCelebrating] = useState<string | null>(null); // store whose last item was just ticked
  const [cleared, setCleared] = useState<string | null>(null); // store whose cart was just cleared
  const [popped, setPopped] = useState<Set<string>>(new Set()); // items just ticked, for the pop animation
  const seen = useRef<Item[] | null>(null); // items at the previous sync; null until the first load
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const trash = useRef<{ ids: string[]; commit: () => void; restore: () => void } | null>(null);
  const dataRef = useRef<ListsState['data']>(null);
  const trashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const freshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clearedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const popTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const picker = useRef<HTMLInputElement>(null);
  const itemInput = useRef<HTMLInputElement>(null);
  const storeInput = useRef<HTMLInputElement>(null);
  const { data, serverSnapshot, error, mutate: send, pending, sending, offline, problem, dismissProblem } = lists;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ storeId: string; name: string } | null>(null); // a name that was added but is already there
  const [glow, setGlow] = useState<string[]>([]); // rows just added or brought back here, highlighted without the "New" tag
  const [addedBar, setAddedBar] = useState<{ text: string; run?: () => void } | null>(null);
  const glowTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const addedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  dataRef.current = data;

  // What this device has just put on the to-buy list must be on screen, so its sections are opened again.
  const reopen = (names: string[]) =>
    setShut((old) => {
      const aisles = names.map(aisleFor).filter((a) => old.has(a));
      if (aisles.length === 0) return old;
      const next = new Set([...old].filter((a) => !(aisles as string[]).includes(a)));
      saveShut(next);
      return next;
    });
  // Every edit goes through here, so no way of adding or restoring an item can forget to do that.
  const mutate: typeof send = (optimistic, op) => {
    if (op.kind === 'addItem') reopen([op.name]);
    if (op.kind === 'updateItem') {
      const item = dataRef.current?.items.find((i) => i.id === op.id);
      const { checked, resting, name } = op.changes;
      const renamed = name !== undefined && name !== item?.name;
      if (item && (checked === false || resting === false || renamed)) reopen([name ?? item.name]);
    }
    return send(optimistic, op);
  };

  // A store chosen when it was added but never created (the add was refused) must not linger as the remembered selection.
  const stores = data?.stores;
  useEffect(() => {
    if (!stores || pending > 0 || !wanted || (wanted === ALL && stores.length > 1) || stores.some((s) => s.id === wanted)) return; // 'all' only stands while there are two stores
    setWanted(null);
    try {
      localStorage.removeItem(LAST_STORE);
    } catch {
      // Nothing remembered to forget.
    }
  }, [stores, pending, wanted]);

  // With no tab remembered, stay on the store shown first, so the other phone reordering stores can't switch the list mid-typing.
  const first = stores?.[0]?.id;
  useEffect(() => {
    if (!wanted && first) setWanted(first);
  }, [first, wanted]);

  useEffect(() => {
    if (addingStore) storeInput.current?.focus(); // once, when the box opens; not on every refresh
  }, [addingStore]);

  const say = (text: string, storeId?: string) => {
    clearTimeout(toastTimer.current);
    setToast({ text, storeId });
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  };

  // A delete shows at once but is only sent after UNDO_MS, so Undo is just "never send it". A second delete, leaving the
  // app, or the timer ending sends the first one straight away.
  const commitTrash = () => {
    clearTimeout(trashTimer.current);
    const t = trash.current;
    trash.current = null;
    if (!t) return;
    setUndoBar(null);
    t.commit(); // takes the items out of the list for real (and puts them back if the server refuses)...
    setGone((old) => new Set([...old].filter((id) => !t.ids.includes(id)))); // ...so they no longer need hiding
  };
  const trashItems = (ids: string[], text: string, commit: () => void, restore: () => void) => {
    commitTrash();
    setGone((old) => new Set([...old, ...ids]));
    trash.current = {
      ids,
      commit,
      restore: () => {
        setGone((old) => new Set([...old].filter((id) => !ids.includes(id))));
        restore();
      },
    };
    trashTimer.current = setTimeout(commitTrash, UNDO_MS);
    setUndoBar({
      text,
      run: () => {
        clearTimeout(trashTimer.current);
        const t = trash.current;
        trash.current = null;
        setUndoBar(null);
        t?.restore();
      },
    });
  };

  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === 'hidden') commitTrash();
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', commitTrash);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', commitTrash);
    };
  }, []);


  useEffect(() => {
    const pops = popTimers.current;
    return () => {
      for (const t of [toastTimer, freshTimer, clearedTimer, noticeTimer, trashTimer, glowTimer, addedTimer]) clearTimeout(t.current);
      for (const t of pops.values()) clearTimeout(t);
    };
  }, []);

  // The celebration only belongs to a store that is still empty of to-buy items. A tick waiting offline still celebrates.
  useEffect(() => {
    if (celebrating && data?.items.some((i) => i.storeId === celebrating && !i.checked && !isResting(i))) setCelebrating(null);
  }, [data, celebrating]);

  // A NEW "could not be saved" message means the queue gave up on an edit (the tick is rolled back), so the card goes; an old
  // banner that is still showing must not cancel a celebration.
  useEffect(() => {
    if (problem) setCelebrating(null);
  }, [problem]);

  // News comes only from what the server sent (never the cache, never queued edits shown on top). The first such list is just
  // the baseline; every later one is compared with the one before, however old the items are.
  useEffect(() => {
    if (!serverSnapshot) return;
    const before = seen.current;
    seen.current = serverSnapshot.items;
    if (!before) return;
    const arrival = arrivalFromOthers(before, serverSnapshot.items, session.person);
    if (!arrival) return;
    const store = serverSnapshot.stores.find((s) => s.id === arrival.storeId)?.name ?? 'the list';
    const where = arrival.storeCount === 1 ? ` to ${store}` : '';
    say(`${arrival.by} added ${arrival.count} item${arrival.count === 1 ? '' : 's'}${where}`, arrival.storeId);
    setHushed(new Set());
    setFresh((old) => [...old, ...arrival.ids]); // overlapping batches merge and share one timer
    clearTimeout(freshTimer.current);
    freshTimer.current = setTimeout(() => setFresh([]), FRESH_MS);
  }, [serverSnapshot]);

  // Shopping: a store with something on its list keeps the screen awake, so the phone stays lit while pushing the cart.
  const wakeStore = data ? pickStore(data.stores, wanted) : null;
  const wakeAll = wanted === ALL && !!data && data.stores.length > 1;
  useWakeLock(!!data && (wakeAll ? data.items.some((i) => !isResting(i)) : !!wakeStore && data.items.some((i) => i.storeId === wakeStore && !isResting(i))));

  const hi = greeting(new Date().getHours(), session.person);
  const header = (
    <header class="top">
      <div>
        <h1>Grocery</h1>
        <div class="hi">
          {hi.text} <span aria-hidden="true">{hi.emoji}</span>
        </div>
      </div>
      <button type="button" class="icon-btn" aria-label="Settings" onClick={onOpenSettings}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="8" cy="17" r="2" />
        </svg>
      </button>
    </header>
  );

  if (!data) {
    return (
      <main class="app">
        {header}
        {error ? <p class="error">{error}</p> : <p class="muted">Loading…</p>}
      </main>
    );
  }

  // Items hidden while Undo is possible vanish, except bought repeating ones, which already show as coming back.
  const shown = gone.size
    ? data.items.flatMap((i): Item[] => {
        if (!gone.has(i.id)) return [i];
        const days = i.repeatDays ?? 0;
        return i.checked && days > 0 && !isResting(i) ? [{ ...i, checked: false, returnsAt: Date.now() + days * DAY_MS }] : [];
      })
    : data.items;
  const view = shown === data.items ? data : { ...data, items: shown }; // what is on screen, minus deletes Undo could still bring back
  const all = wanted === ALL && data.stores.length > 1; // the consolidated view needs at least two stores to be worth it
  const storeId = all ? null : pickStore(data.stores, wanted);
  const editingItem = editingId ? shown.find((i) => i.id === editingId) : undefined; // gone if the other phone deleted it
  const { toBuy, inCart, resting } = storeId ? forStore(shown, storeId) : { toBuy: [], inCart: [], resting: [] };
  const editing = editingOften && !text.trim(); // typing means adding, so Edit mode steps aside
  const storeLabel = data.stores.find((s) => s.id === storeId)?.name ?? '';
  const next = storeId ? nextStore(data.stores, storeId) : null;
  const justCleared = cleared === storeId;
  const groups = data.stores.map((store) => ({ store, ...forStore(shown, store.id) }));
  const everything = {
    toBuy: groups.reduce((n, g) => n + g.toBuy.length, 0),
    cart: groups.flatMap((g) => g.inCart.map((item) => ({ item, store: g.store.name }))),
    resting: groups.flatMap((g) => g.resting.map((item) => ({ item, store: g.store.name }))),
  };
  const often = storeId ? suggestionsFor(view, storeId, text, editing) : [];

  const choose = (id: string) => {
    setWanted(id);
    setAsked(null);
    setCelebrating(null);
    try {
      localStorage.setItem(LAST_STORE, id);
    } catch {
      // Not remembering the last store is fine.
    }
  };

  const toggleAisle = (aisle: string, open: boolean) => {
    const next = new Set(shut);
    if (open) next.delete(aisle);
    else next.add(aisle);
    setShut(next);
    saveShut(next);
  };

  const addNew = (name: string, store: string) => {
    // A delete of this name still waiting for Undo is sent first, or Undo would bring back a second row.
    if (findExisting(data.items.filter((i) => gone.has(i.id) && !shown.some((s) => s.id === i.id)), store, name)) commitTrash();
    const id = newId();
    void mutate(
      (d) => withNewItem(d, id, store, name, session.person),
      { kind: 'addItem', id, storeId: store, name, addedBy: session.person },
    );
    return id;
  };
  const update = (id: string, changes: ItemUpdate) =>
    void mutate((d) => withItemUpdate(d, id, changes, Date.now()), { kind: 'updateItem', id, changes });

  const highlight = (ids: string[]) => {
    setHushed(new Set());
    setGlow(ids);
    clearTimeout(glowTimer.current);
    glowTimer.current = setTimeout(() => setGlow([]), FRESH_MS);
  };

  // Puts a cart or coming-back item on the list again. Returns how to reverse that, if it can be: resting an item again would
  // start a whole new interval from today (the server can't restore the earlier return day), so that is not offered.
  const bringBack = ({ item, where }: Match) => {
    // A "Done shopping" still waiting for Undo has not rested this item yet: send it first, or it would rest it afterwards.
    if (gone.has(item.id)) commitTrash();
    setAsked(null); // it is back on the list now, which is not a reason to ask about adding it again
    update(item.id, where === 'cart' ? { checked: false } : { resting: false });
    return where === 'cart' ? () => update(item.id, { checked: true }) : null;
  };

  const starting = () => {
    setText('');
    setAsked(null);
    setCelebrating(null);
    setCleared(null);
    clearTimeout(clearedTimer.current);
  };

  // One name: if it is already in this store, ask instead of adding it twice.
  const add = (name: string) => {
    const clean = name.trim();
    if (!clean || !storeId) return;
    if (findExisting(shown, storeId, clean)) {
      setHushed(new Set()); // asking again points at the row again
      setAsked({ storeId, name: clean });
      return;
    }
    starting();
    addNew(clean, storeId);
  };

  // Several names at once: ones already to buy are skipped, ones in the cart or coming back are brought back.
  const addSeveral = (names: string[]) => {
    if (!storeId) return;
    const found = names.map((name) => ({ name, match: findExisting(shown, storeId, name) }));
    const skipped = found.flatMap((f) => (f.match?.where === 'list' ? [f.match.item.name] : []));
    starting();
    const reverse: (() => void)[] = [];
    const ids: string[] = [];
    const kept: string[] = []; // came back from resting: Undo leaves these on the list
    for (const { name, match } of found) {
      if (!match) {
        const id = addNew(name, storeId);
        ids.push(id);
        reverse.push(() => void mutate((d) => withoutItem(d, id), { kind: 'deleteItem', id }));
      } else if (match.where !== 'list') {
        ids.push(match.item.id);
        const undo = bringBack(match);
        if (undo) reverse.push(undo);
        else kept.push(match.item.name);
      }
    }
    if (ids.length === 0) {
      say('Those are all on the list already');
      return;
    }
    highlight(ids);
    const there = skipped.length === 0 ? '' : skipped.length === 1 ? ` · ${skipped[0]} was already there` : ` · ${skipped.length} were already there`;
    clearTimeout(addedTimer.current);
    addedTimer.current = setTimeout(() => setAddedBar(null), UNDO_MS);
    const keeps = !kept.length || !reverse.length ? '' : ` · Undo keeps ${kept.length === 1 ? kept[0] : `${kept.length} that were coming back`}`;
    const added = skipped.length ? `Added ${ids.length}${there}` : `Added ${ids.length} item${ids.length === 1 ? '' : 's'}`;
    setAddedBar({
      text: added + keeps,
      ...(reverse.length > 0 && {
        run: () => {
          clearTimeout(addedTimer.current);
          setAddedBar(null);
          for (const undo of reverse) undo();
        },
      }),
    });
  };

  const names = splitNames(text);
  const submit = () => {
    if (splitParts(text).some((part) => part.length > MAX_NAME)) say(`Long names were cut to ${MAX_NAME} characters`);
    if (names.length > 1) addSeveral(names);
    else if (names[0]) add(names[0]);
    else itemInput.current?.focus(); // nothing typed: bring up the keyboard instead of doing nothing
  };
  // Worked out on every render, so the question goes away by itself if the other phone changes the answer.
  const match = asked && asked.storeId === storeId ? findExisting(shown, storeId, asked.name) : null;
  // Once the item it asked about is gone, the question is over: it must not come back by itself if the item does.
  if (asked && asked.storeId === storeId && !match) setAsked(null);
  const dropQuestion = () => {
    setAsked(null);
    setText('');
  };

  // Done shopping for one store (its tab) or for all of them (the All tab).
  const clearCarts = (storeIds: string[]) => {
    const bought = shown.filter((i) => storeIds.includes(i.storeId) && i.checked && !isResting(i));
    if (bought.length === 0) return;
    const n = bought.length;
    const ids = bought.map((i) => i.id);
    const back = bought.filter((i) => (i.repeatDays ?? 0) > 0).length;
    setCelebrating(null);
    if (storeIds.length === 1) {
      setCleared(storeIds[0] ?? null);
      clearTimeout(clearedTimer.current);
      clearedTimer.current = setTimeout(() => setCleared(null), CLEARED_MS);
    }
    trashItems(
      ids,
      `${n} item${n === 1 ? '' : 's'} bought${back ? ` · ${back} will come back` : ''}`,
      () => {
        // Only what was in the cart when Done shopping was tapped goes; an item ticked since then stays (nothing is kept as a purchase history: bought items are deleted).
        for (const sid of storeIds) {
          const mine = bought.filter((i) => i.storeId === sid);
          if (mine.length === 0) continue;
          const ticked = (dataRef.current?.items ?? []).filter((i) => i.storeId === sid && i.checked);
          if (ticked.every((i) => ids.includes(i.id))) {
            void mutate((d) => withoutChecked(d, sid), { kind: 'clearChecked', storeId: sid });
          } else {
            for (const { id } of mine) {
              const repeats = (dataRef.current?.items.find((i) => i.id === id)?.repeatDays ?? 0) > 0;
              if (repeats) void mutate((d) => withItemUpdate(d, id, { resting: true }, Date.now()), { kind: 'updateItem', id, changes: { resting: true } });
              else void mutate((d) => withoutItem(d, id), { kind: 'deleteItem', id });
            }
          }
        }
      },
      () => {
        if (storeIds.length !== 1) return; // only a single-store clear sets the 'cleared' card
        setCleared(null);
        clearTimeout(clearedTimer.current);
      },
    );
  };
  const clearCart = () => {
    if (storeId) clearCarts([storeId]);
  };

  const deleteItem = (item: Item) => {
    trashItems(
      [item.id],
      `${item.name} deleted`,
      () => void mutate((d) => withoutItem(d, item.id), { kind: 'deleteItem', id: item.id }),
      () => reopen([item.name]),
    );
  };

  const lit = (item: Item) => fresh.includes(item.id) || glow.includes(item.id) || match?.item.id === item.id;

  // One store's to-buy rows under section headers. A single section needs none. A collapsed section still opens while
  // one of its rows is being pointed out.
  const toBuyRows = (items: Item[]) => {
    const sections = byAisle(items);
    if (sections.length < 2) return items.map(toBuyRow);
    return sections.map(({ aisle, items: mine }) => {
      const open = !shut.has(aisle) || mine.some((i) => lit(i) && !hushed.has(i.id));
      return (
        <div class={open ? 'aisle' : 'aisle shut'} key={aisle}>
          <button
            type="button"
            class="ah"
            aria-expanded={open}
            onClick={() => {
              if (open) setHushed(new Set([...hushed, ...mine.filter(lit).map((i) => i.id)])); // a tap beats the highlight
              toggleAisle(aisle, !open);
            }}
          >
            <span class="chev" aria-hidden="true">
              ›
            </span>
            <span>{aisle}</span>
            <span class="n">{mine.length}</span>
          </button>
          {open && mine.map(toBuyRow)}
        </div>
      );
    });
  };

  const toBuyRow = (item: Item) => (
    <SwipeRow key={item.id} onDelete={() => deleteItem(item)}>
      <div class={lit(item) ? 'it fresh' : 'it'}>
        <button
          type="button"
          class="ck"
          aria-label={`Check off ${item.name}`}
          onClick={() => {
            if (!all && isLastToBuy(shown, item.storeId, item.id)) setCelebrating(item.storeId); // the All tab has no celebration card
            setPopped((old) => new Set(old).add(item.id));
            clearTimeout(popTimers.current.get(item.id));
            popTimers.current.set(
              item.id,
              setTimeout(() => {
                popTimers.current.delete(item.id);
                setPopped((old) => {
                  const next = new Set(old);
                  next.delete(item.id);
                  return next;
                });
              }, 1000),
            );
            void mutate((d) => withChecked(d, item.id, true), { kind: 'updateItem', id: item.id, changes: { checked: true } });
          }}
        />
        <span class="em" aria-hidden="true">
          {emojiFor(item.name)}
        </span>
        <button type="button" class="nm" aria-label={`Edit ${item.name}`} onClick={() => setEditingId(item.id)}>
          {item.name}
          {(item.repeatDays ?? 0) > 0 && (
            <span class="rep" role="img" aria-label={`Repeats ${repeatLabel(item.repeatDays ?? 0)}`}>
              ↻
            </span>
          )}
          {fresh.includes(item.id) && <b class="new">New</b>}
          {item.note && <small class="muted"> {item.note}</small>}
        </button>
        <span class="av" role="img" aria-label={`Added by ${firstWord(item.addedBy)}`} title={item.addedBy} style={{ background: avatarColor(item.addedBy, data.colors) }}>
          {initial(item.addedBy)}
        </span>
        <button
          type="button"
          class="x"
          aria-label={`Delete ${item.name}`}
          onClick={() => deleteItem(item)}
        >
          ✕
        </button>
      </div>
    </SwipeRow>
  );

  const cartRow = (item: Item, tag?: string) => (
    <div class={popped.has(item.id) ? 'it done pop' : 'it done'} key={item.id}>
      <button
        type="button"
        class="ck on"
        aria-label={`Put ${item.name} back`}
        onClick={() => void mutate((d) => withChecked(d, item.id, false), { kind: 'updateItem', id: item.id, changes: { checked: false } })}
      >
        ✓
      </button>
      <span class="em" aria-hidden="true">
        {emojiFor(item.name)}
      </span>
      <span class="nm">{item.name}</span>
      {tag && <span class="store-tag">{tag}</span>}
    </div>
  );

  const restingRow = (item: Item, tag?: string) => (
    <div class="it done" key={item.id}>
      <span class="em" aria-hidden="true">
        {emojiFor(item.name)}
      </span>
      <button type="button" class="nm" aria-label={`Edit ${item.name}`} onClick={() => setEditingId(item.id)}>
        {item.name}
        <small class="muted">
          <br />
          back {dayLabel(item.returnsAt ?? 0)} · {repeatLabel(item.repeatDays ?? 0)}
            {tag ? ` · ${tag}` : ''}
        </small>
      </button>
      <button
        type="button"
        class="again"
        aria-label={`Add ${item.name} now`}
        onClick={() => void bringBack({ item, where: 'resting' })}
      >
        Add now
      </button>
    </div>
  );

  const closeStoreForm = () => {
    setStoreName('');
    setAddingStore(false);
  };

  const addStore = async (event: Event) => {
    event.preventDefault();
    const name = storeName.trim();
    if (!name) return;
    closeStoreForm();
    const id = newId();
    choose(id);
    await mutate(
      (d) => withNewStore(d, id, name),
      { kind: 'addStore', id, name },
    );
  };

  return (
    <main class="app">
      {header}
      <div class="tabs" role="tablist">
        {data.stores.length > 1 && (
          <button type="button" role="tab" class="tab" aria-selected={all} onClick={() => choose(ALL)}>
            All
          </button>
        )}
        {data.stores.map((store) => (
          <button key={store.id} type="button" role="tab" class="tab" aria-selected={store.id === storeId} onClick={() => choose(store.id)}>
            {store.name}
          </button>
        ))}
        <button type="button" class="tab" aria-label="Add a store" onClick={() => (addingStore ? closeStoreForm() : setAddingStore(true))}>
          ＋
        </button>
      </div>
      {addingStore && (
        <form class="add" onSubmit={(e) => void addStore(e)} onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.isComposing) closeStoreForm();
        }}>
          <input
            ref={storeInput}
            value={storeName}
            maxLength={80}
            placeholder="Store name"
            onInput={(e) => setStoreName(e.currentTarget.value)}
          />
          <button type="button" onClick={closeStoreForm}>
            Cancel
          </button>
          <button type="submit">Add</button>
        </form>
      )}

      {all ? (
        <>
          <p class="hint">Pick a store to add items or scan a photo.</p>
          <section aria-label="To buy">
            <div class="sec">To buy · {everything.toBuy}</div>
            {everything.toBuy === 0 && (
              <div class="empty">
                <div class="big" aria-hidden="true">
                  🛒
                </div>
                <p class="line">Nothing to buy anywhere. Suspiciously organised.</p>
              </div>
            )}
            {groups.map(({ store, toBuy: mine }) =>
              mine.length === 0 ? null : (
                <div key={store.id} role="group" aria-label={store.name}>
                  <button type="button" class="grp" aria-label={`Open ${store.name}`} onClick={() => choose(store.id)}>
                    {store.name} · {mine.length} <span aria-hidden="true">›</span>
                  </button>
                  {toBuyRows(mine)}
                </div>
              ),
            )}
          </section>
          {everything.cart.length > 0 && (
            <section aria-label="In cart">
              <div class="sec">
                <span>In cart · {everything.cart.length}</span>
                <button type="button" class="link-btn" onClick={() => clearCarts(data.stores.map((s) => s.id))}>
                  Done shopping
                </button>
              </div>
              {everything.cart.map(({ item, store }) => cartRow(item, store))}
            </section>
          )}
          {everything.resting.length > 0 && (
            <section aria-label="Coming back">
              <div class="sec">
                <span>↻ Coming back · {everything.resting.length}</span>
                <button type="button" class="link-btn" aria-expanded={showResting} onClick={() => setShowResting(!showResting)}>
                  {showResting ? 'Hide ›' : 'Show ›'}
                </button>
              </div>
              {showResting && everything.resting.map(({ item, store }) => restingRow(item, store))}
            </section>
          )}
        </>
      ) : !storeId ? (
        <p class="muted">No stores yet. Tap ＋ to add one.</p>
      ) : (
        <>
          <form
            class="add"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              ref={itemInput}
              value={text}
              maxLength={MAX_ADD_TEXT}
              enterkeyhint="done"
              placeholder={`Add item to ${data.stores.find((s) => s.id === storeId)?.name ?? ''}…`}
              onInput={(e) => {
                setAsked(null);
                setText(e.currentTarget.value);
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData?.getData('text') ?? '';
                const box = e.currentTarget;
                const from = box.selectionStart ?? box.value.length;
                const to = box.selectionEnd ?? from;
                // A one-line box would glue a pasted list together and silently cut a long one, so both are handled here.
                if (!/[\r\n]/.test(pasted) && box.value.length - (to - from) + pasted.length <= MAX_ADD_TEXT) return;
                e.preventDefault();
                const next = pasteNames(box.value, from, to, pasted);
                setAsked(null);
                box.value = next.text; // set here as well, so the cursor can go after what was pasted rather than to the end
                box.setSelectionRange(next.caret, next.caret);
                setText(next.text);
                if (next.cut) say('Too long to paste in one go: the last names were left out');
              }}
            />
            <button type="button" class="camera" aria-label="Add from a photo of a paper list" disabled={offline || pending > 0} onClick={() => picker.current?.click()}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                <circle cx="12" cy="13" r="3.5" />
              </svg>
            </button>
            <button type="submit" class="plus" aria-label="Add item">
              ＋
            </button>
          </form>

          {names.length > 1 && (
            <div class="prev">
              {(() => {
                const found = names.map((name) => ({ name, where: findExisting(shown, storeId, name)?.where }));
                const adding = found.filter((f) => f.where !== 'list').length;
                return (
                  <>
                    <span>{adding ? `Adds ${adding} item${adding === 1 ? '' : 's'}` : 'All on the list already'}</span>
                    {found.map((f) => (
                      <i key={f.name} class={f.where === 'list' ? 'skip' : ''}>
                        {f.where === 'list' ? `${f.name} · on list` : `${emojiFor(f.name)} ${f.name}${f.where === 'cart' ? ' · in cart' : f.where === 'resting' ? ' · coming back' : ''}`}
                      </i>
                    ))}
                  </>
                );
              })()}
            </div>
          )}

          {match && (
            <div class="nudge" role="alert">
              <span>
                <b>{match.item.name}</b>{' '}
                {match.where === 'list' ? `is already on ${storeLabel}` : match.where === 'cart' ? 'is already in the cart' : `is coming back ${dayLabel(match.item.returnsAt ?? 0)}`}
              </span>
              <div>
                <button
                  type="button"
                  class="pri"
                  onClick={() => {
                    const name = asked?.name ?? match.item.name;
                    starting();
                    if (match.where === 'list') highlight([addNew(name, storeId)]);
                    else {
                      bringBack(match);
                      highlight([match.item.id]);
                    }
                  }}
                >
                  {match.where === 'list' ? 'Add anyway' : match.where === 'cart' ? 'Put back on list' : 'Add now'}
                </button>
                <button type="button" onClick={dropQuestion}>
                  {match.where === 'list' ? 'OK' : 'Cancel'}
                </button>
              </div>
            </div>
          )}

          {(offline || pending > 0) && <small class="muted">{offline ? 'Photo scan needs a connection.' : 'Photo scan waits until your changes are sent.'}</small>}

          {(often.length > 0 || editing) && (
            <section aria-label="Often bought">
              <div class="oh">
                <span>Often</span>
                {!text.trim() && (
                  <button type="button" class="link-btn" onClick={() => setEditingOften(!editing)}>
                    {editing ? 'Done' : 'Edit'}
                  </button>
                )}
              </div>
              <div class={editing ? 'chips wrap' : 'chips'}>
                {often.length === 0 && <span class="muted">Nothing yet: items you add 3 times show up here.</span>}
                {often.map((f) =>
                  editing ? (
                    <span class={f.pinned ? 'chip pin' : 'chip'} key={f.name}>
                      {f.name}
                      <button
                        type="button"
                        class={f.pinned ? 'pinbtn on' : 'pinbtn'}
                        aria-label={`${f.pinned ? 'Unpin' : 'Pin'} ${f.name}`}
                        onClick={() => void mutate((d) => withPinned(d, storeId, f.name, !f.pinned), { kind: 'setFrequent', storeId, name: f.name, changes: { pinned: !f.pinned } })}
                      >
                        📌
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${f.name} from suggestions`}
                        onClick={() => void mutate((d) => withoutFrequent(d, storeId, f.name), { kind: 'setFrequent', storeId, name: f.name, changes: { hidden: true } })}
                      >
                        ✕
                      </button>
                    </span>
                  ) : (
                    <button type="button" class="chip" key={f.name} aria-label={`Add ${f.name}`} onClick={() => add(f.name)}>
                      <span aria-hidden="true">{emojiFor(f.name)}</span> {f.name}
                    </button>
                  ),
                )}
              </div>
            </section>
          )}

          <section aria-label="To buy">
            <div class="sec">To buy · {toBuy.length}</div>
            {toBuy.length === 0 && celebrating === storeId && (
              <Celebration
                store={storeLabel}
                next={next?.name ?? null}
                onNext={() => next && choose(next.id)}
                onClear={clearCart}
                onDismiss={() => setCelebrating(null)}
              />
            )}
            {toBuy.length === 0 && celebrating !== storeId && (
              <div class="empty">
                <div class="big" aria-hidden="true">
                  {justCleared ? '🧺' : '🛒'}
                </div>
                <p class="line">{justCleared ? 'Cart cleared. See you next trip!' : 'Nothing to buy here. Suspiciously organised.'}</p>
                <p class="muted">Type above or tap the camera to add</p>
              </div>
            )}
            {toBuyRows(toBuy)}
          </section>

          {inCart.length > 0 && (
            <section aria-label="In cart">
              <div class="sec">
                <span>In cart · {inCart.length}</span>
                <button type="button" class="link-btn" onClick={clearCart}>
                  Done shopping
                </button>
              </div>
              {inCart.map((item) => cartRow(item))}
            </section>
          )}

          {resting.length > 0 && (
            <section aria-label="Coming back">
              <div class="sec">
                <span>↻ Coming back · {resting.length}</span>
                <button type="button" class="link-btn" aria-expanded={showResting} onClick={() => setShowResting(!showResting)}>
                  {showResting ? 'Hide ›' : 'Show ›'}
                </button>
              </div>
              {showResting &&
                resting.map((item) => restingRow(item))}
            </section>
          )}
        </>
      )}
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        data-testid="photo"
        onChange={(e) => {
          setNotice('');
          setPhoto(e.currentTarget.files?.[0] ?? null);
          e.currentTarget.value = ''; // so choosing the same photo again still fires
        }}
      />
      {editingItem && (
        <EditSheet
          key={editingItem.id}
          item={editingItem}
          stores={data.stores}
          onClose={() => setEditingId(null)}
          onSave={(changes: ItemChanges) => {
            if (isResting(editingItem) && changes.repeatDays === 0) {
              // Stopping the repeat of something already bought leaves nothing to come back: it goes for good.
              void mutate((d) => withoutItem(d, editingItem.id), { kind: 'deleteItem', id: editingItem.id });
              say(`${editingItem.name} will not come back`);
              return;
            }
            void mutate((d) => withEditedItem(d, editingItem.id, changes), { kind: 'updateItem', id: editingItem.id, changes });
            const target = changes.storeId ? data.stores.find((s) => s.id === changes.storeId) : undefined;
            if (target) say(`${changes.name ?? editingItem.name} moved to ${target.name}`, target.id); // the toast has a View button for that store; the item itself leaves this list
          }}
        />
      )}
      {photo && (
        <ScanSheet
          api={api}
          file={photo}
          stores={data.stores}
          currentStoreId={storeId}
          onClose={() => setPhoto(null)}
          onAdded={({ added, skipped, names }) => {
            reopen(names);
            setPhoto(null);
            setNotice(`Added ${added} item${added === 1 ? '' : 's'}${skipped ? `, ${skipped} already on the list` : ''}`);
            void lists.refresh();
            clearTimeout(noticeTimer.current);
            noticeTimer.current = setTimeout(() => setNotice(''), 6000);
          }}
        />
      )}
      {notice && <p class="notice">{notice}</p>}
      {pending > 0 && (
        <p class="muted status" role="status">
          {sending && !offline ? `Sending ${changes(pending)}` : offline ? `Offline, ${changes(pending)} waiting` : `${changes(pending)} waiting`}
        </p>
      )}
      {error && !(pending > 0 && offline) && <p class="muted status">{error}</p>}
      {problem && (
        <p class="error">
          {problem}{' '}
          <button type="button" class="link-btn" onClick={dismissProblem}>
            Dismiss
          </button>
        </p>
      )}
      <div class="toasts" aria-live="polite">
        {undoBar && (
          <div class="toast">
            <span>{undoBar.text}</span>
            <button type="button" onClick={undoBar.run}>
              Undo
            </button>
          </div>
        )}
        {addedBar && (
          <div class="toast">
            <span>{addedBar.text}</span>
            {addedBar.run && (
              <button type="button" onClick={addedBar.run}>
                Undo
              </button>
            )}
          </div>
        )}
        {toast && (
          <div class="toast">
            <span>{toast.text}</span>
            {toast.storeId && (
              <button
                type="button"
                onClick={() => {
                  if (toast.storeId) choose(toast.storeId);
                  setToast(null);
                }}
              >
                View
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
