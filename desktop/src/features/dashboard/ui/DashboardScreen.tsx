import * as React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Building2,
  Cpu,
  Inbox,
  MemoryStick,
  MessageSquare,
  Send,
  Snowflake,
  Sparkles,
  Sun,
} from "lucide-react";
import { toast } from "sonner";
import { setCompanyFrozen, useIsFrozen } from "@/features/office/lib/frozenOffices";

import {
  type CompanyFeed,
  type Conversation,
  fetchCompanyFeed,
  sendToCompany,
} from "@/features/dashboard/lib/companyFeed";
import { openInCompany, useCompanies } from "@/features/dashboard/lib/companies";
import { ceoNameFor, setCeoName, useCeoNames } from "@/features/dashboard/lib/ceoNames";
import {
  aiAccountUsage,
  type AccountUsage,
  type EngineAccounts,
  listAiAccounts,
  windowTotal,
} from "@/features/settings/lib/aiAccounts";
import type { Community } from "@/features/communities/types";
import { getIdentity } from "@/shared/api/tauriIdentity";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { PageHeader } from "@/shared/ui/PageHeader";
import { useSidebar } from "@/shared/ui/sidebar";
import { Textarea } from "@/shared/ui/textarea";

type HarnessStats = { memTotal: number; memFree: number; agents: number; programs: number };

const REFRESH_MS = 30_000;

/** Every company at a glance: their conversations in one inbox (answer any of
 *  them from here), a message to every CEO at once, AI usage and how the
 *  machine is holding up. */
export function DashboardScreen() {
  useFoldedSidebar();
  const companies = useCompanies();
  const ceoNames = useCeoNames();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const me = useQuery({ queryKey: ["identity"], queryFn: getIdentity, staleTime: Infinity });
  const feeds = useQuery({
    queryKey: ["dashboard-feeds", companies.list.map((c) => c.id).join(","), me.data?.pubkey],
    enabled: !!me.data?.pubkey && companies.list.length > 0,
    queryFn: () =>
      Promise.all(companies.list.map((c) => fetchCompanyFeed(c, me.data?.pubkey ?? ""))),
    refetchInterval: REFRESH_MS,
  });
  const stats = useQuery({
    queryKey: ["harness-stats"],
    enabled: isTauri(),
    queryFn: () => invoke<HarnessStats>("harness_stats"),
    refetchInterval: 5_000,
  });
  const usage = useQuery({
    queryKey: ["dashboard-usage"],
    enabled: isTauri(),
    queryFn: async () => {
      const engines = await listAiAccounts();
      const rows: Array<{ engine: EngineAccounts; account: string; usage: AccountUsage }> = [];
      for (const engine of engines) {
        for (const account of engine.accounts.filter((a) => a.signedIn)) {
          try {
            rows.push({ engine, account: account.label, usage: await aiAccountUsage(engine.engine, account.id) });
          } catch {
            // an account we can't read usage for
          }
        }
      }
      return rows;
    },
    refetchInterval: 60_000,
  });

  const byId = new Map(companies.list.map((c) => [c.id, c]));
  const allFeeds: CompanyFeed[] = feeds.data ?? [];
  const inbox = allFeeds
    .flatMap((f) => f.conversations)
    .filter((c) => c.last)
    .sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0))
    .slice(0, 60);
  const waiting = inbox.reduce((n, c) => n + (c.kind === "dm" ? c.waiting : 0), 0);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["dashboard-feeds"] });

  const open = (c: Conversation) =>
    void openInCompany(companies, c.companyId, c.channelId, (path) => void navigate({ to: path })).catch(
      (error: Error) => toast.error(error.message),
    );

  const today = (usage.data ?? []).reduce((n, r) => n + windowTotal(r.usage.today), 0);
  const week = (usage.data ?? []).reduce((n, r) => n + windowTotal(r.usage.week), 0);
  const mem = stats.data;
  const memUsed = mem ? 1 - mem.memFree / Math.max(1, mem.memTotal) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="dashboard">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-6">
        <PageHeader
          description="Every company, their inbox and the machine running them."
          title="Dashboard"
        />

        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat icon={Building2} label="Companies" value={String(companies.list.length)} />
          <Stat icon={Inbox} label="Waiting on you" value={feeds.isLoading ? "…" : String(waiting)} />
          <Stat
            icon={Cpu}
            label="Agents running"
            note={mem ? `${mem.programs} programs` : undefined}
            value={mem ? String(mem.agents) : "–"}
          />
          <Stat
            icon={MemoryStick}
            label="Memory in use"
            note={mem ? `${gb(mem.memFree)} free of ${gb(mem.memTotal)}` : undefined}
            tone={memUsed !== null && memUsed > 0.85 ? "warn" : undefined}
            value={memUsed === null ? "–" : `${Math.round(memUsed * 100)}%`}
          />
          <Stat
            icon={Sparkles}
            label="AI usage today"
            note={usage.data ? `${tokens(week)} this week` : undefined}
            value={usage.data ? tokens(today) : "–"}
          />
        </div>

        <MessageAllCeos companies={companies.list} feeds={allFeeds} names={ceoNames} onSent={refresh} />

        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Companies</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {companies.list.map((company) => {
              const feed = allFeeds.find((f) => f.companyId === company.id);
              return (
                <CompanyCard
                  active={company.id === companies.activeId}
                  ceoName={ceoNameFor(company.id, ceoNames)}
                  company={company}
                  feed={feed}
                  key={company.id}
                  loading={feeds.isLoading}
                  onOpen={() => void companies.switchTo(company.id)}
                  onOpenConversation={open}
                  onSent={refresh}
                />
              );
            })}
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Inbox, every company</h2>
            <Button onClick={refresh} size="sm" variant="ghost">
              Refresh
            </Button>
          </div>
          {feeds.isLoading ? (
            <p className="text-sm text-muted-foreground">Reading every company…</p>
          ) : inbox.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <div className="flex flex-col divide-y divide-border rounded-xl border border-border bg-background/80">
              {inbox.map((c) => {
                const company = byId.get(c.companyId);
                if (!company) return null;
                return (
                  <InboxRow
                    company={company}
                    conversation={c}
                    key={`${c.companyId}:${c.channelId}`}
                    names={ceoNames}
                    onOpen={() => open(c)}
                    onSent={refresh}
                  />
                );
              })}
            </div>
          )}
        </section>

        {usage.data && usage.data.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">AI accounts</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {usage.data.map((row) => (
                <div className="rounded-xl border border-border bg-background/80 p-4" key={`${row.engine.engine}:${row.account}`}>
                  <div className="flex items-baseline justify-between">
                    <span className="font-medium">{row.account}</span>
                    <span className="text-xs text-muted-foreground">{row.engine.label}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-sm">
                    <Mini label="Last 5 h" value={tokens(windowTotal(row.usage.last5h))} />
                    <Mini label="Today" value={tokens(windowTotal(row.usage.today))} />
                    <Mini label="This week" value={tokens(windowTotal(row.usage.week))} />
                  </div>
                  {row.usage.limits.map((limit) => (
                    <div className="mt-2" key={limit.label}>
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>{limit.label}</span>
                        <span>{Math.round(limit.usedPercent)}%</span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn("h-full rounded-full", limit.usedPercent > 85 ? "bg-destructive" : "bg-primary")}
                          style={{ width: `${Math.min(100, limit.usedPercent)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** The sidebar is one company's channels; the dashboard is every company:
 *  fold it away while the dashboard is open, put it back on leaving. */
function useFoldedSidebar() {
  const { open, setOpen } = useSidebar();
  const openRef = React.useRef(open);
  openRef.current = open;
  const setOpenRef = React.useRef(setOpen);
  setOpenRef.current = setOpen;
  React.useEffect(() => {
    const wasOpen = openRef.current;
    setOpenRef.current(false);
    return () => setOpenRef.current(wasOpen);
  }, []);
}

function Stat({
  icon: Icon,
  label,
  value,
  note,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  note?: string;
  tone?: "warn";
}) {
  return (
    <div className={cn("rounded-xl border border-border bg-background/80 p-4", tone === "warn" && "border-destructive/50")}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <div className={cn("mt-1 text-2xl font-semibold tabular-nums", tone === "warn" && "text-destructive")}>{value}</div>
      {note ? <div className="text-xs text-muted-foreground">{note}</div> : null}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium tabular-nums">{value}</div>
    </div>
  );
}

function CompanyCard({
  company,
  feed,
  ceoName,
  active,
  loading,
  onOpen,
  onOpenConversation,
  onSent,
}: {
  company: Community;
  feed: CompanyFeed | undefined;
  ceoName: string;
  active: boolean;
  loading: boolean;
  onOpen: () => void;
  onOpenConversation: (c: Conversation) => void;
  onSent: () => void;
}) {
  const ceo = feed?.ceo ?? null;
  const waiting = (feed?.conversations ?? []).reduce((n, c) => n + (c.kind === "dm" ? c.waiting : 0), 0);
  const [editing, setEditing] = React.useState(false);
  const frozen = useIsFrozen(company.relayUrl);
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-background/80 p-4",
        frozen && "border-sky-500/40 bg-sky-500/5",
      )}
      data-testid="dashboard-company"
    >
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-sm font-semibold">
          {company.name.slice(0, 2).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{company.name}</div>
          <div className="text-xs text-muted-foreground">
            {editing ? (
              <Input
                autoFocus
                className="h-6 text-xs"
                defaultValue={ceoName}
                onBlur={(e) => {
                  setCeoName(company.id, e.currentTarget.value);
                  setEditing(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            ) : (
              <button className="hover:underline" onClick={() => setEditing(true)} title="Rename the CEO" type="button">
                {ceoName}, CEO of {company.name}
              </button>
            )}
          </div>
        </div>
        {frozen ? (
          <span
            className="flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-600 dark:text-sky-300"
            title="Its Office and agents are stopped until you unfreeze it"
          >
            <Snowflake className="h-3 w-3" />
            Frozen
          </span>
        ) : null}
        {waiting > 0 ? (
          <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">{waiting}</span>
        ) : null}
      </div>
      <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
        {loading
          ? "…"
          : feed?.error
            ? `Couldn't reach it: ${feed.error}`
            : ceo?.last
              ? `${ceo.last.fromMe ? "You" : ceoName}: ${plain(ceo.last.content)}`
              : "No messages with the CEO yet."}
      </p>
      {ceo ? <ReplyBox company={company} conversation={ceo} onSent={onSent} placeholder={`Message ${ceoName}…`} /> : null}
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onOpen} size="sm" variant={active ? "secondary" : "outline"}>
          {active ? "Current company" : "Open company"}
        </Button>
        {ceo ? (
          <Button onClick={() => onOpenConversation(ceo)} size="sm" variant="ghost">
            <MessageSquare className="h-3.5 w-3.5" />
            Open DM
          </Button>
        ) : null}
        <Button
          aria-label={frozen ? `Unfreeze ${company.name}` : `Freeze ${company.name}`}
          data-testid="dashboard-freeze"
          onClick={() => void setCompanyFrozen(company, !frozen)}
          size="sm"
          title={frozen ? "Unfreeze: its Office starts again when you open it" : "Freeze: stop its Office and agents until you unfreeze it"}
          variant="ghost"
        >
          {frozen ? <Sun className="h-3.5 w-3.5" /> : <Snowflake className="h-3.5 w-3.5" />}
          {frozen ? "Unfreeze" : "Freeze"}
        </Button>
      </div>
    </div>
  );
}

function InboxRow({
  company,
  conversation: c,
  names,
  onOpen,
  onSent,
}: {
  company: Community;
  conversation: Conversation;
  names: Record<string, string>;
  onOpen: () => void;
  onSent: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const author = c.last?.fromMe
    ? "You"
    : c.last?.author.isCeo
      ? ceoNameFor(company.id, names)
      : (c.last?.author.name ?? "");
  const title = c.with?.isCeo ? `${ceoNameFor(company.id, names)} (CEO)` : c.title;
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <button className="flex w-full items-start gap-3 text-left" onClick={() => setOpen((o) => !o)} type="button">
        <span className="mt-0.5 shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium">{company.name}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="truncate font-medium">{title}</span>
            {c.kind === "dm" && c.waiting > 0 ? (
              <span className="shrink-0 rounded-full bg-primary px-1.5 text-2xs text-primary-foreground">{c.waiting}</span>
            ) : null}
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{when(c.last?.at)}</span>
          </div>
          <p className={cn("text-sm text-muted-foreground", open ? "whitespace-pre-wrap" : "line-clamp-1")}>
            {author}: {open ? (c.last?.content ?? "") : plain(c.last?.content ?? "")}
          </p>
        </div>
      </button>
      {open ? (
        <div className="flex flex-col gap-2 pl-[4.5rem]">
          <ReplyBox company={company} conversation={c} onSent={onSent} placeholder={`Reply in ${company.name}…`} />
          <Button className="self-start" onClick={onOpen} size="sm" variant="ghost">
            Open in {company.name}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ReplyBox({
  company,
  conversation,
  placeholder,
  onSent,
}: {
  company: Community;
  conversation: Conversation;
  placeholder: string;
  onSent: () => void;
}) {
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await sendToCompany(company, conversation.channelId, text, conversation.with?.pubkey ?? null);
      setText("");
      toast.success(`Sent in ${company.name}`);
      onSent();
    } catch (error) {
      toast.error(`Couldn't send: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="flex items-end gap-2">
      <Textarea
        className="min-h-9 flex-1 resize-none text-sm"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void send();
          }
        }}
        placeholder={placeholder}
        rows={1}
        value={text}
      />
      <Button aria-label="Send" disabled={!text.trim() || sending} onClick={() => void send()} size="icon">
        <Send className="h-4 w-4" />
      </Button>
    </div>
  );
}

function MessageAllCeos({
  companies,
  feeds,
  names,
  onSent,
}: {
  companies: Community[];
  feeds: CompanyFeed[];
  names: Record<string, string>;
  onSent: () => void;
}) {
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const targets = companies
    .map((company) => ({ company, ceo: feeds.find((f) => f.companyId === company.id)?.ceo ?? null }))
    .filter((t): t is { company: Community; ceo: Conversation } => !!t.ceo);
  const send = async () => {
    if (!text.trim() || sending || targets.length === 0) return;
    setSending(true);
    const results = await Promise.allSettled(
      targets.map((t) => sendToCompany(t.company, t.ceo.channelId, text, t.ceo.with?.pubkey ?? null)),
    );
    setSending(false);
    const failed = targets.filter((_, i) => results[i].status === "rejected").map((t) => t.company.name);
    if (failed.length) toast.error(`Not sent to: ${failed.join(", ")}. Your text is kept to send it to them.`);
    if (failed.length < targets.length) {
      toast.success(`Sent to ${targets.length - failed.length} CEO${targets.length - failed.length === 1 ? "" : "s"}`);
      // Kept when any failed: it is still needed for those companies.
      if (!failed.length) setText("");
      onSent();
    }
  };
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border bg-background/80 p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">Message every CEO</h2>
        <span className="text-xs text-muted-foreground">
          {targets.length
            ? `To ${targets.map((t) => `${ceoNameFor(t.company.id, names)} (${t.company.name})`).join(", ")}`
            : "No CEO DMs found yet"}
        </span>
      </div>
      <div className="flex items-end gap-2">
        <Textarea
          className="min-h-16 flex-1 text-sm"
          onChange={(e) => setText(e.target.value)}
          placeholder="One message, sent to each company's CEO as a DM…"
          value={text}
        />
        <Button disabled={!text.trim() || sending || targets.length === 0} onClick={() => void send()}>
          <Send className="h-4 w-4" />
          Send to all
        </Button>
      </div>
    </section>
  );
}

/** A message as one line of plain text: no markdown marks, links as their
 *  text, code as its words. */
function plain(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|~~)(\S[\s\S]*?)\1/g, "$2")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function gb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

function when(at: number | undefined): string {
  if (!at) return "";
  const s = Date.now() / 1000 - at;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
