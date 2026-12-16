import type { ComponentProps, ReactNode } from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

type Props = ComponentProps<typeof Svg> & { color?: string };
function Base({ children, color = 'currentColor', ...props }: Props & { children: ReactNode }) {
  return <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>{children}</Svg>;
}

export function GearIcon(props: Props) { return <Base {...props}><Circle cx="12" cy="12" r="3" /><Path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></Base>; }
export function ShieldIcon(props: Props) { return <Base {...props}><Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /></Base>; }
export function WalletIcon(props: Props) { return <Base {...props}><Rect x="3" y="6" width="18" height="14" rx="2" /><Path d="M3 10h18" /><Path d="M16 15h2" /></Base>; }
export function CopyIcon(props: Props) { return <Base {...props}><Rect x="9" y="9" width="12" height="12" rx="2" /><Path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></Base>; }
export function DocumentIcon(props: Props) { return <Base {...props}><Path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><Path d="M14 3v5h5" /><Path d="M9 13h6M9 17h6" /></Base>; }
export function MailIcon(props: Props) { return <Base {...props}><Rect x="3" y="5" width="18" height="14" rx="2" /><Path d="m3 7 9 6 9-6" /></Base>; }
export function PencilIcon(props: Props) { return <Base {...props}><Path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /></Base>; }
export function LogoutIcon(props: Props) { return <Base {...props}><Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><Path d="m16 17 5-5-5-5" /><Path d="M21 12H9" /></Base>; }
export function MoonIcon(props: Props) { return <Base {...props}><Path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></Base>; }
export function SunIcon(props: Props) { return <Base {...props}><Circle cx="12" cy="12" r="4" /><Path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></Base>; }
export function BellIcon(props: Props) { return <Base {...props}><Path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><Path d="M13.7 21a2 2 0 0 1-3.4 0" /></Base>; }
export function IdCardIcon(props: Props) { return <Base {...props}><Rect x="3" y="5" width="18" height="14" rx="2" /><Circle cx="9" cy="11" r="2" /><Path d="M6 16a3 3 0 0 1 6 0" /><Path d="M15 10h3M15 14h3" /></Base>; }
export function CheckIcon(props: Props) { return <Base {...props}><Path d="m5 12 5 5L20 7" /></Base>; }
