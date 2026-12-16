import type { ComponentProps, ReactNode } from 'react';
import Svg, { Circle, Line, Path } from 'react-native-svg';

/** Messages-only icons, drawn like src/components/icons.tsx (24px, 1.8 stroke). */
type Props = ComponentProps<typeof Svg> & { color?: string };
function Base({ children, color = 'currentColor', ...props }: Props & { children: ReactNode }) { return <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>{children}</Svg>; }
export function SendIcon(props: Props) { return <Base {...props}><Path d="M5 12h13" /><Path d="m12 5 7 7-7 7" /></Base>; }
export function CloseIcon(props: Props) { return <Base {...props}><Line x1="6" y1="6" x2="18" y2="18" /><Line x1="18" y1="6" x2="6" y2="18" /></Base>; }
export function CheckIcon(props: Props) { return <Base {...props}><Path d="m5 12.5 4.5 4.5L19 7.5" /></Base>; }
export function MoreIcon(props: Props) { return <Base {...props}><Circle cx="5" cy="12" r="1" /><Circle cx="12" cy="12" r="1" /><Circle cx="19" cy="12" r="1" /></Base>; }
export function ComposeIcon(props: Props) { return <Base {...props}><Path d="M12 20h9" /><Path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></Base>; }
