import { useEffect, useRef } from "react";

import { living } from "./engine";
import type { ModelState } from "./nucleusDraw";

interface Props {
  state: ModelState;
  /** Cloud model: the light turns Ice. */
  cloud: boolean;
  /** Width in px; the canvas overflows it, so the glow is not clipped. */
  size: number;
  className?: string;
}

/** The Kelume Nucleus, drawn by the living engine. Decorative: state is also given in words wherever it is shown. */
export function NucleusView({ state, cloud, size, className }: Props) {
  const host = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!host.current || !canvas.current) return;
    return living.attachNucleus(host.current, canvas.current, size);
  }, [size]);

  useEffect(() => {
    living.wake();
  }, [state, cloud]);

  return (
    <span
      ref={host}
      className={className ? `nucleus ${className}` : "nucleus"}
      style={{ width: size, height: size }}
      data-state={state}
      data-cloud={cloud ? "true" : "false"}
      aria-hidden="true"
    >
      <canvas ref={canvas} />
    </span>
  );
}
