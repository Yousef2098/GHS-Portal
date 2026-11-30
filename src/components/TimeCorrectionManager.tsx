import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  History,
  Search,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  EmployeeRecord,
  OfficeSettingsRecord,
  TimeCorrectionRequestRecord,
  TimeCorrectionStatus,
} from '@/src/lib/blueprint';
import {
  adminDecideTimeCorrectionRequest,
  adminDeleteTimeCorrectionRequest,
} from '@/src/lib/attendanceService';
import {
  computeMinutesBetween24h,
  computePunctualityFrom24h,
  formatDurationMinutes,
} from '@/src/lib/pcClock';

interface TimeCorrectionManagerProps {
  adminUid: string;
  adminEmail: string;
  adminName: string;
  officeSettings: OfficeSettingsRecord;
  employees: EmployeeRecord[];
  requests: TimeCorrectionRequestRecord[];
  onNotify: (msg: { type: 'success' | 'error'; text: string }) => void;
}

export const TimeCorrectionManager: React.FC<TimeCorrectionManagerProps> = ({
  adminUid,
  adminEmail,
  adminName,
  officeSettings,
  employees,
  requests,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TimeCorrectionStatus>('all');
  const [processingId, setProcessingId] = useState<string | null>(null);

  // Review / Decide Modal
  const [reviewingRequest, setReviewingRequest] = useState<TimeCorrectionRequestRecord | null>(
    null
  );
  const [reviewTimeIn, setReviewTimeIn] = useState('09:00');
  const [reviewTimeOut, setReviewTimeOut] = useState('17:00');
  const [reviewPunctuality, setReviewPunctuality] = useState<'on_time' | 'late'>('on_time');
  const [reviewAdminNote, setReviewAdminNote] = useState('');
  const [savingDecision, setSavingDecision] = useState(false);

  const summary = useMemo(() => {
    let pendingCount = 0;
    let approvedCount = 0;
    let newEntryCount = 0;
    let rejectedCount = 0;

    for (const item of requests) {
      if (item.status === 'pending') pendingCount += 1;
      else if (item.status === 'approved') approvedCount += 1;
      else if (item.status === 'rejected') rejectedCount += 1;
      if (item.requestType === 'new_entry') newEntryCount += 1;
    }

    return { pendingCount, approvedCount, newEntryCount, rejectedCount };
  }, [requests]);

  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === 'pending'),
    [requests]
  );

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (q) {
        const haystack =
          `${item.employeeName} ${item.employeeCode} ${item.department} ${item.dateKey} ${item.reason} ${item.approverName} ${item.approverEmail} ${item.adminNote} ${item.requestType}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [requests, searchQuery, statusFilter]);

  const employeeByUid = useMemo(() => {
    const map = new Map<string, EmployeeRecord>();
    for (const emp of employees) {
      map.set(emp.uid, emp);
    }
    return map;
  }, [employees]);

  const openReviewModal = (req: TimeCorrectionRequestRecord) => {
    const targetEmp = employeeByUid.get(req.employeeUid);
    const inVal = req.approvedTimeIn || req.requestedTimeIn;
    const outVal = req.approvedTimeOut || req.requestedTimeOut;
    const shiftStart = targetEmp?.shiftStart || officeSettings.defaultShiftStart || '09:00';

    setReviewingRequest(req);
    setReviewTimeIn(inVal);
    setReviewTimeOut(outVal);
    setReviewPunctuality(
      computePunctualityFrom24h(inVal, shiftStart, officeSettings.graceMinutes)
    );
    setReviewAdminNote(req.adminNote || '');
  };

  const handleReviewTimeInChange = (nextIn: string) => {
    setReviewTimeIn(nextIn);
    if (reviewingRequest) {
      const targetEmp = employeeByUid.get(reviewingRequest.employeeUid);
      const shiftStart = targetEmp?.shiftStart || officeSettings.defaultShiftStart || '09:00';
      setReviewPunctuality(
        computePunctualityFrom24h(nextIn, shiftStart, officeSettings.graceMinutes)
      );
    }
  };

  const reviewDurationPreview = useMemo(
    () =>
      computeMinutesBetween24h(
        reviewTimeIn,
        reviewTimeOut,
        BLUEPRINT_LIMITS.TIME_CORRECTION_MINUTES_MAX
      ),
    [reviewTimeIn, reviewTimeOut]
  );

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!reviewingRequest) return;
    if (decision === 'approved' && reviewDurationPreview < 1) {
      onNotify({ type: 'error', text: 'Please enter valid Time In and Time Out values.' });
      return;
    }

    setSavingDecision(true);
    try {
      const targetEmp = employeeByUid.get(reviewingRequest.employeeUid);
      await adminDecideTimeCorrectionRequest(
        adminUid,
        adminEmail,
        adminName,
        reviewingRequest,
        decision,
        officeSettings,
        {
          approvedTimeIn: reviewTimeIn,
          approvedTimeOut: reviewTimeOut,
          punctuality: reviewPunctuality,
          adminNote: reviewAdminNote,
        },
        targetEmp
      );
      setReviewingRequest(null);
      onNotify({
        type: 'success',
        text:
          decision === 'approved'
            ? `Approved ${reviewingRequest.requestType === 'new_entry' ? 'missed time entry' : 'time correction'} for ${reviewingRequest.employeeName} (${reviewingRequest.dateKey}) and updated Time Logs.`
            : `Rejected time correction request for ${reviewingRequest.employeeName} (${reviewingRequest.dateKey}).`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text:
          error instanceof Error ? error.message : 'Unable to save time correction decision.',
      });
    } finally {
      setSavingDecision(false);
    }
  };

  const handleQuickDecision = async (
    req: TimeCorrectionRequestRecord,
    decision: 'approved' | 'rejected'
  ) => {
    setProcessingId(req.id);
    try {
      const targetEmp = employeeByUid.get(req.employeeUid);
      await adminDecideTimeCorrectionRequest(
        adminUid,
        adminEmail,
        adminName,
        req,
        decision,
        officeSettings,
        {
          approvedTimeIn: req.requestedTimeIn,
          approvedTimeOut: req.requestedTimeOut,
        },
        targetEmp
      );
      onNotify({
        type: 'success',
        text:
          decision === 'approved'
            ? `Approved ${req.dateKey} (${req.requestedTimeIn} – ${req.requestedTimeOut}) for ${req.employeeName} and applied to Time Logs.`
            : `Rejected time correction request for ${req.employeeName}.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text:
          error instanceof Error ? error.message : 'Unable to process time correction request.',
      });
    } finally {
      setProcessingId(null);
    }
  };

  const handleDeleteRequest = async (req: TimeCorrectionRequestRecord) => {
    setProcessingId(req.id);
    try {
      await adminDeleteTimeCorrectionRequest(req);
      onNotify({
        type: 'success',
        text: `Removed time correction request for ${req.employeeName} (${req.dateKey}).`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to delete request.',
      });
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section
        aria-label="Time Correction Summary"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-1">
          <p className="text-xs font-medium text-slate-500">Pending Admin Approval</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-amber-700">
            {summary.pendingCount}
          </p>
        </div>
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-2">
          <p className="text-xs font-medium text-slate-500">Approved &amp; Synced</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-700">
            {summary.approvedCount}
          </p>
        </div>
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-3">
          <p className="text-xs font-medium text-slate-500">Missed Entry Requests</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {summary.newEntryCount}
          </p>
        </div>
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-4">
          <p className="text-xs font-medium text-slate-500">Rejected Requests</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-600">
            {summary.rejectedCount}
          </p>
        </div>
      </section>

      {/* Pending Queue */}
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1577C8]" />
              Pending Time Entry &amp; Correction Queue (Admin Only)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Only verified Admin accounts can approve or reject time entry and correction requests.
              Approved requests automatically create or update the employee&apos;s Time Log.
            </p>
          </div>
        </div>

        {pendingRequests.length === 0 ? (
          <div className="px-6 py-8 text-center">
            <CheckCircle2 className="w-7 h-7 text-emerald-600/70 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">
              No pending time entry or correction requests
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              New missed time entries or shift correction submissions will appear here immediately
              for Admin review.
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
                    <span className="text-xs font-semibold text-[#1577C8]">
                      {req.requestType === 'new_entry' ? 'Missed Time Entry' : 'Time Correction'}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-800 font-medium">
                      {req.dateKey} ({req.requestedTimeIn} – {req.requestedTimeOut})
                    </span>
                    <span className="text-xs font-mono tabular-nums font-semibold text-amber-700">
                      {formatDurationMinutes(req.requestedMinutes)}
                    </span>
                  </div>
                  {req.requestType === 'correction' && req.originalTimeInDisplay && (
                    <p className="text-[11px] font-mono text-slate-500">
                      Original log: {req.originalTimeInDisplay} –{' '}
                      {req.originalTimeOutDisplay || 'Active'}
                    </p>
                  )}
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
                    Approve &amp; Apply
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

      {/* Complete Ledger */}
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              All Time Entry &amp; Correction Requests
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete history of missed punch entries, log corrections, and Admin approval metadata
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
                aria-label="Search time correction requests"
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
            <History className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">
              No time entry or correction requests found
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Employee requests for missed entries or time log adjustments will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-6 whitespace-nowrap">Date &amp; Type</th>
                  <th className="py-3 px-4 whitespace-nowrap">Employee</th>
                  <th className="py-3 px-4 whitespace-nowrap">Original</th>
                  <th className="py-3 px-4 whitespace-nowrap">Requested</th>
                  <th className="py-3 px-4 whitespace-nowrap">Approved</th>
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
                      <div className="text-[11px] font-medium text-[#1577C8]">
                        {req.requestType === 'new_entry' ? 'Missed Time Entry' : 'Time Correction'}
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
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {req.requestType === 'correction' && req.originalTimeInDisplay
                        ? `${req.originalTimeInDisplay} – ${req.originalTimeOutDisplay || 'Active'}`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      <div>
                        {req.requestedTimeIn} – {req.requestedTimeOut}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatDurationMinutes(req.requestedMinutes)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {req.status === 'approved' ? (
                        <div>
                          <div>
                            {req.approvedTimeIn} – {req.approvedTimeOut}
                          </div>
                          <div className="text-[11px] text-emerald-700 font-normal">
                            {formatDurationMinutes(req.approvedMinutes)}
                          </div>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-[200px]">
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
                          aria-label={`Delete time correction request for ${req.employeeName}`}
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

      {/* MODAL: Review / Decide Time Correction Request */}
      {reviewingRequest && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-tcr-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="review-tcr-title" className="text-base font-semibold text-slate-900">
                Review{' '}
                {reviewingRequest.requestType === 'new_entry'
                  ? 'Missed Time Entry'
                  : 'Time Correction'}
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
                Date: {reviewingRequest.dateKey} · Requested {reviewingRequest.requestedTimeIn} –{' '}
                {reviewingRequest.requestedTimeOut} (
                {formatDurationMinutes(reviewingRequest.requestedMinutes)})
              </div>
              {reviewingRequest.requestType === 'correction' &&
                reviewingRequest.originalTimeInDisplay && (
                  <div className="font-mono tabular-nums text-slate-500">
                    Original: {reviewingRequest.originalTimeInDisplay} –{' '}
                    {reviewingRequest.originalTimeOutDisplay || 'Active'}
                  </div>
                )}
              <p className="text-slate-600 pt-1">{reviewingRequest.reason}</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Approved Time In
                </label>
                <input
                  type="time"
                  required
                  value={reviewTimeIn}
                  onChange={(e) => handleReviewTimeInChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Approved Time Out
                </label>
                <input
                  type="time"
                  required
                  value={reviewTimeOut}
                  onChange={(e) => setReviewTimeOut(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Punctuality
                </label>
                <select
                  value={reviewPunctuality}
                  onChange={(e) =>
                    setReviewPunctuality(e.target.value as 'on_time' | 'late')
                  }
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                >
                  <option value="on_time">On Time</option>
                  <option value="late">Late</option>
                </select>
              </div>
              <div className="pb-2 text-xs font-mono tabular-nums text-slate-600 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                Duration:{' '}
                <strong className="text-slate-900">
                  {reviewDurationPreview > 0
                    ? formatDurationMinutes(reviewDurationPreview)
                    : '--'}
                </strong>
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
              Recorded Admin Approver:{' '}
              <span className="font-medium text-slate-700">{adminName}</span> (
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
                {savingDecision ? 'Saving...' : 'Reject'}
              </button>
              <button
                type="button"
                disabled={savingDecision || reviewDurationPreview <= 0}
                onClick={() => void handleDecision('approved')}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {savingDecision ? 'Applying...' : 'Approve & Sync Time Log'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
