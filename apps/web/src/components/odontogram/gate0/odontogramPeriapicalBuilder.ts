/**
 * DENTE Dental CRM — Dynamic Periapical Lesion Geometry Builder (Wave W57B)
 * Generates organic granuloma, radicular cyst, and apical resorption SVG paths
 * directly from live root apex coordinates — zero manual cx/cy drift.
 */

export interface ApexPoint {
	readonly x: number;
	readonly y: number;
}

export interface GranulomaPaths {
	readonly core: string;
	readonly capsuleRim: string;
}

export interface RadicularCystPaths {
	readonly lumen: string;
	readonly corticalRim: string;
}

export interface Tooth46RadicularCystPaths {
	readonly lumen: string;
	readonly corticalBorder: string;
	readonly corticalInnerGlow: string;
	readonly trabeculaeSpicules: readonly string[];
}

export interface ApicalResorptionPaths {
	readonly bluntedApexCrater: string;
	readonly howshipLacunae: readonly string[];
	readonly resorptionHalo: string;
	readonly amputationMask: string;
}

function f(n: number): string {
	return Number(n.toFixed(1)).toString();
}

function organicOval(cx: number, cy: number, rx: number, ry: number): string {
	const kx = rx * 0.58;
	const ky = ry * 0.56;
	return (
		`M ${f(cx)},${f(cy - ry)} ` +
		`C ${f(cx + kx)},${f(cy - ry)} ${f(cx + rx)},${f(cy - ky)} ${f(cx + rx)},${f(cy)} ` +
		`C ${f(cx + rx)},${f(cy + ky)} ${f(cx + kx)},${f(cy + ry)} ${f(cx)},${f(cy + ry)} ` +
		`C ${f(cx - kx)},${f(cy + ry)} ${f(cx - rx)},${f(cy + ky)} ${f(cx - rx)},${f(cy)} ` +
		`C ${f(cx - rx)},${f(cy - ky)} ${f(cx - kx)},${f(cy - ry)} ${f(cx)},${f(cy - ry)} Z`
	);
}

/**
 * Builds circumscribed periapical granuloma hugging the root apex.
 * Upper teeth shift lesion center slightly apically (y - 1.5), lower teeth (y + 1.5).
 */
export function buildGranulomaFromApex(
	apex: ApexPoint,
	isUpper: boolean,
	rx = 9.0,
	ry = 8.0,
): GranulomaPaths {
	const cy = isUpper ? apex.y - 1.5 : apex.y - 0.5;
	return {
		core: organicOval(apex.x, cy, rx, ry),
		capsuleRim: organicOval(apex.x, cy, rx + 1.8, ry + 1.6),
	};
}

/**
 * Builds radicular cyst lumen & hyperostotic cortical rim hugging the root apex.
 */
export function buildRadicularCystFromApex(
	apex: ApexPoint,
	isUpper: boolean,
	rx = 10.5,
	ry = 9.0,
): RadicularCystPaths {
	const cy = isUpper ? apex.y - 1.5 : apex.y - 0.5;
	return {
		lumen: organicOval(apex.x, cy, rx, ry),
		corticalRim: organicOval(apex.x, cy, rx + 1.6, ry + 1.4),
	};
}

/**
 * Builds detailed radicular cyst with subtle trabecular spicules for Tooth 46 standard view.
 */
export function buildDetailedRadicularCyst(
	apex: ApexPoint,
	isUpper: boolean,
	rx = 10.5,
	ry = 9.2,
): Tooth46RadicularCystPaths {
	const cy = isUpper ? apex.y - 1.5 : apex.y - 0.5;
	return {
		lumen: organicOval(apex.x, cy, rx, ry),
		corticalBorder: organicOval(apex.x, cy, rx + 1.4, ry + 1.2),
		corticalInnerGlow: organicOval(apex.x, cy, rx - 0.8, ry - 0.8),
		trabeculaeSpicules: [
			`M ${f(apex.x + rx)},${f(cy - 3.5)} C ${f(apex.x + rx + 1.2)},${f(cy - 4.0)} ${f(apex.x + rx + 2.0)},${f(cy - 2.2)} ${f(apex.x + rx + 1.8)},${f(cy - 1.0)}`,
			`M ${f(apex.x + rx - 1.5)},${f(cy + 4.5)} C ${f(apex.x + rx)},${f(cy + 5.5)} ${f(apex.x + rx + 0.8)},${f(cy + 6.8)} ${f(apex.x + rx + 0.2)},${f(cy + 7.5)}`,
			`M ${f(apex.x - rx)},${f(cy - 3.5)} C ${f(apex.x - rx - 1.2)},${f(cy - 4.0)} ${f(apex.x - rx - 2.0)},${f(cy - 2.2)} ${f(apex.x - rx - 1.8)},${f(cy - 1.0)}`,
			`M ${f(apex.x - rx + 1.5)},${f(cy + 4.5)} C ${f(apex.x - rx)},${f(cy + 5.5)} ${f(apex.x - rx - 0.8)},${f(cy + 6.8)} ${f(apex.x - rx - 0.2)},${f(cy + 7.5)}`,
		],
	};
}

/**
 * Builds scalloped apical root resorption crater & Howship's lacunae at lower root apex.
 */
export function buildLowerApicalResorption(apex: ApexPoint): ApicalResorptionPaths {
	const cutY = apex.y - 11.5;
	const x = apex.x;
	return {
		bluntedApexCrater:
			`M ${f(x - 7.5)},${f(cutY)} C ${f(x - 5.0)},${f(cutY + 3.0)} ${f(x - 2.0)},${f(cutY + 2.5)} ${f(x - 0.2)},${f(cutY + 1.0)} ` +
			`C ${f(x + 1.5)},${f(cutY + 3.5)} ${f(x + 4.0)},${f(cutY + 2.5)} ${f(x + 6.2)},${f(cutY - 0.5)} Z`,
		howshipLacunae: [
			`M ${f(x - 6.5)},${f(cutY - 0.5)} C ${f(x - 5.2)},${f(cutY + 1.7)} ${f(x - 3.5)},${f(cutY + 1.3)} ${f(x - 2.8)},${f(cutY + 0.1)}`,
			`M ${f(x - 2.2)},${f(cutY + 0.1)} C ${f(x - 0.8)},${f(cutY + 2.7)} ${f(x + 1.2)},${f(cutY + 1.7)} ${f(x + 1.8)},${f(cutY + 0.1)}`,
			`M ${f(x + 2.4)},${f(cutY + 0.1)} C ${f(x + 3.6)},${f(cutY + 2.1)} ${f(x + 5.2)},${f(cutY + 1.1)} ${f(x + 5.8)},${f(cutY - 0.5)}`,
		],
		resorptionHalo:
			`M ${f(x - 9.5)},${f(cutY - 3.5)} C ${f(x - 5.5)},${f(cutY + 6.0)} ${f(x + 4.0)},${f(cutY + 6.0)} ${f(x + 8.5)},${f(cutY - 3.5)} ` +
			`C ${f(x + 10.5)},${f(cutY + 9.0)} ${f(x - 11.5)},${f(cutY + 9.0)} ${f(x - 9.5)},${f(cutY - 3.5)} Z`,
		amputationMask:
			`M ${f(x - 8.5)},${f(cutY)} C ${f(x - 5.0)},${f(cutY + 3.5)} ${f(x + 3.5)},${f(cutY + 3.5)} ${f(x + 7.0)},${f(cutY - 0.5)} ` +
			`L ${f(x + 7.0)},${f(apex.y + 3.0)} L ${f(x - 8.5)},${f(apex.y + 3.0)} Z`,
	};
}
