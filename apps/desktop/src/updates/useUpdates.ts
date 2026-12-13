import { useCallback, useEffect, useRef, useState } from "react";

import { api, toUiError, type UpdateStatus } from "../api/client";

/** How often the open app asks the core; the core itself asks GitHub at most every 12 hours. */
const POLL_MS = 60 * 60 * 1000;

export interface UpdateCheck {
  status: UpdateStatus | null;
  checking: boolean;
  /** Asks GitHub now, even while the automatic check is off. */
  checkNow: () => void;
}

/**
 * The update check. Starts once the app is ready and asks again every hour;
 * the core sends nothing while the setting is off and reuses a recent
 * answer, so this costs at most a couple of requests a day.
 */
export function useUpdates(ready: boolean, enabled: boolean | undefined): UpdateCheck {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const live = useRef(true);

  const run = useCallback(async (force: boolean) => {
    setChecking(true);
    try {
      const next = await api.checkForUpdate(force);
      if (live.current) setStatus(next);
    } catch (e) {
      // The core reports GitHub failures in the status; this is the core
      // itself failing (for example the database).
      if (live.current) setStatus((prev) => (prev ? { ...prev, error: toUiError(e).message } : prev));
    } finally {
      if (live.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (!ready || enabled === undefined) return;
    void run(false);
    const timer = window.setInterval(() => void run(false), POLL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [ready, enabled, run]);

  const checkNow = useCallback(() => void run(true), [run]);
  return { status, checking, checkNow };
}
