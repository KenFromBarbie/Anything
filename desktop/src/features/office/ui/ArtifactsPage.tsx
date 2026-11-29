import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useMutation } from "@tanstack/react-query";
import {
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Maximize2,
  type LucideIcon,
  Music,
  Package,
  Pencil,
  Play,
  Presentation,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/shared/lib/cn";
import {
  openDeskPanel,
  setBrowsing,
  useBrowsing,
} from "@/shared/lib/deskPanel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Markdown } from "@/shared/ui/markdown";

import { groupVersions } from "@/features/office/lib/artifactVersions";

import { EditorFileView, EditorHost } from "@/features/office/editors/EditorFiles";
import { useOpenEditor } from "@/features/office/editors/editorStore";
import { editorKindOf } from "@/features/office/editors/formats";

import { Codebases } from "./Codebases";
import { ImageQuickEdit } from "./ImageQuickEdit";
import { LiveNow } from "./LiveNow";
import { AskForChanges, StudioMake } from "./StudioMake";
import { ThemedFrame } from "./ThemedFrame";
import { PageHeader } from "@/shared/ui/PageHeader";

/** Something an Office agent made and showed (`buzz-show`). */
export type Artifact = {
  id: string;
  title: string;
  note?: string;
  agent: string;
  agentId?: string;
  createdAt: number;
  kind:
    | "pdf"
    | "image"
    | "video"
    | "audio"
    | "html"
    | "text"
    | "office"
    | "file"
    | "model"
    | "site";
  /** Absolute paths (from the app), for the viewer. */
  path?: string;
  previewPath?: string;
  url?: string;
  /** The first version's id, when this is a later version of it. */
  series?: string;
  /** The Learn course this is a lesson of. */
  course?: string;
};

export const ARTIFACT_EVENT = "office-artifact";
export const ARTIFACTS_KEY = ["office", "artifacts"] as const;

const KIND_ICONS: Record<Artifact["kind"], LucideIcon> = {
  pdf: FileText,
  image: ImageIcon,
  video: Film,
  audio: Music,
  html: Globe,
  text: FileText,
  office: Presentation,
  file: Package,
  model: Box,
  site: Globe,
};

// three.js loads only when a model is on screen.
const ModelViewer = React.lazy(async () => ({
  default: (await import("./ModelViewer")).ModelViewer,
}));
const ModelThumb = React.lazy(async () => ({
  default: (await import("./ModelViewer")).ModelThumb,
}));
// A program taken apart with Ghidra (reverse.py's .binary.json).
const BinaryViewer = React.lazy(async () => ({
  default: (await import("./BinaryViewer")).BinaryViewer,
}));
const BinaryThumb = React.lazy(async () => ({
  default: (await import("./BinaryViewer")).BinaryThumb,
}));
const isBinaryFile = (path?: string | null) => /\.binary\.json$/i.test(path ?? "");

const BrowserPage = React.lazy(async () => ({
  default: (await import("./BrowserPage")).BrowserPage,
}));

export function useArtifacts() {
  const client = useQueryClient();
  React.useEffect(() => {
    if (!isTauri()) return;
    const off = listen(ARTIFACT_EVENT, () => {
      void client.invalidateQueries({ queryKey: ARTIFACTS_KEY });
    });
    return () => void off.then((f) => f());
  }, [client]);
  return useQuery({
    queryKey: ARTIFACTS_KEY,
    queryFn: () => invoke<Artifact[]>("office_artifacts"),
    enabled: isTauri(),
  });
}

function when(ms: number) {
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** The gallery's filters, Claude-style. */
type Filter = "all" | "documents" | "slides" | "media" | "models" | "sites";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "documents", label: "Documents" },
  { key: "slides", label: "Slides" },
  { key: "media", label: "Media" },
  { key: "models", label: "3D" },
  { key: "sites", label: "Sites" },
];

const SLIDES_RE = /\.(pptx?|odp|key)$/i;

function filterOf(item: Artifact): Exclude<Filter, "all"> {
  if (item.kind === "site" || item.kind === "html") return "sites";
  if (item.kind === "model") return "models";
  if (item.kind === "image" || item.kind === "video" || item.kind === "audio")
    return "media";
  if (SLIDES_RE.test(item.path ?? "")) return "slides";
  return "documents";
}

const COVERS = [
  "from-sky-500/60 to-indigo-600/60",
  "from-emerald-500/60 to-teal-700/60",
  "from-amber-400/60 to-rose-500/60",
  "from-fuchsia-500/60 to-purple-700/60",
];

function coverFor(id: string): string {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return COVERS[Math.abs(hash) % COVERS.length] ?? COVERS[0];
}

/**
 * Artifacts: what the Office's agents made, as a gallery of cards with a
 * live look at each (laid out like Projects, filtered like Claude's), and
 * each one full size when opened. Files the app can't draw itself
 * (PowerPoint, Word) show their PDF preview when the agent made one, and
 * open in their own app.
 */
export function ArtifactsPage({
  embedded = false,
  initialId = null,
}: {
  /** Inside another page (Research): no header of its own. */
  embedded?: boolean;
  /** Open on this artifact (a chat link). */
  initialId?: string | null;
}) {
  const { data: items = [], isLoading } = useArtifacts();
  const [openId, setOpenId] = React.useState<string | null>(initialId);
  React.useEffect(() => {
    if (initialId) setOpenId(initialId);
  }, [initialId]);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [editing, setEditing] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const editorOpen = useOpenEditor() !== null;
  const opened = items.find((item) => item.id === openId) ?? null;
  // Each iteration an agent publishes is a version of one thing, not a new
  // card: the gallery shows the latest, the viewer steps through them.
  const groups = React.useMemo(() => groupVersions(items), [items]);
  const versions =
    groups.find((group) => group.versions.some((v) => v.id === openId))
      ?.versions ?? [];
  // A site (or a page an agent opened) shows in the live browser here.
  const browsing = useBrowsing() && embedded;

  const q = query.trim().toLowerCase();
  const shown = groups.filter(
    ({ latest: item }) =>
      (filter === "all" || filterOf(item) === filter) &&
      (!q ||
        item.title.toLowerCase().includes(q) ||
        item.agent.toLowerCase().includes(q) ||
        (item.note ?? "").toLowerCase().includes(q)),
  );

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-4",
        !embedded && "px-4 py-6 sm:px-6",
      )}
      data-testid="artifacts-page"
    >
      {embedded ? null : (
        <PageHeader
          description="Make something new, and everything the Office's agents made for you: decks, documents, videos, images, 3D and sites."
          title="Create"
        />
      )}
      {editorOpen ? (
        // A Document / Slides / Sheet open in its editor, in the page.
        <EditorHost />
      ) : browsing ? (
        <React.Suspense fallback={null}>
          <BrowserPage embedded onHome={() => setBrowsing(false)} />
        </React.Suspense>
      ) : opened ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex items-center gap-2">
            <button
              className="text-sm text-muted-foreground hover:text-foreground"
              data-testid="artifact-back"
              onClick={() => setOpenId(null)}
              type="button"
            >
              ← All artifacts
            </button>
            <span className="flex-1" />
            <VersionPicker
              current={opened}
              onPick={setOpenId}
              versions={versions}
            />
            <ArtifactManage
              item={opened}
              onDeleted={() => setOpenId(null)}
              versions={versions}
            />
            {opened.kind === "html" && opened.path ? (
              <Button
                data-testid="artifact-play"
                onClick={() => playInBrowser(opened.path as string)}
                size="sm"
                variant="outline"
              >
                <Play />
                Play
              </Button>
            ) : null}
            {opened.kind === "image" && opened.path ? (
              <Button
                data-testid="artifact-edit"
                onClick={() => setEditing(true)}
                size="sm"
                variant="outline"
              >
                <Pencil />
                Edit
              </Button>
            ) : null}
          </div>
          {opened.kind === "image" ? (
            <ImageQuickEdit
              item={opened}
              onOpenChange={setEditing}
              open={editing}
            />
          ) : null}
          <ArtifactViewer
            className="h-[calc(100vh-19rem)] min-h-[24rem]"
            item={opened}
          />
          {opened.kind === "site" ? null : <AskForChanges item={opened} />}
        </div>
      ) : (
        <>
          {embedded ? (
            <>
              <LiveNow />
              <StudioMake artifacts={items} onOpenArtifact={setOpenId} />
              <Codebases />
            </>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1" role="tablist">
              {FILTERS.map(({ key, label }) => (
                <button
                  aria-selected={filter === key}
                  className={cn(
                    "h-8 rounded-lg px-3 text-sm transition-colors",
                    filter === key
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                  data-testid={`artifacts-filter-${key}`}
                  key={key}
                  onClick={() => setFilter(key)}
                  role="tab"
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative ml-auto w-full max-w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search artifacts"
                className="pl-9"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search"
                value={query}
              />
            </div>
          </div>
          {isLoading ? null : items.length === 0 ? (
            <p className="rounded-2xl border border-border/70 bg-background/40 px-4 py-6 text-sm text-muted-foreground">
              Nothing yet. When an agent finishes a deck, document, video or
              site, it shows up here.
            </p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing matches.</p>
          ) : (
            <div
              className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3"
              data-testid="artifacts-grid"
            >
              {shown.map(({ latest: item, versions }) => (
                <ArtifactCard
                  item={item}
                  key={item.id}
                  versions={versions.length}
                  onOpen={() => {
                    if (item.kind === "site" && item.url) {
                      // A site opens in the live browser, here.
                      setBrowsing(true);
                      void invoke("browser_navigate", { url: item.url }).catch(
                        () => {},
                      );
                    } else {
                      setOpenId(item.id);
                    }
                  }}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** A gallery card: a live look at the artifact, then what it is. */
function ArtifactCard({
  item,
  versions,
  onOpen,
}: {
  item: Artifact;
  versions: number;
  onOpen: () => void;
}) {
  const Icon = KIND_ICONS[item.kind] ?? Package;
  return (
    <button
      className="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card/40 text-left transition-colors hover:border-border"
      data-testid={`artifact-${item.id}`}
      onClick={onOpen}
      type="button"
    >
      <div className="relative h-40 w-full overflow-hidden bg-muted/30">
        <ArtifactThumb item={item} />
        {/* Clicks go to the card, not into the preview. */}
        <span className="absolute inset-0" />
        {versions > 1 ? (
          <span className="absolute right-2 top-2 rounded-md bg-background/90 px-1.5 py-0.5 text-2xs font-medium shadow-sm">
            {versions} versions
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-3 p-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background/60">
          <Icon className="h-4 w-4 text-muted-foreground" />
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className="truncate text-sm font-medium">{item.title}</span>
          <span className="truncate text-xs text-muted-foreground">
            {item.agent} · {when(item.createdAt)}
          </span>
        </span>
      </div>
    </button>
  );
}

/**
 * The card's look at the artifact: the picture, the video's first frame, the
 * page or PDF drawn small (at desktop width, scaled down), else a colour.
 */
function ArtifactThumb({ item }: { item: Artifact }) {
  const src = item.path ? convertFileSrc(item.path) : null;
  const preview = item.previewPath ? convertFileSrc(item.previewPath) : null;
  if (item.kind === "image" && src) {
    return (
      <img
        alt=""
        className="h-full w-full object-cover"
        draggable={false}
        src={src}
      />
    );
  }
  if (item.kind === "model" && src && item.path) {
    return (
      <React.Suspense fallback={null}>
        <ModelThumb path={item.path} src={src} />
      </React.Suspense>
    );
  }
  if (item.kind === "video" && src) {
    return (
      <video
        className="h-full w-full object-cover"
        muted
        preload="metadata"
        src={`${src}#t=0.5`}
      />
    );
  }
  if (isBinaryFile(item.path) && src) {
    return (
      <React.Suspense fallback={null}>
        <BinaryThumb src={src} />
      </React.Suspense>
    );
  }
  if (editorKindOf(item.path)) {
    // A Document / Slides / Sheet made in the app's editors, drawn small.
    return <EditorFileView item={item} thumb />;
  }
  if (item.kind === "text" && src) {
    // The text itself, drawn small.
    return (
      <div className="pointer-events-none absolute left-0 top-0 w-[200%] origin-top-left scale-50 bg-background/80">
        <TextArtifact markdown={/\.md$/i.test(item.path ?? "")} src={src} />
      </div>
    );
  }
  const page =
    item.kind === "html" && src
      ? src
      : item.kind === "pdf" && src
        ? `${src}#toolbar=0&navpanes=0&view=FitH`
        : preview
          ? `${preview}#toolbar=0&navpanes=0&view=FitH`
          : null;
  if (page && item.kind === "html") {
    // Drawn at 1024×640 and scaled to the card, like a screenshot, on the
    // card itself in the app's theme.
    return (
      <ThemedFrame
        className="pointer-events-none absolute left-0 top-0 h-[640px] w-[1024px] origin-top-left scale-[0.27]"
        loading="lazy"
        src={page}
        tabIndex={-1}
        title={`Preview of ${item.title}`}
      />
    );
  }
  if (page) {
    // Drawn at 1024×640 and scaled to the card, like a screenshot.
    return (
      <iframe
        className="pointer-events-none absolute left-0 top-0 h-[640px] w-[1024px] origin-top-left scale-[0.27] border-0 bg-white"
        loading="lazy"
        sandbox={item.kind === "html" ? "allow-scripts" : undefined}
        src={page}
        tabIndex={-1}
        title={`Preview of ${item.title}`}
      />
    );
  }
  const Icon = KIND_ICONS[item.kind] ?? Package;
  return (
    <div
      className={cn(
        "flex h-full w-full flex-col items-center justify-center gap-2 bg-linear-to-br text-white/90",
        coverFor(item.id),
      )}
    >
      <Icon className="h-8 w-8" />
      {item.kind === "site" && item.url ? (
        <span className="max-w-[80%] truncate text-xs text-white/80">
          {item.url}
        </span>
      ) : null}
    </div>
  );
}

/** A page shown in chat at the height it says it needs: artifacts built for
 *  the app post `{ anythingHeight }` to their parent (see the agents' guide,
 *  BUZZ.md); one that doesn't gets a fixed frame and scrolls. */
const PAGE_HEIGHT = { initial: 576, min: 160, max: 1600 };

function SizedPage({ src, title }: { src: string; title: string }) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState(PAGE_HEIGHT.initial);
  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const wanted = Number(
        (event.data as { anythingHeight?: unknown } | null)?.anythingHeight,
      );
      if (!Number.isFinite(wanted) || wanted <= 0) return;
      setHeight(
        Math.min(PAGE_HEIGHT.max, Math.max(PAGE_HEIGHT.min, Math.ceil(wanted))),
      );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return (
    <ThemedFrame
      className="block w-full"
      ref={frame}
      src={src}
      style={{ height }}
      title={title}
    />
  );
}

/** A text artifact: Markdown rendered, anything else as it is. */
function TextArtifact({ src, markdown }: { src: string; markdown: boolean }) {
  const text = useQuery({
    queryKey: ["office", "artifact-text", src],
    queryFn: async () => {
      const response = await fetch(src);
      if (!response.ok)
        throw new Error(`couldn't read it (${response.status})`);
      return response.text();
    },
  });
  if (text.error) {
    return <p className="p-6 text-sm text-destructive">{String(text.error)}</p>;
  }
  if (text.data === undefined) return null;
  return markdown ? (
    <div className="px-6 py-5 text-sm">
      <Markdown className="leading-6" content={text.data} />
    </div>
  ) : (
    <pre className="whitespace-pre-wrap px-6 py-5 font-mono text-xs">
      {text.data}
    </pre>
  );
}

/** One artifact by id, for a channel's side panel. */
export function ArtifactPanel({
  id,
  onExpand,
  bare = false,
}: {
  id: string;
  /** Shown in a chat message: a button that opens it larger. */
  onExpand?: () => void;
  /** In a chat message: the artifact itself, no card around it. */
  bare?: boolean;
}) {
  const { data: items, isLoading } = useArtifacts();
  const item = items?.find((candidate) => candidate.id === id);
  if (isLoading) return null;
  if (!item) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        That artifact isn't in this server's Office.
      </p>
    );
  }
  return <ArtifactViewer bare={bare} compact item={item} onExpand={onExpand} />;
}

export function ArtifactViewer({
  item,
  compact = false,
  onExpand,
  bare = false,
  className,
}: {
  item: Artifact;
  className?: string;
  /** The artifact itself at full width (in chat), its buttons over a corner. */
  bare?: boolean;
  /** In a side panel: no border or header of its own beyond the title row. */
  compact?: boolean;
  onExpand?: () => void;
}) {
  const open = () =>
    void invoke("office_artifact_open", { id: item.id }).catch(() => {});
  // In a channel the Browser opens beside the chat; elsewhere, its tab.
  const showSite = (url: string) =>
    void invoke("browser_navigate", { url }).then(() =>
      openDeskPanel({ kind: "browser" }),
    );
  const src = item.path ? convertFileSrc(item.path) : null;
  const preview = item.previewPath ? convertFileSrc(item.previewPath) : null;

  let body: React.ReactNode;
  if (item.kind === "site" && item.url) {
    body = (
      <div className="flex flex-col items-start gap-3 p-6 text-sm">
        <p className="break-all text-muted-foreground">{item.url}</p>
        <Button onClick={() => showSite(item.url as string)}>
          <Globe className="h-4 w-4" />
          Open in the Browser
        </Button>
      </div>
    );
  } else if (item.kind === "image" && src) {
    body = (
      <img
        alt={item.title}
        className="mx-auto max-h-full max-w-full object-contain"
        src={src}
      />
    );
  } else if (item.kind === "model" && src && item.path) {
    body = (
      <React.Suspense fallback={null}>
        <ModelViewer path={item.path} src={src} />
      </React.Suspense>
    );
  } else if (item.kind === "video" && src) {
    // biome-ignore lint/a11y/useMediaCaption: agent-made video, no captions
    body = <video className="h-full w-full" controls src={src} />;
  } else if (item.kind === "audio" && src) {
    // biome-ignore lint/a11y/useMediaCaption: agent-made audio, no captions
    body = <audio className="m-6 w-[calc(100%-3rem)]" controls src={src} />;
  } else if (isBinaryFile(item.path) && src) {
    body = (
      <React.Suspense fallback={null}>
        <BinaryViewer src={src} />
      </React.Suspense>
    );
  } else if (editorKindOf(item.path)) {
    body = <EditorFileView item={item} />;
  } else if (item.kind === "text" && src) {
    body = <TextArtifact markdown={/\.md$/i.test(item.path ?? "")} src={src} />;
  } else if (item.kind === "html" && src) {
    body = (
      <ThemedFrame className="h-full w-full" src={src} title={item.title} />
    );
  } else if (item.kind === "pdf" && src) {
    body = (
      <iframe className="h-full w-full bg-white" src={src} title={item.title} />
    );
  } else if (preview) {
    body = (
      <iframe
        className="h-full w-full bg-white"
        src={preview}
        title={item.title}
      />
    );
  } else {
    body = (
      <p className="p-6 text-sm text-muted-foreground">
        The app can't show this kind of file here. Open it in its own app.
      </p>
    );
  }

  if (bare) {
    // Pages, PDFs and previews get room to be used in place; pictures, video
    // and text take their own size.
    const framed =
      (item.kind === "pdf" || item.kind === "html" || !!preview) &&
      item.kind !== "image" &&
      item.kind !== "video" &&
      item.kind !== "text";
    const page = item.kind === "html" && src;
    return (
      <div
        className={cn(
          "group relative overflow-hidden rounded-xl border border-border/60 bg-background/40",
          framed && !page && "h-[36rem]",
          item.kind === "model" && "h-[28rem]",
          item.kind === "image" && "[&_img]:max-h-[40rem]",
        )}
        data-testid="artifact-viewer"
        title={`${item.title} · ${item.agent}`}
      >
        {page ? <SizedPage src={src} title={item.title} /> : body}
        <div className="absolute right-2 top-2 flex gap-1 opacity-70 transition-opacity group-hover:opacity-100">
          {item.path ? (
            <Button
              aria-label="Open in its own app"
              className="h-7 bg-background/90 px-2 shadow-sm"
              onClick={open}
              size="sm"
              variant="outline"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open
            </Button>
          ) : null}
          {onExpand ? (
            <Button
              aria-label="Open larger beside the chat"
              className="h-7 w-7 bg-background/90 shadow-sm"
              data-testid="artifact-expand"
              onClick={onExpand}
              size="icon"
              variant="outline"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <section
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        compact
          ? "h-full"
          : "rounded-2xl border border-border/70 bg-background/40",
        className,
      )}
      data-testid="artifact-viewer"
    >
      <header className="flex items-center gap-3 border-b border-border/60 px-4 py-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 className="truncate text-sm font-semibold">{item.title}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {item.agent} · {when(item.createdAt)}
            {item.note ? ` · ${item.note}` : ""}
          </p>
        </div>
        {item.path ? (
          <Button onClick={open} size="sm" variant="outline">
            <ExternalLink className="h-4 w-4" />
            Open
          </Button>
        ) : null}
        {onExpand ? (
          <Button
            aria-label="Open larger beside the chat"
            data-testid="artifact-expand"
            onClick={onExpand}
            size="icon"
            variant="ghost"
          >
            <Maximize2 className="h-4 w-4" />
          </Button>
        ) : null}
      </header>
      <div
        className={cn(
          "flex-1 overflow-auto",
          compact ? "min-h-0" : "min-h-[24rem]",
        )}
      >
        {body}
      </div>
    </section>
  );
}

/** An opened artifact's title, renamed in place, and removing it. */
function ArtifactManage({
  item,
  versions,
  onDeleted,
}: {
  item: Artifact;
  versions: Artifact[];
  onDeleted: () => void;
}) {
  const client = useQueryClient();
  const [title, setTitle] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const refresh = () =>
    void client.invalidateQueries({ queryKey: ARTIFACTS_KEY });
  const rename = useMutation({
    // A new title is the whole thing's, every version of it.
    mutationFn: async (next: string) => {
      for (const version of versions.length ? versions : [item]) {
        await invoke("office_artifact_rename", { id: version.id, title: next });
      }
    },
    onSuccess: () => {
      refresh();
      setTitle(null);
    },
    onError: (error) => toast.error(String(error)),
  });
  const remove = useMutation({
    mutationFn: () => invoke("office_artifact_delete", { id: item.id }),
    onSuccess: () => {
      refresh();
      onDeleted();
      toast(`Deleted ${item.title}.`);
    },
    onError: (error) => toast.error(String(error)),
  });
  return (
    <>
      {title === null ? (
        <Button
          data-testid="artifact-rename"
          onClick={() => setTitle(item.title)}
          size="sm"
          variant="ghost"
        >
          <Pencil />
          Rename
        </Button>
      ) : (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim()) rename.mutate(title.trim());
          }}
        >
          <Input
            aria-label="Title"
            autoFocus
            className="h-8 w-64"
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setTitle(null)}
            value={title}
          />
          <Button
            aria-label="Save the title"
            className="h-8 w-8"
            size="icon"
            type="submit"
          >
            <Check className="h-4 w-4" />
          </Button>
        </form>
      )}
      <Button
        aria-label="Remove"
        data-testid="artifact-delete"
        onClick={() => setDeleting(true)}
        size="sm"
        variant="ghost"
      >
        <Trash2 />
      </Button>
      <AlertDialog onOpenChange={setDeleting} open={deleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {versions.length > 1 ? "this version of " : ""}
              {item.title}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {versions.length > 1 ? "The other versions stay. " : ""}It and
              its files are deleted for good; this can't be undone. Links to it
              in chat stop opening it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => remove.mutate()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Step between the versions of one thing; the latest is where it opens. */
function VersionPicker({
  versions,
  current,
  onPick,
}: {
  versions: Artifact[];
  current: Artifact;
  onPick: (id: string) => void;
}) {
  if (versions.length < 2) return null;
  const index = versions.findIndex((v) => v.id === current.id);
  const go = (to: number) => {
    const next = versions[to];
    if (next) onPick(next.id);
  };
  return (
    <div className="flex items-center gap-1" data-testid="artifact-versions">
      <Button
        aria-label="Older version"
        className="h-8 w-8"
        disabled={index <= 0}
        onClick={() => go(index - 1)}
        size="icon"
        variant="ghost"
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <span className="min-w-28 text-center text-xs text-muted-foreground">
        Version {index + 1} of {versions.length}
        {index === versions.length - 1 ? " (latest)" : ""}
      </span>
      <Button
        aria-label="Newer version"
        className="h-8 w-8"
        disabled={index >= versions.length - 1}
        onClick={() => go(index + 1)}
        size="icon"
        variant="ghost"
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );
}

/** Run a published page (a web game, say) full size in the app's Browser.
 *  The preview frame here is sandboxed with no origin of its own, so a game
 *  can't load its own levels and models there; in the Browser it runs from
 *  its folder, each path segment kept a real `/` so its relative files load. */
function playInBrowser(path: string) {
  const base = convertFileSrc("").replace(/\/?$/, "/");
  const url =
    base +
    path
      .replace(/\\/g, "/")
      .split("/")
      .map(encodeURIComponent)
      .join("/");
  void invoke("browser_navigate", { url })
    .then(() => openDeskPanel({ kind: "browser" }))
    .catch((error: unknown) =>
      toast.error(
        `Couldn't open it: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
}
