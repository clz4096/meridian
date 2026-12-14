/**
 * Today, the home. Five blocks in contract order (docs/redesign-contract.md):
 * 1 date and weather, 2 today's reading, 3 today's studies (WGU, Math, Computer
 * Science), 4 your day (due todos and the two quick actions), 5 every other screen.
 *
 * Blocks 2 and 3 read modules that live in other chunks, so they load with import()
 * after the first paint, each behind a skeleton of its final size. index.html carries
 * a static copy of this layout so the first paint already has the frame (DECISIONS D15).
 */
import { useEffect } from 'preact/hooks';
import { dstr } from '@/app/bootstrap';
import { dataRev, clockMinute, notPending, type Tab } from '@/ui/store';
import type { HubKey, HubStat } from '@/ui/hubTypes';
import { core, hubStats, openSection, todosActions, tickClock, wk, sg } from '@/ui/actions';
import { currentWeight, bodyweightSlope, dailyCalories } from '@/features/meal/bodySelectors';
import { resolveTargets } from '@/features/meal/mealSelectors';
import { selectLiftTelemetry } from '@/features/workout/workoutSelectors';
import { bodyweightSeries } from '@/ui/charts/progress';
import { shiftDate, toNum } from '@/core/util';
import { Sparkline } from '@/ui/components/Sparkline';
import { dueTodos } from '@/features/todos/todosSelectors';
import { afterLargestPaint } from '@/core/telemetry';
import type { PathId, PathSummary } from '@/features/paths/types';
import { PathCard, PathCardError, PathCardSkeleton } from '@/features/paths/PathCard';
import { WeatherBlock } from './WeatherBlock';
import { ReadingBlock, papersMod } from './ReadingBlock';
import { lazyMod, page, readSaved, savedWhen, useSaveOnChange, type LazyMod } from './lazyContent';
import './today.css';

interface PathModule {
  currentSummary(now?: Date): PathSummary;
}

/**
 * Each path's summary module, in card order. Never imported statically: see D13.
 * `saved` is the key of the card's offline copy (lazyContent.ts). The Math and CS
 * cards changed shape with the Cambridge Method, so they save under new keys: the
 * build before it reads `path.math` and `path.cs` for its own offline fallback, and
 * a rollback must never find a Cambridge-shaped card there. The old keys are left
 * as they are, never written or deleted.
 */
export const PATH_MODS: ReadonlyArray<{ id: PathId; title: string; saved: string; mod: LazyMod<PathModule> }> = [
  { id: 'wgu', title: 'WGU', saved: 'path.wgu', mod: lazyMod<PathModule>(() => import('@/features/paths/wgu')) },
  // The Math card now follows the Cambridge Method (docs/cambridge-screens.md section a).
  { id: 'math', title: 'Math', saved: 'path.cam', mod: lazyMod<PathModule>(() => import('@/features/cambridge/todayCard')) },
  { id: 'cs', title: 'Computer Science', saved: 'path.cst', mod: lazyMod<PathModule>(() => import('@/features/paths/cs')) },
];

/** Every screen other than the paths. `stat` is the hubStats() entry shown on the tile. */
const NAV: ReadonlyArray<{ tab: Tab; name: string; kind: string; stat?: HubKey; sub?: string }> = [
  { tab: 'meal', name: 'Surplus', kind: 'Food & Body', stat: 'meal' },
  { tab: 'workout', name: 'Overload', kind: 'Workout', stat: 'workout' },
  { tab: 'tracker', name: 'The Cambridge Method', kind: 'Daily study tracker', stat: 'tracker' },
  { tab: 'knowledge', name: 'Knowledge', kind: 'Spaced review', stat: 'knowledge' },
  { tab: 'data', name: 'Data', kind: 'Sync and storage', stat: 'data' },
];

export function TodayView() {
  dataRev.value; // subscribe: re-derive on store mutations

  useEffect(() => {
    tickClock();
    // Today shows the date and minute-level data only, so a slow tick is enough.
    const id = window.setInterval(tickClock, 15_000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div class="td-root">
      <WeatherBlock />
      <Trajectories />
      <ReadingBlock />
      <Studies />
      <YourDay />
      <Elsewhere />
    </div>
  );
}

function Trajectories() {
  const today = dstr();
  const W = wk();
  const G = sg();

  const bwPts = bodyweightSeries(W, 'day').slice(-14).map((p) => p.value);
  const bwCur = currentWeight(W.bw ?? {}, today);
  const bwSlope = bodyweightSlope(W.bw ?? {}, today);
  const bwGoal = toNum(W.settings?.bwGoal) || null;
  const bwDeltaTxt =
    bwSlope != null ? `${bwSlope >= 0 ? '+' : ''}${bwSlope.toFixed(1)} lb/wk` : bwPts.length >= 2 ? `${(bwPts[bwPts.length - 1]! - bwPts[0]!) >= 0 ? '+' : ''}${(bwPts[bwPts.length - 1]! - bwPts[0]!).toFixed(1)} lb` : 'No trend';
  const bwTone = bwSlope != null ? (bwSlope >= 0.4 ? 'up' : bwSlope < 0 ? 'down' : 'warn') : '';

  const bench = selectLiftTelemetry(W, 'Bench Press', today);
  const benchGoal = toNum(W.settings?.benchGoal) || 150;
  const bwGoalDiff = bwCur != null && bwGoal ? Math.round((bwCur - bwGoal) * 10) / 10 : null;

  const targets = resolveTargets(G.settings);
  const fuelDays = Array.from({ length: 7 }, (_, i) => {
    const d = shiftDate(today, i - 6);
    const cal = dailyCalories(G, d);
    const cls = cal <= 0 ? '' : cal >= targets.dailyCalories ? 'surplus' : cal >= targets.maintenance ? 'maint' : 'low';
    const pct = targets.dailyCalories > 0 ? Math.min(100, Math.round((cal / targets.dailyCalories) * 100)) : 0;
    return { d, cal, cls, pct, lbl: new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'narrow' }) };
  });
  const onTarget = fuelDays.filter((x) => x.cal >= targets.maintenance).length;

  return (
    <section class="td-block" aria-label="Live trajectories">
      <div class="m-section">
        <span class="m-label">Live trajectories</span>
        <span class="m-label m-num">2 to 4 week trends</span>
      </div>
      <div class="traj-grid">
        <button type="button" class="m-card traj-card" onClick={() => openSection('meal')}>
          <div class="traj-top">
            <div>
              <span class="m-label">Bodyweight</span>
              <div class="traj-kpi">{bwCur != null ? bwCur.toFixed(1) : '—'}<small>lb</small></div>
            </div>
            <span class={`traj-delta ${bwTone}`}>{bwDeltaTxt}</span>
          </div>
          {bwPts.length > 0 && (
            <Sparkline
              values={bwPts}
              color={bwTone === 'down' ? 'var(--danger)' : bwTone === 'up' ? 'var(--ok)' : 'var(--accent)'}
              height={34}
            />
          )}
          <div class="traj-foot">
            <span>{bwGoal ? `Goal ${bwGoal} lb` : 'No goal set'}</span>
            <span>{bwGoalDiff != null ? (bwGoalDiff < 0 ? `${Math.abs(bwGoalDiff)} lb to go` : bwGoalDiff === 0 ? 'At goal' : `+${bwGoalDiff} lb above`) : 'Open Food'}</span>
          </div>
        </button>

        <button type="button" class="m-card traj-card" onClick={() => openSection('workout')}>
          <div class="traj-top">
            <div>
              <span class="m-label">Bench max (est.)</span>
              <div class="traj-kpi">{bench ? bench.level : '—'}<small>lb</small></div>
            </div>
            <span class={`traj-delta ${bench?.delta != null ? (bench.delta > 0 ? 'up' : bench.delta < 0 ? 'down' : '') : 'sig'}`}>
              {bench?.delta != null ? `${bench.delta >= 0 ? '+' : ''}${bench.delta} lb · ${bench.window === '4w' ? '4 wks' : 'vs prior'}` : 'Track'}
            </span>
          </div>
          {bench && bench.points.length > 0 && (
            <Sparkline
              values={bench.points}
              color={bench.delta != null && bench.delta < 0 ? 'var(--danger)' : 'var(--ok)'}
              height={34}
            />
          )}
          <div class="traj-foot">
            <span>Goal {benchGoal} lb</span>
            <span>{bench ? `${Math.min(100, Math.round((bench.level / benchGoal) * 100))}%` : 'Open Workout'}</span>
          </div>
        </button>
      </div>

      <div class="m-card" style="margin-top:var(--sp-3);padding:var(--sp-3) var(--sp-4)">
        <div class="traj-top" style="align-items:center">
          <span class="m-label">7-Day Fuel Adherence</span>
          <span class="m-num" style="font-size:var(--fs-1);color:var(--ink-2)">{onTarget}/7 at maintenance+ · target {targets.dailyCalories}</span>
        </div>
        <div class="adh-bars" style="height:44px;padding-top:var(--sp-2)">
          {fuelDays.map((x) => (
            <div class="adh-col" key={x.d}>
              <div class={`adh-bar ${x.cls}`} style={{ height: `${Math.max(8, x.pct)}%` }} />
              <span class="adh-l">{x.lbl}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** What one path card can show: its live summary, or that the module failed or threw. */
interface SlotState {
  summary: PathSummary | null;
  failed: boolean;
}

function readSlot(mod: LazyMod<PathModule>, now: Date): SlotState {
  const m = mod.mod.value;
  if (!m) return { summary: null, failed: mod.failed.value };
  try {
    // Reads the path's own signals, so ticking a course re-renders this card.
    return { summary: m.currentSummary(now), failed: false };
  } catch {
    // The module loaded but its summary threw (bad content, corrupt checks): treat it
    // like a failed load so the saved copy or the error card shows.
    return { summary: null, failed: true };
  }
}

function PathSlot({ id, title, saved: key, slot }: { id: PathId; title: string; saved: string; slot: SlotState }) {
  const { summary, failed } = slot;
  useSaveOnChange(key, summary);
  // The Math card lands on the Cambridge path; the other paths open their own screens.
  const open = (): void => openSection(id === 'math' ? 'cambridge' : id);
  if (summary) return <PathCard summary={summary} onOpen={open} />;
  if (!failed) return <PathCardSkeleton title={title} />;
  const saved = readSaved<PathSummary>(key);
  return saved ? <PathCard summary={saved.value} onOpen={open} /> : <PathCardError title={title} onRetry={() => page.reload()} />;
}

function Studies() {
  const nowMs = clockMinute.value; // the summaries depend on the date
  useEffect(() => {
    // The reading card above is Today's largest paint (its LCP). The path modules
    // start once its chunk has settled, the browser has presented the card, and the
    // page is idle, so they never compete with it; their skeletons hold the cards'
    // exact boxes meanwhile, so nothing shifts. The presentation step matters: an
    // idle slot can come well before the card reaches the screen, and Lighthouse
    // counts every request that finishes before the LCP paint towards LCP.
    let live = true;
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1));
    void papersMod.load().finally(() =>
      afterLargestPaint('.td-read-title', () =>
        idle(() => {
          if (live) for (const p of PATH_MODS) void p.mod.load();
        }),
      ),
    );
    return () => {
      live = false;
    };
  }, []);
  const now = new Date(nowMs);
  const slots = PATH_MODS.map((p) => readSlot(p.mod, now));
  // One quiet note for the section when any card is showing its saved copy, whether
  // its chunk failed to load or its summary threw.
  let savedAt = 0;
  PATH_MODS.forEach((p, i) => {
    if (slots[i]!.failed) savedAt = Math.max(savedAt, readSaved(p.saved)?.at ?? 0);
  });
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <section class="td-block" aria-labelledby="td-studies-h">
      <div class="m-section">
        <h2 class="td-h2" id="td-studies-h">
          Today's studies
        </h2>
        {savedAt ? (
          <span class="m-state m-num" data-kind="offline">
            {offline ? 'Offline · ' : ''}Saved copy from {savedWhen(savedAt, nowMs)}
          </span>
        ) : (
          <span class="m-label">Next step on each path</span>
        )}
      </div>
      <div class="td-paths">
        {PATH_MODS.map((p, i) => (
          <PathSlot key={p.id} id={p.id} title={p.title} saved={p.saved} slot={slots[i]!} />
        ))}
      </div>
    </section>
  );
}

function YourDay() {
  const today = dstr();
  const due = dueTodos(core(), today).filter(notPending);
  return (
    <section class="td-block" aria-labelledby="td-day-h">
      <div class="m-section">
        <h2 class="td-h2" id="td-day-h">
          Your day
        </h2>
        <span class="m-label m-num">{due.length ? `${due.length} due` : 'Clear'}</span>
      </div>
      {due.length ? (
        <ul class="td-todos">
          {due.map((t) => (
            <li class="m-row td-todo" key={String(t.id)}>
              <button
                type="button"
                class="td-check"
                onClick={() => todosActions.toggle(String(t.id))}
                aria-label={`Mark done: ${t.text}`}
              />
              <span class="td-todo-text">{t.text}</span>
              <span class={`m-row-meta${t.due && t.due < today ? ' td-overdue' : ''}`}>
                {t.due && t.due < today ? 'Overdue' : 'Today'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="td-clear">Nothing due today.</p>
      )}
      <div class="td-actions">
        <button type="button" class="m-btn td-add" onClick={() => openSection('todos')}>
          Add a todo
        </button>
        <button type="button" class="m-btn td-idea" onClick={() => openSection('scratch')}>
          Capture an idea
        </button>
      </div>
    </section>
  );
}

function Elsewhere() {
  const stats = new Map<HubKey, HubStat>(hubStats().map((s) => [s.key, s]));
  return (
    <nav class="td-block" aria-labelledby="td-nav-h">
      <div class="m-section">
        <h2 class="td-h2" id="td-nav-h">
          Everything else
        </h2>
      </div>
      <ul class="td-tiles">
        {NAV.map((n) => {
          const s = n.stat ? stats.get(n.stat) : undefined;
          return (
            <li key={n.tab}>
              <button type="button" class="m-card td-tile" data-route={n.tab} onClick={() => openSection(n.tab)}>
                <span class="td-tile-name">{n.name}</span>
                <span class="td-tile-kind">{n.kind}</span>
                <span class="td-tile-value m-num">
                  {s ? (
                    <>
                      {s.value}
                      {s.unit && <span class="td-tile-unit">{s.unit}</span>}
                    </>
                  ) : (
                    <span class="td-tile-unit">Open</span>
                  )}
                </span>
                <span class="td-tile-sub m-num">{s?.sub ?? n.sub}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
