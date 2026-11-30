/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { Monitor } from 'lucide-react';
import { User, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { AdminPortal, AdminViewTab } from './components/AdminPortal';
import { EmployeePortal, EmployeePortalTab } from './components/EmployeePortal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignInView } from './components/SignInView';
import { TopBar } from './components/TopBar';
import {
  checkIsAdmin,
  loadOfficeSettings,
  resolveEmployeeSessionProfile,
  selfRegisterLocalStaffAccount,
  signInWithStaffCredentials,
} from './lib/attendanceService';
import { checkDesktopPcEnvironment } from './lib/deviceGuard';
import {
  DEFAULT_OFFICE_SETTINGS,
  EmployeeRecord,
  OfficeSettingsRecord,
} from './lib/blueprint';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  testConnection,
} from './lib/firebase';

function getPortalHint(): 'employee' | 'admin' | null {
  const hash = window.location.hash.replace('#', '').toLowerCase();
  if (hash === 'employee' || hash === 'myshift_ghs') return 'employee';
  if (hash === 'admin') return 'admin';
  const params = new URLSearchParams(window.location.search);
  const val = (params.get('portal') || '').toLowerCase();
  if (val === 'employee' || val === 'myshift_ghs') return 'employee';
  if (val === 'admin') return 'admin';
  return null;
}

function PortalApp() {
  const portalHint = useMemo(() => getPortalHint(), []);
  const deviceCheck = useMemo(() => checkDesktopPcEnvironment(), []);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [employee, setEmployee] = useState<EmployeeRecord | null>(null);
  const [officeSettings, setOfficeSettings] =
    useState<OfficeSettingsRecord>(DEFAULT_OFFICE_SETTINGS);

  const [initializingSession, setInitializingSession] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [employeeTab, setEmployeeTab] = useState<EmployeePortalTab>('clock');
  const [adminTab, setAdminTab] = useState<AdminViewTab>(
    portalHint === 'employee' ? 'my_clock' : 'dashboard'
  );
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  // Listen for Google Maps Platform quota exhaustion events
  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Startup Firestore connectivity check
  useEffect(() => {
    if (!deviceCheck.allowed) return;
    void testConnection();
  }, [deviceCheck.allowed]);

  // Firebase Auth listener
  useEffect(() => {
    if (!deviceCheck.allowed) {
      setAuthReady(true);
      setInitializingSession(false);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);

      if (!nextUser) {
        setIsAdmin(false);
        setEmployee(null);
        setAuthReady(true);
        setInitializingSession(false);
        return;
      }

      setInitializingSession(true);
      try {
        const [adminFlag, remoteSettings] = await Promise.all([
          checkIsAdmin(nextUser),
          loadOfficeSettings(),
        ]);
        const activeSettings = remoteSettings || DEFAULT_OFFICE_SETTINGS;
        setOfficeSettings(activeSettings);
        setIsAdmin(adminFlag);

        const profile = await resolveEmployeeSessionProfile(nextUser, activeSettings);
        setEmployee(profile);
      } catch (error) {
        setIsAdmin(false);
        setEmployee(null);
        setAuthError(
          error instanceof Error ? error.message : 'Unable to initialize your portal session.'
        );
        await signOut(auth).catch(() => {});
      } finally {
        setAuthReady(true);
        setInitializingSession(false);
      }
    });

    return () => unsubscribe();
  }, [deviceCheck.allowed]);

  // Live subscription to office settings once authenticated
  useEffect(() => {
    if (!authReady || !user || !employee) return;

    const settingsRef = doc(db, 'office_settings', 'default');
    const unsubscribe = onSnapshot(
      settingsRef,
      (snap) => {
        if (snap.exists()) {
          setOfficeSettings(snap.data() as OfficeSettingsRecord);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, 'office_settings/default');
      }
    );

    return () => unsubscribe();
  }, [authReady, user, employee]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `This domain (${window.location.hostname}) is not authorized for Google Sign-In yet. Add "${window.location.hostname}" in Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthError(
          'Your browser blocked the Google Sign-In popup. Please allow popups for this site and try again.'
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google Sign-In window was closed before completing sign-in.');
      } else {
        setAuthError(
          error instanceof Error ? error.message : 'Google sign-in was cancelled or failed.'
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleStaffSignIn = async (username: string, password: string) => {
    setAuthError(null);
    await signInWithStaffCredentials(username, password);
  };

  const handleLocalRegister = async (payload: {
    username: string;
    lastName: string;
    firstName: string;
    password: string;
    department: string;
    jobTitle: string;
  }) => {
    setAuthError(null);
    await selfRegisterLocalStaffAccount(payload);
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const quotaBanner = gmpQuotaExceeded ? (
    <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
      <span>
        Google Maps Platform quota reached. If you are the app owner, visit{' '}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-semibold text-amber-950 hover:text-amber-800"
        >
          maps developer site
        </a>{' '}
        for instructions to update your account.
      </span>
    </div>
  ) : null;

  const portalBackdrop = (
    <div className="fixed inset-0 -z-10 pointer-events-none select-none bg-slate-50 overflow-hidden">
      <img
        src="/src/assets/images/ghs_portal_backdrop_1795645632568.jpg"
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover object-center opacity-90"
      />
      <div className="absolute inset-0 bg-white/30" />
    </div>
  );

  return (
    <div className="relative min-h-screen flex flex-col">
      {portalBackdrop}
      {deviceCheck.allowed && quotaBanner}

      {!deviceCheck.allowed ? (
        <div key="device-blocked" className="flex-1 flex flex-col animate-ghs-view">
          <header className="bg-white/90 backdrop-blur-md border-b border-slate-200">
            <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
              <span className="font-heading text-base sm:text-lg lg:text-xl font-bold tracking-tight whitespace-nowrap shrink-0">
                <span className="text-[#1577C8]">GHS</span>{' '}
                <span className="text-[#4B9B23]">Healthcare Support Services</span>
              </span>
            </div>
          </header>
          <main className="flex-1 flex items-center justify-center p-6">
            <section className="max-w-md w-full bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-8 text-center space-y-4">
              <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
                <Monitor className="w-5 h-5" />
              </div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 text-balance">
                PC or Laptop Required
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {deviceCheck.reason ||
                  'This attendance link only works on an office desktop PC or laptop. Mobile phones and tablets are not permitted.'}
              </p>
              <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
                Open this web link on your workstation browser to sign in and record attendance.
              </p>
            </section>
          </main>
        </div>
      ) : !authReady || initializingSession ? (
        <div key="auth-loading" className="flex-1 flex items-center justify-center p-6 animate-ghs-view">
          <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl px-8 py-6 text-center space-y-2 shadow-xs">
            <div className="w-6 h-6 border-2 border-slate-900 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm font-medium text-slate-900">Syncing Office Portal...</p>
            <p className="text-xs text-slate-500">Connecting your session and PC clock</p>
          </div>
        </div>
      ) : !user || !employee ? (
        <div key="signin-view" className="flex-1 flex flex-col animate-ghs-view">
          <SignInView
            portalHint={portalHint}
            onGoogleSignIn={handleGoogleSignIn}
            onStaffSignIn={handleStaffSignIn}
            onLocalRegister={handleLocalRegister}
            signingIn={signingIn}
            errorMessage={authError}
          />
        </div>
      ) : (
        <div key={`portal-${isAdmin ? 'admin' : 'employee'}`} className="flex-1 flex flex-col animate-ghs-view">
          <TopBar
            navItems={
              isAdmin
                ? [
                    { id: 'dashboard', label: 'Dashboard' },
                    { id: 'live', label: 'Live' },
                    { id: 'logs', label: 'Time Logs' },
                    { id: 'corrections', label: 'Corrections' },
                    { id: 'overtime', label: 'Overtime' },
                    { id: 'activity', label: 'Activity Logs' },
                    { id: 'payslips', label: 'Payslips' },
                    { id: 'settings', label: 'Settings' },
                    { id: 'my_clock', label: 'My Clock' },
                  ]
                : [
                    { id: 'clock', label: 'Time Clock' },
                    { id: 'logs', label: 'My Logs' },
                    { id: 'corrections', label: 'Corrections' },
                    { id: 'overtime', label: 'Overtime' },
                    { id: 'activity', label: 'Activity' },
                    { id: 'payslips', label: 'My Payslips' },
                  ]
            }
            activeNavId={isAdmin ? adminTab : employeeTab}
            onSelectNav={(id) => {
              if (isAdmin) {
                setAdminTab(id as AdminViewTab);
              } else {
                setEmployeeTab(id as EmployeePortalTab);
              }
            }}
            actionLabel="Sign Out"
            onAction={handleSignOut}
          />

          <main className="flex-1">
            {isAdmin ? (
              <AdminPortal
                adminUid={user.uid}
                adminEmployee={employee}
                officeSettings={officeSettings}
                activeTab={adminTab}
                onChangeTab={setAdminTab}
              />
            ) : (
              <EmployeePortal
                initialEmployee={employee}
                officeSettings={officeSettings}
                activeTab={employeeTab}
                onChangeTab={setEmployeeTab}
              />
            )}
          </main>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PortalApp />
    </ErrorBoundary>
  );
}
