import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Copies text and remembers, for ~2 s, which item was copied (`copied`) or failed to copy (`failed`)
 * so rows can show "Copied" / "Could not copy". `copy` never rejects; only a successful copy is
 * announced as copied.
 */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(async (key: string, text: string, announcement = 'Copied') => {
    let ok = false;
    try {
      ok = await Clipboard.setStringAsync(text);
    } catch {
      ok = false;
    }
    if (!mounted.current) return;
    setCopied(ok ? key : null);
    setFailed(ok ? null : key);
    AccessibilityInfo.announceForAccessibility(ok ? announcement : 'Could not copy. Try again.');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { setCopied(null); setFailed(null); }, 2000);
  }, []);

  return { copied, failed, copy };
}
