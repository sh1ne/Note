'use client';

import { useState, useEffect } from 'react';

import { auth } from '@/lib/firebase/config';
import { signIn } from '@/lib/firebase/auth';

function continueToNotebook() {
  const next = new URLSearchParams(location.search).get('returnTo');
  const destination =
    next && /^\/[a-z0-9-]+\/[a-z0-9-]+(\?id=[a-zA-Z0-9_-]+)?$/.test(next) ? next : '/notebook';
  location.replace(destination);
}

export default function LoginPage() {
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let live = true;
    void auth.authStateReady().then(
      () => {
        if (!live) return;
        if (auth.currentUser) continueToNotebook();
        else setChecking(false);
      },
      () => {
        if (live) setChecking(false);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (checking) return <div className="p-6">Checking sign-in…</div>;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      // Read native autofill values even if Safari never dispatched a change event.
      const fields = new FormData(e.currentTarget);
      await signIn(String(fields.get('email')), String(fields.get('password')));
      continueToNotebook();
    } catch (err: any) {
      setError(
        navigator.onLine ? 'Unable to sign in. Check your email and password.' : 'Connect to sign in.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center bg-black text-white p-4">
      <div className="w-full max-w-md">
        <img src="/icon-192.png" alt="" width="64" height="64" className="rounded-xl mx-auto mb-4" />
        <h1 className="text-3xl font-bold mb-8 text-center">Noter</h1>
        <form method="post" id="noter-sign-in" onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block mb-2">
              Email
            </label>
            <input
              id="email"
              type="email"
              name="email"
              required
              autoComplete="username"
              className="w-full px-4 py-2 bg-gray-900 border border-gray-700 rounded text-white"
            />
          </div>
          <div>
            <label htmlFor="password" className="block mb-2">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                name="password"
                enterKeyHint="go"
                required
                autoComplete="current-password"
                className="w-full px-4 py-2 bg-gray-900 border border-gray-700 rounded text-white pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-white"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? '👁️' : '👁️‍🗨️'}
              </button>
            </div>
          </div>
          {error && <p className="text-red-500 text-sm">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 bg-white text-black rounded font-semibold disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-gray-400">Private notebook · Owner sign-in only</p>
      </div>
    </div>
  );
}
