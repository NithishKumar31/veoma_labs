import React, { useState } from 'react';
import {
  Lock, Mail, Shield, AlertCircle, CheckCircle2, Eye, EyeOff,
  ArrowRight, ArrowLeft, UserCheck, KeyRound, User as UserIcon
} from 'lucide-react';
import { apiClient } from '../services/api';
import { User } from '../types';

interface LoginModalProps {
  onLoginSuccess: (user: User, token: string) => void;
}

type AuthStep = 'email' | 'register' | 'login';

export const LoginModal: React.FC<LoginModalProps> = ({ onLoginSuccess }) => {
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

  const [step, setStep] = useState<AuthStep>('email');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailFieldReady, setEmailFieldReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isValidEmail = (val: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);

  const handleCheckEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Please enter your Email ID.');
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      setError('Please enter a valid Email ID (e.g. name@gmail.com).');
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiClient.checkEmailStatus(cleanEmail);
      setEmail(res.email || cleanEmail);
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setStep(res.registered ? 'login' : 'register');
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Unable to verify email address. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!password || password.length < 6) {
      setError('Please create a password with at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match. Please enter the same password twice.');
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await apiClient.registerWithEmail({
        email: cleanEmail,
        password,
        full_name: fullName.trim() || undefined
      });
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setStep('login');
      setSuccessMsg(`Password created for ${cleanEmail}! Now sign in with your email ID and password.`);
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Could not create password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.login({ email: cleanEmail, password });
      localStorage.setItem('veoma_token', res.access_token);
      localStorage.setItem('veoma_user', JSON.stringify(res.user));
      onLoginSuccess(res.user, res.access_token);
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Incorrect email ID or password.');
    } finally {
      setLoading(false);
    }
  };

  const handleChangeEmail = () => {
    setStep('email');
    setPassword('');
    setConfirmPassword('');
    setFullName('');
    setShowPassword(false);
    setError(null);
    setSuccessMsg(null);
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{ backgroundColor: '#0f172a' }}
    >
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
        {/* Brand Banner */}
        <div
          className="p-8 text-center text-white relative"
          style={{ background: 'linear-gradient(to right, #0f172a, #172554, #0f172a)' }}
        >
          <div className="w-14 h-14 mx-auto mb-3 rounded-xl bg-gradient-to-tr from-cyan-400 to-blue-600 flex items-center justify-center font-extrabold text-white text-3xl shadow-lg">
            V
          </div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: '#ffffff' }}>
            VEOMA LABS
          </h2>
          <p className="text-xs font-medium tracking-wide uppercase mt-1" style={{ color: '#67e8f9' }}>
            Business Management System
          </p>
          <p className="text-[11px] mt-1" style={{ color: '#cbd5e1' }}>
            3D Printing • 3D Designing • 3D Scanning • Training
          </p>
        </div>

        {/* Auth Body */}
        <div className="p-8 space-y-5 bg-white">
          {isGitHubPages && (
            <div
              className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs space-y-1"
              style={{ color: '#065f46' }}
            >
              <div className="flex items-center space-x-1.5 font-bold" style={{ color: '#065f46' }}>
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span style={{ color: '#065f46' }}>Firebase Cloud Active</span>
              </div>
              <p className="text-[11px] leading-normal" style={{ color: '#047857' }}>
                Online mode connected to Firebase Firestore (<span className="font-mono font-medium">veoma-labs</span>).
              </p>
            </div>
          )}

          {successMsg && (
            <div
              className="p-3 bg-emerald-50 border border-emerald-300 rounded-lg text-xs flex items-start space-x-2"
              style={{ color: '#065f46' }}
            >
              <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" style={{ color: '#059669' }} />
              <span className="font-semibold leading-relaxed" style={{ color: '#065f46' }}>
                {successMsg}
              </span>
            </div>
          )}

          {error && (
            <div
              className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-xs flex items-start space-x-2"
              style={{ color: '#be123c' }}
            >
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" style={{ color: '#e11d48' }} />
              <span className="font-semibold leading-relaxed" style={{ color: '#be123c' }}>
                {error}
              </span>
            </div>
          )}

          {/* STEP 1: Enter Any Valid Email ID */}
          {step === 'email' && (
            <form onSubmit={handleCheckEmail} noValidate autoComplete="off" className="space-y-5">
              <div>
                <label className="block text-xs font-semibold text-slate-800 uppercase tracking-wider mb-1.5">
                  Email ID
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Mail size={16} />
                  </div>
                  <input
                    type="email"
                    name="veoma_account_email"
                    inputMode="email"
                    required
                    readOnly={!emailFieldReady}
                    onFocus={() => setEmailFieldReady(true)}
                    onMouseDown={() => setEmailFieldReady(true)}
                    autoComplete="off"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Enter your email ID (e.g. name@gmail.com)"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg text-sm shadow-md transition disabled:opacity-50 cursor-pointer flex items-center justify-center space-x-2"
              >
                <span>{loading ? 'Checking Email...' : 'Continue'}</span>
                {!loading && <ArrowRight size={16} />}
              </button>

              <p className="text-[11px] text-center leading-relaxed" style={{ color: '#475569' }}>
                New email ID? You can create a password next. Existing user? You will sign in to your private workspace.
              </p>
            </form>
          )}

          {/* STEP 2A: First-Time User -> Create New Password */}
          {step === 'register' && (
            <form onSubmit={handleCreatePassword} noValidate autoComplete="off" className="space-y-4">
              <div className="flex items-center justify-between px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg">
                <div className="flex items-center space-x-2 overflow-hidden">
                  <Mail size={14} className="text-blue-600 flex-shrink-0" />
                  <span className="text-xs font-semibold truncate" style={{ color: '#0f172a' }}>
                    {email}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleChangeEmail}
                  className="text-xs font-semibold flex items-center space-x-1 cursor-pointer ml-2 flex-shrink-0"
                  style={{ color: '#2563eb' }}
                >
                  <ArrowLeft size={12} />
                  <span>Change</span>
                </button>
              </div>

              <div
                className="p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-xs flex items-center space-x-2"
                style={{ color: '#1e40af' }}
              >
                <KeyRound size={15} className="flex-shrink-0" style={{ color: '#2563eb' }} />
                <span className="font-medium" style={{ color: '#1e40af' }}>
                  First-time email! Create a password to secure your workspace.
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 uppercase tracking-wider mb-1.5">
                  Your Name (Optional)
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <UserIcon size={16} />
                  </div>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your name or business name"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-800 uppercase tracking-wider">
                    Create New Password *
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-xs font-medium flex items-center space-x-1 cursor-pointer"
                    style={{ color: '#2563eb' }}
                  >
                    {showPassword ? <EyeOff size={13} /> : <Eye size={13} />}
                    <span>{showPassword ? 'Hide' : 'Show'}</span>
                  </button>
                </div>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock size={16} />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-9 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 uppercase tracking-wider mb-1.5">
                  Confirm Password *
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock size={16} />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Re-enter your password"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg text-sm shadow-md transition disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Creating Password...' : 'Save Password & Continue'}
              </button>
            </form>
          )}

          {/* STEP 2B: Returning User -> Sign In with Email & Password */}
          {step === 'login' && (
            <form onSubmit={handleLogin} noValidate autoComplete="off" className="space-y-5">
              <div className="flex items-center justify-between px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg">
                <div className="flex items-center space-x-2 overflow-hidden">
                  <UserCheck size={14} className="text-emerald-600 flex-shrink-0" />
                  <span className="text-xs font-semibold truncate" style={{ color: '#0f172a' }}>
                    {email}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleChangeEmail}
                  className="text-xs font-semibold flex items-center space-x-1 cursor-pointer ml-2 flex-shrink-0"
                  style={{ color: '#2563eb' }}
                >
                  <ArrowLeft size={12} />
                  <span>Change</span>
                </button>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-800 uppercase tracking-wider">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-xs font-medium flex items-center space-x-1 transition cursor-pointer"
                    style={{ color: '#2563eb' }}
                  >
                    {showPassword ? <EyeOff size={13} /> : <Eye size={13} />}
                    <span>{showPassword ? 'Hide' : 'Show Password'}</span>
                  </button>
                </div>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock size={16} />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="veoma_account_password"
                    required
                    autoFocus
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Enter your password"
                    className="w-full pl-9 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition cursor-pointer"
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg text-sm shadow-md transition disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Signing In...' : 'Sign In to Dashboard'}
              </button>

              <p className="text-[11px] text-center pt-1" style={{ color: '#475569' }}>
                Only your private workspace data will be loaded for this email ID.
              </p>
            </form>
          )}
        </div>

        <div className="bg-slate-50 px-8 py-3 text-center border-t border-slate-200">
          <p className="text-[10px] flex items-center justify-center space-x-1" style={{ color: '#475569' }}>
            <Shield size={12} className="text-blue-600" />
            <span style={{ color: '#475569' }}>Veoma Labs Private Multi-User Workspace Security</span>
          </p>
        </div>
      </div>
    </div>
  );
};
