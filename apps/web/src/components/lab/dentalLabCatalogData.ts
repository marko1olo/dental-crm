/**
 * apps/web/src/components/lab/dentalLabCatalogData.ts
 *
 * DENTE Dental CRM — Канонический каталог зуботехнической лаборатории и ортопедии (SSOT).
 * 5 канонических стадий заказ-наряда, ортопедические конструкции, палитра VITA Classic + Bleach,
 * расчет рабочих дней без выходных, учет строго в копейках (amountKopecks) и автономия врача (Мандаты 8b, 8e, 8am).
 */

import {
	DENTAL_LAB_CONSTRUCTIONS,
	STAGE_TO_CANONICAL_PG_STATUS,
	mapStageToCanonicalPgStatus,
	CANONICAL_PG_LAB_STATUSES,
	type CanonicalPgLabStatus,
	toExactKopecks,
	percentageOfKopecks,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	formatInClinicTz,
	getClinicTodayYmd,
	isValidIanaTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";

export type DentalLabStage =
	| "created"
	| "scan_sent"
	| "in_production"
	| "shipped"
	| "fitting_ready"
	| "in_clinic"
	| "seated"
	| "cancelled"
	| "rejected_remake";

export interface DentalLabStageMeta {
	readonly id: DentalLabStage;
	readonly stepNumber: number;
	readonly labelRu: string;
	readonly shortLabel: string;
	readonly descriptionRu: string;
	readonly colorClass: string;
	readonly bgToken: string;
	readonly borderToken: string;
	readonly textToken: string;
	readonly isFinal?: boolean | undefined;
	readonly badgeClass?: string | undefined;
	readonly title?: string | undefined;
}

/** 5 канонических стадий заказ-наряда зуботехнической лаборатории */
export const CANONICAL_LAB_STAGES: readonly DentalLabStageMeta[] = Object.freeze([
	{ id: "scan_sent", stepNumber: 1, labelRu: "Оттиск / скан отправлен", shortLabel: "Отправлен", descriptionRu: "Цифровой скан или слепок передали курьеру лаборатории", colorClass: "text-[var(--teal-text)]", bgToken: "var(--teal-surface)", borderToken: "var(--primary)", textToken: "var(--teal-text)", badgeClass: "badge-teal", title: "Оттиск / скан отправлен" },
	{ id: "in_production", stepNumber: 2, labelRu: "В работе у техника", shortLabel: "В лаборатории", descriptionRu: "Техник моделирует, фрезерует или спекает керамику", colorClass: "text-[var(--amber-ink)]", bgToken: "var(--amber-soft)", borderToken: "var(--amber)", textToken: "var(--amber-ink)", badgeClass: "badge-amber", title: "В работе у техника" },
	{ id: "fitting_ready", stepNumber: 3, labelRu: "Примерка каркаса", shortLabel: "Примерка", descriptionRu: "Врач проверяет посадку каркаса и прикус у кресла", colorClass: "text-[var(--info-fg)]", bgToken: "var(--info-bg)", borderToken: "var(--info-fg)", textToken: "var(--info-fg)", badgeClass: "badge-blue", title: "Примерка каркаса" },
	{ id: "in_clinic", stepNumber: 4, labelRu: "Готово в клинике", shortLabel: "В клинике", descriptionRu: "Лаборатория проверила и прислала работу — ждёт пациента", colorClass: "text-[var(--emerald-text)]", bgToken: "var(--emerald-soft)", borderToken: "var(--emerald)", textToken: "var(--emerald-text)", badgeClass: "badge-emerald", title: "Готово в клинике" },
	{ id: "seated", stepNumber: 5, labelRu: "Установлено пациенту", shortLabel: "Установлено", descriptionRu: "Постоянную конструкцию установили, гарантия начала действовать", colorClass: "text-[var(--ink-muted)]", bgToken: "var(--paper-strong)", borderToken: "var(--line)", textToken: "var(--ink-muted)", isFinal: true, badgeClass: "badge-muted", title: "Установлено пациенту" },
]);

/** Дополнительные статусы производства и логистики ЗТЛ */
export const AUXILIARY_LAB_STAGES: readonly DentalLabStageMeta[] = Object.freeze([
	{
		id: "shipped",
		stepNumber: 3.5,
		labelRu: "В пути к клинике",
		shortLabel: "В пути",
		descriptionRu: "Заказ отдали курьеру — едет в клинику",
		colorClass: "text-[var(--info-fg)]",
		bgToken: "var(--info-bg)",
		borderToken: "var(--info-fg)",
		textToken: "var(--info-fg)",
		badgeClass: "badge-blue",
		title: "В пути к клинике",
	},
	{
		id: "cancelled",
		stepNumber: 0,
		labelRu: "Отменён",
		shortLabel: "Отменён",
		descriptionRu: "Заказ отменила клиника или лаборатория",
		colorClass: "text-[var(--danger)]",
		bgToken: "var(--danger-soft)",
		borderToken: "var(--danger)",
		textToken: "var(--danger)",
		isFinal: true,
		badgeClass: "badge-danger",
		title: "Отменён",
	},
	{
		id: "rejected_remake",
		stepNumber: 0,
		labelRu: "Брак / Переделка",
		shortLabel: "Переделка",
		descriptionRu: "Работу вернули в лабораторию на гарантийную переделку",
		colorClass: "text-[var(--warning-ink)]",
		bgToken: "var(--warning-soft)",
		borderToken: "var(--warning-line)",
		textToken: "var(--warning-ink)",
		badgeClass: "badge-amber",
		title: "Брак / Переделка",
	},
]);

export const ALL_LAB_STAGES: readonly DentalLabStageMeta[] = Object.freeze([
	...CANONICAL_LAB_STAGES,
	...AUXILIARY_LAB_STAGES,
]);

export function mapDbStatusToStage(status: string | null | undefined): DentalLabStage {
	switch (status) {
		case "draft": case "sent": case "scan_sent": return "scan_sent";
		case "in_progress": case "in_production": return "in_production";
		case "shipped": return "shipped";
		case "fitting": case "fitting_ready": case "refitting": return "fitting_ready";
		case "received": case "in_clinic": case "ready": case "ready_in_clinic": return "in_clinic";
		case "completed": case "seated": case "fitted": return "seated";
		case "cancelled": return "cancelled";
		case "rejected_remake": case "rework": return "rejected_remake";
		default: return "scan_sent";
	}
}

export const STAGE_TO_DB_STATUS: Record<DentalLabStage, CanonicalPgLabStatus> = {
	scan_sent: "sent",
	in_production: "in_progress",
	fitting_ready: "fitting",
	in_clinic: "ready_in_clinic",
	seated: "completed",
	created: "sent",
	shipped: "shipped",
	cancelled: "cancelled",
	rejected_remake: "rejected_remake",
};

export interface OrthopedicMaterialMeta {
	readonly id: string;
	readonly titleRu: string;
	readonly shortTitle: string;
	readonly categoryRu: string;
	readonly defaultDurationDays: number;
	readonly baseLabCostKopecks: number;
	readonly defaultPatientPriceKopecks: number;
	readonly descriptionRu: string;
	readonly requiresShade: boolean;
	readonly allowsStumpShade: boolean;
	readonly standardWorkingDays: number;
	readonly defaultLabCostKopecks: number;
	readonly material: string;
}

/** 6 канонических ортопедических конструкций частной стоматологии РФ (Мандат 8n: 1-5 кресел) */
export const CANONICAL_LAB_MATERIALS: readonly OrthopedicMaterialMeta[] = Object.freeze([
	{
		id: "zirconia_multilayer", titleRu: "Циркониевая коронка Multi-layer (многослойный диоксид циркония)", shortTitle: "Диоксид циркония",
		categoryRu: "Несъёмное протезирование", defaultDurationDays: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.standardTurnaroundDays,
		baseLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.defaultZtlCostKopecks,
		defaultPatientPriceKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.defaultPatientPriceKopecks,
		descriptionRu: "Многослойный цирконий с естественной прозрачностью режущего края", requiresShade: true, allowsStumpShade: true,
		standardWorkingDays: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.standardTurnaroundDays,
		defaultLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.defaultZtlCostKopecks, material: "Диоксид циркония",
	},
	{
		id: "emax_press", titleRu: "Пресс-керамика (дисиликат лития — вкладка / винир / коронка)", shortTitle: "Дисиликат лития",
		categoryRu: "Несъёмное протезирование", defaultDurationDays: DENTAL_LAB_CONSTRUCTIONS.crown_emax.standardTurnaroundDays,
		baseLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_emax.defaultZtlCostKopecks,
		defaultPatientPriceKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_emax.defaultPatientPriceKopecks,
		descriptionRu: "Тонкий дисиликат лития для виниров и коронок в зоне улыбки", requiresShade: true, allowsStumpShade: true,
		standardWorkingDays: DENTAL_LAB_CONSTRUCTIONS.crown_emax.standardTurnaroundDays,
		defaultLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_emax.defaultZtlCostKopecks, material: "Дисиликат лития",
	},
	{
		id: "metal_ceramic_cocr", titleRu: "Металлокерамика на биосовместимом Co-Cr сплаве", shortTitle: "Металлокерамика",
		categoryRu: "Несъёмное протезирование", defaultDurationDays: DENTAL_LAB_CONSTRUCTIONS.metal_ceramic.standardTurnaroundDays,
		baseLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.metal_ceramic.defaultZtlCostKopecks,
		defaultPatientPriceKopecks: DENTAL_LAB_CONSTRUCTIONS.metal_ceramic.defaultPatientPriceKopecks,
		descriptionRu: "Прочная коронка с послойной керамической облицовкой", requiresShade: true, allowsStumpShade: false,
		standardWorkingDays: DENTAL_LAB_CONSTRUCTIONS.metal_ceramic.standardTurnaroundDays,
		defaultLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.metal_ceramic.defaultZtlCostKopecks, material: "Металлокерамика Co-Cr",
	},
	{
		id: "clasp_prosthesis", titleRu: "Бюгельный протез с прецизионной замковой фиксацией", shortTitle: "Бюгельный протез",
		categoryRu: "Съёмное протезирование", defaultDurationDays: DENTAL_LAB_CONSTRUCTIONS.clasp_denture.standardTurnaroundDays,
		baseLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.clasp_denture.defaultZtlCostKopecks,
		defaultPatientPriceKopecks: DENTAL_LAB_CONSTRUCTIONS.clasp_denture.defaultPatientPriceKopecks,
		descriptionRu: "Литая дуга, которая равномерно распределяет жевательную нагрузку", requiresShade: true, allowsStumpShade: false,
		standardWorkingDays: DENTAL_LAB_CONSTRUCTIONS.clasp_denture.standardTurnaroundDays,
		defaultLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.clasp_denture.defaultZtlCostKopecks, material: "Бюгельный протез",
	},
	{
		id: "zirconia_abutment", titleRu: "Индивидуальный циркониевый абатмент на Ti-Base", shortTitle: "Циркониевый абатмент",
		categoryRu: "Протезирование на имплантатах", defaultDurationDays: 5, baseLabCostKopecks: 650000, defaultPatientPriceKopecks: 1800000,
		descriptionRu: "Индивидуальный анатомический переходник с титановым основанием Ti-Base", requiresShade: true, allowsStumpShade: true,
		standardWorkingDays: 5, defaultLabCostKopecks: 650000, material: "Цирконий на титане",
	},
	{
		id: "pmma_temp", titleRu: "Временная CAD/CAM коронка PMMA", shortTitle: "Временная PMMA",
		categoryRu: "Временные конструкции", defaultDurationDays: 2, baseLabCostKopecks: 120000, defaultPatientPriceKopecks: 450000,
		descriptionRu: "Фрезерованная временная коронка — защищает зуб и формирует контур десны", requiresShade: true, allowsStumpShade: false,
		standardWorkingDays: 2, defaultLabCostKopecks: 120000, material: "CAD/CAM PMMA",
	},
	{
		id: "aligner_splint", titleRu: "Ортодонтический элайнер / ретенционная каппа", shortTitle: "Каппа / элайнер",
		categoryRu: "Ортодонтия и элайнеры", defaultDurationDays: DENTAL_LAB_CONSTRUCTIONS.aligner_splint.standardTurnaroundDays,
		baseLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.aligner_splint.defaultZtlCostKopecks,
		defaultPatientPriceKopecks: DENTAL_LAB_CONSTRUCTIONS.aligner_splint.defaultPatientPriceKopecks,
		descriptionRu: "Прозрачная термоформованная каппа для выравнивания зубов", requiresShade: false, allowsStumpShade: false,
		standardWorkingDays: DENTAL_LAB_CONSTRUCTIONS.aligner_splint.standardTurnaroundDays,
		defaultLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.aligner_splint.defaultZtlCostKopecks, material: "Биополимер",
	},
]);

export interface VitaShadeSSOT {
	readonly code: string;
	readonly label: string;
	readonly group: "Bleach" | "A" | "B" | "C" | "D";
	readonly approxHex: string;
	readonly hexColor?: string | undefined;
}

export type VitaShadeMeta = VitaShadeSSOT;

/** Каноническая шкала VITA Classical (A1–D4) + Bleach (BL1–BL4) с реалистичными Hex-тонами */
export const VITA_SHADES_SSOT: readonly VitaShadeSSOT[] = Object.freeze([
	{ code: "BL1", label: "BL1 (Ультра-белый)", group: "Bleach", approxHex: "#FFFFFF", hexColor: "#FFFFFF" },
	{ code: "BL2", label: "BL2 (Экстра-светлый)", group: "Bleach", approxHex: "#FBF9F0", hexColor: "#FBF9F0" },
	{ code: "BL3", label: "BL3 (Светлый опалесцент)", group: "Bleach", approxHex: "#F7F3E6", hexColor: "#F7F3E6" },
	{ code: "BL4", label: "BL4 (Мягкий отбеленный)", group: "Bleach", approxHex: "#F3EEDB", hexColor: "#F3EEDB" },
	{ code: "A1", label: "A1 (Светлый красновато-коричневый)", group: "A", approxHex: "#EFE8D6", hexColor: "#EFE8D6" },
	{ code: "A2", label: "A2 (Универсальный естественный)", group: "A", approxHex: "#E7DCBF", hexColor: "#E7DCBF" },
	{ code: "A3", label: "A3 (Насыщенный дентинный)", group: "A", approxHex: "#DFCFA5", hexColor: "#DFCFA5" },
	{ code: "A3.5", label: "A3.5 (Тёмный дентинный)", group: "A", approxHex: "#D3BF8E", hexColor: "#D3BF8E" },
	{ code: "A4", label: "A4 (Интенсивный коричневый)", group: "A", approxHex: "#C3AB74", hexColor: "#C3AB74" },
	{ code: "B1", label: "B1 (Светлый красновато-жёлтый)", group: "B", approxHex: "#EFEBD9", hexColor: "#EFEBD9" },
	{ code: "B2", label: "B2 (Естественный желтоватый)", group: "B", approxHex: "#E6DCB9", hexColor: "#E6DCB9" },
	{ code: "B3", label: "B3 (Тёплый золотистый)", group: "B", approxHex: "#DFCFA1", hexColor: "#DFCFA1" },
	{ code: "B4", label: "B4 (Интенсивный золотистый)", group: "B", approxHex: "#CEBA84", hexColor: "#CEBA84" },
	{ code: "C1", label: "C1 (Светлый сероватый)", group: "C", approxHex: "#E7E2D5", hexColor: "#E7E2D5" },
	{ code: "C2", label: "C2 (Средний серый)", group: "C", approxHex: "#DBD4C2", hexColor: "#DBD4C2" },
	{ code: "C3", label: "C3 (Пепельно-серый)", group: "C", approxHex: "#CCC3AF", hexColor: "#CCC3AF" },
	{ code: "C4", label: "C4 (Тёмно-серый)", group: "C", approxHex: "#B9AE98", hexColor: "#B9AE98" },
	{ code: "D2", label: "D2 (Светлый красно-серый)", group: "D", approxHex: "#E4DEC9", hexColor: "#E4DEC9" },
	{ code: "D3", label: "D3 (Тёплый серый)", group: "D", approxHex: "#D8CEB3", hexColor: "#D8CEB3" },
	{ code: "D4", label: "D4 (Насыщенный красновато-серый)", group: "D", approxHex: "#C6B999", hexColor: "#C6B999" },
]);

export interface StumpShadeItem {
	readonly code: string;
	readonly label: string;
	readonly hexColor: string;
}

export const STUMP_SHADES: readonly StumpShadeItem[] = Object.freeze([
	{ code: "ND1", label: "ND1 (Отбеленная культя)", hexColor: "#F5EFE1" },
	{ code: "ND2", label: "ND2 (Светлая витальная)", hexColor: "#EADDC6" },
	{ code: "ND3", label: "ND3 (Средняя витальная)", hexColor: "#DFC9A8" },
	{ code: "ND4", label: "ND4 (Тёмная витальная)", hexColor: "#D0B58E" },
	{ code: "ND5", label: "ND5 (Слегка изменённая в цвете)", hexColor: "#BF9F74" },
	{ code: "ND6", label: "ND6 (Дисколорит средней степени)", hexColor: "#AB895E" },
	{ code: "ND7", label: "ND7 (Выраженный дисколорит)", hexColor: "#8D6E48" },
	{ code: "ND8", label: "ND8 (Тёмно-коричневая культя)", hexColor: "#6A4E32" },
	{ code: "ND9", label: "ND9 (Металлическая культевая вкладка)", hexColor: "#7A7D84" },
]);

export const UPPER_JAW_TEETH: readonly number[] = Object.freeze([17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27]);
export const LOWER_JAW_TEETH: readonly number[] = Object.freeze([47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37]);
export const FDI_QUICK_TEETH: readonly number[] = Object.freeze([...UPPER_JAW_TEETH, ...LOWER_JAW_TEETH]);

/** Демо-список зуботехнических лабораторий (изолирован строго за isDemoShowcaseMode, DEF-19-01) */
export const DEMO_CLINIC_LABORATORIES: readonly string[] = Object.freeze([
	"Цифровая зуботехническая лаборатория",
	"Орто-Мастер ЗТЛ (Прецизионная ортопедия)",
	"Премиум-Смайл Лаб (Эстетическая керамика)",
	"Собственная зуботехническая лаборатория клиники",
]);

/** Возвращает лаборатории клиники с изоляцией демо-данных */
export function getClinicLaboratories(): readonly string[] {
	return isDemoShowcaseMode() ? DEMO_CLINIC_LABORATORIES : [];
}

const EMPTY_CLINIC_LABS_PROXY_TARGET: readonly string[] = [];

export const CLINIC_LABORATORIES: readonly string[] = new Proxy(
	EMPTY_CLINIC_LABS_PROXY_TARGET,
	{
		get(_target, prop, receiver) {
			const list = getClinicLaboratories();
			const value = Reflect.get(list, prop, list);
			return typeof value === "function" ? value.bind(list) : value ?? Reflect.get(EMPTY_CLINIC_LABS_PROXY_TARGET, prop, receiver);
		},
		has(_target, prop) {
			return Reflect.has(getClinicLaboratories(), prop);
		},
		ownKeys() {
			return Reflect.ownKeys(getClinicLaboratories());
		},
		getOwnPropertyDescriptor(_target, prop) {
			return Reflect.getOwnPropertyDescriptor(getClinicLaboratories(), prop);
		},
	},
);

export interface DentalLabOrderEntry {
	readonly id: string;
	readonly orderNumber?: string | number | undefined;
	readonly patientId?: string | undefined;
	readonly patientName: string;
	readonly doctorName: string;
	readonly teeth: readonly number[];
	readonly materialId: string;
	readonly shadeCode: string;
	readonly stage: DentalLabStage;
	readonly labCostKopecks: number;
	readonly patientPriceKopecks: number;
	readonly laboratoryName: string;
	readonly createdAt: string;
	readonly dueDate: string;
	readonly notes?: string | undefined;
	readonly isUrgent?: boolean | undefined;
	readonly paidFromCashOperationId?: string | null | undefined;
	readonly isLockedInstalled?: boolean | undefined;
	readonly portalToken?: string | null | undefined;
	readonly workType?: string | null | undefined;
	readonly isWarranty?: boolean | undefined;
	readonly isWarrantyRework?: boolean | undefined;
	readonly attachedImageUrl?: string | null | undefined;
	readonly patientPhone?: string | undefined;
	readonly doctorId?: string | undefined;
}

/** Экспресс-расчет контрольных дат с учетом рабочих дней ЗТЛ в РФ (без сб и вс) */
export function addWorkingDaysRu(
	startDate: Date | string,
	workingDays: number,
	clinicTimezone?: string | null,
): Date {
	let current: Date;
	if (typeof startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(startDate.trim())) {
		const [y = 1970, m = 1, d = 1] = startDate.trim().split("-").map(Number);
		current = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
	} else if (typeof startDate === "string") {
		const candidate = clinicTimezone?.trim();
		const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
		const parsed = new Date(startDate);
		const [y = 1970, m = 1, d = 1] = formatDateIsoInTimeZone(parsed, tz).split("-").map(Number);
		current = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
	} else {
		// Anchor calendar day at UTC noon so it stays identical across clinic/OS timezones
		const isLocalMidnight =
			startDate.getHours() === 0 &&
			startDate.getMinutes() === 0 &&
			startDate.getSeconds() === 0 &&
			startDate.getMilliseconds() === 0;
		if (isLocalMidnight) {
			current = new Date(Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), 12, 0, 0));
		} else {
			const candidate = clinicTimezone?.trim();
			const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
			const [y = 1970, m = 1, d = 1] = formatDateIsoInTimeZone(startDate, tz).split("-").map(Number);
			current = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
		}
	}
	let added = 0;
	while (added < workingDays) {
		current.setUTCDate(current.getUTCDate() + 1);
		const dayOfWeek = current.getUTCDay();
		if (dayOfWeek !== 0 && dayOfWeek !== 6) added++;
	}
	return current;
}

export {
	formatKopecksToRub as formatKopecks,
	formatKopecksToRub as formatKopecksToRubles,
} from "@dental/shared";

export function calcNetRevenueKopecks(patientPriceKopecks: number, labCostKopecks: number): number {
	return Math.max(0, patientPriceKopecks - labCostKopecks);
}

const FALLBACK_STAGE: DentalLabStageMeta = {
	id: "scan_sent",
	stepNumber: 1,
	labelRu: "Оттиск / скан отправлен",
	shortLabel: "Отправлен",
	descriptionRu: "Цифровой скан или слепок передали курьеру лаборатории",
	colorClass: "text-[var(--teal-text)]",
	bgToken: "var(--teal-surface)",
	borderToken: "var(--primary)",
	textToken: "var(--teal-text)",
	badgeClass: "badge-teal",
	title: "Оттиск / скан отправлен",
};
const DEFAULT_STAGE: DentalLabStageMeta = CANONICAL_LAB_STAGES[0] ?? FALLBACK_STAGE;

export function getStageMeta(stageId: DentalLabStage | (string & {})): DentalLabStageMeta {
	return ALL_LAB_STAGES.find((s) => s.id === stageId) ?? DEFAULT_STAGE;
}

const FALLBACK_MATERIAL: OrthopedicMaterialMeta = {
	id: "zirconia_multilayer",
	titleRu: "Циркониевая коронка Multi-layer (многослойный диоксид циркония)",
	shortTitle: "Диоксид циркония",
	categoryRu: "Несъёмное протезирование",
	defaultDurationDays: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.standardTurnaroundDays,
	baseLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.defaultZtlCostKopecks,
	defaultPatientPriceKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.defaultPatientPriceKopecks,
	descriptionRu: "Многослойный цирконий с естественной прозрачностью режущего края",
	requiresShade: true,
	allowsStumpShade: true,
	standardWorkingDays: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.standardTurnaroundDays,
	defaultLabCostKopecks: DENTAL_LAB_CONSTRUCTIONS.crown_zirconia.defaultZtlCostKopecks,
	material: "Диоксид циркония",
};
const DEFAULT_MATERIAL: OrthopedicMaterialMeta = CANONICAL_LAB_MATERIALS[0] ?? FALLBACK_MATERIAL;

/**
 * Явное сопоставление ID материалов из экспресс-пресетов (`CHAIRSIDE_EXPRESS_PRESETS` /
 * `labMaterialsCatalog.ts`), прайс-матрицы (`labPriceMatrixData.ts`) и ортопедического
 * движка (`dentalLabWorkflowEngine.ts`) с каноническими записями `CANONICAL_LAB_MATERIALS`.
 */
export const LAB_MATERIAL_ID_ALIASES: Readonly<Record<string, string>> = Object.freeze({
	emax_lithium_disilicate: "emax_press",
	veneer_emax: "emax_press",
	veneer_emax_refractory: "emax_press",
	crown_emax: "emax_press",
	crown_emax_press: "emax_press",
	crown_zirconia: "zirconia_multilayer",
	crown_zirconia_multilayer: "zirconia_multilayer",
	pfm_cocr: "metal_ceramic_cocr",
	metal_ceramic: "metal_ceramic_cocr",
	metal_ceramic_noritake: "metal_ceramic_cocr",
	pmma_temporary: "pmma_temp",
	temporary_pmma: "pmma_temp",
	buegel_cocr_clasp: "clasp_prosthesis",
	clasp_denture_bredent: "clasp_prosthesis",
	clasp_denture: "clasp_prosthesis",
	biocompatible_3d_resin: "aligner_splint",
	aligner_ortho: "aligner_splint",
	aligners: "aligner_splint",
	ortho_aligners_pack: "aligner_splint",
	titanium_custom_abutment: "zirconia_abutment",
});

export function resolveCanonicalLabMaterialId(materialId: string): string {
	return LAB_MATERIAL_ID_ALIASES[materialId] ?? materialId;
}

export function getMaterialMeta(materialId: string): OrthopedicMaterialMeta {
	const canonicalId = resolveCanonicalLabMaterialId(materialId);
	return CANONICAL_LAB_MATERIALS.find((m) => m.id === canonicalId) ?? DEFAULT_MATERIAL;
}

export function isOrderOverdue(
	order: DentalLabOrderEntry,
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): boolean {
	if (order.stage === "in_clinic" || order.stage === "seated" || !order.dueDate) return false;
	const candidate = clinicTimezone?.trim();
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	const trimmed = order.dueDate.trim();
	let dueYmd: string;
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		dueYmd = trimmed;
	} else {
		const parsed = new Date(trimmed);
		if (Number.isNaN(parsed.getTime())) return false;
		dueYmd = formatDateIsoInTimeZone(parsed, tz);
	}
	return dueYmd < getClinicTodayYmd(tz, referenceDate);
}

export const SEED_LAB_ORDERS: readonly DentalLabOrderEntry[] = Object.freeze([
	{
		id: "lab-ord-1", orderNumber: "ЗТЛ-100", patientId: "01a00000-0000-0000-0000-000000000002", patientName: "Демо-пациент № 1", doctorName: "Демо-врач (ортопедия)",
		teeth: [11], materialId: "zirconia_multilayer", shadeCode: "A2", stage: "in_production",
		labCostKopecks: 750000, patientPriceKopecks: 2400000, laboratoryName: "Цифровая зуботехническая лаборатория",
		createdAt: "2026-10-25T09:30:00Z", dueDate: "2026-11-07", notes: "Циркониевая коронка Multi-layer (многослойный диоксид циркония)", isUrgent: false,
	},
	{
		id: "lab-ord-2", orderNumber: "ЗТЛ-101", patientId: "01a00000-0000-0000-0000-000000000001", patientName: "Демо-пациент № 2", doctorName: "Демо-врач (ортопедия)",
		teeth: [16], materialId: "zirconia_multilayer", shadeCode: "A1", stage: "in_clinic",
		labCostKopecks: 750000, patientPriceKopecks: 2400000, laboratoryName: "Цифровая зуботехническая лаборатория",
		createdAt: "2026-10-22T14:15:00Z", dueDate: "2026-11-05", notes: "Готово в клинике", isUrgent: false,
	},
	{
		id: "lab-ord-3", orderNumber: "ЗТЛ-102", patientId: "01a00000-0000-0000-0000-000000000003", patientName: "Демо-пациент № 3", doctorName: "Демо-врач (ортопедия)",
		teeth: [36], materialId: "zirconia_multilayer", shadeCode: "A3", stage: "seated",
		labCostKopecks: 750000, patientPriceKopecks: 2400000, laboratoryName: "Цифровая зуботехническая лаборатория",
		createdAt: "2026-10-20T11:00:00Z", dueDate: "2026-11-03", notes: "Установлено пациенту", isUrgent: false,
	},
	{
		id: "lab-ord-4", orderNumber: "ЗТЛ-104", patientId: "01a00000-0000-0000-0000-000000000004", patientName: "Демо-пациент № 4", doctorName: "Демо-врач (ортопедия)",
		teeth: [45, 46, 47], materialId: "metal_ceramic_cocr", shadeCode: "A3.5", stage: "scan_sent",
		labCostKopecks: 1140000, patientPriceKopecks: 4200000, laboratoryName: "Цифровая зуботехническая лаборатория",
		createdAt: "2026-10-30T16:45:00Z", dueDate: "2026-11-06", notes: "Мостовидный протез с промывным пространством в области 46", isUrgent: false,
	},
]);

// Обратная совместимость алиасов для других частей CRM
export const LAB_CONSTRUCTION_CATALOG = CANONICAL_LAB_MATERIALS;
export const VITA_SHADES = VITA_SHADES_SSOT;
export const LAB_STAGES = CANONICAL_LAB_STAGES;
export type LabConstructionType = OrthopedicMaterialMeta;
export type LabStageId = DentalLabStage | "draft" | "sent" | "in_progress" | "fitting" | "ready" | "installed" | "warranty";
export { DENTAL_LAB_CONSTRUCTIONS } from "@dental/shared";

export interface PartnerLaboratory {
	readonly id: string;
	readonly name: string;
	readonly phone: string;
	readonly courierCutoffTime: string;
	readonly city: string;
	readonly isDefault?: boolean | undefined;
}

/** Демо-список партнерских лабораторий (изолирован строго за isDemoShowcaseMode, DEF-19-01) */
export const DEMO_PARTNER_LABS: readonly PartnerLaboratory[] = Object.freeze([
	{ id: "lab_artdent", name: "Цифровая зуботехническая лаборатория", phone: "", courierCutoffTime: "17:00", city: "Москва", isDefault: true },
	{ id: "lab_ortho", name: "Орто-Мастер ЗТЛ (Высокоточная ортопедия)", phone: "+7 (916) 555-88-99", courierCutoffTime: "18:00", city: "Москва" },
	{ id: "lab_premium", name: "Премиум-Смайл Лаб (Эстетическая керамика)", phone: "+7 (985) 123-45-67", courierCutoffTime: "16:30", city: "Москва" },
	{ id: "lab_inhouse", name: "Собственная лаборатория клиники", phone: "Внутр. 104", courierCutoffTime: "20:00", city: "Клиника" },
]);

/** Возвращает партнерские лаборатории с изоляцией демо-данных */
export function getPartnerLaboratories(): readonly PartnerLaboratory[] {
	return isDemoShowcaseMode() ? DEMO_PARTNER_LABS : [];
}

/** @deprecated Используйте getPartnerLaboratories() — не экспортировать демо-телефоны напрямую в прод */
export const PARTNER_LABS: readonly PartnerLaboratory[] = [];

export interface LabFastPreset {
	readonly id: string;
	readonly label: string;
	readonly workTypeId: string;
	readonly shadeCode: string;
	readonly stumpShadeCode?: string | undefined;
	readonly daysOffset: number;
	readonly isWarranty?: boolean | undefined;
}

export const LAB_FAST_PRESETS: readonly LabFastPreset[] = Object.freeze([
	{ id: "preset_zr_a2", label: "Цирконий A2", workTypeId: "zirconia_multilayer", shadeCode: "A2", stumpShadeCode: "ND2", daysOffset: 5 },
	{ id: "preset_emax_a1", label: "Дисиликат лития A1", workTypeId: "emax_press", shadeCode: "A1", stumpShadeCode: "ND1", daysOffset: 5 },
	{ id: "preset_veneer_bl2", label: "Винир BL2", workTypeId: "emax_press", shadeCode: "BL2", stumpShadeCode: "ND1", daysOffset: 7 },
	{ id: "preset_pmma_a2", label: "Временная PMMA A2", workTypeId: "pmma_temp", shadeCode: "A2", daysOffset: 2 },
	{ id: "preset_bridge_a3", label: "Мост цирконий A3", workTypeId: "zirconia_multilayer", shadeCode: "A3", stumpShadeCode: "ND3", daysOffset: 7 },
	{ id: "preset_aligner", label: "Каппа / элайнер", workTypeId: "aligner_splint", shadeCode: "", daysOffset: 4 },
]);

export interface DoctorNetRevenueCalculation {
	readonly orthoGrossKopecks: number;
	readonly labCostKopecks: number;
	readonly netRevenueKopecks: number;
	readonly doctorPercent: number;
	readonly doctorWageKopecks: number;
}

export function calculateZtlPayrollNetRevenue(
	orthoGrossKopecks: number,
	labCostKopecks: number,
	doctorPercent = 25,
	isWarranty = false,
): DoctorNetRevenueCalculation {
	const effectiveLabCost = isWarranty ? 0 : Math.max(0, labCostKopecks);
	const netRevenue = Math.max(0, orthoGrossKopecks - effectiveLabCost);
	const safeDoctorPct = Math.min(100, Math.max(0, Number.isFinite(doctorPercent) ? doctorPercent : 25));
	const doctorWageKopecks = percentageOfKopecks(
		toExactKopecks(Math.round(netRevenue)),
		Math.round(safeDoctorPct * 100),
	);
	return {
		orthoGrossKopecks,
		labCostKopecks: effectiveLabCost,
		netRevenueKopecks: netRevenue,
		doctorPercent: safeDoctorPct,
		doctorWageKopecks,
	};
}

export function formatDateIso(
	date: Date = new Date(),
	clinicTimezone?: string | null,
): string {
	const candidate = clinicTimezone?.trim();
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	return formatDateIsoInTimeZone(date, tz);
}

export function formatRuDate(
	isoOrDate?: string | Date | number | null,
	clinicTimezone?: string | null,
): string {
	if (isoOrDate == null || isoOrDate === "") return "—";
	if (typeof isoOrDate === "string") {
		const trimmed = isoOrDate.trim();
		if (!trimmed) return "—";
		if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
			const [y = "", m = "", d = ""] = trimmed.split("-");
			return y && m && d ? `${d}.${m}.${y}` : trimmed;
		}
		const parsed = new Date(trimmed);
		if (Number.isNaN(parsed.getTime())) return trimmed;
		return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "DD.MM.YYYY");
	}
	const parsed = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
	if (Number.isNaN(parsed.getTime())) return "—";
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "DD.MM.YYYY");
}

export type PartnerDentalLab = PartnerLaboratory;
export interface DentalLabCatalogItem extends OrthopedicMaterialMeta {
	readonly materialNameRu?: string;
}
export const DENTAL_LAB_CATALOG = CANONICAL_LAB_MATERIALS;
export type VitaShadeItem = VitaShadeSSOT;
export function getVitaHex(code: string): string {
	const found = VITA_SHADES_SSOT.find((s) => s.code.toUpperCase() === code.toUpperCase());
	return found?.approxHex || "#E7DCBF";
}
export type DentalLabOrder = DentalLabOrderEntry;
export const SAMPLE_LAB_ORDERS = SEED_LAB_ORDERS;
export type LabStageDef = DentalLabStageMeta;

// Поля `mat` сохраняют ID из `labMaterialsCatalog.ts` и API `labRestorationNormalizers.ts`,
// а `getMaterialMeta()` преобразует их в `CANONICAL_LAB_MATERIALS` через `LAB_MATERIAL_ID_ALIASES`.
export const CHAIRSIDE_EXPRESS_PRESETS = [
	{ id: "zirconia_prettau", title: "Коронка из диоксида циркония (многослойная)", shortTitle: "Циркониевая коронка (многослойная)", mat: "zirconia_multilayer", type: "single_crown", days: 5, shade: "A2" },
	{ id: "emax_press", title: "Коронка из дисиликата лития прессованная", shortTitle: "Дисиликат лития (пресс-керамика)", mat: "emax_lithium_disilicate", type: "single_crown", days: 5, shade: "A2" },
	{ id: "pfm_cocr", title: "Металлокерамика", shortTitle: "Металлокерамика CoCr", mat: "pfm_cocr", type: "single_crown", days: 5, shade: "A3" },
	{ id: "pmma_cadcam", title: "Временная PMMA CAD/CAM", shortTitle: "Временная PMMA CAD/CAM", mat: "pmma_temporary", type: "single_crown", days: 2, shade: "A2" },
	{ id: "buegel_clasp", title: "Съёмный бюгельный протез", shortTitle: "Съёмный бюгельный протез", mat: "buegel_cocr_clasp", type: "clasp_denture", days: 7, shade: "A3" },
	{ id: "aligners_set", title: "Элайнеры (набор капп)", shortTitle: "Элайнеры (набор капп)", mat: "biocompatible_3d_resin", type: "aligners", days: 7, shade: "BL2" },
] as const;

export const VITA_EXPRESS_SHADES = ["A1", "A2", "A3", "A3.5", "B1", "Bleach"] as const;

export { getBridgeSpanTeeth } from "./fdiPickerModules/fdiBridgeSpanHelper.js";

export * from "./orderEngine/labExpressPresetsData.js";
