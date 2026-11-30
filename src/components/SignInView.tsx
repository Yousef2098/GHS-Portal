import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  Mail,
  MapPin,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { BLUEPRINT_LIMITS } from '@/src/lib/blueprint';
import {
  formatLastFirstName,
  normalizeStaffUsername,
  submitPasswordResetRequest,
} from '@/src/lib/attendanceService';
import { usePcClock } from '@/src/lib/pcClock';

interface SignInViewProps {
  portalHint: 'employee' | 'admin' | null;
  onGoogleSignIn: () => void;
  onStaffSignIn: (username: string, password: string) => Promise<void>;
  onLocalRegister: (payload: {
    username: string;
    lastName: string;
    firstName: string;
    password: string;
    department: string;
    jobTitle: string;
  }) => Promise<void>;
  signingIn: boolean;
  errorMessage: string | null;
}

const HR_EMAIL = 'Ghshealthcarehr@gmail.com';
const OFFICE_LOCATION = 'San Rafael, Iloilo City, Western Visayas, Philippines';

export const SignInView: React.FC<SignInViewProps> = ({
  portalHint,
  onGoogleSignIn,
  onStaffSignIn,
  onLocalRegister,
  signingIn,
  errorMessage,
}) => {
  const pcClock = usePcClock();
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'forgot' | 'register'>('signin');

  // Staff Username + Password login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [staffSubmitting, setStaffSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Create Local Account (No Gmail) state
  const [regLastName, setRegLastName] = useState('');
  const [regFirstName, setRegFirstName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regUsernameEdited, setRegUsernameEdited] = useState(false);
  const [regDepartment, setRegDepartment] = useState('General Staff');
  const [regJobTitle, setRegJobTitle] = useState('RN Case Coordinator');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirmPassword, setShowRegConfirmPassword] = useState(false);
  const [regSubmitting, setRegSubmitting] = useState(false);

  // Forgot Password Request state
  const [resetUsername, setResetUsername] = useState('');
  const [resetName, setResetName] = useState('');
  const [resetNote, setResetNote] = useState('');
  const [submittingReset, setSubmittingReset] = useState(false);
  const [resetSuccessMsg, setResetSuccessMsg] = useState<string | null>(null);

  const formattedRegDisplayName = useMemo(
    () => formatLastFirstName(regLastName, regFirstName),
    [regLastName, regFirstName]
  );

  const normalizedRegUsername = useMemo(
    () => normalizeStaffUsername(regUsername),
    [regUsername]
  );

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(HR_EMAIL);
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      // Fallback handled by mailto link
    }
  };

  const handleStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setStaffSubmitting(true);
    try {
      await onStaffSignIn(username, password);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setStaffSubmitting(false);
    }
  };

  const handleOpenForgot = () => {
    setResetUsername(username);
    setResetSuccessMsg(null);
    setLocalError(null);
    setAuthMode('forgot');
  };

  const handleOpenRegister = () => {
    setLocalError(null);
    setResetSuccessMsg(null);
    setAuthMode('register');
  };

  const updateRegNameAndSuggestedUsername = (nextLast: string, nextFirst: string) => {
    setRegLastName(nextLast);
    setRegFirstName(nextFirst);
    if (!regUsernameEdited) {
      const slugLast = normalizeStaffUsername(nextLast);
      const slugFirst = normalizeStaffUsername(nextFirst);
      const suggested = [slugLast, slugFirst].filter(Boolean).join('_');
      setRegUsername(suggested.slice(0, BLUEPRINT_LIMITS.USERNAME_MAX));
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!formattedRegDisplayName) {
      setLocalError('Please enter both your Last Name and First Name.');
      return;
    }
    if (
      normalizedRegUsername.length < BLUEPRINT_LIMITS.USERNAME_MIN ||
      !BLUEPRINT_LIMITS.USERNAME_PATTERN.test(normalizedRegUsername)
    ) {
      setLocalError(
        `Username must be ${BLUEPRINT_LIMITS.USERNAME_MIN}–${BLUEPRINT_LIMITS.USERNAME_MAX} lowercase letters, numbers, _ or -.`
      );
      return;
    }
    if (regPassword.length < BLUEPRINT_LIMITS.PASSWORD_MIN) {
      setLocalError(`Password must be at least ${BLUEPRINT_LIMITS.PASSWORD_MIN} characters long.`);
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setLocalError('Passwords do not match. Please re-enter both password fields.');
      return;
    }

    setRegSubmitting(true);
    try {
      await onLocalRegister({
        username: normalizedRegUsername,
        lastName: regLastName,
        firstName: regFirstName,
        password: regPassword,
        department: regDepartment,
        jobTitle: regJobTitle,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to create local account.');
    } finally {
      setRegSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetSuccessMsg(null);
    setSubmittingReset(true);
    try {
      const res = await submitPasswordResetRequest({
        username: resetUsername,
        requesterName: resetName,
        note: resetNote,
      });
      setResetSuccessMsg(
        `Password reset request sent for "${res.username}". Only an Administrator can reset passwords—please contact your Admin or email ${HR_EMAIL} to receive your new password.`
      );
      setResetNote('');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to send password reset request.'
      );
    } finally {
      setSubmittingReset(false);
    }
  };

  const activeError = localError || errorMessage;
  const busy = signingIn || staffSubmitting || regSubmitting;

  return (
    <div className="flex-1 flex flex-col">
      <header className="bg-white/90 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-heading text-base sm:text-lg lg:text-xl font-bold tracking-tight whitespace-nowrap shrink-0">
            <span className="text-[#1577C8]">GHS</span>{' '}
            <span className="text-[#4B9B23]">Healthcare Support Services</span>
          </span>
          <nav
            aria-label="Portal sections"
            className="hidden md:flex items-center gap-6 text-sm text-slate-500"
          >
            <a href="#portal-clock" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              Time Clock
            </a>
            <a href="#about-ghs" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              About Us
            </a>
            <a href="#office-contact" className="hover:text-slate-900 whitespace-nowrap shrink-0">
              Location &amp; HR
            </a>
          </nav>
          <button
            type="button"
            onClick={onGoogleSignIn}
            disabled={busy}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
          >
            {signingIn ? 'Signing In...' : 'Sign in with Google'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10 lg:py-12">
        <div className="max-w-[1120px] w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Column: Live PC Clock + About Us Overview */}
          <section
            id="portal-clock"
            className="lg:col-span-7 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-8 lg:p-10 flex flex-col justify-between gap-8"
          >
            <div>
              <p className="text-xs font-medium text-slate-500 mb-5">
                {portalHint === 'employee'
                  ? 'MyShift_GHS · Employee Attendance Portal'
                  : 'MyShift_GHS · Office Attendance Portal'}
              </p>

              <div
                className="font-mono tabular-nums text-5xl sm:text-6xl font-semibold tracking-tight text-slate-900"
                aria-live="polite"
              >
                {pcClock.timeDisplay}
              </div>
              <p className="mt-3 text-base font-medium text-slate-600">{pcClock.dateDisplay}</p>

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 font-mono tabular-nums">
                <span>Timezone: {pcClock.timezone}</span>
                <span aria-hidden="true">·</span>
                <span>Date Key: {pcClock.dateKey}</span>
              </div>
            </div>

            <div id="about-ghs" className="pt-7 border-t border-slate-200 space-y-3">
              <h2 className="font-heading text-lg font-bold tracking-tight text-slate-900">
                About Us
              </h2>
              <p className="text-sm font-medium text-slate-800 leading-relaxed max-w-2xl">
                We are a US-based home health company seeking medically trained PHRNs.
              </p>
              <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                As an RN Case Coordinator, you will work directly with our clients, and other
                members of the health team based in the US.
              </p>
            </div>
          </section>

          {/* Right Column: Staff Login + Create Local Account + Forgot Password + Google Sign-In */}
          <section className="lg:col-span-5 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-8 lg:p-10 flex flex-col justify-between gap-6">
            {authMode === 'forgot' ? (
              <div key="forgot-password-panel" className="animate-ghs-panel space-y-5">
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setLocalError(null);
                      setResetSuccessMsg(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 mb-3 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Sign In
                  </button>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
                    Forgot Password?
                  </h1>
                  <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                    Only an Administrator can reset local account passwords. Submit your username
                    below so your Admin can reset it and give you a new password.
                  </p>
                </div>

                {activeError && (
                  <div
                    role="alert"
                    className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 animate-ghs-panel"
                  >
                    {activeError}
                  </div>
                )}

                {resetSuccessMsg && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-3 animate-ghs-panel"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{resetSuccessMsg}</span>
                  </div>
                )}

                <form onSubmit={handleForgotSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="reset-username"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Staff Username
                    </label>
                    <input
                      id="reset-username"
                      type="text"
                      required
                      autoComplete="username"
                      value={resetUsername}
                      onChange={(e) => setResetUsername(e.target.value)}
                      maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
                      placeholder="e.g. santos_maria"
                      className="w-full px-3 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="reset-fullname"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Full Name (Last Name, First Name)
                    </label>
                    <input
                      id="reset-fullname"
                      type="text"
                      required
                      value={resetName}
                      onChange={(e) => setResetName(e.target.value)}
                      maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                      placeholder="Santos, Maria"
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="reset-note"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Note for Admin (Optional)
                    </label>
                    <input
                      id="reset-note"
                      type="text"
                      value={resetNote}
                      onChange={(e) => setResetNote(e.target.value)}
                      maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                      placeholder="Forgot my password, please reset"
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submittingReset}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-4 h-4 shrink-0" />
                    {submittingReset ? 'Sending Request...' : 'Request Admin Password Reset'}
                  </button>
                </form>
              </div>
            ) : authMode === 'register' ? (
              <div key="create-local-account-panel" className="animate-ghs-panel space-y-4">
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setLocalError(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 mb-3 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Sign In
                  </button>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
                    Create Local Account
                  </h1>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    No Gmail needed. Your account name will be formatted as{' '}
                    <span className="font-semibold text-slate-800">Last Name, First Name</span>{' '}
                    (e.g. <span className="font-mono text-slate-800">Santos, Maria</span>).
                  </p>
                </div>

                {activeError && (
                  <div
                    role="alert"
                    className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 animate-ghs-panel"
                  >
                    {activeError}
                  </div>
                )}

                <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-last-name"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Last Name
                      </label>
                      <input
                        id="reg-last-name"
                        type="text"
                        required
                        autoComplete="family-name"
                        value={regLastName}
                        onChange={(e) =>
                          updateRegNameAndSuggestedUsername(e.target.value, regFirstName)
                        }
                        maxLength={48}
                        placeholder="Santos"
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="reg-first-name"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        First Name
                      </label>
                      <input
                        id="reg-first-name"
                        type="text"
                        required
                        autoComplete="given-name"
                        value={regFirstName}
                        onChange={(e) =>
                          updateRegNameAndSuggestedUsername(regLastName, e.target.value)
                        }
                        maxLength={48}
                        placeholder="Maria"
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                      />
                    </div>
                  </div>

                  <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center justify-between gap-2">
                    <span>Account Format:</span>
                    <span className="font-semibold text-slate-900 truncate">
                      {formattedRegDisplayName || 'Last Name, First Name'}
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-username"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Username (for Sign In)
                    </label>
                    <input
                      id="reg-username"
                      type="text"
                      required
                      autoComplete="username"
                      value={regUsername}
                      onChange={(e) => {
                        setRegUsernameEdited(true);
                        setRegUsername(e.target.value);
                      }}
                      maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
                      placeholder="e.g. santos_maria"
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                    <p className="mt-1 text-[11px] text-slate-500 font-mono">
                      Login handle:{' '}
                      <span className="text-slate-800 font-semibold">
                        {normalizedRegUsername || 'username'}
                      </span>{' '}
                      (3–40 chars: a-z, 0-9, _ or -)
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-department"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Department
                      </label>
                      <input
                        id="reg-department"
                        type="text"
                        required
                        value={regDepartment}
                        onChange={(e) => setRegDepartment(e.target.value)}
                        maxLength={BLUEPRINT_LIMITS.DEPARTMENT_MAX}
                        placeholder="General Staff"
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="reg-job-title"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Job Title
                      </label>
                      <input
                        id="reg-job-title"
                        type="text"
                        required
                        value={regJobTitle}
                        onChange={(e) => setRegJobTitle(e.target.value)}
                        maxLength={BLUEPRINT_LIMITS.JOB_TITLE_MAX}
                        placeholder="RN Case Coordinator"
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-password"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Password (min 6 chars)
                      </label>
                      <div className="relative">
                        <input
                          id="reg-password"
                          type={showRegPassword ? 'text' : 'password'}
                          required
                          minLength={BLUEPRINT_LIMITS.PASSWORD_MIN}
                          maxLength={BLUEPRINT_LIMITS.PASSWORD_MAX}
                          autoComplete="new-password"
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Create password"
                          className="w-full pl-3 pr-9 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword((prev) => !prev)}
                          aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                        >
                          {showRegPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-confirm-password"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Confirm Password
                      </label>
                      <div className="relative">
                        <input
                          id="reg-confirm-password"
                          type={showRegConfirmPassword ? 'text' : 'password'}
                          required
                          minLength={BLUEPRINT_LIMITS.PASSWORD_MIN}
                          maxLength={BLUEPRINT_LIMITS.PASSWORD_MAX}
                          autoComplete="new-password"
                          value={regConfirmPassword}
                          onChange={(e) => setRegConfirmPassword(e.target.value)}
                          placeholder="Repeat password"
                          className="w-full pl-3 pr-9 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegConfirmPassword((prev) => !prev)}
                          aria-label={
                            showRegConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                        >
                          {showRegConfirmPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-[11px] text-amber-900">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">
                      <strong>Admin-only password resets:</strong> Remember your password. If you
                      forget it later, use <em>Forgot Password</em> and only an Admin can reset it
                      for you.
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    {regSubmitting ? (
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />
                    ) : (
                      <UserPlus className="w-4 h-4 shrink-0" />
                    )}
                    {regSubmitting ? 'Creating Local Account...' : 'Create Account & Sign In'}
                  </button>
                </form>
              </div>
            ) : (
              <div key="signin-main-panel" className="animate-ghs-panel">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
                  {portalHint === 'employee'
                    ? 'Employee Time In & Out'
                    : 'Sign in to Office Portal'}
                </h1>
                <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                  Sign in with your local staff username and password, create a local account (no
                  Gmail needed), or use your office Google account.
                </p>

                {activeError && (
                  <div
                    role="alert"
                    className="mt-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 animate-ghs-panel"
                  >
                    {activeError}
                  </div>
                )}

                <form onSubmit={handleStaffSubmit} className="mt-5 space-y-3.5">
                  <div>
                    <label
                      htmlFor="staff-username"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Staff Username (No Gmail needed)
                    </label>
                    <input
                      id="staff-username"
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      maxLength={BLUEPRINT_LIMITS.USERNAME_MAX}
                      placeholder="e.g. santos_maria"
                      className="w-full px-3 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="staff-password"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={handleOpenForgot}
                        className="text-xs font-medium text-[#1577C8] hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="staff-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        maxLength={BLUEPRINT_LIMITS.PASSWORD_MAX}
                        placeholder="Enter your password"
                        className="w-full pl-3 pr-10 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 hover:shadow-sm disabled:opacity-60 cursor-pointer disabled:cursor-wait whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
                  >
                    {staffSubmitting ? (
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />
                    ) : (
                      <LogIn className="w-4 h-4 shrink-0" />
                    )}
                    {staffSubmitting ? 'Signing In...' : 'Sign In'}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={handleOpenRegister}
                  disabled={busy}
                  className="mt-2.5 w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#1577C8] bg-sky-50/70 border border-sky-200 rounded-lg hover:bg-sky-100/80 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  Create Local Account (No Gmail)
                </button>

                <div className="relative my-4 flex items-center">
                  <div className="flex-1 border-t border-slate-200" />
                  <span className="px-3 text-xs text-slate-400">or</span>
                  <div className="flex-1 border-t border-slate-200" />
                </div>

                <button
                  type="button"
                  onClick={onGoogleSignIn}
                  disabled={busy}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {signingIn ? (
                    <span className="w-3.5 h-3.5 border-2 border-slate-700 border-t-transparent rounded-full animate-spin shrink-0" />
                  ) : (
                    <LogIn className="w-3.5 h-3.5 shrink-0" />
                  )}
                  {signingIn ? 'Connecting Google...' : 'Sign in with Google'}
                </button>
              </div>
            )}

            <div id="office-contact" className="pt-5 border-t border-slate-200 space-y-3.5 text-xs">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#1577C8] mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold text-slate-800">Office Location</p>
                  <p className="mt-0.5 text-slate-600 leading-relaxed">{OFFICE_LOCATION}</p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-[#4B9B23] mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-800">Email Us</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <a
                      href={`mailto:${HR_EMAIL}`}
                      className="text-slate-700 hover:text-[#1577C8] underline underline-offset-2 font-medium break-all"
                    >
                      {HR_EMAIL}
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyEmail}
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedEmail ? (
                        <>
                          <Check className="w-3 h-3 text-[#4B9B23]" />
                          <span className="text-[#4B9B23] font-medium">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
