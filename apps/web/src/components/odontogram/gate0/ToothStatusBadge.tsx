import React, { useContext } from "react";
import { getStatusBadge, TOOTH_STATUS_MATRIX, type ToothStatusBadgeInfo } from "./ToothStatusBadgeMatrix";
import type { Tooth46LayerFlags } from "./tooth46Types";
import { resolveToothStatusBadge } from "./ToothStatusBadgeResolver";
import { PatientFriendlyBadgeContext, scopeOdontogramId, useOdontogramIdPrefix } from "./OdontogramSharedDefsContext";

export type { ToothStatusBadgeInfo };
export { TOOTH_STATUS_MATRIX, getStatusBadge, resolveToothStatusBadge };

export interface ToothStatusBadgeProps {
	presetId?: string | undefined;
	layers?: Tooth46LayerFlags | undefined;
	cx?: number | undefined;
	cy?: number | undefined;
	r?: number | undefined;
	toothNumber?: number | undefined;
	isDark?: boolean | undefined;
}

export const ToothStatusBadge: React.FC<ToothStatusBadgeProps> = ({
	presetId,
	layers,
	cx = 50,
	cy: cyProp,
	r = 8.5,
	toothNumber,
}) => {
	const prefix = useOdontogramIdPrefix();
	const isPatientFriendly = useContext(PatientFriendlyBadgeContext);
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const badge = resolveToothStatusBadge(presetId, layers, toothNumber);
	const textContent = ((isPatientFriendly || badge.code === "✓") && toothNumber) ? String(toothNumber) : badge.code;
	const isHealthy = badge.code === "✓";
	const cy = cyProp ?? (r > 14 ? 194.5 : (r > 10 ? 176.0 : 160));
	const len = textContent.length;
	const fontSize =
		len === 1
			? r * 1.02
			: len === 2
				? r * 0.90
				: len === 3
					? r * 0.80
					: len === 4
						? r * 0.72
						: r * 0.58;
	const strokeWidth = Math.max(1.0, Number((r * 0.12).toFixed(1)));
	const letterSpacing = len >= 5 ? "-0.04em" : len >= 4 ? "-0.01em" : undefined;
	const pillHalfW = len >= 4 ? r * 1.84 : r * 1.54;
	const pillHalfH = r * 1.08;

	return (
		<g
			id={toothNumber ? sid(`tooth-${toothNumber}-status-badge`) : undefined}
			data-testid="tooth-status-badge"
			data-tooth-number={toothNumber}
			role="status"
			shapeRendering="geometricPrecision"
			opacity={isHealthy ? 0.6 : 1.0}
			className={isHealthy ? "opacity-60 transition-opacity duration-150" : "opacity-100 transition-opacity duration-150"}
		>
			<title>{toothNumber ? `${badge.title} (Зуб ${toothNumber})` : badge.title}</title>
			{len >= 3 ? (
				<rect
					x={cx - pillHalfW}
					y={cy - pillHalfH}
					width={pillHalfW * 2}
					height={pillHalfH * 2}
					rx={pillHalfH}
					fill={badge.bg}
					stroke={badge.border}
					strokeWidth={strokeWidth}
				/>
			) : (
				<circle
					cx={cx}
					cy={cy}
					r={r}
					fill={badge.bg}
					stroke={badge.border}
					strokeWidth={strokeWidth}
				/>
			)}
			<text
				x={cx}
				y={cy + 0.3}
				textAnchor="middle"
				dominantBaseline="central"
				fontSize={fontSize}
				fontWeight="900"
				fontFamily="system-ui, -apple-system, sans-serif"
				letterSpacing={letterSpacing}
				fill={badge.text}
				textRendering="geometricPrecision"
			>
				{textContent}
			</text>
		</g>
	);
};
