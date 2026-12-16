/**
 * UI state as signals — the reactive replacement for app.ts's ~30 closure vars.
 * Data lives in appState (the 4 stores); components derive their ViewModel via
 * `useComputed(() => (dataRev.value, selectXView(...)))`, and every store mutation
 * calls `bump()` so those computeds re-run.
 */
import { signal, computed } from '@preact/signals';
import type { KnowledgeItem } from '@/features/knowledge/types';
import type { Period } from '@/ui/charts/progress';
import type { Split, ScratchStatus } from '@/core/types';
import type { Weather } from '@/services/weather';

/** `wgu`, `math` and `cs` are the study-path screens; `roadmap` is kept as an alias of
 *  `wgu` (the same view) so older links and saved reopen targets still work. `math`
 *  now renders the Cambridge path, the same view as `cambridge`, for the same reason.
 *  `teach` (the retired standalone teaching screen) is an alias of `tracker`. */
export type Tab =
  | 'today' | 'todos' | 'scratch' | 'workout' | 'meal' | 'knowledge' | 'data' | 'tracker' | 'roadmap'
  | 'wgu' | 'math' | 'cs' | 'teach'
  | 'cambridge' | 'cam-item' | 'cam-errors' | 'glossary';

// ── navigation ──
export const currentTab = signal<Tab>('today'); // boot lands on Today (the home)

// ── Cambridge Method ──
/** The study item the `cam-item` screen shows (a catalog id). */
export const camItemId = signal<string | null>(null);
/**
 * The term the glossary screen should land on when it opens: set by a popover's
 * "Open glossary" link or a `#/glossary?t=<id>` deep link. Here rather than in the
 * glossary chunk, so the router in the main chunk can set it.
 */
export const glossaryTarget = signal<string | null>(null);

// ── Today home ──
export const clockNow = signal(Date.now()); // ticked by the Today screen while it is open
/** clockNow floored to the minute: only changes once a minute, so views that need the
 *  date or time of day (not the seconds) don't re-render every second. */
export const clockMinute = computed(() => Math.floor(clockNow.value / 60_000) * 60_000);
export const weather = signal<Weather | null>(null);

// ── shared chart controls ──
export const progPeriod = signal<Period>('week');
export const progLift = signal('');
export const logScale = signal(false);
export const controlsOpen = signal(false);

// ── workout UI state ──
export const wkLoaded = signal(false);
export const wkDate = signal<string | null>(null);
export const wkSplit = signal<Split | 'all'>('all');
export const wkSplitTouched = signal(false);
export const wkTimeBudget = signal<number | null>(null);
export const wkFullIntensity = signal(false);
export const wkDeload = signal<Record<string, boolean>>({});
export const expandedEx = signal<Set<string>>(new Set());
export const wkExtrasOpen = signal(false);
export const wkShowAll = signal(false); // Today's card: show the full exercise list vs just today's split
export const wkProgOpen = signal(false); // Progress charts collapsed by default to keep the tab calm
export const activeExercise = signal<string | null>(null); // full-screen exercise detail (null = the list)
export const awayMode = signal(false); // Away from the gym → show dumbbell alternates for machine lifts

// ── knowledge UI state ──
export const kgLoaded = signal(false);
export const kgTopic = signal('algorithms'); // or the sentinels '__review__' / '__target__'
export const kgTime = signal('all');
export const kgGym = signal(false);
export const kgTarget = signal('all');
export const kgRevealed = signal<Record<string, boolean>>({});
/** Topic-screen cards graded this visit (id → next-interval hint) — locks the card so re-tapping can't re-log. */
export const kgGraded = signal<Record<string, string>>({});
export const kgItems = signal<Record<string, KnowledgeItem[]>>({}); // fetched question bank
export const kgIndexIds = signal<Record<string, string[]> | null>(null); // curated ids by topic, from questions/index.json (Today's mastery %)
export const kgProgressOpen = signal(false); // secondary charts/trends view, opened on demand from the gallery
export const kgOverview = signal(true); // the card gallery is the default landing; false = a topic's study body
// Study-mode router: the Knowledge tab opens on a session chooser, then routes to
// the home page, a gym topic, or an interview deck. All modes share the SAME progress.
export const kgSession = signal<'choose' | 'home' | 'gym' | 'interview'>('choose');
export const kgInterview = signal<string>(''); // chosen interview preset id ('' = show the picker)
export const kgGenerating = signal(false); // an AI card-generation request is in flight
export const kgGenMsg = signal<string>(''); // transient status/error from the last generation
export const kgBankError = signal(false); // the question bank couldn't be downloaded and there's no offline copy

// ── meal UI state ──
export const sgLoaded = signal(false);
export const sgDate = signal<string | null>(null);
export const sgLogOpen = signal(false);
export const sgExtrasOpen = signal(false);

// ── todos UI state ── (todos live in the core store, loaded at boot — no lazy load)
export const todoView = signal<'due' | 'all' | 'done'>('all'); // segmented view
export const todoAdding = signal(false); // FAB-revealed add form
export const editingTodo = signal<string | null>(null); // id of the todo being edited inline, or null
export const editingSet = signal<string | null>(null); // id of the logged workout set being edited inline, or null

// ── scratchpad UI state ── (scratch lives in the core store, loaded at boot)
export const scratchFilter = signal<ScratchStatus | 'all'>('all');
export const scratchOpen = signal<string | null>(null); // id of the card being edited/expanded
export const scratchAdding = signal(false); // FAB-revealed capture form

// ── data UI state ──
export const dataMsg = signal<{ text: string; bad: boolean }>({ text: '', bad: false });
/** The Backup textarea's text. State, not a DOM value: the textarea can be remounted by a
 *  re-render (the status line appearing after Export did exactly that), and a value
 *  written imperatively into the old node was lost, so Copy found nothing. */
export const dataIo = signal('');

// ── reactivity trigger: bump after any data-store mutation ──
export const dataRev = signal(0);
export const bump = (): void => {
  dataRev.value++;
};

// ── chrome (save chip + rest bar) ──
export const saveState = signal<{ dirty: boolean; failed: boolean; cloud?: 'offline' | 'failed' }>({ dirty: false, failed: false });
export const savedFlash = signal(false); // transient "saved ✓" pulse
export interface RestState {
  label: string;
  remaining: string;
  sub: string;
  fill: number;
  over: boolean;
}
export const restState = signal<RestState | null>(null);

// ── undoable deletes ── (see deleteWithUndo in actions.ts)
export const pendingDeletes = signal<ReadonlySet<string>>(new Set()); // ids hidden while their Undo is offered
export const undoToast = signal<string | null>(null); // what can still be restored, e.g. 'Todo deleted'
/** List filter: drop rows whose delete is pending behind the Undo toast. */
export const notPending = (x: { id?: unknown }): boolean => !pendingDeletes.value.has(String(x.id));
