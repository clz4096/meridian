import { describe, expect, it } from 'vitest';
import type { WorkoutSet, WorkoutState } from '@/core/types';
import { buildPlan, dayScore, exerciseSplit, plannedSlots, selectWorkoutView, snapToStack, suggestSplit } from './workoutSelectors';
import { HOME_START, benchDay, blocksDoneAt, blocksToSegs, fourMph, fourSegs, fourStage, fourSteps, hrZone, jogStage, maxHr, plannedBlocks, segKcal, stepAt, totals, trueLevel } from './program';

let n = 0;
const set = (ex: string, type: WorkoutSet['type'], weight: number, reps: number, muscle = 'chest'): WorkoutSet =>
  ({ id: `s${n++}`, ex, type, weight, reps, muscle } as WorkoutSet);

const state = (days: Record<string, WorkoutSet[]>): WorkoutState =>
  ({ settings: {}, days, bw: {}, rpe: {}, done: {}, sessionDone: {} } as unknown as WorkoutState);

describe('full-body program prescriptions', () => {
  it('resets a top set below the range to a weight the true level supports (bench 125 x 3 -> 120 x 5)', () => {
    const W = state({
      '2026-10-11': [set('Bench Press', 'top', 135, 4), set('Bench Press', 'back', 125, 6)],
      '2026-10-12': [set('Bench Press', 'top', 135, 3), set('Bench Press', 'back', 125, 6)],
      '2026-10-15': [set('Bench Press', 'top', 125, 3), set('Bench Press', 'back', 125, 6)],
    });
    const p = buildPlan(W, 'Bench Press', '2026-10-21')!;
    expect(p.day).toBe('A');
    expect(p.top).toEqual({ weight: 120, reps: 5 });
    expect(p.warms.map((w) => w.weight)).toEqual([45, 60, 85, 100]);
    expect(p.backs).toHaveLength(2);
  });

  it('holds the weight and asks for one more rep inside the range', () => {
    const W = state({ '2026-10-21': [set('Bench Press', 'top', 120, 6)] });
    const p = buildPlan(W, 'Bench Press', '2026-10-25')!; // Day B next; check the heavy day after it
    expect(p.day).toBe('B');
    const W2 = state({ '2026-10-21': [set('Bench Press', 'top', 120, 6)], '2026-10-25': [set('Bench Press', 'top', 100, 8)] });
    const a = buildPlan(W2, 'Bench Press', '2026-10-26')!;
    expect(a.day).toBe('A');
    expect(a.top).toEqual({ weight: 120, reps: 7 });
  });

  it('adds one step and restarts at the bottom of the range at the top of it', () => {
    const W = state({ '2026-10-21': [set('Lat Pulldown', 'top', 90, 12, 'back')] });
    const p = buildPlan(W, 'Lat Pulldown', '2026-10-22')!;
    expect(p.bumped).toBe(true);
    expect(p.top.reps).toBe(8);
    expect(p.top.weight).toBeGreaterThan(90);
  });

  it('Day B bench is three straight sets at about 85% of the last heavy top set', () => {
    const W = state({ '2026-10-21': [set('Bench Press', 'top', 120, 5)] });
    const p = buildPlan(W, 'Bench Press', '2026-10-22')!;
    expect(p.day).toBe('B');
    expect(p.top).toEqual({ weight: 100, reps: 8 });
    expect(p.backs).toEqual([{ weight: 100, reps: 8 }, { weight: 100, reps: 8 }]);
  });

  it('a missed trip never skips a heavy day: A/B alternate by bench sessions done', () => {
    expect(benchDay([], '2026-10-21')).toBe('A');
    expect(benchDay(['2026-10-21'], '2026-10-29')).toBe('B');
    expect(benchDay(['2026-10-21', '2026-10-22'], '2026-11-02')).toBe('A');
    expect(benchDay(['2026-10-15'], '2026-10-21')).toBe('A'); // pre-program sessions don't count
  });

  it('leaves sessions before the program on the old rules', () => {
    const W = state({ '2026-10-12': [set('Bench Press', 'top', 135, 3)] });
    expect(buildPlan(W, 'Bench Press', '2026-10-15')!.why).toBeUndefined();
  });

  it('cuts about 10% after more than 14 days off a lift', () => {
    const W = state({ '2026-10-21': [set('Leg Press', 'top', 120, 9, 'quads')] });
    const p = buildPlan(W, 'Leg Press', '2026-11-10')!;
    expect(p.top.weight).toBeLessThan(120);
    expect(p.top.reps).toBe(8);
  });
});

describe('Leg Extension stack', () => {
  it('snaps to the 20 lb plates the Hoist has (145, 165, 185)', () => {
    expect(snapToStack('Leg Extension', 170)).toBe(165);
    expect(snapToStack('Leg Extension', 185)).toBe(185);
    expect(snapToStack('Leg Extension', 195)).toBe(205);
  });
  it('runs from 15 to 345: a lone 15 lb start, then 25, 45, ... 345', () => {
    expect(snapToStack('Leg Extension', 10)).toBe(15);
    expect(snapToStack('Leg Extension', 19)).toBe(15);
    expect(snapToStack('Leg Extension', 21)).toBe(25);
    expect(snapToStack('Leg Extension', 400)).toBe(345);
  });
  it('resets 185 x 3 to 165 for the 8 to 14 range', () => {
    const W = state({
      '2026-10-12': [set('Leg Extension', 'top', 185, 3, 'quads'), set('Leg Extension', 'back', 170, 6, 'quads')],
      '2026-10-15': [set('Leg Extension', 'top', 185, 3, 'quads'), set('Leg Extension', 'back', 165, 10, 'quads')],
    });
    expect(buildPlan(W, 'Leg Extension', '2026-10-21')!.top).toEqual({ weight: 165, reps: 8 });
  });
});

describe('Leg Press stack', () => {
  it('is 10 lb, then 20, 40, 60 ...', () => {
    expect(snapToStack('Leg Press', 12)).toBe(10);
    expect(snapToStack('Leg Press', 16)).toBe(20);
    expect(snapToStack('Leg Press', 105)).toBe(100);
    expect(snapToStack('Leg Press', 112)).toBe(120);
  });
});

describe('treadmill', () => {
  it('derives minutes and miles from segments', () => {
    const t = totals([{ kind: 'walk', mins: 5, mph: 2.5, incline: 4 }, { kind: 'walk', mins: 10, mph: 3.5, incline: 6 }], 120);
    expect(t.mins).toBe(15);
    expect(t.miles).toBeCloseTo(0.79, 2);
    expect(t.kcal).toBeGreaterThan(70);
    expect(t.kcal).toBeLessThan(95);
  });
  it('counts jogs with one fewer walk break between them', () => {
    expect(totals(blocksToSegs(plannedBlocks('A', 0)), 120).mins).toBe(5 + 6 * 1 + 5 * 1);
  });
  it("logs the owner's 10-21 session at about 17.5 min, not 31", () => {
    const b = { ...plannedBlocks('A', 0), inclineWalk: { mins: 1.5, mph: 3.5, incline: 6 } };
    const t = totals(blocksToSegs(b), 120);
    expect(t.mins).toBe(17.5);
    expect(t.miles).toBeCloseTo(1.04, 2);
  });
  it('Day B is the warm-up plus a 10 min incline walk, no jogs', () => {
    expect(blocksToSegs(plannedBlocks('B', 0)).map((g) => g.mins)).toEqual([5, 10]);
  });
  it('skips a block set to 0 minutes', () => {
    const b = { ...plannedBlocks('A', 0), warm: { mins: 0, mph: 2.5, incline: 4 } };
    expect(blocksToSegs(b).some((g) => g.incline === 4)).toBe(false);
  });
  it('jogging burns more than walking at the same speed', () => {
    expect(segKcal({ kind: 'jog', mins: 1, mph: 4.5, incline: 1 }, 120)).toBeGreaterThan(segKcal({ kind: 'walk', mins: 1, mph: 3.5, incline: 1 }, 120));
  });
  it('moves up a jog stage after two sessions', () => {
    expect(jogStage(0)).toBe(0);
    expect(jogStage(2)).toBe(1);
    expect(jogStage(99)).toBe(4);
  });
});

describe('true level', () => {
  it('is the middle of the last three sessions, so one day cannot swing it', () => {
    expect(trueLevel([150, 100, 152, 149])).toBe(149);
    expect(trueLevel([])).toBe(0);
  });
});

describe('past program days', () => {
  it('still list a lift whose only entry was removed, so it can be logged again on that date', () => {
    const W = state({
      '2026-10-19': [set('Treadmill', 'cardio', 0, 0, 'cardio')],
      '2026-10-21': [set('Bench Press', 'top', 120, 5)],
    });
    const v = selectWorkoutView(W, '2026-10-21', '2026-10-22', { split: 'all' });
    expect(v.exercises).toContain('Bench Press');
    expect(v.exercises).toContain('Treadmill');
  });
  it('days before the program still list only what was logged', () => {
    const W = state({
      '2026-10-12': [set('Treadmill', 'cardio', 0, 0, 'cardio')],
      '2026-10-15': [set('Bench Press', 'top', 125, 3)],
    });
    expect(selectWorkoutView(W, '2026-10-15', '2026-10-22', { split: 'all' }).exercises).toEqual(['Bench Press']);
  });
});

describe('bench basis and stack back-offs', () => {
  it('a heavier Day B set in range becomes the Day A basis (125 x 6 -> 125 x 7)', () => {
    const W = state({
      '2026-10-21': [set('Bench Press', 'top', 120, 5), set('Bench Press', 'back', 110, 7)],
      '2026-10-25': [set('Bench Press', 'top', 105, 8), set('Bench Press', 'back', 125, 6), set('Bench Press', 'back', 105, 8)],
    });
    const p = buildPlan(W, 'Bench Press', '2026-10-26')!;
    expect(p.day).toBe('A');
    expect(p.top).toEqual({ weight: 125, reps: 7 });
    expect(p.why).toContain('125 × 6 on 10-25');
  });
  it('a lighter set never becomes the basis', () => {
    const W = state({ '2026-10-21': [set('Bench Press', 'top', 120, 5), set('Bench Press', 'back', 110, 8)] });
    expect(buildPlan(W, 'Bench Press', '2026-10-23')!.day).toBe('B');
    const W2 = state({
      '2026-10-21': [set('Bench Press', 'top', 120, 5), set('Bench Press', 'back', 110, 8)],
      '2026-10-23': [set('Bench Press', 'top', 100, 8)],
    });
    expect(buildPlan(W2, 'Bench Press', '2026-10-25')!.top).toEqual({ weight: 120, reps: 6 });
  });
  it('a Leg Press back-off the stack rounds up to the top weight keeps the top reps', () => {
    const W = state({ '2026-10-25': [set('Leg Press', 'top', 100, 9, 'quads')] });
    const p = buildPlan(W, 'Leg Press', '2026-10-26')!;
    expect(p.top).toEqual({ weight: 100, reps: 10 });
    expect(p.backs).toEqual([{ weight: 100, reps: 10 }, { weight: 100, reps: 10 }]);
  });
  it('bench warm-ups stay strictly ascending and never drop below the 45 lb bar', () => {
    // Low heavy input (60 lb) -> Day B top 50 lb: warmup must NOT emit 45 -> 30 -> 50.
    const lowDayB = buildPlan(state({ '2026-12-09': [set('Bench Press', 'top', 60, 5)] }), 'Bench Press', '2026-12-10')!;
    expect(lowDayB.day).toBe('B');
    expect(lowDayB.top.weight).toBe(50);
    expect(lowDayB.warms.map((w) => w.weight)).toEqual([45]);

    // Low Day A (65 lb): percentage warmups <= 45 are skipped so weights never descend below the bar.
    const lowDayA = buildPlan(
      state({
        '2026-12-08': [set('Bench Press', 'top', 65, 5)],
        '2026-12-10': [set('Bench Press', 'top', 55, 8)],
      }),
      'Bench Press',
      '2026-12-12',
    )!;
    expect(lowDayA.day).toBe('A');
    expect(lowDayA.warms.every((w) => w.weight >= 45 && w.weight < lowDayA.top.weight)).toBe(true);
    for (let i = 1; i < lowDayA.warms.length; i++) {
      expect(lowDayA.warms[i]!.weight).toBeGreaterThan(lowDayA.warms[i - 1]!.weight);
    }
  });
  it('resets cleanly from 2026-12-14 onward as heavy Day A off yesterday light Bench (125 x 5) and 117 lb bodyweight', () => {
    // Even if broken pre-Dec-14 logs exist (e.g. 60 lb plate-only bench), 2026-12-14 restarts clean.
    const broken = state({
      '2026-12-13': [
        set('Bench Press', 'top', 60, 5),
        set('Leg Press', 'top', 50, 8, 'quads'),
      ],
    });
    const benchToday = buildPlan(broken, 'Bench Press', '2026-12-14')!;
    expect(benchToday.day).toBe('A');
    expect(benchToday.top).toEqual({ weight: 125, reps: 6 });
    expect(benchToday.warms.map((w) => w.weight)).toEqual([45, 65, 90, 105]);
    expect(benchToday.backs).toEqual([{ weight: 115, reps: 8 }, { weight: 115, reps: 8 }]);

    const lpToday = buildPlan(broken, 'Leg Press', '2026-12-14')!;
    expect(lpToday.top).toEqual({ weight: 120, reps: 8 });

    // Back-to-back Dec 15 (<48h after Dec 14 heavy) rotates to Day B light (105 x 8);
    // whereas Dec 16 (>=48h recovery) stays Day A heavy (125 x 7).
    const afterDayA = state({
      ...broken.days,
      '2026-12-14': [set('Bench Press', 'top', 125, 6)],
    });
    const benchB2B = buildPlan(afterDayA, 'Bench Press', '2026-12-15')!;
    expect(benchB2B.day).toBe('B');
    expect(benchB2B.top).toEqual({ weight: 105, reps: 8 });
    expect(benchB2B.warms.map((w) => w.weight)).toEqual([45, 65]);

    const benchRested = buildPlan(afterDayA, 'Bench Press', '2026-12-16')!;
    expect(benchRested.day).toBe('A');
    expect(benchRested.top).toEqual({ weight: 125, reps: 7 });
  });
});

describe('session coordinator & recovery (from 2026-12-16)', () => {
  const mkFull = () =>
    state({
      '2026-12-14': [
        set('Bench Press', 'top', 125, 6),
        set('Lat Pulldown', 'top', 90, 8, 'back'),
        set('Tricep Pushdown (Rope)', 'top', 35, 10, 'triceps'),
        set('Bicep Curl (Pulley)', 'top', 40, 10, 'biceps'),
        set('Bicep Curl (Dumbbell)', 'top', 20, 10, 'biceps'),
        set('Treadmill', 'cardio', 0, 0, 'cardio'),
      ],
      '2026-12-15': [
        set('Leg Press', 'top', 120, 8, 'quads'),
        set('Leg Extension', 'top', 145, 8, 'quads'),
        set('Calf Raise (Machine)', 'top', 165, 10, 'calves'),
        set('Hip Abduction', 'top', 90, 12, 'hips'),
        set('Hip Adduction', 'top', 95, 12, 'hips'),
      ],
    });

  it('auto-suggests Upper after intense Lower yesterday, and Rest after intense Full body yesterday', () => {
    const W = mkFull();
    const sWed = suggestSplit(W, '2026-12-16');
    expect(sWed.due).toBe('upper');
    expect(sWed.restSuggested).toBe(false);
    expect(sWed.lowerGapDays).toBe(1);

    const intenseFull = state({
      ...W.days,
      '2026-12-16': [
        set('Bench Press', 'top', 125, 6),
        set('Lat Pulldown', 'top', 90, 9, 'back'),
        set('Leg Press', 'top', 120, 9, 'quads'),
        set('Leg Extension', 'top', 145, 9, 'quads'),
      ],
    });
    const sThu = suggestSplit(intenseFull, '2026-12-17');
    expect(sThu.restSuggested).toBe(true);
    expect(sThu.reason).toContain('Both upper and lower');
  });

  it('scales yesterday muscles to ~85% recovery inside Full body unless overridden with warning', () => {
    const W = mkFull();
    const smart = selectWorkoutView(W, '2026-12-16', '2026-12-16', { split: 'all' });
    expect(smart.plans['Bench Press']?.day).toBe('A');
    expect(smart.plans['Bench Press']?.recoveryLight).toBe(false);
    expect(smart.plans['Leg Press']?.recoveryLight).toBe(true);
    expect(smart.plans['Leg Press']!.top.weight).toBe(100);
    expect(smart.recoveryWarning).toContain('85% light recovery');

    const forced = selectWorkoutView(W, '2026-12-16', '2026-12-16', { split: 'all', fullIntensity: true });
    expect(forced.plans['Leg Press']?.recoveryLight).toBe(false);
    expect(forced.plans['Leg Press']!.top.weight).toBe(120);
    expect(forced.recoveryWarning).toContain('Heavy override active');
  });

  it('coordinates exercises under timeBudget while protecting compounds and scoring fairly', () => {
    const W = mkFull();
    const full = selectWorkoutView(W, '2026-12-16', '2026-12-16', { split: 'all' });
    const capped = selectWorkoutView(W, '2026-12-16', '2026-12-16', { split: 'all', timeBudget: 45 });
    expect(full.estimate.minutes).toBeGreaterThan(45);
    expect(capped.estimate.minutes).toBeLessThanOrEqual(45);
    expect(capped.trimmed.length).toBeGreaterThan(0);
    expect(capped.exercises).toContain('Bench Press');
    expect(capped.exercises).toContain('Leg Press');
    expect(capped.trimmed).toContain('Treadmill');

    const timedDone = state({
      ...W.days,
      '2026-12-16': capped.exercises.map((ex, i) => ({
        ...set(ex, 'top', capped.plans[ex]!.top.weight, capped.plans[ex]!.top.reps),
        id: `td-${i}` as any,
      })),
    });
    const grade = dayScore(timedDone, '2026-12-16', { trimmedSlots: new Set(capped.trimmed) }, undefined, false);
    expect(grade?.exercises.some((e) => e.slot === 'Hip Adduction')).toBe(false);
  });
});

describe('Norwegian 4x4', () => {
  const tm = (fx: object): WorkoutSet => ({ ...set('Treadmill', 'cardio', 0, 0, 'cardio'), fx } as WorkoutSet);
  it('heart-rate zones at 38: max 187, easy 112-140, hard 159-177', () => {
    expect(maxHr(38)).toBe(187);
    expect(hrZone(38, 0.6, 0.75)).toEqual([112, 140]);
    expect(hrZone(38, 0.85, 0.95)).toEqual([159, 178]);
  });
  it('hard day is about 38 min with a 10 min warm-up, easy day about 26', () => {
    expect(totals(fourSegs('hard', 0, 4), 120).mins).toBe(38);
    expect(totals(fourSegs('easy', 0, 3), 120).mins).toBe(26);
  });
  it('stage 1 hard is 8 one-minute jogs; every easy day jogs too (6 at stage 1)', () => {
    const jogs = fourSegs('hard', 0, 4).filter((g) => g.kind === 'jog');
    expect(jogs).toHaveLength(8);
    expect(jogs.every((g) => g.mins === 1 && g.mph === 4.5)).toBe(true);
    expect(fourSegs('easy', 0, 3).filter((g) => g.kind === 'jog')).toHaveLength(6);
    expect(fourSegs('easy', 2, 3).filter((g) => g.kind === 'jog').map((g) => g.mins)).toEqual([2, 1, 2, 1, 2, 1]);
  });
  it('a short session logs only the blocks finished', () => {
    expect(totals(fourSegs('hard', 0, 2), 120).mins).toBe(5 + 5 + 4 + 3 + 4 + 3);
  });
  it('moves up after two full hard days; a short one or an easy one does not count', () => {
    const W = state({
      '2026-10-25': [tm({ kind: 'hard', stage: 0, blocks: 4, of: 4 })],
      '2026-10-26': [tm({ kind: 'easy', stage: 0, blocks: 3, of: 3 })],
      '2026-10-28': [tm({ kind: 'hard', stage: 0, blocks: 3, of: 4 })],
    });
    expect(fourStage(W, '2026-10-29')).toBe(0);
    W.days['2026-11-01'] = [tm({ kind: 'hard', stage: 0, blocks: 4, of: 4 })];
    expect(fourStage(W, '2026-11-02')).toBe(1);
  });
  it('one incline for blocks and recoveries: 4% hard, 1% easy; only the speed changes', () => {
    const main = (k: 'hard' | 'easy') => fourSteps(k, 0).filter((g) => g.block != null || g.where.startsWith('Recovery'));
    expect(new Set(main('hard').map((g) => g.incline))).toEqual(new Set([4]));
    expect(new Set(main('easy').map((g) => g.incline))).toEqual(new Set([1]));
    expect(new Set(main('hard').map((g) => g.mph))).toEqual(new Set([4.5, 3.5, 3]));
  });
  it('finds the step at a treadmill clock time and counts blocks finished', () => {
    const st = fourSteps('hard', 0); // 10 min warm-up, then block 1: jog 10-11, walk 11-12, jog 12-13
    const i = stepAt(st, 12.5 * 60);
    expect(st[i]!.where).toBe('Block 1 of 4');
    expect(st[i]!.kind).toBe('jog');
    expect(st[i]!.from).toBe(2);
    expect(blocksDoneAt(st, 13.9 * 60)).toBe(0);
    expect(blocksDoneAt(st, 14 * 60)).toBe(1);
    expect(blocksDoneAt(st, 99 * 60)).toBe(4);
    expect(stepAt(st, 99 * 60)).toBe(st.length - 1);
  });
  it('speed rises 0.2 mph a stage only after the full 4 minute jog', () => {
    expect(fourMph(0)).toBe(4.5);
    expect(fourMph(3)).toBe(4.5);
    expect(fourMph(5)).toBe(4.9);
  });
});

describe('home gym (Life Time ended 2026-11-02)', () => {
  const lifeTime = () =>
    state({
      '2026-10-25': [
        set('Bench Press', 'top', 125, 6),
        set('Lat Pulldown', 'top', 90, 9, 'back'),
        set('Leg Press', 'top', 100, 9, 'quads'),
        set('Leg Extension', 'top', 165, 10, 'quads'),
        set('Hip Abduction', 'top', 115, 12, 'hips'),
        set('Calf Raise (Machine)', 'top', 180, 11, 'calves'),
      ],
    });

  it('lists the home lifts in place of the Life Time lifts', () => {
    const lower = selectWorkoutView(lifeTime(), '2026-11-02', '2026-11-02', { split: 'lower' });
    expect(lower.exercises).toEqual(['Bulgarian Split Squat', 'Leg Extension (Bench)', 'Single-Leg Calf Raise', 'Cable Hip Abduction', 'Cable Hip Adduction']);
    const upper = selectWorkoutView(lifeTime(), '2026-11-02', '2026-11-02', { split: 'upper' });
    expect(upper.exercises).toEqual(['Bench Press', 'One-Arm Dumbbell Row']);
  });

  it('first session uses the approved start weights', () => {
    const W = lifeTime();
    const at = (ex: string) => buildPlan(W, ex, '2026-11-02')!;
    expect(at('One-Arm Dumbbell Row').top).toEqual({ weight: 35, reps: 10 });
    expect(at('Bulgarian Split Squat').top).toEqual({ weight: 20, reps: 10 });
    expect(at('Bulgarian Split Squat').warms).toEqual([{ weight: 10, reps: 8 }]);
    expect(at('Leg Extension (Bench)').top).toEqual({ weight: 3, reps: 12 });
    expect(at('Cable Hip Abduction').top).toEqual({ weight: 10, reps: 15 });
    expect(at('Cable Hip Adduction').top).toEqual({ weight: 10, reps: 15 });
    expect(at('Single-Leg Calf Raise').top).toEqual({ weight: 25, reps: 12 });
    expect(at('Single-Leg Calf Raise').backs).toHaveLength(2);
  });

  it('a home lift lands on its own day before it has any history', () => {
    for (const [ex, sp] of [['One-Arm Dumbbell Row', 'upper'], ['Bulgarian Split Squat', 'lower'], ['Cable Hip Abduction', 'lower']] as const) {
      expect(exerciseSplit(state({}), ex)).toBe(sp);
    }
    expect(Object.keys(HOME_START)).toHaveLength(6);
  });

  it('progresses from the first logged session', () => {
    const W = state({ '2026-11-02': [set('Bulgarian Split Squat', 'top', 20, 12, 'quads')] });
    const p = buildPlan(W, 'Bulgarian Split Squat', '2026-11-04')!;
    expect(p.top).toEqual({ weight: 25, reps: 8 });
    const L = state({ '2026-11-02': [set('Leg Extension (Bench)', 'top', 3, 14, 'quads')] });
    expect(buildPlan(L, 'Leg Extension (Bench)', '2026-11-04')!.top).toEqual({ weight: 4, reps: 8 });
  });

  it('a dumbbell lift stops at the 50 lb dumbbell and asks for slower reps', () => {
    const W = state({ '2026-11-02': [set('One-Arm Dumbbell Row', 'top', 50, 12, 'back')] });
    const p = buildPlan(W, 'One-Arm Dumbbell Row', '2026-11-04')!;
    expect(p.top).toEqual({ weight: 50, reps: 12 });
    expect(p.bumped).toBe(false);
    expect(snapToStack('Bulgarian Split Squat', 55)).toBe(50);
  });

  it('days before the move still list and grade the Life Time lifts', () => {
    const v = selectWorkoutView(lifeTime(), '2026-10-25', '2026-11-02', { split: 'all' });
    expect(v.exercises).toContain('Leg Press');
    expect(plannedSlots(lifeTime(), '2026-10-30', 'lower')).toContain('Leg Press');
    expect(plannedSlots(lifeTime(), '2026-11-02', 'lower')).not.toContain('Leg Press');
  });

  it('a past day never lists a home lift, even after it has been logged', () => {
    const W = lifeTime();
    W.days['2026-11-02'] = [set('Bulgarian Split Squat', 'top', 20, 10, 'quads')];
    const v = selectWorkoutView(W, '2026-10-25', '2026-11-02', { split: 'all' });
    expect(v.exercises).not.toContain('Bulgarian Split Squat');
    expect(v.exercises).toContain('Leg Press');
  });

  it('a home lift skipped before its first log still counts as skipped', () => {
    const W = lifeTime();
    W.days['2026-11-02'] = [set('Bulgarian Split Squat', 'top', 20, 10, 'quads')];
    expect(plannedSlots(W, '2026-11-02', 'lower')).toContain('Leg Extension (Bench)');
    const d = dayScore(W, '2026-11-02')!;
    expect(d.exercises.find((e) => e.slot === 'Leg Extension (Bench)')?.score).toBe(0);
  });

  it('a manual Stack step does not lift the 50 lb dumbbell cap', () => {
    const W = state({ '2026-11-02': [set('One-Arm Dumbbell Row', 'top', 50, 12, 'back')] });
    W.incr = { 'One-Arm Dumbbell Row': 5 };
    expect(buildPlan(W, 'One-Arm Dumbbell Row', '2026-11-04')!.top).toEqual({ weight: 50, reps: 12 });
  });
});

describe('Life Time return (2026-12-10 through 2026-12-31)', () => {
  const withBothHistories = () =>
    state({
      '2026-10-25': [
        set('Bench Press', 'top', 125, 6),
        set('Lat Pulldown', 'top', 90, 9, 'back'),
        set('Leg Press', 'top', 100, 9, 'quads'),
        set('Leg Extension', 'top', 165, 10, 'quads'),
        set('Hip Abduction', 'top', 115, 12, 'hips'),
        set('Hip Adduction', 'top', 115, 12, 'hips'),
        set('Calf Raise (Machine)', 'top', 180, 11, 'calves'),
      ],
      '2026-11-10': [
        set('Bench Press', 'top', 125, 6),
        set('One-Arm Dumbbell Row', 'top', 35, 10, 'back'),
        set('Bulgarian Split Squat', 'top', 20, 10, 'quads'),
        set('Leg Extension (Bench)', 'top', 3, 12, 'quads'),
        set('Cable Hip Abduction', 'top', 10, 15, 'hips'),
        set('Cable Hip Adduction', 'top', 10, 15, 'hips'),
        set('Single-Leg Calf Raise', 'top', 25, 12, 'calves'),
      ],
    });

  it('brings the Life Time lifts back from 2026-12-10 through 2026-12-31 in place of the home replacements', () => {
    const W = withBothHistories();
    for (const d of ['2026-12-10', '2026-12-31']) {
      const upper = selectWorkoutView(W, d, d, { split: 'upper' });
      expect(upper.exercises).toEqual(['Bench Press', 'Lat Pulldown']);
      const lower = selectWorkoutView(W, d, d, { split: 'lower' });
      expect(lower.exercises).toEqual(['Leg Press', 'Leg Extension', 'Calf Raise (Machine)', 'Hip Abduction', 'Hip Adduction']);
      expect(plannedSlots(W, d, 'upper')).toEqual(['Bench Press', 'Lat Pulldown']);
      expect(plannedSlots(W, d, 'lower')).toEqual(['Leg Press', 'Leg Extension', 'Calf Raise (Machine)', 'Hip Abduction', 'Hip Adduction']);
    }
  });

  it('keeps home-only lifts on 2026-12-09 and returns to home-only on 2027-01-01', () => {
    const W = withBothHistories();
    for (const d of ['2026-12-09', '2027-01-01']) {
      const upper = selectWorkoutView(W, d, d, { split: 'upper' });
      expect(upper.exercises).toEqual(['Bench Press', 'One-Arm Dumbbell Row']);
      const lower = selectWorkoutView(W, d, d, { split: 'lower' });
      expect(lower.exercises).toEqual(['Bulgarian Split Squat', 'Leg Extension (Bench)', 'Single-Leg Calf Raise', 'Cable Hip Abduction', 'Cable Hip Adduction']);
      expect(plannedSlots(W, d, 'lower')).not.toContain('Leg Press');
      expect(plannedSlots(W, d, 'lower')).toContain('Bulgarian Split Squat');
    }
  });

  it('applies the layoff deload (~10%) on Life Time lifts when returning after >14 days off', () => {
    const W = withBothHistories();
    const lp = buildPlan(W, 'Leg Press', '2026-12-10')!;
    expect(lp.autoDeload).toBe(true);
    expect(lp.top.weight).toBeLessThan(100);
    expect(lp.top.reps).toBe(8);
  });

  it('preserves logged December Life Time sets when viewing past days from January', () => {
    const W = withBothHistories();
    W.days['2026-12-15'] = [set('Leg Press', 'top', 100, 10, 'quads')];
    const past = selectWorkoutView(W, '2026-12-15', '2027-01-02', { split: 'all' });
    expect(past.exercises).toContain('Leg Press');
    expect(past.exercises).not.toContain('Bulgarian Split Squat');
  });
});
