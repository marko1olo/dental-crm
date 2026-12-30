/**
 * apps/web/src/components/visit/view/fastPrintModules/fastPrintConsentAndMemoBuilder.ts
 *
 * Генератор печатных форм информированного добровольного согласия (ИДС),
 * памятки пациента после приёма / удаления, акта выполненных работ и сметы плана лечения.
 * Строго 0 мультяшных эмодзи (Мандат 8d, Грех №7) — только официальная медицинская типографика.
 */

import { escapeHtml, formatKopecksToRub, sumKopecks } from "@dental/shared";
import { formatRuDateShort } from "../../../../utils/dateUtils";
import { parseStrictFiniteNumber, parseStrictRublesToKopecks } from "../../../../utils/strictNumberParsing";
import {
	extractClinicRequisites,
	formatFastPrintDate,
	printHtmlViaIframe,
	resolveFastPrintClinicTimezone,
} from "./fastPrintDiaryBuilder";
import type {
	FastPrintAppointmentContext,
	FastPrintDashboardContext,
	FastPrintDoctorContext,
	FastPrintPatientContext,
	FastPrintPlanContext,
	FastPrintPlanItemContext,
	FastPrintVisitNoteFormContext,
} from "./fastPrintTypes";

export interface FastPrintConsentParams {
	readonly activePatient?: FastPrintPatientContext | null | undefined;
	readonly activeDoctor?: FastPrintDoctorContext | null | undefined;
	readonly activeAppointment?: FastPrintAppointmentContext | null | undefined;
	readonly visitNoteForm?: FastPrintVisitNoteFormContext | null | undefined;
	readonly dashboard?: FastPrintDashboardContext | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | number | undefined;
	readonly selectedToothForMenu?:
		| number
		| string
		| { code: string; label?: string | undefined; state?: string | undefined; [key: string]: unknown }
		| null
		| undefined;
	readonly interventionType?: string | undefined;
}

export interface FastPrintCompletedActParams {
	readonly activePatient?: FastPrintPatientContext | null | undefined;
	readonly activeDoctor?: FastPrintDoctorContext | null | undefined;
	readonly activeAppointment?: FastPrintAppointmentContext | null | undefined;
	readonly visitNoteForm?: FastPrintVisitNoteFormContext | null | undefined;
	readonly dashboard?: FastPrintDashboardContext | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | number | undefined;
	readonly activePlan?: FastPrintPlanContext | null | undefined;
	readonly isClosed?: boolean | undefined;
}

export interface FastPrintEstimateParams {
	readonly activePatient?: FastPrintPatientContext | null | undefined;
	readonly activeDoctor?: FastPrintDoctorContext | null | undefined;
	readonly activeAppointment?: FastPrintAppointmentContext | null | undefined;
	readonly dashboard?: FastPrintDashboardContext | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | string | number | undefined;
	readonly activePlan?: FastPrintPlanContext | null | undefined;
}

export interface FastPrintPatientMemoParams {
	readonly activePatient?: FastPrintPatientContext | null | undefined;
	readonly activeDoctor?: FastPrintDoctorContext | null | undefined;
	readonly interventionType: "therapy" | "surgery_extraction" | "implant" | "hygiene" | "orthopedics";
	readonly toothNumber?: number | string | undefined;
	readonly clinicName?: string | undefined;
	readonly emergencyPhone?: string | undefined;
}

/**
 * Собирает официальную памятку рекомендаций пациенту после проведенного лечения/удаления.
 */
export function buildFastPrintPatientMemoHtml(params: FastPrintPatientMemoParams): string {
	const patientName = params.activePatient?.fullName?.trim() || params.activePatient?.name?.trim() || "";
	const doctorName = params.activeDoctor?.fullName?.trim() || params.activeDoctor?.name?.trim() || "";
	const phone = params.emergencyPhone?.trim() || "";

	let memoTitle = "Памятка пациенту после стоматологического лечения";
	let memoPoints: string[] = [];

	if (params.interventionType === "surgery_extraction" || params.interventionType === "implant") {
		memoTitle = `Памятка пациенту после хирургического вмешательства${params.toothNumber ? ` (зуб ${params.toothNumber})` : ""}`;
		memoPoints = [
			"Удерживать марлевый тампон прижатым 15–20 минут, затем аккуратно сплюнуть.",
			"Не принимать пищу в течение 2 часов. В течение 24 часов избегать горячей, острой и грубой пищи.",
			"Категорически запрещено полоскать полость рта в день операции, чтобы не вымыть кровяной сгусток.",
			"Не греть оперированную область, исключить бани, сауны, горячие ванны и физические нагрузки на 3 дня.",
			"При появлении умеренной боли принять назначенный анальгетик по инструкции врача.",
			"При нарастающем кровотечении или повышении температуры выше 38 °C немедленно связаться с клиникой.",
		];
	} else if (params.interventionType === "hygiene") {
		memoTitle = "Памятка пациенту после профессиональной гигиены полости рта";
		memoPoints = [
			"Воздержаться от приема пищи в течение 1–1.5 часов.",
			"В течение 24–48 часов исключить красящие продукты: кофе, крепкий чай, свёклу, красное вино («белая диета»).",
			"Заменить зубную щётку на новую (средней жесткости или мягкую по назначению врача).",
			"При повышенной чувствительности использовать пасту для чувствительных зубов и реминерализующий гель.",
			"Чистить зубы не менее 2 раз в день с использованием зубной нити и ирригатора.",
		];
	} else {
		memoTitle = `Памятка пациенту после терапевтического лечения${params.toothNumber ? ` (зуб ${params.toothNumber})` : ""}`;
		memoPoints = [
			"Не принимать пищу до полного окончания действия местной анестезии (риск прикусывания щеки/губы).",
			"В первые сутки избегать чрезмерных жевательных нагрузок на вылеченный зуб.",
			"Возможна незначительная чувствительность зуба при накусывании в течение 2–3 дней (адаптационный период).",
			"При ощущении завышения прикуса обратиться к лечащему врачу для полировки контактов.",
			"Проходить плановый профилактический осмотр не реже 1 раза в 6 месяцев.",
		];
	}

	const clinicTitle = params.clinicName?.trim() || "";
	return `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8" />
	<title>${escapeHtml(memoTitle)}${patientName ? ` — ${escapeHtml(patientName)}` : ""}</title>
	<style>
		@page { size: A5; margin: 12mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 10pt; line-height: 1.4; color: #000; margin: 0; padding: 0; }
		.header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 4px; margin-bottom: 8px; }
		.title { font-size: 11pt; font-weight: bold; text-transform: uppercase; margin-bottom: 2px; }
		.sub { font-size: 9pt; color: #444; }
		ol { margin: 8px 0; padding-left: 20px; }
		li { margin-bottom: 5px; text-align: justify; }
		.footer { margin-top: 18px; border-top: 1px solid #ccc; padding-top: 6px; font-size: 9pt; display: flex; justify-content: space-between; }
	</style>
</head>
<body>
	<div class="header">
		${clinicTitle ? `<div class="title">${escapeHtml(clinicTitle)}</div>` : ""}
		<div class="sub">${escapeHtml(memoTitle)}</div>
	</div>
	<div style="margin-bottom: 6px;">${patientName ? `<strong>${escapeHtml(patientName)},</strong> рекомендации для спокойного восстановления:` : "Рекомендации для спокойного восстановления:"}</div>
	<ol>
		${memoPoints.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
	</ol>
	${doctorName || phone ? `<div class="footer">
		${doctorName ? `<div>Лечащий врач: <strong>${escapeHtml(doctorName)}</strong></div>` : ""}
		${phone ? `<div>Экстренная связь: <strong>${escapeHtml(phone)}</strong></div>` : ""}
	</div>` : ""}
</body>
</html>`;
}

export function executeFastPrintPatientMemo(params: FastPrintPatientMemoParams): void {
	const html = buildFastPrintPatientMemoHtml(params);
	const patientSuffix = params.activePatient?.fullName?.trim() || params.activePatient?.name?.trim() || "";
	printHtmlViaIframe(html, patientSuffix ? `Памятка_${patientSuffix}` : "Памятка");
}

export function executeFastPrintInformedConsent({
	activePatient,
	activeDoctor,
	activeAppointment,
	visitNoteForm,
	dashboard,
	clinicTimezone,
	referenceDate,
	selectedToothForMenu,
	interventionType = "терапевтическое лечение кариеса и его осложнений",
}: FastPrintConsentParams) {
	const req = extractClinicRequisites(dashboard);
	const clinicTz = resolveFastPrintClinicTimezone(dashboard, clinicTimezone);
	const patientName = activePatient?.fullName?.trim() || activePatient?.name?.trim() || "";
	const birthDate = activePatient?.birthDate ? formatRuDateShort(activePatient.birthDate) : "—";
	const passport = activePatient?.passportSeries && activePatient?.passportNumber
		? `${activePatient.passportSeries} № ${activePatient.passportNumber}`
		: "Паспортные данные в ЭМК";
	const doctorName = activeDoctor?.fullName?.trim() || activeDoctor?.name?.trim() || "";
	const specialty = activeDoctor?.specialty || activeDoctor?.specialtyRu || "";
	const currentDate = formatFastPrintDate(activeAppointment?.startsAt, clinicTz, referenceDate);
	const toothCode = typeof selectedToothForMenu === "object" && selectedToothForMenu !== null
		? selectedToothForMenu.code
		: selectedToothForMenu;
	const toothInfo = toothCode ? ` (в области зуба № ${toothCode})` : "";
	const diagnosis = visitNoteForm?.diagnosis || "Клинический диагноз по МКБ-10 установлен";

	const html = `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Информированное согласие${patientName ? ` — ${escapeHtml(patientName)}` : ""}</title>
	<style>
		@page { size: A4; margin: 15mm 15mm 15mm 20mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 10.5pt; line-height: 1.35; color: #000; margin: 0; padding: 0; text-align: justify; }
		.header { text-align: center; border-bottom: 1px solid #000; padding-bottom: 4px; margin-bottom: 14px; }
		.clinic-title { font-weight: bold; font-size: 12pt; text-transform: uppercase; }
		.doc-title { font-weight: bold; font-size: 11pt; margin-top: 6px; text-transform: uppercase; }
		p { margin: 6px 0; text-indent: 20px; }
		.sign-box { margin-top: 30px; width: 100%; display: table; page-break-inside: avoid; }
		.sign-col { display: table-cell; width: 50%; vertical-align: bottom; }
		.line { border-bottom: 1px solid #000; display: inline-block; width: 85%; height: 16px; margin-top: 18px; }
	</style>
</head>
<body>
	<div class="header">
		<div class="clinic-title">${escapeHtml(req.clinicName)}</div>
		<div style="font-size: 8.5pt; color: #444;">${escapeHtml(req.clinicAddress)} | Лицензия: ${escapeHtml(req.license)}</div>
		<div class="doc-title">Информированное добровольное согласие на медицинское вмешательство</div>
		<div style="font-size: 8.5pt; color: #444;">В соответствии со ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ</div>
	</div>

	<p>Я, <strong>${patientName ? escapeHtml(patientName) : "__________________________________"}</strong>, дата рождения: ${escapeHtml(birthDate)}, документ: ${escapeHtml(passport)}, даю информированное добровольное согласие на медицинское вмешательство: <strong>${escapeHtml(interventionType)}${escapeHtml(toothInfo)}</strong>${doctorName ? `, проводимое лечащим врачом <strong>${escapeHtml(doctorName)}</strong>${specialty ? ` (${escapeHtml(specialty)})` : ""}` : ""}.</p>

	<p>1. Мне разъяснены цели, методы оказания медицинской помощи, связанный с ними риск, возможные варианты медицинских вмешательств, их последствия, в том числе вероятность развития осложнений, а также предполагаемые результаты оказания медицинской помощи.</p>

	<p>2. Я проинформирован(а) об установленном диагнозе: <strong>${escapeHtml(diagnosis)}</strong>. Мне разъяснена необходимость проведения лечебно-диагностических мероприятий, применения анестезии и материалов.</p>

	<p>3. Я предупрежден(а) о необходимости соблюдения рекомендаций врача и режима лечения. Я подтверждаю, что сообщил(а) полные и достоверные сведения о состоянии своего здоровья, наличии соматических заболеваний, аллергических реакций и принимаемых препаратах.</p>

	<p>4. Мне предоставлена возможность задать все интересующие вопросы, и я получил(а) на них исчерпывающие ответы на понятном мне языке.</p>

	<div class="sign-box">
		<div class="sign-col">
			<div>Пациент${patientName ? `: <strong>${escapeHtml(patientName)}</strong>` : ":"}</div>
			<div class="line"></div>
			<div style="font-size: 8pt; color: #555;">(подпись, расшифровка подписи)</div>
			<div style="margin-top: 8px; font-size: 9pt;">Дата: ${escapeHtml(currentDate)}</div>
		</div>
		<div class="sign-col" style="text-align: right;">
			<div>Врач${doctorName ? `: <strong>${escapeHtml(doctorName)}</strong>` : ":"}</div>
			<div class="line"></div>
			<div style="font-size: 8pt; color: #555;">(подпись, личная печать)</div>
			<div style="margin-top: 8px; font-size: 9pt;">Дата: ${escapeHtml(currentDate)}</div>
		</div>
	</div>
</body>
</html>`;

	printHtmlViaIframe(html, patientName ? `ИДС_${patientName}` : "ИДС");
}

function resolvePlanItemQuantity(raw: unknown): number {
	const parsed = parseStrictFiniteNumber(raw);
	return parsed !== null && parsed > 0 ? parsed : 1;
}

function resolvePlanItemUnitPriceKopecks(item: FastPrintPlanItemContext): number {
	const candidate = item.priceRub ?? item.price ?? item.unitPriceRub;
	const parsed = parseStrictRublesToKopecks(candidate);
	return parsed !== null && parsed >= 0 ? parsed : 0;
}

function resolvePlanItemLineTotalKopecks(item: FastPrintPlanItemContext, preferTotalRub: boolean): number {
	if (preferTotalRub && item.totalRub !== undefined && item.totalRub !== null) {
		const totalKop = parseStrictRublesToKopecks(item.totalRub);
		if (totalKop !== null && totalKop >= 0) return totalKop;
	}
	const unitKop = resolvePlanItemUnitPriceKopecks(item);
	const qty = resolvePlanItemQuantity(item.quantity);
	return Math.round(unitKop * qty);
}

export function executeFastPrintCompletedAct({
	activePatient,
	activeDoctor,
	activeAppointment,
	dashboard,
	clinicTimezone,
	referenceDate,
	activePlan,
}: FastPrintCompletedActParams) {
	const req = extractClinicRequisites(dashboard);
	const clinicTz = resolveFastPrintClinicTimezone(dashboard, clinicTimezone);
	const patientName = activePatient?.fullName?.trim() || activePatient?.name?.trim() || "";
	const cardNumber = activePatient?.cardNumber || activePatient?.medicalCardNumber || activePatient?.medCardNumber || activePatient?.id || "—";
	const doctorName = activeDoctor?.fullName?.trim() || activeDoctor?.name?.trim() || "";
	const visitDate = formatFastPrintDate(activeAppointment?.startsAt, clinicTz, referenceDate);

	const items: readonly FastPrintPlanItemContext[] = Array.isArray(activePlan?.items) ? activePlan.items : [];

	const totalKopecks = sumKopecks(items.map((item) => resolvePlanItemLineTotalKopecks(item, true)));

	const html = `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Акт оказанных услуг${patientName ? ` — ${escapeHtml(patientName)}` : ""}</title>
	<style>
		@page { size: A4; margin: 15mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 10pt; line-height: 1.35; color: #000; margin: 0; padding: 0; }
		.header { text-align: center; border-bottom: 1px solid #000; padding-bottom: 4px; margin-bottom: 12px; }
		.title { font-size: 12pt; font-weight: bold; text-transform: uppercase; margin-top: 6px; }
		.meta { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10pt; }
		.meta td { padding: 2px 4px; }
		.table { width: 100%; border-collapse: collapse; margin-top: 8px; margin-bottom: 12px; }
		.table th, .table td { border: 1px solid #000; padding: 4px 6px; font-size: 9.5pt; }
		.table th { background: #f2f2f2; text-align: center; }
		.total { text-align: right; font-weight: bold; font-size: 11pt; margin-top: 6px; }
		.signs { margin-top: 30px; display: table; width: 100%; page-break-inside: avoid; }
		.signs-col { display: table-cell; width: 50%; vertical-align: bottom; }
		.line { border-bottom: 1px solid #000; width: 80%; display: inline-block; margin-top: 16px; }
	</style>
</head>
<body>
	<div class="header">
		<div style="font-weight: bold; font-size: 11pt;">${escapeHtml(req.clinicName)}</div>
		<div style="font-size: 8.5pt; color: #444;">${escapeHtml(req.clinicAddress)} | ИНН: ${escapeHtml(req.clinicInn)} | ОГРН: ${escapeHtml(req.clinicOgrn)}</div>
		<div class="title">Акт оказанных медицинских услуг от ${escapeHtml(visitDate)}</div>
	</div>

	<table class="meta">
		<tr>
			<td style="width: 25%; font-weight: bold;">Пациент (Заказчик):</td>
			<td>${patientName ? `${escapeHtml(patientName)} ` : ""}(Медкарта № ${escapeHtml(cardNumber)})</td>
		</tr>
		<tr>
			<td style="font-weight: bold;">Исполнитель:</td>
			<td>${escapeHtml(req.clinicName)}${doctorName ? ` (Врач: ${escapeHtml(doctorName)})` : ""}</td>
		</tr>
	</table>

	<table class="table">
		<thead>
			<tr>
				<th style="width: 5%;">№</th>
				<th style="width: 15%;">Код услуги</th>
				<th>Наименование медицинской услуги</th>
				<th style="width: 8%;">Кол-во</th>
				<th style="width: 15%;">Цена (руб.)</th>
				<th style="width: 15%;">Сумма (руб.)</th>
			</tr>
		</thead>
		<tbody>
			${items.length > 0 ? items.map((item: FastPrintPlanItemContext, idx: number) => {
				const qty = resolvePlanItemQuantity(item.quantity);
				const unitKop = resolvePlanItemUnitPriceKopecks(item);
				const lineKop = resolvePlanItemLineTotalKopecks(item, true);
				return `
			<tr>
				<td style="text-align: center;">${idx + 1}</td>
				<td style="text-align: center; font-family: monospace;">${escapeHtml(item.code || item.code804n || "—")}</td>
				<td>${escapeHtml(item.name || item.title || "Стоматологическая услуга")}</td>
				<td style="text-align: center;">${escapeHtml(qty)}</td>
				<td style="text-align: right;">${escapeHtml(formatKopecksToRub(unitKop))}</td>
				<td style="text-align: right; font-weight: bold;">${escapeHtml(formatKopecksToRub(lineKop))}</td>
			</tr>
			`;
			}).join("") : `
			<tr>
				<td colspan="6" style="text-align: center; padding: 12px; color: #666; font-style: italic;">
					Услуги не выбраны
				</td>
			</tr>
			`}
		</tbody>
	</table>

	<div class="total">Итого оказано услуг на сумму: ${escapeHtml(formatKopecksToRub(totalKopecks))}</div>
	<p style="font-size: 9pt; margin-top: 10px;">Вышеперечисленные услуги оказаны в полном объеме, своевременно и надлежащего качества. Стороны претензий по объему, качеству и срокам оказания услуг друг к другу не имеют.</p>

	<div class="signs">
		<div class="signs-col">
			<div>Исполнитель${doctorName ? `: ${escapeHtml(doctorName)}` : ":"}</div>
			<div class="line"></div>
			<div style="font-size: 8pt; color: #555;">(подпись врача, М.П.)</div>
		</div>
		<div class="signs-col" style="text-align: right;">
			<div>Пациент${patientName ? `: ${escapeHtml(patientName)}` : ":"}</div>
			<div class="line"></div>
			<div style="font-size: 8pt; color: #555;">(подпись пациента)</div>
		</div>
	</div>
</body>
</html>`;

	printHtmlViaIframe(html, patientName ? `Акт_услуг_${patientName}` : "Акт_услуг");
}

export function executeFastPrintTreatmentPlanEstimate({
	activePatient,
	activeDoctor,
	activeAppointment,
	dashboard,
	clinicTimezone,
	referenceDate,
	activePlan,
}: FastPrintEstimateParams) {
	const req = extractClinicRequisites(dashboard);
	const clinicTz = resolveFastPrintClinicTimezone(dashboard, clinicTimezone);
	const patientName = activePatient?.fullName?.trim() || activePatient?.name?.trim() || "";
	const cardNumber = activePatient?.cardNumber || activePatient?.medicalCardNumber || activePatient?.medCardNumber || activePatient?.id || "—";
	const doctorName = activeDoctor?.fullName?.trim() || activeDoctor?.name?.trim() || "";
	const currentDate = formatFastPrintDate(activeAppointment?.startsAt, clinicTz, referenceDate);
	const planName = activePlan?.title || activePlan?.name || "Основной план лечения";

	const items: readonly FastPrintPlanItemContext[] = Array.isArray(activePlan?.items) ? activePlan.items : [];

	const totalKopecks = sumKopecks(items.map((item) => resolvePlanItemLineTotalKopecks(item, false)));

	const html = `<!DOCTYPE html>
<html lang="ru">
<head>
	<meta charset="utf-8">
	<title>Смета плана лечения${patientName ? ` — ${escapeHtml(patientName)}` : ""}</title>
	<style>
		@page { size: A4; margin: 15mm; }
		body { font-family: "Times New Roman", Times, serif; font-size: 10pt; line-height: 1.35; color: #000; margin: 0; padding: 0; }
		.header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 4px; margin-bottom: 12px; }
		.title { font-size: 12pt; font-weight: bold; text-transform: uppercase; margin-top: 6px; }
		.table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 12px; }
		.table th, .table td { border: 1px solid #000; padding: 5px 6px; font-size: 9.5pt; }
		.table th { background: #f2f2f2; }
		.total { text-align: right; font-weight: bold; font-size: 11pt; margin-top: 8px; }
		.signs { margin-top: 36px; display: table; width: 100%; page-break-inside: avoid; }
		.signs-col { display: table-cell; width: 50%; vertical-align: bottom; }
		.line { border-bottom: 1px solid #000; width: 85%; display: inline-block; margin-top: 16px; }
	</style>
</head>
<body>
	<div class="header">
		<div style="font-weight: bold; font-size: 11pt;">${escapeHtml(req.clinicName)}</div>
		<div style="font-size: 8.5pt; color: #444;">${escapeHtml(req.clinicAddress)} | Тел: ${escapeHtml(req.clinicPhone)}</div>
		<div class="title">Предварительная смета плана лечения от ${escapeHtml(currentDate)}</div>
		<div style="font-size: 10pt; margin-top: 3px;">«${escapeHtml(planName)}»</div>
	</div>

	<div style="margin-bottom: 10px;">
		<div>${patientName ? `Пациент: <strong>${escapeHtml(patientName)}</strong> (Медкарта № ${escapeHtml(cardNumber)})` : `Медкарта № ${escapeHtml(cardNumber)}`}</div>
		${doctorName ? `<div>Врач-куратор: <strong>${escapeHtml(doctorName)}</strong></div>` : ""}
	</div>

	<table class="table">
		<thead>
			<tr>
				<th style="width: 5%;">№</th>
				<th style="width: 10%;">Зуб</th>
				<th>Наименование этапа / манипуляции</th>
				<th style="width: 8%;">Кол-во</th>
				<th style="width: 16%;">Стоимость (руб.)</th>
			</tr>
		</thead>
		<tbody>
			${items.length > 0 ? items.map((item: FastPrintPlanItemContext, idx: number) => {
				const qty = resolvePlanItemQuantity(item.quantity);
				const unitKop = resolvePlanItemUnitPriceKopecks(item);
				return `
			<tr>
				<td style="text-align: center;">${idx + 1}</td>
				<td style="text-align: center; font-weight: bold;">${escapeHtml(item.tooth || item.toothNumber || "—")}</td>
				<td>${escapeHtml(item.name || item.title || "Этап лечения")}</td>
				<td style="text-align: center;">${escapeHtml(qty)}</td>
				<td style="text-align: right; font-weight: bold;">${escapeHtml(formatKopecksToRub(unitKop))}</td>
			</tr>
			`;
			}).join("") : `
			<tr>
				<td colspan="5" style="text-align: center; padding: 12px; color: #666; font-style: italic;">
					Позиции плана лечения не указаны
				</td>
			</tr>
			`}
		</tbody>
	</table>

	<div class="total">Предварительная стоимость плана лечения: ${escapeHtml(formatKopecksToRub(totalKopecks))}</div>
	<p style="font-size: 8.5pt; color: #555; margin-top: 12px;">* Смета является предварительным финансовым расчетом. Окончательная стоимость определяется фактически оказанными медицинскими услугами в соответствии с действующим прейскурантом клиники на момент их оказания.</p>

	<div class="signs">
		<div class="signs-col">
			<div>Врач-куратор${doctorName ? `: ${escapeHtml(doctorName)}` : ":"}</div>
			<div class="line"></div>
		</div>
		<div class="signs-col" style="text-align: right;">
			<div>С планом и сметой ознакомлен${patientName ? `: ${escapeHtml(patientName)}` : ":"}</div>
			<div class="line"></div>
		</div>
	</div>
</body>
</html>`;

	printHtmlViaIframe(html, patientName ? `Смета_${patientName}` : "Смета");
}
