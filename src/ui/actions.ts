/**
 * Actions — ported from app.ts. Each body keeps its in-place store mutation +
 * appState.markXDirty() + restTimer calls verbatim; the only changes are:
 *   renderX()      → bump()            (reactive re-derive)
 *   closure vars   → signal.value      (UI state lives in @/ui/store)
 *   MC.foo         → direct imports
 * The mounted-view `clearEdits` calls are gone — input clearing is handled in the
 * components (Preact keeps DOM identity across renders).
 */
import { signal } from '@preact/signals';
import { RestTimer } from '@/ui/restTimer';
import { chime, unlockChime } from '@/ui/chime';
import { inferIncrement, restSeconds, plannedSetCount, isExerciseComplete, weekScore } from '@/features/workout/workoutSelectors';
import { HOME_START, totals as treadmillTotals, unitOf } from '@/features/workout/program';
import type { WorkoutActions } from '@/features/workout/types';
import { groupThousands, shiftDate } from '@/core/util';
import { navStart } from '@/core/telemetry';
import { DEFAULT_CONFIG, type SetType, type SessionOverrides } from '@/core/types';
import { dueCards, isDue, interviewDeck, interviewRelevant, interviewPreset, normalizeGenerated, isMastered } from '@/features/knowledge/knowledgeSelectors';
import { scheduleFsrs, queuedEntry, readFsrs, type Grade } from '@/features/knowledge/fsrs';
import { GRADE_MASTERY } from '@/features/knowledge/ascent';
import type { KnowledgeActions } from '@/features/knowledge/types';
import { fetchQuestionBank, fetchQuestionIndex } from '@/features/knowledge/questionBank';
import type { AiRequest, AiResult, MacroEstimate, GenResult } from '@/services/ai';
import type { MealActions, MealPreset } from '@/features/meal/types';
import { exportBundle, serialise, importBundle, normaliseState, storageMetrics } from '@/features/data/dataSelectors';
import type { DataActions } from '@/features/data/types';
import type { StoreKey } from '@/core/storage/appState';
import type { HubStat } from '@/ui/hubTypes';
import { openCount as todoOpenCount, dueTodos } from '@/features/todos/todosSelectors';
import { nextStatus, cardCount as scratchCardCount } from '@/features/scratch/scratchSelectors';
import { loadWeather, savedCity, setSavedCity } from '@/services/weather';
import { DATA } from '@/core/data/index';
import { appState, stores, uid, dstr, sync, cloudEnabled, STORAGE_KEYS, markStoreLoaded, registerLoadAll, registerBeforeHide } from '@/app/bootstrap';
import { host } from '@/ui/host';
import * as st from '@/ui/store';
import { trackerSummary, ensureToday as ensureTrackerToday } from '@/features/studytracker/trackerStore';
import { roadmapSummary } from '@/features/wgu/roadmapStore';

// Stores are dynamically-shaped legacy blobs; the typed selectors own the real
// schemas (same rationale as app.ts's `Any`). Loosely typed here on purpose.
type Store = any;
export const wk = (): Store => appState.get('overload');
export const sg = (): Store => appState.get('surplus');
export const kg = (): Store => appState.get('csgraph');
export const core = (): Store => appState.get('core');
export const tg = (): Store => appState.get('theorist');
export const cam = (): Store => appState.get('cambridge');

/* ── AI (action-time only) ── */
// The AI client loads on the first AI tap, not at startup. The chunk is precached, so
// the import only fails on a never-cached, offline launch; that reads as a failed call.
const aiModule = (): Promise<typeof import('@/services/ai')> => import('@/services/ai');
const aiUnavailable = 'the AI module could not load (offline?)';
const aiCall = (req: AiRequest): Promise<AiResult> =>
  aiModule().then((m) => m.aiCall(req), () => ({ ok: false, error: aiUnavailable }));
const estimateMacros = (desc: string): Promise<MacroEstimate> =>
  aiModule().then((m) => m.estimateMacros(desc), () => ({ error: aiUnavailable }));
const generateQuestions = (topicName: string, count: number, avoid: string[]): Promise<GenResult> =>
  aiModule().then((m) => m.generateQuestions(topicName, count, avoid), () => ({ ok: false, error: aiUnavailable }));
// One history entry per pushed nav level above home. `navDepth` lets the Home
// button collapse the whole stack so a later hardware Back doesn't hit dead
// intermediate entries. Back (chrome or hardware) always flows through popstate.
let navDepth = 0;
const pushState = (): void => {
  window.history.pushState({ meridianDetail: 1 }, '');
  navDepth++;
};

/* ── rest timer (drives the RestBar via host.restBar → restState signal) ── */
export const restTimer = new RestTimer({
  bar: host.restBar,
  now: () => Date.now(),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (h) => window.clearInterval(h),
  onVisibleStop: () => st.bump(),
  onStart: unlockChime,
  onDone: chime,
});

/* ── static build-time content ── */
const EX_VIDEO: Record<string, string> = DATA.exVideo;
const EX_SWAP: Record<string, string> = DATA.exSwap;
const AWAY_START = DATA.awayStart;
/** Approved starting prescription for a home substitute, or null if none. */
export const awayStartFor = (sub: string) => AWAY_START[sub] ?? null;
/** The Away-mode selector override (swap + start seeds) when home mode is on, else undefined. */
const awayOverride = (): SessionOverrides['away'] | undefined =>
  st.awayMode.value ? { swap: EX_SWAP, start: AWAY_START } : undefined;

/* ── workout helpers ── */
const yt = (q: string): string =>
  'https://www.youtube.com/results?search_query=' + encodeURIComponent(q + ' proper form technique');
/** The dumbbell alternate for an exercise when away from the gym, or null if none. */
export const exSwap = (ex: string): string | null => EX_SWAP[ex] ?? null;
/** Exercise name to show: the dumbbell alternate when Away mode is on and one exists. */
export const displayExercise = (ex: string): string => (st.awayMode.value && EX_SWAP[ex]) || ex;
export const exVideo = (ex: string): string => EX_VIDEO[displayExercise(ex)] || yt(displayExercise(ex));
const daysSorted = (): string[] => Object.keys(wk().days).sort();
const exSessions = (ex: string): string[] =>
  daysSorted().filter((d) => (wk().days[d] || []).some((s: Store) => s.ex === ex));
function exMeta(ex: string): { muscle: string; group: string } {
  const ds = exSessions(ex);
  for (let i = ds.length - 1; i >= 0; i--) {
    const s = (wk().days[ds[i]!] || []).find((x: Store) => x.ex === ex);
    if (s) return { muscle: s.muscle || '', group: s.group || '' };
  }
  return { muscle: '', group: '' };
}
export const currentBW = (): unknown => {
  const ds = Object.keys(wk().bw || {}).sort();
  return ds.length ? wk().bw[ds[ds.length - 1]!] : wk().settings.bwCurrent || null;
};
const restSecs = (ex: string, type: SetType): number => restSeconds(wk(), ex, type);

/* ── lazy load (triggered by the WorkoutView component on first open) ── */
// Each loader runs once and shares its promise: two overlapping loads (Today's
// preload plus a tab's own) would let the later one overwrite edits made in between.
function once(load: () => Promise<void>): () => Promise<void> {
  let inflight: Promise<void> | null = null;
  return () => (inflight ??= load().catch((e: unknown) => { inflight = null; throw e; }));
}

export const loadWorkout = once(async () => {
  stores.overload = await appState.loadWorkout();
  markStoreLoaded('overload');
  st.wkLoaded.value = true;
  if (!st.wkDate.value) st.wkDate.value = dstr();
  st.bump();
});

/* ── workout actions ── */
export const workoutActions: WorkoutActions = {
  viewExercise(ex) {
    st.activeExercise.value = ex;
    pushState(); // a real nav level, so Back (chrome or hardware) returns to the list
  },
  logSet(ex, type, weight, reps) {
    if (!ex || !weight || !reps) return;
    const W = wk();
    const td = st.wkDate.value ?? dstr();
    if (!W.days[td]) W.days[td] = [];
    const m = exMeta(ex);
    // In Away mode WorkoutTab passes the substitute's own name as `ex`, so its
    // sets accrue under the sub (the machine lift is never polluted). Seed the
    // muscle from the approved starting map the first time, before the sub has
    // any logged history of its own to read a muscle from.
    const muscle = m.muscle || AWAY_START[ex]?.muscle || HOME_START[ex]?.muscle || '';
    W.days[td].push({ id: uid(), ex, muscle, group: m.group || HOME_START[ex]?.group || '', type, weight, reps });
    // One-shot manual deload: once today's TOP set is logged, clear the flag so the
    // eased prescription isn't re-applied on the next render (buildPlan also guards
    // on the logged top, but clearing keeps the toggle's UI state honest).
    if (type === 'top' && st.wkDeload.value[ex]) {
      const { [ex]: _drop, ...rest } = st.wkDeload.value;
      st.wkDeload.value = rest;
    }
    appState.markWorkoutDirty();
    // auto-complete: tick the exercise once every prescribed set is in. Use the SAME
    // plannedSetCount the completion check reads (isExerciseComplete) so the two can't
    // disagree — e.g. a cardio-flagged lift with a stale top set (buildPlan.cardio and
    // isCardio() diverge). Away override so a first-time sub counts its seeded 4 sets.
    const need = plannedSetCount(W, ex, td, { deload: st.wkDeload.value, away: awayOverride() }, DEFAULT_CONFIG);
    if (W.days[td].filter((s: Store) => s.ex === ex).length >= need) {
      if (!W.done) W.done = {};
      if (!W.done[td]) W.done[td] = [];
      if (W.done[td].indexOf(ex) < 0) W.done[td].push(ex);
      if (W.reopened?.[td]) W.reopened[td] = W.reopened[td].filter((e: string) => e !== ex); // a fresh full log re-completes
      restTimer.dismissFor(ex); // last prescribed set logged → exercise done, no rest to time
    } else if (td >= dstr()) {
      restTimer.start(ex, type, restSecs(ex, type)); // more sets to go → start the rest countdown
    }
    // Editing a PAST session (td < today) never arms the rest timer — you're not training now.
    st.bump();
  },
  logCardio(ex, mins, dist) {
    if (!ex || (!mins && !dist)) return;
    const W = wk();
    const td = st.wkDate.value ?? dstr();
    if (!W.days[td]) W.days[td] = [];
    const m = exMeta(ex);
    // Cardio is logged as time + distance, not weight×reps. Keep weight/reps at 0 so
    // legacy readers (tonnage/e1RM, which already skip cardio) stay well-defined.
    W.days[td].push({ id: uid(), ex, muscle: m.muscle || 'cardio', group: m.group || '', type: 'cardio', weight: 0, reps: 0, mins, dist });
    if (!W.done) W.done = {};
    if (!W.done[td]) W.done[td] = [];
    if (W.done[td].indexOf(ex) < 0) W.done[td].push(ex); // cardio completes in one bout
    if (W.reopened?.[td]) W.reopened[td] = W.reopened[td].filter((e: string) => e !== ex);
    restTimer.dismissFor(ex);
    appState.markWorkoutDirty();
    st.bump();
  },
  logTreadmill(ex, segs, fx) {
    const clean = segs.filter((g) => g.mins > 0 && g.mph > 0);
    if (!ex || clean.length === 0) return;
    const t = treadmillTotals(clean, Number(currentBW()) || 120);
    const W = wk();
    const td = st.wkDate.value ?? dstr();
    if (!W.days[td]) W.days[td] = [];
    const m = exMeta(ex);
    W.days[td].push({ id: uid(), ex, muscle: m.muscle || 'cardio', group: m.group || '', type: 'cardio', weight: 0, reps: 0, mins: t.mins, dist: t.miles, kcal: t.kcal, segs: clean, ...(fx ? { fx } : {}) });
    if (!W.done) W.done = {};
    if (!W.done[td]) W.done[td] = [];
    if (W.done[td].indexOf(ex) < 0) W.done[td].push(ex);
    if (W.reopened?.[td]) W.reopened[td] = W.reopened[td].filter((e: string) => e !== ex);
    restTimer.dismissFor(ex);
    appState.markWorkoutDirty();
    st.bump();
  },
  deleteSet(date, id) {
    deleteWithUndo(id, 'Set removed', () => {
      const W = wk();
      appState.tomb(W, id);
      W.days[date] = (W.days[date] || []).filter((s: Store) => String(s.id) !== String(id));
      appState.markWorkoutDirty();
      st.bump();
    });
  },
  editSet(date, id, patch) {
    const W = wk();
    const s = (W.days[date] || []).find((x: Store) => String(x.id) === String(id));
    if (!s) return;
    // Same floor as logSet: a cleared field must not store a 0 lb / 0 rep set.
    if (s.type !== 'cardio' && ((patch.weight !== undefined && !(+patch.weight > 0)) || (patch.reps !== undefined && !(+patch.reps > 0)))) return;
    if (patch.weight !== undefined) s.weight = patch.weight;
    if (patch.reps !== undefined) s.reps = patch.reps;
    // A logged treadmill's calories follow its minutes; the old estimate would be stale.
    if (patch.mins !== undefined && s.kcal && +s.mins > 0) s.kcal = Math.round((s.kcal * +patch.mins) / +s.mins);
    if (patch.mins !== undefined) s.mins = patch.mins;
    if (patch.dist !== undefined) s.dist = patch.dist;
    if (patch.rir !== undefined) s.rir = patch.rir;
    appState.markWorkoutDirty();
    st.bump();
  },
  toggleExerciseDone(ex) {
    const W = wk();
    const k = st.wkDate.value ?? dstr();
    if (!W.done) W.done = {};
    if (!W.done[k]) W.done[k] = [];
    if (!W.reopened) W.reopened = {};
    if (!W.reopened[k]) W.reopened[k] = [];
    // Toggle against the DERIVED state, not just the explicit tick — otherwise an
    // auto-completed (full-set) exercise can't be reopened (removing a tick it never
    // had leaves logged>=planned still reading complete). Reopen sets an explicit
    // override; Mark-done clears it. done and reopened are kept mutually exclusive.
    const complete = isExerciseComplete(W, ex, k, dstr(), { deload: st.wkDeload.value, away: awayOverride() }, DEFAULT_CONFIG);
    if (complete) {
      W.done[k] = W.done[k].filter((e: string) => e !== ex);
      if (!W.reopened[k].includes(ex)) W.reopened[k].push(ex);
    } else {
      W.reopened[k] = W.reopened[k].filter((e: string) => e !== ex);
      if (!W.done[k].includes(ex)) W.done[k].push(ex);
      restTimer.dismissFor(ex);
    }
    appState.markWorkoutDirty();
    st.bump();
  },
  toggleSessionDone() {
    const W = wk();
    const k = st.wkDate.value ?? dstr();
    if (!W.sessionDone) W.sessionDone = {};
    W.sessionDone[k] = !W.sessionDone[k];
    if (W.sessionDone[k]) restTimer.stop(true);
    appState.markWorkoutDirty();
    st.bump();
    void appState.save();
  },
  toggleDeload(ex) {
    st.wkDeload.value = { ...st.wkDeload.value, [ex]: !st.wkDeload.value[ex] };
    st.bump();
  },
  editIncrement(ex) {
    const W = wk();
    const cur = inferIncrement(W, ex);
    const v = host.prompt(
      'Smallest weight step for ' +
        ex +
        ' at your gym (' + unitOf(ex) + ').\n\nPlate-loaded: 5 or 10. Selectorized stack: often 10, 12.5, 15 or 20.',
      String(cur),
    );
    if (v === null || v === '') return;
    if (!W.incr) W.incr = {};
    W.incr[ex] = Math.max(1, +v || 5);
    appState.markWorkoutDirty();
    st.bump();
  },
  startRest(ex, type) {
    restTimer.start(ex, type, restSecs(ex, type));
  },
  undoLastSet(ex) {
    const W = wk();
    const td = st.wkDate.value ?? dstr();
    if (!W.days[td]) return;
    const sets = W.days[td];
    for (let i = sets.length - 1; i >= 0; i--) {
      if (sets[i].ex === ex) {
        // Tombstone it like deleteSet: sync merges sets by id, so a bare splice let the
        // cloud copy come back. A ticked exercise is also reopened, since `done` merges
        // as a union (a synced tick can still return: reopened doesn't override done).
        appState.tomb(W, sets[i].id);
        sets.splice(i, 1);
        const wasTicked = !!W.done?.[td]?.includes(ex);
        if (wasTicked) {
          W.done[td] = W.done[td].filter((e: string) => e !== ex);
          if (!W.reopened) W.reopened = {};
          if (!W.reopened[td]) W.reopened[td] = [];
          if (!W.reopened[td].includes(ex)) W.reopened[td].push(ex);
        }
        appState.markWorkoutDirty();
        st.bump();
        return;
      }
    }
  },
  changeDate(which) {
    st.wkDate.value = which === 'today' ? dstr() : shiftDate(st.wkDate.value ?? dstr(), which === 'next' ? 1 : -1);
    st.wkSplitTouched.value = false;
    st.wkFullIntensity.value = false;
    st.bump();
  },
  changeSplit(split) {
    st.wkSplit.value = split;
    st.wkSplitTouched.value = true;
    st.bump();
  },
  logBodyweight(v) {
    if (!v) return;
    const W = wk();
    W.bw[dstr()] = v; // "Log today's weight" — never the date Workout happens to be browsing
    if (!W.settings.bwCurrent) W.settings.bwCurrent = v;
    appState.markWorkoutDirty();
    st.bump();
  },
  setSundayFullBody(on) {
    wk().settings.sundayFullBody = on;
    appState.markWorkoutDirty();
    st.bump();
  },
  setChartPeriod(p) {
    st.progPeriod.value = p as import("@/ui/charts/progress").Period;
    st.bump();
  },
  setChartLift(exercise) {
    st.progLift.value = exercise;
    st.bump();
  },
  setChartScale(s) {
    st.logScale.value = s === 'log';
    st.bump();
  },
  toggleLog() {
    st.wkExtrasOpen.value = !st.wkExtrasOpen.value;
    st.bump();
  },
  toggleExercise(ex) {
    const next = new Set(st.expandedEx.value);
    if (next.has(ex)) next.delete(ex);
    else next.add(ex);
    st.expandedEx.value = next;
    st.bump();
  },
};

/* ── knowledge helpers ── */
async function loadQuestionBank(): Promise<boolean> {
  const bank = await fetchQuestionBank();
  // Without this flag a failed download rendered as an empty bank ("Nothing due today").
  st.kgBankError.value = !bank;
  if (!bank) return false;
  st.kgItems.value = bank.items as typeof st.kgItems.value;
  return true;
}
/** Retry the question-bank download after a failure (Knowledge error panel). */
export async function retryQuestionBank(): Promise<void> {
  st.kgBankError.value = false;
  st.bump();
  await loadQuestionBank();
  st.bump();
}
/** The knowledge store alone: what Today's tile and the sync gate need. */
const loadKnowledgeStore = once(async () => {
  appState.set('csgraph', await appState.loadKnowledge(kg()));
  markStoreLoaded('csgraph');
});
/** The curated question ids (a few KB): enough for Today's mastery %, without the
 *  550 KB bank. A failed fetch rejects, so the next visit to Today retries it. */
const loadQuestionIndex = once(async () => {
  const ids = await fetchQuestionIndex();
  if (!ids) throw new Error('question index unavailable');
  st.kgIndexIds.value = ids;
});
export const loadKnowledge = once(async () => {
  // Read the store before the (network) bank fetch so the sync gate isn't held
  // shut by a slow download; the tab still waits for both via kgLoaded.
  await loadKnowledgeStore();
  await loadQuestionBank();
  st.kgLoaded.value = true;
  st.bump();
});
const itemMatchesTarget = (it: Store): boolean =>
  st.kgTarget.value === 'all' ? true : (it.tags || []).includes(st.kgTarget.value);
export function allTargetItems(): Store[] {
  const out: Store[] = [];
  const items = st.kgItems.value;
  Object.keys(items).forEach((t) => (items[t] || []).forEach((it: Store) => itemMatchesTarget(it) && out.push(it)));
  return out;
}
// allKGItems flattens the whole bank (per-item Object.assign) and is called many
// times per render, so memoize on the IDENTITY of its two inputs: the fetched
// question bank (st.kgItems.value) and the AI-generated pool (kg().generated).
// Both are replaced by reference when they change (loadKnowledge/import/reset swap
// the store; the bank signal is reassigned), so a reference match means the flat
// array is still current — return it without rebuilding.
let kgItemsMemoKey: unknown = null;
let kgGenMemoKey: unknown = null;
let kgItemsMemo: Store[] | null = null;
export function allKGItems(): Store[] {
  const items = st.kgItems.value;
  const gen = kg().generated; // raw ref (may be undefined) — key on it directly, not on a `|| {}` fresh object
  if (kgItemsMemo && kgItemsMemoKey === items && kgGenMemoKey === gen) return kgItemsMemo;
  const out: Store[] = [];
  Object.keys(items).forEach((tp) => (items[tp] || []).forEach((it: Store) => out.push(Object.assign({ topic: tp }, it))));
  // AI-generated cards live in their own persisted pool but study exactly like the rest
  // (same id space → same FSRS/mastery). They carry `ai:true` so the UI can label them.
  const g = gen || {};
  Object.keys(g).forEach((tp) => (g[tp] || []).forEach((it: Store) => out.push(Object.assign({ topic: tp }, it))));
  kgItemsMemoKey = items;
  kgGenMemoKey = gen;
  kgItemsMemo = out;
  return out;
}
export function dueItems(): Store[] {
  const byId: Record<string, Store> = {};
  allKGItems().forEach((it) => (byId[it.id] = it));
  return dueCards(Object.keys(byId), kg(), dstr())
    .map((c: Store) => byId[c.id])
    .filter(Boolean);
}
function scheduleCard(id: string, grade: Grade): void {
  const K = kg();
  if (!K.srs) K.srs = {};
  // readFsrs migrates a legacy SM-2 row; passed raw, it would be scheduled as a brand-new card.
  K.srs[id] = scheduleFsrs(readFsrs(K.srs[id]), grade, new Date(dstr() + 'T00:00:00Z')) as never;
}

/**
 * "Today's path" — the growth queue: everything due for review (FSRS), then up
 * to `newCap` brand-new questions you haven't seen. Due first (most overdue),
 * new after, so retention is protected before coverage grows.
 */
export function todayPathItems(newCap = 10): Store[] {
  const due = dueItems();
  const seen = new Set(due.map((i) => i.id));
  const K = kg();
  const fresh = allKGItems().filter(
    (it) => !seen.has(it.id) && K.srs?.[it.id] === undefined && K.mastery?.[it.id] === undefined,
  );
  return [...due, ...fresh.slice(0, Math.max(0, newCap))];
}

/** The frozen deck + counts for one Ascent session (see AscentSession.tsx). */
export interface TodaySession {
  /** the session deck: due-first (most overdue), then fresh — total ≤ cap. */
  items: Store[];
  /** how many of `items` are due reviews. */
  dueN: number;
  /** how many of `items` are brand-new. */
  newN: number;
  /** real backlog NOT in today's deck — due beyond the cap + fresh beyond the new
   *  allowance — surfaced as the summit's "+N waiting for tomorrow". */
  overflow: number;
}

/**
 * Snapshot today's session at Begin: due reviews take priority up to `cap`, then
 * up to `newCap` fresh questions fill the remaining room (never exceeding `cap`).
 * Overflow is the genuine backlog left over, so the "+N tomorrow" line is honest.
 */
export function todaySession(cap = 20, newCap = 10): TodaySession {
  const due = dueItems();
  const seen = new Set(due.map((i) => i.id));
  const K = kg();
  const fresh = allKGItems().filter(
    (it) => !seen.has(it.id) && K.srs?.[it.id] === undefined && K.mastery?.[it.id] === undefined,
  );
  const dueTake = due.slice(0, Math.max(0, cap));
  const room = Math.max(0, cap - dueTake.length);
  const newTake = fresh.slice(0, Math.min(Math.max(0, newCap), room));
  return {
    items: [...dueTake, ...newTake],
    dueN: dueTake.length,
    newN: newTake.length,
    overflow: due.length - dueTake.length + (fresh.length - newTake.length),
  };
}

/** kgTopic sentinel that scopes an Ascent session to ONE topic's due deck. */
export const REVIEW_PREFIX = '__review__:';

/**
 * A capped, topic-scoped review deck for the Ascent engine — this topic's due
 * items only, capped at min(due, cap). Same TodaySession shape as todaySession()
 * so `AscentSession` runs it unchanged (one engine, one query, scoped).
 */
export function topicReviewSession(topicId: string, cap = 10): TodaySession {
  const due = dueItems().filter((it) => it.topic === topicId);
  const items = due.slice(0, Math.min(due.length, cap));
  return { items, dueN: items.length, newN: 0, overflow: due.length - items.length };
}

/** kgTopic sentinel that scopes an Ascent session to an interview preset's deck. */
export const INTERVIEW_PREFIX = '__interview__:';

/**
 * A relevance-first, capped interview deck for the Ascent engine — the same
 * TodaySession shape so AscentSession runs it unchanged. The deck is a filtered view
 * over the whole bank + shared FSRS/mastery, so grading updates overall progress.
 */
export function interviewSession(presetId: string, cap = 20): TodaySession {
  const preset = interviewPreset(presetId);
  if (!preset) return { items: [], dueN: 0, newN: 0, overflow: 0 };
  const all = allKGItems();
  const today = dstr();
  const K = kg();
  const deck = interviewDeck(all, K, preset.tags, today, cap) as Store[];
  const dueN = deck.filter((it) => isDue(K.srs?.[it.id], today)).length;
  const newN = deck.filter((it) => K.srs?.[it.id] === undefined && K.mastery?.[it.id] === undefined).length;
  const relevant = interviewRelevant(all, preset.tags).length;
  return { items: deck, dueN, newN, overflow: Math.max(0, relevant - deck.length) };
}

/**
 * The Ascent deck for the CURRENT kgTopic: a capped topic review (`__review__:<id>`),
 * an interview deck (`__interview__:<preset>`), otherwise the interleaved "Today's path".
 */
export function sessionForTopic(): TodaySession {
  const t = st.kgTopic.value;
  if (t.startsWith(REVIEW_PREFIX)) return topicReviewSession(t.slice(REVIEW_PREFIX.length));
  if (t.startsWith(INTERVIEW_PREFIX)) return interviewSession(t.slice(INTERVIEW_PREFIX.length));
  return todaySession();
}

/* ── knowledge actions ── */
export const knowledgeActions: KnowledgeActions = {
  selectTopic(id) {
    st.kgTopic.value = id;
    st.kgOverview.value = false;
    st.kgProgressOpen.value = false;
    st.kgGym.value = false;
    st.kgRevealed.value = {};
    st.kgGraded.value = {};
    pushState(); // gallery → study is a drill-in; back returns to the gallery
    st.bump();
  },
  openProgress() {
    st.kgProgressOpen.value = true;
    pushState(); // gallery → Progress; back returns to the gallery
    st.bump();
  },
  browseTopics() {
    // Back to the gallery (the landing) from the Progress view — a pop, not a push.
    st.kgOverview.value = true;
    st.kgProgressOpen.value = false;
    st.kgGym.value = false;
    st.bump();
  },
  backToTopics() {
    st.kgOverview.value = true;
    st.kgGym.value = false;
    st.bump();
  },
  setTimeFilter(v) {
    st.kgTime.value = v;
    st.bump();
  },
  setTarget(v) {
    st.kgTarget.value = v;
    st.bump();
  },
  studyAllTagged() {
    st.kgTopic.value = '__target__';
    st.kgGym.value = false;
    st.bump();
  },
  startReview(topicId) {
    // Focused review = a capped Ascent session scoped to THIS topic's due deck.
    st.kgTopic.value = REVIEW_PREFIX + topicId;
    st.kgTime.value = 'all';
    st.kgOverview.value = false;
    st.kgProgressOpen.value = false;
    st.kgGym.value = false;
    st.kgRevealed.value = {};
    pushState(); // drill into the review session; back returns to the topic
    st.bump();
  },
  exitSession() {
    // A topic review returns to its topic screen; an interview deck returns to the
    // interview picker; Today's path returns to the Rail.
    const t = st.kgTopic.value;
    if (t.startsWith(REVIEW_PREFIX)) {
      st.kgTopic.value = t.slice(REVIEW_PREFIX.length);
      st.kgOverview.value = false;
    } else if (t.startsWith(INTERVIEW_PREFIX)) {
      st.kgInterview.value = ''; // back to the interview-type picker
      st.kgSession.value = 'interview';
    } else {
      st.kgOverview.value = true;
    }
    st.kgGym.value = false;
    st.kgRevealed.value = {};
    st.kgGraded.value = {};
    st.bump();
  },
  chooseMode(mode) {
    st.kgSession.value = mode;
    st.kgGym.value = false;
    st.kgInterview.value = '';
    st.kgProgressOpen.value = false;
    if (mode === 'home') {
      st.kgOverview.value = true; // the normal knowledge landing
    } else {
      st.kgOverview.value = false; // gym/interview show their own picker first
    }
    pushState(); // chooser → mode is a drill-in; Back returns to the chooser
    st.bump();
  },
  pickGymTopic(topicId) {
    st.kgTopic.value = topicId;
    st.kgGym.value = true; // knowledgeVM() renders the Gym screen for this topic
    st.kgOverview.value = false;
    st.kgSession.value = 'gym';
    pushState(); // topic pick → gym screen; Back returns to the topic picker
    st.bump();
  },
  pickInterview(presetId) {
    st.kgInterview.value = presetId;
    st.kgTopic.value = INTERVIEW_PREFIX + presetId; // AscentSession resolves the deck
    st.kgOverview.value = false;
    st.kgGym.value = false;
    st.kgRevealed.value = {};
    st.kgGraded.value = {};
    st.kgSession.value = 'interview';
    pushState(); // type pick → deck; Back returns to the type picker
    st.bump();
  },
  backToChooser() {
    st.kgSession.value = 'choose';
    st.kgInterview.value = '';
    st.kgGym.value = false;
    st.kgOverview.value = true;
    st.kgProgressOpen.value = false;
    st.bump();
  },
  startToday() {
    st.kgTopic.value = '__today__';
    st.kgTime.value = 'all';
    st.kgTarget.value = 'all';
    st.kgOverview.value = false;
    st.kgProgressOpen.value = false;
    st.kgGym.value = false;
    st.kgRevealed.value = {};
    pushState(); // drill into today's-path study body; back returns to the gallery
    st.bump();
  },
  toggleGym() {
    st.kgGym.value = !st.kgGym.value;
    if (st.kgGym.value) pushState(); // gym is a level deeper than questions
    st.bump();
  },
  toggleGymDone(key) {
    const K = kg();
    K.gymDone[key] = !K.gymDone[key];
    appState.markKnowledgeDirty();
    st.bump();
  },
  reveal(id) {
    st.kgRevealed.value = { ...st.kgRevealed.value, [id]: !st.kgRevealed.value[id] };
    st.bump();
  },
  queueForReview(id) {
    kg().srs[id] = queuedEntry(shiftDate(dstr(), 1)) as never;
    appState.markKnowledgeDirty();
    st.bump();
  },
  defer(id) {
    const K = kg();
    const cur = K.srs?.[id] as Store | undefined;
    if (!cur) return false; // never scheduled: it just leaves this session
    const tomorrow = shiftDate(dstr(), 1);
    if (typeof cur.due === 'string' && cur.due >= tomorrow) return false; // not due before tomorrow anyway
    K.srs[id] = { ...cur, due: tomorrow };
    appState.markKnowledgeDirty();
    st.bump();
    return true;
  },
  rate(id, grade) {
    const K = kg();
    const g = (grade as Grade) in GRADE_MASTERY ? (grade as Grade) : (3 as Grade);
    const mastery = GRADE_MASTERY[g];
    K.mastery[id] = mastery;
    scheduleCard(id, g);
    const it = allKGItems().find((x) => x.id === id);
    // Tag with the item's REAL topic, never the composite review sentinel (__review__:<id>).
    const t = st.kgTopic.value;
    const realTopic = (it as { topic?: string } | undefined)?.topic || (t.startsWith(REVIEW_PREFIX) ? t.slice(REVIEW_PREFIX.length) : t);
    K.log.push({ id: uid(), qid: id, at: Date.now(), rating: mastery, date: dstr(), topic: realTopic });
    appState.markKnowledgeDirty();
    core().entries.push({
      id: uid(),
      date: dstr(),
      stream: 'kg',
      problem: it ? it.prompt.slice(0, 42) + '…' : id,
      topic: realTopic,
      status: mastery >= 4 ? 'solved' : 'attempted',
      score: mastery,
      xp: mastery * 4,
    });
    appState.markDirty();
    st.bump();
  },
  async gradeWithAI(id) {
    const it = allKGItems().find((x) => x.id === id);
    const ans = host.readValue('ans-' + id) || '';
    const out = host.status('ai-' + id);
    if (!it) return;
    if (!ans.trim()) {
      out.set('Write an answer first.', 'bad');
      return;
    }
    out.set('Grading…', 'muted');
    const res = await aiCall({
      maxTokens: 1024,
      temperature: 0.3,
      messages: [
        {
          role: 'user',
          content:
            'You are grading a technical interview answer. Question: ' +
            it.prompt +
            '\n\nModel answer: ' +
            it.reveal +
            '\n\nCandidate answer: ' +
            ans +
            '\n\nGive a 1-2 sentence assessment of what was right and what was missed, then on a new line output exactly: SCORE: N (where N is 1-5 recall quality). Be concise and honest.',
        },
      ],
    });
    if (!res.ok) {
      out.set(
        res.error === 'no proxy'
          ? 'Set up cloud sync (Data → Cloud backend) to enable AI grading.'
          : 'Grading failed: ' + res.error + ' — rate yourself after revealing.',
        'bad',
      );
      return;
    }
    const txt = res.text;
    const m = txt.match(/SCORE:\s*([1-5])/);
    let body = txt.replace(/SCORE:\s*[1-5]/, '').trim();
    st.kgRevealed.value = { ...st.kgRevealed.value, [id]: true };
    if (m) body += '  → AI suggests recall ' + m[1] + '/5.';
    out.set(body, 'plain');
    st.bump();
  },
  async answerWithAI(id) {
    const it = allKGItems().find((x) => x.id === id);
    const out = host.status('ai-' + id);
    if (!it) return;
    out.set('Answering…', 'muted');
    const res = await aiCall({
      maxTokens: 1024,
      temperature: 0.4,
      messages: [
        {
          role: 'user',
          content:
            'Answer this technical interview question clearly and correctly, at the depth an interviewer would expect. Be concise.\n\nQuestion: ' +
            it.prompt,
        },
      ],
    });
    if (!res.ok) {
      out.set(
        res.error === 'no proxy'
          ? 'Set up cloud sync (Data → Cloud backend) to enable AI answers.'
          : 'AI answer failed: ' + res.error + '.',
        'bad',
      );
      return;
    }
    out.set(res.text.trim(), 'plain');
  },
  async generateCards(topicId, count = 5) {
    if (st.kgGenerating.value) return; // one request at a time
    const topic = (DATA.topics as Array<{ id: string; name: string }>).find((t) => t.id === topicId);
    const topicName = topic?.name || topicId;
    st.kgGenerating.value = true;
    st.kgGenMsg.value = '';
    st.bump();
    try {
      const avoid = allKGItems().filter((it) => it.topic === topicId).map((it) => String(it.prompt || ''));
      const res = await generateQuestions(topicName, count, avoid);
      if (!res.ok) {
        st.kgGenMsg.value = res.error === 'no proxy'
          ? 'Set up cloud sync (Data → Cloud backend) to generate cards.'
          : 'Could not generate: ' + res.error + '.';
        return;
      }
      const K = kg();
      if (!K.generated) K.generated = {};
      // uid() (timestamp+seq+random) makes the id prefix collision-proof even if two
      // devices generate for the same topic in the same millisecond.
      const idPrefix = 'ai-' + topicId + '-' + uid();
      const fresh = normalizeGenerated(res.raw, topicId, idPrefix, avoid, 10);
      if (fresh.length === 0) {
        st.kgGenMsg.value = 'No new cards this time — try again.';
        return;
      }
      K.generated[topicId] = [...(K.generated[topicId] || []), ...fresh];
      K.generated = { ...K.generated }; // new reference so allKGItems' memo invalidates
      appState.markKnowledgeDirty();
      st.kgGenMsg.value = '+' + fresh.length + (fresh.length === 1 ? ' card' : ' cards') + ' added';
      void appState.save();
    } catch (e) {
      st.kgGenMsg.value = 'Could not generate: ' + ((e as Error)?.message || 'error') + '.';
    } finally {
      st.kgGenerating.value = false;
      st.bump();
    }
  },
  discardGenerated(cardId, topicId) {
    deleteWithUndo(cardId, 'Card discarded', () => commitDiscardGenerated(cardId, topicId));
  },
  setChartPeriod(p) {
    st.progPeriod.value = p as import("@/ui/charts/progress").Period;
    st.bump();
  },
  setChartScale(s) {
    st.logScale.value = s === 'log';
    st.bump();
  },
};

/* ── meal ── */
export const MEAL_PRESETS: readonly MealPreset[] = [
  { label: 'Core Power Elite · 230 / 42g', name: 'Core Power Elite', cal: 230, protein: 42 },
  { label: 'Cook Unity · 900 / 40g', name: 'Cook Unity', cal: 900, protein: 40 },
];
let estimating = false; // an AI meal estimate is in flight

/* ── undoable deletes ──
 * A delete waits UNDO_MS behind an Undo toast before it touches data: the row is
 * hidden at once, and the real delete (with its tombstone) runs only when the
 * toast expires, another delete replaces it, or the app goes to the background.
 * Undo just unhides the row, so nothing was ever written or synced. (Undoing an
 * applied delete can't work reliably: the tombstone reaches the cloud within a
 * second and wins every merge after that.) */
const UNDO_MS = 5_000;
let pendingDelete: { id: string; commit: () => void; timer: number } | null = null;
function unhide(id: string): void {
  const next = new Set(st.pendingDeletes.value);
  next.delete(id);
  st.pendingDeletes.value = next;
}
export function deleteWithUndo(id: unknown, label: string, commit: () => void): void {
  flushPendingDelete();
  const key = String(id);
  st.pendingDeletes.value = new Set([...st.pendingDeletes.value, key]);
  st.undoToast.value = label;
  pendingDelete = { id: key, commit, timer: window.setTimeout(flushPendingDelete, UNDO_MS) };
}
/** Apply the pending delete now (toast expired, a new delete, or the app backgrounded). */
export function flushPendingDelete(): void {
  const p = pendingDelete;
  if (!p) return;
  pendingDelete = null;
  window.clearTimeout(p.timer);
  p.commit();
  unhide(p.id);
  st.undoToast.value = null;
}
function commitMealDelete(id: unknown, d: string): void {
  const G = sg();
  appState.tomb(G, id);
  G.days[d] = (G.days[d] || []).filter((m: Store) => String(m.id) !== String(id));
  appState.markMealDirty();
  st.bump();
}
function commitDiscardGenerated(cardId: string, topicId: string): void {
  const K = kg();
  if (K.generated?.[topicId]) {
    K.generated[topicId] = K.generated[topicId].filter((c: Store) => String(c.id) !== String(cardId));
    if (K.generated[topicId].length === 0) delete K.generated[topicId];
    K.generated = { ...K.generated }; // new reference so allKGItems' memo invalidates
  }
  if (K.mastery) delete K.mastery[cardId]; // discard its progress too
  if (K.srs) delete K.srs[cardId];
  if (K.log) K.log = K.log.filter((e: Store) => String(e.qid) !== String(cardId)); // and its study log (chart overcount)
  // Grow-only tombstone so the discard sticks across a sync merge (no resurrection).
  if (!K.genDiscarded) K.genDiscarded = [];
  if (!K.genDiscarded.includes(cardId)) K.genDiscarded.push(cardId);
  appState.markKnowledgeDirty();
  st.bump();
  void appState.save();
}
registerBeforeHide(flushPendingDelete);

export function undoDelete(): void {
  const p = pendingDelete;
  if (!p) return;
  pendingDelete = null;
  window.clearTimeout(p.timer);
  unhide(p.id);
  st.undoToast.value = null;
  st.bump();
}

registerLoadAll(() => Promise.all([loadWorkout(), loadKnowledgeStore(), loadMeal()]).then(() => undefined));

/**
 * Midnight passed with the app open (or it came back to the foreground on a new
 * day). Dates that were following "today" move to the new day; a date the user
 * navigated to on purpose stays. The tracker rolls over too, auto-banking the
 * finished day under its own date.
 */
let anchorDay = dstr();
export function rolloverIfNewDay(): void {
  const today = dstr();
  if (today === anchorDay) return;
  if (st.wkDate.value === anchorDay) st.wkDate.value = today;
  if (st.sgDate.value === anchorDay) st.sgDate.value = today;
  anchorDay = today;
  ensureTrackerToday();
  st.bump();
}

export const loadMeal = once(async () => {
  stores.surplus = await appState.loadMeal();
  markStoreLoaded('surplus');
  st.sgLoaded.value = true;
  if (!st.sgDate.value) st.sgDate.value = dstr();
  st.bump();
});
export const mealActions: MealActions = {
  addMeal(name, cal, protein) {
    if (!name && !cal && !protein) {
      host.status('meal-status').set('Enter a meal name, or calories/protein.', 'bad');
      return;
    }
    const d = st.sgDate.value ?? dstr();
    st.sgDate.value = d;
    const G = sg();
    (G.days[d] = G.days[d] || []).push({ id: uid(), name: name || 'Meal', cal: +cal || 0, protein: +protein || 0, est: false });
    appState.markMealDirty();
    st.bump();
    ['meal-name', 'meal-cal', 'meal-pro'].forEach((k) => host.setValue(k, ''));
  },
  addPreset(name, cal, protein) {
    const d = st.sgDate.value ?? dstr();
    st.sgDate.value = d;
    const G = sg();
    (G.days[d] = G.days[d] || []).push({ id: uid(), name, cal, protein, est: false });
    appState.markMealDirty();
    st.bump();
  },
  deleteMeal(id) {
    const d = st.sgDate.value ?? dstr(); // the day shown when deleting, not when the toast expires
    deleteWithUndo(id, 'Meal removed', () => commitMealDelete(id, d));
  },
  async estimateWithAI(desc) {
    if (!desc || estimating) return; // a second tap during the wait would add a duplicate meal
    const out = host.status('meal-eststatus');
    // Capture the date now: the reply can take up to 45 s and the user may browse away.
    const d = st.sgDate.value ?? dstr();
    estimating = true;
    out.set('Estimating…', 'muted');
    let res: Awaited<ReturnType<typeof estimateMacros>>;
    try {
      res = await estimateMacros(desc);
    } finally {
      estimating = false;
    }
    if ('error' in res) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      out.set(res.error === 'no proxy' ? 'Set up cloud sync (Data → Cloud backend) to enable AI estimation.'
        : offline ? "You're offline. Enter calories and protein manually."
        : 'Estimate failed: ' + res.error + ' — enter macros manually.', 'bad');
      return;
    }
    if (!(+res.cal > 0) && !(+res.protein > 0)) {
      out.set("Couldn't estimate that. Try a more specific description, or enter macros manually.", 'bad');
      return;
    }
    const G = sg();
    (G.days[d] = G.days[d] || []).push({ id: uid(), name: res.name, cal: res.cal, protein: res.protein, est: true });
    appState.markMealDirty();
    st.bump();
    host.setValue('meal-desc', '');
    out.set('✓ ' + res.cal + ' kcal · ' + res.protein + 'g', 'ok');
  },
  changeDate(which) {
    st.sgDate.value = which === 'today' ? dstr() : shiftDate(st.sgDate.value ?? dstr(), which === 'next' ? 1 : -1);
    st.bump();
  },
  editTargets() {
    const G = sg();
    const ask = (label: string, cur: Store) => {
      const v = host.prompt(label, String(cur ?? ''));
      return v === null || v === '' ? null : +v;
    };
    const c = ask('Current weight (lb):', G.settings.current); if (c !== null) G.settings.current = c;
    const g = ask('Goal weight (lb):', G.settings.goal); if (g !== null) G.settings.goal = g;
    const m = ask('Maintenance calories:', G.settings.maintenance); if (m !== null) G.settings.maintenance = m;
    const s = ask('Daily surplus (kcal):', G.settings.surplus); if (s !== null) G.settings.surplus = s;
    const p = ask('Protein target (g):', G.settings.proteinTarget); if (p !== null) G.settings.proteinTarget = p;
    appState.markMealDirty();
    st.bump();
  },
  adjustSupplement(delta) {
    const G = sg();
    const k = st.sgDate.value ?? dstr();
    if (!G.tad) G.tad = {};
    G.tad[k] = Math.max(0, (+G.tad[k] || 0) + delta);
    appState.markMealDirty();
    st.bump();
  },
  setChartPeriod(p) { st.progPeriod.value = p as import("@/ui/charts/progress").Period; st.bump(); },
  setChartScale(s) { st.logScale.value = s === 'log'; st.bump(); },
  toggleLog() { st.sgLogOpen.value = !st.sgLogOpen.value; if (st.sgLogOpen.value) pushState(); st.bump(); },
};

/* ── data ── */
function dmsg(text: string, bad?: boolean): void {
  st.dataMsg.value = { text, bad: !!bad };
  st.bump();
}
const SNAPSHOT_KEY = 'meridian_prev_snapshot';
/**
 * Keep a restorable copy of every store before a bulk overwrite (import, pull,
 * reset). Returns false when the copy could not be kept (storage full), after
 * dropping any older snapshot so Undo can never restore the wrong data.
 */
function takeSnapshot(): boolean {
  const snap: Record<string, unknown> = { at: Date.now() };
  for (const k of Object.keys(STORAGE_KEYS) as StoreKey[]) snap[k] = JSON.stringify(appState.get(k));
  const text = JSON.stringify(snap);
  try {
    localStorage.setItem(SNAPSHOT_KEY, text);
    if (localStorage.getItem(SNAPSHOT_KEY) === text) return true;
  } catch {
    /* quota */
  }
  try { localStorage.removeItem(SNAPSHOT_KEY); } catch { /* blocked storage */ }
  return false;
}
const NO_SNAPSHOT = "Couldn't keep a backup copy (storage is full), so nothing was changed. Export your data first, then try again.";
export const dataActions: DataActions = {
  savePantryId(url, key) {
    host.setItem('meridian_supabase_url', url);
    host.setItem('meridian_supabase_key', key);
    dmsg(url ? 'Saved. Cloud sync is ON — tap Test connection.' : 'Cleared. Cloud sync is OFF.');
  },
  async testConnection() {
    if (!cloudEnabled()) return dmsg('Add your Supabase project URL and key first.', true);
    dmsg('Testing…');
    const r = await sync.save();
    dmsg(r.cloud === 'synced' || r.cloud === 'noop' ? '✓ Connection works. Cloud sync is live.' : 'Could not reach cloud: ' + ((r.cloudError && r.cloudError.message) || r.cloud), r.cloud === 'failed');
  },
  async push() {
    dmsg('Pushing…');
    const r = await sync.save();
    dmsg(r.cloud === 'synced' ? '✓ Pushed.' : r.cloud === 'noop' ? 'Already in sync.' : 'Push: ' + r.cloud, r.cloud === 'failed');
  },
  async pull() {
    dmsg('Pulling…');
    try {
      await sync.whenLoaded(); // snapshot real stores, never placeholders
      // Keep the previous snapshot unless this pull actually changes something.
      const prev = host.getItem(SNAPSHOT_KEY);
      const kept = takeSnapshot();
      const applied = await sync.pull();
      if (!applied && prev !== null) host.setItem(SNAPSHOT_KEY, prev);
      dmsg(applied ? '✓ Pulled. Reloading…' + (kept ? '' : ' (no undo copy: storage is full)') : 'Already up to date.');
      if (applied) host.reload(700);
    } catch (e) {
      dmsg('Pull failed: ' + ((e as Error)?.message || 'unknown error') + '. Your data on this device is unchanged.', true);
    }
  },
  exportAll() {
    const bundle = exportBundle(
      { core: core(), overload: wk(), surplus: sg(), csgraph: kg(), theorist: appState.get('theorist') as never, cambridge: cam() },
      dstr(),
    );
    const text = serialise(bundle);
    st.dataIo.value = text;
    dmsg('Exported all 6 stores.');
  },
  importPasted(text) {
    const r = importBundle(text);
    if (!r.ok) return dmsg('Import failed: ' + r.errors.join('; '), true);
    if (!host.confirm('Replace ALL data on this device (workouts, meals, knowledge, todos, ideas, tracker) with this backup? A copy of the current data is kept: Advanced → Undo restores it.')) return;
    if (!takeSnapshot()) return dmsg(NO_SNAPSHOT, true);
    appState.set('core', r.state.core);
    appState.set('overload', r.state.overload);
    appState.set('surplus', r.state.surplus);
    appState.set('csgraph', r.state.csgraph);
    appState.set('theorist', r.state.theorist as never);
    // A backup from before the Cambridge store has none; keep this device's.
    if (!r.missing.includes('cambridge')) appState.set('cambridge', r.state.cambridge as never);
    appState.markDirty();
    appState.markWorkoutDirty();
    appState.markMealDirty();
    appState.markTheoristDirty();
    void sync.save().then(() => {
      dmsg('✓ Imported' + (r.warnings.length ? ' (' + r.warnings.length + ' warning' + (r.warnings.length > 1 ? 's' : '') + ')' : '') + '. Reloading…');
      host.reload(800);
    });
  },
  async copyToClipboard() {
    const io = st.dataIo.value;
    if (io) {
      const ok = await host.copy(io);
      dmsg(ok ? 'Copied.' : 'Copy failed — select and copy manually.', !ok);
    } else dmsg('Export first.', true);
  },
  importSingle(store, text) {
    if (!text.trim()) return dmsg('Paste a backup first.', true);
    let parsed: Store;
    try { parsed = JSON.parse(text); } catch (e: Store) { return dmsg('Invalid JSON: ' + e.message, true); }
    const key = store as StoreKey;
    if (!host.confirm('Replace this app\'s data on this device with the pasted backup? A copy of the current data is kept: Undo restores it.')) return;
    if (!takeSnapshot()) return dmsg(NO_SNAPSHOT, true);
    if (key === 'overload') appState.set('overload', normaliseState({ overload: parsed }).overload);
    if (key === 'surplus') appState.set('surplus', normaliseState({ surplus: parsed }).surplus);
    if (key === 'core') appState.set('core', normaliseState({ core: parsed }).core);
    if (key === 'csgraph') appState.set('csgraph', normaliseState({ csgraph: parsed }).csgraph);
    if (key === 'theorist') appState.set('theorist', normaliseState({ theorist: parsed }).theorist);
    if (key === 'cambridge') appState.set('cambridge', normaliseState({ cambridge: parsed }).cambridge as never);
    appState.markDirty();
    appState.markWorkoutDirty();
    appState.markMealDirty();
    appState.markTheoristDirty();
    void sync.save().then(() => { dmsg('✓ Imported into ' + store + '. Reloading…'); host.reload(800); });
  },
  async restoreSnapshot() {
    const raw = host.getItem(SNAPSHOT_KEY);
    if (!raw) return dmsg('No snapshot found on this device.', true);
    let snap: Record<string, string>;
    try {
      snap = JSON.parse(raw);
    } catch {
      return dmsg('Snapshot unreadable.', true);
    }
    const note = cloudEnabled() ? ' Cloud sync is on, so other devices may merge rows back in; use Overwrite cloud afterwards to make this copy authoritative.' : '';
    if (!host.confirm('Restore this device to the copy saved ' + new Date(+snap.at).toLocaleString() + '?' + note)) return;
    try {
      await sync.whenLoaded();
      // Through the engine, not raw localStorage: the save stamps both tiers, and the
      // in-memory stores already hold the restored data when the reload's flush runs.
      for (const k of Object.keys(STORAGE_KEYS) as StoreKey[]) if (snap[k]) appState.set(k, JSON.parse(snap[k]));
      // Local only: a normal push reads the cloud and merges it in, which would bring
      // back exactly the rows being undone.
      const r = await sync.save({ cloud: false });
      if (!r.localOk) return dmsg('Restore failed: could not write ' + r.localFailed.join(', ') + '.', true);
      if (cloudEnabled() && host.confirm('Restored on this device. Also overwrite the cloud with this copy? If you skip this, the next sync merges the cloud\'s rows back in.')) {
        const f = await sync.forcePush();
        if (f.cloud !== 'synced') return dmsg('Restored here, but the cloud overwrite failed: ' + ((f.cloudError && f.cloudError.message) || f.cloud) + '.', true);
      }
      dmsg('✓ Restored. Reloading…');
      host.reload(700);
    } catch (e) {
      dmsg('Restore failed: ' + ((e as Error)?.message || 'unknown error'), true);
    }
  },
  showDiagnostics() {
    const out = host.status('d-diagout');
    out.set('Checking…');
    const metrics = storageMetrics(normaliseState({ core: core(), overload: wk(), surplus: sg(), csgraph: kg(), theorist: tg(), cambridge: cam() }));
    const dirtyList = (Object.keys(STORAGE_KEYS) as StoreKey[]).filter((k) => sync.isDirtyCloud(k));
    out.set('cloud: ' + (cloudEnabled() ? 'configured' : 'not configured') + '\n' + 'payload: ' + metrics.kilobytes + 'KB\n' + 'revision: ' + sync.baseRev() + '\n' + 'unsynced stores: ' + (dirtyList.length ? dirtyList.join(', ') : 'none') + '\n' + 'tombstones: ' + metrics.counts.tombstones + ' (cap 500)');
  },
  async resetKnowledge() {
    if (!host.confirm('Erase ALL knowledge progress (mastery, reviews, history) and overwrite it in the cloud? If you use another device, reset it there too. This cannot be undone.')) return;
    if (!takeSnapshot()) return dmsg(NO_SNAPSHOT, true); // local undo via Advanced → Undo
    dmsg('Resetting knowledge…');
    // Wipe the knowledge store, stamping a reset epoch so the wipe PROPAGATES to
    // other devices (phone + browser) through the merge instead of being
    // union-resurrected. No markDirty (that would arm an autosave that could race
    // the force-push); the facade bridges the change by diffing live state.
    appState.set('csgraph', { mastery: {}, srs: {}, log: [], gymDone: {}, resetAt: Date.now() });
    st.kgGraded.value = {};
    st.bump();
    // forcePush (not save) so the wipe OVERWRITES the cloud instead of the union
    // folding the old entries back — knowledge has no delete path. Scoped to
    // csgraph so it can't clobber another device's workout/meal edits.
    const cloudOff = !cloudEnabled();
    const r = await sync.forcePush(['csgraph']);
    if (r.cloud === 'synced' || cloudOff) {
      dmsg(cloudOff ? '✓ Reset on this device (cloud is off). Reloading…' : '✓ Knowledge reset. Reloading…');
      host.reload(900);
    } else {
      // Do NOT reload: the cloud still holds the old data, and a boot-time pull
      // would union it right back. Local is clean; retry when the cloud is
      // reachable rather than re-publishing the pollution.
      dmsg('Couldn’t reach the cloud — reset NOT completed (reloading now would re-sync the old data). Check your connection and tap Reset again.', true);
    }
  },
  async overwriteCloud() {
    if (!cloudEnabled()) return dmsg('Cloud sync is off — nothing to overwrite.', true);
    if (!host.confirm('Make THIS device authoritative and OVERWRITE the cloud with ALL of its data (workouts, meals, knowledge, todos, ideas, tracker)? Other devices will be replaced on their next sync.')) return;
    dmsg('Overwriting cloud…');
    try {
      const r = await sync.forcePush();
      dmsg(r.cloud === 'synced' ? '✓ Cloud overwritten from this device.' : 'Overwrite failed: ' + ((r.cloudError && r.cloudError.message) || r.cloud), r.cloud !== 'synced');
    } catch (e) {
      dmsg('Overwrite failed: ' + ((e as Error)?.message || 'unknown error'), true);
    }
  },
};

/* ── todos (nested in the core store) ── */
export const todosActions = {
  add(text: string, due?: string): void {
    const t = text.trim();
    if (!t) return;
    const C = core();
    if (!C.todos) C.todos = [];
    C.todos.push({ id: uid(), text: t, done: false, due: due || undefined, created: Date.now() });
    appState.markDirty();
    st.bump();
    host.setValue('todo-text', '');
    host.setValue('todo-due', '');
  },
  toggle(id: string): void {
    const it = (core().todos || []).find((x: Store) => String(x.id) === String(id));
    if (it) { it.done = !it.done; appState.markDirty(); st.bump(); }
  },
  setDue(id: string, due: string): void {
    const it = (core().todos || []).find((x: Store) => String(x.id) === String(id));
    if (it) { it.due = due || undefined; appState.markDirty(); st.bump(); }
  },
  editText(id: string, text: string): void {
    const t = text.trim();
    if (!t) return;
    const it = (core().todos || []).find((x: Store) => String(x.id) === String(id));
    if (it) { it.text = t; appState.markDirty(); st.bump(); }
  },
  remove(id: string): void {
    deleteWithUndo(id, 'Todo deleted', () => {
      const C = core();
      appState.tomb(C, id);
      C.todos = (C.todos || []).filter((x: Store) => String(x.id) !== String(id));
      appState.markDirty();
      st.bump();
    });
  },
};

/* ── scratchpad idea cards (nested in the core store) ── */
export const scratchActions = {
  add(title: string, body: string): void {
    const t = title.trim();
    const b = body.trim();
    if (!t && !b) return;
    const C = core();
    if (!C.scratch) C.scratch = [];
    const now = Date.now();
    C.scratch.push({ id: uid(), title: t || 'Untitled', body: b, status: 'idea', created: now, updated: now });
    appState.markDirty();
    st.bump();
    host.setValue('scratch-title', '');
    host.setValue('scratch-body', '');
  },
  edit(id: string, patch: { title?: string; body?: string }): void {
    const c = (core().scratch || []).find((x: Store) => String(x.id) === String(id));
    if (!c) return;
    if (patch.title !== undefined) c.title = patch.title.trim() || 'Untitled';
    if (patch.body !== undefined) c.body = patch.body;
    c.updated = Date.now();
    appState.markDirty();
    st.bump();
  },
  cycleStatus(id: string): void {
    const c = (core().scratch || []).find((x: Store) => String(x.id) === String(id));
    if (!c) return;
    c.status = nextStatus(c.status);
    // Deliberately do NOT touch `updated`: the list sorts by newest-updated, so
    // bumping it here would jump the card to the top on every tap.
    appState.markDirty();
    st.bump();
  },
  /** Set a card's status directly (upgrade or downgrade on the fly) — no cycling. */
  setStatus(id: string, status: string): void {
    const c = (core().scratch || []).find((x: Store) => String(x.id) === String(id));
    if (!c) return;
    c.status = status;
    appState.markDirty();
    st.bump();
  },
  remove(id: string): void {
    deleteWithUndo(id, 'Idea deleted', () => {
      const C = core();
      appState.tomb(C, id);
      C.scratch = (C.scratch || []).filter((x: Store) => String(x.id) !== String(id));
      appState.markDirty();
      st.bump();
    });
  },
};

/* ── hub + navigation ── */
// The Data tile's "X KB" subtitle needs a full normalise + JSON.stringify of all five
// stores (about 100 ms at 4x CPU with 90 days of data). Doing it inside Today's render
// put it on the startup path once per store load, because every load bumps dataRev.
// So Today shows the last computed size and the recount runs at idle once dataRev has
// been quiet for a second (boot's store loads bump it several times in a row); the tile
// updates when it lands (null only before the first count).
const kbSize = signal<number | null>(null);
let kbMemoRev = -1;
let kbQueued = false;
function queueCountKB(): void {
  const rev = st.dataRev.peek();
  window.setTimeout(() => {
    if (st.dataRev.peek() !== rev) return queueCountKB(); // still changing: wait again
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 0));
    idle(() => {
      kbQueued = false;
      const now = st.dataRev.peek();
      const state = normaliseState({ core: core(), overload: wk(), surplus: sg(), csgraph: kg(), theorist: tg(), cambridge: cam() });
      kbMemoRev = now;
      kbSize.value = Math.round(JSON.stringify(state).length / 102.4) / 10;
    });
  }, 1000);
}
function storageKB(): number | null {
  if (kbMemoRev !== st.dataRev.value && !kbQueued) {
    kbQueued = true;
    queueCountKB();
  }
  return kbSize.value;
}
export function hubStats(): HubStat[] {
  const today = dstr();
  const K = kg();
  // Mastery % = share of the CURATED curriculum mastered — NOT of the handful
  // attempted (dividing by attempted read ~100% after a couple mastered answers).
  // Scope to the curated bank ONLY (exclude the ad-hoc AI-generated pool), so
  // generating cards can't silently move the headline number up or down; a stale
  // mastery row (a retired question) also can't push it over 100.
  // The ids come from questions/index.json, so Today never downloads the bank; the
  // loaded bank is the fallback (same ids: questionIndex.test.ts guards the drift).
  const validIds = new Set<string>();
  const index = st.kgIndexIds.value;
  const bank = st.kgItems.value;
  if (index) Object.values(index).forEach((ids) => ids.forEach((id) => validIds.add(id)));
  else Object.keys(bank).forEach((tp) => (bank[tp] || []).forEach((it: Store) => validIds.add(String(it.id))));
  const totalQ = validIds.size;
  const mastered = Object.keys(K.mastery ?? {}).filter((id) => validIds.has(id) && isMastered(K, id, today)).length;
  const masteryPct = totalQ ? Math.round((100 * mastered) / totalQ) : 0;
  const W = wk();
  // The same week score the Workout tab shows: a pure selector over the log, never
  // stored. Mid-week it is on pace, so the subtext says "so far".
  const wkScore = weekScore(W, today);
  const wkGrade = wkScore.label;
  const wkWord = wkGrade === 'rest' ? 'Rest' : wkGrade.charAt(0).toUpperCase() + wkGrade.slice(1);
  const wkSub = `${wkScore.soFar && wkGrade !== 'rest' ? 'so far · ' : ''}${wkScore.sessions} of ${wkScore.planned} days`;
  const G = sg();
  const todayCal = ((G.days?.[today] ?? []) as Store[]).reduce((a: number, m: Store) => a + (+m.cal || 0), 0);
  const dirty = (Object.keys(STORAGE_KEYS) as StoreKey[]).some((k) => sync.isDirtyCloud(k));
  const kb = storageKB();
  const C = core();
  const openTodos = todoOpenCount(C);
  const dueToday = dueTodos(C, today).length;
  const notes = scratchCardCount(C);
  const tsum = trackerSummary();
  const rsum = roadmapSummary();
  return [
    { key: 'todos', label: 'Todos', desc: 'Reminders & tasks', value: String(openTodos), unit: openTodos === 1 ? ' open' : ' open', sub: dueToday ? `${dueToday} due today` : openTodos ? 'to do' : 'all clear', tone: dueToday ? 'kcal' : '' },
    { key: 'scratch', label: 'Scratchpad', desc: 'Ideas & experiments', value: String(notes), unit: notes === 1 ? ' note' : ' notes', sub: 'captured', tone: '' },
    { key: 'knowledge', label: 'Knowledge', desc: 'Study & spaced review', value: String(masteryPct), unit: '%', sub: 'mastery', tone: 'cyan' },
    { key: 'tracker', label: 'The Cambridge Method', desc: 'Daily study tracker', value: String(tsum.todayXP), unit: ' XP', sub: `Lv ${tsum.level} · ${tsum.streak}/7`, tone: 'orange' },
    { key: 'roadmap', label: 'WGU Roadmap', desc: 'Course finish plan', value: `${rsum.done}/${rsum.total}`, unit: '', sub: 'courses', tone: 'blue' },
    { key: 'workout', label: 'Workout', desc: 'Training log & progression', value: wkWord, unit: '', sub: wkSub, tone: wkGrade === 'strong' ? 'ok' : wkGrade === 'weak' ? 'kcal' : '' },
    { key: 'meal', label: 'Food & Body', desc: 'Calories & bodyweight', value: groupThousands(todayCal), unit: ' kcal', sub: todayCal ? 'today' : 'not logged', tone: 'kcal' },
    { key: 'data', label: 'Data', desc: 'Sync, storage & export', value: cloudEnabled() ? (dirty ? 'Unsaved' : 'Synced') : 'Local', unit: '', sub: kb === null ? 'storage' : `${kb} KB`, tone: !cloudEnabled() || dirty ? '' : 'ok', dot: cloudEnabled() && !dirty },
  ];
}

/** Ensure a tab's store is loaded (called by the tab component on mount). */
export function ensureLoaded(tab: st.Tab): void {
  if (tab === 'today') loadForHome();
  else if (tab === 'workout' && !st.wkLoaded.value) void loadWorkout();
  else if (tab === 'knowledge' && !st.kgLoaded.value) void loadKnowledge();
  else if (tab === 'meal') {
    if (!st.sgLoaded.value) void loadMeal();
    if (!st.wkLoaded.value) void loadWorkout(); // the weigh-in writes W.bw
  }
}

// Today's scroll offset when a section was opened from it. A pushState keeps the page
// where it was, so without this a section opened from the bottom of Today would start
// mid-screen; Back to Today puts the reader back where they left it.
let todayScrollY = 0;
// Run after the signal-driven render (a microtask) and before the next paint, so the
// new screen's first frame is already at the right offset.
const afterRender = (fn: () => void): void => {
  if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(fn);
  else window.setTimeout(fn, 0);
};

/** Return to the Today home (the pill-Back target for trackers). */
export function goHome(): void {
  const leaving = st.currentTab.value !== 'today';
  if (leaving) {
    const y = todayScrollY;
    afterRender(() => window.scrollTo(0, y));
  }
  st.currentTab.value = 'today';
  st.activeExercise.value = null; // clear the workout exercise-detail level (was leaking on re-entry)
  loadForHome();
}

/** The Home button: reset to the hub AND collapse the pushed history, so a later
 *  hardware Back lands outside the app (expected) rather than on dead entries. */
export function navHome(): void {
  goHome();
  const d = navDepth;
  navDepth = 0;
  if (d > 0) window.history.go(-d); // fires one popstate; onPopNav no-ops (already home)
}

/** popstate driver (chrome Back → history.back(), and hardware/edge Back): the
 *  browser already moved one entry, so drop a level and unwind one screen. */
export function onPopNav(): void {
  if (navDepth > 0) navDepth--;
  handleBack();
}

/** Drill into a tracker section (from Today's at-a-glance); pushes history for back. */
export function openSection(tab: st.Tab): void {
  navStart(tab);
  if (st.currentTab.value === 'today') todayScrollY = window.scrollY;
  st.currentTab.value = tab;
  st.activeExercise.value = null; // never re-enter a stale exercise detail
  // Entering Knowledge always asks which study mode (At Home / Gym / Interview) first.
  if (tab === 'knowledge') {
    st.kgProgressOpen.value = false;
    st.kgOverview.value = true;
    st.kgGym.value = false;
    st.kgSession.value = 'choose';
    st.kgInterview.value = '';
  }
  ensureLoaded(tab);
  pushState();
  afterRender(() => window.scrollTo(0, 0)); // a new screen starts at its top
}


export function toggleControls(): void {
  st.controlsOpen.value = !st.controlsOpen.value;
  st.bump();
}
export function toggleMealExtras(): void {
  st.sgExtrasOpen.value = !st.sgExtrasOpen.value;
  st.bump();
}
export function discarded(): void {
  restTimer.stop(true);
  st.bump();
}
export function discard(): void {
  if (appState.anyDirty() && host.confirm('Discard all unsaved changes and return to the last saved state?')) {
    void appState.discard().then((ok) => {
      if (ok) {
        discarded();
        host.flashSaved();
      }
    });
  }
}
export function handleBack(): boolean {
  if (st.currentTab.value === 'workout' && st.activeExercise.value) { st.activeExercise.value = null; st.bump(); return true; } // exercise detail → list
  if (st.currentTab.value === 'meal' && st.sgLogOpen.value) { st.sgLogOpen.value = false; st.bump(); return true; }
  if (st.currentTab.value === 'knowledge') {
    const kt = st.kgTopic.value;
    if (st.kgGym.value) { st.kgGym.value = false; st.bump(); return true; } // gym screen → gym topic picker
    if (st.kgProgressOpen.value) { st.kgProgressOpen.value = false; st.bump(); return true; } // Progress → gallery
    if (st.kgInterview.value && kt.startsWith(INTERVIEW_PREFIX)) { knowledgeActions.exitSession(); return true; } // interview deck → interview picker
    // Today's-path / focused-review sentinels only apply to a live home-mode session
    // (kgOverview=false). Guarding on that stops a STALE '__today__' (exitSession never
    // clears it) from dead-ending Back on the chooser, a picker, or the Rail.
    if (st.kgSession.value === 'home' && !st.kgOverview.value && (kt.startsWith(REVIEW_PREFIX) || kt === '__today__')) { knowledgeActions.exitSession(); return true; }
    if (st.kgSession.value === 'home' && !st.kgOverview.value) { st.kgOverview.value = true; st.bump(); return true; } // home topic study → gallery
    if (st.kgSession.value !== 'choose') { knowledgeActions.backToChooser(); return true; } // any mode / picker → the chooser
  }
  if (st.currentTab.value !== 'today') { goHome(); return true; } // chooser / gallery → hub
  return false;
}

/** Load every tracker store (Today's at-a-glance needs all three). Called on mount. */
export function loadForHome(): void {
  const pending: Array<Promise<void>> = [];
  if (!st.wkLoaded.value) pending.push(loadWorkout());
  if (!st.kgLoaded.value) pending.push(loadKnowledgeStore(), loadQuestionIndex());
  if (!st.sgLoaded.value) pending.push(loadMeal());
  if (pending.length) void Promise.all(pending.map((p) => p.catch(() => undefined))).then(() => st.bump());
}

/* ── Today: clock + weather ── */
export function tickClock(): void {
  st.clockNow.value = Date.now();
}
export async function refreshWeather(): Promise<void> {
  const w = await loadWeather(Date.now());
  if (w) st.weather.value = w;
}
export function setWeatherCity(): void {
  const c = host.prompt('City for weather (leave blank for Brooklyn, NY)', savedCity());
  if (c === null) return;
  setSavedCity(c.trim());
  void refreshWeather();
}
