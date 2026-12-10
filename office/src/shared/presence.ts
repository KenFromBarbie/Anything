/**
 * Agent presence, Discord-style: what each agent is doing ("Modeling in 3D"),
 * on what ("boat_trike"), since when ("for 40 min"), the steps it took, and
 * the newest thing it produced (so the app can show it live, like a screen
 * share). Derived from the hook stream's tool calls; dependency-free so the
 * main process, the renderer and tests can all use it.
 */

export type Activity =
  | 'Modeling in 3D'
  | 'Running a simulation'
  | 'Designing clothing'
  | 'Making an image'
  | 'Editing a video'
  | 'Building a site'
  | 'Making slides'
  | 'Writing a document'
  | 'Working on a spreadsheet'
  | 'Writing code'
  | 'Researching'
  | 'Reading'
  | 'Messaging'
  | 'Working';

/** What the app can show live, by file extension. */
export type LiveKind = 'model' | 'image' | 'video' | 'site' | 'pdf' | 'editor' | 'text';

export const LIVE_EXT: Record<string, LiveKind> = {
  glb: 'model', gltf: 'model', obj: 'model', stl: 'model',
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', svg: 'image',
  mp4: 'video', webm: 'video', mov: 'video',
  html: 'site', htm: 'site',
  pdf: 'pdf',
  md: 'text', txt: 'text', csv: 'text',
  // Code: shown like a terminal until the thing it makes exists.
  py: 'text', js: 'text', cjs: 'text', mjs: 'text', ts: 'text', tsx: 'text', jsx: 'text',
  rs: 'text', go: 'text', java: 'text', cs: 'text', cpp: 'text', c: 'text', h: 'text',
  css: 'text', json: 'text', yaml: 'text', yml: 'text', toml: 'text', sh: 'text', ps1: 'text'
};

export function liveKindOf(path: string): LiveKind | null {
  const p = path.toLowerCase();
  if (/\.(doc|slides|sheet|image|video|model|site)\.json$/.test(p)) return 'editor';
  const ext = p.split('.').pop() ?? '';
  return LIVE_EXT[ext] ?? null;
}

export interface PresenceStep { ts: number; text: string; /** The tool it used (Bash, Read, Edit, …). */ tool?: string }
export interface PresenceFile { path: string; kind: LiveKind; mtime: number; /** Only read, not made. */ fromRead?: boolean; /** The lines a read showed (sed -n 190,302p, head -n 40). */ lines?: [number, number] }

export interface Presence {
  activity: Activity;
  /** What it's on: a project folder or file name. */
  detail: string;
  /** When this activity started (epoch ms). */
  since: number;
  /** Last tool call (epoch ms). */
  lastAt: number;
  /** Finished its turn (idle since), or null while working. */
  idleSince: number | null;
  steps: PresenceStep[];
  /** The newest previewable thing it wrote, if any. */
  latest: PresenceFile | null;
  /** Folders it has been writing in (newest first). */
  dirs: string[];
  /** What it changed so far: the change log file and totals (added by main). */
  changes?: { file: string; count: number; added: number; removed: number; files: number; lastAt: number } | null;
}

/** A strong activity replaces the current one; a weak one (reading,
 *  searching, messaging) only shows when nothing strong is going on. */
const WEAK: Activity[] = ['Reading', 'Messaging', 'Working', 'Researching'];

const base = (p: string) => p.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? p;
const dirOf = (p: string) => {
  const n = p.replace(/\\/g, '/');
  const i = n.lastIndexOf('/');
  return i > 0 ? n.slice(0, i) : n;
};
const stem = (p: string) => base(p).replace(/\.[^.]+(\.json)?$/, '');

function byExtension(path: string): Activity | null {
  const p = path.toLowerCase();
  if (/\.(glb|gltf|obj|stl|blend|fbx)$/.test(p) || /\.model\.json$/.test(p)) return 'Modeling in 3D';
  if (/\.(png|jpe?g|webp|gif|svg|psd)$/.test(p) || /\.image\.json$/.test(p)) return 'Making an image';
  if (/\.(mp4|webm|mov|mkv)$/.test(p) || /\.video\.json$/.test(p)) return 'Editing a video';
  if (/\.(pptx|key)$/.test(p) || /\.slides\.json$/.test(p)) return 'Making slides';
  if (/\.(docx?|pdf|md|rtf)$/.test(p) || /\.doc\.json$/.test(p)) return 'Writing a document';
  if (/\.(xlsx?|csv|ods)$/.test(p) || /\.sheet\.json$/.test(p)) return 'Working on a spreadsheet';
  if (/\.(html?|css)$/.test(p) || /\.site\.json$/.test(p)) return 'Building a site';
  if (/\.(py|ts|tsx|js|jsx|mjs|cjs|rs|go|java|kt|swift|rb|php|c|cc|cpp|h|cs|sh|ps1|sql)$/.test(p)) return 'Writing code';
  return null;
}

/** While the stream shows a 3D model, the work is 3D work: a script that
 *  renders a picture of the model (a .png preview) labelled a hull edit
 *  "Making an image", and the label stuck. */
function modelWorkStaysModel<P extends { activity: Activity; latest: { kind: string } | null }>(p: P): P {
  return p.latest?.kind === 'model' && p.activity === 'Making an image' ? { ...p, activity: 'Modeling in 3D' } : p;
}

/** Refine "Writing code" from what the code is about. */
function byContent(text: string): Activity | null {
  const t = text.toLowerCase();
  // Explicit tool calls first, then what the script makes (a 3D file it
  // writes is 3D work even when it mentions a "simulation" or a "garment"),
  // then loose words.
  if (/simkit.*cloth|cloth\.(drape|tshirt|skirt|body)/.test(t)) return 'Designing clothing';
  if (/simkit.*(hydro|aero)|hydro\.boat|aero\.(vlm|wind_tunnel|airfoil|aircraft)|wind[_ ]tunnel|\bcfd\b/.test(t)) return 'Running a simulation';
  if (/\.model\.json|blender|bpy\.|three\.js|gltfexporter|trimesh|glb\.scene|simkit.*(mesh|glb)|\.(glb|gltf|stl|obj)\b/.test(t)) return 'Modeling in 3D';
  if (/sewing|garment|pattern piece/.test(t)) return 'Designing clothing';
  if (/simulat/.test(t)) return 'Running a simulation';
  if (/ffmpeg|moviepy|\.mp4\b|\.webm\b/.test(t)) return 'Editing a video';
  if (/python-pptx|pptx/.test(t)) return 'Making slides';
  if (/\bpil\b|from pil|imagemagick|\bconvert .*\.(png|jpg)|matplotlib|\.png\b/.test(t)) return 'Making an image';
  if (/index\.html|vite|next dev|npm (run )?(dev|build)|tailwind/.test(t)) return 'Building a site';
  return null;
}

export interface ToolCall {
  activity: Activity;
  detail?: string;
  step: string;
  /** A file it wrote. */
  wrote?: string;
  /** A file it read (shown live until it writes something). */
  read?: string;
  /** The lines that read showed, when the command says. */
  readLines?: [number, number];
}

/**
 * The file a shell command shows (cat, sed -n, head, tail, type,
 * Get-Content), as an absolute path when the command says where: the live view
 * opens it like the Read tool's. Null when it shows no single file.
 */
export function shellRead(cmd: string): string | undefined {
  const dir = /(?:^|[;&]\s*)cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(cmd);
  const base = dir ? (dir[1] ?? dir[2] ?? dir[3] ?? '') : '';
  const m = /(?:^|[;&|]\s*)(?:cat|type|head|tail|less|more|sed\s+-n\s+(?:"[^"]*"|'[^']*'|\S+)|get-content)(?:\s+-[\w]+(?:\s+\d+)?)*\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|<>]+))/i.exec(cmd);
  const file = m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
  if (!file || !/\.[a-z0-9]{1,6}$/i.test(file)) return undefined;
  if (/^([a-z]:)?[\\/]/i.test(file)) return file;
  if (!base || !/^([a-z]:)?[\\/]/i.test(base)) return undefined;
  return `${base.replace(/[\\/]+$/, '')}/${file}`;
}

/** The line range a shell read shows: sed -n 190,302p → [190, 302];
 *  head -n 40 / head -40 → [1, 40]. */
export function shellReadLines(cmd: string): [number, number] | undefined {
  const sed = /sed\s+-n\s+["']?(\d+),(\d+)p/.exec(cmd);
  if (sed) return [Number(sed[1]), Number(sed[2])];
  const head = /head\s+(?:-n\s*)?-?(\d+)/.exec(cmd);
  if (head) return [1, Number(head[1])];
  return undefined;
}

/** A file of the office itself (its data folder: the hive's board, tasks,
 *  hire/restore requests, mail and replies), never a deliverable. */
export function isOfficeFile(path: string): boolean {
  return /[\\/]hive[\\/](?!shared[\\/])|[\\/](spawn-requests|restore-requests|inbox|outbox|replies)[\\/]|[\\/]tasks\.json$/i.test(path);
}

/** What one tool call means. */
export function classify(tool: string, input: unknown): ToolCall {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const file = typeof i.file_path === 'string' ? i.file_path : typeof i.notebook_path === 'string' ? i.notebook_path : '';
  const name = tool.toLowerCase();
  if (['write', 'edit', 'multiedit', 'notebookedit'].includes(name) && file) {
    const content = [i.content, i.new_string, i.new_source].filter((x) => typeof x === 'string').join('\n');
    const ext = byExtension(file);
    const act = ext === 'Writing code' || ext === null ? (byContent(content + ' ' + file) ?? ext ?? 'Working') : ext;
    return { activity: act, detail: projectOf(file), step: `${name === 'write' ? 'Wrote' : 'Edited'} ${base(file)}`, wrote: file };
  }
  if (name === 'bash' || name === 'powershell') {
    const cmd = typeof i.command === 'string' ? i.command : '';
    if (/buzz-(post|reply)|hive.*send/.test(cmd)) return { activity: 'Messaging', step: 'Posted a message' };
    if (/buzz-show/.test(cmd)) {
      const t = /--title\s+"([^"]+)"/.exec(cmd)?.[1];
      return { activity: 'Working', step: `Published ${t ? `“${t}”` : 'a result'}` };
    }
    const act = byContent(cmd) ?? (/\b(python|node|npx|npm|pip|cargo|pytest|bun)\b/.test(cmd) ? 'Writing code' : 'Working');
    const short = commandGist(cmd).slice(0, 80);
    const target = /([\w./\\:-]+\.(py|js|ts|mjs|cjs|sh))\b/.exec(cmd)?.[1];
    // Only a path with a folder names the project (not a bare "run.py").
    return {
      activity: act,
      detail: target && /[\/]/.test(target) ? projectOf(target) : undefined,
      step: `Ran ${short}`,
      read: shellRead(cmd),
      readLines: shellReadLines(cmd),
    };
  }
  if (name === 'websearch') return { activity: 'Researching', step: `Searched “${String(i.query ?? '').slice(0, 60)}”` };
  if (name === 'webfetch') return { activity: 'Researching', step: `Read ${String(i.url ?? 'a page').slice(0, 70)}` };
  if (name === 'read' && file) return { activity: 'Reading', step: `Read ${base(file)}`, read: file };
  if (name === 'grep' || name === 'glob') return { activity: 'Reading', step: `Searched the files for ${String(i.pattern ?? '').slice(0, 40)}` };
  if (name === 'task' || name === 'agent') return { activity: 'Working', step: 'Started a helper' };
  return { activity: 'Working', step: `Used ${tool}` };
}

/** What a shell command does, without the boilerplate in front of it: the
 *  leading `cd "<folder>" &&` and `S="..."; W=...;` assignments every agent
 *  writes, which hid the real command ("Ran cd "C:/Users/…" && python …"). */
export function commandGist(cmd: string): string {
  let c = cmd.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 6; i++) {
    const next = c
      .replace(/^cd\s+("[^"]*"|'[^']*'|\S+)\s*(&&|;)\s*/i, '')
      .replace(/^(\$)?[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'[^']*'|\S+)\s*(;|&&)\s*/, '');
    if (next === c) break;
    c = next;
  }
  // An inline script reads better as what it is.
  if (/^(python3?|py)\s+(-I\s+)?-c\s/.test(c)) return 'python (inline script)';
  if (/^(python3?|py)\s+-\s*<</.test(c)) return 'python (inline script)';
  return c;
}

/** A tool's name as people read it: Bash, Read, Edit, a web search, an MCP
 *  server's tool by its own name. */
export function toolLabel(tool: string): string {
  const t = String(tool || '');
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(t);
  if (mcp) return `${mcp[2].replace(/_/g, ' ')} (${mcp[1].replace(/_/g, ' ')})`.slice(0, 40);
  const known: Record<string, string> = { bash: 'Bash', powershell: 'PowerShell', read: 'Read', edit: 'Edit', multiedit: 'Edit', write: 'Write', grep: 'Grep', glob: 'Glob', websearch: 'Web search', webfetch: 'Web page', task: 'Helper agent', agent: 'Helper agent', todowrite: 'To-do list', notebookedit: 'Notebook', monitor: 'Monitor', schedulewakeup: 'Wake-up timer' };
  return known[t.toLowerCase()] ?? t.slice(0, 40);
}

/** The project a file belongs to: its folder (or the file's own name). */
export function projectOf(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  const dir = parts.length > 1 ? parts[parts.length - 2] : '';
  const generic = /^(src|out|output|outputs|dist|build|scripts|tmp|work|assets|public|images|renders|models)$/i;
  return (dir && !generic.test(dir) ? dir : stem(path)).replace(/[_-]+/g, ' ').slice(0, 60);
}

const STEPS = 30;
/** After this much quiet the activity's clock restarts. */
const QUIET_MS = 15 * 60_000;

export class PresenceTracker {
  private byAgent = new Map<string, Presence>();

  get(agentId: string): Presence | undefined {
    return this.byAgent.get(agentId);
  }

  all(): Record<string, Presence> {
    return Object.fromEntries(this.byAgent);
  }

  /** A tool call starting (PreToolUse). */
  tool(agentId: string, tool: string, input: unknown, now = Date.now()): Presence {
    const c = classify(tool, input);
    // The office's own files (the task board, hire and restore requests, mail,
    // replies) are coordination, not work to watch: no stream, and what they
    // say ("simulation" in a hire request) doesn't make the job a simulation.
    if (c.wrote && isOfficeFile(c.wrote)) {
      c.wrote = undefined;
      c.activity = 'Messaging';
      c.detail = undefined;
    }
    if (c.read && isOfficeFile(c.read)) c.read = undefined;
    let p = this.byAgent.get(agentId);
    const stale = !p || now - p.lastAt > QUIET_MS;
    if (!p || stale) {
      p = { activity: c.activity, detail: c.detail ?? '', since: now, lastAt: now, idleSince: null, steps: p?.steps ?? [], latest: p?.latest ?? null, dirs: p?.dirs ?? [] };
    } else {
      const strongNow = !WEAK.includes(c.activity);
      const strongBefore = !WEAK.includes(p.activity);
      if (c.activity !== p.activity && (strongNow || !strongBefore)) {
        // "Writing code" inside a 3D/sim/clothing job doesn't change the job.
        const keep = c.activity === 'Writing code' && ['Modeling in 3D', 'Running a simulation', 'Designing clothing', 'Building a site', 'Making an image', 'Editing a video', 'Making slides'].includes(p.activity);
        if (!keep) {
          p = { ...p, activity: c.activity, since: now };
          if (c.detail) p.detail = c.detail;
        }
      } else if (c.detail && strongNow) {
        p = { ...p, detail: c.detail };
      }
    }
    p = { ...p, lastAt: now, idleSince: null, steps: [...p.steps, { ts: now, text: c.step, tool: toolLabel(tool) }].slice(-STEPS) };
    // Nothing made yet: show what it's reading (a project file, not the
    // office's own mail in the hive).
    if (c.read && !c.wrote && (!p.latest || p.latest.fromRead) && !/[\\/]hive[\\/]/i.test(c.read)) {
      const kind = liveKindOf(c.read);
      if (kind) p.latest = { path: c.read, kind, mtime: now, fromRead: true, ...(c.readLines ? { lines: c.readLines } : {}) };
    }
    // The office's own mail (inbox/outbox messages, moved away once handled)
    // is not work to show.
    if (c.wrote && /[\\/](inbox|outbox)[\\/]/i.test(c.wrote)) c.wrote = undefined;
    if (c.wrote) {
      const d = dirOf(c.wrote);
      p.dirs = [d, ...p.dirs.filter((x) => x !== d)].slice(0, 6);
      const kind = liveKindOf(c.wrote);
      // A script it edits doesn't hide what the script made (a .py edit
      // keeps the .glb on screen); the newer of equals wins.
      if (kind && (!p.latest || p.latest.fromRead || rank(kind) >= rank(p.latest.kind))) p.latest = { path: c.wrote, kind, mtime: now };
    }
    p = modelWorkStaysModel(p);
    this.byAgent.set(agentId, p);
    return p;
  }

  /** A file it produced some other way (a script's output). */
  produced(agentId: string, file: PresenceFile): Presence | undefined {
    const p = this.byAgent.get(agentId);
    if (!p) return undefined;
    if (p.latest && p.latest.path === file.path && p.latest.mtime >= file.mtime) return p;
    const better = !p.latest || p.latest.fromRead || file.mtime >= p.latest.mtime || rank(file.kind) > rank(p.latest.kind);
    if (!better) return p;
    const next = { ...p, latest: file, steps: [...p.steps, { ts: file.mtime, text: `Made ${base(file.path)}` }].slice(-STEPS) };
    if (p.activity === 'Writing code' || p.activity === 'Working') {
      const act = file.kind === 'model' ? 'Modeling in 3D' : file.kind === 'image' ? 'Making an image' : file.kind === 'video' ? 'Editing a video' : file.kind === 'site' ? 'Building a site' : null;
      if (act) Object.assign(next, { activity: act, since: p.since });
    }
    const shown = modelWorkStaysModel(next);
    this.byAgent.set(agentId, shown);
    return shown;
  }

  /** A file to show while it works, not one it made (the project's current
   *  model before it changes anything): no "Made" step, no credit. */
  showing(agentId: string, file: PresenceFile): Presence | undefined {
    const p = this.byAgent.get(agentId);
    if (!p || (p.latest && !p.latest.fromRead)) return p;
    const next = { ...p, latest: { ...file, fromRead: true } };
    this.byAgent.set(agentId, next);
    return next;
  }

  /** Its turn ended (Stop). */
  idle(agentId: string, now = Date.now()): Presence | undefined {
    const p = this.byAgent.get(agentId);
    if (!p) return undefined;
    const next = { ...p, idleSince: p.idleSince ?? now };
    this.byAgent.set(agentId, next);
    return next;
  }

  forget(agentId: string): void {
    this.byAgent.delete(agentId);
  }
}

/** A finished picture of the work outranks its source (a .glb over a .py). */
function rank(k: LiveKind): number {
  return { model: 6, video: 5, site: 4, image: 3, editor: 3, pdf: 2, text: 1 }[k] ?? 0;
}

/** "for 40 min" */
export function sinceLabel(since: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - since) / 60_000));
  if (m < 1) return 'just now';
  if (m < 60) return `for ${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `for ${h} h${r ? ` ${r} min` : ''}`;
}
