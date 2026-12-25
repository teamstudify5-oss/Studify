import React, { useState, useEffect } from 'react';
import {
  Loader2,
  ArrowLeft,
  CheckCircle2,
  Mail,
  AlertCircle,
  Lock,
  Eye,
  EyeOff,
} from 'lucide-react';
import { supabase } from '../supabaseClient.js';
import { useAuth } from '../context/AuthContext';
import {
  resolvePasswordResetRedirectUrl,
  inspectRecoveryUrlState,
} from '../utils/authRedirects';

interface ForgotPasswordPageProps {
  mode?: 'forgot' | 'reset';
  initialEmail?: string;
  onNavigateToLogin: (prefilledEmail?: string) => void;
  onNavigateToHome?: () => void;
  onSwitchToForgot?: () => void;
}

export const ForgotPasswordPage: React.FC<ForgotPasswordPageProps> = ({
  mode = 'forgot',
  initialEmail = '',
  onNavigateToLogin,
  onNavigateToHome,
  onSwitchToForgot,
}) => {
  const {
    authReady,
    isAuthenticated,
    currentUser,
    completePasswordRecovery,
    cancelPasswordRecovery,
  } = useAuth();

  // Forgot-email step state
  const [step, setStep] = useState<'request' | 'success' | 'reset' | 'reset-success'>(
    mode === 'reset' ? 'reset' : 'request'
  );
  const [email, setEmail] = useState(initialEmail);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Set-new-password state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const [urlError, setUrlError] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const state = inspectRecoveryUrlState(
      window.location.pathname,
      window.location.search,
      window.location.hash
    );
    if (state.errorCode || state.errorDescription) {
      return (
        state.errorDescription ||
        'This password reset link has expired or is invalid. Please request a new reset email.'
      );
    }
    return null;
  });

  useEffect(() => {
    if (initialEmail && !email) {
      setEmail(initialEmail);
    }
  }, [initialEmail, email]);

  useEffect(() => {
    if (mode === 'reset') {
      setStep((prev) => (prev === 'reset-success' ? prev : 'reset'));
    } else {
      setStep((prev) => (prev === 'success' ? prev : 'request'));
    }
    setErrorMessage(null);
    setResetError(null);
  }, [mode]);

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!trimmedEmail || !emailRegex.test(trimmedEmail)) {
      setErrorMessage('Please enter a valid, active email address.');
      return;
    }

    const redirectResolution = resolvePasswordResetRedirectUrl();
    if (!redirectResolution.ok) {
      setErrorMessage(redirectResolution.error);
      return;
    }

    setIsLoading(true);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo: redirectResolution.redirectTo,
      });

      if (error) {
        setErrorMessage(
          error.message || 'Unable to send reset instructions. Please check the email address.'
        );
        setIsLoading(false);
        return;
      }

      setIsLoading(false);
      setStep('success');
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'A network error occurred while connecting. Please try again.'
      );
      setIsLoading(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);

    if (!newPassword) {
      setResetError('Please enter your new password.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setResetError('New password and confirmation do not match.');
      return;
    }

    setIsUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        // Defer password policy enforcement to Supabase Auth and surface its error directly
        setResetError(error.message || 'Could not update password. Please try another password.');
        setIsUpdatingPassword(false);
        return;
      }

      completePasswordRecovery();
      setIsUpdatingPassword(false);
      setStep('reset-success');
    } catch (err: any) {
      setResetError(
        err?.message || 'A network error occurred while updating your password. Please try again.'
      );
      setIsUpdatingPassword(false);
    }
  };

  const handleCancelReset = async () => {
    setResetError(null);
    setIsCancelling(true);
    const res = await cancelPasswordRecovery();
    setIsCancelling(false);

    if (res.error) {
      setResetError(res.error);
      return;
    }

    onNavigateToLogin();
  };

  const handleRequestFreshLink = () => {
    setUrlError(null);
    setResetError(null);
    setErrorMessage(null);
    if (onSwitchToForgot) {
      onSwitchToForgot();
    } else {
      setStep('request');
    }
  };

  const isRecoverySessionInvalid =
    step === 'reset' && (Boolean(urlError) || (authReady && !isAuthenticated));

  return (
    <div className="min-h-[calc(100vh-140px)] flex flex-col justify-center items-center px-4 py-12 sm:px-6">
      <div className="w-full max-w-sm">
        {step !== 'reset' && step !== 'reset-success' && (
          <button
            type="button"
            onClick={() => onNavigateToLogin(email.trim() || undefined)}
            className="inline-flex items-center gap-1.5 text-xs mb-6 cursor-pointer px-3 py-1.5 rounded-lg btn-neutral"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </button>
        )}

        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-6 sm:p-7 shadow-[var(--shadow-popover)]">
          {step === 'request' && (
            <>
              <div className="mb-5 space-y-1">
                <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
                  Reset password
                </h1>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Enter your registered email address and we will send a link to set a new password inside Studify.
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="mb-4 p-2.5 rounded-lg bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleRequestReset} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="reset-email"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1 text-left"
                  >
                    Email address
                  </label>
                  <div className="relative flex items-center">
                    <Mail className="w-4 h-4 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
                    <input
                      id="reset-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      disabled={isLoading}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="student@example.com"
                      className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--text-secondary)] transition-colors disabled:opacity-60"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full mt-2 py-2.5 px-4 btn-primary text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Sending reset link...</span>
                    </>
                  ) : (
                    <span>Send reset instructions</span>
                  )}
                </button>
              </form>

              <div className="mt-5 pt-4 border-t border-[var(--border-divider)] text-center">
                <button
                  type="button"
                  onClick={() => onNavigateToLogin(email.trim() || undefined)}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  Remember your password? Sign In
                </button>
              </div>
            </>
          )}

          {step === 'success' && (
            <div className="text-center py-3 space-y-4">
              <div className="w-12 h-12 rounded-xl bg-[var(--accent-green-bg)] border border-[var(--color-green)]/30 text-[var(--color-green)] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold text-[var(--text-primary)]">
                  Check your inbox
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-xs mx-auto leading-relaxed">
                  If an account exists for <span className="text-[var(--text-primary)] font-medium">{email}</span>, we have sent a recovery link to reset your password inside Studify.
                </p>
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigateToLogin(email.trim() || undefined)}
                  className="w-full py-2.5 px-4 btn-primary text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  Return to Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setStep('request')}
                  className="w-full py-2 px-4 btn-outline text-xs font-medium rounded-xl transition-colors cursor-pointer"
                >
                  Try another email address
                </button>
              </div>
            </div>
          )}

          {step === 'reset' && !authReady && !urlError && (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--color-blue)]" />
              <p className="text-xs text-[var(--text-secondary)]">Verifying password recovery session...</p>
            </div>
          )}

          {step === 'reset' && isRecoverySessionInvalid && (
            <div className="text-center py-3 space-y-4">
              <div className="w-12 h-12 rounded-xl bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-[var(--color-red)] flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6" />
              </div>

              <div className="space-y-1.5">
                <h1 className="text-xl font-bold text-[var(--text-primary)]">
                  Recovery link expired
                </h1>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {urlError ||
                    'Your password reset link is missing, expired, or was already used. Request a fresh link to continue.'}
                </p>
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={handleRequestFreshLink}
                  className="w-full py-2.5 px-4 btn-primary text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Request a new reset link
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToLogin()}
                  className="w-full py-2 px-4 btn-outline text-xs font-medium rounded-xl cursor-pointer"
                >
                  Back to Sign In
                </button>
              </div>
            </div>
          )}

          {step === 'reset' && authReady && !isRecoverySessionInvalid && (
            <>
              <div className="mb-5 space-y-1">
                <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
                  Set a new password
                </h1>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {currentUser?.email
                    ? `Updating password for ${currentUser.email}.`
                    : 'Enter and confirm a new password for your Studify account.'}
                </p>
              </div>

              {resetError && (
                <div
                  role="alert"
                  className="mb-4 p-2.5 rounded-lg bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{resetError}</span>
                </div>
              )}

              <form onSubmit={handleUpdatePassword} className="space-y-3.5">
                <div className="space-y-1 text-left">
                  <label
                    htmlFor="new-password"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    New password
                  </label>
                  <div className="relative flex items-center">
                    <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
                    <input
                      id="new-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      disabled={isUpdatingPassword || isCancelling}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      className="w-full pl-9 pr-9 py-2 text-xs bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] transition-colors disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 transition-colors cursor-pointer"
                    >
                      {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1 text-left">
                  <label
                    htmlFor="confirm-new-password"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Confirm new password
                  </label>
                  <div className="relative flex items-center">
                    <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
                    <input
                      id="confirm-new-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      disabled={isUpdatingPassword || isCancelling}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full pl-9 pr-9 py-2 text-xs bg-[var(--input-bg)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] transition-colors disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 transition-colors cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                  Choose a strong password that satisfies your account security requirements.
                </p>

                <button
                  type="submit"
                  disabled={isUpdatingPassword || isCancelling}
                  className="w-full py-2.5 px-4 btn-primary text-xs font-semibold rounded-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {isUpdatingPassword ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Updating password...</span>
                    </>
                  ) : (
                    <span>Update password</span>
                  )}
                </button>
              </form>

              <div className="mt-4 pt-3.5 border-t border-[var(--border-divider)] text-center">
                <button
                  type="button"
                  disabled={isUpdatingPassword || isCancelling}
                  onClick={handleCancelReset}
                  className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--color-red)] transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isCancelling ? 'Signing out of recovery session...' : 'Cancel reset'}
                </button>
              </div>
            </>
          )}

          {step === 'reset-success' && (
            <div className="text-center py-3 space-y-4">
              <div className="w-12 h-12 rounded-xl bg-[var(--accent-green-bg)] border border-[var(--color-green)]/30 text-[var(--color-green)] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold text-[var(--text-primary)]">
                  Password updated
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-xs mx-auto leading-relaxed">
                  Your password has been updated. You are signed in and ready to continue in Studify.
                </p>
              </div>

              <button
                type="button"
                onClick={() => (onNavigateToHome ? onNavigateToHome() : onNavigateToLogin())}
                className="w-full py-2.5 px-4 btn-primary text-xs font-semibold rounded-xl cursor-pointer mt-2"
              >
                Continue to Studify
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ForgotPasswordPage;
