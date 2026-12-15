/**
 * Performance benchmarks — Vitest's built-in `bench` (Tinybench under the hood).
 * Run: `npm run bench`. Measures the perf-sensitive data-core + selector paths on
 * a realistic state (the default workout + a filled meal day). Reports mean/hz per
 * op; the whole hot path stays well within one 60fps frame.
 */
import { describe, test } from 'vitest';
import defaultWorkout from '@/core/data/defaultWorkout.json';
import { selectWorkoutView } from '@/features/workout/workoutSelectors';
import { selectMealView } from '@/features/meal/mealSelectors';
import { schedule } from '@/features/knowledge/knowledgeSelectors';
import { storageMetrics, normaliseState, roundTrip } from '@/features/data/dataSelectors';
import { mergeStore } from '@/core/sync/mergeStores';
import { pruneTombstones } from '@/core/util';

const DAY = '2026-07-25';
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- benchmark fixtures, shapes are exercised by the real tests
const WK = defaultWorkout as any;
const SG = {
  settings: { maintenance: 2200, surplus: 500, proteinTarget: 147 },
  days: { [DAY]: Array.from({ length: 10 }, (_, i) => ({ id: 'm' + i, name: 'Meal ' + i, cal: 300, protein: 25 })) },
  tad: {},
} as any;
const state = {
  core: { schedule: {}, entries: [], _del: {} },
  overload: WK,
  surplus: SG,
  csgraph: { mastery: {}, srs: {}, log: [], gymDone: {} },
} as any;
describe('data core + selectors', () => {
  test('selectWorkoutView', async ({ bench }) => {
    await bench('selectWorkoutView', () => { selectWorkoutView(WK, DAY, DAY); }).run();
  });
  test('selectMealView', async ({ bench }) => {
    await bench('selectMealView', () => { selectMealView(SG, DAY, DAY); }).run();
  });
  test('SRS schedule transition', async ({ bench }) => {
    await bench('SRS schedule transition', () => { schedule({ due: '2026-01-01', ivl: 10, ease: 2.5, n: 4 }, 4, DAY); }).run();
  });
  test('normaliseState + metrics', async ({ bench }) => {
    await bench('normaliseState + metrics', () => { storageMetrics(normaliseState(state)); }).run();
  });
  test('roundTrip (export + import)', async ({ bench }) => {
    await bench('roundTrip (export + import)', () => { roundTrip(normaliseState(state)); }).run();
  });
  test('mergeStore (full workout)', async ({ bench }) => {
    await bench('mergeStore (full workout)', () => { mergeStore('overload', WK, WK, true); }).run();
  });
  test('pruneTombstones (1200)', async ({ bench }) => {
    await bench('pruneTombstones (1200)', () => {
      const tombs = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => ['t' + i, Date.now() - i * 1000]));
      pruneTombstones(tombs, Date.now());
    }).run();
  });
});
