/**
 * Food & Body — one screen. Budget-first dashboard (a ring of calories LEFT
 * today, protein + the body pace/weigh-in beside it) over a diary-style feed of
 * the day's meals (name left, macros right, running tally, a circled delete),
 * with an inline "+ Log food" composer. Charts behind a ▸ Progress toggle;
 * targets + supplement behind the ⚙. A hybrid of the B (dashboard) and C (feed)
 * layout explorations.
 */
import { useEffect, useState } from 'preact/hooks';
import { selectMealView } from '@/features/meal/mealSelectors';
import { calorieSeries, proteinSeries, calorieTarget, proteinTarget, bodyweightSeries } from '@/ui/charts/progress';
import { ProgControls, Carousel, Chart } from '@/ui/components/Charts';
import { Sparkline } from '@/ui/components/Sparkline';
import { sgLoaded, sgExtrasOpen, sgDate, progPeriod, dataRev, notPending } from '@/ui/store';
import { sg, wk, mealActions, workoutActions, loadMeal, toggleMealExtras, MEAL_PRESETS } from '@/ui/actions';
import { dateLabel, dstr } from '@/app/bootstrap';
import { host } from '@/ui/host';
import { shiftDate, toNum } from '@/core/util';
import { currentWeight, bodyweightSlope, adherence, calorieAdjustment, dailyCalories } from '@/features/meal/bodySelectors';
import { PageHead } from '@/ui/components/PageHead';
import { IconGear, IconPlus, IconSparkle } from '@/ui/components/Icons';

type VM = ReturnType<typeof selectMealView>;
const rv = (id: string): string => host.readValue(id);

/* ── Calibrated linear fuel gauge: remaining kcal, maintenance tick, surplus target. ── */
function FuelScale({
  eaten,
  target,
  maintenance,
  color,
  calZone,
  calPill,
}: {
  eaten: number;
  target: number;
  maintenance: number;
  color: string;
  calZone: string;
  calPill: string;
}) {
  const frac = target > 0 ? Math.min(100, Math.max(0, (eaten / target) * 100)) : 0;
  const mf = target > 0 && maintenance > 0 && maintenance < target ? (maintenance / target) * 100 : null;
  const left = target - eaten;
  const over = left < 0;
  return (
    <div>
      <div class="fuel-head">
        <div>
          <span class="bud-lbl m-label">{over ? 'kcal over' : 'kcal left'}</span>
          <div class={'fuel-num bud-num' + (over ? ' over' : '')}>
            {Math.abs(left)}
            <small>{over ? 'over target' : 'to surplus'}</small>
          </div>
        </div>
        <span class={'bud-pill z-' + calZone}>{calPill}</span>
      </div>
      <div class="fuel-scale">
        <div class="fuel-fill" style={{ width: `${frac}%`, background: color }} />
        {mf != null && <div class="fuel-tick" style={{ left: `${mf}%` }} title={`Maintenance ${maintenance} kcal`} />}
      </div>
      <div class="fuel-legend">
        <span class="bud-eaten">
          <b>{eaten}</b> <span>/ {target} kcal eaten</span>
        </span>
        <span>Maint {maintenance}</span>
      </div>
    </div>
  );
}

function MacroBar({ label, value, target, pct, colour, hit }: { label: string; value: string; target: string; pct: number; colour: string; hit: boolean }) {
  const w = Math.min(100, Math.max(0, Math.round(pct)));
  return (
    <div class="macro">
      <div class="macro-t">
        <span class="macro-l">{label}</span>
        <span class="macro-v">
          {value} <small>/ {target}{hit ? ' ✓' : ''}</small>
        </span>
      </div>
      <div class="macro-track">
        <div class="macro-fill" style={`width:${w}%;background:${colour}`} />
      </div>
    </div>
  );
}

function MealExtras({ vm }: { vm: VM }) {
  const t = vm.targets;
  const s = vm.supplement;
  return (
    <div class="meal-extras">
      <div class="panel">
        <p class="panel-t">Targets</p>
        <div class="statgrid">
          <div class="stat"><div class="v">{t.current ?? '—'}</div><div class="k">current lb</div></div>
          <div class="stat"><div class="v">{t.goal ?? '—'}</div><div class="k">goal lb</div></div>
          <div class="stat"><div class="v">{t.dailyCalories}</div><div class="k">daily kcal</div></div>
          <div class="stat"><div class="v">{t.proteinTarget}g</div><div class="k">protein</div></div>
        </div>
        <div class="mrow" style="margin-top:10px">
          <button class="mbtn" onClick={mealActions.editTargets}>Edit targets</button>
        </div>
      </div>
      <div class="panel">
        <div class="mrow" style="justify-content:space-between">
          <p class="panel-t" style="margin:0">Tadalafil</p>
          <div class="mrow">
            <button class="mbtn" onClick={() => mealActions.adjustSupplement(-1)} aria-label="One fewer dose">−</button>
            <span style="font-family:var(--font-mono);font-size:20px;min-width:44px;text-align:center">{s.todayCount}×9mg</span>
            <button class="mbtn" onClick={() => mealActions.adjustSupplement(1)} aria-label="One more dose">+</button>
          </div>
        </div>
        <div class="note">
          {s.trailingCount} doses in the last {s.windowDays} days{s.steadyState ? ' · steady state' : ''}
        </div>
      </div>
    </div>
  );
}

/** The "+ Log food" composer: preset chips + name/kcal/protein + Add, plus the AI
 *  describe row. Gated behind the affordance so the feed stays diary-clean. */
function Composer() {
  return (
    <div class="jcomposer">
      <div class="addcard">
        {MEAL_PRESETS.length > 0 && (
          <div class="mchips">
            {MEAL_PRESETS.map((p) => (
              <button class="mchip" onClick={() => mealActions.addPreset(p.name, p.cal, p.protein)}>
                {p.name}
                <span class="k">
                  {p.cal} · {p.protein}g
                </span>
              </button>
            ))}
          </div>
        )}
        <div class="addrow">
          <input id="meal-name" class="minp name" placeholder="Meal" aria-label="Meal name" />
          <input id="meal-cal" class="minp num" type="number" inputmode="numeric" placeholder="kcal" aria-label="Calories" />
          <input id="meal-pro" class="minp num" type="number" inputmode="numeric" placeholder="prot" aria-label="Protein (g)" />
          <button class="madd" onClick={() => mealActions.addMeal(rv('meal-name'), Number(rv('meal-cal')) || 0, Number(rv('meal-pro')) || 0)}>
            Add
          </button>
        </div>
        <div class="airow">
          <input id="meal-desc" class="minp" placeholder="or describe it — “2 eggs, oatmeal, banana”" aria-label="Describe a meal for AI estimation" />
          <button class="maibtn" onClick={() => mealActions.estimateWithAI(rv('meal-desc'))}>
            <IconSparkle class="ico" />AI
          </button>
        </div>
        <div id="meal-status" class="note" style="margin-top:6px" />
        <div id="meal-eststatus" class="note" />
      </div>
    </div>
  );
}

export function MealView() {
  useEffect(() => {
    if (!sgLoaded.value) void loadMeal();
  }, []);
  const [composerOpen, setComposerOpen] = useState(false);
  const [progOpen, setProgOpen] = useState(false);
  dataRev.value; // leaf subscription — re-derive on any meal/body change
  if (!sgLoaded.value) return <div class="empty">Loading…</div>;

  const G = sg();
  const today = dstr();
  const date = sgDate.value ?? today;
  const vm = selectMealView(G, date, today);
  const t = vm.targets;
  const eaten = vm.totals.calories;
  const period = progPeriod.value;
  const extrasOpen = sgExtrasOpen.value;

  // Calorie zone. You're GAINING, so the meaning is inverted from a diet app:
  // under maintenance is the bad state, surplus is the goal.
  // Still eating toward the target is the normal state of any day, so the ring is the
  // accent until the surplus is reached (then ok). Alarm colors are kept for alarms.
  const maintenance = toNum(G.settings.maintenance) || Math.round(t.dailyCalories * 0.81);
  const calZone = eaten < maintenance ? 'under' : eaten < t.dailyCalories ? 'at' : 'surplus';
  const calColor = calZone === 'surplus' ? 'var(--ok)' : 'var(--accent)';
  const calPill = calZone === 'under' ? 'under maintenance' : calZone === 'at' ? 'at maintenance' : 'in surplus';

  // Body: latest weigh-in, goal, smoothed pace, and the plain-language calorie call.
  const W = wk();
  const cur = currentWeight(W.bw, today);
  const goal = toNum(W.settings.bwGoal) || null;
  const slope = bodyweightSlope(W.bw, today);
  const toGoal = cur != null && goal != null ? Math.round((goal - cur) * 10) / 10 : null;
  const calT = calorieTarget(G);
  const proT = proteinTarget(G);
  const adh = calT ? adherence(G, calT, today) : 0;
  const adj = calorieAdjustment(slope, adh);
  const newTarget = calT != null ? calT + adj.deltaKcal : null;
  const advice =
    adj.verdict === 'hold'
      ? 'on pace — keep it steady'
      : adj.verdict === 'raise'
        ? `gaining slow — nudge to ${newTarget}`
        : adj.verdict === 'trim'
          ? `gaining fast — ease to ${newTarget}`
          : adj.verdict === 'hit-target'
            ? `hit ${calT} kcal first · eating ${Math.round(adh * 100)}%`
            : 'weigh in a few mornings for a pace read';
  const paceTxt = slope == null ? 'no trend yet' : `${slope >= 0 ? '+' : ''}${slope.toFixed(1)} lb/wk`;
  const paceClass = slope == null ? '' : slope > 0 ? 'up' : 'down';

  // Protein maintenance is based on your CURRENT bodyweight (~1 g/lb), so it rises
  // as you gain. The bar is the accent until it is met, then ok.
  const pMaint = cur != null && cur > 0 ? Math.round(cur) : t.proteinTarget;
  const pFrac = pMaint > 0 ? vm.totals.protein / pMaint : 0;
  const proColor = pFrac < 1 ? 'var(--accent)' : 'var(--ok)';

  // Inline progress trajectories (visible on the main screen, not hidden at the bottom)
  const bwPts = bodyweightSeries(W, 'day').filter((p) => p.key <= today).slice(-30).map((p) => p.value);
  const fuel7 = Array.from({ length: 7 }, (_, i) => {
    const d = shiftDate(date, i - 6);
    const cal = dailyCalories(G, d);
    const cls = cal <= 0 ? '' : cal >= t.dailyCalories ? 'surplus' : cal >= maintenance ? 'maint' : 'low';
    const pct = t.dailyCalories > 0 ? Math.min(100, Math.round((cal / t.dailyCalories) * 100)) : 0;
    return { d, cal, cls, pct, lbl: new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'narrow' }) };
  });
  const logged7 = fuel7.filter((x) => x.cal > 0);
  const avg7 = logged7.length ? Math.round(logged7.reduce((a, x) => a + x.cal, 0) / logged7.length) : 0;

  return (
    <>
      <PageHead title="Food & Body" />
      {/* Date scope + settings — kept compact so the budget stays the hero. */}
      <div class="log-h">
        <div class="datenav">
          <button class="mbtn" onClick={() => mealActions.changeDate('prev')} aria-label="Previous day">‹</button>
          <span class="dlabel">{dateLabel(vm.date)}</span>
          <button class="mbtn" onClick={() => mealActions.changeDate('next')} aria-label="Next day">›</button>
          {!vm.isToday && (
            <button class="mbtn" onClick={() => mealActions.changeDate('today')}>
              → Today
            </button>
          )}
        </div>
        <button class={'ex-opts' + (extrasOpen ? ' on' : '')} onClick={toggleMealExtras} aria-label="Targets and supplement" aria-pressed={extrasOpen}>
          <IconGear />
        </button>
      </div>

      {/* ── The focal budget: linear scale + protein + body ── */}
      <div class="bud-card">
        <FuelScale
          eaten={eaten}
          target={t.dailyCalories}
          maintenance={maintenance}
          color={calColor}
          calZone={calZone}
          calPill={calPill}
        />
        <div class="bud-meta">
          <MacroBar
            label="Protein"
            value={`${vm.totals.protein}g`}
            target={`${pMaint}g`}
            pct={pFrac * 100}
            colour={proColor}
            hit={pFrac >= 1}
          />
          <div class="bud-body">
            <div class="bud-body-top">
              <span class="bud-body-eyb">Body</span>
              <span class="bud-body-v">
                {cur != null ? cur : '—'}
                <small>lb</small>
              </span>
              <span class="bud-body-sub">{toGoal != null ? `${toGoal} to goal` : goal ? `goal ${goal}` : 'set a goal'}</span>
            </div>
            <div class="bud-pace">
              <span class={'bodypace ' + paceClass}>{paceTxt}</span> · {advice}
            </div>
            <div class="bodyweigh">
              <input id="bw-weigh" class="addslim-in" type="number" inputmode="decimal" placeholder="weigh in…" aria-label="Log today's weight" />
              <button
                class="addslim-btn"
                onClick={() => {
                  const v = Number(rv('bw-weigh'));
                  if (v > 0) workoutActions.logBodyweight(v);
                }}
                aria-label="Log weight"
              >
                <IconPlus />
              </button>
            </div>
          </div>
        </div>
      </div>

      {(bwPts.length >= 2 || logged7.length > 0) && (
        <div class="traj-grid">
          {bwPts.length >= 2 && (
            <div class="panel traj-card" style="margin-top:0">
              <div class="traj-top">
                <span class="m-label">30-Day Weight</span>
                <span class={`traj-delta ${slope != null ? (slope > 0 ? 'up' : slope < 0 ? 'down' : '') : ''}`}>
                  {slope != null ? `${slope >= 0 ? '+' : ''}${slope.toFixed(1)} lb/wk` : `${bwPts.length} pts`}
                </span>
              </div>
              <Sparkline values={bwPts} color={slope != null && slope < 0 ? 'var(--danger)' : 'var(--ok)'} height={42} />
            </div>
          )}
          <div class="panel traj-card" style="margin-top:0">
            <div class="traj-top">
              <span class="m-label">7-Day Intake</span>
              <span class="m-num" style="font-size:12px;color:var(--ink-2)">{avg7 ? `avg ${avg7} kcal` : 'no logs'}</span>
            </div>
            <div class="adh-bars" style="height:46px;padding-top:var(--sp-1)">
              {fuel7.map((x) => (
                <div class="adh-col" key={x.d}>
                  <div class={`adh-bar ${x.cls}`} style={{ height: `${Math.max(8, x.pct)}%` }} />
                  <span class="adh-l">{x.lbl}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {vm.issues.length > 0 && (
        <div class="note" style="margin-top:12px;color:var(--danger)">
          ⚠ {vm.issues.length} entr{vm.issues.length === 1 ? 'y needs' : 'ies need'} checking
        </div>
      )}

      {extrasOpen && <MealExtras vm={vm} />}

      {/* ── The day's feed — name left, macros right, running tally, circled delete ── */}
      <div class="sec-h">
        {vm.isToday ? 'Today' : dateLabel(vm.date)} · {vm.meals.length} meal{vm.meals.length === 1 ? '' : 's'}
      </div>
      {vm.meals.filter(notPending).length ? (
        <ul class="jfeed">
          {vm.meals.filter(notPending).map((m) => (
            <li class="jentry" key={m.id}>
              <span class="jnode" aria-hidden="true" />
              <div class="jentry-row">
                <span class="jentry-nm">
                  {m.name}
                  {m.est && (
                    <>
                      {' '}
                      <span class="mealest">est</span>
                    </>
                  )}
                </span>
                <span class="jentry-mac">{m.cal} kcal · {m.protein}g</span>
              </div>
              <button class="jentry-rm" onClick={() => mealActions.deleteMeal(m.id)} aria-label={`Remove ${m.name}`}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div class="jempty">No meals logged yet today.</div>
      )}

      {/* ── Inline "+ Log food" composer (C's position) ── */}
      <button class={'jlog-add' + (composerOpen ? ' on' : '')} onClick={() => setComposerOpen((v) => !v)} aria-expanded={composerOpen}>
        <span class="jlog-plus" aria-hidden="true">{composerOpen ? '×' : '+'}</span>
        {composerOpen ? 'Close' : 'Log food'}
      </button>
      {composerOpen && <Composer />}

      {/* ── Charts behind a toggle ── */}
      <button class={'wk-progtoggle' + (progOpen ? ' on' : '')} onClick={() => setProgOpen(!progOpen)} aria-expanded={progOpen}>
        {progOpen ? '▾' : '▸'} Progress
      </button>
      {progOpen && (
        <div class="prog">
          <ProgControls />
          <Carousel keepKey="meal">
            <Chart opts={{ kind: 'line', title: 'Calories · avg/day', points: calorieSeries(G, period), reference: calT != null ? { value: calT, label: `target ${calT}` } : null, color: 'var(--series-1)' }} />
            <Chart opts={{ kind: 'line', title: 'Protein · avg/day', points: proteinSeries(G, period), unit: 'g', reference: proT != null ? { value: proT, label: `target ${proT}` } : null, color: 'var(--series-4)' }} />
          </Carousel>
        </div>
      )}
    </>
  );
}
