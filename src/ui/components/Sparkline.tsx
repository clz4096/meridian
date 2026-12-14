/**
 * Compact inline SVG sparkline with optional area gradient and current-value marker.
 * Pure presentation: returns null when fewer than 1 point is supplied.
 */
import { useId } from 'preact/hooks';

export interface SparklineProps {
  values: readonly number[];
  color?: string;
  height?: number;
  fill?: boolean;
  label?: string;
}

export function Sparkline({
  values,
  color = 'var(--accent)',
  height = 36,
  fill = true,
  label,
}: SparklineProps) {
  const uid = useId().replace(/[^a-z0-9]/gi, '');
  if (values.length === 0) return null;

  const w = 120;
  const h = height;
  const padY = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;

  const pts: Array<[number, number]> =
    values.length === 1
      ? [[0, h / 2], [w, h / 2]]
      : values.map((v, i) => [
          (i / (values.length - 1)) * w,
          span > 0 ? h - padY - ((v - min) / span) * (h - padY * 2) : h / 2,
        ]);

  const line = pts
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;
  const last = pts[pts.length - 1]!;
  const gid = `sp-${uid}`;

  return (
    <svg
      class="m-spark"
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: '100%', height: `${h}px`, display: 'block', overflow: 'visible' }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
    >
      {fill && (
        <>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color={color} stop-opacity="0.24" />
              <stop offset="100%" stop-color={color} stop-opacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gid})`} stroke="none" />
        </>
      )}
      <path
        d={line}
        fill="none"
        stroke={color}
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx={last[0].toFixed(1)} cy={last[1].toFixed(1)} r="2.6" fill={color} />
    </svg>
  );
}
