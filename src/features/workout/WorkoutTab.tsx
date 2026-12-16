/**
 * Workout tab — one screen: the Progress charts carousel, then today's session
 * inline (collapsed exercise cards). Bodyweight / date / split / mark-complete
 * tuck behind the ⚙. Ports workoutCharts (app.ts) + renderWorkoutHTML to JSX.
 */
import { useEffect, useState } from 'preact/hooks';
import { CUES, COORDINATOR_FROM, LOCATION, SUPERSETS, unitOf, benchDay, blocksToSegs, inProgram, jogSessionsBefore, jogStage, plannedBlocks, totals, walkBreaks, type TreadmillBlocks } from '@/features/workout/program';
import { FormAndProgressionGuide, ProgressionPrimer } from '@/features/workout/ExerciseGuide';
import { TreadmillRun } from '@/features/workout/TreadmillRun';
import { selectWorkoutView, exerciseDates, restSeconds, inferIncrement, splitOfDate, suggestSplit, sortedDates, exerciseSplit, withHistoryIndex, dayScore, weekTrend, canonicalSlot, gradeOf, selectLiftTelemetry, setsOn, type StrengthGrade, type WeekScore } from '@/features/workout/workoutSelectors';
import type { WorkoutViewOptions } from '@/features/workout/types';
import { bodyweightGoal, trackedLifts, bodyweightSeries, strengthSeries, volumeSeries, tonnageSeries } from '@/ui/charts/progress';
import { DEFAULT_CONFIG, type SetType, type ExercisePlan, type Split, type WorkoutState } from '@/core/types';
import { shiftDate, toNum } from '@/core/util';
import { domId } from '@/ui/html';
import { ProgControls, Carousel, Chart, LiftPicker } from '@/ui/components/Charts';
import { Sparkline } from '@/ui/components/Sparkline';
import { wk, currentBW, exVideo, displayExercise, exSwap, workoutActions, loadWorkout } from '@/ui/actions';
import { DATA } from '@/core/data/index';
import { wkLoaded, wkDate, wkSplit, wkSplitTouched, wkTimeBudget, wkFullIntensity, wkDeload, wkShowAll, wkProgOpen, activeExercise, awayMode, editingSet, progPeriod, progLift, dataRev, notPending } from '@/ui/store';
import { dstr, dateLabel } from '@/app/bootstrap';
import { host } from '@/ui/host';
import { PageHead } from '@/ui/components/PageHead';
import { IconPencil, IconUndo } from '@/ui/components/Icons';

/* ── plate calculator (barbell lifts only) ── */
const BAR_LB: Record<string, number> = { 'Bench Press': 45 };
const PLATES = [45, 35, 25, 10, 5, 2.5];
interface PlateSpec {
  weight: number; // the target total
  bar: number;
  perSide: number;
  plates: number[]; // one side, largest first
  empty: boolean; // weight == bar → no plates, just the bar
  loadable: boolean; // decomposes cleanly on the available plates
}
/** Plates to load on EACH side for a target total, or null if not a barbell lift. */
function platesFor(exercise: string, weight: number): PlateSpec | null {
  const bar = BAR_LB[exercise];
  if (bar == null || !(weight > 0)) return null;
  if (weight <= bar) return { weight, bar, perSide: 0, plates: [], empty: true, loadable: true };
  let rem = (weight - bar) / 2;
  const perSide = rem;
  const plates: number[] = [];
  for (const p of PLATES) {
    while (rem >= p - 1e-9) {
      rem -= p;
      plates.push(p);
    }
  }
  return { weight, bar, perSide, plates, empty: false, loadable: rem <= 1e-6 };
}

/** A loaded barbell (plates mirrored on both ends). `mini` renders a small silhouette for card faces. */
function Barbell({ spec, mini }: { spec: PlateSpec; mini?: boolean }) {
  const left = [...spec.plates].reverse(); // small → large toward the bar
  return (
    <div class={'barbell' + (mini ? ' mini' : '')} aria-hidden="true">
      <div class="bb-side">
        {left.map((w) => (
          <span class="plate" data-w={String(w)}>
            {w}
          </span>
        ))}
      </div>
      <div class="bb-bar" />
      <div class="bb-side">
        {spec.plates.map((w) => (
          <span class="plate" data-w={String(w)}>
            {w}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The centered plate diagram + label shown inside an open exercise card. */
function PlateBar({ spec }: { spec: PlateSpec }) {
  if (!spec.loadable) return null;
  return (
    <div class="platebox">
      <Barbell spec={spec} />
      <span class="platelbl">
        <b>{spec.weight}</b> lb · {spec.empty ? 'just the bar' : `${spec.perSide} per side`}
      </span>
    </div>
  );
}

/* ── "Your week" strip — tap a day to view its session; ‹ › page between weeks ── */
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The seven dates (Mon…Sun) of the week that contains `date`. */
function weekDaysFor(date: string): string[] {
  const dow = (new Date(date + 'T00:00:00').getDay() + 6) % 7; // 0 = Mon
  const monday = shiftDate(date, -dow);
  return DOW.map((_, i) => shiftDate(monday, i));
}

/** What one day of the week holds. `full` = full-body (Sunday opt-in). */
/** Monday of the week "Missed" marks began; planned days before it are never marked missed. */
const MISSED_FROM = '2026-09-28';

type PlanSplit = 'upper' | 'lower' | 'full' | null;
/** Program training days by index in the Mon-first week: Mon, Wed, Thu, Sun. */
const PROGRAM_DAYS = [0, 2, 3, 6];
interface PlanDay {
  split: PlanSplit;
  done: boolean; // you logged a real session that day
  rest: boolean; // scheduled off (Sat, and Sun by default)
  missed?: boolean; // a planned training day already past with nothing logged
}

/**
 * Seed the visible week's plan from the training trend. The schedule is Mon–Fri
 * training (Upper/Lower alternating off your most recent real session), Saturday
 * always rest, and Sunday rest by default (a full-body day when opted in). A day
 * you've logged shows what you actually did; a weekday you skipped stays blank
 * (no back-fill); today onward shows the plan. Rest days never shift the
 * Upper/Lower alternation, so a Friday-Upper still hands Monday a Lower.
 */
// Indexed: this loops splitOfDate over the week, and each unindexed call rescans the
// whole log per set (measured: a 700-800 ms freeze opening Workout with a year of data).
const weekPlan = withHistoryIndex(function weekPlan(state: WorkoutState, days: string[], today: string, sundayFullBody: boolean): Record<string, PlanDay> {
  // most recent real session strictly before the week → seeds the alternation
  let last: Split | null = null;
  const before = sortedDates(state).filter((d) => d < days[0]);
  for (let i = before.length - 1; i >= 0 && last == null; i--) last = splitOfDate(state, before[i], DEFAULT_CONFIG);

  // Missed marks start the week they shipped (owner's call, 2026-10-01): earlier weeks
  // are left unmarked rather than judged retroactively.
  const isMissed = (date: string): boolean => date < today && date >= MISSED_FROM;
  const plan: Record<string, PlanDay> = {};
  days.forEach((date, i) => {
    const logged = splitOfDate(state, date, DEFAULT_CONFIG); // what you actually did
    if (date >= COORDINATOR_FROM) {
      if (logged) {
        plan[date] = { split: logged === 'upper' || logged === 'lower' ? logged : 'full', done: true, rest: false };
        if (logged === 'upper' || logged === 'lower') last = logged;
        else last = last === 'upper' ? 'lower' : 'upper';
        return;
      }
      if (!PROGRAM_DAYS.includes(i)) {
        plan[date] = { split: null, done: false, rest: true };
        return;
      }
      if (date < today) {
        plan[date] = { split: null, done: false, rest: false, missed: true };
        return;
      }
      if (date === today) {
        const sug = suggestSplit(state, today, DEFAULT_CONFIG);
        if (sug.restSuggested) {
          plan[date] = { split: null, done: false, rest: true };
          return;
        }
        const dueSplit: PlanSplit = sug.due === 'upper' || sug.due === 'lower' ? sug.due : 'upper';
        plan[date] = { split: dueSplit, done: false, rest: false };
        last = dueSplit;
        return;
      }
      const next: Split = last === 'upper' ? 'lower' : 'upper';
      plan[date] = { split: next, done: false, rest: false };
      last = next;
      return;
    }
    if (inProgram(date)) {
      // Full-body program: Sun, Mon, Wed, Thu (owner, 2026-10-21). Any logged day is a session.
      if (logged) plan[date] = { split: 'full', done: true, rest: false };
      else if (!PROGRAM_DAYS.includes(i)) plan[date] = { split: null, done: false, rest: true };
      else plan[date] = { split: 'full', done: false, rest: false, missed: date < today };
      return;
    }
    if (logged) {
      plan[date] = { split: logged === 'upper' || logged === 'lower' ? logged : 'full', done: true, rest: false };
      if (logged === 'upper' || logged === 'lower') last = logged;
      return;
    }
    const isWeekday = i <= 4; // Mon–Fri
    const isFullSunday = i === 6 && sundayFullBody;
    if (!isWeekday && !isFullSunday) {
      plan[date] = { split: null, done: false, rest: true }; // Sat, and Sun by default
      return;
    }
    if (isFullSunday) {
      plan[date] = { split: 'full', done: false, rest: false, missed: isMissed(date) }; // stands outside the U/L alternation
      return;
    }
    if (date < today) {
      plan[date] = { split: null, done: false, rest: false, missed: isMissed(date) }; // a weekday you skipped
      return;
    }
    const next: Split = last === 'upper' ? 'lower' : 'upper'; // alternate off the trend
    plan[date] = { split: next, done: false, rest: false };
    last = next;
  });
  return plan;
});

/** The plan entry for a single date, consistent with the week strip's dots. */
function dayPlan(state: WorkoutState, date: string, today: string, sundayFullBody: boolean): PlanDay | undefined {
  return weekPlan(state, weekDaysFor(date), today, sundayFullBody)[date];
}

const dayNum = (d: string): number => new Date(d + 'T00:00:00').getDate();
const fmtMD = (d: string): string => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** Label for the visible week, e.g. "Jul 21 – 27" or "Jul 28 – Aug 3". */
function weekLabel(days: string[]): string {
  const a = days[0]!;
  const b = days[6]!;
  const right = a.slice(0, 7) === b.slice(0, 7) ? String(dayNum(b)) : fmtMD(b);
  return `${fmtMD(a)} – ${right}`;
}
/** Move the selected date (and thus the visible week) by whole days. */
function goToDate(date: string): void {
  wkDate.value = date;
  wkSplitTouched.value = false; // each day starts on its own plan
  wkFullIntensity.value = false;
  wkShowAll.value = false;
}

function WeekStrip({ state, today, selected, sundayFullBody }: { state: WorkoutState; today: string; selected: string; sundayFullBody: boolean }) {
  const days = weekDaysFor(selected);
  const plan = weekPlan(state, days, today, sundayFullBody);
  const onToday = days.includes(today);
  return (
    <div class="wkweek-wrap">
      <div class="wkweek-nav">
        <button class="wkweek-arrow" onClick={() => goToDate(shiftDate(selected, -7))} aria-label="Previous week">‹</button>
        <button class="wkweek-label" onClick={() => goToDate(today)} title="Jump to today">
          {weekLabel(days)}{onToday ? '' : ' · Today'}
        </button>
        <button class="wkweek-arrow" onClick={() => goToDate(shiftDate(selected, 7))} aria-label="Next week">›</button>
      </div>
      <div class="wkweek">
        {DOW.map((label, i) => {
          const date = days[i];
          const isToday = date === today;
          const isSel = date === selected;
          const { split, done, rest, missed } = plan[date];
          const cls =
            split === 'upper' ? ' up' : split === 'lower' ? ' lo' : split === 'full' ? ' full' : rest ? ' rest' : '';
          return (
            <button
              class={'wkday' + cls + (done ? ' done' : '') + (missed ? ' missed' : '') + (isSel ? ' sel' : '') + (isToday ? ' today' : '')}
              onClick={() => goToDate(date)}
              aria-pressed={isSel}
              aria-current={isToday ? 'date' : undefined}
              aria-label={`${label} ${dayNum(date)}, ${rest ? 'rest' : split === 'upper' ? 'upper' : split === 'lower' ? 'lower' : split === 'full' ? 'full body' : 'no session'}${done ? ', logged' : missed ? ', missed' : split ? ', planned' : ''}`}
            >
              <span class="wkday-l">{label}</span>
              <span class="wkday-n">{dayNum(date)}</span>
              <span class="wkday-dot" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

type Any = any;

type VM = ReturnType<typeof selectWorkoutView>;

/** Scheduled rest day. Calm state with an escape hatch to train anyway. */
function RestDay({ date, today, vm, o }: { date: string; today: string; vm: VM; o: WorkoutViewOptions }) {
  const label = date === today ? 'Today' : o.dateLabel(date);
  const dueWord = vm.suggestion.due === 'lower' ? 'Lower' : 'Upper';
  const restMsg = vm.suggestion.restSuggested && vm.suggestion.reason
    ? vm.suggestion.reason
    : 'Nothing scheduled — recovery is when the work pays off.';
  return (
    <>
      <div class="todayhd">
        <div class="todayhd-split">{vm.suggestion.restSuggested ? 'Recovery day' : 'Rest day'}</div>
        <span class="exhead-r">
          <span class="exhead-m">{label}</span>
        </span>
      </div>
      <div class="restday">
        <div class="restday-t">{vm.suggestion.restSuggested ? 'Recovery suggested' : 'Rest day'}</div>
        <div class="restday-sub">{restMsg}</div>
        <div class="restday-actions">
          <button class="restday-go" onClick={() => workoutActions.changeSplit(vm.suggestion.due)}>
            Train anyway · {dueWord} day →
          </button>
          {date >= COORDINATOR_FROM && (
            <button
              class="restday-go secondary"
              onClick={() => {
                wkFullIntensity.value = false;
                workoutActions.changeSplit('all');
              }}
            >
              Make it Full body
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/* ── options (ported from entry.ts buildOptions) ── */
function uniqueExercises(state: Any): string[] {
  const seen = new Set<string>();
  for (const sets of Object.values(state.days ?? {}) as Any[]) for (const s of sets) seen.add(s.ex);
  return [...seen];
}
// Indexed for the same reason as weekPlan: restSeconds/inferIncrement per exercise
// each rescanned the whole log.
const buildOptions = withHistoryIndex(function buildOptions(state: Any, date: string, today: string, bw: { current: number | null; goal: number | null }): WorkoutViewOptions {
  const rest: WorkoutViewOptions['restSeconds'] = {};
  const increments: Record<string, number> = {};
  for (const ex of Object.keys(state.days ?? {}).length ? uniqueExercises(state) : []) {
    rest[ex] = { warm: restSeconds(state, ex, 'warm', DEFAULT_CONFIG), top: restSeconds(state, ex, 'top', DEFAULT_CONFIG), back: restSeconds(state, ex, 'back', DEFAULT_CONFIG) };
    increments[ex] = inferIncrement(state, ex, DEFAULT_CONFIG);
  }
  const toGoal = bw.current !== null && bw.goal !== null ? Math.round((bw.goal - bw.current) * 10) / 10 : null;
  return { restSeconds: rest, increments, videoUrl: exVideo, bodyweight: { ...bw, toGoal }, dateLabel, isToday: date === today };
});

type Grade = StrengthGrade | 'new';
const GRADE_WORD: Record<Grade | 'rest' | 'missed', string> = { strong: 'Strong', moderate: 'Moderate', weak: 'Weak', new: 'New', rest: 'Rest', missed: 'Missed' };
const fmtScore = (x: number | null): string => (x === null ? '-' : x.toFixed(2));

/** A small text grade chip. The word carries the meaning; color only reinforces it. */
function GradeChip({ grade, score, note }: { grade: Grade | 'rest' | 'missed'; score?: number | null; note?: string }) {
  return (
    <span class={'effchip eff-' + grade}>
      {GRADE_WORD[grade]}
      {score != null ? ` ${score.toFixed(2)}` : ''}
      {note ? ` · ${note}` : ''}
    </span>
  );
}

/** This week's upper and lower averages, the week label, and the last eight weeks as a trend row. */
function WeekScores({ trend }: { trend: WeekScore[] }) {
  const wk = trend[trend.length - 1];
  if (!wk) return null;
  return (
    <div class="wkscore">
      <div class="wkgroup-h">This week{wk.soFar && wk.label !== 'rest' ? ' · so far' : ''}</div>
      <div class="wkscore-row">
        <span>Upper <b>{fmtScore(wk.upper)}</b></span>
        <span>Lower <b>{fmtScore(wk.lower)}</b></span>
        <GradeChip grade={wk.label} score={wk.score} />
        <span class="meta">{wk.sessions} of {wk.planned} days</span>
      </div>
      <ol class="wkscore-trend" aria-label="Last 8 weeks">
        {trend.map((w) => (
          <li title={`Week of ${fmtMD(w.monday)}`}>
            <span class="wkscore-bar" style={{ height: `${Math.round((w.score ?? 0) * 40)}px` }} />
            <span class="meta">{fmtScore(w.score)}</span>
            <span class="meta">{w.label === 'rest' ? '-' : GRADE_WORD[w.label]}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ── Progress charts (collapsed by default, below the session) ── */
function WorkoutCharts() {
  const W = wk();
  const period = progPeriod.value;
  const lifts = trackedLifts(W);
  useEffect(() => {
    if (lifts.length && !lifts.includes(progLift.value)) progLift.value = lifts[0]!;
  }, [lifts.join('|')]);
  const lift = lifts.includes(progLift.value) ? progLift.value : lifts[0] ?? '';
  const goal = bodyweightGoal(W);
  return (
    <div class="prog">
      <ProgControls />
      <Carousel keepKey="workout">
        <Chart opts={{ kind: 'line', title: 'Body growth', points: bodyweightSeries(W, period), unit: 'lb', format: (v) => v.toFixed(1), reference: goal != null ? { value: goal, label: `goal ${goal}` } : null, color: 'var(--series-1)' }} />
        {lift ? (
          <div>
            <LiftPicker lifts={lifts} />
            <Chart opts={{ kind: 'line', title: 'Strength', points: strengthSeries(W, lift, period), unit: 'lb', color: 'var(--series-2)' }} />
          </div>
        ) : null}
        <Chart opts={{ kind: 'bar', title: 'Volume · working sets', points: volumeSeries(W, period), summary: 'sum', color: 'var(--series-3)' }} />
        <Chart opts={{ kind: 'bar', title: 'Tonnage', points: tonnageSeries(W, period), unit: 'lb', summary: 'sum', color: 'var(--series-4)' }} />
      </Carousel>
    </div>
  );
}

/** The one primary action for a session: close it out (or reopen it). Full-width
 * and keyboard-accessible — a real button with an aria-label and pressed state. */
function MarkComplete({ vm }: { vm: VM }) {
  const done = vm.sessionComplete;
  return (
    <button
      class={'wk-donebtn' + (done ? ' done' : '')}
      onClick={() => workoutActions.toggleSessionDone()}
      aria-pressed={done}
      aria-label={done ? 'Workout session complete — activate to reopen' : 'Mark workout session complete'}
    >
      {done ? '✓ Session complete · tap to reopen' : 'Mark workout session complete'}
    </button>
  );
}

/* ── set rows ── */
function topCue(plan: ExercisePlan): preact.JSX.Element | null {
  if (plan.atMinimum) return <span class="rx-cue muted">at minimum load</span>;
  if (plan.bumped) return <span class="rx-cue">↑ +{plan.incr} from {plan.lastTopWeight}</span>;
  if (plan.deload) return null;
  return <span class="rx-cue muted">hold · +{plan.incr} at {plan.repHigh} reps</span>;
}
const setTypeLabel = (type: SetType): string => (type === 'warm' ? 'Warmup' : type === 'top' ? 'Top set' : type === 'back' ? 'Back-off' : 'Set');

/** Cardio reads as time + distance, not weight×reps. Falls back to weight×reps for legacy cardio sets. */
function fmtCardio(s: { mins?: Any; dist?: Any; weight?: Any; reps?: Any }): string {
  if (s.mins != null || s.dist != null) {
    const parts: string[] = [];
    if (s.mins != null && Number(s.mins) > 0) parts.push(`${s.mins} min`);
    if (s.dist != null && Number(s.dist) > 0) parts.push(`${s.dist} mi`);
    return parts.join(' · ') || '—';
  }
  return `${s.weight} × ${s.reps}`;
}

/** Cardio logging input: minutes + miles (defaults seeded from the last bout). */
function CardioInput({ exercise, prev }: { exercise: string; prev?: { mins?: Any; dist?: Any } }) {
  const id = domId(exercise);
  const mid = `m-${id}`;
  const did = `d-${id}`;
  const active = awayMode.value && exSwap(exercise) ? exSwap(exercise)! : exercise;
  return (
    <>
      <div class="rx"><span class="rx-what">Cardio · time &amp; distance</span></div>
      <div class="logrow">
        <div class="field">
          <input class="fv" key={mid} id={mid} type="number" inputmode="decimal" defaultValue={prev?.mins != null ? String(prev.mins) : '20'} aria-label="Duration (minutes)" />
          <div class="k">min</div>
        </div>
        <span class="times" aria-hidden="true">·</span>
        <div class="field">
          <input class="fv" key={did} id={did} type="number" inputmode="decimal" defaultValue={prev?.dist != null ? String(prev.dist) : ''} aria-label="Distance (miles)" />
          <div class="k">mi</div>
        </div>
        <button class="logbtn" onClick={() => workoutActions.logCardio(active, Number(host.readValue(mid)) || 0, Number(host.readValue(did)) || 0)}>
          Log
        </button>
      </div>
    </>
  );
}

/** Reps left in the tank after a working set: one optional tap. */
function RirPicker({ date, set }: { date: string; set: Any }) {
  const cur = set.rir == null ? null : Number(set.rir);
  return (
    <div class="rir" role="group" aria-label="Reps left in the tank">
      <span class="rir-q">Reps left?</span>
      {[0, 1, 2, 3, 4].map((n) => (
        <button
          type="button"
          class={'rir-b' + (cur === n ? ' on' : '')}
          aria-pressed={cur === n}
          onClick={() => workoutActions.editSet(date, String(set.id), { rir: n })}
        >
          {n === 4 ? '4+' : n}
        </button>
      ))}
    </div>
  );
}

/** Today's Norwegian 4x4 as a step-by-step timer; "a different session" opens the block entry. */
function TreadmillInput({ exercise, date }: { exercise: string; date: string }) {
  const [custom, setCustom] = useState(false);
  return custom ? (
    <CustomTreadmill exercise={exercise} date={date} onBack={() => setCustom(false)} />
  ) : (
    <TreadmillRun exercise={exercise} date={date} onCustom={() => setCustom(true)} />
  );
}

function CustomTreadmill({ exercise, date, onBack }: { exercise: string; date: string; onBack: () => void }) {
  const W = wk();
  const day = benchDay(exerciseDates(W, 'Bench Press'), date);
  const stage = jogStage(jogSessionsBefore(W, date));
  const [b, setB] = useState<TreadmillBlocks>(() => plannedBlocks(day, stage));
  const [machine, setMachine] = useState('');
  const t = totals(blocksToSegs(b), Number(currentBW()) || 120);
  const onMachine = Number(machine) || 0;
  const off = onMachine > 0 && Math.abs(onMachine - t.mins) > 0.5;
  const num = (e: Event): number => Number((e.target as HTMLInputElement).value) || 0;
  const set = <K extends keyof TreadmillBlocks>(k: K, v: TreadmillBlocks[K]): void => setB({ ...b, [k]: v });
  const pace = (k: 'warm' | 'jog' | 'walkBreak' | 'inclineWalk'): preact.JSX.Element => (
    <details class="tm-pace">
      <summary>{b[k].mph} mph · {b[k].incline}% incline</summary>
      <label><input class="fv" type="number" inputmode="decimal" value={b[k].mph} onInput={(e) => set(k, { ...b[k], mph: num(e) })} aria-label="Speed (mph)" /> mph</label>
      <label><input class="fv" type="number" inputmode="decimal" value={b[k].incline} onInput={(e) => set(k, { ...b[k], incline: num(e) })} aria-label="Incline (%)" /> % incline</label>
    </details>
  );
  const mins = (k: 'warm' | 'jog' | 'walkBreak' | 'inclineWalk', label: string): preact.JSX.Element => (
    <input class="fv" type="number" inputmode="decimal" value={b[k].mins} onInput={(e) => set(k, { ...b[k], mins: num(e) })} aria-label={label} />
  );
  return (
    <>
      <div class="rx">
        <span class="rx-what">Different session</span>
        <span class="rx-why">Enter what you actually did. Set any block to 0 if you skipped it.</span>
        <button type="button" class="setundo" onClick={onBack}>‹ Back to the 4x4 timer</button>
      </div>
      <div class="tm-blocks">
        <div class="tm-block">
          <div class="tm-h">1. Warm-up</div>
          <label>{mins('warm', 'Warm-up minutes')} min</label>
          {pace('warm')}
        </div>
        <div class="tm-block">
          <div class="tm-h">2. Jogs</div>
          <label><input class="fv" type="number" inputmode="numeric" value={b.jogs} onInput={(e) => set('jogs', Math.max(0, Math.round(num(e))))} aria-label="Number of jogs" /> jogs of</label>
          <label>{mins('jog', 'Minutes per jog')} min each</label>
          {pace('jog')}
          {b.jogs > 1 && (
            <>
              <label>with a {mins('walkBreak', 'Minutes per walk break')} min walk between each ({walkBreaks(b)} walks)</label>
              {pace('walkBreak')}
            </>
          )}
          <span class="rx-why">Jog pace: you can talk in short sentences.</span>
        </div>
        <div class="tm-block">
          <div class="tm-h">3. Incline walk</div>
          <label>{mins('inclineWalk', 'Incline walk minutes')} min</label>
          {pace('inclineWalk')}
        </div>
        <div class="tm-block">
          <label>Time on the machine's screen (optional) <input class="fv" type="number" inputmode="decimal" value={machine} onInput={(e) => setMachine((e.target as HTMLInputElement).value)} aria-label="Total minutes on the treadmill screen" /> min</label>
          {off && <span class="rx-cue">Your blocks add up to {t.mins} min but the machine says {onMachine}. Check the blocks before logging.</span>}
        </div>
      </div>
      <div class="logrow">
        <span class="rx-cue muted">{t.mins} min · {t.miles} mi · about {t.kcal} kcal</span>
        <button class="logbtn" onClick={() => workoutActions.logTreadmill(exercise, blocksToSegs(b))}>Log</button>
      </div>
    </>
  );
}

function LogInput({ exercise, type, label, set, index, cue, setNo, setTotal }: { exercise: string; type: SetType; label: string; set: { weight: number; reps: number }; index: number; cue?: preact.JSX.Element | null; setNo: number; setTotal: number }) {
  const id = domId(exercise);
  const wid = `w-${id}-${type}${index}`;
  const rid = `r-${id}-${type}${index}`;
  // Input ids stay keyed by the gym slot; the set logs under the ACTIVE exercise
  // (the dumbbell substitute in Away mode) so the sub accrues its own history.
  const active = awayMode.value && exSwap(exercise) ? exSwap(exercise)! : exercise;
  const barLb = !awayMode.value ? BAR_LB[exercise] : undefined;
  return (
    <>
      <div class="rx">
        <span class="rx-what">{label}{setTotal > 1 ? ` · set ${setNo} of ${setTotal}` : ''}</span>
        {cue}
      </div>
      <div class="logrow">
        <div class="field">
          <input class="fv" key={wid} id={wid} type="number" inputmode="decimal" defaultValue={String(set.weight)} aria-label={`${label} weight (${unitOf(active)})`} />
          <div class="k">{unitOf(active)}</div>
        </div>
        <span class="times" aria-hidden="true">×</span>
        <div class="field">
          <input class="fv" key={rid} id={rid} type="number" inputmode="numeric" defaultValue={String(set.reps)} aria-label={`${label} reps`} />
          <div class="k">reps</div>
        </div>
        <button class="logbtn" onClick={() => workoutActions.logSet(active, type, Number(host.readValue(wid)) || 0, Number(host.readValue(rid)) || 0)}>
          Log set
        </button>
      </div>
      {barLb != null && (
        <div class="rx-cue muted" style="margin-top:4px">
          Enter total weight including the {barLb} lb bar (e.g. bar + 25 lb each side = 95 lb).
        </div>
      )}
    </>
  );
}

function SetLine({ state, label, val, trailing }: { state: 'done' | 'now' | 'up'; label: string; val: string; trailing?: preact.JSX.Element | null }) {
  const mark = state === 'done' ? '✓' : state === 'now' ? '●' : '·';
  return (
    <div class={'set ' + state}>
      <span class="st" aria-hidden="true">{mark}</span>
      <span class="nm">{label}</span>
      <span class="vl">{val}</span>
      {trailing}
    </div>
  );
}

function liftRepPrs(state: WorkoutState, exercise: string, upToDate: string): Array<{ reps: number; weight: number }> {
  const best = new Map<number, number>();
  for (const d of exerciseDates(state, exercise)) {
    if (d > upToDate) continue;
    for (const s of setsOn(state, exercise, d)) {
      if (s.type === 'warm' || s.type === 'cardio') continue;
      const w = toNum(s.weight);
      const r = toNum(s.reps);
      if (w > 0 && r > 0 && w > (best.get(r) ?? 0)) best.set(r, w);
    }
  }
  return [...best.entries()]
    .sort(([a], [b]) => a - b)
    .filter(([r]) => r >= 3 && r <= 20)
    .slice(0, 3)
    .map(([reps, weight]) => ({ reps, weight }));
}

function WorkoutTelemetry({ state, date, trend }: { state: WorkoutState; date: string; trend: WeekScore[] }) {
  const bench = selectLiftTelemetry(state, 'Bench Press', date);
  const benchGoal = toNum(state.settings?.benchGoal) || 150;
  const bw = toNum(currentBW() as number, 0);
  const activeTrend = trend.some((w) => w.label !== 'rest');
  if (!bench && !activeTrend) return null;
  const curWk = trend[trend.length - 1];
  const benchPct = bench ? Math.min(100, Math.round((bench.level / benchGoal) * 100)) : 0;

  return (
    <div class="wk-tele">
      {bench && (
        <div class="panel" style="margin-top:0;padding:var(--sp-3) var(--sp-4)">
          <div class="traj-top">
            <div>
              <span class="m-label">Bench Target · Est. Max</span>
              <div class="traj-kpi" style="margin-top:2px">{bench.level}<small>/ {benchGoal} lb</small></div>
            </div>
            {bench.delta != null && (
              <span class={`traj-delta ${bench.delta > 0 ? 'up' : bench.delta < 0 ? 'down' : ''}`}>
                {bench.delta >= 0 ? '+' : ''}{bench.delta} lb · {bench.window === '4w' ? '4 wks' : 'vs prior'}
              </span>
            )}
          </div>
          <div class="m-progress" style="margin-top:var(--sp-2)">
            <div class="m-progress-fill" style={{ '--m-progress': `${benchPct}%`, background: 'var(--ok)' }} />
          </div>
          <div class="traj-foot" style="margin-top:var(--sp-2)">
            <span>{benchPct}% to goal</span>
            <span>{bw > 0 ? `${(bench.level / bw).toFixed(2)}× bodyweight` : 'Estimated 1-rep peak'}</span>
          </div>
        </div>
      )}
      {activeTrend && curWk && (
        <div class="panel" style="margin-top:0;padding:var(--sp-3) var(--sp-4)">
          <div class="traj-top">
            <div>
              <span class="m-label">8-Week Consistency</span>
              <div class="traj-kpi" style="margin-top:2px">{fmtScore(curWk.score)}<small>{curWk.sessions} of {curWk.planned} days</small></div>
            </div>
            <GradeChip grade={curWk.label} />
          </div>
          <div class="wk-bars-8" aria-label="8-week execution trend">
            {trend.map((w, i) => (
              <span
                key={w.monday}
                class={i === trend.length - 1 ? 'cur' : (w.score ?? 0) >= 0.85 ? 'hi' : ''}
                style={{ height: `${Math.max(8, Math.round((w.score ?? 0) * 100))}%` }}
                title={`${fmtMD(w.monday)}: ${fmtScore(w.score)}`}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A tappable exercise card in the list/grid. Tapping opens the full-screen detail. */
function ExerciseCardFace({ state, vm, exercise, grade }: { state: WorkoutState; vm: VM; exercise: string; grade?: Grade | null }) {
  const active = awayMode.value && exSwap(exercise) ? exSwap(exercise)! : exercise;
  const plan: Any = vm.plans[exercise] ?? null;
  const performed: Any[] = vm.performed[exercise] ?? [];
  const complete = vm.completed[exercise] === true;

  const top = performed.find((s) => s.type === 'top') ?? performed[performed.length - 1];
  const isCard = plan?.cardio || top?.type === 'cardio';
  let sv = 'new';
  let sl = '';
  if (performed.length && top) {
    sv = isCard ? fmtCardio(top) : `${top.weight} × ${top.reps}`;
    sl = complete ? 'done' : isCard ? 'logged' : `${performed.length} set${performed.length > 1 ? 's' : ''}`;
  } else if (plan && !plan.cardio) {
    sv = `${plan.top.weight} × ${plan.top.reps}`;
    sl = 'top set';
  } else if (plan?.lastDate) {
    // Cardio carries no weight×reps target (buildPlan zeroes them), so don't render "0 × 0".
    sv = isCard ? 'cardio' : `${plan.lastTopWeight} × ${plan.lastTopReps}`;
    sl = 'last';
  }
  const setCount = plan && !plan.cardio ? plan.warms.length + 1 + plan.backs.length : null;
  const showCount = !!plan && !plan.cardio && performed.length === 0;
  const swapped = awayMode.value && !!exSwap(exercise); // showing the dumbbell alternate → no barbell glyph
  const topSpec = !swapped && plan && !plan.cardio ? platesFor(exercise, plan.top.weight) : null;
  const tele = !isCard ? selectLiftTelemetry(state, active, vm.date) : null;

  return (
    <div class={'ex' + (complete ? ' done' : '')}>
      <button class="ex-top" onClick={() => workoutActions.viewExercise(exercise)}>
        {complete && (
          <svg class="ex-check" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true">
            <path d="M5 12l4 4 10-10" />
          </svg>
        )}
        <div class="excard-main">
          <div class="excard-name">
            {displayExercise(exercise)}
            {plan?.deload ? <> <span class="cue deload">deload</span></> : null}
            {!plan?.deload && plan?.recoveryLight ? <> <span class="cue rec">light · 85%</span></> : null}
            {grade ? <> <GradeChip grade={grade} /></> : null}
          </div>
          <div class="excard-meta">
            <span class="excard-v">{sv}</span>
            {showCount ? <span class="excard-tag">· {setCount} sets</span> : sl ? <span class="excard-tag">· {sl}</span> : null}
            {plan?.day ? <span class="excard-tag">· Day {plan.day} {plan.day === 'A' ? 'heavy' : 'light'}</span> : null}
            {inProgram(vm.date) && SUPERSETS[exercise] ? <span class="excard-tag">· superset</span> : null}
          </div>
        </div>
        {topSpec?.loadable ? <Barbell spec={topSpec} mini /> : null}
        {tele && tele.points.length >= 2 && (
          <div class="ex-spark">
            <div style="width:52px">
              <Sparkline
                values={tele.points.slice(-5)}
                color={tele.delta != null && tele.delta < 0 ? 'var(--danger)' : tele.delta != null && tele.delta > 0 ? 'var(--ok)' : 'var(--accent)'}
                height={18}
                fill={false}
              />
            </div>
            <span class="ex-spark-v">{tele.level} {unitOf(active)} {tele.kind === 'e1rm' ? 'est. max' : 'top'}</span>
            {tele.delta != null && (
              <span class="ex-spark-d" style={{ color: tele.delta > 0 ? 'var(--ok)' : tele.delta < 0 ? 'var(--danger)' : 'var(--ink-3)' }}>
                {tele.delta > 0 ? `+${tele.delta}` : tele.delta === 0 ? 'even' : tele.delta}
              </span>
            )}
          </div>
        )}
        <svg class="ex-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    </div>
  );
}

/** One logged set in the past-session review, with in-place edit (fix a wrong weight) + remove. */
function PastSetRow({ date, s }: { date: string; s: Any }) {
  const id = String(s.id);
  const editing = editingSet.value === id;
  const cardio = s.type === 'cardio';
  const wid = `es-w-${id}`;
  const rid = `es-r-${id}`;
  const mid = `es-m-${id}`;
  const did = `es-d-${id}`;
  if (editing) {
    const save = () => {
      if (cardio) workoutActions.editSet(date, id, { mins: Number(host.readValue(mid)) || 0, dist: Number(host.readValue(did)) || 0 });
      else workoutActions.editSet(date, id, { weight: Number(host.readValue(wid)) || 0, reps: Number(host.readValue(rid)) || 0 });
      editingSet.value = null;
    };
    return (
      <div class="set editing">
        <span class="nm">{setTypeLabel(s.type)}</span>
        {cardio ? (
          <span class="setedit-fields">
            <input key={mid} id={mid} class="fv" type="number" inputmode="decimal" defaultValue={s.mins != null ? String(s.mins) : ''} aria-label="Minutes" />
            <span class="times" aria-hidden="true">·</span>
            <input key={did} id={did} class="fv" type="number" inputmode="decimal" defaultValue={s.dist != null ? String(s.dist) : ''} aria-label="Miles" />
          </span>
        ) : (
          <span class="setedit-fields">
            <input key={wid} id={wid} class="fv" type="number" inputmode="decimal" defaultValue={String(s.weight)} aria-label={`Weight (${unitOf(String(s.ex))})`} />
            <span class="times" aria-hidden="true">×</span>
            <input key={rid} id={rid} class="fv" type="number" inputmode="numeric" defaultValue={String(s.reps)} aria-label="Reps" />
          </span>
        )}
        <button class="setundo" onClick={save}>Save</button>
        <button class="setundo" onClick={() => (editingSet.value = null)}>Cancel</button>
      </div>
    );
  }
  return (
    <SetLine
      state="done"
      label={setTypeLabel(s.type)}
      val={cardio ? fmtCardio(s) : `${s.weight} × ${s.reps}`}
      trailing={
        <span class="setrow-actions">
          <button class="setundo" onClick={() => (editingSet.value = id)}><IconPencil class="ico" />Edit</button>
          <button class="setundo" onClick={() => workoutActions.deleteSet(date, id)}>× Remove</button>
        </span>
      }
    />
  );
}

/** The full-screen logging view for one exercise, with a back link and a switcher to the others. */
function ExerciseDetail({ state, vm, o, exercise, exercises, grade = null }: { state: WorkoutState; vm: VM; o: WorkoutViewOptions; exercise: string; exercises: string[]; grade?: Grade | null }) {
  // In Away mode the sets/plan/completion live under the dumbbell substitute (the same
  // identity LogInput logs under). Every per-slot control must key off THAT name, not
  // the gym-slot prop, or it silently no-ops / edits the wrong lift.
  const active = awayMode.value && exSwap(exercise) ? exSwap(exercise)! : exercise;
  const plan: Any = vm.plans[exercise] ?? null;
  const performed: Any[] = vm.performed[exercise] ?? [];
  const complete = vm.completed[exercise] === true;
  const rest = o.restSeconds[exercise];
  const tele = !plan?.cardio ? selectLiftTelemetry(state, active, vm.date) : null;
  const prs = !plan?.cardio ? liftRepPrs(state, active, vm.date) : [];
  // Plate glyph follows the *current* set being logged (warmup vs top), not the top set.
  const setWeights: number[] =
    plan && !plan.cardio
      ? [...(plan.warms ?? []).map((w: Any) => w.weight), plan.top.weight, ...(plan.backs ?? []).map((b: Any) => b.weight)]
      : [];
  const curWeight = setWeights[performed.length] ?? plan?.top?.weight ?? 0;
  const ph = awayMode.value && exSwap(exercise) ? null : platesFor(exercise, curWeight);

  let body: preact.JSX.Element;
  const donePast = performed.filter(notPending);
  if (vm.isPast && donePast.length > 0) {
    const lastPast = donePast[donePast.length - 1]!;
    body = (
      <>
        <div class="sets">{donePast.map((s) => <PastSetRow date={vm.date} s={s} />)}</div>
        {!plan?.cardio && (
          <details style="margin-top:var(--sp-2)">
            <summary class="setundo" style="display:inline-block;cursor:pointer">+ Add another set to this date</summary>
            <div style="margin-top:var(--sp-2)">
              <LogInput
                exercise={exercise}
                type="top"
                label="Add set"
                set={{ weight: toNum(lastPast.weight) || plan?.top?.weight || 0, reps: toNum(lastPast.reps) || plan?.top?.reps || 0 }}
                index={donePast.length}
                setNo={donePast.length + 1}
                setTotal={donePast.length + 1}
              />
            </div>
          </details>
        )}
      </>
    );
  } else if (!plan) {
    // No history yet (a manually-added lift): we can't prescribe a set structure, so
    // show the sets already logged AND keep an input open so more than one set can be
    // entered — the old single fixed input hid logged sets and capped it at one.
    const last = performed[performed.length - 1];
    body = (
      <>
        {performed.length > 0 && (
          <div class="sets">
            {performed.map((s, i) => (
              <SetLine
                state="done"
                label={setTypeLabel(s.type)}
                val={s.type === 'cardio' ? fmtCardio(s) : `${s.weight} × ${s.reps}`}
                trailing={i === performed.length - 1 ? (
                  <button class="setundo" onClick={() => workoutActions.undoLastSet(active)}><IconUndo class="ico" />Undo</button>
                ) : null}
              />
            ))}
          </div>
        )}
        <div class="rx"><span class="rx-what">{performed.length ? 'Log another set' : 'First time — log your sets'}</span></div>
        <LogInput exercise={exercise} type="top" label="Set" set={{ weight: last ? last.weight : 0, reps: last ? last.reps : 0 }} index={performed.length} setNo={performed.length + 1} setTotal={performed.length + 1} />
      </>
    );
  } else if (plan.cardio) {
    body =
      performed.length === 0 ? (
        exercise === 'Treadmill' && inProgram(vm.date) ? (
          <TreadmillInput exercise={exercise} date={vm.date} />
        ) : (
          <CardioInput exercise={exercise} prev={vm.performed[exercise]?.[0]} />
        )
      ) : (
        <div class="sets">
          <SetLine
            state="done"
            label="Cardio"
            val={fmtCardio(performed[0])}
            trailing={<button class="setundo" onClick={() => workoutActions.undoLastSet(active)}><IconUndo class="ico" />Remove and re-enter</button>}
          />
        </div>
      );
  } else {
    const rows: Array<[SetType, string, { weight: number; reps: number }]> = [
      ...plan.warms.map((w: Any): [SetType, string, { weight: number; reps: number }] => ['warm', 'Warmup', w]),
      ['top', 'Top set', plan.top],
      ...plan.backs.map((bk: Any): [SetType, string, { weight: number; reps: number }] => ['back', 'Back-off', bk]),
    ];
    const next = performed.length;
    const cur = rows[next];
    body = (
      <>
        {cur ? (
          <LogInput exercise={exercise} type={cur[0]} label={cur[1]} set={cur[2]} index={next} cue={cur[0] === 'top' ? topCue(plan) : cur[0] === 'warm' && plan.warmWhy?.[next] ? <span class="rx-cue muted">{plan.warmWhy[next]}</span> : null} setNo={next + 1} setTotal={rows.length} />
        ) : (
          <div class="rx"><span class="rx-what all-done">✓ All sets logged</span></div>
        )}
        <div class="sets">
          {rows.map(([, label, set], i) => {
            const state = i < next ? 'done' : i === next ? 'now' : 'up';
            const val = state === 'done' && performed[i] ? `${performed[i].weight} × ${performed[i].reps}` : `${set.weight} × ${set.reps}`;
            const undo =
              state === 'done' && i === next - 1 ? (
                <button class="setundo" onClick={() => workoutActions.undoLastSet(active)}>
                  <IconUndo class="ico" />Undo
                </button>
              ) : null;
            const done = state === 'done' ? performed[i] : null;
            const rir =
              done && done.type !== 'warm' && !vm.isPast && inProgram(vm.date) ? <RirPicker date={vm.date} set={done} /> : null;
            return (
              <>
                <SetLine state={state} label={label} val={val} trailing={undo} />
                {rir}
              </>
            );
          })}
        </div>
      </>
    );
  }

  const idx = exercises.indexOf(exercise);
  const next = idx >= 0 && idx < exercises.length - 1 ? exercises[idx + 1] : null;
  return (
    <div class="exdetail" key={exercise}>
      <div class="exdetail-top">
        {next ? (
          <button class="exnext" onClick={() => (activeExercise.value = next)}>
            Next · {displayExercise(next)} ›
          </button>
        ) : (
          <button class="exnext" onClick={() => window.history.back()}>
            Done ✓
          </button>
        )}
      </div>
      <div class="exdetail-body">
        <h2 class="exdetail-name">
          {displayExercise(exercise)}
          {plan?.deload ? <> <span class="cue deload">deload</span></> : null}
          {awayMode.value && exSwap(exercise) ? <span class="exswap-tag">away</span> : null}
          {grade ? <> <GradeChip grade={grade} /></> : null}
        </h2>
        {plan?.why && !vm.isPast ? <p class="rx-why">{plan.why}</p> : null}
        {inProgram(vm.date) && CUES[exercise] ? <p class="rx-why">{CUES[exercise]}</p> : null}
        {inProgram(vm.date) && SUPERSETS[exercise] ? (
          <p class="rx-why">Superset with {displayExercise(SUPERSETS[exercise]!)}: one set of each back to back, then rest 60 to 90 seconds.</p>
        ) : null}
        {ph && <PlateBar spec={ph} />}
        {body}
        <FormAndProgressionGuide exercise={active} plan={plan} />
        {tele && (
          <div class="panel" style="margin:var(--sp-2) 0 var(--sp-3);padding:var(--sp-3) var(--sp-4)">
            <div class="traj-top" style="align-items:baseline">
              <span class="m-label">{tele.kind === 'e1rm' ? 'Estimated 1-Rep Max' : 'Top Working Weight'}</span>
              <span class="m-num" style="font-size:var(--fs-2);font-weight:600">
                {tele.level} {unitOf(active)}
                {tele.delta != null && (
                  <span class={`traj-delta ${tele.delta > 0 ? 'up' : tele.delta < 0 ? 'down' : ''}`} style="margin-left:6px">
                    {tele.delta >= 0 ? '+' : ''}{tele.delta} {unitOf(active)} · {tele.window === '4w' ? '4 wks' : 'vs prior'}
                  </span>
                )}
              </span>
            </div>
            <p class="tele-sub">
              {tele.kind === 'e1rm'
                ? 'Estimated single-repetition maximum calculated from your recent heavy working sets.'
                : 'Heaviest working load lifted per session across your recent workouts.'}
            </p>
            {tele.points.length >= 2 && <div style="margin-top:var(--sp-2)"><Sparkline values={tele.points} color="var(--accent)" height={44} /></div>}
            {prs.length > 0 && (
              <div class="pr-strip">
                {prs.map((pr) => (
                  <div class="pr-cell" key={pr.reps}>
                    <span class="m-label">Best · {pr.reps} reps</span>
                    <div class="v">{pr.weight} {unitOf(active)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div class="more">
        <a href={o.videoUrl(exercise)} target="_blank" rel="noopener">▶ How&nbsp;to</a>
        {plan && !plan.cardio && (
          <>
            <button type="button" onClick={() => workoutActions.toggleDeload(active)}>{plan.deload ? '✓ Rebuilding' : 'Feel weak'}</button>
            <button type="button" onClick={() => workoutActions.editIncrement(active)}>Stack&nbsp;step · {o.increments[active] ?? plan.incr} {unitOf(active)}</button>
            {rest && <span class="more-rest">rest {rest.warm}/{rest.top}/{rest.back}s</span>}
          </>
        )}
        <button type="button" class="more-done" onClick={() => workoutActions.toggleExerciseDone(active)}>{complete ? 'Reopen' : 'Mark done'}</button>
        </div>
      </div>
    </div>
  );
}

export function WorkoutView() {
  useEffect(() => {
    if (!wkLoaded.value) void loadWorkout();
  }, []);
  dataRev.value;
  if (!wkLoaded.value) return <div class="empty">Loading…</div>;
  const W = wk();
  const today = dstr();
  const date = wkDate.value ?? today;
  // Away (home) mode: each machine slot is driven by its dumbbell substitute —
  // own plan, own history, own completion — while list position/split/order stay
  // keyed by the gym lift. Threaded into every view below.
  const away = awayMode.value ? { swap: DATA.exSwap, start: DATA.awayStart } : undefined;
  // Follow the week strip's projected plan so the day you tap loads the split its
  // dot shows. A scheduled rest day (Sat, and Sun by default) shows a rest state
  // instead of a workout — unless you've overridden the split to train anyway.
  const sundayFullBody = !!W.settings.sundayFullBody;
  const dp = dayPlan(W, date, today, sundayFullBody);
  const isRest = !!dp?.rest && !dp?.done && !wkSplitTouched.value;
  const planSplit = dp?.split ?? null;
  const viewSplit = wkSplitTouched.value ? wkSplit.value : planSplit === 'full' ? 'all' : planSplit ?? undefined;
  const coordOverrides = {
    deload: wkDeload.value,
    split: viewSplit,
    timeBudget: wkTimeBudget.value,
    fullIntensity: wkFullIntensity.value,
    away,
  };
  const vm = selectWorkoutView(W, date, today, coordOverrides, DEFAULT_CONFIG);
  const o = buildOptions(W, date, today, { current: currentBW() as number | null, goal: +W.settings.bwGoal || null });
  const showAll = wkShowAll.value;
  // "Show all" reveals the OTHER split (e.g. an upper day shows the lower lifts) in
  // its own labeled group below today's — never mixed in.
  const otherSplit: Split | null = vm.split === 'upper' ? 'lower' : vm.split === 'lower' ? 'upper' : null;
  const otherAll = otherSplit ? selectWorkoutView(W, date, today, { ...coordOverrides, split: otherSplit, timeBudget: null }, DEFAULT_CONFIG) : null;
  // A mixed day: lifts from the other split were logged on this date, so that group is
  // part of the session. Show it (with its grades) without needing "Show all".
  const otherDone = !!otherAll && otherAll.exercises.some((ex) => !vm.exercises.includes(ex) && (otherAll.performed[ex] ?? []).length > 0);
  const otherVm = (showAll || otherDone) ? otherAll : null;
  const done = vm.exercises.filter((e) => vm.completed[e]).length;
  const status = vm.sessionComplete ? '✓ complete' : `${done} / ${vm.exercises.length} logged`;
  const splitLabel = vm.split === 'upper' ? 'Upper' : vm.split === 'lower' ? 'Lower' : vm.split === 'all' ? 'Full body' : 'Session';
  const progOpen = wkProgOpen.value;
  // Today: the average of the lifts attempted so far; any other day: the whole session.
  const isToday = date === today;
  const trimmedSlots = vm.trimmed.length > 0 ? new Set(vm.trimmed.map(canonicalSlot)) : undefined;
  const day = dayScore(W, date, { trimmedSlots }, DEFAULT_CONFIG, isToday);
  // Per-exercise grades for the day's split. Before a lift is started today its
  // skip is not final, so it only shows a grade once logged (or on a past day).
  const daySlots = new Map((day?.exercises ?? []).map((e) => [e.slot, e.score]));
  const gradeFor = (ex: string, view: typeof vm = vm): Grade | null => {
    const slot = canonicalSlot(ex);
    if (!daySlots.has(slot) || (!view.isPast && (view.performed[ex] ?? []).length === 0)) return null;
    const sc = daySlots.get(slot)!;
    return sc === null ? 'new' : gradeOf(sc);
  };
  const trend = weekTrend(W, date < today ? date : today);

  // Master–detail: an active exercise takes over the whole screen. Resolve it in
  // its own split's view so it opens whether it's in today's split or the other one.
  const active = activeExercise.value;
  if (active) {
    const sp = exerciseSplit(W, active, DEFAULT_CONFIG);
    const dv = selectWorkoutView(
      W,
      date,
      today,
      { ...coordOverrides, split: sp === 'upper' || sp === 'lower' ? sp : 'all' },
      DEFAULT_CONFIG,
    );
    if (dv.exercises.includes(active)) {
      return <ExerciseDetail state={W} vm={dv} o={o} exercise={active} exercises={dv.exercises} grade={gradeFor(active, dv)} />;
    }
  }
  return (
    <>
      <PageHead title="Workout" />
      <WeekStrip state={W} today={today} selected={date} sundayFullBody={sundayFullBody} />
      <WorkoutTelemetry state={W} date={date < today ? date : today} trend={trend} />
      <ProgressionPrimer />

      {isRest ? (
        <RestDay date={date} today={today} vm={vm} o={o} />
      ) : (
        <>
          <div class="todayhd">
            <div class="todayhd-split">{vm.isPast ? o.dateLabel(vm.date) : `${splitLabel} day`}</div>
            <span class="exhead-r">
              {day && (!isToday || day.exercises.length > 0) ? (
                <GradeChip grade={day.label} note={isToday ? 'so far' : undefined} />
              ) : dp?.missed ? <GradeChip grade="missed" /> : null}
              <span class="exhead-m">{status}</span>
              <button
                class={'ex-opts' + (awayMode.value ? ' on' : '')}
                onClick={() => (awayMode.value = !awayMode.value)}
                aria-pressed={awayMode.value}
                title="Away from Life Time — show dumbbell alternates"
              >
                {awayMode.value ? 'Away' : 'Gym'}
              </button>
            </span>
          </div>
          {!vm.isPast && date >= COORDINATOR_FROM && (
            <div class="panel wk-coord" aria-label="Session coordinator">
              <div class="wk-coord-row">
                <div class="wk-coord-pills" role="group" aria-label="Session split">
                  {([
                    ['upper', 'Upper'],
                    ['lower', 'Lower'],
                    ['all', 'Full body'],
                  ] as const).map(([key, lbl]) => (
                    <button
                      type="button"
                      key={key}
                      class={'wk-pill' + (vm.split === key ? ' on' : '')}
                      aria-pressed={vm.split === key}
                      onClick={() => workoutActions.changeSplit(key)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div class="wk-coord-pills" role="group" aria-label="Time budget">
                  {([
                    [null, 'Open'],
                    [60, '60m'],
                    [45, '45m'],
                    [30, '30m'],
                  ] as const).map(([mins, lbl]) => (
                    <button
                      type="button"
                      key={lbl}
                      class={'wk-pill' + (wkTimeBudget.value === mins ? ' on' : '')}
                      aria-pressed={wkTimeBudget.value === mins}
                      onClick={() => (wkTimeBudget.value = mins)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div class="wk-coord-meta">
                <span>
                  {vm.suggestion.reason ?? 'Balanced double progression.'}
                </span>
                <span class="m-num" style="white-space:nowrap">
                  ~{vm.estimate.minutes} min · {vm.estimate.workingSets} sets
                </span>
              </div>
              {vm.recoveryWarning && (
                <div class={'wk-rec-warn' + (wkFullIntensity.value ? ' override' : '')}>
                  <span>{vm.recoveryWarning}</span>
                  <button
                    type="button"
                    class="wk-rec-btn"
                    aria-pressed={wkFullIntensity.value}
                    onClick={() => (wkFullIntensity.value = !wkFullIntensity.value)}
                  >
                    {wkFullIntensity.value ? 'Use light recovery' : 'Override to full intensity'}
                  </button>
                </div>
              )}
            </div>
          )}
          {vm.isPast && vm.exercises.length === 0 && (
            <div class="placeholder">{dp?.missed ? `Missed: a planned session on ${o.dateLabel(vm.date)}, nothing logged. It counts as 0 in the week.` : `No workout logged on ${o.dateLabel(vm.date)}.`}</div>
          )}
          {inProgram(date) && vm.split === 'all' ? (
            (['Home', 'Life Time'] as const).map((loc) => {
              const list = vm.exercises.filter((ex) => (LOCATION[ex] ?? 'Life Time') === loc);
              if (list.length === 0) return null;
              return (
                <>
                  <div class="wkgroup-h">{loc === 'Home' ? 'Home gym' : 'Life Time · any order, Lat Pulldown and Leg Press first if free, Treadmill last'}</div>
                  <div class="exgrid">
                    {list.map((ex) => <ExerciseCardFace state={W} vm={vm} exercise={ex} grade={gradeFor(ex)} />)}
                  </div>
                </>
              );
            })
          ) : (
            <div class="exgrid">
              {vm.exercises.map((ex) => (
                <ExerciseCardFace state={W} vm={vm} exercise={ex} grade={gradeFor(ex)} />
              ))}
            </div>
          )}
          {vm.trimmed.length > 0 && (
            <details class="wk-trimmed">
              <summary>
                Skipped to fit {vm.timeBudget} min ({vm.trimmed.length}) · Show trimmed lifts
              </summary>
              <div class="wk-trimmed-list">
                {vm.trimmed.map((ex) => (
                  <button type="button" key={ex} class="setundo" onClick={() => workoutActions.viewExercise(ex)}>
                    {displayExercise(ex)}
                  </button>
                ))}
                <button type="button" class="setundo" onClick={() => (wkTimeBudget.value = null)}>
                  Restore full workout
                </button>
              </div>
            </details>
          )}
          {/* On a mixed day the other split's group is part of the session and always shown. */}
          {!vm.isPast && otherSplit && !otherDone && (
            <button class="wk-showall" aria-expanded={showAll} onClick={() => (wkShowAll.value = !showAll)}>
              {showAll ? `Hide ${otherSplit} day` : `Show all · + ${otherSplit} day`}
            </button>
          )}
          {otherVm && otherVm.exercises.length > 0 && (
            <>
              <div class="wkgroup-h">{otherSplit === 'lower' ? 'Lower body' : 'Upper body'} · {otherDone ? 'also done today' : 'not today'}</div>
              <div class="exgrid">
                {/* A 'both'/cardio (or 'other') lift qualifies for both splits — it's
                    already in today's grid, so exclude it here to avoid a double card. */}
                {otherVm.exercises.filter((ex) => !vm.exercises.includes(ex)).map((ex) => (
                  <ExerciseCardFace state={W} vm={otherVm} exercise={ex} grade={gradeFor(ex, otherVm)} />
                ))}
              </div>
            </>
          )}
        </>
      )}

      {trend.some((w) => w.label !== 'rest') && <WeekScores trend={trend} />}

      <button class={'wk-progtoggle' + (progOpen ? ' on' : '')} aria-expanded={progOpen} onClick={() => (wkProgOpen.value = !progOpen)}>
        {progOpen ? '▾' : '▸'} Progress
      </button>
      {progOpen && <WorkoutCharts />}

      {/* The finish action is pinned to the bottom of the viewport in the thumb
          zone, so it's reachable without scrolling past every card, yet never
          adjacent to "Show all" (which stays inline) — no fat-finger mis-tap. */}
      {!isRest && vm.exercises.length > 0 && (
        <div class="wk-finish">
          <div class="wk-finish-in">
            <MarkComplete vm={vm} />
          </div>
        </div>
      )}
    </>
  );
}
