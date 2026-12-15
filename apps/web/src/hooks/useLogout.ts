// The one correct logout path. Tears down the wallet-provider session
// first, then clears local redux state. useAuthenticate observes the
// resulting !authenticated state and handles cookie removal + the
// redirect to /auth/login.
//
// Dispatching the redux `logout` thunk on its own is NOT a logout: the
// wallet-provider session stays alive and useAuthenticate logs the
// user straight back in on the next render. Always go through this
// hook.
//
// Uses the provider-agnostic useWallet(), whose logout revokes the
// Backspace session server-side and closes the embedded wallet.
import { toast } from 'react-toastify';
import { useWallet } from '@src/lib/wallet';
import { useAppDispatch } from '@src/store/store';
import { logout } from '@src/store/userSlice';

export default function useLogout() {
  const dispatch = useAppDispatch();
  const { logout: walletLogout } = useWallet();

  return async (reason: string = 'user logout') => {
    try {
      await walletLogout();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Sign out failed. Reload to retry.');
    } finally {
      dispatch(logout(reason));
    }
  };
}
