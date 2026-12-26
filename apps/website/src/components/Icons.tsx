import React from "react";

export interface IconProps {
	readonly className?: string | undefined;
	readonly style?: React.CSSProperties | undefined;
}

const BaseIcon: React.FC<IconProps & { readonly children: React.ReactNode }> = ({
	className = "w-4 h-4 shrink-0",
	style,
	children,
}) => (
	<svg
		xmlns="http://www.w3.org/2000/svg"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		strokeWidth="2"
		strokeLinecap="round"
		strokeLinejoin="round"
		className={className}
		style={style}
		aria-hidden="true"
	>
		{children}
	</svg>
);

export const Check: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M20 6 9 17l-5-5" /></BaseIcon>
);

export const ArrowRight: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></BaseIcon>
);

export const Sparkles: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
	</BaseIcon>
);

export const Menu: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><line x1="4" x2="20" y1="12" y2="12" /><line x1="4" x2="20" y1="6" y2="6" /><line x1="4" x2="20" y1="18" y2="18" /></BaseIcon>
);

export const X: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></BaseIcon>
);

export const Sun: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<circle cx="12" cy="12" r="4" />
		<path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" />
		<path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" />
	</BaseIcon>
);

export const Moon: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></BaseIcon>
);

export const Calculator: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<rect width="16" height="20" x="4" y="2" rx="2" />
		<line x1="8" x2="16" y1="6" y2="6" />
		<line x1="8" x2="8" y1="10" y2="10" /><line x1="12" x2="12" y1="10" y2="10" /><line x1="16" x2="16" y1="10" y2="10" />
		<line x1="8" x2="8" y1="14" y2="14" /><line x1="12" x2="12" y1="14" y2="14" /><line x1="16" x2="16" y1="14" y2="18" />
		<line x1="8" x2="12" y1="18" y2="18" />
	</BaseIcon>
);

export const TrendingUp: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><polyline points="22 7 13.5 15.5 8.5 10.5 2 17" /><polyline points="16 7 22 7 22 13" /></BaseIcon>
);

export const Bell: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></BaseIcon>
);

export const CalendarCheck: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="M8 2v4" /><path d="M16 2v4" /><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M3 10h18" /><path d="m9 16 2 2 4-4" />
	</BaseIcon>
);

export const FileCheck2: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="m3 15 2 2 4-4" />
	</BaseIcon>
);

export const ShieldCheck: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /><path d="m9 12 2 2 4-4" /></BaseIcon>
);

export const Smartphone: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><rect width="14" height="20" x="5" y="2" rx="2" ry="2" /><path d="M12 18h.01" /></BaseIcon>
);

export const CheckCircle2: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></BaseIcon>
);

export const FileText: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M10 9H8" /><path d="M16 13H8" /><path d="M16 17H8" /></BaseIcon>
);

export const Database: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5V19A9 3 0 0 0 21 19V5" /><path d="M3 12A9 3 0 0 0 21 12" /></BaseIcon>
);

export const Lock: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></BaseIcon>
);

export const Stethoscope: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><path d="M11 2v2" /><path d="M5 2v2" /><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1" /><path d="M8 15a6 6 0 0 0 12 0v-3" /><circle cx="20" cy="10" r="2" /></BaseIcon>
);

export const Play: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><polygon points="6 3 20 12 6 21 6 3" /></BaseIcon>
);

export const Server: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}><rect width="20" height="8" x="2" y="2" rx="2" ry="2" /><rect width="20" height="8" x="2" y="14" rx="2" ry="2" /><line x1="6" x2="6.01" y1="6" y2="6" /><line x1="6" x2="6.01" y1="18" y2="18" /></BaseIcon>
);

export const Handshake: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="m11 17 2 2a1 1 0 1 0 3-3" />
		<path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4" />
		<path d="m21 3 1 11h-2" /><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3" /><path d="M3 4h8" />
	</BaseIcon>
);

export const WifiOff: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="M12 20h.01" />
		<path d="M8.5 16.429a5 5 0 0 1 7 0" />
		<path d="M5 12.859a10 10 0 0 1 5.17-2.69" />
		<path d="M19 12.859a10 10 0 0 0-2.007-1.523" />
		<path d="M2 8.82a15 15 0 0 1 4.177-2.643" />
		<path d="M22 8.82a15 15 0 0 0-11.288-3.764" />
		<path d="m2 2 20 20" />
	</BaseIcon>
);

export const MinusCircle: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<circle cx="12" cy="12" r="10" />
		<path d="M8 12h8" />
	</BaseIcon>
);

export const Mic: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
		<path d="M19 10v2a7 7 0 0 1-14 0v-2" />
		<line x1="12" x2="12" y1="19" y2="22" />
	</BaseIcon>
);

export const Building2: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
		<path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
		<path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
		<path d="M10 6h4" /><path d="M10 10h4" /><path d="M10 14h4" /><path d="M10 18h4" />
	</BaseIcon>
);

export const Layers: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z" />
		<path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65" />
		<path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65" />
	</BaseIcon>
);

export const Download: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
		<polyline points="7 10 12 15 17 10" />
		<line x1="12" x2="12" y1="15" y2="3" />
	</BaseIcon>
);

export const Monitor: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<rect width="20" height="14" x="2" y="3" rx="2" />
		<line x1="8" x2="16" y1="21" y2="21" />
		<line x1="12" x2="12" y1="17" y2="21" />
	</BaseIcon>
);

export const HardDrive: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<line x1="22" x2="2" y1="12" y2="12" />
		<path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
		<line x1="6" x2="6.01" y1="16" y2="16" />
		<line x1="10" x2="10.01" y1="16" y2="16" />
	</BaseIcon>
);

export const Globe: React.FC<IconProps> = (p) => (
	<BaseIcon {...p}>
		<circle cx="12" cy="12" r="10" />
		<path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
		<path d="M2 12h20" />
	</BaseIcon>
);
