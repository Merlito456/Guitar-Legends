import { useState, type FormEvent } from 'react';
import { Cloud, Loader2, LogIn, LogOut, RefreshCw, UserPlus, X } from 'lucide-react';
import type { AuthController } from '../hooks/useAuth';

const ACCENT_SWATCHES = ['#F59E0B', '#F43F5E', '#22C55E', '#3B82F6', '#A855F7', '#EC4899'];

interface AuthFormCardProps {
  auth: AuthController;
  initialMode?: 'login' | 'register';
  title?: string;
  subtitle?: string;
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister: (params: {
    username: string;
    password: string;
    displayName: string;
    accentColor: string;
  }) => Promise<boolean>;
  onSuccess?: () => void;
}

export function AuthFormCard({
  auth,
  initialMode = 'login',
  title = 'Player Account',
  subtitle = 'Save your unlocked songs, scores, and band, and unlock Online Mode.',
  onLogin,
  onRegister,
  onSuccess,
}: AuthFormCardProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [accentColor, setAccentColor] = useState('#F59E0B');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const ok =
        mode === 'login'
          ? await onLogin(username.trim(), password)
          : await onRegister({
              username: username.trim(),
              password,
              displayName: displayName.trim() || username.trim(),
              accentColor,
            });
      if (ok) {
        setPassword('');
        onSuccess?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="stage-panel w-full max-w-md rounded-2xl bg-[#0B0C10]/90 backdrop-blur-xl border border-white/[0.12] p-5 sm:p-6 space-y-4">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#F59E0B]">
          Cloud Save &amp; Online Mode
        </p>
        <h2 className="font-display text-3xl font-extrabold text-[#F4F5F7] mt-0.5">{title}</h2>
        <p className="text-xs text-white/60 mt-1">{subtitle}</p>
      </div>

      {/* Mode Switch */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/40 border border-white/[0.08] p-1">
        <button
          type="button"
          onClick={() => {
            setMode('login');
            auth.clearError();
          }}
          className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
            mode === 'login'
              ? 'bg-[#F59E0B] text-[#07080C]'
              : 'text-white/60 hover:text-white'
          }`}
        >
          <LogIn className="w-3.5 h-3.5" />
          Log In
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('register');
            auth.clearError();
          }}
          className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
            mode === 'register'
              ? 'bg-[#F59E0B] text-[#07080C]'
              : 'text-white/60 hover:text-white'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          Register
        </button>
      </div>

      {auth.error ? (
        <div className="rounded-xl bg-[#2A1519]/90 border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
          {auth.error}
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        <label className="block space-y-1">
          <span className="text-[11px] font-semibold text-white/70">Username</span>
          <input
            type="text"
            autoComplete="username"
            required
            minLength={3}
            maxLength={20}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="rockstar_01"
            className="w-full h-10 px-3 rounded-xl bg-black/45 border border-white/15 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#F59E0B]"
          />
        </label>

        {mode === 'register' ? (
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-white/70">Stage Name</span>
            <input
              type="text"
              maxLength={24}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Shown in Online matches"
              className="w-full h-10 px-3 rounded-xl bg-black/45 border border-white/15 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#F59E0B]"
            />
          </label>
        ) : null}

        <label className="block space-y-1">
          <span className="text-[11px] font-semibold text-white/70">Password</span>
          <input
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={6}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'register' ? 'At least 6 characters' : 'Enter your password'}
            className="w-full h-10 px-3 rounded-xl bg-black/45 border border-white/15 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#F59E0B]"
          />
        </label>

        {mode === 'register' ? (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] font-semibold text-white/70">Stage Color</span>
            <div className="flex items-center gap-1.5">
              {ACCENT_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setAccentColor(hex)}
                  style={{ backgroundColor: hex }}
                  aria-label={`Color ${hex}`}
                  className={`w-5 h-5 rounded-full transition-transform ${
                    accentColor === hex
                      ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#0B0C10]'
                      : 'opacity-70 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="stage-btn-primary w-full h-11 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#07080C] font-extrabold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-55 mt-1"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {mode === 'login' ? 'Signing in…' : 'Creating account…'}
            </>
          ) : mode === 'login' ? (
            <>
              <LogIn className="w-4 h-4" />
              Log In
            </>
          ) : (
            <>
              <UserPlus className="w-4 h-4" />
              Create Account
            </>
          )}
        </button>
      </form>
    </div>
  );
}

interface AuthModalProps {
  auth: AuthController;
  onLogin: (username: string, password: string) => Promise<boolean>;
  onRegister: (params: {
    username: string;
    password: string;
    displayName: string;
    accentColor: string;
  }) => Promise<boolean>;
  onSyncNow: () => Promise<void>;
  onClose: () => void;
}

export function AuthModal({
  auth,
  onLogin,
  onRegister,
  onSyncNow,
  onClose,
}: AuthModalProps) {
  const user = auth.user;
  const [editName, setEditName] = useState(user?.displayName ?? '');
  const [editColor, setEditColor] = useState(user?.accentColor ?? '#F59E0B');
  const [savingProfile, setSavingProfile] = useState(false);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    await auth.updateProfile({
      displayName: editName.trim() || user?.username,
      accentColor: editColor,
    });
    setSavingProfile(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Player account"
      className="fixed inset-0 z-50 bg-[#05060A]/80 backdrop-blur-xl flex items-center justify-center p-4 pt-safe pb-safe px-safe animate-fade-fast"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md max-h-[92dvh] android-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close account dialog"
          className="stage-btn-icon absolute top-3.5 right-3.5 z-20 w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white/80 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>

        {user ? (
          <div className="stage-panel rounded-2xl bg-[#0B0C10]/94 border border-white/[0.12] p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-3 pr-8">
              <div
                className="w-11 h-11 rounded-full flex items-center justify-center text-base font-extrabold text-[#07080C] shrink-0"
                style={{ backgroundColor: user.accentColor }}
              >
                {(user.displayName || user.username).slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-2xl font-extrabold text-[#F4F5F7] truncate">
                  {user.displayName}
                </h2>
                <p className="text-xs text-white/55 truncate">@{user.username}</p>
              </div>
            </div>

            {auth.error ? (
              <div className="rounded-xl bg-[#2A1519]/90 border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
                {auth.error}
              </div>
            ) : null}

            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-white/70">Stage Name</span>
                <input
                  type="text"
                  maxLength={24}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-black/45 border border-white/15 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#F59E0B]"
                />
              </label>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-white/70">Stage Color</span>
                <div className="flex items-center gap-1.5">
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setEditColor(hex)}
                      style={{ backgroundColor: hex }}
                      aria-label={`Color ${hex}`}
                      className={`w-5 h-5 rounded-full transition-transform ${
                        editColor.toUpperCase() === hex
                          ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#0B0C10]'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="stage-btn-secondary w-full h-10 rounded-xl bg-white/[0.08] border border-white/[0.14] text-xs font-bold text-[#F4F5F7] inline-flex items-center justify-center gap-2"
              >
                {savingProfile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Save Profile
              </button>
            </form>

            <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-white/60 min-w-0">
                <Cloud className="w-4 h-4 text-[#4ADE80] shrink-0" />
                <span className="truncate">
                  {auth.syncing
                    ? 'Saving progress…'
                    : auth.lastSyncedAt
                    ? `Synced ${new Date(auth.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                    : 'Progress sync ready'}
                </span>
              </div>
              <button
                type="button"
                disabled={auth.syncing}
                onClick={() => void onSyncNow()}
                className="stage-btn-icon h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-white/80 inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3 h-3 ${auth.syncing ? 'animate-spin' : ''}`} />
                Sync
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                await auth.logout();
                onClose();
              }}
              className="stage-btn-secondary w-full h-10 rounded-xl bg-[#2A1519]/80 border border-[#EF4444]/35 text-xs font-bold text-[#FCA5A5] inline-flex items-center justify-center gap-2"
            >
              <LogOut className="w-3.5 h-3.5" />
              Log Out
            </button>
          </div>
        ) : (
          <AuthFormCard
            auth={auth}
            onLogin={onLogin}
            onRegister={onRegister}
            onSuccess={onClose}
          />
        )}
      </div>
    </div>
  );
}
