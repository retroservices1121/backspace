// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { QueryClient, QueryClientProvider } from 'react-query';
import CreatePost from '@src/components/CreatePost';
import Loading from '@src/components/Loading';
import AppWelcome from '@src/components/modals/AppWelcome';
import PostViewer from '@src/components/modals/PostViewer';
import useAuthentication from '@src/hooks/useAuthenticate';
import { AuthStatus } from '@src/store/authSlice';
import { isPublicMarketRoute } from '@src/lib/markets/entry';
import { AppLayoutProps } from 'next/app';
import { useRouter } from 'next/router';

import Navigation from 'components/NavigationV2';
import useAttribution from 'hooks/useAttribution';
import { TryCatch } from 'lib/errorHandling';
import { authorizeNotifications } from 'lib/notification';
import ToastContainer from 'lib/ToastContainer';
import { APP } from 'pages';
import DefaultError from 'pages/errors/DefaultError';
import { wrapper } from 'store/store';
import ThemeProvider from 'styles/ThemeProvider';

import 'styles/globals.css';
import 'styles/common.css';

// Give JSON support for BigInts to the app
// See https://github.com/GoogleChromeLabs/jsbi/issues/30
(BigInt.prototype as any).toJSON = function () { return this.toString(); };

const EmptyLayout = ({ children }) => <>{children}</>;

// App shell. useAuthentication restores the Backspace session (refresh
// cookie) and mirrors it into redux.
const AppBody = ({ Component, pageProps } : AppLayoutProps) => {
  useAttribution();
  authorizeNotifications();
  const authState = useAuthentication();
  // Auth routes (login, register, onboarding, etc.) are reachable
  // by definition unauthenticated, so blocking them behind the
  // auth-state Loading splash just flashes the legacy blue logo on
  // every refresh. Let those pages render immediately.
  const router = useRouter();
  const onAuth = router.pathname.startsWith(APP.AUTH.INDEX);
  const onPublicMarkets = isPublicMarketRoute(router.pathname) && authState !== AuthStatus.SignedIn;
  //Remove me eventually
  const queryClient = new QueryClient();
  // useEffect(() => {
  //   const DirectMessage = supabase
  //     .from('DirectMessage')
  //     .on('*', payload => {
  //       console.log('Change received!', payload);
  //     })
  //     .subscribe();
  // }, []);
  // console.log(createAxios(cookie.get(authTokenName)).get('user?id=37'));
  // const [authLoad, setAuthLoad] = useState(true);
  
  /** Explaining the order for the providers:
   * ReduxProvider (via wrapper.withRedux)
   * ThemeProvider depends on ReduxProvider
   * <OBE> PersistGate has LoadingRaw which depends on themeProvider's theme
   */

  //NOTE: This allows for pages to declare thier own layout outside of the navbar
  //Source: https://www.youtube.com/watch?v=69-mnojSa0M
  const Layout = Component.Layout || EmptyLayout;

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TryCatch Fallback={DefaultError}>
          <Navigation>
            {/* Global Modals/Components */}
            {!onPublicMarkets && <><AppWelcome/><PostViewer /><CreatePost /></>}

            {authState === AuthStatus.Unknown && !onAuth && !onPublicMarkets
              ? <Loading loading={true}/>
              : <Layout><Component {...pageProps} /></Layout>
            }
            <ToastContainer/>
          </Navigation>
        </TryCatch>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

const MyApp = ({ Component, pageProps } : AppLayoutProps) => {
  return (
    <div id='root'>
      <AppBody Component={Component} pageProps={pageProps} />
    </div>
  );
};

//Works but slows down every navigation with a server request
// MyApp.getInitialProps = async (appContext) => {
//   const { ctx } = appContext;
//   const { firebaseToken } = cookies(ctx);
//   console.log('firebaseToken is: ', firebaseToken);
//   if (firebaseToken) {
//     try {
//       const headers = buildAuthHeader(firebaseToken);
//       // const result = await fetch(`${serverURL}/api/validate`, { headers }).then((res) => res.json());
//       const result = await fetch('api/validate', { headers }).then((res) => res.json());
//       return { ...result };
//     } catch (e) {
//       console.error(e);
//     }
//   }
//   return {};
// };

export default wrapper.withRedux(MyApp);
