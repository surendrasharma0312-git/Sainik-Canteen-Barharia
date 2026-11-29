import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  KeyRound,
  Laptop,
  Lock,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  createStaffInvitation,
  forceLogoutAllDevices,
  formatFirestoreTime,
  ownerCancelOwnershipTransfer,
  ownerInitiateOwnershipTransfer,
  ownerRevokeAdminAccount,
  ownerSaveAdminPermissions,
  revokeStaffInvitation,
  subscribeAdminsForOwner,
  subscribeAuditLogsForOwner,
  subscribeOwnershipTransfersForOwner,
  subscribeStaffInvitationsForOwner,
  subscribeUserSessions,
} from '../services/canteenDataService';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  type AdminPermissions,
  type AdminRecord,
  type AuditLogEntry,
  type OwnershipTransferRequest,
  type StaffInvitation,
  type UserSessionRecord,
} from '../types/canteen';

const PERMISSION_LABELS: { key: keyof AdminPermissions; label: string; desc: string }[] = [
  { key: 'manageOrders', label: 'Manage Orders & Dispatch', desc: 'Confirm, pack, reassign, or cancel orders' },
  { key: 'manageProducts', label: 'Manage Products & Categories', desc: 'Add/edit inventory, pricing, stock, categories' },
  { key: 'manageDeliveryPartners', label: 'Manage Delivery Fleet', desc: 'Invite, approve, suspend delivery partners' },
  { key: 'manageStoreSettings', label: 'Store Settings & Coupons', desc: 'Toggle open/close, fees, areas, coupons' },
  { key: 'verifyCod', label: 'Verify COD Settlements', desc: 'Audit & settle cash collected by riders' },
  { key: 'viewReports', label: 'View Financial Reports', desc: 'Read daily/monthly order & revenue analytics' },
];

export function OwnerSecurityPanel() {
  const {
    firebaseUser,
    profile,
    ownershipConfig,
    isOwner,
    currentSessionId,
    reauthenticateWithGoogle,
    signOutUser,
  } = useAuth();

  const [admins, setAdmins] = useState<AdminRecord[]>([]);
  const [invites, setInvites] = useState<StaffInvitation[]>([]);
  const [transfers, setTransfers] = useState<OwnershipTransferRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [sessions, setSessions] = useState<UserSessionRecord[]>([]);

  // Invite Admin Form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [invitePerms, setInvitePerms] = useState<AdminPermissions>({
    ...DEFAULT_ADMIN_PERMISSIONS,
  });
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Ownership Transfer Multi-Step Form
  const [transferEmail, setTransferEmail] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [ackRevocation, setAckRevocation] = useState(false);
  const [ackSingleOwner, setAckSingleOwner] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');

  // Audit Log filter
  const [logSearch, setLogSearch] = useState('');

  useEffect(() => {
    if (!isOwner || !firebaseUser) return;
    const u1 = subscribeAdminsForOwner(setAdmins);
    const u2 = subscribeStaffInvitationsForOwner(setInvites);
    const u3 = subscribeOwnershipTransfersForOwner(setTransfers);
    const u4 = subscribeAuditLogsForOwner(setAuditLogs);
    const u5 = subscribeUserSessions(firebaseUser.uid, setSessions);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [isOwner, firebaseUser]);

  if (!isOwner || !firebaseUser) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center space-y-2">
        <ShieldAlert className="h-8 w-8 text-rose-600 mx-auto" />
        <h2 className="text-base font-extrabold text-rose-900">
          Owner Authority Required
        </h2>
        <p className="text-xs text-rose-700">
          Only the single backend-verified Owner can view or modify Admin accounts, audit logs, and ownership transfer controls.
        </p>
      </div>
    );
  }

  const pendingTransfer = transfers.find((t) => t.status === 'pending_recipient') || null;
  const expectedPhrase = transferEmail.trim()
    ? `TRANSFER OWNERSHIP TO ${transferEmail.trim().toLowerCase()}`
    : 'TRANSFER OWNERSHIP TO recipient@example.com';

  const handleInviteAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser.email) return;
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail.includes('@') || inviteName.trim().length < 2) {
      setNotice({ type: 'err', text: 'Enter a valid Google email and full name for the Admin.' });
      return;
    }
    setBusyAction('invite_admin');
    setNotice(null);
    try {
      await createStaffInvitation({
        email: cleanEmail,
        targetRole: 'admin',
        displayName: inviteName.trim(),
        permissions: invitePerms,
        invitedByUid: firebaseUser.uid,
        invitedByEmail: firebaseUser.email,
        actorRole: 'owner',
      });
      setInviteEmail('');
      setInviteName('');
      setNotice({
        type: 'ok',
        text: `Admin invitation sent for ${cleanEmail}. Ask them to sign in with Google and accept inside their Account tab.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to create Admin invitation.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAdminPerm = async (admin: AdminRecord, key: keyof AdminPermissions) => {
    if (!firebaseUser.email) return;
    setBusyAction(`perm_${admin.uid}_${key}`);
    setNotice(null);
    try {
      const nextPerms: AdminPermissions = {
        ...admin.permissions,
        [key]: !admin.permissions[key],
      };
      await ownerSaveAdminPermissions({
        admin,
        permissions: nextPerms,
        isSuspended: admin.isSuspended,
        ownerUid: firebaseUser.uid,
        ownerEmail: firebaseUser.email,
      });
      setNotice({ type: 'ok', text: `Updated permissions for ${admin.displayName}.` });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update permission.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAdminSuspended = async (admin: AdminRecord) => {
    if (!firebaseUser.email) return;
    setBusyAction(`susp_${admin.uid}`);
    setNotice(null);
    try {
      await ownerSaveAdminPermissions({
        admin,
        permissions: admin.permissions,
        isSuspended: !admin.isSuspended,
        ownerUid: firebaseUser.uid,
        ownerEmail: firebaseUser.email,
      });
      setNotice({
        type: 'ok',
        text: admin.isSuspended
          ? `Reactivated Admin ${admin.email}.`
          : `Suspended Admin ${admin.email} immediately.`,
      });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update status.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeAdmin = async (admin: AdminRecord) => {
    if (!firebaseUser.email) return;
    setBusyAction(`revoke_${admin.uid}`);
    setNotice(null);
    try {
      await ownerRevokeAdminAccount({
        adminUid: admin.uid,
        adminEmail: admin.email,
        ownerUid: firebaseUser.uid,
        ownerEmail: firebaseUser.email,
      });
      setNotice({ type: 'ok', text: `Revoked Admin account ${admin.email}.` });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to revoke Admin.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleInitiateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser.email) return;
    const cleanTarget = transferEmail.trim().toLowerCase();
    if (!cleanTarget.includes('@') || cleanTarget === firebaseUser.email.toLowerCase()) {
      setNotice({
        type: 'err',
        text: 'Enter a different verified recipient Google email address.',
      });
      return;
    }
    if (transferReason.trim().length < 5) {
      setNotice({ type: 'err', text: 'Provide a clear audit reason (minimum 5 characters).' });
      return;
    }
    if (!ackRevocation || !ackSingleOwner) {
      setNotice({ type: 'err', text: 'You must acknowledge all transfer consequences first.' });
      return;
    }
    if (confirmPhrase.trim() !== expectedPhrase) {
      setNotice({
        type: 'err',
        text: `Confirmation phrase mismatch. Type exactly: ${expectedPhrase}`,
      });
      return;
    }

    setBusyAction('initiate_transfer');
    setNotice(null);
    try {
      const reauthed = await reauthenticateWithGoogle();
      if (!reauthed) {
        setNotice({
          type: 'err',
          text: 'Fresh Google re-authentication is mandatory before initiating Ownership Transfer.',
        });
        return;
      }
      await ownerInitiateOwnershipTransfer({
        fromOwnerUid: firebaseUser.uid,
        fromOwnerEmail: firebaseUser.email,
        fromOwnerName: profile?.displayName || firebaseUser.displayName || 'Store Owner',
        toUserEmail: cleanTarget,
        reason: transferReason.trim(),
      });
      setTransferEmail('');
      setTransferReason('');
      setAckRevocation(false);
      setAckSingleOwner(false);
      setConfirmPhrase('');
      setNotice({
        type: 'ok',
        text: `Ownership Transfer initiated for ${cleanTarget}. It will ONLY complete after ${cleanTarget} signs in, re-verifies, and explicitly accepts.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to initiate ownership transfer.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const filteredLogs = auditLogs.filter((l) => {
    if (!logSearch.trim()) return true;
    const q = logSearch.toLowerCase();
    return (
      l.action.toLowerCase().includes(q) ||
      l.actorEmail.toLowerCase().includes(q) ||
      l.summary.toLowerCase().includes(q)
    );
  });

  const adminInvites = invites.filter((i) => i.targetRole === 'admin');

  return (
    <div className="space-y-6">
      {/* ACTIVE OWNER IDENTITY BANNER */}
      <div className="rounded-2xl border border-emerald-200 bg-emerald-950 text-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-11 w-11 rounded-xl bg-emerald-700 flex items-center justify-center shrink-0">
            <Crown className="h-6 w-6 text-amber-300" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">
              Single Active Owner Authority · Backend Enforced
            </p>
            <h2 className="text-lg font-extrabold">
              {ownershipConfig?.currentOwnerName || profile?.displayName || 'Verified Owner'}
            </h2>
            <p className="text-xs text-emerald-200 font-mono">
              {ownershipConfig?.currentOwnerEmail || firebaseUser.email} · UID {firebaseUser.uid.slice(0, 10)}…
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={async () => {
            if (!firebaseUser.email) return;
            await forceLogoutAllDevices(firebaseUser.uid, {
              email: firebaseUser.email,
              role: 'owner',
            });
            await signOutUser();
          }}
          className="min-h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 px-3.5 py-2 text-xs font-bold text-white whitespace-nowrap"
        >
          Force Logout All My Devices
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
            notice.type === 'err'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* 1. OWNER-CONTROLLED ADMIN INVITATIONS & GRANULAR PERMISSIONS */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <form
          onSubmit={handleInviteAdmin}
          className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-emerald-700" />
              Invite Store Admin
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              No public Admin registration exists. Only the verified Owner can issue Admin invitations with scoped permissions.
            </p>
          </div>

          <div className="space-y-2.5">
            <input
              type="text"
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="Admin Full Name"
              className="w-full min-h-10 rounded-xl border border-slate-300 px-3 text-xs"
            />
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="Verified Google Email (e.g. manager@gmail.com)"
              className="w-full min-h-10 rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Initial Granular Permissions
            </p>
            {PERMISSION_LABELS.map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={invitePerms[item.key]}
                  onChange={(e) =>
                    setInvitePerms((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="mt-0.5 accent-emerald-700"
                />
                <span className="text-xs">
                  <span className="font-bold text-slate-900 block">{item.label}</span>
                  <span className="text-[11px] text-slate-500">{item.desc}</span>
                </span>
              </label>
            ))}
          </div>

          <button
            type="submit"
            disabled={busyAction === 'invite_admin'}
            className="w-full min-h-11 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-60"
          >
            {busyAction === 'invite_admin' ? 'Issuing Invite...' : 'Create Controlled Admin Invite'}
          </button>
        </form>

        <div className="lg:col-span-3 rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700" />
            Active Admin Accounts ({admins.length})
          </h3>

          {admins.length === 0 ? (
            <p className="text-xs text-slate-500 py-5 text-center rounded-xl bg-slate-50 border border-dashed border-slate-200">
              No delegated Admin accounts yet. You currently operate as sole Owner.
            </p>
          ) : (
            <div className="space-y-3">
              {admins.map((admin) => (
                <div
                  key={admin.uid}
                  className={`rounded-xl border p-3.5 space-y-3 ${
                    admin.isSuspended
                      ? 'border-rose-200 bg-rose-50/40'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-slate-900">
                        {admin.displayName}{' '}
                        {admin.isSuspended && (
                          <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                            SUSPENDED
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 font-mono">{admin.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleAdminSuspended(admin)}
                        className="min-h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        {admin.isSuspended ? 'Reactivate' : 'Suspend'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRevokeAdmin(admin)}
                        className="min-h-8 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 flex items-center gap-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {PERMISSION_LABELS.map((p) => (
                      <label
                        key={p.key}
                        className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(admin.permissions?.[p.key])}
                          onChange={() => handleToggleAdminPerm(admin, p.key)}
                          className="accent-emerald-700"
                        />
                        <span className="truncate">{p.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {adminInvites.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <p className="text-xs font-bold text-slate-700">Admin Invitations Log</p>
              <div className="space-y-2">
                {adminInvites.slice(0, 6).map((inv) => (
                  <div
                    key={inv.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {inv.displayName} · {inv.email}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Status: <span className="font-bold uppercase">{inv.status}</span> ·{' '}
                        {formatFirestoreTime(inv.createdAt)}
                      </p>
                    </div>
                    {inv.status === 'pending' && firebaseUser.email && (
                      <button
                        type="button"
                        onClick={() =>
                          revokeStaffInvitation({
                            inviteId: inv.id,
                            actorUid: firebaseUser.uid,
                            actorEmail: firebaseUser.email || '',
                            actorRole: 'owner',
                          })
                        }
                        className="min-h-8 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. SECURE OWNERSHIP TRANSFER SYSTEM (HIGH-SECURITY PRIVATE SECTION) */}
      <div className="rounded-2xl border-2 border-amber-200 bg-white p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              Secure Ownership Transfer System
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Transfers sole Owner / Super Admin authority atomically. Requires fresh Google re-authentication, recipient verification &amp; explicit acceptance, and immediately revokes previous Owner authority upon completion.
            </p>
          </div>
        </div>

        {pendingTransfer ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-amber-800">
                  Pending Transfer Lock Active (Concurrent Transfers Blocked)
                </p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">
                  Awaiting explicit acceptance by{' '}
                  <span className="font-mono">{pendingTransfer.toUserEmail}</span>
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Reason: {pendingTransfer.reason} · Initiated {formatFirestoreTime(pendingTransfer.createdAt)}
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction === 'cancel_transfer'}
                onClick={async () => {
                  if (!firebaseUser.email) return;
                  setBusyAction('cancel_transfer');
                  try {
                    await ownerCancelOwnershipTransfer({
                      transferId: pendingTransfer.id,
                      ownerUid: firebaseUser.uid,
                      ownerEmail: firebaseUser.email,
                    });
                    setNotice({ type: 'ok', text: 'Pending ownership transfer cancelled.' });
                  } catch (err) {
                    setNotice({
                      type: 'err',
                      text: err instanceof Error ? err.message : 'Unable to cancel transfer.',
                    });
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="min-h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-bold flex items-center gap-1.5"
              >
                <XCircle className="h-4 w-4" />
                Cancel Pending Transfer
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleInitiateTransfer} className="space-y-3.5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  New Owner Verified Google Email
                </label>
                <input
                  type="email"
                  value={transferEmail}
                  onChange={(e) => setTransferEmail(e.target.value)}
                  placeholder="new.owner@gmail.com"
                  className="w-full min-h-11 rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Audit Reason for Transfer
                </label>
                <input
                  type="text"
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="e.g., Business handover to Managing Director"
                  className="w-full min-h-11 rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3.5 space-y-2 text-xs text-rose-950">
              <p className="font-extrabold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                Irreversible Authority Consequences
              </p>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackRevocation}
                  onChange={(e) => setAckRevocation(e.target.checked)}
                  className="mt-0.5 accent-rose-600"
                />
                <span>
                  I understand that once the recipient accepts, my Owner privileges will be revoked immediately and permanently in Firestore rules.
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackSingleOwner}
                  onChange={(e) => setAckSingleOwner(e.target.checked)}
                  className="mt-0.5 accent-rose-600"
                />
                <span>
                  I understand only ONE verified active Owner can exist at any time and this transfer is permanently recorded in immutable audit logs.
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Type exact confirmation phrase:{' '}
                <span className="font-mono text-rose-700 select-all">{expectedPhrase}</span>
              </label>
              <input
                type="text"
                value={confirmPhrase}
                onChange={(e) => setConfirmPhrase(e.target.value)}
                placeholder={expectedPhrase}
                className="w-full min-h-11 rounded-xl border border-slate-300 px-3 text-xs font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={busyAction === 'initiate_transfer'}
              className="min-h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-5 py-2.5 text-xs font-bold flex items-center gap-2 disabled:opacity-60"
            >
              <Lock className="h-4 w-4" />
              {busyAction === 'initiate_transfer'
                ? 'Verifying Identity...'
                : 'Re-Authenticate with Google & Initiate Transfer'}
            </button>
          </form>
        )}

        {transfers.length > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <p className="text-xs font-bold text-slate-700">Permanent Ownership Transfer Ledger</p>
            <div className="space-y-1.5">
              {transfers.map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-mono font-bold text-slate-800">{t.fromOwnerEmail}</span>{' '}
                    → <span className="font-mono font-bold text-slate-900">{t.toUserEmail}</span>
                    <span className="text-slate-500 ml-2">({t.reason})</span>
                  </div>
                  <span className="font-bold uppercase text-[11px] text-slate-700">
                    {t.status} · {formatFirestoreTime(t.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. ACTIVE OWNER SESSIONS & APPEND-ONLY AUDIT LOGS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <Laptop className="h-4 w-4 text-emerald-700" />
            Owner Login Sessions ({sessions.length})
          </h3>
          <div className="space-y-2">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-0.5"
              >
                <p className="font-bold text-slate-900 flex items-center gap-1.5">
                  {s.deviceLabel}
                  {s.id === currentSessionId && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                      THIS DEVICE
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-slate-500">
                  Last active: {formatFirestoreTime(s.lastActiveAt)}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <ScrollText className="h-4 w-4 text-emerald-700" />
              Immutable Security Audit Logs ({filteredLogs.length})
            </h3>
            <input
              type="search"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Filter by action, email, summary..."
              className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs w-full sm:w-64"
            />
          </div>

          <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
            {filteredLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No audit events recorded yet.</p>
            ) : (
              filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs space-y-0.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-bold text-emerald-800">{log.action}</span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {formatFirestoreTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-slate-800">{log.summary}</p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {log.actorEmail} ({log.actorRole}) · {log.targetType}/{log.targetId}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
