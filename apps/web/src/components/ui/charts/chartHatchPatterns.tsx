import React from "react";

export type ChartHatchPatternKind =
	| "solid"
	| "diagonal"
	| "reverseDiagonal"
	| "dots"
	| "crosshatch"
	| "horizontal"
	| "vertical";

export const DEFAULT_CHART_HATCH_CYCLE: readonly ChartHatchPatternKind[] = [
	"diagonal",
	"dots",
	"reverseDiagonal",
	"horizontal",
	"crosshatch",
	"vertical",
];

export interface ChartHatchPatternItem {
	readonly idSuffix: string;
	readonly color: string;
	readonly pattern: ChartHatchPatternKind;
}

export function resolveHatchPatternKind(
	index: number,
	explicit?: ChartHatchPatternKind | undefined,
): ChartHatchPatternKind {
	if (explicit) return explicit;
	return DEFAULT_CHART_HATCH_CYCLE[index % DEFAULT_CHART_HATCH_CYCLE.length] ?? "diagonal";
}

export function buildChartHatchPatternId(uid: string, idSuffix: string): string {
	const safeSuffix = idSuffix.replace(/[^a-zA-Z0-9_-]/g, "_");
	return `${uid}-hatch-${safeSuffix}`;
}

export const ChartHatchPatterns: React.FC<{
	readonly uid: string;
	readonly items: readonly ChartHatchPatternItem[];
}> = ({ uid, items }) => {
	return (
		<>
			{items.map((item) => {
				if (item.pattern === "solid") return null;
				const patternId = buildChartHatchPatternId(uid, item.idSuffix);
				return (
					<pattern
						key={patternId}
						id={patternId}
						width={8}
						height={8}
						patternUnits="userSpaceOnUse"
					>
						<rect width={8} height={8} fill={item.color} fillOpacity={0.9} />
						{item.pattern === "diagonal" ? (
							<path
								d="M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4"
								stroke="var(--paper)"
								strokeOpacity={0.38}
								strokeWidth={1.5}
							/>
						) : null}
						{item.pattern === "reverseDiagonal" ? (
							<path
								d="M-2,6 l4,4 M0,0 l8,8 M6,-2 l4,4"
								stroke="var(--paper)"
								strokeOpacity={0.38}
								strokeWidth={1.5}
							/>
						) : null}
						{item.pattern === "dots" ? (
							<>
								<circle cx={2} cy={2} r={1.1} fill="var(--paper)" fillOpacity={0.45} />
								<circle cx={6} cy={6} r={1.1} fill="var(--paper)" fillOpacity={0.45} />
							</>
						) : null}
						{item.pattern === "crosshatch" ? (
							<path
								d="M0,4 H8 M4,0 V8"
								stroke="var(--paper)"
								strokeOpacity={0.34}
								strokeWidth={1.1}
							/>
						) : null}
						{item.pattern === "horizontal" ? (
							<path
								d="M0,2 H8 M0,6 H8"
								stroke="var(--paper)"
								strokeOpacity={0.36}
								strokeWidth={1.4}
							/>
						) : null}
						{item.pattern === "vertical" ? (
							<path
								d="M2,0 V8 M6,0 V8"
								stroke="var(--paper)"
								strokeOpacity={0.36}
								strokeWidth={1.4}
							/>
						) : null}
					</pattern>
				);
			})}
		</>
	);
};
