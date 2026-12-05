import {
  User,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  DocumentReference,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ActivityActorRole,
  ActivityCategory,
  ActivityLogRecord,
  AttendanceOverrideStatus,
  AttendanceStatusRecord,
  AuthLinkRecord,
  BLUEPRINT_LIMITS,
  BOOTSTRAPPED_ADMIN_EMAILS,
  DEFAULT_OFFICE_SETTINGS,
  EmployeeInviteRecord,
  EmployeeRecord,
  OfficeSettingsRecord,
  OvertimeRequestRecord,
  PasswordResetRequestRecord,
  PayslipCurrency,
  PayslipRecord,
  PayslipStatus,
  StaffAccountRecord,
  StaffAccountStatus,
  StaffLoginLookupRecord,
  TimeCorrectionRequestRecord,
  TimeCorrectionType,
  TimeLogRecord,
  clampString,
  normalizeShiftStart,
} from './blueprint';
import {
  OperationType,
  auth,
  db,
  getStaffProvisionAuth,
  handleFirestoreError,
} from './firebase';
import { CapturedLocation } from './location';
import {
  buildEpochMsForDateAnd24h,
  computeMinutesBetween24h,
  computePunctuality,
  computePunctualityFrom24h,
  format24hToPcDisplay,
  getPcClockSnapshot,
} from './pcClock';

function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const id = `${prefix}_${Date.now()}_${rand}`;
  return id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, BLUEPRINT_LIMITS.ID_MAX);
}

interface ActivityLogPayload {
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: ActivityActorRole;
  action: string;
  category: ActivityCategory;
  targetEmployeeUid: string;
  targetLabel: string;
  details: string;
  authUid?: string;
}

function buildActivityLogDocData(payload: ActivityLogPayload) {
  const pc = getPcClockSnapshot();
  return {
    actorUid: payload.actorUid,
    actorName: clampString(payload.actorName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'User'),
    actorEmail: clampString(payload.actorEmail, BLUEPRINT_LIMITS.EMAIL_MAX, ''),
    actorRole: payload.actorRole,
    action: clampString(payload.action, 60, 'Action'),
    category: payload.category,
    targetEmployeeUid: payload.targetEmployeeUid,
    targetLabel: clampString(payload.targetLabel, 150, ''),
    details: clampString(payload.details, BLUEPRINT_LIMITS.NOTES_MAX, 'Portal activity'),
    pcDateKey: pc.dateKey,
    pcTimeDisplay: pc.timeDisplay,
    ...(payload.authUid ? { authUid: payload.authUid } : {}),
    createdAt: serverTimestamp(),
  };
}

function queueActivityLogInBatch(
  batch: ReturnType<typeof writeBatch>,
  payload: ActivityLogPayload
): void {
  const activityId = generateSafeId('act');
  batch.set(doc(db, 'activity_logs', activityId), buildActivityLogDocData(payload));
}

async function recordAdminActivity(params: {
  action: string;
  category: ActivityCategory;
  targetEmployeeUid?: string;
  targetLabel: string;
  details: string;
  adminUid?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  const actorUid = currentUser?.uid || params.adminUid;
  if (!actorUid || !currentUser?.emailVerified) return;
  try {
    const activityId = generateSafeId('act');
    await setDoc(
      doc(db, 'activity_logs', activityId),
      buildActivityLogDocData({
        actorUid,
        actorName: currentUser.displayName || currentUser.email || 'Administrator',
        actorEmail: (currentUser.email || '').toLowerCase(),
        actorRole: 'admin',
        action: params.action,
        category: params.category,
        targetEmployeeUid: params.targetEmployeeUid || '',
        targetLabel: params.targetLabel,
        details: params.details,
      })
    );
  } catch {
    // Non-blocking audit log write
  }
}

async function recordEmployeeActivity(
  employee: EmployeeRecord,
  params: {
    action: string;
    category: ActivityCategory;
    details: string;
  }
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const resolvedAuthUid = employee.authUid || (!currentUser.emailVerified ? currentUser.uid : undefined);
  try {
    const activityId = generateSafeId('act');
    await setDoc(
      doc(db, 'activity_logs', activityId),
      buildActivityLogDocData({
        actorUid: employee.uid,
        actorName: employee.displayName,
        actorEmail: employee.email,
        actorRole: 'employee',
        action: params.action,
        category: params.category,
        targetEmployeeUid: employee.uid,
        targetLabel: `${employee.displayName} (${employee.employeeCode})`,
        details: params.details,
        authUid: resolvedAuthUid,
      })
    );
  } catch {
    // Non-blocking audit log write
  }
}

export async function checkIsAdmin(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  const email = (user.email || '').trim().toLowerCase();
  return (BOOTSTRAPPED_ADMIN_EMAILS as readonly string[]).includes(email);
}

export async function loadOfficeSettings(): Promise<OfficeSettingsRecord | null> {
  const path = 'office_settings/default';
  try {
    const snap = await getDoc(doc(db, 'office_settings', 'default'));
    if (!snap.exists()) return null;
    return snap.data() as OfficeSettingsRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function resolveEmployeeSessionProfile(
  user: User,
  settings: OfficeSettingsRecord
): Promise<EmployeeRecord> {
  const linkPath = `auth_links/${user.uid}`;
  let linkSnap;
  try {
    linkSnap = await getDoc(doc(db, 'auth_links', user.uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, linkPath);
  }

  if (linkSnap.exists()) {
    const link = linkSnap.data() as AuthLinkRecord;
    if (link.status !== 'active') {
      throw new Error(
        'Your staff account is currently disabled. Please contact your Administrator or HR.'
      );
    }
    const empPath = `employees/${link.employeeUid}`;
    let empSnap;
    try {
      empSnap = await getDoc(doc(db, 'employees', link.employeeUid));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, empPath);
    }
    if (!empSnap.exists()) {
      throw new Error(
        'Your employee profile was not found. Please ask your Administrator to verify your account.'
      );
    }
    return empSnap.data() as EmployeeRecord;
  }

  if (!user.emailVerified) {
    throw new Error(
      'Your account is not verified or is not linked to an active staff profile. Please sign in with Google or contact your Administrator.'
    );
  }

  return ensureEmployeeProfile(user, settings);
}

export async function ensureEmployeeProfile(
  user: User,
  settings: OfficeSettingsRecord
): Promise<EmployeeRecord> {
  const path = `employees/${user.uid}`;
  const empRef = doc(db, 'employees', user.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(empRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    return existingSnap.data() as EmployeeRecord;
  }

  const normalizedEmail = clampString(
    (user.email || '').toLowerCase(),
    BLUEPRINT_LIMITS.EMAIL_MAX,
    'employee@office.local'
  );

  let invite: Partial<EmployeeInviteRecord> | null = null;
  if (user.emailVerified && normalizedEmail) {
    try {
      const inviteQuery = query(
        collection(db, 'employee_invites'),
        where('email', '==', normalizedEmail),
        limit(1)
      );
      const inviteSnap = await getDocs(inviteQuery);
      if (!inviteSnap.empty) {
        invite = inviteSnap.docs[0].data() as EmployeeInviteRecord;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'employee_invites');
    }
  }

  const fallbackCode = `EMP-${user.uid.slice(0, 6).toUpperCase()}`;
  const displayName = clampString(
    invite?.displayName || user.displayName || normalizedEmail.split('@')[0] || 'Employee',
    BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
    'Employee'
  );

  const newProfile = {
    uid: user.uid,
    displayName,
    email: normalizedEmail,
    employeeCode: clampString(
      invite?.employeeCode || fallbackCode,
      BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX,
      fallbackCode
    ),
    department: clampString(
      invite?.department || 'General Staff',
      BLUEPRINT_LIMITS.DEPARTMENT_MAX,
      'General Staff'
    ),
    jobTitle: clampString(
      invite?.jobTitle || 'Team Member',
      BLUEPRINT_LIMITS.JOB_TITLE_MAX,
      'Team Member'
    ),
    shiftStart: normalizeShiftStart(invite?.shiftStart || settings.defaultShiftStart, '09:00'),
    currentStatus: 'clocked_out' as const,
    activeLogId: '',
    lastClockInPcIso: '',
    lastClockInPcDisplay: '',
    lastClockOutPcIso: '',
    lastClockOutPcDisplay: '',
    lastPcTimezone: getPcClockSnapshot().timezone,
    lastLocationLabel: '',
    lastLocationLat: 0,
    lastLocationLng: 0,
    lastLocationAccuracyM: 0,
    hasLastLocation: false,
    nameConfirmed: Boolean(invite?.displayName),
    accountType: 'google' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(empRef, newProfile);
    const createdSnap = await getDoc(empRef);
    return createdSnap.data() as EmployeeRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateEmployeeFullName(uid: string, fullName: string): Promise<void> {
  const cleanName = clampString(fullName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, '');
  if (cleanName.length < 2) {
    throw new Error('Please enter your complete full name (at least 2 characters).');
  }
  const path = `employees/${uid}`;
  try {
    await updateDoc(doc(db, 'employees', uid), {
      displayName: cleanName,
      nameConfirmed: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateEmployeeProfile(
  uid: string,
  updates: {
    displayName: string;
    employeeCode: string;
    department: string;
    shiftStart: string;
  }
): Promise<void> {
  const cleanName = clampString(updates.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, '');
  if (cleanName.length < 2) {
    throw new Error('Please enter your complete full name (at least 2 characters).');
  }
  const cleanCode = clampString(updates.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, '');
  if (!cleanCode) {
    throw new Error('Employee code is required.');
  }
  const cleanDept = clampString(updates.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, '');
  if (!cleanDept) {
    throw new Error('Department is required.');
  }
  const cleanShift = normalizeShiftStart(updates.shiftStart, '09:00');
  const path = `employees/${uid}`;
  try {
    await updateDoc(doc(db, 'employees', uid), {
      displayName: cleanName,
      employeeCode: cleanCode,
      department: cleanDept,
      shiftStart: cleanShift,
      nameConfirmed: true,
      updatedAt: serverTimestamp(),
    });
    const currentUser = auth.currentUser;
    if (currentUser) {
      void recordEmployeeActivity(
        {
          uid,
          displayName: cleanName,
          email: currentUser.email || 'staff@myshift-ghs.local',
          employeeCode: cleanCode,
          department: cleanDept,
          jobTitle: '',
          shiftStart: cleanShift,
          currentStatus: 'clocked_out',
          activeLogId: '',
          lastClockInPcIso: '',
          lastClockInPcDisplay: '',
          lastClockOutPcIso: '',
          lastClockOutPcDisplay: '',
          lastPcTimezone: '',
          authUid: !currentUser.emailVerified ? currentUser.uid : undefined,
          createdAt: null,
          updatedAt: null,
        },
        {
          action: 'Updated Profile',
          category: 'account',
          details: `Updated profile details (${cleanName} · ${cleanCode} · ${cleanDept} · Shift ${cleanShift}).`,
        }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function clockInEmployee(
  employee: EmployeeRecord,
  settings: OfficeSettingsRecord,
  notes = '',
  location?: CapturedLocation
): Promise<void> {
  if (employee.currentStatus === 'clocked_in') {
    throw new Error('You are already clocked in.');
  }

  const pc = getPcClockSnapshot();
  const logId = generateSafeId('log');
  const punctuality = computePunctuality(pc.date, employee.shiftStart, settings.graceMinutes);
  const cleanNotes = clampString(notes, BLUEPRINT_LIMITS.NOTES_MAX, '');
  const locLabel = clampString(location?.label || '', BLUEPRINT_LIMITS.LOCATION_LABEL_MAX, '');
  const locLat = location?.hasLocation ? location.lat : 0;
  const locLng = location?.hasLocation ? location.lng : 0;
  const locAcc = location?.hasLocation ? location.accuracyM : 0;
  const hasLoc = Boolean(location?.hasLocation);

  const batch = writeBatch(db);
  const logRef = doc(db, 'time_logs', logId);
  const empRef = doc(db, 'employees', employee.uid);

  batch.set(logRef, {
    employeeUid: employee.uid,
    employeeName: clampString(employee.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
    employeeEmail: clampString(employee.email, BLUEPRINT_LIMITS.EMAIL_MAX, 'employee@office.local'),
    employeeCode: clampString(employee.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
    department: clampString(employee.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'General Staff'),
    status: 'clocked_in',
    punctuality,
    pcDateKey: pc.dateKey,
    pcTimezone: pc.timezone,
    pcTimeInIso: pc.iso,
    pcTimeInDisplay: pc.timeDisplay,
    pcTimeInMs: pc.epochMs,
    pcTimeOutIso: '',
    pcTimeOutDisplay: '',
    pcTimeOutMs: 0,
    durationMinutes: 0,
    notes: cleanNotes,
    locationInLabel: locLabel,
    locationInLat: locLat,
    locationInLng: locLng,
    locationInAccuracyM: locAcc,
    hasLocationIn: hasLoc,
    locationOutLabel: '',
    locationOutLat: 0,
    locationOutLng: 0,
    locationOutAccuracyM: 0,
    hasLocationOut: false,
    ...(employee.authUid ? { authUid: employee.authUid } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(empRef, {
    currentStatus: 'clocked_in',
    activeLogId: logId,
    lastClockInPcIso: pc.iso,
    lastClockInPcDisplay: pc.timeDisplay,
    lastPcTimezone: pc.timezone,
    lastLocationLabel: locLabel,
    lastLocationLat: locLat,
    lastLocationLng: locLng,
    lastLocationAccuracyM: locAcc,
    hasLastLocation: hasLoc,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void recordEmployeeActivity(employee, {
      action: 'Time In',
      category: 'attendance',
      details: `Timed in at ${pc.timeDisplay} (${punctuality === 'late' ? 'Late' : 'On Time'})${locLabel ? ` from ${locLabel}` : ''}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `time_logs/${logId}`);
  }
}

export async function clockOutEmployee(
  employee: EmployeeRecord,
  activeLog: TimeLogRecord,
  notes = '',
  location?: CapturedLocation
): Promise<void> {
  if (employee.currentStatus !== 'clocked_in' || !employee.activeLogId) {
    throw new Error('No active clock-in session found.');
  }

  const pc = getPcClockSnapshot();
  const safeOutMs = Math.max(pc.epochMs, activeLog.pcTimeInMs);
  const rawMinutes = Math.round((safeOutMs - activeLog.pcTimeInMs) / 60000);
  const durationMinutes = Math.min(BLUEPRINT_LIMITS.DURATION_MAX, Math.max(0, rawMinutes));
  const combinedNotes = clampString(
    notes || activeLog.notes || '',
    BLUEPRINT_LIMITS.NOTES_MAX,
    ''
  );
  const locLabel = clampString(location?.label || '', BLUEPRINT_LIMITS.LOCATION_LABEL_MAX, '');
  const locLat = location?.hasLocation ? location.lat : 0;
  const locLng = location?.hasLocation ? location.lng : 0;
  const locAcc = location?.hasLocation ? location.accuracyM : 0;
  const hasLoc = Boolean(location?.hasLocation);

  const batch = writeBatch(db);
  const logRef = doc(db, 'time_logs', activeLog.id);
  const empRef = doc(db, 'employees', employee.uid);

  batch.update(logRef, {
    status: 'clocked_out',
    pcTimeOutIso: pc.iso,
    pcTimeOutDisplay: pc.timeDisplay,
    pcTimeOutMs: safeOutMs,
    durationMinutes,
    notes: combinedNotes,
    locationOutLabel: locLabel,
    locationOutLat: locLat,
    locationOutLng: locLng,
    locationOutAccuracyM: locAcc,
    hasLocationOut: hasLoc,
    updatedAt: serverTimestamp(),
  });

  batch.update(empRef, {
    currentStatus: 'clocked_out',
    activeLogId: '',
    lastClockOutPcIso: pc.iso,
    lastClockOutPcDisplay: pc.timeDisplay,
    lastPcTimezone: pc.timezone,
    lastLocationLabel: locLabel,
    lastLocationLat: locLat,
    lastLocationLng: locLng,
    lastLocationAccuracyM: locAcc,
    hasLastLocation: hasLoc,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void recordEmployeeActivity(employee, {
      action: 'Time Out',
      category: 'attendance',
      details: `Timed out at ${pc.timeDisplay} after ${durationMinutes} mins (${pc.dateKey}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `time_logs/${activeLog.id}`);
  }
}

export async function adminUpdateEmployeeProfile(
  uid: string,
  updates: {
    displayName: string;
    employeeCode: string;
    department: string;
    jobTitle: string;
    shiftStart: string;
  }
): Promise<void> {
  const path = `employees/${uid}`;
  try {
    await updateDoc(doc(db, 'employees', uid), {
      displayName: clampString(updates.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
      employeeCode: clampString(updates.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
      department: clampString(updates.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'General Staff'),
      jobTitle: clampString(updates.jobTitle, BLUEPRINT_LIMITS.JOB_TITLE_MAX, 'Team Member'),
      shiftStart: normalizeShiftStart(updates.shiftStart, '09:00'),
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      action: 'Updated Employee Profile',
      category: 'account',
      targetEmployeeUid: uid,
      targetLabel: `${updates.displayName} (${updates.employeeCode})`,
      details: `Updated employee details (${updates.department}, ${updates.jobTitle}, Shift ${updates.shiftStart}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminForceClockOut(
  employee: EmployeeRecord,
  activeLog: TimeLogRecord | undefined
): Promise<void> {
  const pc = getPcClockSnapshot();
  const batch = writeBatch(db);
  const empRef = doc(db, 'employees', employee.uid);

  if (activeLog) {
    const safeOutMs = Math.max(pc.epochMs, activeLog.pcTimeInMs);
    const durationMinutes = Math.min(
      BLUEPRINT_LIMITS.DURATION_MAX,
      Math.max(0, Math.round((safeOutMs - activeLog.pcTimeInMs) / 60000))
    );
    batch.update(doc(db, 'time_logs', activeLog.id), {
      status: 'clocked_out',
      pcTimeOutIso: pc.iso,
      pcTimeOutDisplay: pc.timeDisplay,
      pcTimeOutMs: safeOutMs,
      durationMinutes,
      notes: clampString(
        activeLog.notes ? `${activeLog.notes} (Closed by Admin)` : 'Closed by Admin',
        BLUEPRINT_LIMITS.NOTES_MAX
      ),
      updatedAt: serverTimestamp(),
    });
  }

  batch.update(empRef, {
    currentStatus: 'clocked_out',
    activeLogId: '',
    lastClockOutPcIso: pc.iso,
    lastClockOutPcDisplay: pc.timeDisplay,
    lastPcTimezone: pc.timezone,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void recordAdminActivity({
      action: 'Force Clock Out',
      category: 'attendance',
      targetEmployeeUid: employee.uid,
      targetLabel: `${employee.displayName} (${employee.employeeCode})`,
      details: `Admin forced clock-out at ${pc.timeDisplay} (${pc.dateKey}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `employees/${employee.uid}`);
  }
}

export async function adminCreateEmployeeInvite(
  adminUid: string,
  payload: {
    email: string;
    displayName: string;
    employeeCode: string;
    department: string;
    jobTitle: string;
    shiftStart: string;
  }
): Promise<void> {
  const inviteId = generateSafeId('inv');
  const path = `employee_invites/${inviteId}`;
  try {
    await setDoc(doc(db, 'employee_invites', inviteId), {
      email: clampString(payload.email.toLowerCase(), BLUEPRINT_LIMITS.EMAIL_MAX),
      displayName: clampString(payload.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
      employeeCode: clampString(payload.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX),
      department: clampString(payload.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX),
      jobTitle: clampString(payload.jobTitle, BLUEPRINT_LIMITS.JOB_TITLE_MAX),
      shiftStart: normalizeShiftStart(payload.shiftStart, '09:00'),
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adminUpdateEmployeeInvite(
  inviteId: string,
  payload: {
    email: string;
    displayName: string;
    employeeCode: string;
    department: string;
    jobTitle: string;
    shiftStart: string;
  }
): Promise<void> {
  const path = `employee_invites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'employee_invites', inviteId), {
      email: clampString(payload.email.toLowerCase(), BLUEPRINT_LIMITS.EMAIL_MAX),
      displayName: clampString(payload.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
      employeeCode: clampString(payload.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX),
      department: clampString(payload.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX),
      jobTitle: clampString(payload.jobTitle, BLUEPRINT_LIMITS.JOB_TITLE_MAX),
      shiftStart: normalizeShiftStart(payload.shiftStart, '09:00'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteEmployeeInvite(inviteId: string): Promise<void> {
  const path = `employee_invites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'employee_invites', inviteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminUpdateTimeLog(
  log: TimeLogRecord,
  updates: {
    pcDateKey: string;
    pcTimeInDisplay: string;
    pcTimeOutDisplay: string;
    durationMinutes: number;
    punctuality: 'on_time' | 'late';
    status: 'clocked_in' | 'clocked_out';
    notes: string;
  },
  employee?: EmployeeRecord
): Promise<void> {
  const safeDateKey = BLUEPRINT_LIMITS.DATE_KEY_PATTERN.test(updates.pcDateKey.trim())
    ? updates.pcDateKey.trim()
    : log.pcDateKey;
  const cleanOut = clampString(updates.pcTimeOutDisplay, BLUEPRINT_LIMITS.PC_DISPLAY_MAX, '');
  const nextStatus = cleanOut ? 'clocked_out' : updates.status;

  const batch = writeBatch(db);
  const logRef = doc(db, 'time_logs', log.id);

  batch.update(logRef, {
    pcDateKey: safeDateKey,
    pcTimeInDisplay: clampString(updates.pcTimeInDisplay, BLUEPRINT_LIMITS.PC_DISPLAY_MAX, log.pcTimeInDisplay),
    pcTimeOutDisplay: nextStatus === 'clocked_in' ? '' : cleanOut,
    durationMinutes:
      nextStatus === 'clocked_in'
        ? 0
        : Math.min(BLUEPRINT_LIMITS.DURATION_MAX, Math.max(0, Math.round(updates.durationMinutes))),
    punctuality: updates.punctuality,
    status: nextStatus,
    notes: clampString(updates.notes, BLUEPRINT_LIMITS.NOTES_MAX, ''),
    updatedAt: serverTimestamp(),
  });

  if (employee && employee.activeLogId === log.id && nextStatus === 'clocked_out') {
    batch.update(doc(db, 'employees', employee.uid), {
      currentStatus: 'clocked_out',
      activeLogId: '',
      lastClockOutPcDisplay: cleanOut || employee.lastClockOutPcDisplay,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    void recordAdminActivity({
      action: 'Edited Time Log',
      category: 'attendance',
      targetEmployeeUid: log.employeeUid,
      targetLabel: `${log.employeeName} (${log.employeeCode})`,
      details: `Updated ${safeDateKey} entry: ${updates.pcTimeInDisplay} - ${cleanOut || 'Active'} (${updates.punctuality}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `time_logs/${log.id}`);
  }
}

export async function adminCreateTimeLog(
  employee: EmployeeRecord,
  payload: {
    pcDateKey: string;
    pcTimeInDisplay: string;
    pcTimeOutDisplay: string;
    durationMinutes: number;
    punctuality: 'on_time' | 'late';
    notes: string;
  }
): Promise<void> {
  if (!BLUEPRINT_LIMITS.DATE_KEY_PATTERN.test(payload.pcDateKey.trim())) {
    throw new Error('Please provide a valid date in YYYY-MM-DD format.');
  }
  const cleanIn = clampString(payload.pcTimeInDisplay, BLUEPRINT_LIMITS.PC_DISPLAY_MAX, '');
  if (!cleanIn) {
    throw new Error('Time In is required.');
  }
  const cleanOut = clampString(payload.pcTimeOutDisplay, BLUEPRINT_LIMITS.PC_DISPLAY_MAX, '');
  const pc = getPcClockSnapshot();
  const baseDateMs = Date.parse(`${payload.pcDateKey}T09:00:00`);
  const safeInMs = Number.isFinite(baseDateMs) ? baseDateMs : pc.epochMs;
  const logId = generateSafeId('log');
  const path = `time_logs/${logId}`;

  try {
    await setDoc(doc(db, 'time_logs', logId), {
      employeeUid: employee.uid,
      employeeName: clampString(employee.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
      employeeEmail: clampString(employee.email, BLUEPRINT_LIMITS.EMAIL_MAX, 'employee@office.local'),
      employeeCode: clampString(employee.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
      department: clampString(employee.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'General Staff'),
      status: 'clocked_out',
      punctuality: payload.punctuality,
      pcDateKey: payload.pcDateKey.trim(),
      pcTimezone: pc.timezone,
      pcTimeInIso: `${payload.pcDateKey.trim()}T09:00:00`,
      pcTimeInDisplay: cleanIn,
      pcTimeInMs: safeInMs,
      pcTimeOutIso: cleanOut ? `${payload.pcDateKey.trim()}T17:00:00` : '',
      pcTimeOutDisplay: cleanOut,
      pcTimeOutMs: cleanOut ? safeInMs + Math.max(0, Math.round(payload.durationMinutes)) * 60000 : 0,
      durationMinutes: Math.min(
        BLUEPRINT_LIMITS.DURATION_MAX,
        Math.max(0, Math.round(payload.durationMinutes))
      ),
      notes: clampString(payload.notes, BLUEPRINT_LIMITS.NOTES_MAX, 'Added by Admin'),
      locationInLabel: '',
      locationInLat: 0,
      locationInLng: 0,
      locationInAccuracyM: 0,
      hasLocationIn: false,
      locationOutLabel: '',
      locationOutLat: 0,
      locationOutLng: 0,
      locationOutAccuracyM: 0,
      hasLocationOut: false,
      ...(employee.authUid ? { authUid: employee.authUid } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      action: 'Added Manual Time Entry',
      category: 'attendance',
      targetEmployeeUid: employee.uid,
      targetLabel: `${employee.displayName} (${employee.employeeCode})`,
      details: `Added ${payload.pcDateKey.trim()} shift (${cleanIn} - ${cleanOut || 'Open'}, ${Math.round(payload.durationMinutes)} mins).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function employeeUpdateTimeLogNote(
  logId: string,
  notes: string,
  employee?: EmployeeRecord,
  dateKey?: string
): Promise<void> {
  const path = `time_logs/${logId}`;
  const cleanNotes = clampString(notes, BLUEPRINT_LIMITS.NOTES_MAX, '');
  try {
    await updateDoc(doc(db, 'time_logs', logId), {
      notes: cleanNotes,
      updatedAt: serverTimestamp(),
    });
    if (employee) {
      void recordEmployeeActivity(employee, {
        action: 'Updated Shift Note',
        category: 'attendance',
        details: `Updated shift note for ${dateKey || 'shift'}: ${cleanNotes || '(cleared)'}.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteTimeLog(
  log: TimeLogRecord,
  employee: EmployeeRecord | undefined
): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'time_logs', log.id));

  if (employee && employee.activeLogId === log.id) {
    batch.update(doc(db, 'employees', employee.uid), {
      currentStatus: 'clocked_out',
      activeLogId: '',
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    void recordAdminActivity({
      action: 'Deleted Time Log',
      category: 'attendance',
      targetEmployeeUid: log.employeeUid,
      targetLabel: `${log.employeeName} (${log.employeeCode})`,
      details: `Removed ${log.pcDateKey} shift log (${log.pcTimeInDisplay} - ${log.pcTimeOutDisplay || 'Active'}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `time_logs/${log.id}`);
  }
}

export async function adminDeleteEmployeeDayAttendance(
  employee: EmployeeRecord,
  dateKey: string,
  dayLogs: TimeLogRecord[],
  hasOverride: boolean
): Promise<void> {
  const batch = writeBatch(db);
  let resetsActive = false;

  for (const log of dayLogs) {
    batch.delete(doc(db, 'time_logs', log.id));
    if (employee.activeLogId === log.id) {
      resetsActive = true;
    }
  }

  if (hasOverride) {
    const statusId = buildAttendanceStatusId(dateKey, employee.uid);
    batch.delete(doc(db, 'attendance_statuses', statusId));
  }

  if (resetsActive) {
    batch.update(doc(db, 'employees', employee.uid), {
      currentStatus: 'clocked_out',
      activeLogId: '',
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    void recordAdminActivity({
      action: 'Deleted Day Attendance',
      category: 'attendance',
      targetEmployeeUid: employee.uid,
      targetLabel: `${employee.displayName} (${employee.employeeCode})`,
      details: `Deleted ${dayLogs.length} shift log(s)${hasOverride ? ' and status override' : ''} for ${dateKey}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `attendance/${dateKey}/${employee.uid}`);
  }
}

async function commitDeletesInChunks(docRefs: ReturnType<typeof doc>[]): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < docRefs.length; i += CHUNK_SIZE) {
    const chunk = docRefs.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

export async function adminDeleteAllEmployeeAttendance(
  employee: EmployeeRecord
): Promise<number> {
  try {
    const [logsSnap, statusesSnap] = await Promise.all([
      getDocs(query(collection(db, 'time_logs'), where('employeeUid', '==', employee.uid))),
      getDocs(
        query(collection(db, 'attendance_statuses'), where('employeeUid', '==', employee.uid))
      ),
    ]);

    const refsToDelete = [
      ...logsSnap.docs.map((d) => d.ref),
      ...statusesSnap.docs.map((d) => d.ref),
    ];

    if (refsToDelete.length > 0) {
      await commitDeletesInChunks(refsToDelete);
    }

    await updateDoc(doc(db, 'employees', employee.uid), {
      currentStatus: 'clocked_out',
      activeLogId: '',
      lastClockInPcIso: '',
      lastClockInPcDisplay: '',
      lastClockOutPcIso: '',
      lastClockOutPcDisplay: '',
      updatedAt: serverTimestamp(),
    });

    void recordAdminActivity({
      action: 'Cleared Employee Attendance',
      category: 'attendance',
      targetEmployeeUid: employee.uid,
      targetLabel: `${employee.displayName} (${employee.employeeCode})`,
      details: `Cleared ${refsToDelete.length} attendance record(s) for ${employee.displayName}.`,
    });

    return refsToDelete.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `time_logs/employee/${employee.uid}`);
  }
}

export async function adminDeleteEmployeeAndAttendance(
  employee: EmployeeRecord
): Promise<void> {
  try {
    const [logsSnap, statusesSnap, payslipsSnap, overtimeSnap, correctionsSnap, activitySnap] =
      await Promise.all([
        getDocs(query(collection(db, 'time_logs'), where('employeeUid', '==', employee.uid))),
        getDocs(
          query(collection(db, 'attendance_statuses'), where('employeeUid', '==', employee.uid))
        ),
        getDocs(query(collection(db, 'payslips'), where('employeeUid', '==', employee.uid))),
        getDocs(
          query(collection(db, 'overtime_requests'), where('employeeUid', '==', employee.uid))
        ),
        getDocs(
          query(
            collection(db, 'time_correction_requests'),
            where('employeeUid', '==', employee.uid)
          )
        ),
        getDocs(
          query(collection(db, 'activity_logs'), where('targetEmployeeUid', '==', employee.uid))
        ),
      ]);

      const resetSnap = employee.username
        ? await getDocs(
            query(
              collection(db, 'password_reset_requests'),
              where('username', '==', normalizeStaffUsername(employee.username))
            )
          )
        : null;

    const refsToDelete: DocumentReference[] = [
      ...logsSnap.docs.map((d) => d.ref),
      ...statusesSnap.docs.map((d) => d.ref),
      ...payslipsSnap.docs.map((d) => d.ref),
      ...overtimeSnap.docs.map((d) => d.ref),
      ...correctionsSnap.docs.map((d) => d.ref),
      ...activitySnap.docs.map((d) => d.ref),
      ...(resetSnap ? resetSnap.docs.map((d) => d.ref) : []),
      doc(db, 'employees', employee.uid),
    ];

    if (employee.username) {
      const cleanUser = normalizeStaffUsername(employee.username);
      refsToDelete.push(doc(db, 'staff_login_lookup', cleanUser));
      refsToDelete.push(doc(db, 'staff_accounts', cleanUser));
    }
    if (employee.authUid && employee.authUid !== 'DISABLED') {
      refsToDelete.push(doc(db, 'auth_links', employee.authUid));
    }

    await commitDeletesInChunks(refsToDelete);
    void recordAdminActivity({
      action: 'Deleted Employee Record',
      category: 'account',
      targetEmployeeUid: '',
      targetLabel: `${employee.displayName} (${employee.employeeCode})`,
      details: `Removed employee profile and all related records for ${employee.displayName}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `employees/${employee.uid}`);
  }
}

export async function adminSaveOfficeSettings(
  adminUid: string,
  settings: {
    officeName: string;
    defaultShiftStart: string;
    graceMinutes: number;
  }
): Promise<void> {
  const path = 'office_settings/default';
  try {
    await setDoc(doc(db, 'office_settings', 'default'), {
      officeName: clampString(settings.officeName, BLUEPRINT_LIMITS.OFFICE_NAME_MAX, 'Main Office'),
      defaultShiftStart: normalizeShiftStart(settings.defaultShiftStart, '09:00'),
      graceMinutes: Math.min(
        BLUEPRINT_LIMITS.GRACE_MINUTES_MAX,
        Math.max(0, Math.round(settings.graceMinutes))
      ),
      updatedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      adminUid,
      action: 'Updated Office Settings',
      category: 'settings',
      targetLabel: settings.officeName,
      details: `Office: ${settings.officeName}, Shift Start: ${settings.defaultShiftStart}, Grace: ${Math.round(settings.graceMinutes)}m.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function exportLogsToCsv(logs: TimeLogRecord[], filenamePrefix = 'office_time_logs'): void {
  const headers = [
    'Date (PC)',
    'Employee Code',
    'Employee Name',
    'Email',
    'Department',
    'Status',
    'Punctuality',
    'PC Time In',
    'Location In',
    'Coords In',
    'PC Time Out',
    'Location Out',
    'Coords Out',
    'Duration (Minutes)',
    'PC Timezone',
    'Notes',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = logs.map((log) =>
    [
      log.pcDateKey,
      log.employeeCode,
      log.employeeName,
      log.employeeEmail,
      log.department,
      log.status === 'clocked_in' ? 'Clocked In' : 'Clocked Out',
      log.punctuality === 'late' ? 'Late' : 'On Time',
      log.pcTimeInDisplay,
      log.locationInLabel || '-',
      log.hasLocationIn && log.locationInLat !== undefined && log.locationInLng !== undefined
        ? `${log.locationInLat}, ${log.locationInLng}`
        : '-',
      log.pcTimeOutDisplay || '-',
      log.locationOutLabel || '-',
      log.hasLocationOut && log.locationOutLat !== undefined && log.locationOutLng !== undefined
        ? `${log.locationOutLat}, ${log.locationOutLng}`
        : '-',
      log.durationMinutes,
      log.pcTimezone,
      log.notes || '',
    ]
      .map(escapeCsv)
      .join(',')
  );

  const csvContent = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${filenamePrefix}_${getPcClockSnapshot().dateKey}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function buildAttendanceStatusId(dateKey: string, employeeUid: string): string {
  return `${dateKey}__${employeeUid}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, BLUEPRINT_LIMITS.ID_MAX);
}

export async function adminSetAttendanceStatus(
  adminUid: string,
  payload: {
    dateKey: string;
    employee: EmployeeRecord;
    status: AttendanceOverrideStatus;
    reason: string;
    notes: string;
  }
): Promise<void> {
  if (!BLUEPRINT_LIMITS.DATE_KEY_PATTERN.test(payload.dateKey)) {
    throw new Error('Invalid date format.');
  }
  const statusId = buildAttendanceStatusId(payload.dateKey, payload.employee.uid);
  const statusRef = doc(db, 'attendance_statuses', statusId);
  const path = `attendance_statuses/${statusId}`;

  try {
    const existingSnap = await getDoc(statusRef);
    const data = {
      dateKey: payload.dateKey,
      employeeUid: payload.employee.uid,
      employeeName: clampString(
        payload.employee.displayName,
        BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
        'Employee'
      ),
      employeeCode: clampString(
        payload.employee.employeeCode,
        BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX,
        'EMP'
      ),
      department: clampString(
        payload.employee.department,
        BLUEPRINT_LIMITS.DEPARTMENT_MAX,
        'General Staff'
      ),
      status: payload.status,
      reason: clampString(payload.reason, BLUEPRINT_LIMITS.STATUS_REASON_MAX, ''),
      notes: clampString(payload.notes, BLUEPRINT_LIMITS.NOTES_MAX, ''),
      markedBy: adminUid,
      ...(payload.employee.authUid ? { authUid: payload.employee.authUid } : {}),
      createdAt: existingSnap.exists()
        ? (existingSnap.data() as AttendanceStatusRecord).createdAt || serverTimestamp()
        : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(statusRef, data);
    void recordAdminActivity({
      adminUid,
      action: `Marked ${payload.status === 'leave' ? 'On Leave' : 'Absent'}`,
      category: 'attendance',
      targetEmployeeUid: payload.employee.uid,
      targetLabel: `${payload.employee.displayName} (${payload.employee.employeeCode})`,
      details: `${payload.dateKey}: ${payload.status.toUpperCase()}${payload.reason ? ` (${payload.reason})` : ''}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminClearAttendanceStatus(
  dateKey: string,
  employeeUid: string
): Promise<void> {
  const statusId = buildAttendanceStatusId(dateKey, employeeUid);
  const path = `attendance_statuses/${statusId}`;
  try {
    await deleteDoc(doc(db, 'attendance_statuses', statusId));
    void recordAdminActivity({
      action: 'Cleared Attendance Status',
      category: 'attendance',
      targetEmployeeUid: employeeUid,
      targetLabel: employeeUid,
      details: `Cleared Absent/Leave override for ${dateKey}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface DailyAttendanceCsvRow {
  dateKey: string;
  employeeCode: string;
  employeeName: string;
  email: string;
  department: string;
  shiftStart: string;
  classification: string;
  detail: string;
  notes: string;
}

export function exportDailySummaryToCsv(
  dateKey: string,
  rowsData: DailyAttendanceCsvRow[]
): void {
  const headers = [
    'Date',
    'Employee Code',
    'Employee Name',
    'Email',
    'Department',
    'Shift Start',
    'Attendance Status',
    'Details / Leave Type',
    'Notes',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = rowsData.map((r) =>
    [
      r.dateKey,
      r.employeeCode,
      r.employeeName,
      r.email,
      r.department,
      r.shiftStart,
      r.classification,
      r.detail,
      r.notes,
    ]
      .map(escapeCsv)
      .join(',')
  );

  const csvContent = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `daily_attendance_summary_${dateKey}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export interface EmployeeSalaryRateInput {
  hourlyRate: number;
  allowances: number;
  deductions: number;
}

export interface AttendanceSalaryComputedRow {
  employee: EmployeeRecord;
  startDate: string;
  endDate: string;
  daysPresent: number;
  latePunches: number;
  daysOnLeave: number;
  daysMarkedAbsent: number;
  totalMinutes: number;
  totalHours: number;
  regularHours: number;
  overtimeHours: number;
  currency: PayslipCurrency;
  hourlyRate: number;
  otMultiplier: number;
  basicPay: number;
  overtimePay: number;
  allowances: number;
  grossSalary: number;
  deductions: number;
  netSalary: number;
  computationFormula: string;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export type OvertimeSalarySource = 'approved_only' | 'auto_clock';

export function computeAttendanceSalaryRows(params: {
  employees: EmployeeRecord[];
  logs: TimeLogRecord[];
  attendanceStatuses: AttendanceStatusRecord[];
  overtimeRequests?: OvertimeRequestRecord[];
  overtimeSource?: OvertimeSalarySource;
  startDate: string;
  endDate: string;
  nowEpochMs: number;
  currency: PayslipCurrency;
  standardDailyHours: number;
  otMultiplier: number;
  rateByUid: Record<string, EmployeeSalaryRateInput>;
  defaultHourlyRate: number;
}): AttendanceSalaryComputedRow[] {
  const {
    employees,
    logs,
    attendanceStatuses,
    overtimeRequests = [],
    overtimeSource = 'auto_clock',
    startDate,
    endDate,
    nowEpochMs,
    currency,
    standardDailyHours,
    otMultiplier,
    rateByUid,
    defaultHourlyRate,
  } = params;

  const safeStandardDailyMins = Math.max(0, standardDailyHours) * 60;
  const safeOtMult = Math.max(1, otMultiplier);

  return employees.map((emp) => {
    const dayMinutesMap = new Map<string, number>();
    let latePunches = 0;

    for (const log of logs) {
      if (
        log.employeeUid !== emp.uid ||
        log.pcDateKey < startDate ||
        log.pcDateKey > endDate
      ) {
        continue;
      }
      const mins =
        log.status === 'clocked_in'
          ? Math.max(0, Math.round((nowEpochMs - log.pcTimeInMs) / 60000))
          : Math.max(0, log.durationMinutes);
      dayMinutesMap.set(log.pcDateKey, (dayMinutesMap.get(log.pcDateKey) || 0) + mins);
      if (log.punctuality === 'late') {
        latePunches += 1;
      }
    }

    let daysOnLeave = 0;
    let daysMarkedAbsent = 0;
    for (const st of attendanceStatuses) {
      if (st.employeeUid !== emp.uid || st.dateKey < startDate || st.dateKey > endDate) {
        continue;
      }
      if (dayMinutesMap.has(st.dateKey)) continue;
      if (st.status === 'leave') daysOnLeave += 1;
      else if (st.status === 'absent') daysMarkedAbsent += 1;
    }

    let totalMinutes = 0;
    let regularMinutes = 0;
    let clockOvertimeMinutes = 0;

    for (const dayMins of dayMinutesMap.values()) {
      totalMinutes += dayMins;
      if (safeStandardDailyMins > 0) {
        regularMinutes += Math.min(dayMins, safeStandardDailyMins);
        clockOvertimeMinutes += Math.max(0, dayMins - safeStandardDailyMins);
      } else {
        regularMinutes += dayMins;
      }
    }

    let approvedOvertimeMinutes = 0;
    for (const ot of overtimeRequests) {
      if (
        ot.employeeUid === emp.uid &&
        ot.status === 'approved' &&
        ot.dateKey >= startDate &&
        ot.dateKey <= endDate
      ) {
        approvedOvertimeMinutes += Math.max(0, ot.approvedMinutes);
      }
    }

    const overtimeMinutes =
      overtimeSource === 'approved_only' ? approvedOvertimeMinutes : clockOvertimeMinutes;

    const totalHours = round2(totalMinutes / 60);
    const regularHours = round2(regularMinutes / 60);
    const overtimeHours = round2(overtimeMinutes / 60);

    const cfg = rateByUid[emp.uid];
    const hourlyRate = Math.max(0, round2(cfg ? cfg.hourlyRate : defaultHourlyRate));
    const allowances = Math.max(0, round2(cfg ? cfg.allowances : 0));
    const deductions = Math.max(0, round2(cfg ? cfg.deductions : 0));

    const basicPay = round2(regularHours * hourlyRate);
    const overtimePay = round2(overtimeHours * hourlyRate * safeOtMult);
    const grossSalary = round2(basicPay + overtimePay + allowances);
    const netSalary = round2(Math.max(0, grossSalary - deductions));

    const otEffectiveRate = round2(hourlyRate * safeOtMult);
    const computationFormula =
      `Reg (${regularHours.toFixed(2)}h x ${hourlyRate.toFixed(2)} = ${basicPay.toFixed(2)})` +
      ` + OT (${overtimeHours.toFixed(2)}h x ${otEffectiveRate.toFixed(2)} = ${overtimePay.toFixed(2)})` +
      ` + Allow (${allowances.toFixed(2)})` +
      ` - Ded (${deductions.toFixed(2)})` +
      ` = Net ${netSalary.toFixed(2)} ${currency}`;

    return {
      employee: emp,
      startDate,
      endDate,
      daysPresent: dayMinutesMap.size,
      latePunches,
      daysOnLeave,
      daysMarkedAbsent,
      totalMinutes,
      totalHours,
      regularHours,
      overtimeHours,
      currency,
      hourlyRate,
      otMultiplier: safeOtMult,
      basicPay,
      overtimePay,
      allowances,
      grossSalary,
      deductions,
      netSalary,
      computationFormula,
    };
  });
}

export function exportAttendanceAndSalaryCsv(
  rowsData: AttendanceSalaryComputedRow[],
  startDate: string,
  endDate: string
): void {
  const headers = [
    'Period Start',
    'Period End',
    'Employee Code',
    'Employee Name',
    'Email',
    'Department',
    'Job Title',
    'Shift Start',
    'Days Present',
    'Late Punches',
    'Days On Leave',
    'Days Marked Absent',
    'Total Worked Minutes',
    'Total Worked Hours',
    'Regular Hours',
    'Overtime Hours',
    'Currency',
    'Hourly Rate',
    'OT Multiplier',
    'Basic Pay',
    'Overtime Pay',
    'Allowances',
    'Gross Salary',
    'Deductions',
    'Net Salary',
    'Salary Computation Breakdown',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  let sumPresent = 0;
  let sumLate = 0;
  let sumLeave = 0;
  let sumAbsent = 0;
  let sumMinutes = 0;
  let sumTotalHrs = 0;
  let sumRegHrs = 0;
  let sumOtHrs = 0;
  let sumBasic = 0;
  let sumOtPay = 0;
  let sumAllowances = 0;
  let sumGross = 0;
  let sumDeductions = 0;
  let sumNet = 0;

  const rows = rowsData.map((r) => {
    sumPresent += r.daysPresent;
    sumLate += r.latePunches;
    sumLeave += r.daysOnLeave;
    sumAbsent += r.daysMarkedAbsent;
    sumMinutes += r.totalMinutes;
    sumTotalHrs += r.totalHours;
    sumRegHrs += r.regularHours;
    sumOtHrs += r.overtimeHours;
    sumBasic += r.basicPay;
    sumOtPay += r.overtimePay;
    sumAllowances += r.allowances;
    sumGross += r.grossSalary;
    sumDeductions += r.deductions;
    sumNet += r.netSalary;

    return [
      r.startDate,
      r.endDate,
      r.employee.employeeCode,
      r.employee.displayName,
      r.employee.email,
      r.employee.department,
      r.employee.jobTitle,
      r.employee.shiftStart,
      r.daysPresent,
      r.latePunches,
      r.daysOnLeave,
      r.daysMarkedAbsent,
      r.totalMinutes,
      r.totalHours.toFixed(2),
      r.regularHours.toFixed(2),
      r.overtimeHours.toFixed(2),
      r.currency,
      r.hourlyRate.toFixed(2),
      r.otMultiplier.toFixed(2),
      r.basicPay.toFixed(2),
      r.overtimePay.toFixed(2),
      r.allowances.toFixed(2),
      r.grossSalary.toFixed(2),
      r.deductions.toFixed(2),
      r.netSalary.toFixed(2),
      r.computationFormula,
    ]
      .map(escapeCsv)
      .join(',');
  });

  const currencyLabel = rowsData[0]?.currency || 'PHP';
  const totalRow = [
    startDate,
    endDate,
    'TOTAL',
    `${rowsData.length} Employees`,
    '',
    '',
    '',
    '',
    sumPresent,
    sumLate,
    sumLeave,
    sumAbsent,
    sumMinutes,
    round2(sumTotalHrs).toFixed(2),
    round2(sumRegHrs).toFixed(2),
    round2(sumOtHrs).toFixed(2),
    currencyLabel,
    '',
    '',
    round2(sumBasic).toFixed(2),
    round2(sumOtPay).toFixed(2),
    round2(sumAllowances).toFixed(2),
    round2(sumGross).toFixed(2),
    round2(sumDeductions).toFixed(2),
    round2(sumNet).toFixed(2),
    `Total Payroll Net: ${round2(sumNet).toFixed(2)} ${currencyLabel}`,
  ]
    .map(escapeCsv)
    .join(',');

  const csvContent = '\uFEFF' + [headers.join(','), ...rows, totalRow].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `MyShift_GHS_Attendance_Salary_${startDate}_to_${endDate}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function formatMoney(amount: number, currency: PayslipCurrency = 'PHP'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toFixed(2)}`;
  }
}

export interface PayslipInputPayload {
  payPeriodLabel: string;
  payPeriodStart: string;
  payPeriodEnd: string;
  payDate: string;
  currency: PayslipCurrency;
  hourlyRate: number;
  regularHours: number;
  overtimeHours: number;
  basicPay: number;
  overtimePay: number;
  allowances: number;
  deductions: number;
  status: PayslipStatus;
  notes: string;
}

function sanitizeMoney(value: number, max = 10000000): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.round(value * 100) / 100));
}

export async function adminCreatePayslip(
  adminUid: string,
  employee: EmployeeRecord,
  payload: PayslipInputPayload
): Promise<void> {
  const payslipId = generateSafeId('pay');
  const path = `payslips/${payslipId}`;
  const basicPay = sanitizeMoney(payload.basicPay);
  const overtimePay = sanitizeMoney(payload.overtimePay);
  const allowances = sanitizeMoney(payload.allowances);
  const deductions = sanitizeMoney(payload.deductions);
  const grossPay = sanitizeMoney(basicPay + overtimePay + allowances, 20000000);
  const netPay = sanitizeMoney(Math.max(0, grossPay - deductions), 20000000);

  try {
    await setDoc(doc(db, 'payslips', payslipId), {
      employeeUid: employee.uid,
      employeeName: clampString(employee.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
      employeeEmail: clampString(employee.email, BLUEPRINT_LIMITS.EMAIL_MAX, 'employee@office.local'),
      employeeCode: clampString(employee.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
      department: clampString(employee.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'General Staff'),
      jobTitle: clampString(employee.jobTitle, BLUEPRINT_LIMITS.JOB_TITLE_MAX, 'Team Member'),
      payPeriodLabel: clampString(payload.payPeriodLabel, BLUEPRINT_LIMITS.PAY_PERIOD_LABEL_MAX, 'Pay Period'),
      payPeriodStart: payload.payPeriodStart,
      payPeriodEnd: payload.payPeriodEnd,
      payDate: payload.payDate,
      currency: payload.currency,
      hourlyRate: sanitizeMoney(payload.hourlyRate, 1000000),
      regularHours: sanitizeMoney(payload.regularHours, 1000),
      overtimeHours: sanitizeMoney(payload.overtimeHours, 1000),
      basicPay,
      overtimePay,
      allowances,
      deductions,
      grossPay,
      netPay,
      status: payload.status,
      notes: clampString(payload.notes, BLUEPRINT_LIMITS.NOTES_MAX, ''),
      createdBy: adminUid,
      ...(employee.authUid ? { authUid: employee.authUid } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      adminUid,
      action: payload.status === 'issued' ? 'Issued Payslip' : 'Created Draft Payslip',
      category: 'payroll',
      targetEmployeeUid: employee.uid,
      targetLabel: `${employee.displayName} (${employee.employeeCode})`,
      details: `${payload.payPeriodLabel} (${payload.payPeriodStart}–${payload.payPeriodEnd}): Net ${formatMoney(netPay, payload.currency)}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adminUpdatePayslip(
  payslip: PayslipRecord,
  payload: PayslipInputPayload
): Promise<void> {
  const path = `payslips/${payslip.id}`;
  const basicPay = sanitizeMoney(payload.basicPay);
  const overtimePay = sanitizeMoney(payload.overtimePay);
  const allowances = sanitizeMoney(payload.allowances);
  const deductions = sanitizeMoney(payload.deductions);
  const grossPay = sanitizeMoney(basicPay + overtimePay + allowances, 20000000);
  const netPay = sanitizeMoney(Math.max(0, grossPay - deductions), 20000000);

  try {
    await updateDoc(doc(db, 'payslips', payslip.id), {
      payPeriodLabel: clampString(payload.payPeriodLabel, BLUEPRINT_LIMITS.PAY_PERIOD_LABEL_MAX, 'Pay Period'),
      payPeriodStart: payload.payPeriodStart,
      payPeriodEnd: payload.payPeriodEnd,
      payDate: payload.payDate,
      currency: payload.currency,
      hourlyRate: sanitizeMoney(payload.hourlyRate, 1000000),
      regularHours: sanitizeMoney(payload.regularHours, 1000),
      overtimeHours: sanitizeMoney(payload.overtimeHours, 1000),
      basicPay,
      overtimePay,
      allowances,
      deductions,
      grossPay,
      netPay,
      status: payload.status,
      notes: clampString(payload.notes, BLUEPRINT_LIMITS.NOTES_MAX, ''),
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      action: 'Updated Payslip',
      category: 'payroll',
      targetEmployeeUid: payslip.employeeUid,
      targetLabel: `${payslip.employeeName} (${payslip.employeeCode})`,
      details: `Updated ${payload.payPeriodLabel} (${payload.status}): Net ${formatMoney(netPay, payload.currency)}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeletePayslip(payslipId: string): Promise<void> {
  const path = `payslips/${payslipId}`;
  try {
    await deleteDoc(doc(db, 'payslips', payslipId));
    void recordAdminActivity({
      action: 'Deleted Payslip',
      category: 'payroll',
      targetLabel: payslipId,
      details: `Deleted payslip record ${payslipId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Non-Gmail Staff Account Provisioning, Login & Admin Password Resets ---

export function normalizeStaffUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s.]+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, BLUEPRINT_LIMITS.USERNAME_MAX);
}

export function generateReadableStaffPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `GHS#${suffix}`;
}

function buildSyntheticStaffEmail(username: string, version: number, uniqueTag?: string): string {
  const v = Math.max(1, Math.min(10000, Math.floor(version)));
  return uniqueTag
    ? `${username}.v${v}.${uniqueTag}@staff.myshift-ghs.local`
    : `${username}.v${v}@staff.myshift-ghs.local`;
}

async function provisionStaffAuthSlot(
  username: string,
  startingVersion: number,
  password: string
): Promise<{ authUid: string; authEmail: string; authVersion: number }> {
  const provisionAuth = await getStaffProvisionAuth();
  const baseVersion = Math.max(1, Math.min(9990, Math.floor(startingVersion)));

  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const version = baseVersion + attempt;
      const uniqueTag =
        attempt === 0
          ? undefined
          : `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`;
      const authEmail = buildSyntheticStaffEmail(username, version, uniqueTag);
      try {
        const cred = await createUserWithEmailAndPassword(provisionAuth, authEmail, password);
        return { authUid: cred.user.uid, authEmail, authVersion: version };
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        if (code === 'auth/email-already-in-use' && attempt < 4) {
          continue;
        }
        throw err;
      }
    }
    throw new Error('Unable to allocate a login slot for this username. Please try again.');
  } catch (error) {
    throw new Error(formatStaffAuthError(error));
  } finally {
    await signOut(provisionAuth).catch(() => {});
  }
}

function formatStaffAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return 'Username/Password login requires the Email/Password provider to be enabled once in Firebase Console (Authentication → Sign-in method → Email/Password → Enable).';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Incorrect username or password. If you forgot your password, click Forgot Password below so an Admin can reset it.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many failed sign-in attempts. Please wait a moment or ask an Admin to reset your password.';
  }
  if (code === 'auth/weak-password') {
    return `Password must be at least ${BLUEPRINT_LIMITS.PASSWORD_MIN} characters long.`;
  }
  if (code === 'auth/email-already-in-use') {
    return 'That login slot is already registered. Please try a different username or retry the reset.';
  }
  return error instanceof Error ? error.message : 'Unable to complete staff authentication.';
}

export async function signInWithStaffCredentials(
  usernameInput: string,
  password: string
): Promise<void> {
  const username = normalizeStaffUsername(usernameInput);
  if (
    username.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
    !BLUEPRINT_LIMITS.USERNAME_PATTERN.test(username)
  ) {
    throw new Error(
      `Enter a valid username (${BLUEPRINT_LIMITS.USERNAME_MIN}–${BLUEPRINT_LIMITS.USERNAME_MAX} letters, numbers, _ or -).`
    );
  }
  if (!password) {
    throw new Error('Please enter your password.');
  }

  let lookupSnap;
  try {
    lookupSnap = await getDoc(doc(db, 'staff_login_lookup', username));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `staff_login_lookup/${username}`);
  }

  if (!lookupSnap.exists()) {
    throw new Error(
      'No staff account found for that username. Please check with your Administrator.'
    );
  }

  const lookup = lookupSnap.data() as StaffLoginLookupRecord;
  if (lookup.status !== 'active') {
    throw new Error(
      'This staff account is currently disabled. Please contact your Administrator or HR.'
    );
  }

  try {
    await signInWithEmailAndPassword(auth, lookup.authEmail, password);
  } catch (error) {
    throw new Error(formatStaffAuthError(error));
  }
}

export async function submitPasswordResetRequest(payload: {
  username: string;
  requesterName: string;
  note: string;
}): Promise<{ username: string }> {
  const username = normalizeStaffUsername(payload.username);
  if (
    username.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
    !BLUEPRINT_LIMITS.USERNAME_PATTERN.test(username)
  ) {
    throw new Error(
      `Enter a valid username (${BLUEPRINT_LIMITS.USERNAME_MIN}–${BLUEPRINT_LIMITS.USERNAME_MAX} letters, numbers, _ or -).`
    );
  }

  let lookupSnap;
  try {
    lookupSnap = await getDoc(doc(db, 'staff_login_lookup', username));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `staff_login_lookup/${username}`);
  }

  if (!lookupSnap.exists()) {
    throw new Error(
      'No staff account was found with that username. Please verify your username with your Admin.'
    );
  }

  const reqId = generateSafeId('pwr');
  const path = `password_reset_requests/${reqId}`;
  try {
    await setDoc(doc(db, 'password_reset_requests', reqId), {
      username,
      requesterName: clampString(payload.requesterName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, ''),
      note: clampString(
        payload.note,
        BLUEPRINT_LIMITS.NOTES_MAX,
        'Forgot password — requesting new password from Admin.'
      ),
      status: 'pending',
      adminNote: '',
      resolvedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { username };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adminCreateStaffAccount(
  adminUid: string,
  payload: {
    username: string;
    displayName: string;
    employeeCode: string;
    department: string;
    jobTitle: string;
    shiftStart: string;
    password: string;
  }
): Promise<{
  username: string;
  displayName: string;
  employeeCode: string;
  employeeUid: string;
}> {
  const username = normalizeStaffUsername(payload.username);
  if (
    username.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
    !BLUEPRINT_LIMITS.USERNAME_PATTERN.test(username)
  ) {
    throw new Error(
      `Username must be ${BLUEPRINT_LIMITS.USERNAME_MIN}–${BLUEPRINT_LIMITS.USERNAME_MAX} lowercase letters, numbers, _ or -.`
    );
  }
  if (
    payload.password.length < BLUEPRINT_LIMITS.PASSWORD_MIN ||
    payload.password.length > BLUEPRINT_LIMITS.PASSWORD_MAX
  ) {
    throw new Error(`Password must be at least ${BLUEPRINT_LIMITS.PASSWORD_MIN} characters long.`);
  }

  const cleanName = clampString(payload.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, '');
  const cleanCode = clampString(payload.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, '');
  const cleanDept = clampString(payload.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'Operations');
  const cleanTitle = clampString(payload.jobTitle, BLUEPRINT_LIMITS.JOB_TITLE_MAX, 'Staff Member');
  const cleanShift = normalizeShiftStart(payload.shiftStart, '09:00');
  if (!cleanName || !cleanCode) {
    throw new Error('Full Name and Employee Code are required.');
  }

  const [existingLookup, existingAccount] = await Promise.all([
    getDoc(doc(db, 'staff_login_lookup', username)),
    getDoc(doc(db, 'staff_accounts', username)),
  ]);
  if (existingLookup.exists()) {
    throw new Error(`Username "${username}" already exists. Choose a different username.`);
  }
  if (existingAccount.exists()) {
    await deleteDoc(doc(db, 'staff_accounts', username)).catch(() => {});
  }

  const provisioned = await provisionStaffAuthSlot(username, 1, payload.password);
  const newAuthUid = provisioned.authUid;
  const authEmail = provisioned.authEmail;

  const batch = writeBatch(db);
  batch.set(doc(db, 'staff_login_lookup', username), {
    username,
    authEmail,
    status: 'active',
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'staff_accounts', username), {
    username,
    authEmail,
    authVersion: provisioned.authVersion,
    employeeUid: newAuthUid,
    authUid: newAuthUid,
    displayName: cleanName,
    employeeCode: cleanCode,
    department: cleanDept,
    jobTitle: cleanTitle,
    shiftStart: cleanShift,
    status: 'active',
    createdBy: adminUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'auth_links', newAuthUid), {
    authUid: newAuthUid,
    employeeUid: newAuthUid,
    username,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'employees', newAuthUid), {
    uid: newAuthUid,
    authUid: newAuthUid,
    username,
    accountType: 'staff',
    displayName: cleanName,
    email: authEmail,
    employeeCode: cleanCode,
    department: cleanDept,
    jobTitle: cleanTitle,
    shiftStart: cleanShift,
    currentStatus: 'clocked_out',
    activeLogId: '',
    lastClockInPcIso: '',
    lastClockInPcDisplay: '',
    lastClockOutPcIso: '',
    lastClockOutPcDisplay: '',
    lastPcTimezone: getPcClockSnapshot().timezone,
    lastLocationLabel: '',
    lastLocationLat: 0,
    lastLocationLng: 0,
    lastLocationAccuracyM: 0,
    hasLastLocation: false,
    nameConfirmed: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void recordAdminActivity({
      adminUid,
      action: 'Created Staff Account',
      category: 'account',
      targetEmployeeUid: newAuthUid,
      targetLabel: `${cleanName} (@${username})`,
      details: `Provisioned non-Gmail staff login @${username} (${cleanCode} · ${cleanDept}).`,
    });
    return {
      username,
      displayName: cleanName,
      employeeCode: cleanCode,
      employeeUid: newAuthUid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staff_accounts/${username}`);
  }
}

export function formatLastFirstName(lastName: string, firstName: string): string {
  const cleanLast = lastName.trim().replace(/[,\s]+$/g, '');
  const cleanFirst = firstName.trim().replace(/^[,\s]+/g, '');
  if (!cleanLast || !cleanFirst) return '';
  return clampString(`${cleanLast}, ${cleanFirst}`, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, '');
}

type BatchMutation =
  | { type: 'set'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'update'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'delete'; ref: DocumentReference };

async function commitMutationsInChunks(mutations: BatchMutation[]): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < mutations.length; i += CHUNK_SIZE) {
    const slice = mutations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of slice) {
      if (op.type === 'set') batch.set(op.ref, op.data);
      else if (op.type === 'update') batch.update(op.ref, op.data);
      else batch.delete(op.ref);
    }
    await batch.commit();
  }
}

export async function adminResetStaffPassword(
  adminUid: string,
  payload: {
    username: string;
    newPassword: string;
    resetRequestId?: string;
    adminNote?: string;
  }
): Promise<{
  username: string;
  displayName: string;
  employeeCode: string;
}> {
  const username = normalizeStaffUsername(payload.username);
  if (
    payload.newPassword.length < BLUEPRINT_LIMITS.PASSWORD_MIN ||
    payload.newPassword.length > BLUEPRINT_LIMITS.PASSWORD_MAX
  ) {
    throw new Error(`New password must be at least ${BLUEPRINT_LIMITS.PASSWORD_MIN} characters long.`);
  }

  const accRef = doc(db, 'staff_accounts', username);
  const accSnap = await getDoc(accRef);
  if (!accSnap.exists()) {
    throw new Error(`Staff account "${username}" was not found.`);
  }
  const account = accSnap.data() as StaffAccountRecord;
  const provisioned = await provisionStaffAuthSlot(
    username,
    (account.authVersion || 1) + 1,
    payload.newPassword
  );
  const nextVersion = provisioned.authVersion;
  const nextAuthEmail = provisioned.authEmail;
  const nextAuthUid = provisioned.authUid;

  try {
    const [
      logsSnap,
      statusesSnap,
      payslipsSnap,
      overtimeSnap,
      correctionsSnap,
      pendingReqsSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'time_logs'), where('employeeUid', '==', account.employeeUid))),
      getDocs(
        query(collection(db, 'attendance_statuses'), where('employeeUid', '==', account.employeeUid))
      ),
      getDocs(query(collection(db, 'payslips'), where('employeeUid', '==', account.employeeUid))),
      getDocs(
        query(collection(db, 'overtime_requests'), where('employeeUid', '==', account.employeeUid))
      ),
      getDocs(
        query(
          collection(db, 'time_correction_requests'),
          where('employeeUid', '==', account.employeeUid)
        )
      ),
      getDocs(
        query(
          collection(db, 'password_reset_requests'),
          where('username', '==', username),
          where('status', '==', 'pending')
        )
      ),
    ]);

    const mutations: BatchMutation[] = [
      {
        type: 'update',
        ref: doc(db, 'staff_login_lookup', username),
        data: {
          authEmail: nextAuthEmail,
          status: 'active',
          updatedAt: serverTimestamp(),
        },
      },
      {
        type: 'update',
        ref: accRef,
        data: {
          authEmail: nextAuthEmail,
          authVersion: nextVersion,
          authUid: nextAuthUid,
          status: 'active',
          updatedAt: serverTimestamp(),
        },
      },
      {
        type: 'set',
        ref: doc(db, 'auth_links', nextAuthUid),
        data: {
          authUid: nextAuthUid,
          employeeUid: account.employeeUid,
          username,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      },
      {
        type: 'update',
        ref: doc(db, 'employees', account.employeeUid),
        data: {
          authUid: nextAuthUid,
          email: nextAuthEmail,
          updatedAt: serverTimestamp(),
        },
      },
    ];

    if (account.authUid && account.authUid !== nextAuthUid) {
      mutations.push({
        type: 'delete',
        ref: doc(db, 'auth_links', account.authUid),
      });
    }

    for (const d of logsSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of statusesSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of payslipsSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of overtimeSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of correctionsSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextAuthUid, updatedAt: serverTimestamp() },
      });
    }

    const noteText = clampString(
      payload.adminNote || 'Password reset by Admin and ready to share with employee.',
      BLUEPRINT_LIMITS.NOTES_MAX,
      'Password reset by Admin.'
    );
    const resolvedReqIds = new Set<string>();
    for (const reqDoc of pendingReqsSnap.docs) {
      resolvedReqIds.add(reqDoc.id);
      mutations.push({
        type: 'update',
        ref: reqDoc.ref,
        data: {
          status: 'resolved',
          adminNote: noteText,
          resolvedBy: adminUid,
          updatedAt: serverTimestamp(),
        },
      });
    }
    if (payload.resetRequestId && !resolvedReqIds.has(payload.resetRequestId)) {
      mutations.push({
        type: 'update',
        ref: doc(db, 'password_reset_requests', payload.resetRequestId),
        data: {
          status: 'resolved',
          adminNote: noteText,
          resolvedBy: adminUid,
          updatedAt: serverTimestamp(),
        },
      });
    }

    await commitMutationsInChunks(mutations);
    void recordAdminActivity({
      adminUid,
      action: 'Reset Staff Password',
      category: 'account',
      targetEmployeeUid: account.employeeUid,
      targetLabel: `${account.displayName} (@${username})`,
      details: `Issued new password credential (v${nextVersion}) for @${username}.`,
    });
    return {
      username,
      displayName: account.displayName,
      employeeCode: account.employeeCode,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staff_accounts/${username}`);
  }
}

export async function adminSetStaffAccountStatus(
  username: string,
  nextStatus: StaffAccountStatus
): Promise<void> {
  const cleanUsername = normalizeStaffUsername(username);
  const accRef = doc(db, 'staff_accounts', cleanUsername);
  const accSnap = await getDoc(accRef);
  if (!accSnap.exists()) {
    throw new Error(`Staff account "${cleanUsername}" not found.`);
  }
  const account = accSnap.data() as StaffAccountRecord;
  const nextDocAuthUid = nextStatus === 'active' ? account.authUid : 'DISABLED';

  try {
    const [logsSnap, statusesSnap, payslipsSnap, overtimeSnap, correctionsSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'time_logs'), where('employeeUid', '==', account.employeeUid))),
        getDocs(
          query(
            collection(db, 'attendance_statuses'),
            where('employeeUid', '==', account.employeeUid)
          )
        ),
        getDocs(query(collection(db, 'payslips'), where('employeeUid', '==', account.employeeUid))),
        getDocs(
          query(collection(db, 'overtime_requests'), where('employeeUid', '==', account.employeeUid))
        ),
        getDocs(
          query(
            collection(db, 'time_correction_requests'),
            where('employeeUid', '==', account.employeeUid)
          )
        ),
      ]);

    const mutations: BatchMutation[] = [
      {
        type: 'update',
        ref: doc(db, 'staff_login_lookup', cleanUsername),
        data: { status: nextStatus, updatedAt: serverTimestamp() },
      },
      {
        type: 'update',
        ref: accRef,
        data: { status: nextStatus, updatedAt: serverTimestamp() },
      },
      {
        type: 'update',
        ref: doc(db, 'auth_links', account.authUid),
        data: { status: nextStatus, updatedAt: serverTimestamp() },
      },
      {
        type: 'update',
        ref: doc(db, 'employees', account.employeeUid),
        data: { authUid: nextDocAuthUid, updatedAt: serverTimestamp() },
      },
    ];

    for (const d of logsSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextDocAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of statusesSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextDocAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of payslipsSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextDocAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of overtimeSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextDocAuthUid, updatedAt: serverTimestamp() },
      });
    }
    for (const d of correctionsSnap.docs) {
      mutations.push({
        type: 'update',
        ref: d.ref,
        data: { authUid: nextDocAuthUid, updatedAt: serverTimestamp() },
      });
    }

    await commitMutationsInChunks(mutations);
    void recordAdminActivity({
      action: nextStatus === 'active' ? 'Enabled Staff Account' : 'Disabled Staff Account',
      category: 'account',
      targetEmployeeUid: account.employeeUid,
      targetLabel: `${account.displayName} (@${cleanUsername})`,
      details: `Set staff account @${cleanUsername} status to ${nextStatus}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `staff_accounts/${cleanUsername}`);
  }
}

export async function adminDismissPasswordResetRequest(
  adminUid: string,
  requestId: string,
  adminNote = 'Dismissed by Admin'
): Promise<void> {
  const path = `password_reset_requests/${requestId}`;
  try {
    await updateDoc(doc(db, 'password_reset_requests', requestId), {
      status: 'dismissed',
      adminNote: clampString(adminNote, BLUEPRINT_LIMITS.NOTES_MAX, 'Dismissed by Admin'),
      resolvedBy: adminUid,
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      adminUid,
      action: 'Dismissed Password Reset',
      category: 'account',
      targetLabel: requestId,
      details: `Dismissed password reset request (${adminNote}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteStaffAccount(account: StaffAccountRecord): Promise<void> {
  const cleanUsername = normalizeStaffUsername(account.username);
  try {
    const [
      logsSnap,
      statusesSnap,
      payslipsSnap,
      overtimeSnap,
      correctionsSnap,
      activitySnap,
      resetSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'time_logs'), where('employeeUid', '==', account.employeeUid))),
      getDocs(
        query(collection(db, 'attendance_statuses'), where('employeeUid', '==', account.employeeUid))
      ),
      getDocs(query(collection(db, 'payslips'), where('employeeUid', '==', account.employeeUid))),
      getDocs(
        query(collection(db, 'overtime_requests'), where('employeeUid', '==', account.employeeUid))
      ),
      getDocs(
        query(
          collection(db, 'time_correction_requests'),
          where('employeeUid', '==', account.employeeUid)
        )
      ),
      getDocs(
        query(collection(db, 'activity_logs'), where('targetEmployeeUid', '==', account.employeeUid))
      ),
      getDocs(
        query(collection(db, 'password_reset_requests'), where('username', '==', cleanUsername))
      ),
    ]);

    const refsToDelete: DocumentReference[] = [
      ...logsSnap.docs.map((d) => d.ref),
      ...statusesSnap.docs.map((d) => d.ref),
      ...payslipsSnap.docs.map((d) => d.ref),
      ...overtimeSnap.docs.map((d) => d.ref),
      ...correctionsSnap.docs.map((d) => d.ref),
      ...activitySnap.docs.map((d) => d.ref),
      ...resetSnap.docs.map((d) => d.ref),
      doc(db, 'employees', account.employeeUid),
      doc(db, 'staff_login_lookup', cleanUsername),
      doc(db, 'staff_accounts', cleanUsername),
    ];

    if (account.authUid && account.authUid !== 'DISABLED') {
      refsToDelete.push(doc(db, 'auth_links', account.authUid));
    }

    await commitDeletesInChunks(refsToDelete);
    void recordAdminActivity({
      action: 'Deleted Staff Account',
      category: 'account',
      targetEmployeeUid: '',
      targetLabel: `${account.displayName} (@${cleanUsername})`,
      details: `Deleted Admin-issued staff account @${cleanUsername} (${account.employeeCode}) and related records.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `staff_accounts/${cleanUsername}`);
  }
}

// --- Overtime Requests (Admin-Only Approval) ---

export function computeOvertimeMinutesBetween(startTime: string, endTime: string): number {
  if (
    !BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(startTime.trim()) ||
    !BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(endTime.trim())
  ) {
    return 0;
  }
  const [sh, sm] = startTime.trim().split(':').map(Number);
  const [eh, em] = endTime.trim().split(':').map(Number);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) {
    diff += 24 * 60;
  }
  return Math.min(BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX, Math.max(0, diff));
}

export async function employeeSubmitOvertimeRequest(
  employee: EmployeeRecord,
  payload: {
    dateKey: string;
    startTime: string;
    endTime: string;
    reason: string;
  }
): Promise<void> {
  const dateKey = payload.dateKey.trim();
  if (!BLUEPRINT_LIMITS.DATE_KEY_PATTERN.test(dateKey)) {
    throw new Error('Please choose a valid overtime date (YYYY-MM-DD).');
  }
  const startTime = normalizeShiftStart(payload.startTime, '');
  const endTime = normalizeShiftStart(payload.endTime, '');
  if (!startTime || !endTime) {
    throw new Error('Please enter valid Start and End times.');
  }
  const requestedMinutes = computeOvertimeMinutesBetween(startTime, endTime);
  if (requestedMinutes < 1 || requestedMinutes > BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX) {
    throw new Error('Overtime duration must be between 1 minute and 12 hours (720 minutes).');
  }
  const reason = clampString(payload.reason, BLUEPRINT_LIMITS.NOTES_MAX, '');
  if (!reason) {
    throw new Error('Please provide a reason or task summary for your overtime request.');
  }

  const requestId = generateSafeId('ot');
  const path = `overtime_requests/${requestId}`;
  const currentUser = auth.currentUser;
  const resolvedEmail =
    currentUser?.emailVerified && currentUser.email
      ? currentUser.email
      : clampString(employee.email, BLUEPRINT_LIMITS.EMAIL_MAX, 'employee@office.local');

  try {
    await setDoc(doc(db, 'overtime_requests', requestId), {
      employeeUid: employee.uid,
      employeeName: clampString(employee.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
      employeeEmail: resolvedEmail,
      employeeCode: clampString(employee.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
      department: clampString(employee.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'General Staff'),
      dateKey,
      startTime,
      endTime,
      requestedMinutes,
      approvedMinutes: 0,
      reason,
      status: 'pending',
      approverUid: '',
      approverName: '',
      approverEmail: '',
      adminNote: '',
      decidedAtIso: '',
      ...(employee.authUid ? { authUid: employee.authUid } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordEmployeeActivity(employee, {
      action: 'Submitted Overtime Request',
      category: 'overtime',
      details: `${dateKey} (${startTime}–${endTime}, ${requestedMinutes}m): ${reason}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function employeeCancelOvertimeRequest(
  requestId: string,
  employee?: EmployeeRecord,
  summary?: string
): Promise<void> {
  const path = `overtime_requests/${requestId}`;
  try {
    await deleteDoc(doc(db, 'overtime_requests', requestId));
    if (employee) {
      void recordEmployeeActivity(employee, {
        action: 'Cancelled Overtime Request',
        category: 'overtime',
        details: summary || `Cancelled pending overtime request (${requestId}).`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminCreateApprovedOvertime(
  adminUid: string,
  adminEmail: string,
  adminName: string,
  employee: EmployeeRecord,
  payload: {
    dateKey: string;
    startTime: string;
    endTime: string;
    approvedMinutes: number;
    reason: string;
    adminNote?: string;
  }
): Promise<void> {
  const dateKey = payload.dateKey.trim();
  if (!BLUEPRINT_LIMITS.DATE_KEY_PATTERN.test(dateKey)) {
    throw new Error('Please select a valid date (YYYY-MM-DD).');
  }
  const startTime = normalizeShiftStart(payload.startTime, '17:00');
  const endTime = normalizeShiftStart(payload.endTime, '19:00');
  const computed = computeOvertimeMinutesBetween(startTime, endTime);
  const safeApprovedMinutes = Math.min(
    BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX,
    Math.max(1, Math.round(payload.approvedMinutes || computed || 60))
  );
  const reason = clampString(payload.reason, BLUEPRINT_LIMITS.NOTES_MAX, 'Admin-authorized overtime');
  const requestId = generateSafeId('ot');
  const path = `overtime_requests/${requestId}`;
  const resolvedAdminEmail = clampString(
    (auth.currentUser?.email || adminEmail).toLowerCase(),
    BLUEPRINT_LIMITS.EMAIL_MAX,
    ''
  );

  try {
    await setDoc(doc(db, 'overtime_requests', requestId), {
      employeeUid: employee.uid,
      employeeName: clampString(employee.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
      employeeEmail: clampString(employee.email, BLUEPRINT_LIMITS.EMAIL_MAX, 'employee@office.local'),
      employeeCode: clampString(employee.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
      department: clampString(employee.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'General Staff'),
      dateKey,
      startTime,
      endTime,
      requestedMinutes: safeApprovedMinutes,
      approvedMinutes: safeApprovedMinutes,
      reason,
      status: 'approved',
      approverUid: adminUid,
      approverName: clampString(adminName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Administrator'),
      approverEmail: resolvedAdminEmail,
      adminNote: clampString(
        payload.adminNote || 'Approved directly by Admin',
        BLUEPRINT_LIMITS.NOTES_MAX,
        'Approved by Admin'
      ),
      decidedAtIso: new Date().toISOString().slice(0, BLUEPRINT_LIMITS.PC_ISO_MAX),
      ...(employee.authUid ? { authUid: employee.authUid } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      adminUid,
      action: 'Logged Approved Overtime',
      category: 'overtime',
      targetEmployeeUid: employee.uid,
      targetLabel: `${employee.displayName} (${employee.employeeCode})`,
      details: `${dateKey} (${startTime}–${endTime}, ${safeApprovedMinutes}m approved): ${reason}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adminDecideOvertimeRequest(
  adminUid: string,
  adminEmail: string,
  adminName: string,
  request: OvertimeRequestRecord,
  decision: 'approved' | 'rejected',
  payload: {
    approvedMinutes?: number;
    adminNote?: string;
  }
): Promise<void> {
  const safeApprovedMinutes =
    decision === 'approved'
      ? Math.min(
          BLUEPRINT_LIMITS.OVERTIME_MINUTES_MAX,
          Math.max(1, Math.round(payload.approvedMinutes ?? request.requestedMinutes))
        )
      : 0;
  const resolvedAdminEmail = clampString(
    (auth.currentUser?.email || adminEmail).toLowerCase(),
    BLUEPRINT_LIMITS.EMAIL_MAX,
    ''
  );

  const path = `overtime_requests/${request.id}`;
  try {
    await updateDoc(doc(db, 'overtime_requests', request.id), {
      status: decision,
      approvedMinutes: safeApprovedMinutes,
      approverUid: adminUid,
      approverName: clampString(adminName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Administrator'),
      approverEmail: resolvedAdminEmail,
      adminNote: clampString(
        payload.adminNote || (decision === 'approved' ? 'Approved by Admin' : 'Rejected by Admin'),
        BLUEPRINT_LIMITS.NOTES_MAX,
        ''
      ),
      decidedAtIso: new Date().toISOString().slice(0, BLUEPRINT_LIMITS.PC_ISO_MAX),
      updatedAt: serverTimestamp(),
    });
    void recordAdminActivity({
      adminUid,
      action: decision === 'approved' ? 'Approved Overtime' : 'Rejected Overtime',
      category: 'overtime',
      targetEmployeeUid: request.employeeUid,
      targetLabel: `${request.employeeName} (${request.employeeCode})`,
      details: `${request.dateKey} (${request.startTime}–${request.endTime}) → ${decision.toUpperCase()}${decision === 'approved' ? ` (${safeApprovedMinutes}m)` : ''}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteOvertimeRequest(
  requestId: string,
  req?: OvertimeRequestRecord
): Promise<void> {
  const path = `overtime_requests/${requestId}`;
  try {
    await deleteDoc(doc(db, 'overtime_requests', requestId));
    void recordAdminActivity({
      action: 'Deleted Overtime Request',
      category: 'overtime',
      targetEmployeeUid: req?.employeeUid || '',
      targetLabel: req ? `${req.employeeName} (${req.employeeCode})` : requestId,
      details: req
        ? `Removed overtime record for ${req.dateKey} (${req.startTime}–${req.endTime}).`
        : `Removed overtime request ${requestId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Time Entry & Time Correction Requests (Admin-Only Approval) ---

export async function employeeSubmitTimeCorrectionRequest(
  employee: EmployeeRecord,
  payload: {
    requestType: TimeCorrectionType;
    targetLogId?: string;
    dateKey: string;
    originalTimeInDisplay?: string;
    originalTimeOutDisplay?: string;
    requestedTimeIn: string;
    requestedTimeOut: string;
    reason: string;
  }
): Promise<void> {
  const dateKey = payload.dateKey.trim();
  if (!BLUEPRINT_LIMITS.DATE_KEY_PATTERN.test(dateKey)) {
    throw new Error('Please choose a valid shift date (YYYY-MM-DD).');
  }
  const requestedTimeIn = normalizeShiftStart(payload.requestedTimeIn, '');
  const requestedTimeOut = normalizeShiftStart(payload.requestedTimeOut, '');
  if (!requestedTimeIn || !requestedTimeOut) {
    throw new Error('Please enter valid Requested Time In and Time Out.');
  }
  const requestedMinutes = computeMinutesBetween24h(
    requestedTimeIn,
    requestedTimeOut,
    BLUEPRINT_LIMITS.TIME_CORRECTION_MINUTES_MAX
  );
  if (
    requestedMinutes < 1 ||
    requestedMinutes > BLUEPRINT_LIMITS.TIME_CORRECTION_MINUTES_MAX
  ) {
    throw new Error('Shift duration must be between 1 minute and 24 hours (1440 minutes).');
  }
  const targetLogId =
    payload.requestType === 'correction' ? clampString(payload.targetLogId || '', 128, '') : '';
  if (payload.requestType === 'correction' && !targetLogId) {
    throw new Error('Please select the time log entry you want to correct.');
  }
  const reason = clampString(payload.reason, BLUEPRINT_LIMITS.NOTES_MAX, '');
  if (!reason) {
    throw new Error('Please provide a reason for your time entry or correction request.');
  }

  const currentUser = auth.currentUser;
  const resolvedEmail =
    currentUser?.emailVerified && currentUser.email
      ? currentUser.email
      : clampString(employee.email, BLUEPRINT_LIMITS.EMAIL_MAX, 'employee@office.local');

  const requestId = generateSafeId('tcr');
  const path = `time_correction_requests/${requestId}`;
  try {
    await setDoc(doc(db, 'time_correction_requests', requestId), {
      employeeUid: employee.uid,
      employeeName: clampString(employee.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
      employeeEmail: resolvedEmail,
      employeeCode: clampString(employee.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
      department: clampString(employee.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'General Staff'),
      requestType: payload.requestType,
      targetLogId,
      dateKey,
      originalTimeInDisplay: clampString(
        payload.originalTimeInDisplay || '',
        BLUEPRINT_LIMITS.PC_DISPLAY_MAX,
        ''
      ),
      originalTimeOutDisplay: clampString(
        payload.originalTimeOutDisplay || '',
        BLUEPRINT_LIMITS.PC_DISPLAY_MAX,
        ''
      ),
      requestedTimeIn,
      requestedTimeOut,
      approvedTimeIn: '',
      approvedTimeOut: '',
      requestedMinutes,
      approvedMinutes: 0,
      reason,
      status: 'pending',
      approverUid: '',
      approverName: '',
      approverEmail: '',
      adminNote: '',
      decidedAtIso: '',
      appliedLogId: '',
      ...(employee.authUid ? { authUid: employee.authUid } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordEmployeeActivity(employee, {
      action:
        payload.requestType === 'new_entry'
          ? 'Requested Missed Time Entry'
          : 'Requested Time Correction',
      category: 'time_correction',
      details: `${dateKey} (${requestedTimeIn}–${requestedTimeOut}, ${requestedMinutes}m): ${reason}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function employeeCancelTimeCorrectionRequest(
  requestId: string,
  employee?: EmployeeRecord,
  summary?: string
): Promise<void> {
  const path = `time_correction_requests/${requestId}`;
  try {
    await deleteDoc(doc(db, 'time_correction_requests', requestId));
    if (employee) {
      void recordEmployeeActivity(employee, {
        action: 'Cancelled Time Correction Request',
        category: 'time_correction',
        details: summary || `Cancelled pending time correction request (${requestId}).`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminDecideTimeCorrectionRequest(
  adminUid: string,
  adminEmail: string,
  adminName: string,
  request: TimeCorrectionRequestRecord,
  decision: 'approved' | 'rejected',
  officeSettings: OfficeSettingsRecord,
  payload: {
    approvedTimeIn?: string;
    approvedTimeOut?: string;
    punctuality?: 'on_time' | 'late';
    adminNote?: string;
  },
  targetEmployee?: EmployeeRecord
): Promise<void> {
  const resolvedAdminEmail = clampString(
    (auth.currentUser?.email || adminEmail).toLowerCase(),
    BLUEPRINT_LIMITS.EMAIL_MAX,
    ''
  );
  const resolvedAdminName = clampString(
    adminName,
    BLUEPRINT_LIMITS.DISPLAY_NAME_MAX,
    'Administrator'
  );
  const decidedAtIso = new Date().toISOString().slice(0, BLUEPRINT_LIMITS.PC_ISO_MAX);

  const finalIn = normalizeShiftStart(
    payload.approvedTimeIn || request.requestedTimeIn,
    request.requestedTimeIn
  );
  const finalOut = normalizeShiftStart(
    payload.approvedTimeOut || request.requestedTimeOut,
    request.requestedTimeOut
  );

  const batch = writeBatch(db);
  const reqRef = doc(db, 'time_correction_requests', request.id);
  let appliedLogId = request.appliedLogId || '';
  let finalMinutes = 0;

  if (decision === 'approved') {
    finalMinutes = Math.max(
      1,
      computeMinutesBetween24h(finalIn, finalOut, BLUEPRINT_LIMITS.TIME_CORRECTION_MINUTES_MAX)
    );
    const displayIn = format24hToPcDisplay(finalIn);
    const displayOut = format24hToPcDisplay(finalOut);
    const inMs = buildEpochMsForDateAnd24h(request.dateKey, finalIn);
    const rawOutMs = buildEpochMsForDateAnd24h(request.dateKey, finalOut);
    const outMs = rawOutMs >= inMs ? rawOutMs : inMs + finalMinutes * 60000;
    const shiftStart = targetEmployee?.shiftStart || officeSettings.defaultShiftStart || '09:00';
    const finalPunctuality =
      payload.punctuality ||
      computePunctualityFrom24h(finalIn, shiftStart, officeSettings.graceMinutes);
    const pc = getPcClockSnapshot();

    const candidateLogId =
      request.requestType === 'correction' && request.targetLogId
        ? request.targetLogId
        : request.appliedLogId || '';

    let existingLogSnap = null;
    if (candidateLogId) {
      existingLogSnap = await getDoc(doc(db, 'time_logs', candidateLogId));
    }

    if (existingLogSnap && existingLogSnap.exists()) {
      appliedLogId = candidateLogId;
      const existingData = existingLogSnap.data() as TimeLogRecord;
      const updatedNotes = clampString(
        existingData.notes
          ? `${existingData.notes} (Time corrected by Admin)`
          : `Time corrected by Admin: ${request.reason}`,
        BLUEPRINT_LIMITS.NOTES_MAX,
        'Time corrected by Admin'
      );
      batch.update(doc(db, 'time_logs', candidateLogId), {
        pcDateKey: request.dateKey,
        pcTimeInIso: clampString(`${request.dateKey}T${finalIn}:00`, BLUEPRINT_LIMITS.PC_ISO_MAX),
        pcTimeInDisplay: displayIn,
        pcTimeInMs: inMs,
        pcTimeOutIso: clampString(`${request.dateKey}T${finalOut}:00`, BLUEPRINT_LIMITS.PC_ISO_MAX),
        pcTimeOutDisplay: displayOut,
        pcTimeOutMs: outMs,
        durationMinutes: finalMinutes,
        status: 'clocked_out',
        punctuality: finalPunctuality,
        notes: updatedNotes,
        updatedAt: serverTimestamp(),
      });

      if (targetEmployee && targetEmployee.activeLogId === candidateLogId) {
        batch.update(doc(db, 'employees', request.employeeUid), {
          currentStatus: 'clocked_out',
          activeLogId: '',
          lastClockOutPcIso: clampString(
            `${request.dateKey}T${finalOut}:00`,
            BLUEPRINT_LIMITS.PC_ISO_MAX
          ),
          lastClockOutPcDisplay: displayOut,
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      const newLogId = generateSafeId('log');
      appliedLogId = newLogId;
      batch.set(doc(db, 'time_logs', newLogId), {
        employeeUid: request.employeeUid,
        employeeName: request.employeeName,
        employeeEmail: request.employeeEmail,
        employeeCode: request.employeeCode,
        department: request.department,
        status: 'clocked_out',
        punctuality: finalPunctuality,
        pcDateKey: request.dateKey,
        pcTimezone: targetEmployee?.lastPcTimezone || pc.timezone,
        pcTimeInIso: clampString(`${request.dateKey}T${finalIn}:00`, BLUEPRINT_LIMITS.PC_ISO_MAX),
        pcTimeInDisplay: displayIn,
        pcTimeInMs: inMs,
        pcTimeOutIso: clampString(`${request.dateKey}T${finalOut}:00`, BLUEPRINT_LIMITS.PC_ISO_MAX),
        pcTimeOutDisplay: displayOut,
        pcTimeOutMs: outMs,
        durationMinutes: finalMinutes,
        notes: clampString(
          `Approved time entry: ${request.reason}`,
          BLUEPRINT_LIMITS.NOTES_MAX,
          'Approved time entry'
        ),
        locationInLabel: '',
        locationInLat: 0,
        locationInLng: 0,
        locationInAccuracyM: 0,
        hasLocationIn: false,
        locationOutLabel: '',
        locationOutLat: 0,
        locationOutLng: 0,
        locationOutAccuracyM: 0,
        hasLocationOut: false,
        ...(request.authUid ? { authUid: request.authUid } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(reqRef, {
      status: 'approved',
      approvedTimeIn: finalIn,
      approvedTimeOut: finalOut,
      approvedMinutes: finalMinutes,
      approverUid: adminUid,
      approverName: resolvedAdminName,
      approverEmail: resolvedAdminEmail,
      adminNote: clampString(
        payload.adminNote || 'Approved & applied to Time Logs by Admin',
        BLUEPRINT_LIMITS.NOTES_MAX,
        'Approved by Admin'
      ),
      decidedAtIso,
      appliedLogId,
      updatedAt: serverTimestamp(),
    });

    queueActivityLogInBatch(batch, {
      actorUid: adminUid,
      actorName: resolvedAdminName,
      actorEmail: resolvedAdminEmail,
      actorRole: 'admin',
      action:
        request.requestType === 'new_entry'
          ? 'Approved Missed Time Entry'
          : 'Approved Time Correction',
      category: 'time_correction',
      targetEmployeeUid: request.employeeUid,
      targetLabel: `${request.employeeName} (${request.employeeCode})`,
      details: `Approved ${request.dateKey} (${finalIn}–${finalOut}, ${finalMinutes}m) and synced to Time Logs.`,
    });
  } else {
    batch.update(reqRef, {
      status: 'rejected',
      approvedTimeIn: '',
      approvedTimeOut: '',
      approvedMinutes: 0,
      approverUid: adminUid,
      approverName: resolvedAdminName,
      approverEmail: resolvedAdminEmail,
      adminNote: clampString(
        payload.adminNote || 'Rejected by Admin',
        BLUEPRINT_LIMITS.NOTES_MAX,
        'Rejected by Admin'
      ),
      decidedAtIso,
      appliedLogId: request.appliedLogId || '',
      updatedAt: serverTimestamp(),
    });

    queueActivityLogInBatch(batch, {
      actorUid: adminUid,
      actorName: resolvedAdminName,
      actorEmail: resolvedAdminEmail,
      actorRole: 'admin',
      action:
        request.requestType === 'new_entry'
          ? 'Rejected Missed Time Entry'
          : 'Rejected Time Correction',
      category: 'time_correction',
      targetEmployeeUid: request.employeeUid,
      targetLabel: `${request.employeeName} (${request.employeeCode})`,
      details: `Rejected ${request.dateKey} (${request.requestedTimeIn}–${request.requestedTimeOut}): ${payload.adminNote || 'Rejected by Admin'}.`,
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `time_correction_requests/${request.id}`);
  }
}

export async function adminDeleteTimeCorrectionRequest(
  req: TimeCorrectionRequestRecord
): Promise<void> {
  const path = `time_correction_requests/${req.id}`;
  try {
    await deleteDoc(doc(db, 'time_correction_requests', req.id));
    void recordAdminActivity({
      action: 'Deleted Time Correction Request',
      category: 'time_correction',
      targetEmployeeUid: req.employeeUid,
      targetLabel: `${req.employeeName} (${req.employeeCode})`,
      details: `Deleted ${req.requestType === 'new_entry' ? 'missed time entry' : 'time correction'} request for ${req.dateKey}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function exportActivityLogsToCsv(
  logs: ActivityLogRecord[],
  filenamePrefix = 'MyShift_GHS_Activity_Logs'
): void {
  const headers = [
    'Date (PC)',
    'Time (PC)',
    'Actor Role',
    'Actor Name',
    'Actor Email',
    'Category',
    'Action',
    'Target',
    'Details',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = logs.map((item) =>
    [
      item.pcDateKey,
      item.pcTimeDisplay,
      item.actorRole === 'admin' ? 'Admin' : 'Employee',
      item.actorName,
      item.actorEmail,
      item.category,
      item.action,
      item.targetLabel,
      item.details,
    ]
      .map(escapeCsv)
      .join(',')
  );

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${filenamePrefix}_${getPcClockSnapshot().dateKey}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function sortStaffAccounts(items: StaffAccountRecord[]): StaffAccountRecord[] {
  return [...items].sort((a, b) => {
    const aMs = a.createdAt?.toMillis?.() || a.updatedAt?.toMillis?.() || 0;
    const bMs = b.createdAt?.toMillis?.() || b.updatedAt?.toMillis?.() || 0;
    if (bMs !== aMs) return bMs - aMs;
    return (a.username || '').localeCompare(b.username || '');
  });
}

export function sortEmployees(items: EmployeeRecord[]): EmployeeRecord[] {
  return [...items].sort((a, b) =>
    (a.displayName || '').localeCompare(b.displayName || '', undefined, { sensitivity: 'base' })
  );
}

export function sortEmployeeInvites(items: EmployeeInviteRecord[]): EmployeeInviteRecord[] {
  return [...items].sort((a, b) => {
    const aMs = a.createdAt?.toMillis?.() || a.updatedAt?.toMillis?.() || 0;
    const bMs = b.createdAt?.toMillis?.() || b.updatedAt?.toMillis?.() || 0;
    if (bMs !== aMs) return bMs - aMs;
    return (a.displayName || '').localeCompare(b.displayName || '');
  });
}

export interface SyncedAdminAccountsResult {
  staffAccounts: StaffAccountRecord[];
  employees: EmployeeRecord[];
  invites: EmployeeInviteRecord[];
  passwordResetRequests: PasswordResetRequestRecord[];
  repairedCount: number;
}

export async function adminSyncAccountsFromServer(): Promise<SyncedAdminAccountsResult> {
  try {
    const [staffSnap, empSnap, inviteSnap, resetSnap] = await Promise.all([
      getDocsFromServer(collection(db, 'staff_accounts')),
      getDocsFromServer(collection(db, 'employees')),
      getDocsFromServer(query(collection(db, 'employee_invites'), limit(200))),
      getDocsFromServer(query(collection(db, 'password_reset_requests'), limit(100))),
    ]);

    const staffAccounts = sortStaffAccounts(
      staffSnap.docs.map((d) => d.data() as StaffAccountRecord)
    );
    let employees = empSnap.docs.map((d) => d.data() as EmployeeRecord);
    const empByUid = new Map(employees.map((e) => [e.uid, e]));

    // Reconcile any staff_accounts created by another admin that may be missing an employee roster profile
    const repairMutations: BatchMutation[] = [];
    for (const acc of staffAccounts) {
      if (!empByUid.has(acc.employeeUid)) {
        repairMutations.push({
          type: 'set',
          ref: doc(db, 'employees', acc.employeeUid),
          data: {
            uid: acc.employeeUid,
            authUid: acc.status === 'active' ? acc.authUid : 'DISABLED',
            username: acc.username,
            accountType: 'staff',
            displayName: clampString(acc.displayName, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX, 'Employee'),
            email: clampString(acc.authEmail, BLUEPRINT_LIMITS.EMAIL_MAX, 'staff@myshift-ghs.local'),
            employeeCode: clampString(acc.employeeCode, BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX, 'EMP'),
            department: clampString(acc.department, BLUEPRINT_LIMITS.DEPARTMENT_MAX, 'Operations'),
            jobTitle: clampString(acc.jobTitle, BLUEPRINT_LIMITS.JOB_TITLE_MAX, 'Staff Member'),
            shiftStart: normalizeShiftStart(acc.shiftStart, '09:00'),
            currentStatus: 'clocked_out',
            activeLogId: '',
            lastClockInPcIso: '',
            lastClockInPcDisplay: '',
            lastClockOutPcIso: '',
            lastClockOutPcDisplay: '',
            lastPcTimezone: getPcClockSnapshot().timezone,
            lastLocationLabel: '',
            lastLocationLat: 0,
            lastLocationLng: 0,
            lastLocationAccuracyM: 0,
            hasLastLocation: false,
            nameConfirmed: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    if (repairMutations.length > 0) {
      await commitMutationsInChunks(repairMutations);
      const refreshedEmpSnap = await getDocsFromServer(collection(db, 'employees'));
      employees = refreshedEmpSnap.docs.map((d) => d.data() as EmployeeRecord);
    }

    const invites = sortEmployeeInvites(
      inviteSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<EmployeeInviteRecord, 'id'>),
      }))
    );

    const passwordResetRequests = resetSnap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PasswordResetRequestRecord, 'id'>),
      }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

    return {
      staffAccounts,
      employees: sortEmployees(employees),
      invites,
      passwordResetRequests,
      repairedCount: repairMutations.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'staff_accounts');
  }
}

