import { useEffect, useMemo, useRef, useState } from "react";
import { buildSmoke, SMOKE_OPACITY, train, viaduct, VB_H, VB_W, type Shape, type SmokeResult } from "./engraving";

const WORD = "DecoDoc";
const CROP_TOP = 70;
const FONT = '700 164px "Lora", "Playfair Display", Georgia, serif';

const STROKES: Record<Shape["w"], number> = { bold: 1.5, mid: 1.05, fine: 0.75, hair: 0.55 };

function ShapeList({ shapes }: { shapes: Shape[] }) {
  return (
    <>
      {shapes.map((s, i) => (
        <path
          key={i}
          d={s.d}
          fill={s.fill ? "var(--footer-bg)" : "none"}
          stroke="currentColor"
          strokeWidth={STROKES[s.w]}
          strokeOpacity={s.opacity}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </>
  );
}

/** Narrow screens get a viewBox cropped to the train and the smoke lettering. */
function useCompact() {
  const query = "(max-width: 720px)";
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const onChange = () => setCompact(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return compact;
}

export function EngravedTrainScene() {
  const ref = useRef<HTMLDivElement>(null);
  const [smoke, setSmoke] = useState<SmokeResult | null>(null);
  const [revealed, setRevealed] = useState(false);
  const compact = useCompact();

  const bridge = useMemo(() => viaduct(), []);
  const engine = useMemo(() => train(), []);

  const [near, setNear] = useState(false);
  const [inView, setInView] = useState(false);

  // Watch the footer: "near" starts building the smoke ahead of time, "inView" plays the reveal.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      setInView(true);
      return;
    }
    const nearIo = new IntersectionObserver(([e]) => e?.isIntersecting && (setNear(true), nearIo.disconnect()), {
      rootMargin: "800px 0px",
    });
    const viewIo = new IntersectionObserver(([e]) => e?.isIntersecting && (setInView(true), viewIo.disconnect()), {
      threshold: 0.2,
    });
    nearIo.observe(el);
    viewIo.observe(el);
    return () => {
      nearIo.disconnect();
      viewIo.disconnect();
    };
  }, []);

  // Build the lettered smoke (~100ms) off the critical path: once the footer is near, the serif
  // font is ready (so glyphs measure correctly) and the browser is idle.
  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let idleId: number | undefined;
    const build = () => {
      if (!cancelled) setSmoke(buildSmoke(WORD, FONT));
    };
    const schedule = () => {
      if (cancelled) return;
      if (typeof window.requestIdleCallback === "function") idleId = window.requestIdleCallback(build, { timeout: 1200 });
      else idleId = window.setTimeout(build, 0);
    };
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (fonts?.load) fonts.load(FONT, WORD).then(schedule, schedule);
    else schedule();
    return () => {
      cancelled = true;
      if (idleId !== undefined) {
        if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId);
        else window.clearTimeout(idleId);
      }
    };
  }, [near]);

  // Start the reveal just after the smoke is mounted: flush its starting style first so the wipe
  // transition actually runs (a timer, not rAF, so it never stalls in a throttled frame).
  useEffect(() => {
    if (!inView || !smoke || revealed) return;
    ref.current?.getBoundingClientRect();
    const id = window.setTimeout(() => setRevealed(true), 40);
    return () => window.clearTimeout(id);
  }, [inView, smoke, revealed]);

  // Both crops start at y=70: the smoke lettering tops out near y≈90, so the band above it is empty sky.
  const viewBox = compact ? `430 ${CROP_TOP} 880 ${VB_H - CROP_TOP}` : `0 ${CROP_TOP} ${VB_W} ${VB_H - CROP_TOP}`;

  return (
    <div ref={ref} className={`site-footer-art${revealed ? " is-revealed" : ""}${compact ? " is-compact" : ""}`} aria-hidden>
      <svg viewBox={viewBox} preserveAspectRatio="xMidYMax meet" overflow="visible" focusable="false">
        <defs>
          <linearGradient id="smoke-reveal-fade" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#000" />
            <stop offset="0.12" stopColor="#fff" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
          <mask id="smoke-reveal" maskUnits="userSpaceOnUse" x="0" y="0" width={VB_W} height={VB_H}>
            <rect className="site-footer-smoke-wipe" x="0" y="0" width={VB_W + 240} height={VB_H} fill="url(#smoke-reveal-fade)" />
          </mask>
        </defs>

        <g className="site-footer-ink">
          {smoke && (
            <g className="site-footer-smoke" mask="url(#smoke-reveal)" fill="none" stroke="currentColor" strokeLinecap="round">
              {SMOKE_OPACITY.map((op, i) => (
                <g key={i} strokeOpacity={op}>
                  <path className="smoke-edge" d={smoke.outline[i]} strokeWidth={1.1} strokeDasharray="4.4 1.6" />
                  <path className="smoke-core" d={smoke.inner[i]} strokeWidth={0.7} strokeOpacity={0.85} strokeDasharray="2.6 1.4" />
                </g>
              ))}
            </g>
          )}
          <ShapeList shapes={bridge} />
          <ShapeList shapes={engine} />
        </g>
      </svg>
    </div>
  );
}
