import { useEffect, useRef } from "react";

import { living } from "./engine";

/** The ambient light behind the page. Decorative; it carries no information that is not also in words. */
export function Field() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    return living.attachField(canvas.current);
  }, []);
  return <canvas ref={canvas} className="ambient-field" aria-hidden="true" />;
}
