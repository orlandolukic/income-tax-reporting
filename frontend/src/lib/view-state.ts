import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router";

/*
 * "Nazad" always shows the previous view as it was left (user, 2026-12-20):
 * - a view (page, tab, subtab) is part of the address, so every change of it is a step back (`useViewParams`);
 * - what belongs to a view (search, filter, sorting) is kept per entry of the browser's history
 *   (`useViewState`), and so are the scroll positions (`useScrollMemory`, elements with `data-scroll`).
 * Kept in memory: after a reload of the page the addresses still work, the rest starts anew.
 */

const states = new Map<string, Record<string, unknown>>();
const scrolls = new Map<string, Record<string, number>>();
const PAGE = "page"; // the window itself
const RESTORE_MS = 10_000; // how long the view's data may take to come
const RESTORE_TICK_MS = 50;

/** State of a view, as it was when the user comes back to it. `name`: unique on the page. */
export function useViewState<T>(name: string, initial: T | (() => T)): [T, (next: T) => void] {
  const { key } = useLocation();
  const [first] = useState(initial);
  const last = useRef(first);
  const [, rerender] = useState(0);
  const kept = states.get(key);
  const value = kept && name in kept ? (kept[name] as T) : last.current;
  useLayoutEffect(() => {
    last.current = value;
    states.set(key, { ...states.get(key), [name]: value });
  });
  const set = useCallback(
    (next: T) => {
      last.current = next;
      states.set(key, { ...states.get(key), [name]: next });
      rerender((n) => n + 1);
    },
    [key, name],
  );
  return [value, set];
}

/** The views in the address's query; `go` changes some (null removes), by default as a new step. */
export function useViewParams(): [URLSearchParams, (change: Record<string, string | null>, replace?: boolean) => void] {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const go = useCallback(
    (change: Record<string, string | null>, replace = false) => {
      // From the address itself: it is already changed while the page is still being drawn. A tab reports
      // its choice twice by then (mouse down, focus); the second one must not become a step of its own.
      const next = new URLSearchParams(window.location.search);
      for (const [name, value] of Object.entries(change)) {
        if (value === null) next.delete(name);
        else next.set(name, value);
      }
      if (next.toString() === new URLSearchParams(window.location.search).toString()) return;
      navigate({ search: next.toString() }, { replace });
    },
    [navigate],
  );
  return [params, go];
}

/** Back to the previous view; opened directly (nothing before it in the app): to `fallback`. */
export function useGoBack(fallback: string): () => void {
  const navigate = useNavigate();
  return useCallback(() => {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) navigate(-1);
    else navigate(fallback, { replace: true });
  }, [navigate, fallback]);
}

/** The user came back to this view and it has a scroll position to return to. */
export function useReturned(): boolean {
  const { key } = useLocation();
  const type = useNavigationType();
  const [returned] = useState(() => type === "POP" && scrolls.has(key));
  return returned;
}

const boxOf = (name: string): Element | null =>
  name === PAGE ? document.scrollingElement : document.querySelector(`[data-scroll="${CSS.escape(name)}"]`);

/** Remembers how far each view is scrolled and returns there on Back / Forward. Used once, in the layout. */
export function useScrollMemory() {
  const { key } = useLocation();
  const type = useNavigationType();
  const current = useRef(key);
  const restoring = useRef(false);

  useEffect(() => {
    const remember = (e: Event) => {
      if (restoring.current) return;
      const target = e.target;
      const name = target === document ? PAGE : target instanceof HTMLElement ? target.dataset.scroll : undefined;
      const box = name && boxOf(name);
      if (!name || !box) return;
      scrolls.set(current.current, { ...scrolls.get(current.current), [name]: box.scrollTop });
    };
    document.addEventListener("scroll", remember, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", remember, { capture: true });
  }, []);

  useLayoutEffect(() => {
    const before = current.current;
    current.current = key;
    if (type === "REPLACE" && before !== key && scrolls.has(before)) scrolls.set(key, scrolls.get(before)!);
    const wanted = Object.entries(scrolls.get(key) ?? {});
    if (type !== "POP" || wanted.length === 0) return;
    // The view's data comes later: tried until every position holds, or the user scrolls or clicks.
    restoring.current = true;
    let held = 0;
    const put = () => {
      let all = true;
      for (const [name, top] of wanted) {
        const box = boxOf(name);
        if (box && Math.abs(box.scrollTop - top) > 1) box.scrollTop = top;
        if (!box || Math.abs(box.scrollTop - top) > 1) all = false;
      }
      held = all ? held + 1 : 0;
      if (held >= 2) stop();
    };
    const stop = () => {
      restoring.current = false;
      window.clearInterval(timer);
      window.clearTimeout(limit);
      for (const event of STOPPING) window.removeEventListener(event, stop, true);
    };
    const timer = window.setInterval(put, RESTORE_TICK_MS);
    const limit = window.setTimeout(stop, RESTORE_MS);
    for (const event of STOPPING) window.addEventListener(event, stop, true);
    return stop;
  }, [key, type]);
}

const STOPPING = ["wheel", "touchstart", "mousedown", "keydown"];
