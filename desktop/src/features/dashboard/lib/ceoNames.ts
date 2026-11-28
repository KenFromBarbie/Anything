import * as React from "react";

/**
 * Each company's CEO has a name of their own (agents call themselves "CEO";
 * across companies that says nothing). Picked once per company, renameable on
 * the dashboard; kept on this computer.
 */
const KEY = "anything.ceoNames.v1";
const NAMES = ["Ava", "Theo", "Mila", "Ezra", "Nora", "Leo", "Iris", "Owen", "Lena", "Milo", "Ruby", "Felix", "Zara", "Hugo", "Elsa", "Jonah"];

function read(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

let names = read();
const listeners = new Set<() => void>();

export function setCeoName(companyId: string, name: string): void {
  const clean = name.trim().slice(0, 40);
  names = { ...names };
  if (clean) names[companyId] = clean;
  else delete names[companyId];
  try {
    localStorage.setItem(KEY, JSON.stringify(names));
  } catch {
    // kept for this session only
  }
  for (const listener of listeners) listener();
}

export function useCeoNames(): Record<string, string> {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => names,
    () => names,
  );
}

/** The CEO's name: the one chosen, else one picked from the company's id. */
export function ceoNameFor(companyId: string, chosen: Record<string, string>): string {
  if (chosen[companyId]) return chosen[companyId];
  let h = 0;
  for (const ch of companyId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return NAMES[h % NAMES.length];
}
