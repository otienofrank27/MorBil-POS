import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, Moon, Sun } from 'lucide-react';
import {
  apiClient,
  type AuthLoginResponse,
  type AuthSessionResponse,
} from '../../services/apiClient';
import { MorBilLogo } from '../../components/shared/MorBilLogo';

interface AuthScreenProps {
  initialError?: string | null;
  effectiveTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSessionResponse) => void;
}

type AuthTab = 'login' | 'recovery';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialError,
  effectiveTheme,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [activeTab, setActiveTab] = useState<AuthTab>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaChallengeCode, setMfaChallengeCode] = useState('');
  const [mfaChallengeBusy, setMfaChallengeBusy] = useState(false);

  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  const [recEmail, setRecEmail] = useState('');
  const [recCode, setRecCode] = useState('');
  const [recNewPassword, setRecNewPassword] = useState('');
  const [recStep, setRecStep] = useState<'request' | 'confirm'>('request');
  const [localRecoveryCode, setLocalRecoveryCode] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
      try {
        window.history.replaceState(null, '', '/login');
      } catch {
        // Ignore history restrictions in embedded desktop runtimes.
      }
    }
  }, []);

  useEffect(() => {
    setError(null);
    setNotice(null);
  }, [activeTab]);

  const acceptLoginResponse = (response: AuthLoginResponse) => {
    if ('mfaRequired' in response) {
      setMfaChallengeToken(response.challengeToken);
      setMfaChallengeCode('');
      setError(null);
      return;
    }
    onAuthenticated(response);
  };

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const session = await apiClient.login({
        username: loginIdentifier,
        password: loginPassword,
      });
      acceptLoginResponse(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleMfaChallenge = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!mfaChallengeToken) return;
    const entered = mfaChallengeCode.trim();
    setError(null);
    setMfaChallengeBusy(true);
    try {
      const session = await apiClient.verifyMfaChallenge({
        challengeToken: mfaChallengeToken,
        ...(/^\d{6}$/.test(entered) ? { code: entered } : { recoveryCode: entered }),
      });
      setMfaChallengeToken(null);
      acceptLoginResponse(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Two-factor verification failed.');
      setMfaChallengeCode('');
    } finally {
      setMfaChallengeBusy(false);
    }
  };

  const handleRecoveryRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiClient.requestPasswordRecovery(recEmail);
      setNotice(res.message);
      setLocalRecoveryCode(res.localRecoveryCode ?? null);
      setRecStep('confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request password recovery.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecoveryConfirm = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiClient.confirmPasswordRecovery({
        email: recEmail,
        recoveryCode: recCode,
        newPassword: recNewPassword,
      });
      setLoginIdentifier(recEmail);
      setActiveTab('login');
      setNotice(res.message);
      setRecStep('request');
      setRecCode('');
      setRecNewPassword('');
      setLocalRecoveryCode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <MorBilLogo />
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {effectiveTheme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span>Light Mode</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                  <span>Dark Mode</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {mfaChallengeToken && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <form
            onSubmit={handleMfaChallenge}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mfa-challenge-title"
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div>
              <h2 id="mfa-challenge-title" className="text-lg font-semibold">Two-factor verification</h2>
              <p className="mt-1 text-xs text-slate-500">
                Enter the current code from your authenticator app or one unused recovery code.
              </p>
            </div>
            {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
            <label htmlFor="mfa-login-code" className="block text-xs font-medium">
              Authenticator or recovery code
            </label>
            <input
              id="mfa-login-code"
              autoFocus
              autoComplete="one-time-code"
              inputMode="text"
              value={mfaChallengeCode}
              onChange={(event) => setMfaChallengeCode(event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-center font-mono tracking-widest dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={mfaChallengeBusy}
                onClick={() => {
                  setMfaChallengeToken(null);
                  setMfaChallengeCode('');
                  setError(null);
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mfaChallengeBusy || !mfaChallengeCode.trim()}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {mfaChallengeBusy ? 'Verifying...' : 'Verify and sign in'}
              </button>
            </div>
          </form>
        </div>
      )}

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-center dark:border-slate-800">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                {activeTab === 'login' ? 'Sign in to MorBil POS' : 'Recover Account Password'}
              </h1>
            </div>

            <nav aria-label="Authentication Options" className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('login')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'login'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('recovery')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'recovery'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Reset Password
              </button>
            </nav>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {initialError && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {initialError}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              {notice}
            </div>
          )}

          {activeTab === 'login' && (
            <form onSubmit={handleLogin} noValidate className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Username / Email
                </label>
                <input
                  id="login-email"
                  type="text"
                  autoComplete="username"
                  required
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  placeholder="username or owner@company.com"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Password
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="login-password"
                    type={showLoginPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-3.5 pr-24 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((visible) => !visible)}
                    aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 inline-flex items-center gap-1 px-3 text-xs font-medium text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300"
                  >
                    {showLoginPassword ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Hide</span>
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Show</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('recovery')}
                  className="text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Reset Password
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  <span>{busy ? 'Signing in...' : 'Sign In'}</span>
                </button>
              </div>
            </form>
          )}

          {activeTab === 'recovery' && (
            <div className="mt-6 space-y-5">
              {recStep === 'request' ? (
                <form onSubmit={handleRecoveryRequest} noValidate className="space-y-4">
                  <div>
                    <label
                      htmlFor="rec-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Registered Account Email
                    </label>
                    <input
                      id="rec-email"
                      type="email"
                      required
                      value={recEmail}
                      onChange={(e) => setRecEmail(e.target.value)}
                      placeholder="user@company.com"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      <span>{busy ? 'Requesting...' : 'Request Recovery Code'}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleRecoveryConfirm} noValidate className="space-y-4">
                  {localRecoveryCode && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                      Local Workstation Recovery Code (valid 15 minutes):{' '}
                      <span className="font-mono font-bold">{localRecoveryCode}</span>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="rec-code"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Recovery Code
                    </label>
                    <input
                      id="rec-code"
                      type="text"
                      required
                      value={recCode}
                      onChange={(e) => setRecCode(e.target.value)}
                      placeholder="Enter 10-character recovery code"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="rec-new-password"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      New Password
                    </label>
                    <input
                      id="rec-new-password"
                      type="password"
                      required
                      value={recNewPassword}
                      onChange={(e) => setRecNewPassword(e.target.value)}
                      placeholder="Min 8 characters with letters and numbers"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setRecStep('request')}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      {busy ? 'Updating...' : 'Reset Password'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
