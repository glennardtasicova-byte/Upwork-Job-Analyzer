import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { loginWithPasscode } from '../services/api';

interface PasscodeGateProps {
  onUnlocked: () => void;
}

export function PasscodeGate({ onUnlocked }: PasscodeGateProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password.trim() || submitting) return;

    setSubmitting(true);
    setError(null);
    try {
      const result = await loginWithPasscode(password);
      if (result.ok && result.authenticated) {
        setPassword('');
        onUnlocked();
      } else {
        setError(result.error || 'Invalid workspace passcode.');
      }
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      data-testid="passcode-gate"
      className="min-h-screen bg-[#090D14] text-slate-100 flex items-center justify-center px-4 py-12"
    >
      <div className="w-full max-w-md bg-[#0F1520] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-6 pt-6 pb-5 border-b border-slate-800/80 space-y-2">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 text-[11px] font-mono text-emerald-300 bg-emerald-950/60 border border-emerald-800/70 rounded">
            <Lock className="w-3 h-3 text-emerald-400" aria-hidden="true" />
            <span>Protected Workspace</span>
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-100">
            BidFit Engine — Private Job Fit Workbench
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            Enter your workspace passcode to unlock private Jobs.xlsx cloud sync, AI fit audits,
            and priority ranking.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              data-testid="passcode-error"
              className="px-3.5 py-2.5 text-xs text-rose-200 bg-rose-950/60 border border-rose-800/80 rounded-md"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="workspace-passcode-input"
              className="block text-xs font-medium text-slate-300"
            >
              Workspace Passcode
            </label>
            <div className="relative">
              <input
                id="workspace-passcode-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                autoFocus
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter access passcode"
                className="w-full pl-3.5 pr-10 py-2.5 text-sm font-mono text-slate-100 bg-[#090D14] border border-slate-700 rounded-md placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide passcode' : 'Show passcode'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !password.trim()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 rounded-md transition-colors cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Verifying...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Unlock Workspace</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-slate-500 text-center">
            Sessions stay signed in securely for 14 days via an HttpOnly server cookie.
          </p>
        </form>

        <footer className="px-6 py-3 border-t border-slate-800/70 bg-[#0B1019]/70">
          <p className="text-[11px] text-slate-500 text-center leading-relaxed">
            Private personal productivity workspace — not affiliated with any third-party
            marketplace.
          </p>
        </footer>
      </div>
    </div>
  );
}
