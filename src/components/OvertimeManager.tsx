import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  EmployeeRecord,
  OvertimeRequestRecord,
  OvertimeRequestStatus,
} from '@/src/lib/blueprint';
import {
  adminCreateApprovedOvertime,
  adminDecideOvertimeRequest,
  adminDeleteOvertimeRequest,
  computeOvertimeMinutesBetween,
} from '@/src/lib/attendanceService';
import { formatDurationMinutes } from '@/src/lib/pcClock';

interface OvertimeManagerProps {
  adminUid: string;
  adminEmail: string;
  adminName: string;
  employees: EmployeeRecord[];
  overtimeRequests: OvertimeRequestRecord[];
  todayDateKey: string;
  onNotify: (msg: { type: 'success' | 'error'; text: string }) => void;
}

export const OvertimeManager: React.FC<OvertimeManagerProps> = ({
  adminUid,
  adminEmail,
  adminName,
  employees,
  overtimeRequests,
  todayDateKey,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OvertimeRequestStatus>('all');
  const [processingId, setProcessingId] = useState<string | null>(null);

  // Review / Decide Modal
  const [reviewingRequest, setReviewingRequest] = useState<OvertimeRequestRecord | null>(null);
  const [reviewApprovedMinutes, setReviewApprovedMinutes] = useState<number>(60);
  const [reviewAdminNote, setReviewAdminNote] = useState('');
  const [savingDecision, setSavingDecision] = useState(false);

  // Direct Admin Approved Overtime Modal
  const [creatingOvertime, setCreatingOvertime] = useState(false);
  const [createForm, setCreateForm] = useState({
    employeeUid: '',
    dateKey: todayDateKey,
    startTime: '17:00',
    endTime: '19:00',
    approvedMinutes: 120,
    reason: '',
    adminNote: 'Approved directly by Admin',
  });
  const [savingCreate, setSavingCreate] = useState(false);

  const summary = useMemo(() => {
    let pendingCount = 0;
    let approvedCount = 0;
    let approvedMinutes = 0;
    let rejectedCount = 0;

    for (const item of overtimeRequests) {
      if (item.status === 'pending') pendingCount += 1;
      else if (item.status === 'approved') {
        approvedCount += 1;
        approvedMinutes += Math.max(0, item.approvedMinutes);
      } else if (item.status === 'rejected') {
        rejectedCount += 1;
      }
    }

    return {
      pendingCount,
      approvedCount,
      approvedHours: formatDurationMinutes(approvedMinutes),
      rejectedCount,
    };
  }, [overtimeRequests]);

  const pendingRequests = useMemo(
    () => overtimeRequests.filter((r) => r.status === 'pending'),
    [overtimeRequests]
  );

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return overtimeRequests.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (q) {
        const haystack =
          `${item.employeeName} ${item.employeeCode} ${item.department} ${item.dateKey} ${item.reason} ${item.approverName} ${item.approverEmail} ${item.adminNote}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [overtimeRequests, searchQuery, statusFilter]);

  const openReviewModal = (req: OvertimeRequestRecord) => {
    setReviewingRequest(req);
    setReviewApprovedMinutes(
      req.status === 'approved' && req.approvedMinutes > 0
        ? req.approvedMinutes
        : req.requestedMinutes
    );
    setReviewAdminNote(req.adminNote || '');
  };

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!reviewingRequest) return;
    setSavingDecision(true);
    try {
      await adminDecideOvertimeRequest(
        adminUid,
        adminEmail,
        adminName,
        reviewingRequest,
        decision,
        {
          approvedMinutes: decision === 'approved' ? reviewApprovedMinutes : 0,
          adminNote: reviewAdminNote,
        }
      );
      setReviewingRequest(null);
      onNotify({
        type: 'success',
        text:
          decision === 'approved'
            ? `Approved ${formatDurationMinutes(reviewApprovedMinutes)} overtime for ${reviewingRequest.employeeName} (${reviewingRequest.dateKey}).`
            : `Rejected overtime request for ${reviewingRequest.employeeName} (${reviewingRequest.dateKey}).`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to save overtime decision.',
      });
    } finally {
      setSavingDecision(false);
    }
  };

  const handleQuickDecision = async (
    req: OvertimeRequestRecord,
    decision: 'approved' | 'rejected'
  ) => {
    setProcessingId(req.id);
    try {
      await adminDecideOvertimeRequest(adminUid, adminEmail, adminName, req, decision, {
        approvedMinutes: decision === 'approved' ? req.requestedMinutes : 0,
      });
      onNotify({
        type: 'success',
        text:
          decision === 'approved'
            ? `Approved ${formatDurationMinutes(req.requestedMinutes)} overtime for ${req.employeeName}.`
            : `Rejected overtime request for ${req.employeeName}.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to process overtime request.',
      });
    } finally {
      setProcessingId(null);
    }
  };

  const handleDeleteRequest = async (req: OvertimeRequestRecord) => {
    setProcessingId(req.id);
    try {
      await adminDeleteOvertimeRequest(req.id, req);
      onNotify({
        type: 'success',
        text: `Removed overtime record for ${req.employeeName} (${req.dateKey}).`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to delete overtime record.',
      });
    } finally {
      setProcessingId(null);
    }
  };

  const openCreateModal = () => {
    setCreateForm({
      employeeUid: employees[0]?.uid || '',
      dateKey: todayDateKey,
      startTime: '17:00',
      endTime: '19:00',
      approvedMinutes: 120,
      reason: '',
      adminNote: 'Approved directly by Admin',
    });
    setCreatingOvertime(true);
  };

  const handleCreateTimeChange = (field: 'startTime' | 'endTime', value: string) => {
    setCreateForm((prev) => {
      const next = { ...prev, [field]: value };
      const mins = computeOvertimeMinutesBetween(next.startTime, next.endTime);
      if (mins > 0) {
        next.approvedMinutes = mins;
      }
      return next;
    });
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmp = employees.find((emp) => emp.uid === createForm.employeeUid);
    if (!targetEmp) {
      onNotify({ type: 'error', text: 'Please select an employee.' });
      return;
    }

    setSavingCreate(true);
    try {
      await adminCreateApprovedOvertime(adminUid, adminEmail, adminName, targetEmp, {
        dateKey: createForm.dateKey,
        startTime: createForm.startTime,
        endTime: createForm.endTime,
        approvedMinutes: createForm.approvedMinutes,
        reason: createForm.reason,
        adminNote: createForm.adminNote,
      });
      setCreatingOvertime(false);
      onNotify({
        type: 'success',
        text: `Logged Admin-approved overtime (${formatDurationMinutes(createForm.approvedMinutes)}) for ${targetEmp.displayName}.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to log approved overtime.',
      });
    } finally {
      setSavingCreate(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section
        aria-label="Overtime Summary"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-1">
          <p className="text-xs font-medium text-slate-500">Pending Admin Approval</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-amber-700">
            {summary.pendingCount}
          </p>
        </div>
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-2">
          <p className="text-xs font-medium text-slate-500">Approved OT Requests</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-700">
            {summary.approvedCount}
          </p>
        </div>
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-3">
          <p className="text-xs font-medium text-slate-500">Total Approved OT</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {summary.approvedHours}
          </p>
        </div>
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-4">
          <p className="text-xs font-medium text-slate-500">Rejected Requests</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-600">
            {summary.rejectedCount}
          </p>
        </div>
      </section>

      {/* Admin-Only Policy & Pending Approval Queue */}
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1577C8]" />
              Pending Overtime Approval Queue (Admin Only)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Only verified Admin accounts can approve or reject overtime requests. Approved overtime syncs automatically to Payslips &amp; CSV Payroll.
            </p>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            disabled={employees.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Approved Overtime
          </button>
        </div>

        {pendingRequests.length === 0 ? (
          <div className="px-6 py-8 text-center">
            <CheckCircle2 className="w-7 h-7 text-emerald-600/70 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">No pending overtime requests</p>
            <p className="text-xs text-slate-500 mt-0.5">
              New employee overtime submissions will appear here immediately for Admin approval.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                className="px-6 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-slate-50/80 transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-semibold text-slate-900">
                      {req.employeeName}
                    </span>
                    <span className="text-xs font-mono text-slate-500">
                      {req.employeeCode} · {req.department}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-700 font-medium">
                      {req.dateKey} ({req.startTime} – {req.endTime})
                    </span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-amber-700">
                      {formatDurationMinutes(req.requestedMinutes)} requested
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{req.reason}</p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openReviewModal(req)}
                    disabled={processingId === req.id}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Adjust &amp; Review
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickDecision(req, 'approved')}
                    disabled={processingId === req.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickDecision(req, 'rejected')}
                    disabled={processingId === req.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Complete Overtime Ledger */}
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">All Overtime Requests</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Full audit log of requested vs. Admin-approved overtime hours and approver identity
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search employee, reason, approver..."
                aria-label="Search overtime requests"
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'approved', label: 'Approved' },
                  { id: 'rejected', label: 'Rejected' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Clock className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">No overtime requests found</p>
            <p className="text-xs text-slate-500 mt-1">
              Requests submitted by employees or logged directly by an Admin will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-6 whitespace-nowrap">Date &amp; Window</th>
                  <th className="py-3 px-4 whitespace-nowrap">Employee</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Requested</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Approved</th>
                  <th className="py-3 px-4 whitespace-nowrap">Reason</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 whitespace-nowrap">Approver (Admin)</th>
                  <th className="py-3 px-4 whitespace-nowrap">Admin Note</th>
                  <th className="py-3 px-6 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRequests.map((req) => (
                  <tr key={req.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-6 whitespace-nowrap">
                      <div className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                        {req.dateKey}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-500">
                        {req.startTime} – {req.endTime}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-xs font-semibold text-slate-900">
                        {req.employeeName}
                      </div>
                      <div className="text-xs font-mono text-slate-500">
                        {req.employeeCode} · {req.department}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 text-right whitespace-nowrap">
                      {formatDurationMinutes(req.requestedMinutes)}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs font-semibold text-slate-900 text-right whitespace-nowrap">
                      {req.status === 'approved'
                        ? formatDurationMinutes(req.approvedMinutes)
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-[220px]">
                      <span className="line-clamp-2" title={req.reason}>
                        {req.reason}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      {req.status === 'approved' ? (
                        <span className="font-semibold text-emerald-700">Approved</span>
                      ) : req.status === 'rejected' ? (
                        <span className="font-semibold text-red-700">Rejected</span>
                      ) : (
                        <span className="font-semibold text-amber-700">Pending Admin</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      {req.approverUid ? (
                        <div>
                          <div className="font-medium text-slate-900">{req.approverName}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {req.approverEmail}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">Awaiting Admin</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 max-w-[180px] truncate">
                      {req.adminNote || '—'}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => openReviewModal(req)}
                          className="text-xs font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                        >
                          {req.status === 'pending' ? 'Review' : 'Edit Decision'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteRequest(req)}
                          disabled={processingId === req.id}
                          aria-label={`Delete overtime request for ${req.employeeName}`}
                          className="text-slate-400 hover:text-red-700 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* MODAL: Review / Decide Overtime Request */}
      {reviewingRequest && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-ot-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="review-ot-title" className="text-base font-semibold text-slate-900">
                Review Overtime Request
              </h3>
              <button
                type="button"
                onClick={() => setReviewingRequest(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1 text-xs">
              <div className="font-semibold text-slate-900">
                {reviewingRequest.employeeName}{' '}
                <span className="font-mono font-normal text-slate-500">
                  ({reviewingRequest.employeeCode})
                </span>
              </div>
              <div className="font-mono tabular-nums text-slate-700">
                {reviewingRequest.dateKey} · {reviewingRequest.startTime} – {reviewingRequest.endTime} (
                {formatDurationMinutes(reviewingRequest.requestedMinutes)} requested)
              </div>
              <p className="text-slate-600 pt-1">{reviewingRequest.reason}</p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Approved Overtime Minutes (1 – {BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX})
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  min={1}
                  max={BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX}
                  value={reviewApprovedMinutes}
                  onChange={(e) =>
                    setReviewApprovedMinutes(
                      Math.min(
                        BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX,
                        Math.max(1, Number(e.target.value) || 1)
                      )
                    )
                  }
                  className="w-32 px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  = {formatDurationMinutes(reviewApprovedMinutes)} ({(reviewApprovedMinutes / 60).toFixed(2)} hrs)
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Admin Note (Optional)
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                value={reviewAdminNote}
                onChange={(e) => setReviewAdminNote(e.target.value)}
                placeholder="Reason for approval, adjustment, or rejection..."
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </div>

            <div className="text-[11px] text-slate-500">
              Recorded Admin Approver: <span className="font-medium text-slate-700">{adminName}</span> (
              <span className="font-mono">{adminEmail}</span>)
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setReviewingRequest(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingDecision}
                onClick={() => void handleDecision('rejected')}
                className="px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-50 cursor-pointer"
              >
                {savingDecision ? 'Saving...' : 'Reject Request'}
              </button>
              <button
                type="button"
                disabled={savingDecision}
                onClick={() => void handleDecision('approved')}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {savingDecision ? 'Saving...' : 'Approve Overtime'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Log Admin-Approved Overtime Directly */}
      {creatingOvertime && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-ot-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal">
            <div className="flex items-center justify-between mb-4">
              <h3 id="create-ot-title" className="text-base font-semibold text-slate-900">
                Log Admin-Approved Overtime
              </h3>
              <button
                type="button"
                onClick={() => setCreatingOvertime(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Employee</label>
                  <select
                    required
                    value={createForm.employeeUid}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, employeeUid: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    {employees.map((emp) => (
                      <option key={emp.uid} value={emp.uid}>
                        {emp.displayName} ({emp.employeeCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Overtime Date
                  </label>
                  <input
                    type="date"
                    required
                    value={createForm.dateKey}
                    onChange={(e) => setCreateForm({ ...createForm, dateKey: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Start Time</label>
                  <input
                    type="time"
                    required
                    value={createForm.startTime}
                    onChange={(e) => handleCreateTimeChange('startTime', e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">End Time</label>
                  <input
                    type="time"
                    required
                    value={createForm.endTime}
                    onChange={(e) => handleCreateTimeChange('endTime', e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Approved Mins
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX}
                    required
                    value={createForm.approvedMinutes}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        approvedMinutes: Number(e.target.value) || 1,
                      })
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Task / Overtime Reason
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  value={createForm.reason}
                  onChange={(e) => setCreateForm({ ...createForm, reason: e.target.value })}
                  placeholder="Extended patient case coordination..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Admin Approval Note
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  value={createForm.adminNote}
                  onChange={(e) => setCreateForm({ ...createForm, adminNote: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreatingOvertime(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCreate}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingCreate ? 'Saving...' : 'Save Approved Overtime'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
