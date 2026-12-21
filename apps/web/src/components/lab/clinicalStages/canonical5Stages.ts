export type Canonical5LabStatus = "sent" | "in_progress" | "fitting" | "ready" | "completed";

export interface Canonical5LabStatusItem {
	readonly id: Canonical5LabStatus;
	readonly step: number;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly descRu: string;
	readonly badgeClass: string;
}

export const CANONICAL_5_CLINICAL_LAB_STATUSES: readonly Canonical5LabStatusItem[] = [
	{
		id: "sent",
		step: 1,
		labelRu: "1. Слепок или скан — отправлен",
		shortLabelRu: "Слепок/Скан",
		descRu: "Передали слепок или 3D-скан и задание в лабораторию",
		badgeClass: "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300",
	},
	{
		id: "in_progress",
		step: 2,
		labelRu: "2. В работе у техника",
		shortLabelRu: "Каркас/Примерка",
		descRu: "Техник моделирует и фрезерует каркас или наносит керамику",
		badgeClass: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300",
	},
	{
		id: "fitting",
		step: 3,
		labelRu: "3. Примерка у пациента",
		shortLabelRu: "Нанесение керамики",
		descRu: "Примеряем каркас, бисквит или восковую модель и подбираем керамику",
		badgeClass: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]",
	},
	{
		id: "ready",
		step: 4,
		labelRu: "4. Готово в клинике",
		shortLabelRu: "Готовая работа",
		descRu: "Лаборатория прислала готовую работу — ждёт пациента на сдачу",
		badgeClass: "bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300",
	},
	{
		id: "completed",
		step: 5,
		labelRu: "5. Зафиксировано и сдано",
		shortLabelRu: "Фиксация",
		descRu: "Установили конструкцию пациенту и выдали паспорт изделия",
		badgeClass: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
	},
] as const;

export interface CanonicalManufacturing5StageItem {
	readonly id: "impression_scan" | "framework_fitting" | "ceramic_layering" | "ready_in_clinic" | "patient_fixation";
	readonly step: number;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly descRu: string;
	readonly badgeClass: string;
}

export const CANONICAL_MANUFACTURING_5_STAGES: readonly CanonicalManufacturing5StageItem[] = [
	{
		id: "impression_scan",
		step: 1,
		labelRu: "1. Слепок / Скан",
		shortLabelRu: "Слепок/Скан",
		descRu: "Отправили слепок или 3D-скан в лабораторию",
		badgeClass: "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300",
	},
	{
		id: "framework_fitting",
		step: 2,
		labelRu: "2. Каркас / Примерка",
		shortLabelRu: "Каркас/Примерка",
		descRu: "Техник фрезерует или отливает каркас и проверяет посадку",
		badgeClass: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300",
	},
	{
		id: "ceramic_layering",
		step: 3,
		labelRu: "3. Нанесение керамики",
		shortLabelRu: "Нанесение керамики",
		descRu: "Техник послойно наносит керамику, глазурует и доводит цвет",
		badgeClass: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]",
	},
	{
		id: "ready_in_clinic",
		step: 4,
		labelRu: "4. Готовая работа",
		shortLabelRu: "Готовая работа",
		descRu: "Проверили готовую работу — она ждёт пациента в клинике",
		badgeClass: "bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300",
	},
	{
		id: "patient_fixation",
		step: 5,
		labelRu: "5. Фиксация",
		shortLabelRu: "Фиксация",
		descRu: "Постоянная фиксация на цемент или винт",
		badgeClass: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
	},
] as const;

export function mapTo5StageLabStatus(rawStatus?: string | null): Canonical5LabStatus {
	if (!rawStatus) return "sent";
	const s = rawStatus.toLowerCase().trim();
	if (s === "draft" || s === "sent" || s === "sent_to_lab" || s === "impression_sent" || s === "impression_scan" || s === "impression_taken" || s === "courier_sent") {
		return "sent";
	}
	if (
		s === "in_progress" || s === "in_production" || s === "cad_design" || s === "model_cad_design" ||
		s === "cad_modeling" || s === "milling_wax_up" || s === "framework_wax_milling" ||
		s === "sintering_ceramic_layering" || s === "ceramic_layering" || s === "warranty_rework"
	) {
		return "in_progress";
	}
	if (
		s === "fitting" || s === "refitting" || s === "try_in_fitting" ||
		s === "fitting_in_mouth" || s === "fitting_scheduled" || s === "framework_fitting" || s === "fitting_ready"
	) {
		return "fitting";
	}
	if (
		s === "ready" || s === "ready_in_clinic" || s === "in_clinic" || s === "shipped" || s === "received" || s === "delivered" ||
		s === "final_glaze" || s === "glaze_finish" || s === "delivered_to_clinic" || s === "ready_fixation"
	) {
		return "ready";
	}
	if (s === "completed" || s === "fitted" || s === "seated" || s === "installed_in_mouth" || s === "installed_completed" || s === "delivered_completed" || s === "delivered_to_patient" || s === "patient_fixation") {
		return "completed";
	}
	return "sent";
}

export const LAB_ORDER_STAGES = [
	{
		id: "sent" as const,
		name: "1. Слепок / Скан",
		desc: "Передали слепок или скан и заказ в лабораторию",
		step: 1,
		color: "text-blue-600 bg-blue-50 border-blue-200 dark:bg-blue-900/30 dark:border-blue-700 dark:text-blue-300",
		badgeColor: "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300",
	},
	{
		id: "in_progress" as const,
		name: "2. В работе у техника",
		desc: "Техник моделирует и фрезерует каркас или наносит керамику",
		step: 2,
		color: "text-indigo-600 bg-indigo-50 border-indigo-200 dark:bg-indigo-900/30 dark:border-indigo-700 dark:text-indigo-300",
		badgeColor: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300",
	},
	{
		id: "fitting" as const,
		name: "3. Примерка",
		desc: "Примеряем каркас или постановку у пациента",
		step: 3,
		color: "text-[var(--warning-ink)] bg-[var(--warning-soft)] border-[var(--warning-line)]",
		badgeColor: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]",
	},
	{
		id: "ready" as const,
		name: "4. Готов в клинике",
		desc: "Готовая конструкция уже в клинике и ждёт пациента",
		step: 4,
		color: "text-teal-600 bg-teal-50 border-teal-200 dark:bg-teal-900/30 dark:border-teal-700 dark:text-teal-300",
		badgeColor: "bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300",
	},
	{
		id: "completed" as const,
		name: "5. Зафиксировано",
		desc: "Установили конструкцию и выдали гарантийный паспорт",
		step: 5,
		color: "text-emerald-600 bg-emerald-50 border-emerald-200 dark:bg-emerald-900/30 dark:border-emerald-700 dark:text-emerald-300",
		badgeColor: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
	},
] as const;

export type LabOrderStageKey =
	| (typeof LAB_ORDER_STAGES)[number]["id"]
	| Canonical5LabStatus
	| "sent_to_lab"
	| "fitting_scheduled"
	| "delivered_completed"
	| "correction_remake"
	| "model_cad_design"
	| "framework_wax_milling"
	| "sintering_ceramic_layering"
	| "fitting_in_mouth"
	| "final_glaze"
	| "delivered_to_clinic"
	| "impression_scan"
	| "cad_modeling"
	| "milling_casting"
	| "framework_fitting"
	| "ceramic_layering"
	| "ready_in_clinic"
	| "patient_fixation";
