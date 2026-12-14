/**
 * Approachable, academic exercise instructions and visual progression guides.
 *
 * Keeps technical precision without unexplained gym acronyms: every lift shows
 * how weight-and-rep progression works from session to session alongside a
 * biomechanical schematic and 3-step execution checklist.
 */
import type { ExercisePlan } from '@/core/types';
import { REP_RANGE, SUPERSETS, unitOf } from '@/features/workout/program';
import { displayExercise } from '@/ui/actions';

export type DiagramKind =
  | 'bench-press'
  | 'lat-pulldown'
  | 'db-row'
  | 'leg-press'
  | 'split-squat'
  | 'leg-ext'
  | 'calf-raise'
  | 'hip-abd'
  | 'hip-add'
  | 'tricep-push'
  | 'bicep-curl'
  | 'treadmill';

export interface GuideSpec {
  diagram: DiagramKind;
  focus: string;
  setup: string;
  execution: string;
  avoid: string;
}

const GUIDES: Record<string, GuideSpec> = {
  'Bench Press': {
    diagram: 'bench-press',
    focus: 'Chest, front shoulders & triceps · Horizontal press',
    setup: 'Eyes under the bar, feet flat on the floor, shoulder blades pulled down and together into the bench.',
    execution: 'Lower under a 2–3 second count to the lower chest with elbows ~45° from your ribs; press back toward shoulder height.',
    avoid: 'Do not flare elbows out to 90° or bounce the bar off your sternum.',
  },
  'Dumbbell Floor Press': {
    diagram: 'bench-press',
    focus: 'Chest & triceps · Floor-limited press',
    setup: 'Lie on your back with knees bent, feet planted, and upper arms resting cleanly before the first rep.',
    execution: 'Press dumbbells straight above the mid-chest until arms lock, then lower smoothly until triceps lightly touch the floor.',
    avoid: 'Do not drop elbows hard onto the floor; pause lightly with tension before driving up.',
  },
  'Lat Pulldown': {
    diagram: 'lat-pulldown',
    focus: 'Upper back (latissimus dorsi) & biceps · Vertical pull',
    setup: 'Lock thighs snug under the pad, grip just outside shoulder width, and brace a slight ~15° lean back.',
    execution: 'Drive elbows downward toward your hips until the bar nears your upper chest, then control a full overhead stretch.',
    avoid: 'Do not swing your torso backward or pull behind your neck.',
  },
  'One-Arm Dumbbell Row': {
    diagram: 'db-row',
    focus: 'Mid/upper back · Unilateral horizontal pull',
    setup: 'Brace one hand and knee on a bench with a flat neutral spine; let the working arm hang long.',
    execution: 'Pull the dumbbell smoothly in a short arc toward your hip pocket (not straight up to the shoulder), pausing briefly at the top.',
    avoid: 'Do not twist your ribcage or yank the weight with lower-back momentum.',
  },
  'Leg Press': {
    diagram: 'leg-press',
    focus: 'Quadriceps & glutes · Guided lower-body press',
    setup: 'Seat pelvis and lower back flat against the pad; place feet hip-width apart midway up the sled.',
    execution: 'Lower until knees bend around 90° while hips stay glued to the pad, then drive evenly through midfoot and heel.',
    avoid: 'Do not lock knees forcefully at the top or let your tailbone curl off the seat at the bottom.',
  },
  'Goblet Squat': {
    diagram: 'split-squat',
    focus: 'Quadriceps & glutes · Counterbalanced squat',
    setup: 'Hold a single dumbbell vertically tight against your upper chest, stance slightly wider than hips.',
    execution: 'Sit hips down between your knees for 2–3 seconds while torso stays tall; push the floor away evenly.',
    avoid: 'Do not let knees cave inward or heels peel off the floor.',
  },
  'Bulgarian Split Squat': {
    diagram: 'split-squat',
    focus: 'Quadriceps & glutes · Single-leg compound',
    setup: 'Rest back instep behind you on a bench; step forward far enough so your front shin stays near vertical at the bottom.',
    execution: 'Lower your back knee straight down under a slight forward torso lean, then drive through the front midfoot.',
    avoid: 'Do not push off the back toes; at least 85% of the work should stay on the front leg.',
  },
  'Leg Extension': {
    diagram: 'leg-ext',
    focus: 'Quadriceps · Isolated knee extension',
    setup: 'Align your knee joint directly with the machine pivot axle; set the ankle pad just above the top of your shoes.',
    execution: 'Smoothly extend until legs are straight, hold for 2 full seconds at peak contraction, and lower over 2–3 seconds.',
    avoid: 'Do not kick the pad upward with momentum or lift your hips off the seat.',
  },
  'Leg Extension (Bench)': {
    diagram: 'leg-ext',
    focus: 'Quadriceps · Bench-attachment knee extension',
    setup: 'Center knees on the edge of the bench pivot and hook shins squarely behind the roller pad.',
    execution: 'Extend evenly until straight, pause 2 seconds at the top squeeze, and control the descent.',
    avoid: 'Do not swing your torso backward to cheat the last few degrees of lockout.',
  },
  'Calf Raise (Machine)': {
    diagram: 'calf-raise',
    focus: 'Calves (gastrocnemius & soleus) · Ankle plantarflexion',
    setup: 'Place balls of both feet squarely on the block edge with heels free to drop below horizontal.',
    execution: 'Pause 1 second in the deep bottom stretch, press straight up onto the big-toe ball of your foot, and squeeze at peak height.',
    avoid: 'Do not bounce quickly out of the bottom—elastic rebound steals tension from the calf.',
  },
  'Single-Leg Calf Raise': {
    diagram: 'calf-raise',
    focus: 'Calves · Unilateral ankle extension',
    setup: 'Stand with the ball of one foot on a step edge, holding a dumbbell in the same-side hand and light balance with the other.',
    execution: 'Drop heel below the step for a full 1-second stretch, then rise tall over the big toe without bending your knee.',
    avoid: 'Do not rush the lowering phase or cut the bottom stretch short.',
  },
  'Standing Dumbbell Calf Raise': {
    diagram: 'calf-raise',
    focus: 'Calves · Bilateral ankle extension',
    setup: 'Balls of feet on a stable block or plate edge, dumbbells held neutrally at your sides.',
    execution: 'Lower slowly to full heel drop, pause briefly, and press smoothly to full height.',
    avoid: 'Do not bend knees to assist the lift.',
  },
  'Hip Abduction': {
    diagram: 'hip-abd',
    focus: 'Outer glutes (gluteus medius) · Seated thigh opening',
    setup: 'Sit upright against the backrest with outer thighs resting comfortably inside the knee pads.',
    execution: 'Press knees outward smoothly until outer glutes reach full contraction, pause briefly, and return with control.',
    avoid: 'Do not slam the weight stack down or rock forward with your upper body.',
  },
  'Cable Hip Abduction': {
    diagram: 'hip-abd',
    focus: 'Outer glutes · Standing cable abduction',
    setup: 'Attach ankle cuff to a low pulley, stand sideways holding the upright post, and cross the working leg slightly forward.',
    execution: 'Sweep the working leg straight out to the side ~30–40° without leaning away, then lower slowly.',
    avoid: 'Do not hike your hip upward or tilt your torso sideways to get more range.',
  },
  'Standing Side Leg Raise': {
    diagram: 'hip-abd',
    focus: 'Outer glutes · Controlled abduction',
    setup: 'Stand tall holding a wall or chair lightly for balance with toes pointing straight forward.',
    execution: 'Lift the outside leg cleanly out to the side with a steady 2-second return.',
    avoid: 'Do not roll your toes upward toward the ceiling.',
  },
  'Hip Adduction': {
    diagram: 'hip-add',
    focus: 'Inner thighs (adductors) · Seated thigh closing',
    setup: 'Adjust the lever range so thighs begin comfortably wide without straining your groin; sit tall against the pad.',
    execution: 'Squeeze both pads smoothly together, hold 1 second at closed contact, and open slowly into the stretch.',
    avoid: 'Do not snap into the wide stretch position faster than your hips tolerate.',
  },
  'Cable Hip Adduction': {
    diagram: 'hip-add',
    focus: 'Inner thighs · Standing cable adduction',
    setup: 'Cuff on low pulley facing sideways with the working leg closest to the stack; brace the frame with your inside hand.',
    execution: 'Draw the cuffed leg smoothly across in front of your standing leg, then return slowly under cable tension.',
    avoid: 'Do not rotate your pelvis or torso as the leg crosses.',
  },
  'Sumo Goblet Squat': {
    diagram: 'split-squat',
    focus: 'Inner thighs & glutes · Wide-stance squat',
    setup: 'Stand ~1.5× shoulder width with toes turned out ~35°; hold weight vertically at chest height.',
    execution: 'Track knees out over toes as you descend tall, pause softly, and drive through full foot contact.',
    avoid: 'Do not allow knees to collapse inward toward your arches.',
  },
  'Tricep Pushdown (Rope)': {
    diagram: 'tricep-push',
    focus: 'Triceps · Fixed-elbow cable extension',
    setup: 'Stand facing the high pulley with a neutral grip on the rope; pin upper arms vertically tight against your ribs.',
    execution: 'Extend forearms straight down and spread the rope ends slightly outward at lockout without moving your shoulders.',
    avoid: 'Do not let elbows drift forward or lean your bodyweight onto the rope.',
  },
  'Overhead Dumbbell Extension': {
    diagram: 'tricep-push',
    focus: 'Triceps (long head) · Overhead extension',
    setup: 'Seated or standing tall with ribs braced; press one dumbbell overhead holding the top plate with both hands.',
    execution: 'Keeping elbows pointing forward and relatively narrow, bend deep behind your head, then extend to lockout.',
    avoid: 'Do not arch your lower back excessively as weight goes behind your head.',
  },
  'Bicep Curl (Pulley)': {
    diagram: 'bicep-curl',
    focus: 'Biceps & forearms · Constant-tension cable curl',
    setup: 'Face the low pulley with arms at your sides, elbows slightly ahead of ribs, and palms facing upward.',
    execution: 'Curl forearms smoothly toward shoulder height without raising elbows forward, then lower under full tension to straight arms.',
    avoid: 'Do not swing your lower back or shrug your shoulders at the top.',
  },
  'Bicep Curl (Dumbbell)': {
    diagram: 'bicep-curl',
    focus: 'Biceps & brachialis · Unilateral curl',
    setup: 'Stand tall with dumbbells resting at your sides and shoulders relaxed down.',
    execution: 'Keep elbows quiet beside your ribs while rotating palms upward to shoulder height, then lower cleanly over 2–3 seconds.',
    avoid: 'Do not lean back or heave elbows forward to finish the top half.',
  },
  Treadmill: {
    diagram: 'treadmill',
    focus: 'Aerobic ceiling & stamina · Interval & incline conditioning',
    setup: 'Keep posture tall, gaze forward (not down at the console), and avoid gripping the handrails tightly.',
    execution: 'Hard days cycle brisk walk/jog blocks to elevate heart rate sustainably; easy days maintain a steady incline walk pace.',
    avoid: 'Do not turn intervals into all-out sprints—sustainable steady effort lets you finish every block cleanly.',
  },
};

const TONE_LINE = 'rgba(226, 232, 240, 0.78)';
const TONE_MUTE = 'rgba(148, 163, 184, 0.36)';
const TONE_GREEN = '#34D399';
const TONE_GOLD = '#F4C430';

export function MovementDiagram({ kind }: { kind: DiagramKind }) {
  return (
    <svg class="ex-diagram" viewBox="0 0 220 116" role="img" aria-label={`Movement schematic: ${kind}`}>
      <defs>
        <marker id={`arr-g-${kind}`} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M1 1.5 L6.5 4 L1 6.5 z" fill={TONE_GREEN} />
        </marker>
        <marker id={`arr-y-${kind}`} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M1 1.5 L6.5 4 L1 6.5 z" fill={TONE_GOLD} />
        </marker>
      </defs>

      {/* Subtle architectural baseline grid */}
      <line x1="12" y1="100" x2="208" y2="100" stroke={TONE_MUTE} stroke-width="1" />

      {kind === 'bench-press' && (
        <>
          {/* Bench & supports */}
          <rect x="38" y="68" width="128" height="8" rx="2" fill="rgba(148,163,184,0.18)" stroke={TONE_MUTE} />
          <line x1="56" y1="76" x2="56" y2="100" stroke={TONE_MUTE} stroke-width="2" />
          <line x1="146" y1="76" x2="146" y2="100" stroke={TONE_MUTE} stroke-width="2" />
          {/* Lifter profile: head, torso, feet planted */}
          <circle cx="56" cy="56" r="7" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <path d="M64 62 Q92 56 128 65 L154 68 L170 98" fill="none" stroke={TONE_LINE} stroke-width="2.2" stroke-linecap="round" />
          {/* Bar path arrow */}
          <line x1="100" y1="54" x2="88" y2="24" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} marker-start={`url(#arr-g-${kind})`} />
          <line x1="76" y1="22" x2="100" y2="22" stroke={TONE_GOLD} stroke-width="3" stroke-linecap="round" />
          <text x="116" y="34" fill={TONE_LINE} font-size="8.5" font-family="ui-monospace, monospace">~45° elbows</text>
          <text x="116" y="45" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">arc to lock</text>
        </>
      )}

      {kind === 'lat-pulldown' && (
        <>
          {/* Frame + seat + thigh pad */}
          <line x1="110" y1="12" x2="110" y2="24" stroke={TONE_MUTE} stroke-width="2" />
          <line x1="68" y1="26" x2="152" y2="26" stroke={TONE_GOLD} stroke-width="2.5" stroke-linecap="round" />
          <rect x="86" y="84" width="48" height="7" rx="2" fill="rgba(148,163,184,0.18)" stroke={TONE_MUTE} />
          <rect x="82" y="68" width="56" height="5" rx="2" fill="rgba(148,163,184,0.28)" />
          {/* Torso + wide elbows driving down */}
          <circle cx="110" cy="40" r="6.5" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="110" y1="48" x2="110" y2="83" stroke={TONE_LINE} stroke-width="2.4" stroke-linecap="round" />
          <polyline points="72,26 84,52 104,54" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <polyline points="148,26 136,52 116,54" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="64" y1="30" x2="72" y2="54" stroke={TONE_GREEN} stroke-width="1.8" marker-end={`url(#arr-g-${kind})`} />
          <line x1="156" y1="30" x2="148" y2="54" stroke={TONE_GREEN} stroke-width="1.8" marker-end={`url(#arr-g-${kind})`} />
          <text x="148" y="70" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">drive elbows</text>
          <text x="148" y="81" fill={TONE_LINE} font-size="8.5" font-family="ui-monospace, monospace">to ribs</text>
        </>
      )}

      {kind === 'db-row' && (
        <>
          <rect x="36" y="72" width="112" height="7" rx="2" fill="rgba(148,163,184,0.18)" stroke={TONE_MUTE} />
          <line x1="48" y1="79" x2="48" y2="100" stroke={TONE_MUTE} stroke-width="2" />
          <line x1="136" y1="79" x2="136" y2="100" stroke={TONE_MUTE} stroke-width="2" />
          {/* Neutral flat spine + support */}
          <circle cx="152" cy="42" r="6.5" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="80" y1="44" x2="144" y2="44" stroke={TONE_LINE} stroke-width="2.4" stroke-linecap="round" />
          <line x1="140" y1="45" x2="134" y2="72" stroke={TONE_LINE} stroke-width="1.8" />
          <polyline points="82,45 96,72 86,98" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="120" y1="45" x2="112" y2="78" stroke={TONE_MUTE} stroke-dasharray="3 2" />
          <path d="M112 78 Q94 68 88 52" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
          <circle cx="112" cy="82" r="4" fill={TONE_GOLD} />
          <text x="34" y="34" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">arc toward hip</text>
        </>
      )}

      {kind === 'leg-press' && (
        <>
          {/* Angled sled rail */}
          <line x1="94" y1="88" x2="178" y2="26" stroke={TONE_MUTE} stroke-width="2" stroke-dasharray="4 3" />
          {/* Footplate + seat */}
          <line x1="150" y1="18" x2="174" y2="48" stroke={TONE_GOLD} stroke-width="3.5" stroke-linecap="round" />
          <path d="M48 48 L64 82 L106 86" fill="none" stroke={TONE_MUTE} stroke-width="3" stroke-linecap="round" />
          {/* Lifter torso & knee flexion */}
          <circle cx="52" cy="36" r="6.5" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="58" y1="44" x2="72" y2="78" stroke={TONE_LINE} stroke-width="2.2" />
          <polyline points="72,78 118,52 160,34" fill="none" stroke={TONE_LINE} stroke-width="2.2" />
          <circle cx="118" cy="52" r="3" fill={TONE_GOLD} />
          <line x1="126" y1="68" x2="162" y2="42" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
          <text x="128" y="88" fill={TONE_LINE} font-size="8.5" font-family="ui-monospace, monospace">hips stay flat</text>
          <text x="82" y="34" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">~90° knee bend</text>
        </>
      )}

      {kind === 'split-squat' && (
        <>
          <rect x="30" y="70" width="38" height="30" rx="2" fill="rgba(148,163,184,0.16)" stroke={TONE_MUTE} />
          <circle cx="118" cy="24" r="6.5" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          {/* Tall slightly inclined torso */}
          <line x1="115" y1="32" x2="108" y2="62" stroke={TONE_LINE} stroke-width="2.4" stroke-linecap="round" />
          {/* Front leg shin near vertical */}
          <polyline points="108,62 142,64 144,98" fill="none" stroke={TONE_LINE} stroke-width="2.2" />
          {/* Back leg on bench */}
          <polyline points="108,62 94,82 58,70" fill="none" stroke={TONE_MUTE} stroke-width="2" />
          <line x1="128" y1="42" x2="128" y2="80" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} marker-start={`url(#arr-g-${kind})`} />
          <text x="148" y="82" fill={TONE_LINE} font-size="8.5" font-family="ui-monospace, monospace">vertical shin</text>
          <text x="140" y="50" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">drop straight</text>
        </>
      )}

      {kind === 'leg-ext' && (
        <>
          {/* Seat */}
          <path d="M56 38 L66 72 L114 72" fill="none" stroke={TONE_MUTE} stroke-width="3" stroke-linecap="round" />
          <circle cx="62" cy="24" r="6.5" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="65" y1="32" x2="74" y2="68" stroke={TONE_LINE} stroke-width="2.2" />
          <line x1="74" y1="68" x2="112" y2="68" stroke={TONE_LINE} stroke-width="2.2" />
          {/* Pivot dot aligned with knee */}
          <circle cx="112" cy="68" r="4" fill={TONE_GOLD} />
          {/* Lower leg start vs lockout */}
          <line x1="112" y1="68" x2="114" y2="96" stroke={TONE_MUTE} stroke-dasharray="3 2" stroke-width="1.8" />
          <line x1="112" y1="68" x2="152" y2="68" stroke={TONE_LINE} stroke-width="2.4" />
          <circle cx="146" cy="68" r="4" fill="none" stroke={TONE_GOLD} stroke-width="2" />
          <path d="M120 94 Q148 92 152 74" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
          <text x="130" y="54" fill={TONE_GOLD} font-size="8.5" font-family="ui-monospace, monospace">2s top pause</text>
          <text x="128" y="34" fill={TONE_LINE} font-size="8.5" font-family="ui-monospace, monospace">align knee axis</text>
        </>
      )}

      {kind === 'calf-raise' && (
        <>
          {/* Step block */}
          <rect x="64" y="76" width="54" height="24" rx="2" fill="rgba(148,163,184,0.22)" stroke={TONE_MUTE} />
          {/* Lower leg vertical */}
          <line x1="108" y1="22" x2="108" y2="68" stroke={TONE_LINE} stroke-width="2.4" />
          {/* Heel dropped vs raised */}
          <polyline points="108,68 128,88 102,75" fill="none" stroke={TONE_MUTE} stroke-dasharray="3 2" stroke-width="1.8" />
          <polyline points="108,68 128,58 104,74" fill="none" stroke={TONE_LINE} stroke-width="2.2" />
          <line x1="146" y1="88" x2="146" y2="54" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} marker-start={`url(#arr-g-${kind})`} />
          <text x="154" y="64" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">tall push</text>
          <text x="154" y="88" fill={TONE_GOLD} font-size="8.5" font-family="ui-monospace, monospace">1s stretch</text>
        </>
      )}

      {(kind === 'hip-abd' || kind === 'hip-add') && (
        <>
          {/* Top-down pelvis & femur abduction/adduction arc */}
          <rect x="76" y="78" width="68" height="14" rx="4" fill="rgba(148,163,184,0.2)" stroke={TONE_MUTE} />
          <circle cx="94" cy="74" r="3" fill={TONE_GOLD} />
          <circle cx="126" cy="74" r="3" fill={TONE_GOLD} />
          {/* Closed thighs */}
          <line x1="94" y1="74" x2="102" y2="30" stroke={TONE_LINE} stroke-width="2" />
          <line x1="126" y1="74" x2="118" y2="30" stroke={TONE_LINE} stroke-width="2" />
          {/* Open thighs */}
          <line x1="94" y1="74" x2="64" y2="38" stroke={TONE_MUTE} stroke-dasharray="3 2" stroke-width="2" />
          <line x1="126" y1="74" x2="156" y2="38" stroke={TONE_MUTE} stroke-dasharray="3 2" stroke-width="2" />
          {kind === 'hip-abd' ? (
            <>
              <path d="M96 34 Q82 32 70 40" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
              <path d="M124 34 Q138 32 150 40" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
              <text x="64" y="20" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">open smoothly (outer glutes)</text>
            </>
          ) : (
            <>
              <path d="M70 40 Q82 32 96 34" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
              <path d="M150 40 Q138 32 124 34" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
              <text x="66" y="20" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">squeeze inward (inner thigh)</text>
            </>
          )}
        </>
      )}

      {kind === 'tricep-push' && (
        <>
          <circle cx="88" cy="24" r="6.5" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="88" y1="32" x2="88" y2="76" stroke={TONE_LINE} stroke-width="2.4" />
          <line x1="88" y1="76" x2="86" y2="100" stroke={TONE_LINE} stroke-width="2" />
          {/* Pinned upper arm + fixed elbow pivot */}
          <line x1="88" y1="36" x2="94" y2="56" stroke={TONE_LINE} stroke-width="2.2" />
          <circle cx="94" cy="56" r="3.5" fill={TONE_GOLD} />
          {/* Start vs bottom extension */}
          <line x1="94" y1="56" x2="122" y2="48" stroke={TONE_MUTE} stroke-dasharray="3 2" stroke-width="1.8" />
          <line x1="94" y1="56" x2="102" y2="84" stroke={TONE_LINE} stroke-width="2.2" />
          <line x1="126" y1="14" x2="122" y2="48" stroke={TONE_MUTE} stroke-width="1.5" />
          <path d="M126 52 Q124 74 108 84" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
          <text x="132" y="64" fill={TONE_GOLD} font-size="8.5" font-family="ui-monospace, monospace">pin elbow at ribs</text>
          <text x="132" y="76" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">full lockout</text>
        </>
      )}

      {kind === 'bicep-curl' && (
        <>
          <circle cx="88" cy="24" r="6.5" fill="none" stroke={TONE_LINE} stroke-width="1.8" />
          <line x1="88" y1="32" x2="88" y2="76" stroke={TONE_LINE} stroke-width="2.4" />
          <line x1="88" y1="76" x2="88" y2="100" stroke={TONE_LINE} stroke-width="2" />
          <line x1="88" y1="36" x2="94" y2="58" stroke={TONE_LINE} stroke-width="2.2" />
          <circle cx="94" cy="58" r="3.5" fill={TONE_GOLD} />
          <line x1="94" y1="58" x2="98" y2="86" stroke={TONE_MUTE} stroke-dasharray="3 2" stroke-width="1.8" />
          <line x1="94" y1="58" x2="118" y2="38" stroke={TONE_LINE} stroke-width="2.2" />
          <path d="M106 84 Q126 68 122 44" fill="none" stroke={TONE_GREEN} stroke-width="2" marker-end={`url(#arr-g-${kind})`} />
          <text x="130" y="58" fill={TONE_GREEN} font-size="8.5" font-family="ui-monospace, monospace">curl without swing</text>
          <text x="130" y="70" fill={TONE_GOLD} font-size="8.5" font-family="ui-monospace, monospace">control descent</text>
        </>
      )}

      {kind === 'treadmill' && (
        <>
          {/* Interval blocks timeline */}
          <rect x="24" y="72" width="24" height="24" rx="2" fill="rgba(148,163,184,0.22)" />
          <rect x="54" y="42" width="26" height="54" rx="2" fill="rgba(52,211,153,0.35)" stroke={TONE_GREEN} />
          <rect x="86" y="68" width="16" height="28" rx="2" fill="rgba(148,163,184,0.22)" />
          <rect x="108" y="42" width="26" height="54" rx="2" fill="rgba(52,211,153,0.35)" stroke={TONE_GREEN} />
          <rect x="140" y="68" width="16" height="28" rx="2" fill="rgba(148,163,184,0.22)" />
          <rect x="162" y="42" width="26" height="54" rx="2" fill="rgba(52,211,153,0.35)" stroke={TONE_GREEN} />
          <text x="24" y="28" fill={TONE_LINE} font-size="8.5" font-family="ui-monospace, monospace">Warm · 4× Interval / Recovery · Cool</text>
        </>
      )}
    </svg>
  );
}

/** Visual rep-range ladder showing where today sits and what earns the next weight increase. */
export function RepLadder({ exercise, plan }: { exercise: string; plan: ExercisePlan }) {
  const unit = unitOf(exercise);
  const lo = plan.repLow ?? REP_RANGE[exercise]?.lo;
  const hi = plan.repHigh;
  if (lo == null || !(hi > lo)) return null;

  const isLightBench = exercise === 'Bench Press' && plan.day === 'B';
  // Keep ladder compact cleanly when span > 7 (e.g. 12..20 shows key step nodes).
  const span = hi - lo + 1;
  const steps: number[] =
    span <= 7
      ? Array.from({ length: span }, (_, i) => lo + i)
      : [lo, Math.round(lo + (hi - lo) * 0.33), Math.round(lo + (hi - lo) * 0.67), hi];

  const target = plan.top.reps;

  return (
    <div class="rep-ladder-wrap">
      <div class="rep-ladder-head">
        <span class="m-label">{isLightBench ? 'Light Technique Practice' : 'Session-to-Session Progression'}</span>
        <span class="rep-ladder-goal">
          {isLightBench ? '85% of heavy top weight' : `${hi} reps → +${plan.incr} ${unit}`}
        </span>
      </div>
      <div class="rep-ladder" aria-label={`Target ${target} reps within ${lo} to ${hi} rep range`}>
        {steps.map((r, i) => {
          const isTarget = !isLightBench && r === target;
          const isPassed = !isLightBench && r < target;
          const isCap = !isLightBench && r === hi;
          return (
            <div class="rep-step-item" key={r}>
              {i > 0 && <span class={`rep-link ${isPassed || isTarget ? 'on' : ''}`} />}
              <span class={`rep-node ${isTarget ? 'now' : isPassed ? 'past' : ''} ${isCap ? 'cap' : ''}`}>
                {r}
                {isCap ? '↑' : ''}
              </span>
            </div>
          );
        })}
      </div>
      <p class="rep-ladder-note">
        {isLightBench
          ? `Day B reinforces bar speed and technique with ${plan.backs.length + 1} moderate sets (${lo}–${hi} reps). Stop with 2–3 reps in reserve; heavy progression resumes next Day A.`
          : `Today’s target is ${target} clean reps at ${plan.top.weight} ${unit}. Hold this weight until you complete all working sets cleanly at ${hi} reps—then weight increases by +${plan.incr} ${unit} and reps restart at ${lo}.`}
      </p>
    </div>
  );
}

/** Combined technique schematic, 3-cue form guide, and progression explanation inside ExerciseDetail. */
export function FormAndProgressionGuide({
  exercise,
  plan,
}: {
  exercise: string;
  plan: ExercisePlan | null;
}) {
  const guide = GUIDES[exercise];
  if (!guide && (!plan || plan.cardio)) return null;
  const superset = SUPERSETS[exercise];

  return (
    <section class="panel ex-guide" aria-label="Technique and progression guide">
      {plan && !plan.cardio && <RepLadder exercise={exercise} plan={plan} />}
      {guide && (
        <div class={plan && !plan.cardio ? 'ex-guide-body spaced' : 'ex-guide-body'}>
          <div class="traj-top" style="align-items:baseline;margin-bottom:var(--sp-2)">
            <span class="m-label">How to Perform Correctly</span>
            <span class="ex-guide-focus">{guide.focus}</span>
          </div>
          <div class="ex-guide-grid">
            <MovementDiagram kind={guide.diagram} />
            <dl class="ex-cues">
              <div>
                <dt>Setup</dt>
                <dd>{guide.setup}</dd>
              </div>
              <div>
                <dt>Execution</dt>
                <dd>{guide.execution}</dd>
              </div>
              <div>
                <dt>Watch out</dt>
                <dd>{guide.avoid}</dd>
              </div>
              {superset && (
                <div>
                  <dt>Pairing</dt>
                  <dd>Alternates back-to-back with {displayExercise(superset)} to save gym time without losing upper/lower recovery.</dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      )}
    </section>
  );
}

/** Expandable overview at the top of WorkoutView explaining double progression & auto-deloads. */
export function ProgressionPrimer() {
  return (
    <details class="panel prog-primer">
      <summary class="prog-primer-sum">
        <div>
          <span class="m-label">Program Guide</span>
          <div class="prog-primer-t">How progression &amp; technique work day to day</div>
        </div>
        <span class="prog-primer-chev" aria-hidden="true">▾</span>
      </summary>
      <div class="prog-primer-body">
        <svg class="prog-flow-svg" viewBox="0 0 320 68" role="img" aria-label="Double progression cycle diagram">
          <rect x="4" y="8" width="92" height="52" rx="4" fill="rgba(255,255,255,0.03)" stroke="rgba(226,232,240,0.22)" />
          <text x="14" y="25" fill="#94A3B8" font-size="8" font-family="ui-monospace, monospace">1 · BUILD REPS</text>
          <text x="14" y="40" fill="#F8FAFC" font-size="10" font-weight="600">Hold weight,</text>
          <text x="14" y="52" fill="#CBD5E1" font-size="9.5">add +1 rep / day</text>

          <path d="M98 34 L112 34" stroke="#34D399" stroke-width="1.8" />
          <polygon points="110,30 116,34 110,38" fill="#34D399" />

          <rect x="116" y="8" width="92" height="52" rx="4" fill="rgba(52,211,153,0.08)" stroke="rgba(52,211,153,0.4)" />
          <text x="126" y="25" fill="#34D399" font-size="8" font-family="ui-monospace, monospace">2 · HIT CEILING</text>
          <text x="126" y="40" fill="#F8FAFC" font-size="10" font-weight="600">Reach top reps,</text>
          <text x="126" y="52" fill="#CBD5E1" font-size="9.5">step up load +1</text>

          <path d="M210 34 L224 34" stroke="#F4C430" stroke-width="1.8" />
          <polygon points="222,30 228,34 222,38" fill="#F4C430" />

          <rect x="228" y="8" width="88" height="52" rx="4" fill="rgba(244,196,48,0.07)" stroke="rgba(244,196,48,0.35)" />
          <text x="238" y="25" fill="#F4C430" font-size="8" font-family="ui-monospace, monospace">3 · READAPT</text>
          <text x="238" y="40" fill="#F8FAFC" font-size="10" font-weight="600">14+ days off:</text>
          <text x="238" y="52" fill="#CBD5E1" font-size="9.5">-10% ease back</text>
        </svg>
        <div class="prog-primer-cols">
          <div>
            <strong>1. Double Progression:</strong> Keep weight constant and try to beat your previous rep count by 1 clean rep each workout until you reach the upper bound of the exercise’s rep range. Only then does weight increase, dropping reps back to the lower bound.
          </div>
          <div>
            <strong>2. Form Standard:</strong> Lower weight slowly (~2–3 seconds), move through the full comfortable range of motion, and finish most sets with 1–2 good reps left in reserve rather than sacrificing posture.
          </div>
          <div>
            <strong>3. Built-in Recovery:</strong> Bench Press alternates Heavy (5–8 reps) and Light technique (~85% for 8–10 reps) days. After missing 14+ days on any lift, the first return session eases load ~10% so strength rebounds smoothly.
          </div>
        </div>
      </div>
    </details>
  );
}
