import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  horizontalListSortingStrategy,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  CheckCheck,
  Link2,
  Plus,
  Settings2,
  Snowflake,
  Sun,
  Ticket,
  Trash2,
} from "lucide-react";
import { setCompanyFrozen, useIsFrozen } from "@/features/office/lib/frozenOffices";
import { LayoutDashboard } from "lucide-react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as React from "react";

import type { Community } from "@/features/communities/types";
import { DeleteCommunityDialog } from "@/features/communities/ui/DeleteCommunityDialog";
import { EditCommunityDialog } from "@/features/communities/ui/EditCommunityDialog";
import { useCommunityIcons } from "@/features/communities/useCommunityIcons";
import { useMyRelayMembershipLookupQuery } from "@/features/community-members/hooks";
import {
  useCommunityUnread,
  type CommunityUnreadState,
} from "@/features/communities/useCommunityUnread";
import { useAppShell } from "@/app/AppShellContext";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { cn } from "@/shared/lib/cn";
import { isMacPlatform } from "@/shared/lib/platform";
import { getInitials } from "@/shared/lib/initials";
import { writeTextToClipboard } from "@/shared/lib/clipboard";

type CommunityRailProps = {
  communities: Community[];
  activeCommunityId: string | null;
  onSwitchCommunity: (id: string) => void;
  onAddCommunity: () => void;
  onUpdateCommunity: (
    id: string,
    updates: Partial<Pick<Community, "name" | "relayUrl" | "token">>,
  ) => void;
  onReorderCommunities: (orderedIds: string[]) => void;
  /** Leave a server and remove it from the app; the menu offers Delete when given. */
  onRemoveCommunity?: (
    id: string,
    options?: { leave?: boolean },
  ) => Promise<unknown>;
};

const MAX_BADGE = 99;

/**
 * Presentation decisions for one community button, derived from its observed
 * mention state. Pure so it can be unit-tested without a DOM. The `state` guard
 * ensures we NEVER render any indicator for a relay we could not observe
 * (`unknown`/`loading`/`error`) — only a `ready` observation is trusted.
 *
 * Two-tier indicator system:
 * - `showBadge`: numeric mention count (mentions/thread-replies present).
 * - `showDot`: plain unread dot when there are regular channel unreads but no
 *   mentions. Mutually exclusive with `showBadge` by construction.
 */
export function communityRailIndicators(unread: CommunityUnreadState): {
  mentionCount: number;
  showBadge: boolean;
  showDot: boolean;
  pending: boolean;
  badgeLabel: string;
} {
  const observed = unread.state === "ready";
  const mentionCount = observed ? (unread.count ?? 0) : 0;
  const showBadge = mentionCount > 0;
  const showDot = observed && unread.hasUnread && !showBadge;
  return {
    mentionCount,
    showBadge,
    showDot,
    pending: unread.state === "unknown" || unread.state === "loading",
    badgeLabel:
      mentionCount > MAX_BADGE ? `${MAX_BADGE}+` : String(mentionCount),
  };
}

/** True while the rail is laid out as a row (the top bar), so the active
 *  marker sits under a server and tooltips open below. */
const RailRowContext = React.createContext(false);

function CommunityButton({
  community,
  isActive,
  unread,
  iconUrl,
  onSwitch,
  menu,
  dragListeners,
  dragAttributes,
  isDragging,
}: {
  community: Community;
  isActive: boolean;
  unread: CommunityUnreadState;
  iconUrl: string | null;
  onSwitch: () => void;
  menu: React.ReactNode;
  dragListeners?: React.HTMLAttributes<HTMLElement>;
  dragAttributes?: React.HTMLAttributes<HTMLElement>;
  isDragging?: boolean;
}) {
  const { mentionCount, showBadge, showDot, badgeLabel } =
    communityRailIndicators(unread);
  const inRow = React.useContext(RailRowContext);
  const frozen = useIsFrozen(community.relayUrl);

  const tooltipLabel = `${
    showBadge
      ? `${community.name} — ${mentionCount} mention${mentionCount === 1 ? "" : "s"}`
      : showDot
        ? `${community.name} — unread`
        : community.name
  }${frozen ? " (frozen)" : ""}`;

  return (
    <ContextMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <ContextMenuTrigger asChild>
            <button
              aria-current={isActive ? "true" : undefined}
              aria-label={tooltipLabel}
              className={cn(
                "relative flex h-9 w-9 items-center justify-center touch-none outline-hidden focus:outline-none focus-visible:outline-none",
                isDragging && "opacity-30",
              )}
              data-testid={`community-rail-button-${community.id}`}
              onClick={onSwitch}
              type="button"
              {...dragAttributes}
              {...dragListeners}
            >
              {isActive ? (
                <span
                  aria-hidden="true"
                  className={
                    inRow
                      ? "absolute -bottom-1 h-1 w-5 rounded-t-full bg-primary"
                      : "absolute -left-2.5 h-5 w-1 rounded-r-full bg-primary"
                  }
                  data-testid={`community-rail-active-${community.id}`}
                />
              ) : null}
              <span
                className={cn(
                  "flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl bg-sidebar-accent/60 text-xs font-semibold text-sidebar-foreground/80 outline-2 outline-offset-2 outline-primary/0 transition-[outline-color]",
                  !isActive && "hover:outline-primary/50",
                  frozen && "opacity-50 grayscale",
                )}
              >
                {iconUrl ? (
                  <img
                    alt=""
                    className="h-full w-full object-cover"
                    data-testid={`community-rail-icon-${community.id}`}
                    draggable={false}
                    src={iconUrl}
                  />
                ) : (
                  getInitials(community.name) || "🏢"
                )}
              </span>
              {frozen ? (
                <span
                  className="absolute -left-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-sky-500 text-white ring-2 ring-sidebar"
                  data-testid={`community-rail-frozen-${community.id}`}
                >
                  <Snowflake className="h-2.5 w-2.5" />
                </span>
              ) : null}
              {showBadge ? (
                <span
                  className="absolute -bottom-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold text-primary-foreground ring-2 ring-sidebar"
                  data-testid={`community-rail-mentions-${community.id}`}
                >
                  {badgeLabel}
                </span>
              ) : showDot ? (
                <span
                  className="absolute -bottom-0.5 -right-0.5 h-2 w-2 shrink-0 rounded-full bg-primary ring-2 ring-sidebar"
                  data-testid={`community-rail-unread-dot-${community.id}`}
                >
                  <span className="sr-only">unread</span>
                </span>
              ) : null}
            </button>
          </ContextMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side={inRow ? "bottom" : "right"} sideOffset={8}>
          {tooltipLabel}
        </TooltipContent>
      </Tooltip>
      <ContextMenuContent data-testid={`community-rail-menu-${community.id}`}>
        {menu}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Freeze a company (stop its Office and agents, keep them stopped) or
 *  bring it back. */
function FreezeMenuItem({ community }: { community: Community }) {
  const frozen = useIsFrozen(community.relayUrl);
  return (
    <ContextMenuItem
      data-testid={`community-rail-freeze-${community.id}`}
      onClick={() => void setCompanyFrozen(community, !frozen)}
    >
      {frozen ? <Sun className="h-4 w-4" /> : <Snowflake className="h-4 w-4" />}
      {frozen ? "Unfreeze company" : "Freeze company"}
    </ContextMenuItem>
  );
}

function CommunityDragOverlay({
  community,
  iconUrl,
}: {
  community: Community;
  iconUrl: string | null;
}) {
  return (
    <div
      className="flex h-9 w-9 cursor-grabbing items-center justify-center overflow-hidden rounded-xl bg-primary text-xs font-semibold text-primary-foreground opacity-90 shadow-lg ring-1 ring-sidebar-border"
      data-buzz-flat
    >
      {iconUrl ? (
        <img
          alt=""
          className="h-full w-full object-cover"
          draggable={false}
          src={iconUrl}
        />
      ) : (
        getInitials(community.name) || "🏢"
      )}
    </div>
  );
}

function SortableCommunityButton({
  community,
  activeCommunityId,
  iconsByCommunity,
  unreadByCommunity,
  canInvite,
  onInvite,
  onSwitchCommunity,
  onMarkAllRead,
  onSetEditingCommunity,
  onDelete,
}: {
  community: Community;
  activeCommunityId: string | null;
  iconsByCommunity: Record<string, string | null | undefined>;
  unreadByCommunity: Record<string, CommunityUnreadState>;
  canInvite: boolean;
  onInvite: () => void;
  onSwitchCommunity: (id: string) => void;
  onMarkAllRead: (community: Community) => void;
  onSetEditingCommunity: (community: Community) => void;
  onDelete?: (community: Community) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: community.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <CommunityButton
        community={community}
        dragAttributes={attributes}
        dragListeners={listeners}
        iconUrl={iconsByCommunity[community.id] ?? null}
        isActive={community.id === activeCommunityId}
        isDragging={isDragging}
        menu={
          <>
            <ContextMenuItem onClick={() => onMarkAllRead(community)}>
              <CheckCheck className="h-4 w-4" />
              Mark all as read
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => {
                void writeTextToClipboard(community.relayUrl);
              }}
            >
              <Link2 className="h-4 w-4" />
              Copy community URL
            </ContextMenuItem>
            {canInvite ? (
              <ContextMenuItem onClick={onInvite}>
                <Ticket className="h-4 w-4" />
                Invite to community
              </ContextMenuItem>
            ) : null}
            <ContextMenuItem onClick={() => onSetEditingCommunity(community)}>
              <Settings2 className="h-4 w-4" />
              Community settings
            </ContextMenuItem>
            <ContextMenuSeparator />
            <FreezeMenuItem community={community} />
            {onDelete ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  className="text-destructive focus:text-destructive"
                  data-testid={`community-rail-delete-${community.id}`}
                  onClick={() => onDelete(community)}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete server
                </ContextMenuItem>
              </>
            ) : null}
          </>
        }
        onSwitch={() => onSwitchCommunity(community.id)}
        unread={
          unreadByCommunity[community.id] ?? {
            hasUnread: false,
            state: "unknown",
          }
        }
      />
    </div>
  );
}

/**
 * Discord/Slack-style vertical rail of communities on the far left of the app.
 * Shows a mention-count badge for inactive communities (observed via
 * `useCommunityUnread`) and switches relays on click. Right-click opens a
 * per-community menu for read state, community URL, invites, and settings.
 *
 * Hidden entirely with a single community — a rail of one adds no value.
 */
export function CommunityRail({
  communities,
  activeCommunityId,
  onSwitchCommunity,
  onAddCommunity,
  onUpdateCommunity,
  onReorderCommunities,
  onRemoveCommunity,
  layout = "column",
  className,
}: CommunityRailProps & {
  /** `column`: the rail at the left. `row`: servers across the top bar. */
  layout?: "column" | "row";
  className?: string;
}) {
  const inRow = layout === "row";
  const { unreadByCommunity, markCommunityRead } = useCommunityUnread(
    communities,
    activeCommunityId,
  );
  const iconsByCommunity = useCommunityIcons(communities);
  const { markAllChannelsRead, onOpenSettings } = useAppShell();
  const myMembershipQuery = useMyRelayMembershipLookupQuery();
  const activeRole = myMembershipQuery.data?.membership?.role;
  const canInviteToActiveCommunity =
    onOpenSettings !== null &&
    (activeRole === "owner" || activeRole === "admin");
  const [editingCommunity, setEditingCommunity] =
    React.useState<Community | null>(null);
  const [draggingId, setDraggingId] = React.useState<string | null>(null);
  const [deletingCommunity, setDeletingCommunity] =
    React.useState<Community | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  // Every community is a server on the rail, as in Discord: shown even with
  // one, so there's always a way to add the next.
  if (communities.length === 0) {
    return null;
  }

  const communityIds = communities.map((c) => c.id);
  const draggingCommunity = draggingId
    ? (communities.find((c) => c.id === draggingId) ?? null)
    : null;

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingId(event.active.id as string);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = communityIds.indexOf(active.id as string);
    const newIdx = communityIds.indexOf(over.id as string);
    if (oldIdx !== -1 && newIdx !== -1) {
      onReorderCommunities(arrayMove(communityIds, oldIdx, newIdx));
    }
  };

  const handleMarkAllRead = (community: Community) => {
    if (community.id === activeCommunityId) {
      markAllChannelsRead();
      return;
    }
    markCommunityRead(community.id).catch((error) => {
      console.warn(
        `[CommunityRail] mark all read failed community=${community.id}:`,
        error,
      );
    });
  };

  return (
    <RailRowContext.Provider value={inRow}>
      <nav
        aria-label="Communities"
        className={cn(
          inRow
            ? "relative flex h-full min-w-0 shrink items-center gap-2 overflow-x-auto px-1 [scrollbar-width:none] [&_button]:scale-90"
            : cn(
                "relative z-20 flex w-14 shrink-0 flex-col items-center gap-2.5 overflow-y-auto bg-sidebar px-2.5 pb-5",
                // Off macOS the top bar reaches over the rail's top (its buttons
                // sit at the window's left edge), so the rail starts below it.
                isMacPlatform()
                  ? "pt-[calc(var(--buzz-top-chrome-height,40px)+7px)]"
                  : "mt-(--buzz-top-chrome-height,40px) pt-[7px]",
              ),
          className,
        )}
        data-layout={layout}
        data-testid="community-rail"
      >
        <DashboardButton inRow={inRow} />
        <DndContext
          onDragEnd={handleDragEnd}
          onDragStart={handleDragStart}
          sensors={sensors}
        >
          <SortableContext
            items={communityIds}
            strategy={
              inRow
                ? horizontalListSortingStrategy
                : verticalListSortingStrategy
            }
          >
            {communities.map((community) => (
              <SortableCommunityButton
                key={community.id}
                activeCommunityId={activeCommunityId}
                canInvite={
                  community.id === activeCommunityId &&
                  canInviteToActiveCommunity
                }
                community={community}
                iconsByCommunity={iconsByCommunity}
                unreadByCommunity={unreadByCommunity}
                onInvite={() => onOpenSettings?.("community-members")}
                onMarkAllRead={handleMarkAllRead}
                onSetEditingCommunity={setEditingCommunity}
                onDelete={onRemoveCommunity ? setDeletingCommunity : undefined}
                onSwitchCommunity={onSwitchCommunity}
              />
            ))}
          </SortableContext>
          <DragOverlay>
            {draggingCommunity ? (
              <CommunityDragOverlay
                community={draggingCommunity}
                iconUrl={iconsByCommunity[draggingCommunity.id] ?? null}
              />
            ) : null}
          </DragOverlay>
        </DndContext>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Add community"
              className="flex h-9 w-9 items-center justify-center rounded-2xl bg-sidebar-accent/60 text-sidebar-foreground/70 outline-hidden transition-all hover:rounded-xl hover:bg-primary/80 hover:text-primary-foreground focus:outline-none focus-visible:outline-none"
              data-testid="community-rail-add"
              onClick={onAddCommunity}
              type="button"
            >
              <Plus className="h-4 w-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side={inRow ? "bottom" : "right"} sideOffset={8}>
            Add community
          </TooltipContent>
        </Tooltip>
        <EditCommunityDialog
          onOpenChange={(open) => {
            if (!open) setEditingCommunity(null);
          }}
          onSave={onUpdateCommunity}
          open={editingCommunity !== null}
          community={editingCommunity}
          showIconEditor={editingCommunity?.id === activeCommunityId}
          onDelete={
            onRemoveCommunity
              ? () => {
                  setDeletingCommunity(editingCommunity);
                  setEditingCommunity(null);
                }
              : undefined
          }
        />
        {onRemoveCommunity ? (
          <DeleteCommunityDialog
            community={deletingCommunity}
            onDelete={onRemoveCommunity}
            onOpenChange={(open) => {
              if (!open) setDeletingCommunity(null);
            }}
          />
        ) : null}
      </nav>
    </RailRowContext.Provider>
  );
}

/** Above the companies, as Discord's home: the dashboard of every company. */
function DashboardButton({ inRow }: { inRow: boolean }) {
  const navigate = useNavigate();
  const active = useRouterState({ select: (state) => state.location.pathname === "/dashboard" });
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-current={active ? "page" : undefined}
            aria-label="Dashboard"
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center outline-hidden transition-all focus:outline-none focus-visible:outline-none",
              active
                ? "rounded-xl bg-primary text-primary-foreground"
                : "rounded-2xl bg-sidebar-accent/60 text-sidebar-foreground/80 hover:rounded-xl hover:bg-primary/80 hover:text-primary-foreground",
            )}
            data-testid="community-rail-dashboard"
            onClick={() => void navigate({ to: "/dashboard" })}
            type="button"
          >
            <LayoutDashboard className="h-4 w-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent side={inRow ? "bottom" : "right"} sideOffset={8}>
          Dashboard: every company
        </TooltipContent>
      </Tooltip>
      {inRow ? null : <div className="h-px w-6 shrink-0 bg-sidebar-border" />}
    </>
  );
}
