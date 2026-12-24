/**
 * DENTE DENTAL CRM — Clinical Measurements, FDI Anatomy & Radiation Dosimetry
 * Gauss Shoelace periapical lesion area, curved canal working length, angles, FDI teeth, DAP radiation.
 */

import {
	formatInClinicTz,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type { ViewerPoint2D } from "./types.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";

/**
 * Standard adult FDI tooth numbers partitioned by quadrants.
 */
export const FDI_QUADRANTS = {
	q1_upper_right: ["18", "17", "16", "15", "14", "13", "12", "11"],
	q2_upper_left: ["21", "22", "23", "24", "25", "26", "27", "28"],
	q3_lower_left: ["38", "37", "36", "35", "34", "33", "32", "31"],
	q4_lower_right: ["41", "42", "43", "44", "45", "46", "47", "48"],
} as const;

/** All 32 permanent teeth */
export const ALL_FDI_TEETH = [
	...FDI_QUADRANTS.q1_upper_right,
	...FDI_QUADRANTS.q2_upper_left,
	...FDI_QUADRANTS.q3_lower_left,
	...FDI_QUADRANTS.q4_lower_right,
] as const;

/** Checks if string is a valid FDI permanent tooth number */
export function isValidFdiTooth(code: string): boolean {
	const num = Number.parseInt(code, 10);
	if (Number.isNaN(num)) return false;
	const quadrant = Math.floor(num / 10);
	const toothIndex = num % 10;
	return quadrant >= 1 && quadrant <= 4 && toothIndex >= 1 && toothIndex <= 8;
}

/** Standard anatomical names of teeth for tooltip and patient presentation */
export const TOOTH_ANATOMICAL_NAMES: Record<string, string> = {
	"11": "Центральный резец ВЧ справа",
	"12": "Боковой резец ВЧ справа",
	"13": "Клык ВЧ справа",
	"14": "Первый премоляр ВЧ справа",
	"15": "Второй премоляр ВЧ справа",
	"16": "Первый моляр ВЧ справа",
	"17": "Второй моляр ВЧ справа",
	"18": "Третий моляр (зуб мудрости) ВЧ справа",
	"21": "Центральный резец ВЧ слева",
	"22": "Боковой резец ВЧ слева",
	"23": "Клык ВЧ слева",
	"24": "Первый премоляр ВЧ слева",
	"25": "Второй премоляр ВЧ слева",
	"26": "Первый моляр ВЧ слева",
	"27": "Второй моляр ВЧ слева",
	"28": "Третий моляр (зуб мудрости) ВЧ слева",
	"31": "Центральный резец НЧ слева",
	"32": "Боковой резец НЧ слева",
	"33": "Клык НЧ слева",
	"34": "Первый премоляр НЧ слева",
	"35": "Второй премоляр НЧ слева",
	"36": "Первый моляр НЧ слева",
	"37": "Второй моляр НЧ слева",
	"38": "Третий моляр (зуб мудрости) НЧ слева",
	"41": "Центральный резец НЧ справа",
	"42": "Боковой резец НЧ справа",
	"43": "Клык НЧ справа",
	"44": "Первый премоляр НЧ справа",
	"45": "Второй премоляр НЧ справа",
	"46": "Первый моляр НЧ справа",
	"47": "Второй моляр НЧ справа",
	"48": "Третий моляр (зуб мудрости) НЧ справа",
};

/**
 * Calculates Dose Area Product (DAP) in dGy*cm² per SanPiN 2.6.1.1192-03 and EzDent-i standard.
 * Standard dental cone field area ~12.5 cm² (circular cone diameter ~4 cm).
 */
export function calculateDapDose(
	voltageKv: number,
	currentMa: number,
	exposureSec: number,
	fieldAreaCm2 = 12.5,
): number {
	if (voltageKv <= 0 || currentMa <= 0 || exposureSec <= 0) return 0.0;
	// Typical dental tube output factor: ~0.00343 dGy / (mA*s) at 60-70 kVp
	const airKermaDgy = (voltageKv / 65.0) * (voltageKv / 65.0) * currentMa * exposureSec * 0.00343;
	const dap = airKermaDgy * fieldAreaCm2;
	return Number(dap.toFixed(4));
}

/**
 * Formats Dose Area Product (DAP) matching EzDent-i radiation reporting standard.
 * Example: "0,024 dGy*Cm^2[DAP]"
 */
export function formatRadiationDap(dapDgyCm2: number): string {
	const formattedNum = dapDgyCm2.toFixed(3).replace(".", ",");
	return `${formattedNum} dGy*Cm^2[DAP]`;
}

/**
 * Calculates curved anatomical length (e.g. root canal working length WL)
 * through an arbitrary polyline of points.
 */
export function calculateCurvedCanalLengthMm(
	points: readonly ViewerPoint2D[],
	mmPerPixel: number,
): number {
	if (points.length < 2) return 0;
	let totalPx = 0;
	for (let i = 1; i < points.length; i++) {
		const p1 = points[i - 1];
		const p2 = points[i];
		if (!p1 || !p2) continue;
		totalPx += Math.hypot(p2.x - p1.x, p2.y - p1.y);
	}
	const totalMm = totalPx * mmPerPixel;
	return Number(totalMm.toFixed(2));
}

/**
 * Calculates angle in degrees subtended at vertex by two arms.
 * Used for tooth axis inclination, implant divergence, and canal curvature (Schneider angle).
 */
export function calculateViewerAngleDegrees(
	vertex: ViewerPoint2D,
	arm1: ViewerPoint2D,
	arm2: ViewerPoint2D,
): number {
	const v1x = arm1.x - vertex.x;
	const v1y = arm1.y - vertex.y;
	const v2x = arm2.x - vertex.x;
	const v2y = arm2.y - vertex.y;

	const mag1 = Math.hypot(v1x, v1y);
	const mag2 = Math.hypot(v2x, v2y);
	if (mag1 === 0 || mag2 === 0) return 0;

	const dot = v1x * v2x + v1y * v2y;
	const cosTheta = Math.max(-1.0, Math.min(1.0, dot / (mag1 * mag2)));
	const radians = Math.acos(cosTheta);
	const degrees = (radians * 180.0) / Math.PI;
	return Number(degrees.toFixed(1));
}

/**
 * Calculates periapical lesion / cyst contour area in mm² using the Gauss Shoelace formula.
 * A = 0.5 * |sum_{i=0}^{n-1} (x_i * y_{i+1} - x_{i+1} * y_i)| * (mmPerPixel)^2
 */
export function calculateLesionAreaGaussMm2(
	points: readonly ViewerPoint2D[],
	mmPerPixel: number,
): number {
	if (!points || points.length < 3) return 0;
	let sum = 0;
	const n = points.length;
	for (let i = 0; i < n; i++) {
		const curr = points[i];
		const next = points[(i + 1) % n];
		if (!curr || !next) continue;
		sum += curr.x * next.y - next.x * curr.y;
	}
	const areaPx2 = 0.5 * Math.abs(sum);
	const areaMm2 = areaPx2 * mmPerPixel * mmPerPixel;
	return Number(areaMm2.toFixed(2));
}

/**
 * Calculates perimeter of a closed lesion polygon in mm.
 */
export function calculatePolygonPerimeterMm(
	points: readonly ViewerPoint2D[],
	mmPerPixel: number,
): number {
	if (!points || points.length < 2) return 0;
	let totalPx = 0;
	const n = points.length;
	for (let i = 0; i < n; i++) {
		const curr = points[i];
		const next = points[(i + 1) % n];
		if (!curr || !next) continue;
		totalPx += Math.hypot(next.x - curr.x, next.y - curr.y);
	}
	const totalMm = totalPx * mmPerPixel;
	return Number(totalMm.toFixed(2));
}

/**
 * Formats clinical acquisition date into clean Russian format: DD.MM.YYYY HH:mm.
 * Replaces ugly raw ISO timestamps like "2026-10-01T10:14:20.000Z".
 */
export function formatHumanStudyDate(
	dateStr?: string | null,
	clinicTimezone?: string | null,
): string {
	if (!dateStr || dateStr.trim() === "" || dateStr === "—") {
		return "—";
	}
	const trimmed = dateStr.trim();
	// If already in DD.MM.YYYY format
	if (/^\d{2}\.\d{2}\.\d{4}/.test(trimmed)) {
		return trimmed;
	}
	// Pure ISO calendar date without time component
	const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (ymd) {
		return `${ymd[3]}.${ymd[2]}.${ymd[1]}`;
	}
	try {
		const d = new Date(trimmed);
		if (Number.isNaN(d.getTime())) return trimmed;
		return formatInClinicTz(d, resolveClinicTimeZone(clinicTimezone), "DD.MM.YYYY HH:mm");
	} catch (err: unknown) {
		clientLogger.warn("[clinicalMeasurements] Failed to parse study date", { dateStr, err }, {
			module: "clinicalMeasurements",
		});
		return trimmed;
	}
}

/**
 * Calculates human patient age and handles fallback gracefully.
 * Eliminates ugly "— (—)" empty badges in HUD.
 */
export function formatPatientAge(
	birthDateStr?: string | null,
	ageFallback?: string | number | null,
	clinicTimezone?: string | null,
	referenceDate?: Date | string,
): { formattedAge: string; formattedBirthDate: string } {
	let formattedBirthDate = "—";
	let formattedAge = "—";

	if (ageFallback !== undefined && ageFallback !== null && String(ageFallback).trim() !== "" && ageFallback !== "—") {
		const strAge = String(ageFallback).trim();
		formattedAge = strAge.includes("Y") || strAge.includes("лет") || strAge.includes("г.") ? strAge : `${strAge} лет`;
	}

	if (birthDateStr && birthDateStr.trim() !== "" && birthDateStr !== "—") {
		const trimmed = birthDateStr.trim();
		const tz = resolveClinicTimeZone(clinicTimezone);
		const rawNow = referenceDate !== undefined ? new Date(referenceDate) : new Date();
		const safeNow = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
		const nowParts = getClinicWallClockParts(safeNow, tz);

		const computeAge = (bYear: number, bMonth: number, bDay: number): number => {
			let age = nowParts.year - bYear;
			if (nowParts.month < bMonth || (nowParts.month === bMonth && nowParts.day < bDay)) {
				age--;
			}
			return Math.max(0, age);
		};

		const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
		const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
		if (ruMatch) {
			formattedBirthDate = trimmed;
			const birthDay = Number.parseInt(ruMatch[1] ?? "", 10);
			const birthMonth = Number.parseInt(ruMatch[2] ?? "", 10);
			const birthYear = Number.parseInt(ruMatch[3] ?? "", 10);
			if (!Number.isNaN(birthYear) && !Number.isNaN(birthMonth) && !Number.isNaN(birthDay)) {
				const calcAge = computeAge(birthYear, birthMonth, birthDay);
				formattedAge = `${calcAge} лет (${calcAge}Y)`;
			}
		} else if (ymdMatch) {
			const birthYear = Number.parseInt(ymdMatch[1] ?? "", 10);
			const birthMonth = Number.parseInt(ymdMatch[2] ?? "", 10);
			const birthDay = Number.parseInt(ymdMatch[3] ?? "", 10);
			formattedBirthDate = `${ymdMatch[3]}.${ymdMatch[2]}.${ymdMatch[1]}`;
			if (!Number.isNaN(birthYear) && !Number.isNaN(birthMonth) && !Number.isNaN(birthDay)) {
				const calcAge = computeAge(birthYear, birthMonth, birthDay);
				formattedAge = `${calcAge} лет (${calcAge}Y)`;
			}
		} else {
			try {
				const d = new Date(trimmed);
				if (!Number.isNaN(d.getTime())) {
					const birthParts = getClinicWallClockParts(d, tz);
					const day = String(birthParts.day).padStart(2, "0");
					const month = String(birthParts.month).padStart(2, "0");
					formattedBirthDate = `${day}.${month}.${birthParts.year}`;
					const calcAge = computeAge(birthParts.year, birthParts.month, birthParts.day);
					formattedAge = `${calcAge} лет (${calcAge}Y)`;
				}
			} catch (err: unknown) {
				clientLogger.warn("[clinicalMeasurements] Failed to parse patient birth date", { birthDateStr, err }, {
					module: "clinicalMeasurements",
				});
			}
		}
	}

	return { formattedAge, formattedBirthDate };
}
