import type { ComponentProps, ReactNode } from 'react';
import Svg, { Circle, Line, Path } from 'react-native-svg';
type Props = ComponentProps<typeof Svg> & { color?: string };
function Base({ children, color = 'currentColor', ...props }: Props & { children: ReactNode }) { return <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>{children}</Svg>; }
export function HomeIcon(props: Props) { return <Base {...props}><Path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" /></Base>; }
export function MarketsIcon(props: Props) { return <Base {...props}><Path d="M4 19V9M10 19V5M16 19v-7M22 19H2" /></Base>; }
export function BagIcon(props: Props) { return <Base {...props}><Path d="M6 8h12l1 13H5L6 8Z" /><Path d="M9 8V6a3 3 0 0 1 6 0v2" /></Base>; }
export function CommunitiesIcon(props: Props) { return <Base {...props}><Circle cx="9" cy="8" r="3.5" /><Path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><Path d="M15.5 4.6a3.5 3.5 0 0 1 0 6.8" /><Path d="M17.5 14.2a6.5 6.5 0 0 1 4 5.8" /></Base>; }
export function MessagesIcon(props: Props) { return <Base {...props}><Path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.6A8.5 8.5 0 1 1 21 11.5Z" /></Base>; }
export function UserIcon(props: Props) { return <Base {...props}><Circle cx="12" cy="8" r="4" /><Path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></Base>; }
export function PlusIcon(props: Props) { return <Base {...props}><Line x1="12" y1="5" x2="12" y2="19" /><Line x1="5" y1="12" x2="19" y2="12" /></Base>; }
export function SearchIcon(props: Props) { return <Base {...props}><Circle cx="11" cy="11" r="7" /><Line x1="16" y1="16" x2="21" y2="21" /></Base>; }
export function ArrowLeftIcon(props: Props) { return <Base {...props}><Path d="m15 18-6-6 6-6" /></Base>; }
export function ChevronRightIcon(props: Props) { return <Base {...props}><Path d="m9 18 6-6-6-6" /></Base>; }
export function RefreshIcon(props: Props) { return <Base {...props}><Path d="M20 7v5h-5" /><Path d="M19 12a7 7 0 1 1-2-5" /></Base>; }
export function SparkIcon(props: Props) { return <Base {...props}><Path d="m12 2 1.5 5.5L19 9l-5.5 1.5L12 16l-1.5-5.5L5 9l5.5-1.5L12 2Z" /><Path d="m19 15 .7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z" /></Base>; }
export { LogoMark } from './brand/logo-mark';
export function ReplyIcon(props: Props) { return <Base {...props}><Path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.6A8.5 8.5 0 1 1 21 11.5Z" /></Base>; }
export function RepostIcon(props: Props) { return <Base {...props}><Path d="M17 2l4 4-4 4" /><Path d="M3 11V9a3 3 0 0 1 3-3h15" /><Path d="M7 22l-4-4 4-4" /><Path d="M21 13v2a3 3 0 0 1-3 3H3" /></Base>; }
export function HeartIcon({ filled, ...props }: Props & { filled?: boolean }) { return <Base fill={filled ? props.color : 'none'} {...props}><Path d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8.2 3.4 4.5 7 4.5c2.1 0 3.6 1.2 5 3 1.4-1.8 2.9-3 5-3 3.6 0 5.5 3.7 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2Z" /></Base>; }
export function BookmarkIcon({ filled, ...props }: Props & { filled?: boolean }) { return <Base fill={filled ? props.color : 'none'} {...props}><Path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z" /></Base>; }
export function ShareIcon(props: Props) { return <Base {...props}><Path d="M12 3v13" /><Path d="m7 8 5-5 5 5" /><Path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></Base>; }
export function ViewsIcon(props: Props) { return <Base {...props}><Path d="M4 20V12M10 20V6M16 20v-9M22 20H2" /></Base>; }
export function DotsIcon(props: Props) { return <Base {...props}><Circle cx="5" cy="12" r="1.2" /><Circle cx="12" cy="12" r="1.2" /><Circle cx="19" cy="12" r="1.2" /></Base>; }
export function ImageIcon(props: Props) { return <Base {...props}><Path d="M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" /><Circle cx="8.5" cy="9" r="1.8" /><Path d="m21 16-5-5-9 9" /></Base>; }
export function CloseIcon(props: Props) { return <Base {...props}><Line x1="6" y1="6" x2="18" y2="18" /><Line x1="18" y1="6" x2="6" y2="18" /></Base>; }
export function SettingsIcon(props: Props) { return <Base {...props}><Circle cx="12" cy="12" r="3" /><Path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></Base>; }
export function LogoutIcon(props: Props) { return <Base {...props}><Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><Path d="m16 17 5-5-5-5" /><Line x1="21" y1="12" x2="9" y2="12" /></Base>; }
export function VerifiedIcon(props: Props) { return <Base {...props}><Path d="m12 2 2.4 1.8 3-.1.9 2.9 2.5 1.7-1 2.7 1 2.7-2.5 1.7-.9 2.9-3-.1L12 22l-2.4-1.8-3 .1-.9-2.9-2.5-1.7 1-2.7-1-2.7 2.5-1.7.9-2.9 3 .1Z" /><Path d="m8.5 12 2.5 2.5 4.5-5" /></Base>; }
