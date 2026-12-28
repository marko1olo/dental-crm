/**
 * packages/shared/src/clinical/dentalFormulaFdi.ts
 *
 * DENTE Dental CRM — Canonical FDI Dental Formula, Quadrants & Tooth Anatomy SSOT.
 *
 * Invariants & Standards:
 * - ISO 3950 / FDI Two-Digit Notation (Permanent 11..48, Deciduous 51..85, Mixed Dentition).
 * - Russian Anatomical & Folk Tooth Nomenclature for Form 043/u and Chairside UI.
 * - Zero cartoon emojis (Mandate 8d Item 7).
 */

// ============================================================================
// 1. FDI DENTAL FORMULA CONSTANTS & QUADRANTS (ISO 3950)
// ============================================================================

/** Постоянные зубы: Квадрант 1 (Верхний правый / 18..11) */
export const PERMANENT_TEETH_QUADRANT_1 = [18, 17, 16, 15, 14, 13, 12, 11] as const;

/** Постоянные зубы: Квадрант 2 (Верхний левый / 21..28) */
export const PERMANENT_TEETH_QUADRANT_2 = [21, 22, 23, 24, 25, 26, 27, 28] as const;

/** Постоянные зубы: Квадрант 3 (Нижний левый / 31..38) */
export const PERMANENT_TEETH_QUADRANT_3 = [31, 32, 33, 34, 35, 36, 37, 38] as const;

/** Постоянные зубы: Квадрант 4 (Нижний правый / 48..41) */
export const PERMANENT_TEETH_QUADRANT_4 = [48, 47, 46, 45, 44, 43, 42, 41] as const;

/** Все 32 постоянных зуба взрослого человека */
export const PERMANENT_TEETH = [
	...PERMANENT_TEETH_QUADRANT_1,
	...PERMANENT_TEETH_QUADRANT_2,
	...PERMANENT_TEETH_QUADRANT_3,
	...PERMANENT_TEETH_QUADRANT_4,
] as const;

/** Молочные (временные) зубы: Квадрант 5 (Верхний правый / 55..51) */
export const DECIDUOUS_TEETH_QUADRANT_5 = [55, 54, 53, 52, 51] as const;

/** Молочные (временные) зубы: Квадрант 6 (Верхний левый / 61..65) */
export const DECIDUOUS_TEETH_QUADRANT_6 = [61, 62, 63, 64, 65] as const;

/** Молочные (временные) зубы: Квадрант 7 (Нижний левый / 71..75) */
export const DECIDUOUS_TEETH_QUADRANT_7 = [71, 72, 73, 74, 75] as const;

/** Молочные (временные) зубы: Квадрант 8 (Нижний правый / 85..81) */
export const DECIDUOUS_TEETH_QUADRANT_8 = [85, 84, 83, 82, 81] as const;

/** Все 20 молочных зубов ребенка */
export const DECIDUOUS_TEETH = [
	...DECIDUOUS_TEETH_QUADRANT_5,
	...DECIDUOUS_TEETH_QUADRANT_6,
	...DECIDUOUS_TEETH_QUADRANT_8,
	...DECIDUOUS_TEETH_QUADRANT_7,
] as const;

/** Все 52 зуба международной классификации FDI (32 постоянных + 20 молочных) */
export const ALL_FDI_TEETH = [...PERMANENT_TEETH, ...DECIDUOUS_TEETH] as const;

/** Верхняя челюсть взрослого: непрерывная последовательность справа налево (18..28) */
export const UPPER_ARCH_SEQUENCE = [
	18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28,
] as const;

/** Нижняя челюсть взрослого: непрерывная последовательность справа налево (48..38) */
export const LOWER_ARCH_SEQUENCE = [
	48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38,
] as const;

/** Верхняя челюсть ребенка (55..65) */
export const DECIDUOUS_UPPER_ARCH_SEQUENCE = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65] as const;

/** Нижняя челюсть ребенка (85..75) */
export const DECIDUOUS_LOWER_ARCH_SEQUENCE = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75] as const;

/** Сменный прикус: верхняя дуга (постоянные моляры 16, 26 + молочные 55..51, 61..65) */
export const MIXED_TOP_TEETH = [
	16, 55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 26,
] as const;

/** Сменный прикус: нижняя дуга (постоянные моляры 46, 36 + молочные 85..81, 71..75) */
export const MIXED_BOTTOM_TEETH = [
	46, 85, 84, 83, 82, 81, 71, 72, 73, 74, 75, 36,
] as const;

/** Все зубы сменного прикуса */
export const ALL_MIXED_TEETH = [...MIXED_TOP_TEETH, ...MIXED_BOTTOM_TEETH] as const;

/** Сменный прикус (с прорезавшимися резцами): верхняя дуга */
export const MIXED_INCISORS_TOP_TEETH = [
	16, 55, 54, 53, 12, 11, 21, 22, 63, 64, 65, 26,
] as const;

/** Сменный прикус (с прорезавшимися резцами): нижняя дуга */
export const MIXED_INCISORS_BOTTOM_TEETH = [
	46, 85, 84, 83, 42, 41, 31, 32, 73, 74, 75, 36,
] as const;

/** Все зубы сменного прикуса с резцами */
export const ALL_MIXED_INCISORS_TEETH = [
	...MIXED_INCISORS_TOP_TEETH,
	...MIXED_INCISORS_BOTTOM_TEETH,
] as const;

/**
 * Динамическое замещение молочных зубов постоянными в дуге сменного прикуса
 * при их прорезывании (резцы 1..2, клыки 3, молочные моляры 4..5 -> премоляры).
 */
export function resolveMixedDentitionArch(
	baseArch: readonly number[],
	eruptedOrActiveTeeth: Iterable<number>,
): number[] {
	const activeSet = new Set(eruptedOrActiveTeeth);
	const replacementMap: Record<number, number> = {
		51: 11, 52: 12, 53: 13, 54: 14, 55: 15,
		61: 21, 62: 22, 63: 23, 64: 24, 65: 25,
		71: 31, 72: 32, 73: 33, 74: 34, 75: 35,
		81: 41, 82: 42, 83: 43, 84: 44, 85: 45,
	};
	return baseArch.map((t) => {
		const permanentCandidate = replacementMap[t];
		if (permanentCandidate && activeSet.has(permanentCandidate)) {
			return permanentCandidate;
		}
		return t;
	});
}

export interface ArchLocusSlot {
	readonly locusIndex: number;
	readonly primaryFdi: number | null;
	readonly permanentFdi: number;
	readonly activeDisplay: "primary" | "permanent" | "dual";
	readonly primaryToothNumber: number;
	readonly secondaryToothNumber?: number | undefined;
}

export interface DualMixedDentitionToothInput {
	readonly toothNumber: number;
	readonly state?: string | undefined;
	readonly clinicalData?: unknown;
}

const DECIDUOUS_TO_PERMANENT_LOCUS_MAP: Readonly<Record<number, number>> = {
	51: 11, 52: 12, 53: 13, 54: 14, 55: 15,
	61: 21, 62: 22, 63: 23, 64: 24, 65: 25,
	71: 31, 72: 32, 73: 33, 74: 34, 75: 35,
	81: 41, 82: 42, 83: 43, 84: 44, 85: 45,
};

function isToothAbsentState(state: string | undefined): boolean {
	if (!state) return false;
	const lower = state.trim().toLowerCase();
	return lower === "missing" || lower === "extracted" || lower === "о";
}

function hasDualPairFlag(clinicalData: unknown): boolean {
	if (typeof clinicalData !== "object" || clinicalData === null || Array.isArray(clinicalData)) {
		return false;
	}
	return Boolean(
		Reflect.get(clinicalData, "dualPairActive") ||
			Reflect.get(clinicalData, "persistentDeciduous") ||
			Reflect.get(clinicalData, "erupting"),
	);
}

/**
 * Сменный прикус с поддержкой дуальных ячеек (`53 + 13` одновременно в одном локусе).
 * Если у пациента присутствуют оба зуба пары (молочный не удалён, постоянный активен/прорезывается
 * или явно включена пара), возвращает `activeDisplay: "dual"`.
 */
export function resolveDualMixedDentitionLoci(
	baseArch: readonly number[],
	teethData: readonly DualMixedDentitionToothInput[] = [],
): ArchLocusSlot[] {
	const byNum = new Map<number, DualMixedDentitionToothInput>();
	for (const item of teethData) {
		byNum.set(item.toothNumber, item);
	}
	// Detect if teethData just contains the generic 32-tooth all-Healthy adult default baseline
	const healthyAdultCount = PERMANENT_TEETH.filter((n) => {
		const rec = byNum.get(n);
		return rec && (!rec.state || rec.state === "Healthy") && !hasDualPairFlag(rec.clinicalData);
	}).length;
	const hasOnlyDefaultAdultBaseline = healthyAdultCount === 32;

	return baseArch.map((slotNum, locusIndex) => {
		const permanentCandidate = DECIDUOUS_TO_PERMANENT_LOCUS_MAP[slotNum];
		if (!permanentCandidate) {
			return {
				locusIndex,
				primaryFdi: null,
				permanentFdi: slotNum,
				activeDisplay: "permanent",
				primaryToothNumber: slotNum,
			};
		}

		const primaryRec = byNum.get(slotNum);
		const permRec = byNum.get(permanentCandidate);
		const primaryMissing = isToothAbsentState(primaryRec?.state);
		const permPresentMeaningfully =
			Boolean(permRec) &&
			!isToothAbsentState(permRec?.state) &&
			(
				(permRec?.state !== undefined && permRec.state !== "Healthy") ||
				hasDualPairFlag(permRec?.clinicalData) ||
				hasDualPairFlag(primaryRec?.clinicalData) ||
				(!hasOnlyDefaultAdultBaseline && Boolean(primaryRec))
			);

		if (primaryMissing && permRec && !isToothAbsentState(permRec.state)) {
			return {
				locusIndex,
				primaryFdi: slotNum,
				permanentFdi: permanentCandidate,
				activeDisplay: "permanent",
				primaryToothNumber: permanentCandidate,
			};
		}

		if (permPresentMeaningfully && !primaryMissing) {
			return {
				locusIndex,
				primaryFdi: slotNum,
				permanentFdi: permanentCandidate,
				activeDisplay: "dual",
				primaryToothNumber: slotNum,
				secondaryToothNumber: permanentCandidate,
			};
		}

		return {
			locusIndex,
			primaryFdi: slotNum,
			permanentFdi: permanentCandidate,
			activeDisplay: "primary",
			primaryToothNumber: slotNum,
		};
	});
}

// Канонические синонимы для полной обратной совместимости с ToothChart и ClassicGost
export const TOP_TEETH = UPPER_ARCH_SEQUENCE;
export const BOTTOM_TEETH = LOWER_ARCH_SEQUENCE;
export const UPPER_TEETH_ADULT = UPPER_ARCH_SEQUENCE;
export const LOWER_TEETH_ADULT = LOWER_ARCH_SEQUENCE;
export const ALL_ADULT_TEETH = PERMANENT_TEETH;

export const PEDIATRIC_TOP_TEETH = DECIDUOUS_UPPER_ARCH_SEQUENCE;
export const PEDIATRIC_BOTTOM_TEETH = DECIDUOUS_LOWER_ARCH_SEQUENCE;
export const UPPER_TEETH_PEDIATRIC = DECIDUOUS_UPPER_ARCH_SEQUENCE;
export const LOWER_TEETH_PEDIATRIC = DECIDUOUS_LOWER_ARCH_SEQUENCE;
export const ALL_PEDIATRIC_TEETH = DECIDUOUS_TEETH;

export const TOP_TEETH_MIXED = MIXED_TOP_TEETH;
export const BOTTOM_TEETH_MIXED = MIXED_BOTTOM_TEETH;

// ============================================================================
// 2. АНАТОМИЧЕСКИЕ ПРОВЕРКИ И ХЕЛПЕРЫ FDI
// ============================================================================

const ALL_FDI_TEETH_SET: ReadonlySet<number> = new Set<number>(ALL_FDI_TEETH);
const PERMANENT_TEETH_SET: ReadonlySet<number> = new Set<number>(PERMANENT_TEETH);
const DECIDUOUS_TEETH_SET: ReadonlySet<number> = new Set<number>(DECIDUOUS_TEETH);

/** Устаревшие/совместимые коды сверхкомплектных зубов (91..98) */
export const SUPERNUMERARY_LEGACY_FDI_NUMBERS = [91, 92, 93, 94, 95, 96, 97, 98] as const;

/** Канонические 3-значные коды сверхкомплектных зубов по ISO 3950 (191..498) */
export const SUPERNUMERARY_ISO3950_NUMBERS = [
	191, 192, 193, 194, 195, 196, 197, 198,
	291, 292, 293, 294, 295, 296, 297, 298,
	391, 392, 393, 394, 395, 396, 397, 398,
	491, 492, 493, 494, 495, 496, 497, 498,
] as const;

export const ALL_SUPERNUMERARY_TOOTH_NUMBERS = [
	...SUPERNUMERARY_LEGACY_FDI_NUMBERS,
	...SUPERNUMERARY_ISO3950_NUMBERS,
] as const;

const SUPERNUMERARY_SET: ReadonlySet<number> = new Set<number>(ALL_SUPERNUMERARY_TOOTH_NUMBERS);

export type SupernumeraryAnchorPosition = "mesial" | "distal" | "palatal" | "labial";

export interface SupernumeraryAnchor {
	readonly adjacentToothFdi: number;
	readonly position: SupernumeraryAnchorPosition;
	readonly labelRu?: string | undefined;
}

export function isSupernumeraryToothNumber(toothNumber: unknown): toothNumber is number {
	return typeof toothNumber === "number" && Number.isInteger(toothNumber) && SUPERNUMERARY_SET.has(toothNumber);
}

export function isValidFdiToothNumber(toothNumber: unknown): toothNumber is number {
	if (typeof toothNumber !== "number" || !Number.isInteger(toothNumber)) return false;
	return ALL_FDI_TEETH_SET.has(toothNumber);
}

export function isValidOdontogramToothNumber(toothNumber: unknown): toothNumber is number {
	return isValidFdiToothNumber(toothNumber) || isSupernumeraryToothNumber(toothNumber);
}

/**
 * Strict 52-tooth FDI validation (11..48, 51..85) without supernumerary codes.
 * Named alias for root `@dental/shared` consumers because the root barrel exports
 * `isValidFdiToothNumber` from `installmentAndLabOrderSchemas.ts` (odontogram incl. 91..98, 191..498).
 */
export const isStrictFdiToothNumber = isValidFdiToothNumber;

/**
 * Strict FDI check for a finite integer number or an exact digit-only string (`/^\d+$/`).
 * Rejects floats (`11.5`), trailing junk (`"16abc"`), inner spaces (`"1 6"`),
 * supernumerary codes (`91`/`191`), and objects (`{ toString: () => "16" }`).
 */
export function isValidStrictFdiToothInput(value: unknown): boolean {
	if (typeof value === "number") return isValidFdiToothNumber(value);
	if (typeof value === "string") {
		const trimmed = value.trim();
		return /^\d+$/.test(trimmed) && isValidFdiToothNumber(Number(trimmed));
	}
	return false;
}

export const isValidFdiTooth = isValidFdiToothNumber;

export function assertValidFdiToothNumber(toothNumber: unknown): asserts toothNumber is number {
	if (!isValidFdiToothNumber(toothNumber)) {
		const repr = typeof toothNumber === "symbol" ? toothNumber.toString() : String(toothNumber);
		throw new Error(
			`Некорректный номер зуба по стандарту FDI (ISO 3950): ${repr}. Допустимы постоянные 11..48 и молочные 51..85.`,
		);
	}
}

export function getSupernumeraryDefaultInfo(toothNumber: number): {
	readonly quadrant: number;
	readonly positionDigit: number;
	readonly defaultAdjacentFdi: number;
	readonly defaultPosition: SupernumeraryAnchorPosition;
	readonly kindRu: string;
	readonly isUpper: boolean;
	readonly isLeftSide: boolean;
} {
	if (toothNumber >= 191 && toothNumber <= 498) {
		const quadrant = Math.floor(toothNumber / 100);
		const pos = toothNumber % 10;
		const defaultAdjacentFdi = quadrant * 10 + pos;
		const kindRu =
			pos === 1
				? "мезиоденс"
				: pos === 8
					? "дистомоляр"
					: pos >= 4 && pos <= 7
						? "парамоляр"
						: "сверхкомплектный зуб";
		return {
			quadrant,
			positionDigit: pos,
			defaultAdjacentFdi,
			defaultPosition: pos === 8 ? "distal" : "mesial",
			kindRu,
			isUpper: quadrant === 1 || quadrant === 2,
			isLeftSide: quadrant === 2 || quadrant === 3,
		};
	}
	// Legacy 91..98: 91..92 (Q1), 93..94 (Q2), 95..96 (Q3), 97..98 (Q4)
	const offset = Math.max(0, Math.min(7, toothNumber - 91));
	const quadrant = Math.floor(offset / 2) + 1;
	const defaultAdjacentFdi = quadrant * 10 + (offset % 2 === 0 ? 1 : 8);
	return {
		quadrant,
		positionDigit: offset % 2 === 0 ? 1 : 8,
		defaultAdjacentFdi,
		defaultPosition: offset % 2 === 0 ? "mesial" : "distal",
		kindRu: offset % 2 === 0 ? "мезиоденс" : "сверхкомплектный зуб",
		isUpper: quadrant === 1 || quadrant === 2,
		isLeftSide: quadrant === 2 || quadrant === 3,
	};
}

export function isPermanentTooth(toothNumber: number): boolean {
	return PERMANENT_TEETH_SET.has(toothNumber);
}

export function isDeciduousTooth(toothNumber: number): boolean {
	return DECIDUOUS_TEETH_SET.has(toothNumber);
}

export const isPrimaryTooth = isDeciduousTooth;

/** Относится ли зуб к верхней челюсти (квадранты 1, 2, 5, 6 и сверхкомплектные верхней челюсти) */
export function isMaxillaryTooth(toothNumber: number): boolean {
	if (isSupernumeraryToothNumber(toothNumber)) {
		return getSupernumeraryDefaultInfo(toothNumber).isUpper;
	}
	if (!isValidFdiToothNumber(toothNumber)) return false;
	const quad = Math.floor(toothNumber / 10);
	return quad === 1 || quad === 2 || quad === 5 || quad === 6;
}

export const isMaxillaryArch = isMaxillaryTooth;

/** Относится ли зуб к нижней челюсти (квадранты 3, 4, 7, 8 и сверхкомплектные нижней челюсти) */
export function isMandibularTooth(toothNumber: number): boolean {
	if (isSupernumeraryToothNumber(toothNumber)) {
		return !getSupernumeraryDefaultInfo(toothNumber).isUpper;
	}
	if (!isValidFdiToothNumber(toothNumber)) return false;
	const quad = Math.floor(toothNumber / 10);
	return quad === 3 || quad === 4 || quad === 7 || quad === 8;
}

export const isMandibularArch = isMandibularTooth;

/** Относится ли зуб к левой анатомической стороне пациента (квадранты 2, 3, 6, 7) */
export function isPatientLeftSide(toothNumber: number): boolean {
	if (isSupernumeraryToothNumber(toothNumber)) {
		return getSupernumeraryDefaultInfo(toothNumber).isLeftSide;
	}
	if (!isValidFdiToothNumber(toothNumber)) return false;
	const quad = Math.floor(toothNumber / 10);
	return quad === 2 || quad === 3 || quad === 6 || quad === 7;
}

/** Получить номер квадранта (1..8). Бросает Error для невалидного номера FDI */
export function getQuadrantForTooth(toothNumber: number): number {
	if (isSupernumeraryToothNumber(toothNumber)) {
		return getSupernumeraryDefaultInfo(toothNumber).quadrant;
	}
	assertValidFdiToothNumber(toothNumber);
	return Math.floor(toothNumber / 10);
}

export type WheelerToothClass = "incisor" | "canine" | "premolar" | "molar";

/**
 * Анатомическая классификация классов зубов по атласу Wheeler.
 * Применяется для 2.5D одонтограммы, рентгенографии и расчета ширин ячеек (Мандат 8ar).
 */
export function getWheelerToothClass(toothNumber: number): WheelerToothClass {
	if (isSupernumeraryToothNumber(toothNumber)) {
		const pos = getSupernumeraryDefaultInfo(toothNumber).positionDigit;
		if (pos === 1 || pos === 2) return "incisor";
		if (pos === 3) return "canine";
		if (pos === 4 || pos === 5) return "premolar";
		return "molar";
	}
	assertValidFdiToothNumber(toothNumber);
	const pos = toothNumber % 10;
	const isPrimary = Math.floor(toothNumber / 10) >= 5;

	if (isPrimary) {
		if (pos === 1 || pos === 2) return "incisor";
		if (pos === 3) return "canine";
		return "molar"; // У детей 4 и 5 — молочные моляры (премоляров нет)
	}

	if (pos === 1 || pos === 2) return "incisor";
	if (pos === 3) return "canine";
	if (pos === 4 || pos === 5) return "premolar";
	return "molar"; // 6, 7, 8
}

/**
 * Канонические ширины ячеек одонтограммы по шкале Wheeler (Мандат 8ar / ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md):
 * - Резцы (41, 42, 31, 32, 11, 12, 21, 22): compact 44px / standard 48px (5.0–5.5 мм)
 * - Клыки (43, 33, 13, 23): compact 50px / standard 54px (7.0–7.5 мм)
 * - Премоляры (44, 45, 34, 35, 14, 15, 24, 25): compact 56px / standard 60px (7.0–8.0 мм)
 * - Моляры (46, 47, 48, 36, 37, 38, 16..18, 26..28): compact 64px / standard 68px (10.0–11.0 мм)
 */
export const WHEELER_CELL_WIDTHS_PX = Object.freeze({
	incisor: { compact: 44, standard: 48 },
	canine: { compact: 50, standard: 54 },
	premolar: { compact: 56, standard: 60 },
	molar: { compact: 64, standard: 68 },
});

/**
 * Анатомические диапазоны мезиодистальной ширины зубов в миллиметрах (атлас Wheeler Dental Anatomy).
 */
export const WHEELER_TOOTH_WIDTHS_MM = Object.freeze({
	incisor: { min: 5.0, max: 8.5 }, // Нижние резцы от 5.0 мм, верхние центральные до 8.5 мм
	canine: { min: 7.0, max: 7.5 },
	premolar: { min: 7.0, max: 8.0 },
	molar: { min: 9.5, max: 11.0 },
});

/**
 * Получить ширину ячейки зуба в пикселях по шкале Wheeler для одонтограммы.
 */
export function getWheelerCellWidthPx(
	toothNumber: number,
	mode: "compact" | "standard" = "standard",
): number {
	const toothClass = getWheelerToothClass(toothNumber);
	return WHEELER_CELL_WIDTHS_PX[toothClass][mode];
}

/**
 * Расчет суммарной ширины фронтальной группы зубов (43..33) в пикселях.
 * Гарантирует посадку фронта в мобильный экран iPhone 390px без горизонтального скролла.
 */
export function calculateFrontalGroupWidthPx(
	teeth: readonly number[] = [43, 42, 41, 31, 32, 33],
	mode: "compact" | "standard" = "standard",
): number {
	return teeth.reduce((sum, t) => sum + getWheelerCellWidthPx(t, mode), 0);
}

export function getToothDentitionType(toothNumber: number): "permanent" | "deciduous" {
	if (isPermanentTooth(toothNumber) || isSupernumeraryToothNumber(toothNumber)) return "permanent";
	if (isDeciduousTooth(toothNumber)) return "deciduous";
	throw new Error(`Invalid FDI tooth number: ${toothNumber}`);
}

export function getToothArch(toothNumber: number): "upper" | "lower" {
	if (isValidOdontogramToothNumber(toothNumber)) {
		return isMaxillaryTooth(toothNumber) ? "upper" : "lower";
	}
	throw new Error(`Invalid FDI tooth number: ${toothNumber}`);
}

export function getArchSequenceForTooth(toothNumber: number): readonly number[] {
	if (isPermanentTooth(toothNumber) || isSupernumeraryToothNumber(toothNumber)) {
		return getToothArch(toothNumber) === "upper" ? UPPER_ARCH_SEQUENCE : LOWER_ARCH_SEQUENCE;
	}
	return getToothArch(toothNumber) === "upper"
		? DECIDUOUS_UPPER_ARCH_SEQUENCE
		: DECIDUOUS_LOWER_ARCH_SEQUENCE;
}

/** Разделение дуги на правую и левую половины относительно средней линии */
export function splitArchAtMidline(teeth: number[] | readonly number[] | null | undefined): {
	left: number[];
	right: number[];
} {
	if (!teeth || !Array.isArray(teeth) || teeth.length <= 1) {
		return { left: Array.isArray(teeth) ? [...teeth] : [], right: [] };
	}
	let splitIndex = teeth.findIndex((num, i) => {
		if (i === 0) return false;
		const prev = teeth[i - 1];
		if (!prev) return false;
		const prevQ = Math.floor(prev / 10);
		const currQ = Math.floor(num / 10);
		return prevQ !== currQ;
	});
	if (splitIndex <= 0) {
		splitIndex = Math.ceil(teeth.length / 2);
	}
	return {
		left: teeth.slice(0, splitIndex),
		right: teeth.slice(splitIndex),
	};
}

// ============================================================================
// 3. НАЗВАНИЯ ЗУБОВ (АНАТОМИЧЕСКИЕ И НАРОДНЫЕ) И СОРТИРОВКА FDI
// ============================================================================

export const QUADRANT_NAMES_RU: Readonly<Record<number, string>> = Object.freeze({
	1: "верхний правый",
	2: "верхний левый",
	3: "нижний левый",
	4: "нижний правый",
	5: "верхний правый временный",
	6: "верхний левый временный",
	7: "нижний левый временный",
	8: "нижний правый временный",
});

export const PERMANENT_TOOTH_NAMES_RU: Readonly<Record<number, string>> = Object.freeze({
	1: "центральный резец",
	2: "латеральный резец",
	3: "клык",
	4: "первый премоляр",
	5: "второй премоляр",
	6: "первый моляр",
	7: "второй моляр",
	8: "третий моляр (зуб мудрости)",
});

export const PRIMARY_TOOTH_NAMES_RU: Readonly<Record<number, string>> = Object.freeze({
	1: "центральный резец",
	2: "латеральный резец",
	3: "клык",
	4: "первый моляр",
	5: "второй моляр",
});

/**
 * Получить полное анатомическое название зуба по номеру FDI на русском языке.
 * Пример: 16 -> "16 (верхний правый первый моляр)"
 */
export function getToothAnatomicalNameRu(toothNumber: number): string {
	if (isSupernumeraryToothNumber(toothNumber)) {
		const info = getSupernumeraryDefaultInfo(toothNumber);
		const quadName = QUADRANT_NAMES_RU[info.quadrant] ?? "";
		return `${toothNumber} (${quadName} сверхкомплектный — ${info.kindRu})`;
	}
	if (!isValidFdiToothNumber(toothNumber)) {
		return `Зуб ${toothNumber}`;
	}
	const quadrant = Math.floor(toothNumber / 10);
	const pos = toothNumber % 10;
	const quadName = QUADRANT_NAMES_RU[quadrant] ?? "";
	const isPrimary = quadrant >= 5 && quadrant <= 8;
	const toothType = isPrimary
		? (PRIMARY_TOOTH_NAMES_RU[pos] ?? "зуб")
		: (PERMANENT_TOOTH_NAMES_RU[pos] ?? "зуб");

	return `${toothNumber} (${quadName} ${toothType})`;
}

/**
 * Расшифровка номеров зубов простым русским языком (народное + анатомическое).
 * Пример:
 * - 16 -> "16: Верхняя правая шестерка (первый моляр)"
 * - 11 -> "11: Верхняя правая единица (центральный резец)"
 * - 38 -> "38: Нижний левый зуб мудрости (восьмерка)"
 * - 55 -> "55: Верхняя правая молочная пятерка (второй моляр)"
 */
export function getToothFolkAndAnatomicalNameRu(toothNumber: number): string {
	if (isSupernumeraryToothNumber(toothNumber)) {
		const info = getSupernumeraryDefaultInfo(toothNumber);
		const sideRu = info.isUpper
			? (info.isLeftSide ? "Верхний левый" : "Верхний правый")
			: (info.isLeftSide ? "Нижний левый" : "Нижний правый");
		return `${toothNumber}: ${sideRu} сверхкомплектный зуб (${info.kindRu}, рядом с #${info.defaultAdjacentFdi})`;
	}
	if (!isValidFdiToothNumber(toothNumber)) {
		return `Зуб ${toothNumber}`;
	}
	const quadrant = Math.floor(toothNumber / 10);
	const pos = toothNumber % 10;
	const isPrimary = quadrant >= 5 && quadrant <= 8;

	let locationPrefix = "";
	switch (quadrant) {
		case 1: locationPrefix = "Верхняя правая"; break;
		case 2: locationPrefix = "Верхняя левая"; break;
		case 3: locationPrefix = "Нижняя левая"; break;
		case 4: locationPrefix = "Нижняя правая"; break;
		case 5: locationPrefix = "Верхняя правая молочная"; break;
		case 6: locationPrefix = "Верхняя левая молочная"; break;
		case 7: locationPrefix = "Нижняя левая молочная"; break;
		case 8: locationPrefix = "Нижняя правая молочная"; break;
		default: locationPrefix = "Зуб"; break;
	}

	if (toothNumber === 18 || toothNumber === 28) {
		return `${toothNumber}: ${quadrant === 1 ? "Верхний правый" : "Верхний левый"} зуб мудрости (восьмерка)`;
	}
	if (toothNumber === 38 || toothNumber === 48) {
		return `${toothNumber}: ${quadrant === 4 ? "Нижний правый" : "Нижний левый"} зуб мудрости (восьмерка)`;
	}

	const folkNumbers: Record<number, string> = {
		1: "единица",
		2: "двойка",
		3: "тройка",
		4: "четверка",
		5: "пятерка",
		6: "шестерка",
		7: "семерка",
		8: "восьмерка",
	};

	const folkName = folkNumbers[pos] ?? "зуб";
	const anatomicalType = isPrimary
		? (PRIMARY_TOOTH_NAMES_RU[pos] ?? "зуб")
		: (PERMANENT_TOOTH_NAMES_RU[pos] ?? "зуб");

	return `${toothNumber}: ${locationPrefix} ${folkName} (${anatomicalType})`;
}

/**
 * Сортировка и дедупликация списка зубов по клиническому порядку FDI.
 */
export function normalizeFdiToothList(
	toothInput: string | readonly (number | string)[],
): string {
	const rawTokens = Array.isArray(toothInput)
		? toothInput.map(String)
		: String(toothInput).split(/[,;\s]+/);

	const validNumbers = Array.from(
		new Set(
			rawTokens
				.map((t) => Number.parseInt(t.trim(), 10))
				.filter((n) => !Number.isNaN(n) && isValidFdiToothNumber(n)),
		),
	);

	validNumbers.sort((a, b) => {
		const quadA = Math.floor(a / 10);
		const quadB = Math.floor(b / 10);
		if (quadA !== quadB) return quadA - quadB;
		if (quadA === 1 || quadA === 5) return b - a; // 18 -> 11
		if (quadA === 3 || quadA === 7) return b - a; // 38 -> 31
		return a - b; // 21 -> 28, 41 -> 48
	});

	return validNumbers.join(", ");
}

/**
 * Сменный прикус: постоянный зуб-преемник для молочного зуба (Мандат 8ar / 8bj).
 * Например: молочный 85 (нижний правый второй моляр) -> постоянный 45 (второй премоляр).
 */
export function getLocusSuccessorToothNumber(
	deciduousToothNumber: number,
): number | null {
	if (!isDeciduousTooth(deciduousToothNumber)) return null;
	const quad = Math.floor(deciduousToothNumber / 10);
	const pos = deciduousToothNumber % 10;
	if (quad >= 5 && quad <= 8 && pos >= 1 && pos <= 5) {
		return (quad - 4) * 10 + pos;
	}
	return null;
}

/**
 * Сменный прикус: молочный зуб-предшественник для постоянного зуба (Мандат 8ar / 8bj).
 * Например: постоянный 45 -> молочный 85 (+40).
 * Постоянные моляры (16..18, 26..28, 36..38, 46..48) не имеют молочных предшественников.
 */
export function getLocusPredecessorToothNumber(
	adultToothNumber: number,
): number | null {
	if (
		!isValidFdiToothNumber(adultToothNumber) ||
		isDeciduousTooth(adultToothNumber)
	) {
		return null;
	}
	const quad = Math.floor(adultToothNumber / 10);
	const pos = adultToothNumber % 10;
	if (quad >= 1 && quad <= 4 && pos >= 1 && pos <= 5) {
		return (quad + 4) * 10 + pos;
	}
	return null;
}

/** Связанные номера зубов локуса в сменном прикусе (молочный + постоянный). */
export function getRelatedLocusToothNumbers(toothNumber: number): number[] {
	if (isDeciduousTooth(toothNumber)) {
		const succ = getLocusSuccessorToothNumber(toothNumber);
		return succ !== null ? [toothNumber, succ] : [toothNumber];
	}
	const pred = getLocusPredecessorToothNumber(toothNumber);
	return pred !== null ? [toothNumber, pred] : [toothNumber];
}

/** Человеческое описание перехода сменного прикуса по локусу. */
export function getLocusTransitionDescription(
	toothNumber: number,
): string | null {
	if (isSupernumeraryToothNumber(toothNumber)) {
		const info = getSupernumeraryDefaultInfo(toothNumber);
		return `Сверхкомплектный зуб #${toothNumber} (${info.kindRu}, опора: #${info.defaultAdjacentFdi})`;
	}
	if (isDeciduousTooth(toothNumber)) {
		const succ = getLocusSuccessorToothNumber(toothNumber);
		return succ !== null
			? `Сменный локус: молочный зуб #${toothNumber} ➔ постоянный преемник #${succ}`
			: null;
	}
	const pred = getLocusPredecessorToothNumber(toothNumber);
	return pred !== null
		? `Сменный локус: постоянный зуб #${toothNumber} (предшественник: молочный #${pred})`
		: null;
}

export type OdontogramPerspective = "doctor" | "patient";

export interface PerspectiveArchRows {
	readonly upperLeft: number[];
	readonly upperRight: number[];
	readonly lowerLeft: number[];
	readonly lowerRight: number[];
	readonly leftSideLabel: string;
	readonly rightSideLabel: string;
	readonly dualPairs: ReadonlyMap<number, number>;
}

function readSupernumeraryAnchor(
	toothNumber: number,
	clinicalData: unknown,
): SupernumeraryAnchor {
	const defaults = getSupernumeraryDefaultInfo(toothNumber);
	if (typeof clinicalData === "object" && clinicalData !== null && !Array.isArray(clinicalData)) {
		const raw = Reflect.get(clinicalData, "supernumeraryAnchor");
		if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
			const adj = Reflect.get(raw, "adjacentToothFdi");
			const pos = Reflect.get(raw, "position");
			const labelRu = Reflect.get(raw, "labelRu");
			if (typeof adj === "number" && Number.isInteger(adj)) {
				const validPos: SupernumeraryAnchorPosition =
					pos === "mesial" || pos === "distal" || pos === "palatal" || pos === "labial"
						? pos
						: defaults.defaultPosition;
				return {
					adjacentToothFdi: adj,
					position: validPos,
					...(typeof labelRu === "string" ? { labelRu } : {}),
				};
			}
		}
	}
	return {
		adjacentToothFdi: defaults.defaultAdjacentFdi,
		position: defaults.defaultPosition,
	};
}

function insertSupernumeraryIntoQuad(
	quad: number[],
	supernumeraries: readonly { readonly toothNumber: number; readonly clinicalData?: unknown }[],
	quadrantNumber: number,
	isRightSideOnScreen: boolean,
): number[] {
	const result = [...quad];
	const matching = supernumeraries.filter(
		(s) => getSupernumeraryDefaultInfo(s.toothNumber).quadrant === quadrantNumber,
	);
	for (const sup of matching) {
		const anchor = readSupernumeraryAnchor(sup.toothNumber, sup.clinicalData);
		const idx = result.indexOf(anchor.adjacentToothFdi);
		if (idx === -1) {
			if (anchor.position === "mesial") {
				if (isRightSideOnScreen) result.unshift(sup.toothNumber);
				else result.push(sup.toothNumber);
			} else if (isRightSideOnScreen) {
				result.push(sup.toothNumber);
			} else {
				result.unshift(sup.toothNumber);
			}
			continue;
		}
		const insertOffset = isRightSideOnScreen
			? (anchor.position === "mesial" ? 0 : 1)
			: (anchor.position === "mesial" ? 1 : 0);
		result.splice(idx + insertOffset, 0, sup.toothNumber);
	}
	return result;
}

/**
 * Формирует левые/правые массивы FDI для верхней и нижней челюсти с учётом:
 * - Режима прикуса (`adult` | `pediatric` | `mixed`, включая дуальные пары `53+13`)
 * - Ракурса `Врач ⇄ Пациент` честной перестройкой массивов FDI (0 CSS scaleX(-1))
 * - Сверхкомплектных зубов ISO 3950 (`191..498`, `91..98`), присутствующих в `teethData`
 */
export function buildPerspectiveArchRows(params: {
	readonly dentitionMode: "adult" | "pediatric" | "mixed";
	readonly perspective?: OdontogramPerspective | undefined;
	readonly showWisdomTeeth?: boolean | undefined;
	readonly teethData?: readonly DualMixedDentitionToothInput[] | undefined;
}): PerspectiveArchRows {
	const {
		dentitionMode,
		perspective = "doctor",
		showWisdomTeeth = true,
		teethData = [],
	} = params;

	const dualPairs = new Map<number, number>();
	let baseQ1: number[];
	let baseQ2: number[];
	let baseQ4: number[];
	let baseQ3: number[];

	if (dentitionMode === "pediatric") {
		baseQ1 = [...DECIDUOUS_TEETH_QUADRANT_5];
		baseQ2 = [...DECIDUOUS_TEETH_QUADRANT_6];
		baseQ4 = [...DECIDUOUS_TEETH_QUADRANT_8];
		baseQ3 = [...DECIDUOUS_TEETH_QUADRANT_7];
	} else if (dentitionMode === "mixed") {
		const upperSlots = resolveDualMixedDentitionLoci(MIXED_TOP_TEETH, teethData);
		const lowerSlots = resolveDualMixedDentitionLoci(MIXED_BOTTOM_TEETH, teethData);
		for (const slot of [...upperSlots, ...lowerSlots]) {
			if (slot.activeDisplay === "dual" && slot.secondaryToothNumber !== undefined) {
				dualPairs.set(slot.primaryToothNumber, slot.secondaryToothNumber);
			}
		}
		baseQ1 = upperSlots.slice(0, 6).map((s) => s.primaryToothNumber);
		baseQ2 = upperSlots.slice(6).map((s) => s.primaryToothNumber);
		baseQ4 = lowerSlots.slice(0, 6).map((s) => s.primaryToothNumber);
		baseQ3 = lowerSlots.slice(6).map((s) => s.primaryToothNumber);
	} else {
		baseQ1 = showWisdomTeeth
			? [...PERMANENT_TEETH_QUADRANT_1]
			: PERMANENT_TEETH_QUADRANT_1.filter((n) => n !== 18);
		baseQ2 = showWisdomTeeth
			? [...PERMANENT_TEETH_QUADRANT_2]
			: PERMANENT_TEETH_QUADRANT_2.filter((n) => n !== 28);
		baseQ4 = showWisdomTeeth
			? [...PERMANENT_TEETH_QUADRANT_4]
			: PERMANENT_TEETH_QUADRANT_4.filter((n) => n !== 48);
		baseQ3 = showWisdomTeeth
			? [...PERMANENT_TEETH_QUADRANT_3]
			: PERMANENT_TEETH_QUADRANT_3.filter((n) => n !== 38);
	}

	const activeSupernumeraries = teethData.filter(
		(t) => isSupernumeraryToothNumber(t.toothNumber) && !isToothAbsentState(t.state),
	);

	if (perspective === "patient") {
		let upperLeft = [...baseQ2].reverse();
		let upperRight = [...baseQ1].reverse();
		let lowerLeft = [...baseQ3].reverse();
		let lowerRight = [...baseQ4].reverse();

		if (activeSupernumeraries.length > 0) {
			upperLeft = insertSupernumeraryIntoQuad(upperLeft, activeSupernumeraries, 2, false);
			upperRight = insertSupernumeraryIntoQuad(upperRight, activeSupernumeraries, 1, true);
			lowerLeft = insertSupernumeraryIntoQuad(lowerLeft, activeSupernumeraries, 3, false);
			lowerRight = insertSupernumeraryIntoQuad(lowerRight, activeSupernumeraries, 4, true);
		}

		return {
			upperLeft,
			upperRight,
			lowerLeft,
			lowerRight,
			leftSideLabel: "Левая сторона",
			rightSideLabel: "Правая сторона",
			dualPairs,
		};
	}

	if (activeSupernumeraries.length > 0) {
		baseQ1 = insertSupernumeraryIntoQuad(baseQ1, activeSupernumeraries, 1, false);
		baseQ2 = insertSupernumeraryIntoQuad(baseQ2, activeSupernumeraries, 2, true);
		baseQ4 = insertSupernumeraryIntoQuad(baseQ4, activeSupernumeraries, 4, false);
		baseQ3 = insertSupernumeraryIntoQuad(baseQ3, activeSupernumeraries, 3, true);
	}

	return {
		upperLeft: baseQ1,
		upperRight: baseQ2,
		lowerLeft: baseQ4,
		lowerRight: baseQ3,
		leftSideLabel: "Правая сторона",
		rightSideLabel: "Левая сторона",
		dualPairs,
	};
}
