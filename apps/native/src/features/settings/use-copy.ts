import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Copies text and remembers which item was copied for ~2 s (for a "Copied" label). */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const copy = useCallback(async (key: string, text: string, announcement = 'Copied') => {
    await Clipboard.setStringAsync(text);
    setCopied(key);
    AccessibilityInfo.announceForAccessibility(announcement);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 2000);
  }, []);

  return { copied, copy };
}
