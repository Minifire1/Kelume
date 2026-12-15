import { NucleusView } from "../living/Nucleus";
import type { ModelState } from "../living/nucleusDraw";
import { arc, polar, segments, type HourBucket } from "./dial";

interface Props {
  state: ModelState;
  cloud: boolean;
  /** Installed models, and which of them Ollama holds in memory. */
  models: readonly { name: string; loaded: boolean }[];
  /** Replies today by local hour. */
  hours: readonly HourBucket[];
  /** The current hour (0 to 23), marked on the ring. */
  currentHour: number;
  /** Share of this month's spending cap used, 0 to 1; null when no cloud key is saved. */
  spendShare: number | null;
  /** The word in the middle, and a line below it. */
  word: string;
  hint: string;
}

const TICKS = 84;

/**
 * The Core dial: the Nucleus in the middle and, around it, four rings of
 * real facts: the models Ollama holds in memory (outer), the hours of today
 * with replies, this month's cloud spending against its cap, and a slow
 * ring that only turns while the model works.
 */
export function CoreDial({ state, cloud, models, hours, currentHour, spendShare, word, hint }: Props) {
  const live = state === "waking" || state === "thinking" || state === "speaking";
  const modelParts = segments(Math.max(1, Math.min(models.length, 8)), 12);
  const shown = models.slice(0, 8);
  return (
    <div className="dial" data-live={live ? "true" : "false"}>
      <svg className="dial-rings" viewBox="0 0 420 420" aria-hidden="true">
        <defs>
          <filter id="dial-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.2" />
          </filter>
        </defs>
        <g className="dial-spin">
          {Array.from({ length: TICKS }, (_, i) => {
            const major = i % 7 === 0;
            const [x1, y1] = polar(200, (i / TICKS) * 360);
            const [x2, y2] = polar(major ? 184 : 192, (i / TICKS) * 360);
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className={major ? "dial-tick dial-tick-major" : "dial-tick"} />;
          })}
        </g>
        <g>
          {modelParts.map(([from, to], i) => {
            const lit = shown[i]?.loaded === true;
            return (
              <g key={i}>
                {lit && <path d={arc(166, from, to)} className="dial-model-glow" filter="url(#dial-glow)" />}
                <path d={arc(166, from, to)} className={lit ? "dial-model dial-model-lit" : "dial-model"} />
              </g>
            );
          })}
        </g>
        <g>
          {segments(24, 3).map(([from, to], hour) => {
            const bucket = hours[hour];
            const total = (bucket?.local ?? 0) + (bucket?.cloud ?? 0);
            const kind = total === 0 ? "" : (bucket?.local ?? 0) === 0 ? " dial-hour-cloud" : " dial-hour-on";
            const now = hour === currentHour ? " dial-hour-now" : "";
            return (
              <path
                key={hour}
                d={arc(146, from, to)}
                className={`dial-hour${kind}${now}`}
                style={{ animationDelay: `${hour * 18}ms`, opacity: total === 0 ? undefined : Math.min(1, 0.55 + total * 0.15) }}
              />
            );
          })}
        </g>
        <circle cx="210" cy="210" r="128" className="dial-spend-track" />
        {spendShare !== null && spendShare > 0 && (
          <circle
            cx="210"
            cy="210"
            r="128"
            pathLength="100"
            className="dial-spend"
            strokeDasharray={`${Math.max(0.6, Math.min(100, spendShare * 100)).toFixed(2)} 100`}
            transform="rotate(-90 210 210)"
          />
        )}
        <circle cx="210" cy="210" r="110" className="dial-dash dial-spin-reverse" />
        <g className="dial-spin-slow">
          {[0, 120, 240].map((from) => (
            <path key={from} d={arc(118, from + 20, from + 75)} className="dial-slow-arc" />
          ))}
        </g>
      </svg>
      <div className="dial-center">
        <NucleusView state={state} cloud={cloud} size={140} className="dial-nucleus" />
        <p className="dial-word">{word}</p>
        <p className="dial-hint mono">{hint}</p>
      </div>
    </div>
  );
}
