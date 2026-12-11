import { Redirect } from 'expo-router';
import { FundingScreen } from '@/features/markets/funding-screen';
import { FEATURE_MARKETS } from '@/lib/flags';

export default function FundingRoute() {
  return FEATURE_MARKETS ? <FundingScreen /> : <Redirect href="/" />;
}
