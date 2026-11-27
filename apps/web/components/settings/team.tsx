"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Mail, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import {
  changeMemberRole,
  inviteMember,
  removeMember,
  revokeInvite,
} from "@/app/(app)/[org]/sites/[siteId]/settings/actions";
import { ConfirmDialog } from "./confirm-dialog";

type Role = "owner" | "admin" | "approver" | "viewer";

export interface MemberRow {
  id: string;
  user_id: string;
  role: Role;
  created_at: string;
}

export interface InviteRow {
  id: string;
  email: string;
  role: Exclude<Role, "owner">;
  created_at: string;
}

const ROLE_PLAIN: Record<Role, string> = {
  owner: "Everything, including roles and billing",
  admin: "Settings, keys, facts and the kill switch",
  approver: "Approves or rejects changes, starts scans",
  viewer: "Reads the dashboard and reports",
};

const ROLE_NAME: Record<Role, string> = {
  owner: "Owner",
  admin: "Admin",
  approver: "Approver",
  viewer: "Viewer",
};

const joined = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

export function Team({
  orgId,
  members,
  invites,
  myRole,
  userId,
  emails,
}: {
  orgId: string;
  members: MemberRow[];
  invites: InviteRow[];
  myRole: Role;
  userId: string;
  /** Member emails by user id, from org_member_emails. */
  emails: Record<string, string>;
}) {
  const toast = useToast();
  const router = useRouter();
  const [roles, setRoles] = useState<Record<string, Role>>({});
  const [removing, setRemoving] = useState<MemberRow | null>(null);
  const [removeLoading, setRemoveLoading] = useState(false);
  const [hiddenInvites, setHiddenInvites] = useState<Set<string>>(new Set());
  const isOwner = myRole === "owner";
  const isAdmin = myRole === "owner" || myRole === "admin";

  async function changeRole(m: MemberRow, role: Role) {
    const before = roles[m.id] ?? m.role;
    setRoles((r) => ({ ...r, [m.id]: role }));
    const res = await changeMemberRole(orgId, m.id, role);
    if (!res.ok) {
      setRoles((r) => ({ ...r, [m.id]: before }));
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({ message: `Role changed to ${ROLE_NAME[role].toLowerCase()}.` });
    router.refresh();
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveLoading(true);
    const res = await removeMember(orgId, removing.id);
    setRemoveLoading(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setRemoving(null);
    toast.show({ message: "Member removed. They lose access straight away." });
    router.refresh();
  }

  async function revoke(inv: InviteRow) {
    setHiddenInvites((s) => new Set(s).add(inv.id));
    const res = await revokeInvite(orgId, inv.id);
    if (!res.ok) {
      setHiddenInvites((s) => {
        const n = new Set(s);
        n.delete(inv.id);
        return n;
      });
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({
      message: `Invite for ${inv.email} removed.`,
      undo: async () => {
        const back = await inviteMember(orgId, inv.email, inv.role);
        if (!back.ok) toast.show({ message: back.error, tone: "error" });
        router.refresh();
      },
    });
    router.refresh();
  }

  const pending = invites.filter((i) => !hiddenInvites.has(i.id));

  return (
    <div className="flex flex-col gap-4">
      <ul className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
        {members.map((m) => {
          const me = m.user_id === userId;
          const role = roles[m.id] ?? m.role;
          const editable = isOwner && !me && m.role !== "owner";
          const removable = isAdmin && !me && m.role !== "owner";
          const email = emails[m.user_id] ?? "Email not available";
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
              <div className="min-w-0 flex-1 basis-56">
                <p className="truncate text-[14px] font-medium" title={email}>
                  {email}
                  {me ? <span className="font-normal text-muted"> (you)</span> : null}
                </p>
                <p className="tabular text-[12px] text-muted">Joined {joined(m.created_at)}</p>
              </div>
              {editable ? (
                <select
                  aria-label={`Role for ${email}`}
                  value={role}
                  onChange={(e) => changeRole(m, e.target.value as Role)}
                  className="touch-target h-9 rounded-[8px] border border-line bg-surface-2 px-2 text-[16px] md:text-[14px]"
                >
                  <option value="admin">Admin</option>
                  <option value="approver">Approver</option>
                  <option value="viewer">Viewer</option>
                </select>
              ) : (
                <span className="text-[13px]">
                  <span className="font-medium">{ROLE_NAME[role]}</span>
                  <span className="hidden text-muted lg:inline">: {ROLE_PLAIN[role]}</span>
                </span>
              )}
              {removable ? (
                <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>
                  Remove...
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!isOwner ? <p className="text-[13px] text-muted">Only owners can change roles.</p> : null}

      {pending.length > 0 ? (
        <section aria-labelledby="invites-h" className="flex flex-col gap-2">
          <h3 id="invites-h" className="text-[14px] font-semibold">
            Waiting to join
          </h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
            {pending.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                <Mail aria-hidden className="size-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-[14px]">{inv.email}</p>
                  <p className="tabular text-[12px] text-muted">
                    {ROLE_NAME[inv.role]}, invited {joined(inv.created_at)}. Joins on first sign in.
                  </p>
                </div>
                {isAdmin ? (
                  <Button size="sm" variant="ghost" onClick={() => revoke(inv)}>
                    Remove invite
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {isAdmin ? <InviteForm orgId={orgId} /> : null}

      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remove this member?"
        body={
          removing
            ? `${emails[removing.user_id] ?? `This ${ROLE_NAME[removing.role].toLowerCase()}`} loses access to every site in this workspace straight away. You can invite them again later.`
            : ""
        }
        confirmLabel="Remove member"
        loading={removeLoading}
        onConfirm={confirmRemove}
      />
    </div>
  );
}

function InviteForm({ orgId }: { orgId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const router = useRouter();
  return (
    <form
      aria-labelledby="invite-h"
      className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        start(async () => {
          const email = String(fd.get("email") ?? "");
          const res = await inviteMember(orgId, email, String(fd.get("role") ?? "viewer"));
          if (!res.ok) {
            setError(res.error);
            return;
          }
          setError(null);
          form.reset();
          toast.show({
            message: `Invited ${email.trim()}. They join when they first sign in with that email.`,
          });
          router.refresh();
        });
      }}
    >
      <h3 id="invite-h" className="text-[14px] font-semibold">
        Invite someone
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5 text-[13px]">
          <span>Email</span>
          <input
            name="email"
            type="email"
            required
            autoComplete="off"
            placeholder="name@company.com"
            className="h-10 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] focus:border-line-strong md:text-[14px]"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px]">
          <span>Role</span>
          <select
            name="role"
            defaultValue="approver"
            className="touch-target h-10 rounded-[8px] border border-line bg-surface-2 px-2 text-[16px] md:text-[14px]"
          >
            <option value="admin">Admin</option>
            <option value="approver">Approver</option>
            <option value="viewer">Viewer</option>
          </select>
        </label>
        <Button type="submit" variant="secondary" loading={pending} className="h-10">
          <UserPlus aria-hidden className="size-4" />
          Invite
        </Button>
      </div>
      <p className="text-[13px] text-muted">
        Admins: {ROLE_PLAIN.admin.toLowerCase()}. Approvers: {ROLE_PLAIN.approver.toLowerCase()}. Viewers:{" "}
        {ROLE_PLAIN.viewer.toLowerCase()}.
      </p>
      {error ? (
        <p role="alert" className="text-[13px] text-bad">
          {error}
        </p>
      ) : null}
    </form>
  );
}
