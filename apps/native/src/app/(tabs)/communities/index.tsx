import { CommunitiesScreen } from '@/features/communities/communities-screen';

/** My communities + Discover (trending). Only reachable when the auth gate is `ready`. */
export default function CommunitiesRoute() {
  return <CommunitiesScreen />;
}
