import { useEffect, useRef } from "react";

import { living } from "./engine";

/** Strands of light behind a page. Decorative. */
export function Threads({ className }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    return living.attachThreads(canvas.current);
  }, []);
  return <canvas ref={canvas} className={className ? `threads ${className}` : "threads"} aria-hidden="true" />;
}
