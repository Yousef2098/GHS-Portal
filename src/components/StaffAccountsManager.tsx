import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  PasswordResetRequestRecord,
  StaffAccountRecord,
} from '@/src/lib/blueprint';
import {
  adminCreateStaffAccount,
  adminDismissPasswordResetRequest,
  adminResetStaffPassword,
  adminSetStaffAccountStatus,
  generateReadableStaffPassword,
  normalizeStaffUsername,
} from '@/src/lib/attendanceService';

interface StaffAccountsManagerProps {
  adminUid: string;
  staffAccounts: StaffAccountRecord[];
  passwordResetRequests: PasswordResetRequestRecord[];
  defaultShiftStart: string;
  onNotify: (msg: { type: 'success' | 'error'; text: string }) => void;
}

interface TransientCredentials {
  title: string;
  displayName: string;
  employeeCode: string;
  username: string;
  password: string;
}

export const StaffAccountsManager: React.FC<StaffAccountsManagerProps> = ({
  adminUid,
  staffAccounts,
  passwordResetRequests,
  defaultShiftStart,
  onNotify,
}) => {
  // Create Staff Account Form State
  const [form, setForm] = useState({
    username: '',
    displayName: '',
    employeeCode: '',
    department: 'Operations',
    jobTitle: 'RN Case Coordinator',
    shiftStart: defaultShiftStart || '09:00',
    password: generateReadableStaffPassword(),
  });
  const [showCreatePassword, setShowCreatePassword] = useState(true);
  const [creating, setCreating] = useState(false);

  // Transient in-memory credentials banner (never saved to Firestore)
  const [credentialsBanner, setCredentialsBanner] = useState<TransientCredentials | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Reset Password Modal State
  const [resetTarget, setResetTarget] = useState<{
    username: string;
    displayName: string;
    resetRequestId?: string;
    requesterNote?: string;
  } | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(true);
  const [adminNote, setAdminNote] = useState('');
  const [resetting, setResetting] = useState(false);

  // Toggle status & dismiss loading
  const [togglingUsername, setTogglingUsername] = useState<string | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [showResolvedHistory, setShowResolvedHistory] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');

  const normalizedUsernamePreview = useMemo(
    () => normalizeStaffUsername(form.username),
    [form.username]
  );

  const pendingRequests = useMemo(
    () => passwordResetRequests.filter((r) => r.status === 'pending'),
    [passwordResetRequests]
  );

  const historyRequests = useMemo(
    () => passwordResetRequests.filter((r) => r.status !== 'pending').slice(0, 12),
    [passwordResetRequests]
  );

  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    if (!q) return staffAccounts;
    return staffAccounts.filter((acc) => {
      const text = `${acc.displayName} ${acc.username} ${acc.employeeCode} ${acc.department} ${acc.jobTitle}`.toLowerCase();
      return text.includes(q);
    });
  }, [staffAccounts, accountSearch]);

  const accountByUsername = useMemo(() => {
    const map = new Map<string, StaffAccountRecord>();
    for (const acc of staffAccounts) {
      map.set(acc.username, acc);
    }
    return map;
  }, [staffAccounts]);

  const handleCopyCredentials = async (creds: TransientCredentials) => {
    const sharedOrigin = window.location.origin.replace('://ais-dev-', '://ais-pre-');
    const portalUrl = `${sharedOrigin}/#MyShift_GHS`;
    const message = [
      `MyShift_GHS Staff Login Credentials`,
      `Portal: ${portalUrl}`,
      `Employee: ${creds.displayName} (${creds.employeeCode})`,
      `Username: ${creds.username}`,
      `Password: ${creds.password}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(message);
      setCopiedCreds(true);
      window.setTimeout(() => setCopiedCreds(false), 2200);
    } catch {
      onNotify({
        type: 'error',
        text: `Copy failed. Share directly — Username: ${creds.username} / Password: ${creds.password}`,
      });
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await adminCreateStaffAccount(adminUid, {
        username: form.username,
        displayName: form.displayName,
        employeeCode: form.employeeCode,
        department: form.department,
        jobTitle: form.jobTitle,
        shiftStart: form.shiftStart,
        password: form.password,
      });

      setCredentialsBanner({
        title: 'Staff Account Created — Ready to Share',
        displayName: created.displayName,
        employeeCode: created.employeeCode,
        username: created.username,
        password: form.password,
      });
      setCopiedCreds(false);

      onNotify({
        type: 'success',
        text: `Created staff account @${created.username} for ${created.displayName}.`,
      });

      setForm({
        username: '',
        displayName: '',
        employeeCode: '',
        department: form.department,
        jobTitle: form.jobTitle,
        shiftStart: defaultShiftStart || '09:00',
        password: generateReadableStaffPassword(),
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to create staff account.',
      });
    } finally {
      setCreating(false);
    }
  };

  const openResetModal = (params: {
    username: string;
    displayName: string;
    resetRequestId?: string;
    requesterNote?: string;
  }) => {
    setResetTarget(params);
    setNewPassword(generateReadableStaffPassword());
    setShowResetPassword(true);
    setAdminNote('');
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetting(true);
    try {
      const result = await adminResetStaffPassword(adminUid, {
        username: resetTarget.username,
        newPassword,
        resetRequestId: resetTarget.resetRequestId,
        adminNote,
      });

      setCredentialsBanner({
        title: 'New Password Set — Inform Employee',
        displayName: result.displayName,
        employeeCode: result.employeeCode,
        username: result.username,
        password: newPassword,
      });
      setCopiedCreds(false);
      setResetTarget(null);

      onNotify({
        type: 'success',
        text: `Password updated for @${result.username} (${result.displayName}). Copy and share the new password below.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to reset staff password.',
      });
    } finally {
      setResetting(false);
    }
  };

  const handleDismissRequest = async (req: PasswordResetRequestRecord) => {
    setDismissingId(req.id);
    try {
      await adminDismissPasswordResetRequest(adminUid, req.id);
      onNotify({
        type: 'success',
        text: `Dismissed password reset request for @${req.username}.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to dismiss request.',
      });
    } finally {
      setDismissingId(null);
    }
  };

  const handleToggleAccountStatus = async (acc: StaffAccountRecord) => {
    const nextStatus = acc.status === 'active' ? 'disabled' : 'active';
    setTogglingUsername(acc.username);
    try {
      await adminSetStaffAccountStatus(acc.username, nextStatus);
      onNotify({
        type: 'success',
        text:
          nextStatus === 'active'
            ? `Re-activated staff login @${acc.username}.`
            : `Disabled staff login @${acc.username}.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to update staff account status.',
      });
    } finally {
      setTogglingUsername(null);
    }
  };

  const formatTimestamp = (ts: PasswordResetRequestRecord['createdAt']): string => {
    if (!ts) return 'Just now';
    try {
      return ts.toDate().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch {
      return 'Recent';
    }
  };

  return (
    <div className="space-y-6">
      {/* Transient Credentials Ready Card (only shown immediately after create/reset) */}
      {credentialsBanner && (
        <section
          role="status"
          className="bg-emerald-50/90 border border-emerald-300 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 animate-ghs-panel"
        >
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{credentialsBanner.title}</span>
            </div>
            <p className="text-xs text-emerald-800">
              Share these login details directly with{' '}
              <span className="font-semibold">{credentialsBanner.displayName}</span> (
              <span className="font-mono">{credentialsBanner.employeeCode}</span>). For security,
              the plaintext password is only shown here until you dismiss this notice.
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs font-mono text-slate-900">
              <span>
                Username: <strong className="select-all">{credentialsBanner.username}</strong>
              </span>
              <span>
                Password: <strong className="select-all">{credentialsBanner.password}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyCredentials(credentialsBanner)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedCreds ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Copied Credentials
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Credentials
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setCredentialsBanner(null)}
              aria-label="Close credentials notice"
              className="p-2 text-emerald-800 hover:text-emerald-950 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}

      {/* Pending Forgot-Password Requests */}
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#1577C8]" />
              Forgot Password Requests
              {pendingRequests.length > 0 && (
                <span className="font-mono tabular-nums text-xs font-semibold text-amber-800">
                  ({pendingRequests.length} Pending)
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Employees who clicked Forgot Password appear here so you can set a new password and
              inform them.
            </p>
          </div>

          {historyRequests.length > 0 && (
            <button
              type="button"
              onClick={() => setShowResolvedHistory((prev) => !prev)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              {showResolvedHistory
                ? 'Hide Recent History'
                : `View Recent History (${historyRequests.length})`}
            </button>
          )}
        </div>

        {pendingRequests.length === 0 ? (
          <div className="px-6 py-6 text-xs text-slate-500 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-slate-400 shrink-0" />
            <span>No pending forgot-password requests right now.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingRequests.map((req) => {
              const linkedAcc = accountByUsername.get(req.username);
              return (
                <div
                  key={req.id}
                  className="px-6 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-amber-50/35 hover:bg-amber-50/60 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        {req.requesterName || linkedAcc?.displayName || req.username}
                      </span>
                      <span className="font-mono text-xs text-slate-700">@{req.username}</span>
                      {linkedAcc && (
                        <span className="font-mono text-xs text-slate-500">
                          · {linkedAcc.employeeCode} · {linkedAcc.department}
                        </span>
                      )}
                      <span className="text-xs text-slate-400 font-mono">
                        · {formatTimestamp(req.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{req.note}</p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={!linkedAcc}
                      onClick={() =>
                        openResetModal({
                          username: req.username,
                          displayName: linkedAcc?.displayName || req.requesterName || req.username,
                          resetRequestId: req.id,
                          requesterNote: req.note,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      Set New Password
                    </button>
                    <button
                      type="button"
                      disabled={dismissingId === req.id}
                      onClick={() => void handleDismissRequest(req)}
                      className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {dismissingId === req.id ? 'Dismissing...' : 'Dismiss'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {showResolvedHistory && historyRequests.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/70 divide-y divide-slate-100">
            {historyRequests.map((req) => (
              <div
                key={req.id}
                className="px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"
              >
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="font-mono text-slate-700">@{req.username}</span>
                  <span>({req.requesterName || 'Staff'})</span>
                  <span>· {req.adminNote || req.note}</span>
                </div>
                <span className="font-mono capitalize text-slate-600">
                  {req.status} · {formatTimestamp(req.updatedAt || req.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Main Split: Create Staff Account + Staff Login Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Create Non-Gmail Staff Login Account */}
        <section className="lg:col-span-5 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#4B9B23]" />
              Create Staff Account (No Gmail)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Create a Username &amp; Password for employees without Gmail. Creating an account
              keeps you signed in as Admin.
            </p>
          </div>

          <form onSubmit={handleCreateAccount} className="p-6 space-y-4">
            <div>
              <label
                htmlFor="create-staff-username"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Login Username
              </label>
              <input
                id="create-staff-username"
                type="text"
                required
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
                placeholder="e.g. maria_santos"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
              />
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                Will sign in as:{' '}
                <span className="text-slate-800 font-semibold">
                  {normalizedUsernamePreview || 'username'}
                </span>{' '}
                (3–40 chars: a-z, 0-9, _ or -)
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="create-staff-fullname"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Full Name (Last Name, First Name)
                </label>
                <input
                  id="create-staff-fullname"
                  type="text"
                  required
                  value={form.displayName}
                  onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                  maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                  placeholder="Santos, Maria"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
              <div>
                <label
                  htmlFor="create-staff-code"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Employee Code
                </label>
                <input
                  id="create-staff-code"
                  type="text"
                  required
                  value={form.employeeCode}
                  onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                  maxLength={BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX}
                  placeholder="EMP-2041"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="create-staff-dept"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Department
                </label>
                <input
                  id="create-staff-dept"
                  type="text"
                  required
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  maxLength={BLUEPRINT_LIMITS.DEPARTMENT_MAX}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
              <div>
                <label
                  htmlFor="create-staff-title"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Job Title
                </label>
                <input
                  id="create-staff-title"
                  type="text"
                  required
                  value={form.jobTitle}
                  onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                  maxLength={BLUEPRINT_LIMITS.JOB_TITLE_MAX}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
              <div>
                <label
                  htmlFor="create-staff-shift"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Shift Start
                </label>
                <input
                  id="create-staff-shift"
                  type="time"
                  required
                  value={form.shiftStart}
                  onChange={(e) => setForm({ ...form, shiftStart: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="create-staff-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  Initial Password (min 6 chars)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      password: generateReadableStaffPassword(),
                    }))
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Generate
                </button>
              </div>
              <div className="relative">
                <input
                  id="create-staff-password"
                  type={showCreatePassword ? 'text' : 'password'}
                  required
                  minLength={BLUEPRINT_LIMITS.PASSWORD_MIN}
                  maxLength={BLUEPRINT_LIMITS.PASSWORD_MAX}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full pl-3 pr-10 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setShowCreatePassword((prev) => !prev)}
                  aria-label={showCreatePassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                >
                  {showCreatePassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {creating ? 'Creating Account...' : 'Create Staff Account'}
            </button>
          </form>
        </section>

        {/* Right: Managed Non-Gmail Staff Directory */}
        <section className="lg:col-span-7 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-700" />
                Staff Login Accounts ({staffAccounts.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Includes Admin-created and self-registered local accounts. Only Admins can reset
                employee passwords or disable login access.
              </p>
            </div>

            {staffAccounts.length > 0 && (
              <input
                type="text"
                value={accountSearch}
                onChange={(e) => setAccountSearch(e.target.value)}
                placeholder="Search username or name..."
                aria-label="Search staff accounts"
                className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
              />
            )}
          </div>

          {filteredAccounts.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <Users className="w-8 h-8 text-slate-300 mx-auto mb-2.5" />
              <p className="text-sm font-medium text-slate-900">
                {staffAccounts.length === 0
                  ? 'No non-Gmail staff accounts created yet'
                  : 'No matching staff accounts'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Use the Create Staff Account form on the left to issue username/password logins.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredAccounts.map((acc) => {
                const isActive = acc.status === 'active';
                const isToggling = togglingUsername === acc.username;
                return (
                  <div
                    key={acc.username}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 hover:bg-slate-50/75 transition-colors"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="text-sm font-semibold text-slate-900">
                          {acc.displayName}
                        </span>
                        <span className="font-mono text-xs text-[#1577C8] font-medium">
                          @{acc.username}
                        </span>
                        {isActive ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Disabled
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 font-mono">
                        {acc.employeeCode} · {acc.department} · {acc.jobTitle} · Shift{' '}
                        {acc.shiftStart}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          openResetModal({
                            username: acc.username,
                            displayName: acc.displayName,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Reset Password
                      </button>
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={() => void handleToggleAccountStatus(acc)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                          isActive
                            ? 'text-red-700 border-red-200 bg-red-50/60 hover:bg-red-100'
                            : 'text-emerald-800 border-emerald-200 bg-emerald-50/60 hover:bg-emerald-100'
                        }`}
                      >
                        {isToggling ? 'Updating...' : isActive ? 'Disable' : 'Enable'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* MODAL: Set New Password for Staff Account */}
      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-staff-pwd-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 id="reset-staff-pwd-title" className="text-base font-semibold text-slate-900">
                  Set New Password
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {resetTarget.displayName} (<span className="font-mono">@{resetTarget.username}</span>)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resetTarget.requesterNote && (
              <div className="mb-4 px-3.5 py-2.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg">
                <span className="font-semibold">Employee note:</span> {resetTarget.requesterNote}
              </div>
            )}

            <form onSubmit={handleResetSubmit} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="modal-new-password"
                    className="block text-xs font-medium text-slate-700"
                  >
                    New Password (min 6 chars)
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewPassword(generateReadableStaffPassword())}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Generate
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="modal-new-password"
                    type={showResetPassword ? 'text' : 'password'}
                    required
                    minLength={BLUEPRINT_LIMITS.PASSWORD_MIN}
                    maxLength={BLUEPRINT_LIMITS.PASSWORD_MAX}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword((prev) => !prev)}
                    aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                  >
                    {showResetPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Saving immediately replaces the old password, preserves all time logs and payslips,
                  and gives you the new credentials to share with the employee.
                </p>
              </div>

              <div>
                <label
                  htmlFor="modal-reset-admin-note"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Admin Note (Optional)
                </label>
                <input
                  id="modal-reset-admin-note"
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="e.g. Sent new password via Messenger / Slack"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {resetting ? 'Updating...' : 'Save New Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
