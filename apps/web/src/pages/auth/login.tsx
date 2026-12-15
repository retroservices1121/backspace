// Login — port of welcomeui's split-screen design. Desktop has a
// pitch panel on the left (brand-purple gradient + grid overlay +
// three feature cards) and an auth card on the right with email,
// Google and Apple entry points. Mobile stacks
// the same auth card under a centered brand block.
//
// The auth card is <SignInCard />: email + one-time code, Google and
// Apple, all on Backspace's own sign-in (lib/auth/client.ts).

import React, { useEffect } from 'react';
import { ReactLayoutComponentType } from 'react-layout';
import useAuthentication from '@src/hooks/useAuthenticate';
import { AuthStatus } from '@src/store/authSlice';
import SignInCard from '@src/components/Auth/SignInCard';
import AuthLayout from 'layouts/authLayout';
import { useRouter } from 'next/router';
import { afterSignIn, marketsOnboarding } from '@src/lib/markets/entry';
import { useAppSelector } from 'store/store';

import { setPageTitle } from 'store/appSlice';
import { useAppDispatch } from 'store/store';

const pageTitle = 'Sign in';

const Login: ReactLayoutComponentType = () => {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const authStatus = useAuthentication();
  const { state: userState, fetchAttempted, bootstrapping } = useAppSelector((state) => state.user);

  useEffect(() => { dispatch(setPageTitle(pageTitle)); }, []);

  useEffect(() => {
    if (router.isReady && authStatus === AuthStatus.SignedIn && fetchAttempted && !bootstrapping) {
      router.replace(userState?.onboarded === true
        ? afterSignIn(router.query.next)
        : marketsOnboarding(router.pathname, router.query.next));
    }
  }, [authStatus, fetchAttempted, bootstrapping, userState?.onboarded, router.isReady, router.query.next]);

  return (
    <div
      className="
        relative min-h-screen w-full
        font-display text-ink bg-canvas
        lg:grid lg:grid-cols-[1.05fr_minmax(0,1fr)]
      "
    >
      {/* ─── Left panel (desktop only): pitch + feature cards ─── */}
      <aside
        className="
          relative hidden lg:flex flex-col justify-between
          px-12 py-10 overflow-hidden
        "
        style={{
          background: [
            'radial-gradient(circle at 25% 25%, rgba(88,34,251,0.55), transparent 55%)',
            'radial-gradient(circle at 80% 70%, rgba(255,136,0,0.32), transparent 55%)',
            'linear-gradient(180deg, #0c0a16 0%, #08070d 100%)',
          ].join(','),
        }}
      >
        {/* Grid overlay */}
        <div
          aria-hidden
          className="absolute inset-0 opacity-30 pointer-events-none"
          style={{
            backgroundImage: [
              'linear-gradient(to right, rgba(255,255,255,0.06) 1px, transparent 1px)',
              'linear-gradient(to bottom, rgba(255,255,255,0.06) 1px, transparent 1px)',
            ].join(','),
            backgroundSize: '40px 40px',
          }}
        />

        <div className="relative flex items-center gap-2.5">
          <img
            src="/webui/backspace-icon.png"
            alt=""
            className="w-9 h-9 rounded-lg shadow-[0_20px_40px_-10px_rgba(88,34,251,0.45)]"
          />
          <span className="text-[20px] font-bold tracking-[-0.01em] text-ink">
            backspace
          </span>
        </div>

        <div className="relative max-w-[560px]">
          <div className="inline-flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-brand-2">
            <span className="w-1.5 h-1.5 rounded-full bg-brand-2 shadow-[0_0_0_3px_rgba(123,76,255,0.2)]" />
            Backspace
          </div>
          <h1 className="mt-3 text-[56px] xl:text-[64px] font-bold leading-[1.02] tracking-[-0.025em] text-ink">
            Every conversation has a{' '}
            <em
              className="not-italic"
              style={{
                background: 'linear-gradient(135deg, #7B4CFF 0%, #FF8800 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                fontStyle: 'italic',
                fontWeight: 500,
              }}
            >
              home.
            </em>
          </h1>
          <p className="mt-4 max-w-[48ch] text-[15px] leading-snug text-ink-2">
            Follow people you trust, share your ideas, and find communities that interest you.
          </p>

          <div className="mt-7 flex flex-col gap-2.5 max-w-[460px]">
            <FeatureCard
              title="Share your take"
              sub="Start a discussion with a post or respond to someone else."
              icon={<MarketIcon />}
            />
            <FeatureCard
              title="Discover new voices"
              sub="Follow people whose ideas make you think."
              icon={<SparkIcon />}
            />
            <FeatureCard
              title="Communities"
              sub="Channels for the people you actually want to argue with."
              icon={<CommIcon />}
            />
          </div>
        </div>

        <div className="relative flex items-center gap-3 text-[11px] font-mono text-ink-3">
          <span>v0.4 beta</span>
        </div>
      </aside>

      {/* ─── Right panel: auth card (desktop) / full screen (mobile) ─── */}
      <section
        className="
          relative flex items-center justify-center
          px-6 py-10 sm:px-8
          min-h-screen
        "
        style={{
          background:
            'linear-gradient(180deg, #0c0a16 0%, #08070d 100%)',
        }}
      >
        <div className="w-full max-w-[440px]">
          {/* Mobile-only top brand block (the left panel is hidden) */}
          <div className="lg:hidden mb-6 flex flex-col items-center text-center">
            <div className="flex items-center gap-2.5">
              <img
                src="/webui/backspace-icon.png"
                alt=""
                className="w-9 h-9 rounded-lg"
              />
              <span className="text-[20px] font-bold tracking-[-0.01em] text-ink">
                backspace
              </span>
            </div>
            <h1 className="mt-5 text-[32px] font-bold leading-tight tracking-[-0.02em] text-ink">
              Every conversation has a{' '}
              <em
                className="not-italic"
                style={{
                  background: 'linear-gradient(135deg, #7B4CFF 0%, #FF8800 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  fontStyle: 'italic',
                  fontWeight: 500,
                }}
              >
                home.
              </em>
            </h1>
            <p className="mt-2 text-[14px] text-ink-2 max-w-[34ch]">
              Sign in to claim your handle and join the conversation.
            </p>
          </div>

          <div className="hidden lg:block">
            <h2 className="mt-4 text-[34px] font-bold leading-tight tracking-[-0.02em] text-ink">
              Sign in to{' '}
              <em
                className="not-italic"
                style={{
                  background: 'linear-gradient(135deg, #7B4CFF 0%, #FF8800 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  fontStyle: 'italic',
                  fontWeight: 500,
                }}
              >
                Backspace.
              </em>
            </h2>
            <p className="mt-2 text-[14px] text-ink-2">
              Use your email, Apple or Google.
            </p>
          </div>

          <SignInCard disabled={authStatus === AuthStatus.SignedIn} />

          <p className="mt-5 text-[11.5px] text-ink-3 leading-relaxed">
            By continuing, you agree to our{' '}
            <a href="#tos" className="text-ink-2 underline hover:text-ink">Terms</a>
            {' '}and{' '}
            <a href="#priv" className="text-ink-2 underline hover:text-ink">Privacy Policy</a>.
            <br />New here? Your account is created automatically.
          </p>

        </div>
      </section>
    </div>
  );
};

// Replaces the legacy AuthLayout entirely — bare passthrough so the
// Login page owns the full chrome. (The Navigation router in
// _app.tsx detects onAuth routes and skips the desktop shell, so
// the login lands with no LeftNav/RightRail.)
const BareLayout: React.FC = ({ children }) => <>{children}</>;
(Login as any).Layout = BareLayout;
// Kept import to preserve route compatibility — if Layout is ever
// re-required we can switch back without touching imports.
void AuthLayout;

export default Login;

// ─── pieces ───────────────────────────────────────────────────────

function FeatureCard({
  icon, title, sub,
}: { icon: React.ReactNode; title: string; sub: string }) {
  return (
    <div
      className="
        flex items-start gap-3 px-4 py-3.5 rounded-[12px]
        border border-line bg-surface/50 backdrop-blur-md
      "
    >
      <span className="flex-none w-[34px] h-[34px] rounded-[8px] bg-brand-soft text-brand-2 flex items-center justify-center">
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[14px] font-semibold text-ink">{title}</div>
        <div className="text-[12px] text-ink-3 mt-0.5 leading-snug">{sub}</div>
      </div>
    </div>
  );
}


const MarketIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>
);
const CommIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="9" r="3" /><circle cx="17" cy="11" r="2.5" /><path d="M3 19c0-3 2.5-5 6-5s6 2 6 5" /><path d="M14 18c0-2 2-3 3-3s3 1 3 3" /></svg>
);
const SparkIcon = ({ small }: { small?: boolean }) => (
  <svg viewBox="0 0 24 24" width={small ? 14 : 18} height={small ? 14 : 18} fill="currentColor"><path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7z" /></svg>
);

