import { useEffect } from 'react';
import { useStore, type Agent } from '@/store/store';
import { restartAgent } from '@/components/agentRestart';
import { acquireTerminal } from '@/components/terminalPool';
import { lastRestoreNote, restoreFromHost } from './useRestoreTeam';

/** Tell the CEO a restore it asked for didn't (fully) happen: the request
 *  file is used up, so without this the CEO waits on people who never come
 *  (overnight, low memory refused them and only the console knew). */
const toldAt = new Map<string, number>();
function tellCeoRestoreFailed(asked: string, why: string): void {
  // The same failure once per 10 minutes: a refusal repeated on every retry
  // would wake the CEO each time and feed itself.
  const now = Date.now();
  if (now - (toldAt.get(asked) ?? 0) < 10 * 60_000) return;
  toldAt.set(asked, now);
  void window.cth.hiveSend({
    to: 'god',
    act: 'inform',
    subject: 'Restore not done',
    body: `Your restore request (${asked}) didn't fully go through: ${why}. Nobody refused on purpose. Try again later (write a new restore request), or carry on with who is on the floor.`,
  }, 'system').catch(() => undefined);
}

/**
 * Dormant floor workers: a hired worker that has sat idle for a while has its
 * terminal closed (it costs memory and nothing else), but stays on the floor.
 * Mail or a queued message for it wakes it on its previous conversation
 * (--resume), so nothing it knew is lost. The CEO, the executives (staff) and
 * Michael's assistant are never put to sleep.
 */
const DORMANT_AFTER_MS = 10 * 60_000;
const CHECK_MS = 60_000;
const RESTING: Agent['status'][] = ['idle', 'success'];

export function canGoDormant(a: Agent): boolean {
  return !!a.ptyId && !a.isGod && !a.isAssistant && !a.staff && !a.onHold && a.id.startsWith('worker-');
}

const waking = new Set<string>();

/** Wake a dormant agent (once at a time); resolves when its terminal is back. */
export async function wakeDormant(a: Agent): Promise<void> {
  if (!a.dormant || waking.has(a.id)) return;
  waking.add(a.id);
  try {
    await restartAgent(a, a.model, { resume: true, resumeOptional: true });
    useStore.getState().updateAgent(a.id, { dormant: false, action: 'back at work' });
  } catch (err) {
    console.error('[dormancy] could not wake', a.id, err);
  } finally {
    waking.delete(a.id);
  }
}

/** Puts idle floor workers to sleep (see above). */
export function useDormancy(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const busySince: Record<string, number> = {};
    const iv = setInterval(() => {
      const now = Date.now();
      const { agents, messageQueues, updateAgent } = useStore.getState();
      for (const a of agents) {
        if (!canGoDormant(a) || a.dormant) continue;
        const resting = RESTING.includes(a.status) && !(messageQueues[a.id]?.length);
        if (!resting) { busySince[a.id] = now; continue; }
        const last = busySince[a.id] ?? (busySince[a.id] = now);
        if (now - last < DORMANT_AFTER_MS) continue;
        void window.cth.killPty(a.ptyId!).then(() => {
          updateAgent(a.id, { dormant: true, status: 'idle', action: 'resting (terminal closed until needed)' });
        }).catch(() => undefined);
      }
    }, CHECK_MS);
    return () => clearInterval(iv);
  }, [enabled]);
}

/**
 * The CEO brings the team back himself (restore-requests, see main): agents
 * from the last session are restored as the Restore team button does, and a
 * named agent that is resting is woken.
 */
export function useCeoRestores(enabled: boolean): void {
  // The executives are standing roles: after a restart they come back on
  // their own (the CEO can't delegate to an empty office).
  useEffect(() => {
    if (!enabled) return;
    const t = setTimeout(() => {
      const staff = useStore.getState().restorableAgents.filter((a) => a.staff).map((a) => a.id);
      if (staff.length) void restoreFromHost(staff).catch((err) => console.error('[restore] executives', err));
    }, 15_000);
    return () => clearTimeout(t);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    let busy = false;
    const iv = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const requests = await window.cth.takeRestoreRequests();
        for (const r of requests) {
          const { agents, restorableAgents } = useStore.getState();
          for (const a of agents) {
            if (a.dormant && (r.all || r.ids.includes(a.id))) await wakeDormant(a);
          }
          const ids = r.all ? undefined : r.ids.filter((id) => restorableAgents.some((a) => a.id === id));
          // Asked for by name but not restorable (tidied off the list, never
          // on it): say so, or mail waiting for them sits unread unseen.
          const missing = r.all
            ? []
            : r.ids.filter((id) => !ids?.includes(id) && !agents.some((a) => a.id === id));
          if (missing.length) {
            tellCeoRestoreFailed(
              missing.join(', '),
              'they are not on the restore list (their job was finished or they were set aside), so they cannot be brought back; hire a new worker for any open task of theirs',
            );
          }
          if (ids && ids.length === 0) continue;
          if (restorableAgents.length === 0) continue;
          const asked = r.all ? 'the whole team' : (ids ?? []).join(', ');
          try {
            await restoreFromHost(ids);
            const note = lastRestoreNote();
            if (note && /fail|refus|not enough/i.test(note)) tellCeoRestoreFailed(asked, note);
          } catch (err) {
            console.error('[restore] CEO restore failed', err);
            tellCeoRestoreFailed(asked, err instanceof Error ? err.message : String(err));
          }
        }
      } catch {
        /* the Office is still starting: next tick */
      } finally {
        busy = false;
      }
    }, 5000);
    return () => clearInterval(iv);
  }, [enabled]);
}

/**
 * The restore list stays short: a floor worker whose job is over (no open
 * task of its own, not seen for 12 hours) leaves it on its own, at start and
 * every half hour. Set aside, not deleted: its folder and notes stay.
 */
export function useTidyRestorable(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const tidy = async () => {
      try {
        const { restorableAgents, removeRestorableAgent } = useStore.getState();
        const workers = restorableAgents.filter((a) => a.id.startsWith('worker-'));
        if (!workers.length) return;
        const [reg, raw] = await Promise.all([window.cth.hiveRegistry(), window.cth.hiveTasks()]);
        const tasks = (Array.isArray(raw) ? raw : ((raw as { tasks?: unknown[] } | null)?.tasks ?? [])) as { assignee?: string; status?: string }[];
        const now = Date.now();
        for (const a of workers) {
          const open = tasks.some((t) => t.assignee === a.id && t.status !== 'done');
          const seen = Number((reg.agents?.[a.id] as { lastSeen?: number } | undefined)?.lastSeen ?? 0);
          if (open || now - seen < 12 * 3_600_000) continue;
          removeRestorableAgent(a.id);
        }
      } catch {
        /* next round */
      }
    };
    const first = setTimeout(() => void tidy(), 20_000);
    const iv = setInterval(() => void tidy(), 30 * 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(iv);
    };
  }, [enabled]);
}

/**
 * A restored agent whose previous conversation can't be found ("No
 * conversation found with session ID …": it was kept under another account or
 * folder) exits at once and sits dead. Start it again fresh instead: same
 * agent, folder, notes and inbox, a new conversation; its mail is delivered
 * as usual.
 */
export function useResumeFallback(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const watched = new Map<string, () => void>();
    const fellBack = new Set<string>();
    const sync = () => {
      const { agents } = useStore.getState();
      for (const a of agents) {
        const pty = a.ptyId;
        if (!pty || watched.has(pty)) continue;
        const off = window.cth.onPtyExit(pty, () => {
          let text = '';
          try {
            const buf = acquireTerminal(pty).term.buffer.active;
            for (let i = Math.max(0, buf.length - 40); i < buf.length; i++) text += `${buf.getLine(i)?.translateToString(true) ?? ''}
`;
          } catch { /* no terminal */ }
          if (!/No conversation found with session ID/i.test(text)) return;
          const agent = useStore.getState().agents.find((x) => x.ptyId === pty);
          if (!agent || fellBack.has(agent.id)) return; // once: no loops
          fellBack.add(agent.id);
          useStore.getState().updateAgent(agent.id, { action: 'starting fresh (previous conversation not found)' });
          void restartAgent(agent, agent.model, {}).catch((err) => console.error('[resume-fallback]', agent.id, err));
        });
        watched.set(pty, off);
      }
    };
    sync();
    const unsub = useStore.subscribe((st, prev) => {
      if (st.agents !== prev.agents) sync();
    });
    return () => {
      unsub();
      for (const off of watched.values()) off();
    };
  }, [enabled]);
}
