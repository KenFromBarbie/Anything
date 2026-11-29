import * as React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, ArrowRight, Home, Plus, Power, RotateCw, X } from "lucide-react";

import { cn } from "@/shared/lib/cn";

/**
 * The TV in the CEO's office (click it on the floor): a smart TV in the app.
 * Its home screen has apps; YouTube and the others open full screen, the
 * Browser is one of them, with tabs and an address bar. Every page is a native
 * webview placed over the screen (src-tauri/src/tv.rs); only the one in use
 * shows.
 */

/** Switch the TV on (a window event, so it reaches the TV whichever copy of
 *  this module the caller imported, e.g. across a live reload). */
const OPEN_EVENT = "anything:open-tv";
export function openTv(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

type App = { id: string; name: string; url: string; color: string; mark: string };
const APPS: App[] = [
  { id: "youtube", name: "YouTube", url: "https://www.youtube.com/", color: "#ff0033", mark: "▶" },
  { id: "browser", name: "Browser", url: "https://www.google.com/", color: "#2563eb", mark: "◎" },
  { id: "twitch", name: "Twitch", url: "https://www.twitch.tv/", color: "#9146ff", mark: "▣" },
  { id: "music", name: "YouTube Music", url: "https://music.youtube.com/", color: "#e11d48", mark: "♫" },
  { id: "spotify", name: "Spotify", url: "https://open.spotify.com/", color: "#1db954", mark: "≋" },
  { id: "tbcpl", name: "TBCPL", url: "https://tbcpl.lol/", color: "#f59e0b", mark: "★" },
];

type Tab = { id: string; url: string; title: string };

let counter = 0;
const newId = () => `t${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Words → a web search; anything that looks like an address → that. */
function toUrl(input: string): string {
  const text = input.trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text)) return `https://${text}`;
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

/** A tab's name: the page's title, else what its address says. */
function tabLabel(tab: Tab): string {
  if (tab.title && tab.title !== "New tab") return tab.title;
  try {
    const url = new URL(tab.url);
    const query = url.searchParams.get("search_query") ?? url.searchParams.get("q");
    return query ?? url.hostname.replace(/^www\./, "");
  } catch {
    return "New tab";
  }
}

export function TvWindow() {
  const [on, setOn] = React.useState(false);
  /** Home, an app's id, or "browser". */
  const [screenApp, setScreenApp] = React.useState<string>("home");
  /** One page per full-screen app (opened on first use), keyed by app id. */
  const [appPages, setAppPages] = React.useState<Record<string, string>>({});
  const [tabs, setTabs] = React.useState<Tab[]>([]);
  const [current, setCurrent] = React.useState<string | null>(null);
  const [address, setAddress] = React.useState("");
  const view = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const onOpen = () => {
      setOn(true);
      setScreenApp("home");
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    // Pages a previous copy of the TV left on screen (a reload) go, and so do
    // this one's when it goes away.
    if (isTauri()) void invoke("tv_close_all").catch(() => undefined);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      if (isTauri()) void invoke("tv_close_all").catch(() => undefined);
    };
  }, []);

  // Page loads update the browser tabs' titles and addresses.
  React.useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void listen<{ id: string; url: string; title: string }>("tv", (event) => {
      const { id, url, title } = event.payload;
      setTabs((list) => list.map((t) => (t.id === id ? { ...t, url, title: title || t.title } : t)));
    }).then((unlisten) => {
      if (gone) unlisten();
      else stop = unlisten;
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, []);

  const addTab = React.useCallback((url = "https://www.google.com/") => {
    const id = newId();
    setTabs((list) => [...list, { id, url, title: "New tab" }]);
    setCurrent(id);
    void invoke("tv_tab_open", { id, url }).catch(() => undefined);
  }, []);

  // A link that opens a new window (on any page of the TV) opens as a new
  // Browser tab, and the TV switches to the Browser.
  React.useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void listen<{ from: string; url: string }>("tv-new-tab", (event) => {
      addTab(event.payload.url);
      setScreenApp("browser");
    }).then((unlisten) => {
      if (gone) unlisten();
      else stop = unlisten;
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, [addTab]);

  const launch = (app: App) => {
    if (app.id === "browser") {
      if (tabs.length === 0) addTab(app.url);
      setScreenApp("browser");
      return;
    }
    if (!appPages[app.id]) {
      const id = `app-${app.id}`;
      setAppPages((pages) => ({ ...pages, [app.id]: id }));
      void invoke("tv_tab_open", { id, url: app.url }).catch(() => undefined);
    }
    setScreenApp(app.id);
  };

  // The page in use, over the view; every other page hidden.
  const showing =
    !on || screenApp === "home"
      ? null
      : screenApp === "browser"
        ? current
        : (appPages[screenApp] ?? null);
  const allPages = React.useMemo(
    () => [...Object.values(appPages), ...tabs.map((t) => t.id)],
    [appPages, tabs],
  );
  React.useLayoutEffect(() => {
    const place = () => {
      const r = view.current?.getBoundingClientRect();
      for (const id of allPages) {
        void invoke("tv_tab_place", {
          id,
          x: r?.left ?? 0,
          y: r?.top ?? 0,
          width: r?.width ?? 1,
          height: r?.height ?? 1,
          visible: !!r && id === showing,
        }).catch(() => undefined);
      }
    };
    place();
    const el = view.current;
    const observer = el ? new ResizeObserver(place) : null;
    if (el) observer?.observe(el);
    window.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [allPages, showing]);

  const tab = tabs.find((t) => t.id === current) ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new tab or address resets the bar
  React.useEffect(() => setAddress(tab?.url ?? ""), [tab?.id, tab?.url]);

  const closeTab = (id: string) => {
    void invoke("tv_tab_close", { id }).catch(() => undefined);
    setTabs((list) => {
      const next = list.filter((t) => t.id !== id);
      if (id === current) setCurrent(next[next.length - 1]?.id ?? null);
      if (next.length === 0) setScreenApp("home");
      return next;
    });
  };

  const go = (action: "back" | "forward" | "reload") =>
    showing && void invoke("tv_tab_go", { id: showing, action }).catch(() => undefined);

  const navigate = (input: string) => {
    if (!current || !input.trim()) return;
    const url = toUrl(input);
    setTabs((list) => list.map((t) => (t.id === current ? { ...t, url } : t)));
    void invoke("tv_tab_navigate", { id: current, url }).catch(() => undefined);
  };

  const turnOff = () => {
    // Off is off: its pages close (a YouTube page holds hundreds of MB, and
    // nothing keeps playing out of sight). Switching it on starts fresh.
    void invoke("tv_close_all").catch(() => undefined);
    setTabs([]);
    setCurrent(null);
    setAppPages({});
    setScreenApp("home");
    setOn(false);
  };

  // Escape turns it off, like clicking the backdrop.
  const turnOffRef = React.useRef(turnOff);
  turnOffRef.current = turnOff;
  React.useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") turnOffRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);

  if (!on) return null;
  const app = APPS.find((a) => a.id === screenApp);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: clicking the dim backdrop turns it off; Escape does too (below)
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45"
      data-testid="tv"
      onClick={(e) => {
        if (e.target === e.currentTarget) turnOff();
      }}
    >
      {/* The set: a slim 4K panel on the wall, a hairline bezel. */}
      <div className="w-[min(92vw,calc(86vh*16/9))] rounded-[10px] bg-[#0b0b0c] p-[5px] shadow-[0_30px_80px_rgba(0,0,0,0.55)] ring-1 ring-white/10">
        <div className="relative flex aspect-video w-full flex-col overflow-hidden rounded-[5px] bg-black text-white">
          {screenApp === "home" ? (
            <HomeScreen onLaunch={launch} onOff={turnOff} />
          ) : (
            <>
              {/* The app's slim bar: home, back/forward/reload, and in the
                  Browser its tabs and address. */}
              <div className="flex shrink-0 flex-col gap-1 bg-[#141518] px-2 py-1.5 text-white/85">
                <div className="flex items-center gap-1">
                  <TvButton label="Home" onClick={() => setScreenApp("home")}>
                    <Home className="h-3.5 w-3.5" />
                  </TvButton>
                  <TvButton label="Back" onClick={() => go("back")}>
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </TvButton>
                  <TvButton label="Forward" onClick={() => go("forward")}>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </TvButton>
                  <TvButton label="Reload" onClick={() => go("reload")}>
                    <RotateCw className="h-3.5 w-3.5" />
                  </TvButton>
                  {screenApp === "browser" ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pl-1 [scrollbar-width:none]">
                      {tabs.map((t) => (
                        <div
                          className={cn(
                            "flex max-w-44 shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs",
                            t.id === current ? "bg-white/15 text-white" : "hover:bg-white/10",
                          )}
                          key={t.id}
                        >
                          <button className="min-w-0 truncate" onClick={() => setCurrent(t.id)} type="button">
                            {tabLabel(t)}
                          </button>
                          <button aria-label="Close tab" className="opacity-60 hover:opacity-100" onClick={() => closeTab(t.id)} type="button">
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                      <TvButton label="New tab" onClick={() => addTab()}>
                        <Plus className="h-3.5 w-3.5" />
                      </TvButton>
                    </div>
                  ) : (
                    <span className="flex-1 pl-2 text-xs font-medium">{app?.name}</span>
                  )}
                  <TvButton label="Turn off" onClick={turnOff}>
                    <Power className="h-3.5 w-3.5 text-red-400" />
                  </TvButton>
                </div>
                {screenApp === "browser" ? (
                  <input
                    className="h-6 rounded-md bg-white/10 px-2 text-xs text-white outline-none placeholder:text-white/40 focus:bg-white/15"
                    onChange={(e) => setAddress(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") navigate(address);
                    }}
                    placeholder="Search or type an address"
                    value={address}
                  />
                ) : null}
              </div>
              <div className="min-h-0 flex-1 bg-black" ref={view} />
            </>
          )}
        </div>
        <div className="relative flex h-[14px] items-center justify-center">
          <span className="select-none text-[8px] font-semibold tracking-[0.32em] text-white/55">SAMSNUG</span>
          <span className="absolute bottom-[2px] right-3 h-[2px] w-[2px] rounded-full bg-red-500/80" />
        </div>
      </div>
    </div>
  );
}

function TvButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-label={label} className="shrink-0 rounded p-1 hover:bg-white/10" onClick={onClick} title={label} type="button">
      {children}
    </button>
  );
}

/** The smart TV's home: the time, and a row of apps. */
function HomeScreen({ onLaunch, onOff }: { onLaunch: (app: App) => void; onOff: () => void }) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex h-full flex-col justify-between bg-[radial-gradient(ellipse_at_top_left,#1e3a5f_0%,#0b1020_55%,#05060a_100%)] p-[4%]">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[clamp(28px,5vw,64px)] font-light leading-none tabular-nums">
            {now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </div>
          <div className="mt-1 text-sm text-white/60">
            {now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}
          </div>
        </div>
        <TvButton label="Turn off" onClick={onOff}>
          <Power className="h-4 w-4 text-red-400" />
        </TvButton>
      </div>
      <div>
        <div className="mb-2 text-xs uppercase tracking-widest text-white/50">Apps</div>
        <div className="flex flex-wrap gap-3" data-testid="tv-apps">
          {APPS.map((app) => (
            <button
              className="group flex w-[clamp(96px,13%,160px)] flex-col items-center gap-2 rounded-xl bg-white/5 p-3 outline-none ring-white/80 transition hover:scale-105 hover:bg-white/10 focus-visible:ring-2"
              key={app.id}
              onClick={() => onLaunch(app)}
              type="button"
            >
              <span
                className="flex aspect-square w-3/5 items-center justify-center rounded-xl text-2xl font-bold text-white shadow-lg"
                style={{ background: app.color }}
              >
                {app.mark}
              </span>
              <span className="text-xs text-white/85">{app.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
