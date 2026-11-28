import * as React from "react";

import {
  callOffice,
  useOfficeAgents,
} from "@/features/office/lib/officeLink";

/**
 * The Office agents' floor headshots, by name, as their profile pictures:
 * an agent without a picture of its own shows its headshot wherever an
 * avatar is drawn (members, messages, mentions), not a letter.
 */

const portraits = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

const keyOf = (name: string) => name.trim().toLowerCase();

function publish(list: { name: string; portrait: string }[]) {
  let changed = false;
  for (const { name, portrait } of list) {
    if (!name || !portrait) continue;
    const key = keyOf(name);
    if (portraits.get(key) === portrait) continue;
    portraits.set(key, portrait);
    changed = true;
  }
  if (!changed) return;
  version++;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** An agent's headshot (a PNG data URL), or null when it has none. */
export function useAgentPortrait(name: string | null | undefined): string | null {
  React.useSyncExternalStore(subscribe, () => version, () => version);
  return name ? (portraits.get(keyOf(name)) ?? null) : null;
}

/** Keep the headshots in step with the Office's agents (mount once). */
export function useAgentPortraitSync(): void {
  const { agents, loaded } = useOfficeAgents();
  // Only a new agent or a new look needs new headshots.
  const looks = React.useMemo(
    () =>
      agents
        .map((a) => `${a.name}:${a.character}`)
        .sort()
        .join("|"),
    [agents],
  );
  React.useEffect(() => {
    if (!loaded || !looks) return;
    let cancelled = false;
    void callOffice<{ portraits: { name: string; portrait: string }[] }>(
      "agents.portraits",
    )
      .then((result) => {
        if (!cancelled && Array.isArray(result?.portraits))
          publish(result.portraits);
      })
      .catch(() => {
        // An older Office has no headshots: the letters stay.
      });
    return () => {
      cancelled = true;
    };
  }, [loaded, looks]);
}
