import type { ComponentProps, ReactNode } from 'react';
import Svg, { Line, Path, Rect } from 'react-native-svg';

/** Community-only icons, drawn like src/components/icons.tsx (24px, 1.8 stroke). */
type Props = ComponentProps<typeof Svg> & { color?: string };
function Base({ children, color = 'currentColor', ...props }: Props & { children: ReactNode }) { return <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>{children}</Svg>; }
export function LockIcon(props: Props) { return <Base {...props}><Rect x="5" y="11" width="14" height="10" rx="2" /><Path d="M8 11V8a4 4 0 0 1 8 0v3" /></Base>; }
export function HashIcon(props: Props) { return <Base {...props}><Line x1="4" y1="9" x2="20" y2="9" /><Line x1="4" y1="15" x2="20" y2="15" /><Line x1="10" y1="3" x2="8" y2="21" /><Line x1="16" y1="3" x2="14" y2="21" /></Base>; }
export function SendIcon(props: Props) { return <Base {...props}><Path d="M5 12h13" /><Path d="m12 5 7 7-7 7" /></Base>; }
export function CloseIcon(props: Props) { return <Base {...props}><Line x1="6" y1="6" x2="18" y2="18" /><Line x1="18" y1="6" x2="6" y2="18" /></Base>; }
