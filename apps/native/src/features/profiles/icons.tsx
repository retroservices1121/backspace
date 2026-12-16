import type { ComponentProps, ReactNode } from 'react';
import Svg, { Circle, Path } from 'react-native-svg';

type Props = ComponentProps<typeof Svg> & { color?: string };

function Base({ children, color = 'currentColor', ...props }: Props & { children: ReactNode }) {
  return <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>{children}</Svg>;
}

export function GearIcon(props: Props) {
  return <Base {...props}><Circle cx="12" cy="12" r="3" /><Path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></Base>;
}

export function VerifiedBadge({ color, size = 18 }: { color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityLabel="Verified">
    <Path fill={color} d="M12 2.5 14.4 4l2.8-.2.9 2.7 2.3 1.6-.8 2.7.8 2.7-2.3 1.6-.9 2.7-2.8-.2L12 21.5 9.6 20l-2.8.2-.9-2.7-2.3-1.6.8-2.7-.8-2.7 2.3-1.6.9-2.7 2.8.2Z" />
    <Path d="m8.5 12.2 2.3 2.3 4.7-4.9" stroke="#08070D" strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

export function HeartIcon({ filled, ...props }: Props & { filled?: boolean }) {
  return <Base {...props} fill={filled ? props.color : 'none'}><Path d="M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 1 0-7.1 7.1l1.7 1.7L12 21.5l7.1-7.1 1.7-1.7a5 5 0 0 0 0-7.1Z" /></Base>;
}

export function ReplyIcon(props: Props) {
  return <Base {...props}><Path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.6A8.5 8.5 0 1 1 21 11.5Z" /></Base>;
}

export function RepostIcon(props: Props) {
  return <Base {...props}><Path d="m17 2 4 4-4 4" /><Path d="M3 11V9a3 3 0 0 1 3-3h15" /><Path d="m7 22-4-4 4-4" /><Path d="M21 13v2a3 3 0 0 1-3 3H3" /></Base>;
}

export function CameraIcon(props: Props) {
  return <Base {...props}><Path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" /><Circle cx="12" cy="13" r="4" /></Base>;
}

export function CloseIcon(props: Props) {
  return <Base {...props}><Path d="M18 6 6 18M6 6l12 12" /></Base>;
}

export function BookmarkIcon({ filled, ...props }: Props & { filled?: boolean }) {
  return <Base {...props} fill={filled ? props.color : 'none'}><Path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4.5L5 21V4.5a1 1 0 0 1 1-1Z" /></Base>;
}

export function PlayIcon({ color = '#fff', size = 22 }: { color?: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24"><Path fill={color} d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.2-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5Z" /></Svg>;
}
