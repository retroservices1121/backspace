import { OwnProfileScreen } from '@/features/profiles/own-profile-screen';

/** Only reachable when the auth gate is `ready` (signed in with a Backspace profile). */
export default function ProfileTab() {
  return <OwnProfileScreen />;
}
