import { fetchObservedChannels } from "@/features/communities/communityUnreadObserver";
import type { Community } from "@/features/communities/types";
import { withReadOnlyRelayClient } from "@/shared/api/readOnlyRelayClient";
import { signRelayEvent } from "@/shared/api/tauri";
import type { RelayEvent } from "@/shared/api/types";
import {
  HOME_MENTION_EVENT_KINDS,
  KIND_STREAM_MESSAGE,
} from "@/shared/constants/kinds";

/**
 * One company's conversations, read from its relay without switching to it
 * (the same read-only connection the rail's unread dots use), for the
 * dashboard's inbox of every company.
 */

const KIND_PROFILE = 0;
/** Recent messages read per channel (enough for the last one and the
 *  "waiting" count since my last reply). */
const MESSAGES_PER_CHANNEL = 20;
const KIND_NIP29_GROUP_METADATA = 39000;
const KIND_NIP29_GROUP_MEMBERS = 39002;

export type Person = { pubkey: string; name: string; isCeo: boolean };

export type Conversation = {
  companyId: string;
  channelId: string;
  /** A DM's other person, or the channel's name. */
  title: string;
  kind: "dm" | "channel";
  /** The DM's other person (to tag on a reply). */
  with: Person | null;
  last: {
    id: string;
    author: Person;
    content: string;
    at: number;
    fromMe: boolean;
  } | null;
  /** Messages since my last reply that aren't mine (a rough "unanswered"). */
  waiting: number;
};

export type CompanyFeed = {
  companyId: string;
  conversations: Conversation[];
  /** The company CEO's DM, when there is one. */
  ceo: Conversation | null;
  error?: string;
};

const tag = (event: RelayEvent, name: string) =>
  event.tags.find((t) => t[0] === name)?.[1] ?? null;

function profileName(event: RelayEvent | undefined, pubkey: string): string {
  if (event) {
    try {
      const p = JSON.parse(event.content) as { display_name?: string; name?: string };
      const name = (p.display_name || p.name || "").trim();
      if (name) return name;
    } catch {
      // not a profile we can read
    }
  }
  return `${pubkey.slice(0, 8)}…`;
}

export async function fetchCompanyFeed(
  company: Community,
  myPubkey: string,
): Promise<CompanyFeed> {
  // A busy relay can time out once (the active company's, mid-sync): try again.
  const first = await readCompanyFeed(company, myPubkey);
  return first.error ? readCompanyFeed(company, myPubkey) : first;
}

async function readCompanyFeed(company: Community, myPubkey: string): Promise<CompanyFeed> {
  try {
    return await withReadOnlyRelayClient(company.relayUrl, async (client) => {
      const channels = await fetchObservedChannels(client, myPubkey);
      if (channels.length === 0) return { companyId: company.id, conversations: [], ceo: null };
      const ids = channels.map((c) => c.id);
      const [metadata, members, perChannel, mentions] = await Promise.all([
        client.fetchEvents({ kinds: [KIND_NIP29_GROUP_METADATA], "#d": ids, limit: 500 }),
        client.fetchEvents({ kinds: [KIND_NIP29_GROUP_MEMBERS], "#d": ids, limit: 500 }),
        // Each channel's own latest messages: one shared limit let busy
        // channels push a quiet DM (the CEO's) out, so it read as empty.
        Promise.all(
          ids.map((id) =>
            client.fetchEvents({ kinds: [KIND_STREAM_MESSAGE], "#h": [id], limit: MESSAGES_PER_CHANNEL }),
          ),
        ),
        client.fetchEvents({ kinds: [...HOME_MENTION_EVENT_KINDS], "#p": [myPubkey], limit: 40 }),
      ]);
      const messages = perChannel.flat();
      const nameOf = new Map<string, string>();
      for (const m of metadata) {
        const id = tag(m, "d");
        const name = tag(m, "name");
        if (id && name) nameOf.set(id, name);
      }
      const membersOf = new Map<string, string[]>();
      for (const m of members) {
        const id = tag(m, "d");
        if (id) membersOf.set(id, m.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]));
      }
      const all = [...messages, ...mentions];
      const pubkeys = new Set<string>(all.map((e) => e.pubkey));
      for (const list of membersOf.values()) for (const p of list) pubkeys.add(p);
      const profiles = await client.fetchEvents({ kinds: [KIND_PROFILE], authors: [...pubkeys], limit: 500 });
      const latestProfile = new Map<string, RelayEvent>();
      for (const p of profiles) {
        const seen = latestProfile.get(p.pubkey);
        if (!seen || p.created_at > seen.created_at) latestProfile.set(p.pubkey, p);
      }
      const person = (pubkey: string): Person => {
        const name = profileName(latestProfile.get(pubkey), pubkey);
        return { pubkey, name, isCeo: /\bceo\b/i.test(name) };
      };

      const byChannel = new Map<string, RelayEvent[]>();
      const seenIds = new Set<string>();
      for (const e of all) {
        const h = tag(e, "h");
        if (!h || seenIds.has(e.id)) continue;
        seenIds.add(e.id);
        const list = byChannel.get(h) ?? [];
        list.push(e);
        byChannel.set(h, list);
      }

      const conversations: Conversation[] = [];
      for (const channel of channels) {
        const list = (byChannel.get(channel.id) ?? []).sort((a, b) => b.created_at - a.created_at);
        const isDm = channel.channelType === "dm";
        const other = isDm
          ? (membersOf.get(channel.id) ?? []).find((p) => p !== myPubkey) ?? null
          : null;
        const top = list[0];
        if (!top && !isDm) continue;
        let waiting = 0;
        for (const e of list) {
          if (e.pubkey === myPubkey) break;
          waiting++;
        }
        conversations.push({
          companyId: company.id,
          channelId: channel.id,
          kind: isDm ? "dm" : "channel",
          title: isDm ? (other ? person(other).name : "Direct message") : `#${nameOf.get(channel.id) ?? "channel"}`,
          with: other ? person(other) : null,
          last: top
            ? {
                id: top.id,
                author: person(top.pubkey),
                content: top.content,
                at: top.created_at,
                fromMe: top.pubkey === myPubkey,
              }
            : null,
          waiting,
        });
      }
      conversations.sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
      const ceo = conversations.find((c) => c.kind === "dm" && c.with?.isCeo) ?? null;
      return { companyId: company.id, conversations, ceo };
    });
  } catch (error) {
    return {
      companyId: company.id,
      conversations: [],
      ceo: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Send a message into one of a company's channels or DMs, from anywhere. */
export async function sendToCompany(
  company: Community,
  channelId: string,
  content: string,
  mention?: string | null,
): Promise<void> {
  const text = content.trim();
  if (!text) return;
  const tags: string[][] = [["h", channelId]];
  if (mention) tags.push(["p", mention]);
  const event = await signRelayEvent({ kind: KIND_STREAM_MESSAGE, content: text, tags });
  await withReadOnlyRelayClient(company.relayUrl, (client) => client.publishEvent(event));
}
