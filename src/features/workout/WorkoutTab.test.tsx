/**
 * WorkoutView component test. Replaces the workout coverage that lived in the
 * deleted string-renderer suite. Asserts the one-screen render (week strip +
 * today's exercise cards), the collapsed→expanded card toggle, and that each
 * interactive control is wired to the matching workoutActions method: logSet
 * (inputs read by id), toggleExercise, and toggleSessionDone (the one primary
 * "Mark session complete" action).
 *
 * Unlike Data/Meal, WorkoutView derives its exercise list from *logged* sets
 * (allExercises() reads state.days), and in the isolated test env wk() starts
 * empty — so each test seeds one past-dated set and forces split='all' to make
 * a card render (which also bypasses the rest-day schedule).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { WorkoutView } from '@/features/workout/WorkoutTab';
import tpl from '@/core/data/defaultWorkout.json';
import { wk, workoutActions } from '@/ui/actions';
import { dstr } from '@/app/bootstrap';
import { wkLoaded, wkDate, wkSplit, wkSplitTouched, wkTimeBudget, wkFullIntensity, wkDeload, wkShowAll, activeExercise, awayMode } from '@/ui/store';

beforeEach(() => {
  // The view shows "Loading…" and kicks off a real async loadWorkout() in an
  // effect until this is true. Pre-seed it.
  wkLoaded.value = true;
  // Seed one lift on a past date so it surfaces as today's card; split='all'
  // bypasses the upper/lower filter so the seed always shows.
  const W = wk() as any;
  W.days['2020-01-01'] = [
    { id: 's1', ex: 'Tricep Pushdown (Rope)', muscle: 'triceps', group: 'legs', type: 'top', weight: 200, reps: 8 },
  ];
  W.bw['2026-08-01'] = '150';
  wkSplit.value = 'all';
  wkSplitTouched.value = true;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  wkLoaded.value = false;
  wkDate.value = null;
  wkSplit.value = 'all';
  wkSplitTouched.value = false;
  wkTimeBudget.value = null;
  wkFullIntensity.value = false;
  wkDeload.value = {};
  activeExercise.value = null;
  awayMode.value = false;
  wkShowAll.value = false;
  const W = wk() as any;
  W.days = {};
  W.bw = {};
  W.done = {};
});

describe('WorkoutView', () => {
  it('renders the workout screen: week strip + today header + the seeded exercise card', () => {
    const { container } = render(<WorkoutView />);
    expect(container.querySelector('.wkweek')).toBeTruthy(); // your-week strip
    expect(container.querySelector('.todayhd-split')).toBeTruthy(); // today's split header (the lead)
    const names = [...container.querySelectorAll('.excard-name')].map((e) => e.textContent);
    expect(names.some((n) => n?.includes('Tricep Pushdown (Rope)'))).toBe(true);
  });

  it('shows the list of cards, not the log inputs, until an exercise is opened', () => {
    const { queryByText, container } = render(<WorkoutView />);
    // the grid: a card face shows, no Log set / no weight input
    expect(queryByText('Log set')).toBeNull();
    expect(container.querySelector('#w-tricep-pushdown-rope-top0')).toBeNull();

    cleanup();
    activeExercise.value = 'Tricep Pushdown (Rope)'; // open the full-screen detail
    const r = render(<WorkoutView />);
    expect(r.queryByText('Log set')).toBeTruthy();
    // The first input is the current set: a warm-up under the full-body program, else the top set.
    expect(r.container.querySelector('[id^="w-tricep-pushdown-rope-"]')).toBeTruthy();
    expect(r.container.querySelector('[id^="r-tricep-pushdown-rope-"]')).toBeTruthy();
  });

  it('reads the weight/reps inputs by id and passes them to workoutActions.logSet', () => {
    const logSpy = vi.spyOn(workoutActions, 'logSet').mockImplementation(() => {});
    activeExercise.value = 'Tricep Pushdown (Rope)';
    const { getByText, container } = render(<WorkoutView />);
    const w = container.querySelector('[id^="w-tricep-pushdown-rope-"]') as HTMLInputElement;
    const type = w.id.includes('-warm') ? 'warm' : 'top';
    w.value = '185';
    (container.querySelector('[id^="r-tricep-pushdown-rope-"]') as HTMLInputElement).value = '10';
    fireEvent.click(getByText('Log set'));
    expect(logSpy).toHaveBeenCalledWith('Tricep Pushdown (Rope)', type, 185, 10);
  });

  it('fires toggleSessionDone when the Mark-session-complete button is tapped', () => {
    const spy = vi.spyOn(workoutActions, 'toggleSessionDone').mockImplementation(() => {});
    const { getByText } = render(<WorkoutView />);
    fireEvent.click(getByText('Mark workout session complete'));
    expect(spy).toHaveBeenCalledOnce();
  });

  it('in Away mode logSet records under the substitute name (not the machine) and auto-completes at its seeded set count', () => {
    awayMode.value = true;
    const today = dstr();
    wkDate.value = today; // a non-past date: completion needs the full prescribed plan
    const W = wk() as any;
    // Leg Press → Goblet Squat. WorkoutTab passes the ACTIVE (sub) name; simulate that.
    workoutActions.logSet('Goblet Squat', 'top', 30, 10);
    const day = (W.days[today] ?? []) as any[];
    expect(day.some((s) => s.ex === 'Goblet Squat')).toBe(true); // logged under the sub
    expect(day.some((s) => s.ex === 'Leg Press')).toBe(false); // machine lift untouched
    // muscle seeded from the approved start map (no prior sub history to read it from)
    expect(day.find((s) => s.ex === 'Goblet Squat')?.muscle).toBe('quads');
    // seeded plan is a full 4-set session (top + 3 back-offs) → one set is NOT complete yet
    expect(((W.done ?? {})[today] ?? []).includes('Goblet Squat')).toBe(false);
    // log the three back-offs → the seeded set count is met and the sub auto-completes
    workoutActions.logSet('Goblet Squat', 'back', 30, 10);
    workoutActions.logSet('Goblet Squat', 'back', 30, 10);
    workoutActions.logSet('Goblet Squat', 'back', 30, 10);
    expect(((W.done ?? {})[today] ?? []).includes('Goblet Squat')).toBe(true);
  });

  it('tapping an exercise card opens its full-screen detail', () => {
    const { container } = render(<WorkoutView />);
    expect(activeExercise.value).toBeNull();
    fireEvent.click(container.querySelector('.ex-top')!);
    expect(activeExercise.value).toBe('Tricep Pushdown (Rope)');
    // re-render reflects the detail (the switcher + log inputs)
    cleanup();
    const r = render(<WorkoutView />);
    expect(r.container.querySelector('.exdetail')).toBeTruthy();
    expect(r.getByText('Log set')).toBeTruthy();
  });

  it('on a mixed day the other split shows on its own, and its lifts carry grades too', () => {
    // A lower day where an upper lift was also logged. Before this fix only today's
    // split got per-exercise grades, so the upper lifts of a mixed day had none.
    // Today, not a past day: a past day already lists every logged lift in one grid.
    const today = dstr();
    const W = wk() as any;
    W.days[today] = [
      { id: 't1', ex: 'Leg Press', muscle: 'quads', group: 'legs', type: 'top', weight: 210, reps: 8 },
      { id: 't2', ex: 'Bench Press', muscle: 'chest', group: 'push', type: 'top', weight: 100, reps: 5 },
    ];
    wkDate.value = today;
    wkSplit.value = 'lower';
    const { container } = render(<WorkoutView />);
    const heads = [...container.querySelectorAll('.wkgroup-h')].map((e) => e.textContent ?? '');
    expect(heads.some((h) => h.includes('Upper body') && h.includes('also done today'))).toBe(true);
    const bench = [...container.querySelectorAll('.excard-name')].find((c) => c.textContent?.includes('Bench Press'));
    expect(bench).toBeTruthy();
    expect(bench!.querySelector('.effchip')).toBeTruthy(); // 'New' on a first session
  });

  it('labels a planned weekday that passed with nothing logged as Missed, from the week of Sep 28, 2026 on', () => {
    // Tue 2026-09-29 is a past weekday with nothing logged (the seed logs 2020-01-01 only).
    wkSplitTouched.value = false;
    wkDate.value = '2026-09-29';
    const { container } = render(<WorkoutView />);
    expect(container.querySelector('.todayhd .effchip')?.textContent).toBe('Missed');
    expect(container.querySelector('.placeholder')?.textContent).toContain('Missed');
    const strip = [...container.querySelectorAll('.wkday')].map((b) => b.getAttribute('aria-label') ?? '');
    expect(strip.some((l) => l.startsWith('Tue 29') && l.includes('missed'))).toBe(true);
    // The week before (Tue 2026-09-22) predates the Missed marks, so it is left unmarked.
    cleanup();
    wkDate.value = '2026-09-22';
    const r = render(<WorkoutView />);
    expect(r.container.querySelector('.todayhd .effchip')).toBeNull();
    expect(r.container.querySelectorAll('.wkday.missed').length).toBe(0);
  });

  it("today: attempted lifts carry a badge on the card and their page, unstarted ones none, and the top shows the session so far", () => {
    // The owner's real early history, then today: a partly done upper session (two lifts started).
    const W = wk() as any;
    Object.assign(W.days, JSON.parse(JSON.stringify((tpl as any).days)));
    const today = dstr();
    const src = (tpl as any).days['2026-07-17'] as any[];
    const started = [...new Set(src.map((x) => x.ex))].slice(0, 2) as string[];
    W.days[today] = src.filter((x) => started.includes(x.ex)).map((x, i) => ({ ...x, id: 'td' + i }));
    wkDate.value = today;
    wkSplitTouched.value = false;
    const { container } = render(<WorkoutView />);
    // The top of the page: the average of what's been attempted, marked "so far".
    expect(container.querySelector('.todayhd .effchip')?.textContent).toContain('so far');
    const card = (name: string) => [...container.querySelectorAll('.excard-name')].find((e) => e.textContent?.includes(name));
    for (const ex of started) expect(card(ex)?.querySelector('.effchip')).toBeTruthy();
    const unstarted = [...container.querySelectorAll('.excard-name')].filter((e) => !started.some((ex) => e.textContent?.includes(ex)) && !e.textContent?.includes('Treadmill'));
    expect(unstarted.length).toBeGreaterThan(0);
    for (const e of unstarted) expect(e.querySelector('.effchip')).toBeNull();
    // The exercise's own page shows the same badge.
    cleanup();
    activeExercise.value = started[0]!;
    const r = render(<WorkoutView />);
    expect(r.container.querySelector('.exdetail-name .effchip')).toBeTruthy();
  });
});


describe('Treadmill 4x4 timer', () => {
  const seedTreadmill = () => {
    const W = wk() as any;
    W.days['2020-01-01'].push({ id: 't1', ex: 'Treadmill', muscle: 'cardio', group: 'cardio', type: 'cardio', weight: 0, reps: 0, mins: 30, dist: 1 });
    activeExercise.value = 'Treadmill';
  };
  const logBtn = (c: Element) => [...c.querySelectorAll('button')].find((b) => b.textContent === 'Log treadmill')!;

  it('Day A is an easy day that opens on the warm-up; ending without the timer logs what you tap', () => {
    seedTreadmill();
    const spy = vi.spyOn(workoutActions, 'logTreadmill').mockImplementation(() => {});
    const { container, getByLabelText, getByText } = render(<WorkoutView />);
    expect(container.textContent).toContain('4x4 · Easy day, stage 1 blocks');
    expect(container.querySelector('.tmr-what')!.textContent).toBe('WALK');
    expect(container.querySelector('.tmr-left')!.textContent).toContain('5:00');
    expect(container.querySelector('.tmr-clock')!.textContent).toBe('0:00 / 26:00');
    fireEvent.click(getByText('End session and log'));
    fireEvent.click(getByText('2'));
    fireEvent.input(getByLabelText('Average heart rate'), { target: { value: '128' } });
    fireEvent.click(logBtn(container));
    expect(spy.mock.calls[0]![2]).toEqual({ kind: 'easy', stage: 0, blocks: 2, of: 3, avgHr: 128 });
    expect(spy.mock.calls[0]![1].filter((g: any) => g.kind === 'jog')).toHaveLength(4);
  });

  it('Day B is the hard 4x4 at one incline; the treadmill clock jumps to the same spot', () => {
    seedTreadmill();
    (wk() as any).days['2026-10-21'] = [{ id: 'b1', ex: 'Bench Press', muscle: 'chest', group: 'upper', type: 'top', weight: 120, reps: 5 }];
    const { container, getByLabelText, getByText } = render(<WorkoutView />);
    expect(container.textContent).toContain('4x4 · Hard day, stage 1');
    expect(container.textContent).toContain('hold 159 to 178 bpm');
    expect(container.querySelector('.tmr-clock')!.textContent).toBe('0:00 / 38:00');
    fireEvent.input(getByLabelText('Time on the treadmill screen'), { target: { value: '12:30' } });
    fireEvent.click(getByText('Match it'));
    expect(container.querySelector('.tmr-where')!.textContent).toBe('Block 1 of 4 · minute 3 of 4');
    expect(container.querySelector('.tmr-what')!.textContent).toBe('JOG');
    expect(container.querySelector('.tmr-set')!.textContent).toBe('4.5 mph · 4%');
    expect(container.querySelector('.tmr-left')!.textContent).toContain('0:30');
    expect(container.querySelector('.tmr-next')!.textContent).toContain('→ 3.5 mph · incline stays 4%');
    expect(container.querySelectorAll('.tmr-pip')).toHaveLength(4);
  });

  it('runs on the wall clock: Start, a minute passes, the countdown moves', () => {
    vi.useFakeTimers();
    try {
      seedTreadmill();
      const { container, getByText } = render(<WorkoutView />);
      fireEvent.click(getByText('Start'));
      act(() => { vi.advanceTimersByTime(61_000); });
      expect(container.querySelector('.tmr-left')!.textContent).toContain('3:59');
      expect(getByText('Pause')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Treadmill input', () => {
  it('pre-fills the three blocks, warns when the machine time disagrees, and logs the blocks as segments', () => {
    const W = wk() as any;
    W.days['2020-01-01'].push({ id: 't1', ex: 'Treadmill', muscle: 'cardio', group: 'cardio', type: 'cardio', weight: 0, reps: 0, mins: 30, dist: 1 });
    activeExercise.value = 'Treadmill';
    const spy = vi.spyOn(workoutActions, 'logTreadmill').mockImplementation(() => {});
    const { container, getByLabelText, getByText } = render(<WorkoutView />);
    fireEvent.click(getByText('Did something else? Log a different session'));
    expect([...container.querySelectorAll('.tm-h')].map((e) => e.textContent)).toEqual(['1. Warm-up', '2. Jogs', '3. Incline walk']);
    expect(container.textContent).toContain('(5 walks)');
    expect(container.textContent).toContain('16 min');
    fireEvent.input(getByLabelText('Total minutes on the treadmill screen'), { target: { value: '30' } });
    expect(container.textContent).toContain('machine says 30');
    fireEvent.input(getByLabelText('Incline walk minutes'), { target: { value: '1.5' } });
    expect(container.textContent).toContain('17.5 min');
    fireEvent.click([...container.querySelectorAll('.logbtn')].find((b) => b.textContent === 'Log')!);
    const segs = spy.mock.calls[0]![1];
    expect(segs.map((g) => [g.kind, g.mins, g.times ?? 1])).toEqual([['walk', 5, 1], ['jog', 1, 6], ['walk', 1, 5], ['walk', 1.5, 1]]);
  });
});

describe('Logged treadmill', () => {
  it("can be removed and re-entered on today's screen", () => {
    const W = wk() as any;
    W.days['2020-01-01'].push({ id: 't0', ex: 'Treadmill', muscle: 'cardio', group: 'cardio', type: 'cardio', weight: 0, reps: 0, mins: 30, dist: 1 });
    const today = dstr();
    wkDate.value = today;
    W.days[today] = [{ id: 't1', ex: 'Treadmill', muscle: 'cardio', group: 'cardio', type: 'cardio', weight: 0, reps: 0, mins: 31, dist: 1.83 }];
    activeExercise.value = 'Treadmill';
    const spy = vi.spyOn(workoutActions, 'undoLastSet').mockImplementation(() => {});
    const { getByText } = render(<WorkoutView />);
    fireEvent.click(getByText('Remove and re-enter'));
    expect(spy).toHaveBeenCalledWith('Treadmill');
  });

  it('shows approachable telemetry, progression guides, visual technique schematics, and rep records', () => {
    const W = wk() as any;
    W.days['2026-12-14'] = [{ id: 'b1', ex: 'Bench Press', muscle: 'chest', group: 'upper', type: 'top', weight: 105, reps: 8 }];
    W.days['2026-12-16'] = [{ id: 'b2', ex: 'Bench Press', muscle: 'chest', group: 'upper', type: 'top', weight: 125, reps: 6 }];
    W.settings = { benchGoal: 150 };
    wkDate.value = '2026-12-18';
    const { container, getByText } = render(<WorkoutView />);
    expect(getByText('Bench Target · Est. Max')).toBeTruthy();
    expect(getByText('8-Week Consistency')).toBeTruthy();
    expect(getByText('How progression & technique work day to day')).toBeTruthy();
    expect(container.querySelectorAll('.ex-spark').length).toBeGreaterThanOrEqual(1);

    cleanup();
    activeExercise.value = 'Bench Press';
    const d = render(<WorkoutView />);
    expect(d.getByText('Estimated 1-Rep Max')).toBeTruthy();
    expect(d.getByText('Best · 6 reps')).toBeTruthy();
    expect(d.getByText('How to Perform Correctly')).toBeTruthy();
    expect(d.container.querySelector('.ex-diagram')).toBeTruthy();
    expect(d.container.querySelector('.rep-ladder')).toBeTruthy();
  });

  it('shows Session coordinator split/time controls, <48h warning, and heavy override toggle', () => {
    const W = wk() as any;
    W.days['2026-12-14'] = [{ id: 'u1', ex: 'Bench Press', muscle: 'chest', group: 'upper', type: 'top', weight: 125, reps: 6 }];
    W.days['2026-12-15'] = [
      { id: 'l1', ex: 'Leg Press', muscle: 'quads', group: 'lower', type: 'top', weight: 120, reps: 8 },
      { id: 'l2', ex: 'Leg Extension', muscle: 'quads', group: 'lower', type: 'top', weight: 145, reps: 8 },
    ];
    wkDate.value = '2026-12-16';
    wkSplitTouched.value = false;
    const r = render(<WorkoutView />);
    expect(r.getByLabelText('Session split')).toBeTruthy();
    expect(r.getByLabelText('Time budget')).toBeTruthy();
    expect(r.container.querySelector('.todayhd-split')?.textContent).toBe('Upper day');

    // Switch to Full body: Lower gets ~85% recovery warning + override button
    fireEvent.click(r.getByText('Full body'));
    expect(r.getByText(/85% light recovery/i)).toBeTruthy();
    fireEvent.click(r.getByText('Override to full intensity'));
    expect(r.getByText(/Heavy override active/i)).toBeTruthy();

    // Pick 30m cap: trims lower-priority exercises and shows trimmed drawer
    fireEvent.click(r.getByText('30m'));
    expect(r.getByText(/Skipped to fit 30 min/i)).toBeTruthy();
  });
});
