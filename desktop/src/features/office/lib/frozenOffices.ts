import * as React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";

/**
 * Frozen companies: the owner can freeze one company, which stops its Office
 * (every agent with it, their memory freed) and keeps it stopped, even when
 * the company is opened, until it is unfrozen (office.rs). Its chat still
 * works; the team catches up on what arrived when it comes back.
 *
 * Kept here once for every screen (the server bar, the Dashboard, the Office
 * page): the list from the app's core, refreshed when it changes.
 */

/** A company's key, as the core keys Offices: its relay address. */
export const companyKey = (relayUrl: string): string =>
  relayUrl.trim().replace(/\/+$/, "").toLowerCase();

/** The error a frozen company's Office start returns (office.rs FROZEN_ERROR). */
export const isFrozenError = (message: string): boolean => /^frozen:/i.test(message.trim());

let frozen = new Set<string>();
let loaded = false;
const listeners = new Set<() => void>();
const notify = () => {
  for (const l of listeners) l();
};

async function refresh(): Promise<void> {
  if (!isTauri()) return;
  try {
    const list = await invoke<string[]>("office_frozen");
    frozen = new Set(list.map(companyKey));
    loaded = true;
    notify();
  } catch {
    // An older core without the command: nothing is frozen.
  }
}

let watching = false;
function watch(): void {
  if (watching || !isTauri()) return;
  watching = true;
  void refresh();
  void listen("office-frozen", () => void refresh());
}

const subscribe = (cb: () => void) => {
  watch();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

/** Whether this company (by relay address) is frozen. */
export function useIsFrozen(relayUrl: string | undefined | null): boolean {
  const key = relayUrl ? companyKey(relayUrl) : "";
  return React.useSyncExternalStore(
    subscribe,
    () => !!key && frozen.has(key),
    () => false,
  );
}

/** Every frozen company's key. */
export function useFrozenCompanies(): ReadonlySet<string> {
  return React.useSyncExternalStore(
    subscribe,
    () => frozen,
    () => frozen,
  );
}

export const frozenLoaded = (): boolean => loaded;

/**
 * Freeze or unfreeze a company. Freezing stops its Office now; unfreezing
 * lets it start again (the open page starts it, see the window event).
 */
export async function setCompanyFrozen(
  company: { name: string; relayUrl: string },
  on: boolean,
): Promise<void> {
  try {
    await invoke("office_set_frozen", { community: company.relayUrl, frozen: on });
    const key = companyKey(company.relayUrl);
    frozen = new Set(frozen);
    if (on) frozen.add(key);
    else frozen.delete(key);
    notify();
    window.dispatchEvent(new CustomEvent(FROZEN_CHANGED, { detail: { key, frozen: on } }));
    toast(
      on
        ? `${company.name} is frozen. Its Office and agents are stopped; its chat still works.`
        : `${company.name} is unfrozen. Its Office starts when you open it.`,
    );
  } catch (error) {
    toast.error(`Couldn't ${on ? "freeze" : "unfreeze"} ${company.name}: ${String(error)}`);
  }
}

/** Unfreeze the company that is open now (the Office page's button). */
export async function unfreezeCurrentCompany(): Promise<boolean> {
  try {
    await invoke("office_set_frozen", { community: "", frozen: false });
    await refresh();
    window.dispatchEvent(new CustomEvent(FROZEN_CHANGED, { detail: { frozen: false } }));
    return true;
  } catch (error) {
    toast.error(`Couldn't unfreeze this company: ${String(error)}`);
    return false;
  }
}

/** Fired on the window after a freeze or unfreeze, for pages to restart. */
export const FROZEN_CHANGED = "anything:office-frozen";
