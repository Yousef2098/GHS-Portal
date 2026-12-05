import React, { useEffect, useMemo, useState } from 'react';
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
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  EmployeeRecord,
  PasswordResetRequestRecord,
  StaffAccountRecord,
} from '@/src/lib/blueprint';
import {
  adminCreateStaffAccount,
  adminDeleteStaffAccount,
  adminDismissPasswordResetRequest,
  adminResetStaffPassword,
  adminSetStaffAccountStatus,
  formatLastFirstName,
  generateReadableStaffPassword,
  normalizeStaffUsername,
} from '@/src/lib/attendanceService';

interface StaffAccountsManagerProps {
  adminUid: string;
  employees: EmployeeRecord[];
  staffAccounts: StaffAccountRecord[];
  passwordResetRequests: PasswordResetRequestRecord[];
  defaultShiftStart: string;
  syncingAccounts?: boolean;
  onSyncAccounts?: () => Promise<void>;
  onNotify: (msg: { type: 'success' | 'error'; text: string }) => void;
}

interface TransientCredentials {
  title: string;
  displayName: string;
  employeeCode: string;
  username: string;
  password: string;
}

function suggestNextEmployeeCode(accounts: StaffAccountRecord[]): string {
  let maxNum = 1000;
  for (const acc of accounts) {
    const match = acc.employeeCode.match(/(\d+)$/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxNum && parsed < 90000) {
        maxNum = parsed;
      }
    }
  }
  return `EMP-${maxNum + 1}`;
}

export const StaffAccountsManager: React.FC<StaffAccountsManagerProps> = ({
  adminUid,
  employees,
  staffAccounts,
  passwordResetRequests,
  defaultShiftStart,
  syncingAccounts = false,
  onSyncAccounts,
  onNotify,
}) => {
  // Create Employee Account Form State (No Email Required)
  const [lastName, setLastName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [employeeCode, setEmployeeCode] = useState(() => suggestNextEmployeeCode(staffAccounts));
  const [employeeCodeEdited, setEmployeeCodeEdited] = useState(false);
  const [department, setDepartment] = useState('Operations');
  const [jobTitle, setJobTitle] = useState('RN Case Coordinator');
  const [shiftStart, setShiftStart] = useState(defaultShiftStart || '09:00');
  const [password, setPassword] = useState(() => generateReadableStaffPassword());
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

  // Delete Account Modal State
  const [deleteTarget, setDeleteTarget] = useState<StaffAccountRecord | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Toggle status & dismiss loading
  const [togglingUsername, setTogglingUsername] = useState<string | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [showResolvedHistory, setShowResolvedHistory] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');

  const formattedDisplayName = useMemo(
    () => formatLastFirstName(lastName, firstName),
    [lastName, firstName]
  );

  const normalizedUsernamePreview = useMemo(
    () => normalizeStaffUsername(username),
    [username]
  );

  const effectiveEmployeeCode = employeeCodeEdited
    ? employeeCode
    : employeeCode || suggestNextEmployeeCode(staffAccounts);

  useEffect(() => {
    if (!employeeCodeEdited) {
      setEmployeeCode(suggestNextEmployeeCode(staffAccounts));
    }
  }, [staffAccounts, employeeCodeEdited]);

  const updateNameAndSuggestedUsername = (nextLast: string, nextFirst: string) => {
    setLastName(nextLast);
    setFirstName(nextFirst);
    if (!usernameEdited) {
      const slugLast = normalizeStaffUsername(nextLast);
      const slugFirst = normalizeStaffUsername(nextFirst);
      const suggested = [slugLast, slugFirst].filter(Boolean).join('_');
      setUsername(suggested.slice(0, BLUEPRINT_LIMITS.USERNAME_MAX));
    }
  };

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

  const employeeByUid = useMemo(() => {
    const map = new Map<string, EmployeeRecord>();
    for (const emp of employees) {
      map.set(emp.uid, emp);
    }
    return map;
  }, [employees]);

  const handleCopyCredentials = async (creds: TransientCredentials) => {
    const sharedOrigin = window.location.origin.replace('://ais-dev-', '://ais-pre-');
    const portalUrl = `${sharedOrigin}/#MyShift_GHS`;
    const message = [
      `MyShift_GHS Employee Login (No Email Required)`,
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
    if (!formattedDisplayName) {
      onNotify({
        type: 'error',
        text: 'Please enter both Last Name and First Name for the employee.',
      });
      return;
    }
    setCreating(true);
    try {
      const created = await adminCreateStaffAccount(adminUid, {
        username,
        displayName: formattedDisplayName,
        employeeCode: effectiveEmployeeCode,
        department,
        jobTitle,
        shiftStart,
        password,
      });

      setCredentialsBanner({
        title: 'Employee Account Created — Ready to Share',
        displayName: created.displayName,
        employeeCode: created.employeeCode,
        username: created.username,
        password,
      });
      setCopiedCreds(false);

      onNotify({
        type: 'success',
        text: `Created employee account @${created.username} for ${created.displayName} (no email required).`,
      });

      setLastName('');
      setFirstName('');
      setUsername('');
      setUsernameEdited(false);
      setEmployeeCodeEdited(false);
      setEmployeeCode(
        suggestNextEmployeeCode([
          ...staffAccounts,
          {
            username: created.username,
            authEmail: '',
            authVersion: 1,
            employeeUid: created.employeeUid,
            authUid: created.employeeUid,
            displayName: created.displayName,
            employeeCode: created.employeeCode,
            department,
            jobTitle,
            shiftStart,
            status: 'active',
            createdBy: adminUid,
            createdAt: null,
            updatedAt: null,
          },
        ])
      );
      setShiftStart(defaultShiftStart || '09:00');
      setPassword(generateReadableStaffPassword());
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to create employee account.',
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
        text: error instanceof Error ? error.message : 'Unable to reset employee password.',
      });
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!deleteTarget) return;
    setDeletingAccount(true);
    try {
      await adminDeleteStaffAccount(deleteTarget);
      onNotify({
        type: 'success',
        text: `Deleted employee account @${deleteTarget.username} (${deleteTarget.displayName}).`,
      });
      setDeleteTarget(null);
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to delete employee account.',
      });
    } finally {
      setDeletingAccount(false);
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
            ? `Re-activated employee login @${acc.username}.`
            : `Disabled employee login @${acc.username}.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to update employee account status.',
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
              <span className="font-mono">{credentialsBanner.employeeCode}</span>). No email is
              required to log in. For security, the plaintext password is only shown here until you
              dismiss this notice.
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
          <div className="px-6 py-5 text-xs text-slate-500 flex items-center gap-2">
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

      {/* Main Split: Create Employee Account (No Email) + Employee Login Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Admin Create Employee Account (No Email Required) */}
        <section className="lg:col-span-5 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#4B9B23]" />
              Create Employee Account (No Email)
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Issue a Username &amp; Password for your employee. No Gmail or email is required —
              employees sign in only using accounts created here.
            </p>
          </div>

          <form onSubmit={handleCreateAccount} className="p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="create-staff-lastname"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Last Name
                </label>
                <input
                  id="create-staff-lastname"
                  type="text"
                  required
                  value={lastName}
                  onChange={(e) => updateNameAndSuggestedUsername(e.target.value, firstName)}
                  maxLength={48}
                  placeholder="Santos"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
              <div>
                <label
                  htmlFor="create-staff-firstname"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  First Name
                </label>
                <input
                  id="create-staff-firstname"
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => updateNameAndSuggestedUsername(lastName, e.target.value)}
                  maxLength={48}
                  placeholder="Maria"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
            </div>

            <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center justify-between gap-2">
              <span>Account Name:</span>
              <span className="font-semibold text-slate-900 truncate">
                {formattedDisplayName || 'Last Name, First Name'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  value={username}
                  onChange={(e) => {
                    setUsernameEdited(true);
                    setUsername(e.target.value);
                  }}
                  maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
                  placeholder="e.g. santos_maria"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
                <p className="mt-1 text-[11px] text-slate-500 font-mono truncate">
                  Sign-in ID:{' '}
                  <span className="text-slate-800 font-semibold">
                    {normalizedUsernamePreview || 'username'}
                  </span>
                </p>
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
                  value={effectiveEmployeeCode}
                  onChange={(e) => {
                    setEmployeeCodeEdited(true);
                    setEmployeeCode(e.target.value);
                  }}
                  maxLength={BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX}
                  placeholder="EMP-1001"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
                <p className="mt-1 text-[11px] text-slate-500">Auto-assigned (editable)</p>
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
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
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
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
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
                  value={shiftStart}
                  onChange={(e) => setShiftStart(e.target.value)}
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
                  Password (min 6 chars)
                </label>
                <button
                  type="button"
                  onClick={() => setPassword(generateReadableStaffPassword())}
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
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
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
              {creating ? 'Creating Employee Account...' : 'Create Employee Account'}
            </button>
          </form>
        </section>

        {/* Right: Managed Admin-Created Employee Directory */}
        <section className="lg:col-span-7 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-700" />
                Employee Login Accounts ({staffAccounts.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Admin-created employee accounts (no email required). Only Admins can create accounts,
                reset passwords, or disable login access.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {staffAccounts.length > 0 && (
                <input
                  type="text"
                  value={accountSearch}
                  onChange={(e) => setAccountSearch(e.target.value)}
                  placeholder="Search username or name..."
                  aria-label="Search employee accounts"
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                />
              )}
              {onSyncAccounts && (
                <button
                  type="button"
                  onClick={() => void onSyncAccounts()}
                  disabled={syncingAccounts}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingAccounts ? 'animate-spin' : ''}`} />
                  {syncingAccounts ? 'Syncing...' : 'Sync Accounts'}
                </button>
              )}
            </div>
          </div>

          {filteredAccounts.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <Users className="w-8 h-8 text-slate-300 mx-auto mb-2.5" />
              <p className="text-sm font-medium text-slate-900">
                {staffAccounts.length === 0
                  ? 'No employee login accounts created yet'
                  : 'No matching employee accounts'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Use the Create Employee Account form on the left to issue username/password logins
                with no email required.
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
                      <p className="text-[11px] text-slate-400">
                        {acc.createdBy === adminUid
                          ? 'Added by You'
                          : `Synced · Added by ${
                              employeeByUid.get(acc.createdBy)?.displayName ||
                              employeeByUid.get(acc.createdBy)?.email ||
                              'Another Admin'
                            }`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                            ? 'text-amber-800 border-amber-200 bg-amber-50/60 hover:bg-amber-100'
                            : 'text-emerald-800 border-emerald-200 bg-emerald-50/60 hover:bg-emerald-100'
                        }`}
                      >
                        {isToggling ? 'Updating...' : isActive ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(acc)}
                        aria-label={`Delete employee account @${acc.username}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50/60 border border-red-200 rounded-lg hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* MODAL: Set New Password for Employee Account */}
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

      {/* MODAL: Confirm Delete Employee Account */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-staff-acct-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-sm w-full p-6 shadow-lg animate-ghs-modal">
            <h3 id="delete-staff-acct-title" className="text-base font-semibold text-slate-900">
              Delete Employee Account?
            </h3>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              This will permanently remove{' '}
              <span className="font-semibold text-slate-900">{deleteTarget.displayName}</span> (
              <span className="font-mono">@{deleteTarget.username}</span>) and all of their time
              logs, requests, and payslips from the portal.
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteAccount()}
                disabled={deletingAccount}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50 cursor-pointer"
              >
                {deletingAccount ? 'Deleting...' : 'Delete Account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
