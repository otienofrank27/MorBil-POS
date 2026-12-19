import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { apiClient } from '../../services/apiClient';

interface MfaStatus {
  enabled: boolean;
  recoveryCodesRemaining: number;
}

export const AccountSecuritySettings: React.FC<{ accountEmail: string }> = ({ accountEmail }) => {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [savedRecoveryCodes, setSavedRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = async () => {
    const result = await apiClient.getMfaStatus();
    setStatus(result);
  };

  useEffect(() => {
    void refresh().catch((reason) => {
      setError(reason instanceof Error ? reason.message : 'Unable to load account security status.');
    });
  }, []);

  const startEnrollment = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiClient.startMfaEnrollment();
      const image = await QRCode.toDataURL(result.otpauthUri, { width: 220, margin: 1 });
      setSetup({ secret: result.secret, otpauthUri: result.otpauthUri });
      setQrDataUrl(image);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to start two-factor enrollment.');
    } finally {
      setBusy(false);
    }
  };

  const confirmEnrollment = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await apiClient.confirmMfaEnrollment(code.trim());
      setSavedRecoveryCodes(result.recoveryCodes);
      setSetup(null);
      setCode('');
      setNotice(result.message);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to enable two-factor authentication.');
    } finally {
      setBusy(false);
    }
  };

  const disableMfa = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.disableMfa({
        password,
        ...( /^\d{6}$/.test(code.trim()) ? { code: code.trim() } : { recoveryCode: code.trim() }),
      });
      setPassword('');
      setCode('');
      setSavedRecoveryCodes([]);
      setNotice('Two-factor authentication has been disabled.');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to disable two-factor authentication.');
    } finally {
      setBusy(false);
    }
  };

  const regenerateRecoveryCodes = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await apiClient.rotateMfaRecoveryCodes({
        password,
        ...( /^\d{6}$/.test(code.trim()) ? { code: code.trim() } : { recoveryCode: code.trim() }),
      });
      setSavedRecoveryCodes(result.recoveryCodes);
      setCode('');
      setPassword('');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to replace recovery codes.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div>
        <h3 className="text-base font-semibold">Account Two-Factor Authentication</h3>
        <p className="mt-1 text-xs text-slate-500">
          Use Google Authenticator or another TOTP-compatible app for {accountEmail}.
        </p>
      </div>
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{notice}</p>}

      {status?.enabled ? (
        <div className="space-y-4">
          <p className="text-sm text-emerald-700 dark:text-emerald-300">
            Enabled · {status.recoveryCodesRemaining} unused recovery code(s)
          </p>
          <form onSubmit={regenerateRecoveryCodes} className="grid gap-3 sm:grid-cols-3">
            <input
              aria-label="Confirm password to replace recovery codes"
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Confirm password"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              aria-label="Authenticator or recovery code for recovery-code replacement"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Authenticator or recovery code"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button disabled={busy} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50 dark:border-slate-700">
              Replace recovery codes
            </button>
          </form>
          <form onSubmit={disableMfa} className="grid gap-3 sm:grid-cols-3">
            <input
              aria-label="Confirm password to disable two-factor authentication"
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Confirm password"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              aria-label="Authenticator or recovery code to disable two-factor authentication"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Authenticator or recovery code"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button disabled={busy} className="rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
              Disable two-factor authentication
            </button>
          </form>
        </div>
      ) : setup ? (
        <form onSubmit={confirmEnrollment} className="space-y-4">
          <div className="flex flex-col items-start gap-4 sm:flex-row">
            {qrDataUrl && <img src={qrDataUrl} alt="Authenticator enrollment QR code" className="h-[220px] w-[220px] rounded bg-white p-2" />}
            <div className="min-w-0 space-y-2 text-xs">
              <p>Scan the QR code or enter this secret manually:</p>
              <code className="block break-all rounded bg-slate-100 p-2 font-mono dark:bg-slate-800">{setup.secret}</code>
              <a href={setup.otpauthUri} className="break-all text-emerald-700 underline dark:text-emerald-300">Open authenticator setup link</a>
            </div>
          </div>
          <label htmlFor="mfa-enrollment-code" className="block text-xs font-medium">Enter the 6-digit code shown by your authenticator</label>
          <div className="flex flex-wrap gap-2">
            <input
              id="mfa-enrollment-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tracking-widest dark:border-slate-700 dark:bg-slate-950"
            />
            <button disabled={busy || code.length !== 6} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
              Verify and enable
            </button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => void startEnrollment()} disabled={busy} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
          {busy ? 'Preparing...' : 'Set up authenticator'}
        </button>
      )}

      {savedRecoveryCodes.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="text-xs font-semibold">Save these recovery codes now. They are shown only once.</p>
          <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-sm">
            {savedRecoveryCodes.map((savedCode) => <code key={savedCode}>{savedCode}</code>)}
          </div>
          <button type="button" onClick={() => setSavedRecoveryCodes([])} className="mt-3 text-xs font-semibold underline">
            I have saved these codes
          </button>
        </div>
      )}
    </section>
  );
};
