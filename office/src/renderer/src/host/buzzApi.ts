/**
 * The Office's API for Buzz pages that show its data in Buzz's own UI: the
 * Tasks page (the agents' board, dispatch, the Notion sync) and the Agents page
 * (agent cards, header, queue, monitor).
 *
 * Buzz sends `{type:'api', id, op, args}`; the result comes back as
 * `{type:'api-result', id, ok, value | error}`. The Office also pushes a
 * compact snapshot of its agents (`{type:'state'}`) whenever they change.
 * Only the operations below exist, and they do what the Office's own controls
 * do (the same hive calls, the same store actions).
 */
import i18n from '@/i18n';
import { useStore, type Agent } from '@/store/store';
import { restartAgent } from '@/components/agentRestart';
import { isRestoring, lastRestoreNote, onRestoreChange, restoreFromHost, restoreProgress } from '@/hooks/useRestoreTeam';
import { openQuestion, parseTasks, type HiveTask, type HumanQA } from '@/components/TasksKanban';
import { acquireTerminal, disposeTerminal } from '@/components/terminalPool';
import { sectionOps } from '@/host/buzzSectionsApi';
import { OFFICE_CAST, DEFAULT_CHARACTER, lookFor, paintCastPortrait, type OfficeCharacterName } from '@/scene/office/cast';
import { PORTRAIT_H, PORTRAIT_W } from '@/scene/office/portraitArt';
import type { AccentColorName } from '@/design/tokens';
import {
  AGENT_PROVIDER_PRESETS,
  buildSpawnCommand,
  inferAgentProvider,
  isClaudeProvider,
  modelsForProvider,
  tokenizeCommand,
  type AgentProvider,
  type HarnessConfig
} from '@/store/config';

/** A cast member's portrait as a PNG data URL, drawn as on their floor card. */
const portraits = new Map<string, string>();
async function castPortrait(name: OfficeCharacterName): Promise<string> {
  const cached = portraits.get(name);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = PORTRAIT_W * 4;
  canvas.height = PORTRAIT_H * 4;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = false;
  await paintCastPortrait(ctx, name, 4);
  const url = canvas.toDataURL('image/png');
  portraits.set(name, url);
  return url;
}

/** The AI-account engine an agent signs in through (claude, codex, gemini). */
function accountEngineOf(a: Agent): string {
  const provider = inferAgentProvider(a.command, a.provider);
  return provider === 'codex' || provider === 'gemini' ? provider : provider === 'claude' || !provider ? 'claude' : String(provider);
}

/** What a reply to a blocked card without a written question answers. */
const BLOCKED_ASK = 'This task is blocked: what it waits on (an approval, a decision, access)';

const HIRE_ACCENTS: AccentColorName[] = ['coral', 'mint', 'sky', 'lemon', 'lilac', 'peach'];

function defaultModelFor(config: HarnessConfig, provider: AgentProvider): string | undefined {
  return isClaudeProvider(provider) ? config.defaultModel : config.providerDefaultModels?.[provider];
}

/** Buzz's Edit button for a worker (AgentDetailPanel opens its editor). */
export const EDIT_AGENT_EVENT = 'cth:edit-agent';

const STATUSES: HiveTask['status'][] = ['todo', 'doing', 'blocked', 'done'];
const TASK_FIELDS = ['title', 'description', 'status', 'assignee', 'priority'] as const;

type Args = Record<string, unknown>;
type Op = (args: Args) => Promise<unknown> | unknown;

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function newTaskId(): string {
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function checked<T extends { ok: boolean; error?: string }>(result: T, what: string): T {
  if (!result.ok) throw new Error(result.error ?? `${what} failed`);
  return result;
}

/**
 * Resolve the open question on a task, as the Office's Ask Me does: re-read the
 * ledger (never write a stale copy), find the question by its text so an
 * answer can't land on a different one the god swapped in, and patch only that
 * card's humanQA.
 */
async function resolveOpenQuestion(
  taskId: string,
  question: string,
  change: (entry: HumanQA) => HumanQA
): Promise<HiveTask> {
  const task = parseTasks(await window.cth.hiveTasks()).find((x) => x.id === taskId);
  if (!task) throw new Error('that task is gone');
  const open = openQuestion(task);
  if (!open || open.q !== question) throw new Error('the question changed; refresh and try again');
  const humanQA = (task.humanQA ?? []).map((e) => (e === open ? change(e) : e));
  checked(await window.cth.hivePatchTask(task.id, { humanQA }), 'saving the answer');
  return task;
}

/** The agent fields Buzz's Agents page shows. */
type QueueItem = { id: string; text: string; ts: number };

export function agentSummary(a: Agent, extra: { queue?: QueueItem[]; toolCalls?: number; presence?: unknown } = {}) {
  return {
    id: a.id,
    name: a.name,
    isGod: !!a.isGod,
    status: a.status,
    action: a.action,
    description: a.description,
    accent: a.accent,
    character: a.character,
    provider: a.provider ?? 'claude',
    model: a.model ?? null,
    progress: a.progress,
    hasTerminal: !!a.ptyId,
    cwd: a.cwd,
    contextTokens: a.contextTokens ?? null,
    contextLimit: a.contextLimit ?? null,
    project: a.project ?? '',
    onHold: !!a.onHold,
    queue: extra.queue ?? [],
    toolCalls: extra.toolCalls ?? 0,
    presence: extra.presence ?? null
  };
}

function liveAgent(id: unknown): Agent {
  const agent = useStore.getState().agents.find((x) => x.id === id);
  if (!agent) throw new Error('no such agent');
  return agent;
}

function snapshotOf(s: ReturnType<typeof useStore.getState>) {
  return {
    agents: s.agents.map((a) =>
      agentSummary(a, {
        queue: (s.messageQueues[a.id] ?? []).map((m) => ({ id: m.id, text: m.text, ts: m.ts })),
        toolCalls: s.toolCounts[a.id] ?? 0,
        presence: s.presence[a.id] ?? null
      })
    ),
    selectedId: s.selectedId,
    // Last session's agents, waiting to be restored (one by one or all).
    restorable: s.restorableAgents.map((a) => ({ id: a.id, name: a.name, description: a.description ?? '' })),
    restoring: isRestoring(),
    restoreProgress: restoreProgress()
  };
}

const ops: Record<string, Op> = {
  /** The app's editors guide (each editor's file format), written where every
   *  agent reads its tools: <hive>/tools/EDITORS.md. */
  'tools.editorGuide': async (a) => {
    const body = text(a.text, 200_000);
    if (!body) throw new Error('empty guide');
    const cfg = await window.cth.getConfig();
    if (!cfg.harnessHome) throw new Error('the Office is not set up');
    const hive = `${cfg.harnessHome.replace(/[\\/]+$/, '')}/hive`;
    const res = await window.cth.writeFile(hive, 'tools/EDITORS.md', body);
    if (!res.ok) throw new Error(res.error);
    return true;
  },
  /** Bring back last session's agents: these ids, or all of them. */
  'agents.restore': async (a) => {
    const ids = Array.isArray(a.ids) ? a.ids.map((x) => String(x)) : undefined;
    await restoreFromHost(ids);
    // Say what happened (a refused spawn used to look like a dead button).
    const note = lastRestoreNote();
    return { ok: !note || !/failed/.test(note), note };
  },

  /** Customize office (the CEO's desk): how the floor is laid out. */
  'office.layout': async () => (await window.cth.getConfig()).officeLayout ?? {},
  'office.setLayout': async (a) => {
    const raw = (a.layout ?? {}) as Record<string, unknown>;
    const styles = ['auto', 'luxury', 'comfort', 'standard', 'lean'] as const;
    const sizes = ['small', 'normal', 'large'] as const;
    const fillIn = (raw.fill ?? {}) as Record<string, unknown>;
    const layout = {
      style: styles.find((x) => x === raw.style) ?? 'auto',
      cafe: sizes.find((x) => x === raw.cafe) ?? 'normal',
      fill: {
        lounge: fillIn.lounge !== false,
        library: fillIn.library !== false,
        cafe: fillIn.cafe !== false,
        utility: fillIn.utility !== false,
      },
      cubicles: raw.cubicles !== false,
    };
    await window.cth.updateConfig({ officeLayout: layout });
    useStore.getState().setOfficeLayout(layout);
    return layout;
  },

  /** Settings → Office: restore everyone when the app opens (default off). */
  'restore.settings': async () => ({ always: (await window.cth.getConfig()).autoRestoreAll === true }),
  'restore.setAlways': async (a) => {
    const next = await window.cth.updateConfig({ autoRestoreAll: a.always === true });
    return { always: next.autoRestoreAll === true };
  },

  /** Take an agent off the restore list for good. */
  'agents.dismissRestorable': async (a) => {
    useStore.getState().removeRestorableAgent(text(a.id, 120));
    return { ok: true };
  },

  'tasks.list': async () => parseTasks(await window.cth.hiveTasks()),

  'tasks.add': async (a) => {
    const title = text(a.title, 300);
    if (!title) throw new Error('a task needs a title');
    const status = STATUSES.includes(a.status as HiveTask['status']) ? (a.status as HiveTask['status']) : 'todo';
    const task: HiveTask = {
      id: text(a.id, 80) || newTaskId(),
      title,
      description: text(a.description, 4000) || undefined,
      assignee: text(a.assignee, 80) || undefined,
      status,
      dependsOn: [],
      priority: typeof a.priority === 'number' ? a.priority : 3,
      createdAt: new Date().toISOString()
    };
    checked(await window.cth.hiveAddTask(task), 'adding the task');
    return task;
  },

  'tasks.patch': async (a) => {
    const id = text(a.id, 80);
    const raw = (a.patch ?? {}) as Args;
    const patch: Partial<HiveTask> = {};
    for (const key of TASK_FIELDS) {
      if (!(key in raw)) continue;
      if (key === 'status') {
        if (!STATUSES.includes(raw.status as HiveTask['status'])) throw new Error('unknown status');
        patch.status = raw.status as HiveTask['status'];
      } else if (key === 'priority') {
        if (typeof raw.priority === 'number') patch.priority = raw.priority;
      } else {
        (patch as Args)[key] = text(raw[key], key === 'description' ? 4000 : 300) || undefined;
      }
    }
    checked(await window.cth.hivePatchTask(id, patch), 'updating the task');
    return true;
  },

  'tasks.delete': async (a) => {
    checked(await window.cth.hiveDeleteTask(text(a.id, 80)), 'deleting the task');
    return true;
  },

  /** Work for the floor goes through Michael, as from the Office's dispatch box:
   *  a picked agent is passed on as a suggestion he may follow. */
  dispatch: async (a) => {
    const body = text(a.text, 8000);
    if (!body) throw new Error('describe the task');
    const suggested = useStore.getState().agents.find((x) => x.id === a.suggestedId && !x.isGod);
    const full = suggested
      ? `${body}\n\n${i18n.t('commandCenter.dispatchSuggestion', { name: suggested.name, id: suggested.id })}`
      : body;
    checked(
      await window.cth.hiveSend({ to: 'god', act: 'request', subject: i18n.t('commandCenter.taskFromHuman'), body: full }, 'human'),
      'dispatching'
    );
    return true;
  },

  /** Answer an agent's open question (Ask Me): recorded on the card, and
   *  Michael is told so he unblocks it and the work continues. */
  'askme.answer': async (a) => {
    const answer = text(a.text, 8000);
    if (!answer) throw new Error('write an answer');
    const question = typeof a.q === 'string' ? a.q : '';
    const task = await resolveOpenQuestion(text(a.taskId, 80), question, (e) => ({
      ...e, a: answer, answeredAt: new Date().toISOString()
    }));
    checked(
      await window.cth.hiveSend({
        to: 'god',
        act: 'inform',
        subject: `HUMAN ANSWER on task "${task.title}"`,
        body: [
          `The human answered the open question on task ${task.id} ("${task.title}"):`,
          `Q: ${question}`,
          `A: ${answer}`,
          "The answer is also recorded in the card's humanQA. Act on it, unblock the card, and continue the work."
        ].join('\n')
      }, 'human'),
      'telling Michael'
    );
    return true;
  },
  /** The owner's reply on a blocked card, from the Inbox: to its open
   *  question if it has one, else to the card being blocked (often it waits on
   *  an approval nobody wrote down as a question). Recorded in humanQA; Michael
   *  and whoever has the card are told, so it's unblocked and the work goes on. */
  'tasks.reply': async (a) => {
    const reply = text(a.text, 8000);
    if (!reply) throw new Error('write a reply');
    const task = parseTasks(await window.cth.hiveTasks()).find((x) => x.id === text(a.taskId, 80));
    if (!task) throw new Error('that task is gone');
    const now = new Date().toISOString();
    const open = openQuestion(task);
    const question = open?.q ?? BLOCKED_ASK;
    const humanQA = open
      ? (task.humanQA ?? []).map((e) => (e === open ? { ...e, a: reply, answeredAt: now } : e))
      : [...(task.humanQA ?? []), { q: BLOCKED_ASK, askedAt: now, a: reply, answeredAt: now }];
    checked(await window.cth.hivePatchTask(task.id, { humanQA }), 'saving the reply');
    const body = [
      `The human replied on task ${task.id} ("${task.title}"), which is ${task.status}:`,
      `Q: ${question}`,
      `A: ${reply}`,
      "It's recorded in the card's humanQA. If it approves or answers what the card waits on, unblock it and continue the work; if it asks for something else, do that."
    ].join('\n');
    checked(
      await window.cth.hiveSend({ to: 'god', act: 'inform', subject: `HUMAN REPLY on task "${task.title}"`, body }, 'human'),
      'telling Michael'
    );
    const assignee = task.assignee && useStore.getState().agents.find((x) => x.id === task.assignee && !x.isGod);
    if (assignee) {
      await window.cth.hiveSend({ to: assignee.id, act: 'inform', subject: `HUMAN REPLY on your task "${task.title}"`, body }, 'human');
    }
    return true;
  },
  /** The app switched an engine's AI account (Settings → AI accounts): an
   *  agent's CLI reads its account only when it starts, so restart this
   *  engine's agents onto it, continuing their conversations where the CLI
   *  can. Idle ones now; busy ones as soon as they're between steps, so no
   *  work is cut off. */
  'agents.accountChanged': async (a) => {
    const engine = text(a.engine, 20);
    const onEngine = (x: Agent) => !!x.ptyId && (accountEngineOf(x) === engine);
    const restart = async (x: Agent) => {
      try {
        await restartAgent(x, x.model, { resume: true, resumeOptional: true });
      } catch (error) {
        console.warn(`[buzzApi] restarting ${x.name} on the new account failed:`, error);
      }
    };
    const busy = (x: Agent) => x.status === 'working' || x.status === 'thinking';
    const waiting = new Set<string>();
    for (const agent of useStore.getState().agents.filter(onEngine)) {
      if (busy(agent)) waiting.add(agent.id);
      else await restart(agent);
    }
    if (waiting.size) {
      const started = Date.now();
      const tick = async () => {
        for (const id of [...waiting]) {
          const agent = useStore.getState().agents.find((x) => x.id === id);
          if (!agent || !onEngine(agent)) { waiting.delete(id); continue; }
          if (!busy(agent) || Date.now() - started > 30 * 60_000) {
            waiting.delete(id);
            await restart(agent);
          }
        }
        if (waiting.size) setTimeout(() => void tick(), 5_000);
      };
      setTimeout(() => void tick(), 5_000);
    }
    return { restarted: useStore.getState().agents.filter(onEngine).length - waiting.size, waiting: waiting.size };
  },
  /** Take a blocked card out of the Inbox without replying (it stays blocked). */
  'tasks.dismissBlocked': async (a) => {
    const task = parseTasks(await window.cth.hiveTasks()).find((x) => x.id === text(a.taskId, 80));
    if (!task) throw new Error('that task is gone');
    const now = new Date().toISOString();
    const open = openQuestion(task);
    const humanQA = open
      ? (task.humanQA ?? []).map((e) => (e === open ? { ...e, dismissedAt: now } : e))
      : [...(task.humanQA ?? []), { q: BLOCKED_ASK, askedAt: now, dismissedAt: now }];
    checked(await window.cth.hivePatchTask(task.id, { humanQA }), 'dismissing');
    return true;
  },
  /** Take an ask off Ask Me without answering; the question stays on the card. */
  'askme.dismiss': async (a) => {
    await resolveOpenQuestion(text(a.taskId, 80), typeof a.q === 'string' ? a.q : '', (e) => ({
      ...e, dismissedAt: new Date().toISOString()
    }));
    return true;
  },

  'agents.select': (a) => {
    const id = text(a.id, 80);
    if (!useStore.getState().agents.some((x) => x.id === id)) throw new Error('no such agent');
    useStore.getState().select(id);
    return true;
  },

  // ── One agent, as its panel's controls do ──────────────────────────────────

  /** Queue a message for the agent, as from its queue composer. */
  'agent.message': async (a) => {
    const agent = liveAgent(a.id);
    const body = text(a.text, 16000);
    if (!body) throw new Error('write a message');
    // The queue only reaches a running terminal. A CEO that isn't running
    // (failed to start, restarting) gets it in its inbox instead, which it
    // reads as soon as it's up; anyone else not running is an error, not a
    // message silently parked forever.
    const running = agent.ptyId
      ? (await window.cth.listPtys().catch(() => [])).some((p) => p.id === agent.ptyId)
      : false;
    if (!running) {
      if (agent.isGod) {
        await window.cth.hiveSend({ to: 'god', act: 'request', subject: 'From the owner', body }, 'human');
        void window.cth.trackMessageSent('composer');
        return true;
      }
      throw new Error(`${agent.name} isn't running; restore them first`);
    }
    useStore.getState().enqueueMessage(agent.id, body);
    void window.cth.trackMessageSent('composer');
    return true;
  },
  'agent.queue.remove': (a) => {
    const agent = liveAgent(a.id);
    useStore.getState().removeQueuedMessage(agent.id, text(a.messageId, 80));
    return true;
  },
  /** Pause (deny tools at the next boundary), halt after this step, steer, and
   *  the control state they report. */
  'agent.control': async (a) => window.cth.controlSnapshot(liveAgent(a.id).id),
  'agent.pause': async (a) => {
    const id = liveAgent(a.id).id;
    return a.on ? window.cth.controlPause(id, true) : window.cth.controlResume(id);
  },
  'agent.halt': async (a) => window.cth.controlHalt(liveAgent(a.id).id),
  'agent.steer': async (a) => {
    const body = text(a.text, 8000);
    if (!body) throw new Error('write what to steer with');
    return window.cth.controlSteer(liveAgent(a.id).id, body);
  },
  /** Take a worker aside (Michael stops handing them work) or release them. */
  'agent.hold': async (a) => {
    const agent = liveAgent(a.id);
    if (agent.isGod) throw new Error('Michael is never taken aside');
    const on = !!a.on;
    const result = await window.cth.hiveSetAgentHold(agent.id, on);
    if (!result?.ok) throw new Error(result?.error ?? 'could not set the hold');
    useStore.getState().updateAgent(agent.id, { onHold: on });
    return true;
  },
  'agent.ide': (a) => {
    useStore.getState().setIdeOpen(true, liveAgent(a.id).id);
    return true;
  },
  'agent.edit': (a) => {
    const agent = liveAgent(a.id);
    if (agent.isGod) throw new Error("Michael's settings are in the Office's Settings");
    useStore.getState().select(agent.id);
    setTimeout(() => window.dispatchEvent(new CustomEvent(EDIT_AGENT_EVENT, { detail: agent.id })), 0);
    return true;
  },
  /** Open a system terminal in the agent's folder. */
  /** What an agent's terminal shows right now, as text (the live view's
   *  Terminal tab: a simulation's output, the agent's own screen). */
  'agent.screen': (a) => {
    const agent = useStore.getState().agents.find((x) => x.id === text(a.id, 120));
    if (!agent?.ptyId) return { lines: [] as string[] };
    const buf = acquireTerminal(agent.ptyId).term.buffer.active;
    const rows = Math.min(400, Number(a.rows) || 200);
    const lines: string[] = [];
    for (let i = Math.max(0, buf.length - rows); i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return { lines };
  },
  'agent.openTerminal': async (a) => {
    const result = await window.cth.openTerminalAt(liveAgent(a.id).cwd);
    if (!result.ok) throw new Error(result.error ?? 'could not open a terminal');
    return true;
  },
  /** Close a worker's terminal and archive them (Buzz confirmed first). */
  'agent.archive': async (a) => {
    const agent = liveAgent(a.id);
    if (agent.isGod) throw new Error('Michael runs the floor and is never archived');
    if (agent.ptyId) {
      await window.cth.killPty(agent.ptyId);
      disposeTerminal(agent.ptyId);
    }
    useStore.getState().archiveAgent(agent.id);
    return true;
  },

  /** Every agent's floor headshot (PNG data URL), by name: the app shows it
   *  as their profile picture wherever they have none of their own. */
  'agents.portraits': async () => ({
    portraits: await Promise.all(
      useStore.getState().agents.map(async (a) => ({
        name: a.name,
        // The look the floor draws them with (see lookFor).
        portrait: await castPortrait(lookFor(a) as OfficeCharacterName),
      })),
    ),
  }),

  // ── Hiring and editing agents (Buzz's Add agent / Edit agent dialogs) ─────

  /** What the hire form offers: engines and their models, recent folders, the
   *  floor's cast and colors. */
  'hire.options': async () => {
    const config = await window.cth.getConfig();
    const initial = inferAgentProvider(config.defaultCommand);
    return {
      providers: AGENT_PROVIDER_PRESETS.filter((p) => p.id !== 'custom').map((p) => ({
        id: p.id,
        label: p.label,
        defaultModel: defaultModelFor(config, p.id) ?? null,
        models: p.supportsModel
          ? modelsForProvider(p.id)
            .filter((m): m is { id: string; label: string } => typeof m.id === 'string')
            .map((m) => ({ id: m.id, label: m.label }))
          : []
      })),
      defaultProvider: initial === 'custom' ? 'claude' : initial,
      repos: config.registeredRepos ?? [],
      characters: await Promise.all(OFFICE_CAST.map(async (c) => ({
        name: c.name, displayName: c.displayName, blurb: c.blurb, portrait: await castPortrait(c.name)
      }))),
      accents: HIRE_ACCENTS
    };
  },
  /** The system folder picker; null when cancelled. */
  'hire.chooseFolder': async () => {
    const result = await window.cth.chooseFolder();
    if (result.ok) return result.path;
    if (result.error === 'cancelled') return null;
    throw new Error(result.error);
  },
  /** Hire an agent onto the floor, as the Office's Add Agent form does. */
  'agents.hire': async (a) => {
    const config = await window.cth.getConfig();
    const name = text(a.name, 60);
    const cwd = text(a.cwd, 1000);
    if (!name) throw new Error('give the agent a name');
    if (!cwd) throw new Error('pick a folder for the agent to work in');
    const preset = AGENT_PROVIDER_PRESETS.find((p) => p.id === a.provider && p.id !== 'custom');
    if (!preset) throw new Error('pick an engine');
    const provider = preset.id as AgentProvider;
    const model = text(a.model, 120) || undefined;
    const character = OFFICE_CAST.some((c) => c.name === a.character)
      ? (a.character as OfficeCharacterName)
      : DEFAULT_CHARACTER;
    const accent = HIRE_ACCENTS.includes(a.accent as AccentColorName) ? (a.accent as AccentColorName) : 'sky';
    const description = text(a.description, 300) || 'a fresh harness';
    const goal = text(a.goal, 4000) || undefined;
    const isolate = a.isolate === true;
    // Permanent staff hire floor workers, which takes the spawn queue.
    const staff = a.staff === true;
    if (staff && !config.orchestratorMaySpawn) await window.cth.updateConfig({ orchestratorMaySpawn: true });

    const id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const ptyId = `pty-${id}`;
    const command = buildSpawnCommand(config, model, provider);
    const [exe, ...args] = tokenizeCommand(command.trim());
    const spawned = await window.cth.spawnPty({
      id: ptyId, cwd, command: exe, provider, args, cols: 100, rows: 30, isolate,
      hive: { id, name, provider, cwd, role: description, ...(staff ? { isStaff: true } : {}) }
    });
    if (!spawned.ok) throw new Error(spawned.error ?? 'the agent could not start');
    const spawnedCwd = spawned.cwd || cwd;
    const projectCwd = isolate ? cwd : spawnedCwd;
    const agent: Agent = {
      id, name, character, accent, description,
      project: projectCwd.split(/[\/]/).filter(Boolean).pop() ?? projectCwd,
      tmuxTarget: '', cwd: spawnedCwd, goal,
      status: 'idle', action: 'starting up', progress: 0, currentStation: 'desk',
      ptyId, command: command.trim(), provider, model,
      worktreePath: spawned.worktreePath, seedPrompt: spawned.seedPrompt, recentTextTs: Date.now(),
      ...(staff ? { staff: true } : {})
    };
    useStore.getState().addAgent(agent);
    useStore.getState().select(id);
    const repos = config.registeredRepos ?? [];
    if (repos[0] !== projectCwd) {
      await window.cth
        .updateConfig({ registeredRepos: [projectCwd, ...repos.filter((r) => r !== projectCwd && r !== cwd)] })
        .catch(() => null);
    }
    return { id };
  },
  /** An agent's editable details (name, look, briefing, engine). */
  'agent.details': (a) => {
    const agent = liveAgent(a.id);
    return {
      name: agent.name,
      character: agent.character,
      accent: agent.accent,
      description: agent.description,
      goal: agent.goal ?? '',
      provider: inferAgentProvider(agent.command, agent.provider),
      model: agent.model ?? null
    };
  },
  /** Save an agent's details, as the Office's Edit Agent form does (an engine
   *  change applies on the agent's next restart). */
  'agent.update': async (a) => {
    const agent = liveAgent(a.id);
    const config = await window.cth.getConfig();
    const preset = AGENT_PROVIDER_PRESETS.find((p) => p.id === a.provider);
    const provider = (preset?.id ?? inferAgentProvider(agent.command, agent.provider)) as AgentProvider;
    const model = typeof a.model === 'string' ? text(a.model, 120) || undefined : agent.model;
    useStore.getState().updateAgent(agent.id, {
      name: text(a.name, 60) || agent.name,
      character: OFFICE_CAST.some((c) => c.name === a.character) ? (a.character as OfficeCharacterName) : agent.character,
      accent: HIRE_ACCENTS.includes(a.accent as AccentColorName) ? (a.accent as AccentColorName) : agent.accent,
      provider,
      model,
      command: provider === 'custom' ? agent.command : buildSpawnCommand(config, model, provider),
      description: text(a.description, 300) || 'a fresh harness',
      goal: text(a.goal, 4000) || undefined
    });
    return true;
  },

  // ── The floor ──────────────────────────────────────────────────────────────

  /** Floor-wide auto-delivery of queued messages (one switch for every agent). */
  'floor.delivery': async () => {
    const god = useStore.getState().agents.find((x) => x.isGod) ?? useStore.getState().agents[0];
    if (!god) return { paused: false };
    const snap = await window.cth.controlSnapshot(god.id);
    return { paused: !!snap?.autoDeliveryPaused };
  },
  'floor.delivery.set': async (a) => {
    const paused = !!a.paused;
    await Promise.all(
      useStore.getState().agents.map((x) => window.cth.controlAutoDelivery(x.id, paused).catch(() => null))
    );
    return { paused };
  },
  /** Who is in the app's meeting room call, by name (case-insensitive):
   *  they gather at the conference table; [] ends the meeting. */
  'floor.meeting': async (a) => {
    const names = new Set(
      (Array.isArray(a.names) ? a.names : []).map((n: unknown) => String(n).trim().toLowerCase())
    );
    const ids = useStore.getState().agents
      .filter((x) => names.has(x.name.trim().toLowerCase()))
      .map((x) => x.id);
    useStore.getState().setMeeting(ids);
    return { ids };
  }
};

/** Run one API call from Buzz. */
export async function runBuzzApi(op: string, args: Args): Promise<unknown> {
  const fn = Object.prototype.hasOwnProperty.call(ops, op)
    ? ops[op]
    : Object.prototype.hasOwnProperty.call(sectionOps, op) ? sectionOps[op] : undefined;
  if (!fn) throw new Error(`unknown office operation: ${op}`);
  return fn(args ?? {});
}

/** Push the agents snapshot to Buzz now and whenever it changes (throttled). */
export function startStatePush(post: (message: Record<string, unknown>) => void): () => void {
  let last = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  const push = () => {
    timer = null;
    const message = snapshotOf(useStore.getState());
    const json = JSON.stringify(message);
    if (json === last) return;
    last = json;
    post({ type: 'state', ...message });
  };
  push();
  const schedule = () => {
    if (!timer) timer = setTimeout(push, 250);
  };
  const unsubscribe = useStore.subscribe(schedule);
  const unsubscribeRestore = onRestoreChange(schedule);
  return () => {
    unsubscribe();
    unsubscribeRestore();
    if (timer) clearTimeout(timer);
  };
}

/** Send the current snapshot even if it hasn't changed (Buzz asked for it). */
export function stateNow(): Record<string, unknown> {
  return { type: 'state', ...snapshotOf(useStore.getState()) };
}
