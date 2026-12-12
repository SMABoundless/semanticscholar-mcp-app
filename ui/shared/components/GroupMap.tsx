import { useMemo, useRef, useState } from "preact/hooks";
import type { ClusterPapersOutput, GroupedPaper } from "../../../server/output-types";
import { formatAuthors } from "../utils/format";
import { frameFor, nearestPlace, spreadLabels } from "../utils/groups";

const WIDTH = 680;
/** How near the pointer must be to a dot, in drawing units, for the dot to answer */
const REACH = 24;

interface GroupMapProps {
  data: ClusterPapersOutput;
  /** The group whose papers are picked out; null for none */
  shown: number | null;
  /** Called with a group's number when one of its papers or its label is pressed */
  onPick: (group: number) => void;
}

interface Dot {
  member: GroupedPaper;
  group: number;
  px: number;
  py: number;
}

/**
 * The papers as dots on a flat map. One group at a time is picked out in the
 * accent colour and the rest stay grey: a dozen colours side by side cannot be
 * told apart, and a group is read by where it sits. The list of groups under
 * the map says everything the map does, so nothing depends on the pointer.
 */
export function GroupMap({ data, shown, onPick }: GroupMapProps) {
  const [hover, setHover] = useState<number>(-1);
  const svg = useRef<SVGSVGElement>(null);

  const { frame, dots, labels, seed } = useMemo(() => {
    const all = data.groups.flatMap((g) => g.papers.map((member) => ({ member, group: g.number })));
    const places = [...all.map((d) => ({ x: d.member.x, y: d.member.y })), ...(data.seed ? [{ x: data.seed.x, y: data.seed.y }] : [])];
    const frame = frameFor(places, WIDTH);
    const dots: Dot[] = all.map((d) => ({ ...d, ...frame.place(d.member.x, d.member.y) }));
    const labels = spreadLabels(data.groups.map((g) => frame.place(g.x, g.y)), 26, frame.width, frame.height);
    return { frame, dots, labels, seed: data.seed ? frame.place(data.seed.x, data.seed.y) : null };
  }, [data]);

  const toDrawing = (event: PointerEvent | MouseEvent): { px: number; py: number } | null => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || box.width === 0) return null;
    const scale = frame.width / box.width;
    return { px: (event.clientX - box.left) * scale, py: (event.clientY - box.top) * scale };
  };
  const nearest = (event: PointerEvent | MouseEvent): number => {
    const at = toDrawing(event);
    return at ? nearestPlace(dots, at.px, at.py, REACH) : -1;
  };

  const hovered = hover >= 0 ? dots[hover] : null;
  // The dots of the group picked out are drawn last, so they lie on top
  const rest = dots.filter((d) => d.group !== shown);
  const picked = dots.filter((d) => d.group === shown);

  return (
    <div class="group-map">
      <svg
        ref={svg}
        viewBox={`0 0 ${frame.width} ${frame.height}`}
        role="img"
        aria-label={`Map of ${dots.length} papers in ${data.groups.length} groups. The list of groups below gives the same information.`}
        onPointerMove={(e) => setHover(nearest(e))}
        onPointerLeave={() => setHover(-1)}
        onClick={(e) => {
          const i = nearest(e);
          if (i >= 0) onPick(dots[i].group);
        }}
      >
        {rest.map((d) => (
          <circle key={d.member.paper.id} class="map-dot" cx={d.px} cy={d.py} r={4} />
        ))}
        {picked.map((d) => (
          <circle key={d.member.paper.id} class="map-dot is-picked" cx={d.px} cy={d.py} r={5} />
        ))}
        {seed && (
          <g class="map-seed">
            <rect x={seed.px - 6} y={seed.py - 6} width={12} height={12} transform={`rotate(45 ${seed.px} ${seed.py})`} />
            <text x={seed.px + 12} y={seed.py + 4}>compared paper</text>
          </g>
        )}
        {hovered && <circle class="map-ring" cx={hovered.px} cy={hovered.py} r={8} />}
        {data.groups.map((g, i) => (
          <g
            key={g.number}
            class={`map-label${g.number === shown ? " is-picked" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              onPick(g.number);
            }}
          >
            <circle cx={labels[i].px} cy={labels[i].py} r={11} />
            <text x={labels[i].px} y={labels[i].py + 4} text-anchor="middle">{g.number}</text>
          </g>
        ))}
      </svg>
      {hovered && (
        <div
          class="map-tip"
          role="status"
          style={{
            left: `${Math.min(Math.max((hovered.px / frame.width) * 100, 18), 82)}%`,
            ...(hovered.py > frame.height / 2 ? { bottom: `${100 - ((hovered.py - 14) / frame.height) * 100}%` } : { top: `${((hovered.py + 14) / frame.height) * 100}%` }),
          }}
        >
          <strong>{hovered.member.paper.title}</strong>
          <span>
            {formatAuthors(hovered.member.paper, 2)}
            {hovered.member.paper.year ? ` · ${hovered.member.paper.year}` : ""} · group {hovered.group}
          </span>
        </div>
      )}
    </div>
  );
}
