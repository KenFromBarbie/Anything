import * as React from "react";

import { saveCommunityDestination } from "@/features/communities/communityNavigationStorage";
import type { Community } from "@/features/communities/types";

/**
 * The app shell's companies (communities) and its way of switching between
 * them, for pages that work across companies (the dashboard). The shell
 * registers them; pages read them.
 */
type Companies = {
  list: Community[];
  activeId: string | null;
  switchTo: (id: string) => Promise<void> | void;
};

let current: Companies = { list: [], activeId: null, switchTo: () => undefined };
const listeners = new Set<() => void>();

export function setCompanies(next: Companies): void {
  current = next;
  for (const listener of listeners) listener();
}

export function useCompanies(): Companies {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
}

/** Go to a channel or DM of any company: switch to it and land there. */
export async function openInCompany(
  companies: Companies,
  companyId: string,
  channelId: string,
  navigate: (path: string) => void,
): Promise<void> {
  if (companyId === companies.activeId) {
    navigate(`/channels/${channelId}`);
    return;
  }
  saveCommunityDestination(companyId, { kind: "channel", channelId });
  await companies.switchTo(companyId);
}
