/**
 * apps/web/src/components/visit/view/fastPrintModules/fastPrintDiaryBuilder.ts
 *
 * Генератор печатного бланка дневника стоматологического осмотра (вкладыш в медкарту)
 * и печатной формы медицинской карты приёма.
 * Строго 0 мультяшных эмодзи (Мандат 8d, Грех №7) — только официальная медицинская типографика.
 */

import type { QueryClient } from "@tanstack/react-query";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
} from "../../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../../lib/queryClient";
import { useAppStore } from "../../../../store/appStore";
import { formatRuDateShort } from "../../../../utils/dateUtils";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { isPlainRecord, readOptionalStringProp } from "../../../../utils/typeGuards";
import { escapeHtml, type A4DocumentMedicalCardData } from "@dental/shared";
import type {
	FastPrintPatientContext,
	FastPrintDoctorContext,
	FastPrintAppointmentContext,
	FastPrintVisitNoteFormContext,
	FastPrintDashboardContext,
	ToothStateRecord,
	FastPrintClinicRequisites,
	DmftCalculationResult,
} from "./fastPrintTypes";

export interface FastPrintClinicalDiaryParams {
	readonly activePatient?: FastPrintPatientContext | null | undefined;
	readonly activeDoctor?: FastPrintDoctorContext | null | undefined;
	readonly activeAppointment?: FastPrintAppointmentContext | null | undefined;
	readonly visitNoteForm?: FastPrintVisitNoteFormContext | null | undefined;
	readonly isClosed?: boolean | undefined;
	readonly watermarkText?: string | undefined;
	readonly dashboard?: FastPrintDashboardContext | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | number | undefined;
	readonly teethFormula?: Record<string | number, ToothStateRecord | string | { state?: string; status?: string; label?: string } | undefined> | null | undefined;
	readonly selectedToothForMenu?:
		| string
		| number
		| { code: string; label?: string | undefined; state?: string | undefined; [key: string]: unknown }
		| null
		| undefined;
}

export type FastPrint043Params = FastPrintClinicalDiaryParams;

export interface FastPrintDiarySheetParams {
	readonly activePatient?: FastPrintPatientContext | null | undefined;
	readonly activeDoctor?: FastPrintDoctorContext | null | undefined;
	readonly visitNoteForm?: FastPrintVisitNoteFormContext | null | undefined;
	readonly visitDate?: Date | string | null | undefined;
	readonly toothNumber?: number | string | null | undefined;
	readonly isSigned?: boolean | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | number | undefined;
}

export function resolveFastPrintClinicTimezone(
	dashboard?: FastPrintDashboardContext | null | undefined,
	explicitTimezone?: string | null | undefined,
	queryClient: QueryClient = denteQueryClient,
): string {
	const storeState = useAppStore.getState();
	const dashboardRec = isPlainRecord(dashboard) ? dashboard : undefined;
	const clinicSettings = isPlainRecord(dashboardRec?.clinicSettings) ? dashboardRec.clinicSettings : undefined;
	const profile = isPlainRecord(clinicSettings?.profile) ? clinicSettings.profile : undefined;
	const organization = isPlainRecord(dashboardRec?.organization) ? dashboardRec.organization : undefined;
	const storeProfile = storeState.dashboard?.clinicSettings?.profile;
	const orgId =
		readOptionalStringProp(profile, "organizationId") ??
		readOptionalStringProp(organization, "id") ??
		storeProfile?.organizationId;
	const activeBranchTimezone = readActiveBranchTimezoneFromQueryClient(
		queryClient,
		storeState.activeClinicId,
		orgId,
	);
	const dashboardProfileTimezone =
		readOptionalStringProp(profile, "timezone") ??
		readOptionalStringProp(organization, "timezone") ??
		storeProfile?.timezone ??
		null;
	const draftProfileTimezone = storeState.clinicProfileDraft?.timezone ?? null;
	return resolveEffectiveClinicTimezone({
		explicitTimezone,
		activeBranchTimezone,
		dashboardProfileTimezone,
		draftProfileTimezone,
	});
}

export function formatFastPrintDate(
	value: Date | string | number | null | undefined,
	clinicTimezone: string,
	fallbackDate?: Date | string | number | undefined,
): string {
	if (typeof value === "string") {
		const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
		if (dateOnly) {
			return `${dateOnly[3]}.${dateOnly[2]}.${dateOnly[1]}`;
		}
	}
	if (value !== null && value !== undefined && value !== "") {
		const parsed = value instanceof Date ? value : new Date(value);
		if (!Number.isNaN(parsed.getTime())) {
			return formatInClinicTz(parsed, clinicTimezone, "DD.MM.YYYY");
		}
	}
	const rawFallback = fallbackDate !== undefined ? new Date(fallbackDate) : new Date();
	const safeFallback = Number.isNaN(rawFallback.getTime()) ? new Date() : rawFallback;
	return formatInClinicTz(safeFallback, clinicTimezone, "DD.MM.YYYY");
}

export function printHtmlViaIframe(htmlContent: string, documentTitle = "Печать"): void {
	if (typeof document === "undefined") return;

	const iframe = document.createElement("iframe");
	iframe.style.position = "fixed";
	iframe.style.right = "0";
	iframe.style.bottom = "0";
	iframe.style.width = "0";
	iframe.style.height = "0";
	iframe.style.border = "0";
	iframe.title = documentTitle;

	document.body.appendChild(iframe);

	const iframeDoc = iframe.contentWindow?.document;
	if (!iframeDoc) {
		document.body.removeChild(iframe);
		return;
	}

	iframeDoc.open();
	iframeDoc.write(htmlContent);
	iframeDoc.close();

	iframe.onload = () => {
		try {
			iframe.contentWindow?.focus();
			iframe.contentWindow?.print();
		} catch (e) {
			clientLogger.error("Error invoking print dialog", e, { module: "fastPrintDiaryBuilder" });
		} finally {
			setTimeout(() => {
				if (document.body.contains(iframe)) {
					document.body.removeChild(iframe);
				}
			}, 2000);
		}
	};
}

export function extractClinicRequisites(dashboard: FastPrintDashboardContext | null | undefined): FastPrintClinicRequisites {
	const dashboardRec = isPlainRecord(dashboard) ? dashboard : undefined;
	const clinicSettings = isPlainRecord(dashboardRec?.clinicSettings) ? dashboardRec.clinicSettings : undefined;
	const profile = isPlainRecord(clinicSettings?.profile) ? clinicSettings.profile : undefined;
	const organization = isPlainRecord(dashboardRec?.organization) ? dashboardRec.organization : undefined;

	const clinicName = (
		readOptionalStringProp(organization, "name") ||
		readOptionalStringProp(dashboardRec, "organizationName") ||
		readOptionalStringProp(clinicSettings, "clinicName") ||
		readOptionalStringProp(profile, "brandName") ||
		""
	).trim();
	const clinicAddress =
		readOptionalStringProp(organization, "address") ||
		readOptionalStringProp(clinicSettings, "address") ||
		readOptionalStringProp(profile, "address") ||
		"—";
	const clinicPhone =
		readOptionalStringProp(organization, "phone") ||
		readOptionalStringProp(clinicSettings, "phone") ||
		readOptionalStringProp(profile, "phone") ||
		"—";
	const clinicOgrn =
		readOptionalStringProp(organization, "ogrn") ||
		readOptionalStringProp(clinicSettings, "ogrn") ||
		readOptionalStringProp(profile, "ogrn") ||
		"—";
	const clinicInn =
		readOptionalStringProp(organization, "inn") ||
		readOptionalStringProp(clinicSettings, "inn") ||
		readOptionalStringProp(profile, "inn") ||
		"—";
	const license =
		readOptionalStringProp(organization, "licenseNumber") ||
		readOptionalStringProp(organization, "license") ||
		readOptionalStringProp(clinicSettings, "licenseNumber") ||
		readOptionalStringProp(profile, "medicalLicenseNumber") ||
		"—";

	return {
		clinicName,
		clinicAddress,
		clinicPhone,
		clinicOgrn,
		clinicInn,
		license,
	};
}

export function normalizeOdontogramForDmft(
	teethFormula: Record<string | number, ToothStateRecord | string | { state?: string | undefined; status?: string | undefined; label?: string | undefined } | undefined> | null | undefined,
): DmftCalculationResult {
	let decayed = 0;
	let missing = 0;
	let filled = 0;

	if (!teethFormula) return { decayed: 0, missing: 0, filled: 0, total: 0 };

	for (const tooth of Object.values(teethFormula)) {
		if (!tooth) continue;
		const state = typeof tooth === "string" ? tooth.toLowerCase().trim() : String(tooth.state || tooth.status || tooth.label || "").toLowerCase().trim();
		if (
			state.includes("caries") ||
			state.includes("кариес") ||
			state.includes("pulp") ||
			state.includes("пульп") ||
			state.includes("perio") ||
			state.includes("перио") ||
			state === "c" ||
			state.startsWith("c_")
		) {
			decayed++;
		} else if (
			state.includes("miss") ||
			state.includes("extract") ||
			state.includes("отсутств") ||
			state.includes("удал") ||
			state === "r" ||
			state.startsWith("r_")
		) {
			missing++;
		} else if (
			state.includes("fill") ||
			state.includes("пломб") ||
			state.includes("crown") ||
			state.includes("коронк") ||
			state === "f" ||
			state.startsWith("f_")
		) {
			filled++;
		}
	}

	return {
		decayed,
		missing,
		filled,
		total: decayed + missing + filled,
	};
}

/**
 * Собирает официальный HTML-лист дневника приёма для вклейки в медицинскую карту 043/у.
 * 0 эмодзи, строго регламентированная медицинская типографика ГОСТ.
 */
export function buildFastPrintDiarySheetHtml(params: FastPrintDiarySheetParams): string {
	if (!params.activePatient || !params.activePatient.fullName) {
		throw new Error("Пациент не выбран. Печать невозможна");
	}
	const patientName = params.activePatient.fullName;
	const cardNumber = params.activePatient.cardNumber || params.activePatient.medicalCardNumber || params.activePatient.id || "—";
	const doctorName = params.activeDoctor?.fullName?.trim() || "";
	const specialty = params.activeDoctor?.specialty?.trim() || "";
	const clinicTz = resolveFastPrintClinicTimezone(undefined, params.clinicTimezone);
	const dateStr = formatFastPrintDate(params.visitDate, clinicTz, params.referenceDate);

	const complaints = params.visitNoteForm?.complaint || "Жалоб активно не предъявляет (профилактический осмотр).";
	const anamnesis = params.visitNoteForm?.anamnesis || "Соматически здоров. Аллергоанамнез не отягощен.";
	const objective = params.visitNoteForm?.objectiveStatus || "Слизистая оболочка полости рта бледно-розовая, влажная. Зондирование безболезненно.";
	const diagnosis = params.visitNoteForm?.diagnosis || "Z01.2 Стоматологическое обследование и гигиена полости рта (Норма)";
	const treatmentPlan = params.visitNoteForm?.treatmentPlan || "Проведена профессиональная гигиена и санация полости рта.";
	const recommendations = params.visitNoteForm?.recommendations || "Плановый осмотр через 6 месяцев. Щадящая диета 24 ч.";

	const clinicTitle = params.clinicName?.trim() || "";
	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8" />
	<title>Дневник приёма — ${escapeHtml(patientName)} (${escapeHtml(cardNumber)})</title>
	<style>
		@page { size: A4; margin: 15mm 15mm 15mm 20mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.35; color: #000; margin: 0; padding: 0; }
		.watermark { position: fixed; top: 40%; left: 15%; width: 70%; text-align: center; font-size: 52pt; font-weight: bold; color: rgba(180, 180, 180, 0.22); transform: rotate(-30deg); pointer-events: none; z-index: 9999; }
		.header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 12px; }
		.clinic-title { font-size: 13pt; font-weight: bold; text-transform: uppercase; }
		.doc-sub { font-size: 10pt; font-style: italic; margin-top: 2px; }
		.meta-grid { display: table; width: 100%; margin-bottom: 12px; border-bottom: 1px solid #ccc; padding-bottom: 6px; }
		.meta-row { display: table-row; }
		.meta-cell { display: table-cell; padding: 2px 4px; font-size: 10pt; }
		.meta-label { font-weight: bold; width: 22%; }
		.section-title { font-weight: bold; font-size: 10.5pt; text-decoration: underline; margin-top: 8px; margin-bottom: 3px; }
		.section-body { margin-left: 8px; margin-bottom: 6px; text-align: justify; }
		.sign-block { margin-top: 24px; display: table; width: 100%; page-break-inside: avoid; }
		.sign-cell { display: table-cell; width: 50%; vertical-align: bottom; }
		.line-field { border-bottom: 1px solid #000; width: 85%; display: inline-block; margin-top: 14px; }
	</style>
</head>
<body>
	${!params.isSigned ? `<div class="watermark">ЧЕРНОВИК</div>` : `<div class="watermark signed" style="color: rgba(13, 148, 136, 0.12);">ПОДПИСАНО ВРАЧОМ</div>`}
	<div class="header">
		${clinicTitle ? `<div class="clinic-title">${escapeHtml(clinicTitle)}</div>` : ""}
		<div class="doc-sub">Дневник приёма стоматологического пациента<!-- Вкладыш в медицинскую карту стоматологического пациента № 043/у --></div>
	</div>
	<div class="meta-grid">
		<div class="meta-row">
			<div class="meta-cell meta-label">Дата приёма:</div>
			<div class="meta-cell">${escapeHtml(dateStr)}</div>
			<div class="meta-cell meta-label">Карта №:</div>
			<div class="meta-cell">${escapeHtml(cardNumber)}</div>
		</div>
		<div class="meta-row">
			<div class="meta-cell meta-label">Пациент:</div>
			<div class="meta-cell">${escapeHtml(patientName)}</div>
			${doctorName ? `<div class="meta-cell meta-label">Врач:</div>
			<div class="meta-cell">${escapeHtml(doctorName)}${specialty ? ` (${escapeHtml(specialty)})` : ""}</div>` : ""}
		</div>
	</div>

	<div class="section-title">Жалобы (Subjective):</div>
	<div class="section-body">${escapeHtml(complaints)}</div>

	<div class="section-title">Анамнез заболевания и жизни:</div>
	<div class="section-body">${escapeHtml(anamnesis)}</div>

	<div class="section-title">Объективный статус (Objective):</div>
	<div class="section-body">${escapeHtml(objective)}</div>

	<div class="section-title">Клинический диагноз (Assessment):</div>
	<div class="section-body" style="font-weight: bold;">${escapeHtml(diagnosis)}</div>

	<div class="section-title">Проведённое лечение (Plan):</div>
	<div class="section-body">${escapeHtml(treatmentPlan)}</div>

	<div class="section-title">Рекомендации и назначения:</div>
	<div class="section-body">${escapeHtml(recommendations)}</div>

	<div class="sign-block">
		<div class="sign-cell">
			<div>Врач${doctorName ? `: ${escapeHtml(doctorName)}` : ":"}</div>
			<div class="line-field"></div>
			<div style="font-size: 8pt; color: #444;">(подпись, личная печать)</div>
		</div>
		<div class="sign-cell" style="text-align: right;">
			<div>Статус: ${params.isSigned ? "Подписано врачом" : "Дневник осмотра"}</div>
			<div style="font-size: 9pt; margin-top: 16px;">М.П. Клиники</div>
		</div>
	</div>
</body>
</html>`;
}

export function executeFastPrintDiarySheet(params: FastPrintDiarySheetParams): void {
	const html = buildFastPrintDiarySheetHtml(params);
	const patientSuffix = params.activePatient?.fullName?.trim() || "";
	printHtmlViaIframe(html, patientSuffix ? `Дневник_${patientSuffix}` : "Дневник");
}

/**
 * Единый канонический SSOT-трансформер данных приёма в структуру медицинской карты А4 (A4DocumentMedicalCardData).
 * Исключает расхождение данных между быстрой печатью и формой MedicalCardSheet.tsx.
 */
export function buildMedicalCardDataFromFastPrintParams(params: FastPrintClinicalDiaryParams): A4DocumentMedicalCardData {
	if (!params.activePatient || !params.activePatient.fullName) {
		throw new Error("Пациент не выбран. Печать невозможна");
	}
	const req = extractClinicRequisites(params.dashboard);
	const activePatient = params.activePatient;
	const activeDoctor = params.activeDoctor;
	const activeAppointment = params.activeAppointment;
	const visitNoteForm = params.visitNoteForm;

	const patientName = activePatient.fullName;
	const cardNumber = activePatient.cardNumber || activePatient.medicalCardNumber || activePatient.id || "—";
	const clinicTz = resolveFastPrintClinicTimezone(params.dashboard, params.clinicTimezone);
	const visitDate = formatFastPrintDate(activeAppointment?.startsAt, clinicTz, params.referenceDate);

	const rawDiagnosis = visitNoteForm?.diagnosis || (params.selectedToothForMenu ? `Зуб ${typeof params.selectedToothForMenu === "object" ? params.selectedToothForMenu.code : params.selectedToothForMenu}: K02.1 Кариес дентина` : "K02.1 Кариес дентина");
	const icd10Match = rawDiagnosis.match(/([A-Z]\d{2}(?:\.\d+)?)/i);
	const diagnosisIcd10 = icd10Match?.[1] ? icd10Match[1].toUpperCase() : "Z01.2";
	const diagnosisDescription = rawDiagnosis.replace(/^[A-Z]\d{2}(?:\.\d+)?\s*/i, "").trim() || "Стоматологическое обследование и лечение";

	const dashboardRec = isPlainRecord(params.dashboard) ? params.dashboard : undefined;
	const clinicSettings = isPlainRecord(dashboardRec?.clinicSettings) ? dashboardRec.clinicSettings : undefined;
	const profile = isPlainRecord(clinicSettings?.profile) ? clinicSettings.profile : undefined;
	const organization = isPlainRecord(dashboardRec?.organization) ? dashboardRec.organization : undefined;
	const clinicCity =
		readOptionalStringProp(organization, "city") ||
		readOptionalStringProp(clinicSettings, "city") ||
		readOptionalStringProp(profile, "city") ||
		"";

	return {
		cardNumber,
		visitDate,
		clinic: {
			name: req.clinicName,
			legalName: req.clinicName,
			shortName: req.clinicName,
			address: req.clinicAddress,
			actualAddress: req.clinicAddress,
			phone: req.clinicPhone,
			inn: req.clinicInn,
			ogrn: req.clinicOgrn,
			licenseNumber: req.license,
			licenseDate: "",
			city: clinicCity,
		},
		patient: {
			fullName: patientName || "—",
			birthDate: activePatient?.birthDate ? formatRuDateShort(activePatient.birthDate) : "—",
			gender: activePatient?.gender || "unknown",
			phone: activePatient?.phone || "—",
			address: activePatient?.address || "—",
			registrationAddress: activePatient?.address || "—",
			snils: activePatient?.snils || activePatient?.administrativeProfile?.snils || "",
			omsPolis: activePatient?.omsPolis || activePatient?.administrativeProfile?.omsPolis || "",
		},
		doctorFullName: activeDoctor?.fullName?.trim() || "",
		doctorSpecialty: activeDoctor?.specialty?.trim() || "",
		complaints: visitNoteForm?.complaint || "Жалоб на момент осмотра не предъявляет.",
		anamnesisMorbi: visitNoteForm?.anamnesis || "Соматически здоров. Аллергологический анамнез не отягощен.",
		allergyStatus: Array.isArray(activePatient?.allergies)
			? activePatient.allergies.join(", ")
			: typeof activePatient?.allergies === "string"
				? activePatient.allergies
				: "Не отягощен (со слов пациента)",
		somaticStatus: "Соматически здоров, сопутствующих заболеваний нет",
		statusLocalis: visitNoteForm?.objectiveStatus || "Слизистая оболочка полости рта бледно-розовая, влажная. Прикус физиологический.",
		diagnosisIcd10,
		diagnosisDescription,
		diagnosisTooth: typeof params.selectedToothForMenu === "object" && params.selectedToothForMenu !== null
			? String(params.selectedToothForMenu.code)
			: params.selectedToothForMenu != null
				? String(params.selectedToothForMenu)
				: undefined,
		teethFormulaMap: params.teethFormula as Record<string | number, { state?: string; status?: string; label?: string; } | undefined> | null | undefined,
		treatmentProtocol: visitNoteForm?.treatmentPlan || "Препарирование кариозной полости, медикаментозная обработка, постановка пломбы светового отверждения.",
		recommendations: visitNoteForm?.recommendations || "Соблюдение гигиены полости рта. Контрольный осмотр через 6 месяцев.",
	};
}

export function executeFastPrintClinicalDiary({
	activePatient,
	activeDoctor,
	activeAppointment,
	visitNoteForm,
	isClosed = false,
	watermarkText = "ЧЕРНОВИК",
	dashboard,
	clinicTimezone,
	referenceDate,
	teethFormula,
	selectedToothForMenu,
}: FastPrintClinicalDiaryParams) {
	if (!activePatient || !activePatient.fullName) {
		throw new Error("Пациент не выбран. Печать невозможна");
	}

	const req = extractClinicRequisites(dashboard);
	const clinicTz = resolveFastPrintClinicTimezone(dashboard, clinicTimezone);
	const dmft = normalizeOdontogramForDmft(teethFormula);

	const patientName = activePatient.fullName;
	const cardNumber = activePatient.cardNumber || activePatient.medicalCardNumber || activePatient.id || "—";
	const birthDate = activePatient.birthDate ? formatRuDateShort(activePatient.birthDate) : "—";
	const phone = activePatient.phone || "—";
	const address = activePatient.address || "—";
	const doctorName = activeDoctor?.fullName?.trim() || "";
	const specialty = activeDoctor?.specialty?.trim() || "";
	const visitDate = formatFastPrintDate(activeAppointment?.startsAt, clinicTz, referenceDate);

	const complaint = visitNoteForm?.complaint || "Жалоб на момент осмотра не предъявляет.";
	const anamnesis = visitNoteForm?.anamnesis || "Соматически здоров. Аллергологический анамнез не отягощен.";
	const objectiveStatus = visitNoteForm?.objectiveStatus || "Слизистая оболочка полости рта бледно-розовая, влажная. Прикус физиологический.";
	const toothCodeForDiag = typeof selectedToothForMenu === "object" && selectedToothForMenu !== null ? selectedToothForMenu.code : selectedToothForMenu;
	const diagnosis = visitNoteForm?.diagnosis || (toothCodeForDiag ? `Зуб ${toothCodeForDiag}: K02.1 Кариес дентина` : "K02.1 Кариес дентина");
	const treatmentPlan = visitNoteForm?.treatmentPlan || "Препарирование кариозной полости, медикаментозная обработка, постановка пломбы светового отверждения.";
	const recommendations = visitNoteForm?.recommendations || "Соблюдение гигиены полости рта. Контрольный осмотр через 6 месяцев.";

	const html = `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Медицинская карта приёма — ${escapeHtml(patientName)}</title>
	<style>
		@page { size: A4; margin: 12mm 15mm 15mm 20mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.35; color: #000; margin: 0; padding: 0; }
		.watermark { position: fixed; top: 40%; left: 15%; width: 70%; text-align: center; font-size: 52pt; font-weight: bold; color: rgba(180, 180, 180, 0.22); transform: rotate(-30deg); pointer-events: none; z-index: 9999; }
		.header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 4px; margin-bottom: 12px; }
		.clinic-name { font-size: 13pt; font-weight: bold; text-transform: uppercase; }
		.clinic-info { font-size: 9pt; color: #333; margin-top: 2px; }
		.form-title { font-size: 12pt; font-weight: bold; margin-top: 8px; text-transform: uppercase; }
		.meta-table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10.5pt; }
		.meta-table td { padding: 3px 4px; vertical-align: top; }
		.meta-label { font-weight: bold; width: 28%; }
		.dmft-box { border: 1px solid #000; padding: 6px 10px; margin: 8px 0; font-size: 10pt; background: #fafafa; display: flex; justify-content: space-around; }
		.section-header { font-weight: bold; font-size: 11pt; text-transform: uppercase; margin-top: 10px; margin-bottom: 3px; border-bottom: 1px solid #777; }
		.section-content { margin-left: 6px; margin-bottom: 8px; text-align: justify; font-size: 10.5pt; }
		.signature-block { margin-top: 26px; width: 100%; display: table; page-break-inside: avoid; }
		.signature-cell { display: table-cell; width: 50%; vertical-align: bottom; }
		.underline { border-bottom: 1px solid #000; display: inline-block; width: 80%; height: 18px; margin-top: 14px; }
	</style>
</head>
<body>
	${!isClosed ? `<div class="watermark">${escapeHtml(watermarkText || "ЧЕРНОВИК")}</div>` : `<div class="watermark signed" style="color: rgba(13, 148, 136, 0.12);">ПОДПИСАНО ВРАЧОМ</div>`}

	<div class="header">
		${req.clinicName ? `<div class="clinic-name">${escapeHtml(req.clinicName)}</div>` : ""}
		<div class="clinic-info">Адрес: ${escapeHtml(req.clinicAddress)} | Тел: ${escapeHtml(req.clinicPhone)} | Лицензия: ${escapeHtml(req.license)}</div>
		<div class="form-title">Медицинская карта приёма стоматологического пациента</div>
		<div class="clinic-info">Официальный клинический дневник стоматологического осмотра и лечения</div>
	</div>

	<table class="meta-table">
		<tr><td class="meta-label">Номер карты:</td><td><strong>${escapeHtml(cardNumber)}</strong></td><td class="meta-label">Дата визита:</td><td>${escapeHtml(visitDate)}</td></tr>
		<tr><td class="meta-label">Пациент (Ф.И.О.):</td><td colspan="3"><strong>${escapeHtml(patientName)}</strong></td></tr>
		<tr><td class="meta-label">Дата рождения:</td><td>${escapeHtml(birthDate)}</td><td class="meta-label">Телефон:</td><td>${escapeHtml(phone)}</td></tr>
		<tr><td class="meta-label">Адрес:</td><td colspan="3">${escapeHtml(address)}</td></tr>
		${doctorName ? `<tr><td class="meta-label">Лечащий врач:</td><td colspan="3">${escapeHtml(doctorName)}${specialty ? ` (${escapeHtml(specialty)})` : ""}</td></tr>` : ""}
	</table>

	<div class="dmft-box">
		<span><strong>Индекс КПУ:</strong> ${dmft.total}</span>
		<span>К (Кариес): <strong>${dmft.decayed}</strong></span>
		<span>П (Пломба): <strong>${dmft.filled}</strong></span>
		<span>У (Удален): <strong>${dmft.missing}</strong></span>
		<span>Степень активности: <strong>${dmft.total > 6 ? "Высокая" : dmft.total > 3 ? "Средняя" : "Низкая"}</strong></span>
	</div>

	<div class="section-header">1. Жалобы пациента</div>
	<div class="section-content">${escapeHtml(complaint)}</div>

	<div class="section-header">2. Анамнез заболевания и соматический статус</div>
	<div class="section-content">${escapeHtml(anamnesis)}</div>

	<div class="section-header">3. Данные объективного осмотра</div>
	<div class="section-content">${escapeHtml(objectiveStatus)}</div>

	<div class="section-header">4. Диагноз по МКБ-10</div>
	<div class="section-content"><strong>${escapeHtml(diagnosis)}</strong></div>

	<div class="section-header">5. Проведённое лечение</div>
	<div class="section-content">${escapeHtml(treatmentPlan)}</div>

	<div class="section-header">6. Рекомендации и назначения врача</div>
	<div class="section-content">${escapeHtml(recommendations)}</div>

	<div class="signature-block">
		<div class="signature-cell">
			<div>Врач: ${escapeHtml(doctorName)}</div>
			<div class="underline"></div>
			<div style="font-size: 8pt; color: #555;">(подпись, личная печать врача)</div>
		</div>
		<div class="signature-cell" style="text-align: right;">
			<div>Пациент: ${escapeHtml(patientName)}</div>
			<div class="underline"></div>
			<div style="font-size: 8pt; color: #555;">(подпись пациента)</div>
		</div>
	</div>
</body>
</html>`;

	printHtmlViaIframe(html, `Медицинская_карта_${patientName}`);
}

/**
 * Алиас обратной совместимости
 */
export const executeFastPrint043u = executeFastPrintClinicalDiary;
