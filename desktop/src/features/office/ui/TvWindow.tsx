import * as React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, ArrowRight, Plus, Power, RotateCw, X } from "lucide-react";

import { cn } from "@/shared/lib/cn";

/**
 * The TV in the CEO's office (click it on the floor): the owner's own browser
 * in a TV, with tabs. Each tab is a native webview placed over the screen
 * (src-tauri/src/tv.rs); only the open one shows.
 */

const HOME = "https://www.youtube.com/";

const openListeners = new Set<() => void>();
export function openTv(): void {
  for (const listener of openListeners) listener();
}

type Tab = { id: string; url: string; title: string };

let counter = 0;
const newId = () => `t${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Words → a YouTube search; anything that looks like an address → that. */
function toUrl(input: string): string {
  const text = input.trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text)) return `https://${text}`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(text)}`;
}

export function TvWindow() {
  const [open, setOpen] = React.useState(false);
  const [tabs, setTabs] = React.useState<Tab[]>([]);
  const [current, setCurrent] = React.useState<string | null>(null);
  const [address, setAddress] = React.useState("");
  const screen = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const onOpen = () => setOpen(true);
    openListeners.add(onOpen);
    return () => {
      openListeners.delete(onOpen);
    };
  }, []);

  // Page loads update the tab's title and address.
  React.useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void listen<{ id: string; url: string; title: string }>("tv", (event) => {
      const { id, url, title } = event.payload;
      setTabs((list) => list.map((t) => (t.id === id ? { ...t, url, title: title || t.title } : t)));
    }).then((unlisten) => (gone ? unlisten() : (stop = unlisten)));
    return () => {
      gone = true;
      stop?.();
    };
  }, []);

  const addTab = React.useCallback((url = HOME) => {
    const id = newId();
    setTabs((list) => [...list, { id, url, title: "New tab" }]);
    setCurrent(id);
    void invoke("tv_tab_open", { id, url }).catch(() => undefined);
  }, []);

  // The first time it's switched on: one tab, on YouTube.
  React.useEffect(() => {
    if (open && tabs.length === 0) addTab();
  }, [open, tabs.length, addTab]);

  const tab = tabs.find((t) => t.id === current) ?? null;
  React.useEffect(() => setAddress(tab?.url ?? ""), [tab?.id, tab?.url]);

  // Keep the open tab over the screen; hide the others (and all of them
  // when the TV is off).
  React.useLayoutEffect(() => {
    const place = () => {
      const r = screen.current?.getBoundingClientRect();
      for (const t of tabs) {
        const visible = open && !!r && t.id === current;
        void invoke("tv_tab_place", {
          id: t.id,
          x: r?.left ?? 0,
          y: r?.top ?? 0,
          width: r?.width ?? 1,
          height: r?.height ?? 1,
          visible,
        }).catch(() => undefined);
      }
    };
    place();
    const el = screen.current;
    const observer = el ? new ResizeObserver(place) : null;
    if (el) observer?.observe(el);
    window.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open, tabs, current]);

  const closeTab = (id: string) => {
    void invoke("tv_tab_close", { id }).catch(() => undefined);
    setTabs((list) => {
      const next = list.filter((t) => t.id !== id);
      if (id === current) setCurrent(next[next.length - 1]?.id ?? null);
      if (next.length === 0) setOpen(false);
      return next;
    });
  };

  const go = (action: "back" | "forward" | "reload") =>
    current && void invoke("tv_tab_go", { id: current, action }).catch(() => undefined);

  const navigate = (input: string) => {
    if (!current || !input.trim()) return;
    const url = toUrl(input);
    setTabs((list) => list.map((t) => (t.id === current ? { ...t, url } : t)));
    void invoke("tv_tab_navigate", { id: current, url }).catch(() => undefined);
  };

  if (!open) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-black/40" data-testid="tv">
      <div className="pointer-events-auto flex h-[78vh] w-[min(88vw,calc(78vh*16/9+48px))] flex-col">
        {/* The set: a dark bezel around the screen, controls along its top. */}
        <div className="flex min-h-0 flex-1 flex-col rounded-[22px] border border-black/60 bg-[#111214] p-3 shadow-2xl">
          <div className="flex items-center gap-1 pb-2 text-white/80">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
              {tabs.map((t) => (
                <div
                  className={cn(
                    "group flex max-w-48 shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs",
                    t.id === current ? "bg-white/15 text-white" : "hover:bg-white/10",
                  )}
                  key={t.id}
                >
                  <button className="min-w-0 truncate" onClick={() => setCurrent(t.id)} type="button">
                    {t.title || t.url}
                  </button>
                  <button aria-label="Close tab" className="opacity-60 hover:opacity-100" onClick={() => closeTab(t.id)} type="button">
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              <button aria-label="New tab" className="rounded-lg p-1 hover:bg-white/10" onClick={() => addTab()} type="button">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <button aria-label="Turn off" className="rounded-lg p-1 text-red-400 hover:bg-white/10" onClick={() => setOpen(false)} type="button">
              <Power className="h-4 w-4" />
            </button>
          </div>
          <div className="flex items-center gap-1 pb-2 text-white/80">
            <button aria-label="Back" className="rounded p-1 hover:bg-white/10" onClick={() => go("back")} type="button">
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button aria-label="Forward" className="rounded p-1 hover:bg-white/10" onClick={() => go("forward")} type="button">
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button aria-label="Reload" className="rounded p-1 hover:bg-white/10" onClick={() => go("reload")} type="button">
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <input
              className="h-7 min-w-0 flex-1 rounded-md bg-white/10 px-2 text-xs text-white outline-none placeholder:text-white/40 focus:bg-white/15"
              onChange={(e) => setAddress(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") navigate(address);
              }}
              placeholder="Search YouTube or type an address"
              value={address}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-hidden rounded-md bg-black" ref={screen} />
        </div>
        {/* The stand. */}
        <div className="mx-auto h-4 w-24 rounded-b-md bg-[#1d1f22]" />
        <div className="mx-auto h-1.5 w-48 rounded-full bg-[#1d1f22]" />
      </div>
    </div>
  );
}
