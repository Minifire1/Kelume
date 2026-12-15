import { useEffect, useRef } from "react";

import { living } from "./engine";

/**
 * The thought contours behind a conversation. `focus` reads where the newest
 * reply sits (fractions of the canvas); it runs on every drawn frame, so it
 * should only read the layout.
 */
export function Contours({ focus }: { focus: () => { x: number; y: number } }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const read = useRef(focus);
  useEffect(() => {
    read.current = focus;
  });
  useEffect(() => {
    if (!canvas.current) return;
    return living.attachContours(canvas.current, () => read.current());
  }, []);
  return <canvas ref={canvas} className="contours" aria-hidden="true" />;
}
