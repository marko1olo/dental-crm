import React, { useId } from "react";

export const EMPTY_STATE_ILLUSTRATION_KINDS = [
	"schedule",
	"patients",
	"imaging",
	"documents",
	"finance",
	"lab",
	"communications",
	"generic",
] as const;

export type EmptyStateIllustrationKind = (typeof EMPTY_STATE_ILLUSTRATION_KINDS)[number];

export interface EmptyStateIllustrationProps {
	readonly kind?: EmptyStateIllustrationKind | undefined;
	readonly className?: string | undefined;
}

/**
 * 8 thin-line clinical SVG illustrations (< 2 KB each, strokeWidth={1.25}, currentColor).
 * Uses React.useId() sanitized prefixes for all SVG gradient/clip IDs (Mandate 8as).
 */
export const EmptyStateIllustration: React.FC<EmptyStateIllustrationProps> = ({
	kind = "generic",
	className = "w-10 h-10",
}) => {
	const rawId = useId();
	const uid = rawId.replace(/:/g, "");
	const gradId = `dente-es-grad-${kind}-${uid}`;

	const commonProps: React.SVGProps<SVGSVGElement> = {
		viewBox: "0 0 48 48",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.25,
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": true,
		className,
	};

	switch (kind) {
		case "schedule":
			return (
				<svg {...commonProps} data-illustration={kind}>
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<rect x="7" y="10" width="34" height="30" rx="5" fill={`url(#${gradId})`} />
					<path d="M16 6v7M32 6v7M7 18h34" />
					<circle cx="16" cy="26" r="1.5" />
					<circle cx="24" cy="26" r="1.5" />
					<path d="M30 26h5M16 33h10" />
				</svg>
			);

		case "patients":
			return (
				<svg {...commonProps} data-illustration={kind}>
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<rect x="8" y="8" width="32" height="32" rx="6" fill={`url(#${gradId})`} />
					<circle cx="20" cy="20" r="4.5" />
					<path d="M13 33c1.6-3.8 4.4-5.5 7-5.5s5.4 1.7 7 5.5" />
					<path d="M30 18h6M30 24h5M30 30h4" />
				</svg>
			);

		case "imaging":
			return (
				<svg {...commonProps} data-illustration={kind}>
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<rect x="7" y="9" width="34" height="30" rx="4" fill={`url(#${gradId})`} />
					<path d="M14 15v-2h2M32 13h2v2M14 33v2h2M32 35h2v-2" />
					<path d="M19 20c0-2.5 2-4 5-4s5 1.5 5 4c0 3-1.4 4.5-1.6 7.5-.1 1.6-1 2.5-1.8 2.5-.7 0-1.1-1.3-1.6-2.5-.5 1.2-.9 2.5-1.6 2.5-.8 0-1.7-.9-1.8-2.5C20.4 24.5 19 23 19 20Z" />
				</svg>
			);

		case "documents":
			return (
				<svg {...commonProps} data-illustration={kind}>
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<path d="M13 7h15l9 9v25a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" fill={`url(#${gradId})`} />
					<path d="M28 7v9h9M17 22h14M17 28h14M17 34h8" />
				</svg>
			);

		case "finance":
			return (
				<svg {...commonProps} data-illustration={kind}>
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<path d="M12 8h24v32l-4-3-4 3-4-3-4 3-4-3-4 3V8Z" fill={`url(#${gradId})`} />
					<path d="M18 16h12M18 22h8M18 28h12" />
				</svg>
			);

		case "lab":
			return (
				<svg {...commonProps} data-illustration={kind}>
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<path d="M14 21c0-5 4-9 10-9s10 4 10 9l-2 11c-.4 2-2 3-4 3h-8c-2 0-3.6-1-4-3l-2-11Z" fill={`url(#${gradId})`} />
					<path d="M18 18c2 1.2 4 1.2 6 0 2 1.2 4 1.2 6 0M16 39h16" />
				</svg>
			);

		case "communications":
			return (
				<svg {...commonProps} data-illustration={kind}>
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<path d="M9 12a4 4 0 0 1 4-4h22a4 4 0 0 1 4 4v16a4 4 0 0 1-4 4H20l-7 6v-6h-0a4 4 0 0 1-4-4V12Z" fill={`url(#${gradId})`} />
					<path d="M17 17h14M17 23h9" />
				</svg>
			);

		case "generic":
		default:
			return (
				<svg {...commonProps} data-illustration="generic">
					<defs>
						<linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
							<stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
						</linearGradient>
					</defs>
					<rect x="8" y="10" width="32" height="28" rx="5" fill={`url(#${gradId})`} />
					<path d="M8 26h9l3 4h8l3-4h9M17 18h14" />
				</svg>
			);
	}
};
