import * as React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AppWindow, Maximize2, Minimize2, Minus, X } from "lucide-react";

import { cn } from "@/shared/lib/cn";

/** A window one of the agents' programs opened (a game prototype, a tool),
 *  which the app takes in instead of leaving it on the owner's desktop (see
 *  agent_windows.rs). */
type AgentWindow = { hwnd: number; pid: number; title: string };

/**
 * The agents' program windows, each in a panel floating over the app: the
 * native window is placed into the panel's body, so it runs inside the app
 * (a game keeps its own renderer, input and frame rate). Drag it by its
 * header; minimise it to a chip; close it to close the program's window.
 */
export function AgentWindows() {
  const [windows, setWindows] = React.useState<AgentWindow[]>([]);
  React.useEffect(() => {
    if (!isTauri()) return;
    const stops: Array<() => void> = [];
    let gone = false;
    void listen<AgentWindow>("agent-window", (event) =>
      setWindows((list) =>
        list.some((w) => w.hwnd === event.payload.hwnd) ? list : [...list, event.payload],
      ),
    ).then((stop) => (gone ? stop() : stops.push(stop)));
    void listen<number>("agent-window-closed", (event) =>
      setWindows((list) => list.filter((w) => w.hwnd !== event.payload)),
    ).then((stop) => (gone ? stop() : stops.push(stop)));
    return () => {
      gone = true;
      for (const stop of stops) stop();
    };
  }, []);
  return (
    <>
      {windows.map((win, i) => (
        <AgentWindowPanel
          index={i}
          key={win.hwnd}
          onClosed={() => setWindows((list) => list.filter((w) => w.hwnd !== win.hwnd))}
          win={win}
        />
      ))}
    </>
  );
}

type Rect = { x: number; y: number; w: number; h: number };

function startRect(index: number): Rect {
  const w = Math.round(window.innerWidth * 0.58);
  const h = Math.round(window.innerHeight * 0.62);
  const offset = 28 * index;
  return {
    x: Math.round((window.innerWidth - w) / 2) + offset,
    y: Math.round((window.innerHeight - h) / 2) + offset,
    w,
    h,
  };
}

function AgentWindowPanel({
  win,
  index,
  onClosed,
}: {
  win: AgentWindow;
  index: number;
  onClosed: () => void;
}) {
  const [rect, setRect] = React.useState<Rect>(() => startRect(index));
  const [maximized, setMaximized] = React.useState(false);
  const [minimized, setMinimized] = React.useState(false);
  const body = React.useRef<HTMLDivElement>(null);

  // Keep the program's window over the panel's body (re-placed whenever the
  // panel moves, resizes, or is maximised/minimised).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the panel's state are the triggers
  React.useLayoutEffect(() => {
    const el = body.current;
    const place = () => {
      const r = el?.getBoundingClientRect();
      void invoke("agent_window_place", {
        hwnd: win.hwnd,
        x: r?.left ?? 0,
        y: r?.top ?? 0,
        width: r?.width ?? 1,
        height: r?.height ?? 1,
        visible: !!r && !minimized,
        // A window the app can't take in (one running with more rights) or
        // one already gone: drop the panel and leave the window alone.
      }).catch(() => onClosed());
    };
    place();
    if (!el) return;
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [win.hwnd, rect, maximized, minimized]);

  const drag = (event: React.PointerEvent) => {
    if (maximized || (event.target as HTMLElement).closest("button")) return;
    const start = { px: event.clientX, py: event.clientY, x: rect.x, y: rect.y };
    const move = (e: PointerEvent) =>
      setRect((r) => ({
        ...r,
        x: Math.min(window.innerWidth - 80, Math.max(-r.w + 80, start.x + e.clientX - start.px)),
        y: Math.min(window.innerHeight - 40, Math.max(0, start.y + e.clientY - start.py)),
      }));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const close = () => {
    void invoke("agent_window_close", { hwnd: win.hwnd }).catch(() => undefined);
    onClosed();
  };

  if (minimized) {
    return (
      <button
        className="fixed bottom-4 z-[60] flex max-w-64 items-center gap-2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-xs shadow-lg"
        data-testid="agent-window-chip"
        onClick={() => setMinimized(false)}
        style={{ left: 72 + index * 12 }}
        type="button"
      >
        <AppWindow className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{win.title}</span>
      </button>
    );
  }

  const style = maximized
    ? { left: 56, top: 40, width: window.innerWidth - 56, height: window.innerHeight - 40 }
    : { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
  return (
    <div
      className={cn(
        "fixed z-[60] flex flex-col overflow-hidden border border-border bg-black shadow-2xl",
        maximized ? "rounded-none" : "rounded-xl",
      )}
      data-testid="agent-window"
      style={style}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the drag handle (its buttons are the keyboard way in) */}
      <div
        className="flex h-9 shrink-0 cursor-grab select-none items-center gap-2 bg-background px-3 text-xs active:cursor-grabbing"
        onDoubleClick={() => setMaximized((m) => !m)}
        onPointerDown={drag}
      >
        <AppWindow className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">{win.title}</span>
        <span className="shrink-0 text-muted-foreground">opened by an agent</span>
        <button
          aria-label="Minimise"
          className="rounded p-1 hover:bg-muted"
          onClick={() => setMinimized(true)}
          type="button"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          aria-label={maximized ? "Restore" : "Maximise"}
          className="rounded p-1 hover:bg-muted"
          onClick={() => setMaximized((m) => !m)}
          type="button"
        >
          {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
        <button
          aria-label="Close"
          className="rounded p-1 hover:bg-destructive/15 hover:text-destructive"
          onClick={close}
          type="button"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1" ref={body} />
    </div>
  );
}
