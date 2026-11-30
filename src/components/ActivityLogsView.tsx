import React, { useMemo, useState } from 'react';
import { Activity, Download, Search } from 'lucide-react';
import {
  ActivityActorRole,
  ActivityCategory,
  ActivityLogRecord,
} from '@/src/lib/blueprint';
import { exportActivityLogsToCsv } from '@/src/lib/attendanceService';

interface ActivityLogsViewProps {
  logs: ActivityLogRecord[];
  loading?: boolean;
  isAdminView?: boolean;
  title?: string;
  subtitle?: string;
}

const CATEGORY_LABELS: Record<ActivityCategory, string> = {
  attendance: 'Attendance',
  time_correction: 'Time Correction',
  overtime: 'Overtime',
  payroll: 'Payroll',
  account: 'Accounts',
  settings: 'Settings',
};

export const ActivityLogsView: React.FC<ActivityLogsViewProps> = ({
  logs,
  loading = false,
  isAdminView = false,
  title = 'System Activity Logs',
  subtitle = 'Immutable audit trail of attendance punches, approvals, time corrections, and portal actions',
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ActivityCategory>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | ActivityActorRole>('all');
  const [dateFilter, setDateFilter] = useState('');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (isAdminView && roleFilter !== 'all' && item.actorRole !== roleFilter) return false;
      if (dateFilter && item.pcDateKey !== dateFilter) return false;
      if (q) {
        const haystack =
          `${item.actorName} ${item.actorEmail} ${item.action} ${item.targetLabel} ${item.details} ${item.category} ${item.pcDateKey}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [logs, categoryFilter, roleFilter, dateFilter, searchQuery, isAdminView]);

  const hasActiveFilter =
    Boolean(searchQuery) ||
    categoryFilter !== 'all' ||
    (isAdminView && roleFilter !== 'all') ||
    Boolean(dateFilter);

  return (
    <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#1577C8]" />
            {title}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search actor, action, details..."
              aria-label="Search activity logs"
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | ActivityCategory)}
            aria-label="Filter by activity category"
            className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-slate-900"
          >
            <option value="all">All Categories</option>
            <option value="attendance">Attendance</option>
            <option value="time_correction">Time Corrections</option>
            <option value="overtime">Overtime</option>
            <option value="payroll">Payroll</option>
            <option value="account">Accounts</option>
            {isAdminView && <option value="settings">Settings</option>}
          </select>

          {isAdminView && (
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | ActivityActorRole)}
              aria-label="Filter by actor role"
              className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-slate-900"
            >
              <option value="all">All Roles</option>
              <option value="admin">Admin Actions</option>
              <option value="employee">Employee Actions</option>
            </select>
          )}

          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            aria-label="Filter by date"
            className="px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-slate-900"
          />

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('all');
                setRoleFilter('all');
                setDateFilter('');
              }}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Reset
            </button>
          )}

          {isAdminView && (
            <button
              type="button"
              onClick={() => exportActivityLogsToCsv(filteredLogs)}
              disabled={filteredLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-6 space-y-3" aria-busy="true">
          {[1, 2, 3, 4].map((row) => (
            <div key={row} className="h-10 bg-slate-100 rounded-md animate-pulse" />
          ))}
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="px-6 py-14 text-center">
          <Activity className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900">No activity logs recorded yet</p>
          <p className="text-xs text-slate-500 mt-1">
            {logs.length === 0
              ? 'Actions such as Time In/Out, Overtime, Time Corrections, and Admin approvals appear here automatically.'
              : 'Try adjusting your search or filter criteria.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-6 whitespace-nowrap">Timestamp</th>
                <th className="py-3 px-4 whitespace-nowrap">Actor</th>
                <th className="py-3 px-4 whitespace-nowrap">Category</th>
                <th className="py-3 px-4 whitespace-nowrap">Action</th>
                <th className="py-3 px-4 whitespace-nowrap">Target</th>
                <th className="py-3 px-6 whitespace-nowrap">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredLogs.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3 px-6 whitespace-nowrap">
                    <div className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                      {item.pcDateKey}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                      {item.pcTimeDisplay}
                    </div>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {item.actorName}
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          item.actorRole === 'admin' ? 'text-[#1577C8]' : 'text-emerald-700'
                        }`}
                      >
                        {item.actorRole === 'admin' ? 'Admin' : 'Employee'}
                      </span>
                    </div>
                    {item.actorEmail && (
                      <div className="text-[11px] font-mono text-slate-500 truncate max-w-[200px]">
                        {item.actorEmail}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                    {CATEGORY_LABELS[item.category] || item.category}
                  </td>
                  <td className="py-3 px-4 text-xs font-semibold text-slate-900 whitespace-nowrap">
                    {item.action}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                    {item.targetLabel || '—'}
                  </td>
                  <td className="py-3 px-6 text-xs text-slate-600 max-w-[360px]">
                    <span className="line-clamp-2" title={item.details}>
                      {item.details}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
