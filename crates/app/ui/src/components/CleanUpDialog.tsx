// Clean Up: torrents worth removing, by rules the user adjusts (cleanup.ts),
// in a checkbox list with what removing the checked ones frees, and Remove or
// Remove and Delete Files for them (through the usual confirm).

import { createEffect, createMemo, createSignal, For, type JSX, onCleanup, onMount, Show } from 'solid-js';

import { cleaningUp, remove, setCleaningUp } from '../actions';
import type { Torrent } from '../api';
import { dangerButton, secondaryButton } from '../buttons';
import { candidates, type CleanUpRules, conditionsOf, lastActive, spaceOf, totals } from '../cleanup';
import { folderName, folderOf } from '../folders';
import { formatDateTime, formatDuration, formatRatio, formatSize } from '../format';
import { toast } from '../toast';
import { torrents } from '../torrents';
import { cleanUpRules, setCleanUpRules } from '../view';
import { NumberField } from './Fields';
import { Select } from './Select';

/** The Clean Up dialog, while it's open. Mounted once in App. */
export function CleanUpHost() {
  return (
    <Show when={cleaningUp()}>
      <CleanUpDialog onClose={() => setCleaningUp(false)} />
    </Show>
  );
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Size, ratio, seeding and last active: the columns after the name. */
const columns = 'grid-cols-[20px_minmax(0,1fr)_72px_52px_64px_88px]';

function CleanUpDialog(props: { onClose(): void }) {
  let dialog!: HTMLDialogElement;
  let closeButton!: HTMLButtonElement;
  const [busy, setBusy] = createSignal(false);
  // "No activity for" counts from now: move it on every minute, between polls' changes.
  const [now, setNow] = createSignal(nowSeconds());
  const tick = setInterval(() => setNow(nowSeconds()), 60_000);
  onCleanup(() => clearInterval(tick));

  const rules = cleanUpRules;
  const update = (change: (r: CleanUpRules) => CleanUpRules) => setCleanUpRules(change(rules()));
  const anyRuleOn = () => conditionsOf(rules()).length > 0;

  const list = createMemo(() => candidates(torrents(), rules(), now()));
  // Nothing is checked to begin with: removing is a choice made torrent by torrent, or with Select All.
  const [checked, setChecked] = createSignal<ReadonlySet<string>>(new Set());
  const total = () => totals(list(), checked());
  const checkedHashes = () =>
    list()
      .map((t) => t.hash_string!)
      .filter((h) => checked().has(h));

  const toggle = (hash: string, on: boolean) => {
    const next = new Set(checked());
    if (on) next.add(hash);
    else next.delete(hash);
    setChecked(next);
  };
  const selectAll = () => setChecked(new Set(list().map((t) => t.hash_string!)));
  const selectNone = () => setChecked(new Set<string>());

  const removeChecked = async (withData: boolean) => {
    const hashes = checkedHashes();
    const { count, bytes } = total();
    setBusy(true);
    try {
      if (!(await remove(withData, hashes))) return;
      selectNone();
      toast(
        `Removed ${count === 1 ? '1 torrent' : `${count} torrents`}${withData ? `, freeing ${formatSize(bytes)}` : ''}.`,
      );
    } finally {
      setBusy(false);
    }
  };

  onMount(() => {
    dialog.showModal();
    // Not the first rule's field: Close, so Esc or Enter leaves without changing anything.
    closeButton.focus();
  });

  return (
    <dialog
      ref={dialog}
      aria-label="Clean Up"
      class="m-auto flex max-h-[calc(100vh-48px)] w-[min(760px,calc(100vw-48px))] animate-menu-in flex-col rounded-dialog border border-line bg-popover p-0 text-fg shadow-lift"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy()) props.onClose();
      }}
    >
      <div class="flex-none px-6 pt-5 pb-4">
        <h2 class="mb-1 text-base font-semibold">Clean Up</h2>
        <p class="mb-4 text-xs text-muted">
          Torrents worth removing: those that match{' '}
          <Select
            class="h-6 pl-1.5 text-xs"
            aria-label="Match"
            value={rules().combine}
            onChange={(e) => update((r) => ({ ...r, combine: e.currentTarget.value === 'all' ? 'all' : 'any' }))}
          >
            <option value="any">any</option>
            <option value="all">all</option>
          </Select>{' '}
          of these rules.
        </p>
        <div class="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          <Rule
            label="Seeding longer than"
            on={rules().seeding.on}
            onToggle={(on) => update((r) => ({ ...r, seeding: { ...r.seeding, on } }))}
          >
            <NumberField
              label="Days seeding"
              class="w-14"
              step={1}
              value={rules().seeding.days}
              onCommit={(days) => update((r) => ({ ...r, seeding: { ...r.seeding, days } }))}
            />
            <span>days</span>
          </Rule>
          <Rule
            label="Ratio above"
            on={rules().ratio.on}
            onToggle={(on) => update((r) => ({ ...r, ratio: { ...r.ratio, on } }))}
          >
            <NumberField
              label="Ratio"
              class="w-14"
              step={0.1}
              value={rules().ratio.ratio}
              onCommit={(ratio) => update((r) => ({ ...r, ratio: { ...r.ratio, ratio } }))}
            />
          </Rule>
          <Rule
            label="No activity for"
            title="No upload (or download) for this long. Transmission keeps one date for both."
            on={rules().idle.on}
            onToggle={(on) => update((r) => ({ ...r, idle: { ...r.idle, on } }))}
          >
            <NumberField
              label="Days without activity"
              class="w-14"
              step={1}
              value={rules().idle.days}
              onCommit={(days) => update((r) => ({ ...r, idle: { ...r.idle, days } }))}
            />
            <span>days</span>
          </Rule>
          <Rule
            label="Finished"
            title="Stopped by Transmission at its seeding limit (ratio or idle time)"
            on={rules().finished.on}
            onToggle={(on) => update((r) => ({ ...r, finished: { on } }))}
          >
            <span class="text-xs text-muted">(reached its seeding limit)</span>
          </Rule>
        </div>
        <div class="mt-4 flex items-center gap-3 text-xs text-muted">
          <span class="mr-auto tabular-nums">
            {list().length === 1 ? '1 torrent matches' : `${list().length} torrents match`}
          </span>
          <Show when={list().length}>
            <button type="button" class="cursor-pointer text-link hover:underline" onClick={selectAll}>
              Select All
            </button>
            <button type="button" class="cursor-pointer text-link hover:underline" onClick={selectNone}>
              Select None
            </button>
          </Show>
        </div>
      </div>

      <div class="flex h-[420px] min-h-0 shrink flex-col border-y border-line">
        <div
          class={`grid ${columns} flex-none items-center gap-3 border-b border-line bg-bg/40 px-6 py-1.5 text-xs font-semibold text-muted`}
        >
          <input
            type="checkbox"
            aria-label="Select all"
            disabled={!list().length}
            checked={list().length > 0 && total().count === list().length}
            ref={(el) => {
              createEffect(() => (el.indeterminate = total().count > 0 && total().count < list().length));
            }}
            onChange={(e) => (e.currentTarget.checked ? selectAll() : selectNone())}
          />
          <span>Name</span>
          <span class="text-right">Size</span>
          <span class="text-right">Ratio</span>
          <span class="text-right">Seeding</span>
          <span class="text-right">Last Active</span>
        </div>
        <div class="min-h-[120px] flex-1 overflow-y-auto">
          <Show
            when={list().length}
            fallback={
              <p class="px-6 py-10 text-center text-sm text-muted">
                {anyRuleOn() ? 'Nothing matches these rules.' : 'Turn on a rule to find torrents to remove.'}
              </p>
            }
          >
            <For each={list()}>
              {(t) => (
                <Row
                  t={t}
                  now={now()}
                  checked={checked().has(t.hash_string!)}
                  onToggle={(on) => toggle(t.hash_string!, on)}
                />
              )}
            </For>
          </Show>
        </div>
      </div>

      <div class="flex flex-none items-center gap-2 px-6 py-3">
        <span
          class="mr-auto truncate text-xs text-muted tabular-nums"
          aria-live="polite"
          title="The space their files take on the host, freed when they're deleted"
        >
          {total().count
            ? `${total().count} selected, ${formatSize(total().bytes)} of files`
            : list().length
              ? 'None selected'
              : ''}
        </span>
        <button
          ref={closeButton}
          type="button"
          class={secondaryButton}
          disabled={busy()}
          onClick={() => props.onClose()}
        >
          Close
        </button>
        <button
          type="button"
          class={secondaryButton}
          disabled={busy() || !total().count}
          onClick={() => void removeChecked(false)}
        >
          Remove…
        </button>
        <button
          type="button"
          class={dangerButton}
          disabled={busy() || !total().count}
          onClick={() => void removeChecked(true)}
        >
          Remove and Delete Files…
        </button>
      </div>
    </dialog>
  );
}

/** A rule: a checkbox to turn it on, its words, and its value. */
function Rule(props: {
  label: string;
  title?: string;
  on: boolean;
  onToggle(on: boolean): void;
  children: JSX.Element;
}) {
  return (
    <div class="flex h-7 items-center gap-2" title={props.title}>
      <label class="flex cursor-pointer items-center gap-2">
        <input type="checkbox" checked={props.on} onChange={(e) => props.onToggle(e.currentTarget.checked)} />
        <span>{props.label}</span>
      </label>
      <span class="flex items-center gap-2" classList={{ 'opacity-50': !props.on }}>
        {props.children}
      </span>
    </div>
  );
}

/** A candidate: its checkbox, name (with its folder and labels under it), and what the rules look at. */
function Row(props: { t: Torrent; now: number; checked: boolean; onToggle(on: boolean): void }) {
  const where = () => {
    const folder = folderName(folderOf(props.t));
    const labels = props.t.labels ?? [];
    return labels.length ? `${folder} · ${labels.join(', ')}` : folder;
  };
  const active = () => lastActive(props.t);
  return (
    <label
      class={`grid ${columns} cursor-pointer items-center gap-3 border-b border-line px-6 py-1.5 text-sm last:border-b-0 hover:bg-hover`}
    >
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onToggle(e.currentTarget.checked)} />
      <span class="min-w-0">
        <span class="block truncate" title={props.t.name}>
          {props.t.name}
        </span>
        <span class="block truncate text-xs text-muted" title={props.t.download_dir}>
          {where()}
        </span>
      </span>
      <span class="text-right tabular-nums">{formatSize(spaceOf(props.t))}</span>
      <span class="text-right tabular-nums">{formatRatio(props.t.upload_ratio)}</span>
      <span class="text-right tabular-nums">
        {props.t.seconds_seeding ? formatDuration(props.t.seconds_seeding) : '–'}
      </span>
      <span class="text-right text-muted tabular-nums" title={formatDateTime(active())}>
        {!active() ? '–' : props.now - active() < 60 ? 'Now' : `${formatDuration(props.now - active())} ago`}
      </span>
    </label>
  );
}
