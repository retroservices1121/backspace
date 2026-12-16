import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { Alert, Linking } from 'react-native';
import { colors } from '@/constants/theme';

/** Opens a web page (terms, privacy) in the in-app browser sheet. */
export async function openWebPage(url: string) {
  try {
    await WebBrowser.openBrowserAsync(url, { controlsColor: colors.brand2, toolbarColor: colors.canvas, presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
  } catch {
    Linking.openURL(url).catch(() => Alert.alert('Could not open the page', url));
  }
}

/** Opens a prepared email. Without a mail app, offers to copy the address instead. */
export async function openMail(mailto: string, address: string) {
  const fallback = () => Alert.alert('No email app found', `Email ${address} from any email app.`, [
    { text: 'Copy address', onPress: () => { void Clipboard.setStringAsync(address); } },
    { text: 'OK', style: 'cancel' },
  ]);
  try {
    if (!(await Linking.canOpenURL(mailto))) return fallback();
    await Linking.openURL(mailto);
  } catch {
    fallback();
  }
}
