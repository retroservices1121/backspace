import { useSelector } from 'react-redux';
import FundingPanel from '@src/components/gate/FundingPanel';
import type { RootState } from '@src/store/store';
import Link from 'next/link';

export default function Portfolio() {
  const authId = useSelector((state: RootState) => state.auth.authId);
  return <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 text-ink">
    <h1 className="text-3xl font-bold">Portfolio</h1>
    {authId ? <FundingPanel key={authId} authId={authId} /> : <Link href="/auth/login"><a className="text-brand-2">Sign in to manage your trading wallet</a></Link>}
    <Link href="/markets"><a className="inline-flex rounded-full bg-brand px-5 py-2.5 font-semibold text-white">Browse live markets</a></Link>
  </main>;
}
