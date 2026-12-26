/**
 * Honest Emergency Dispatch, Handover & A4 Wall Memo Generators.
 * Zero invented doses, zero pre-filled vitals, zero phantom actors, zero raw HTML.
 * Every dynamic string in print HTML passes through @dental/shared escapeHtml + sanitizePrintHtml.
 */

import {
	escapeHtml,
	sanitizePrintHtml,
} from '@dental/shared';
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from '@dental/shared/time/clinicTime';
import { EMERGENCY_SCENARIOS, EMERGENCY_SCENARIO_LIST, type EmergencyScenarioId } from './emergencyRescuePresets';

export interface EmergencyDispatchVitals {
	readonly eventTimeText?: string | undefined;
	readonly bpText?: string | undefined;
	readonly hrText?: string | undefined;
	readonly spo2Text?: string | undefined;
	readonly consciousnessText?: string | undefined;
	readonly notesText?: string | undefined;
}

export interface EmergencyExecutedStep {
	readonly stepId: string;
	readonly stepTitleRu: string;
	readonly timestamp?: string | undefined;
}

export interface EmergencyIncidentInput {
	readonly clinicName: string;
	readonly clinicAddress: string;
	readonly clinicPhone?: string | undefined;
	readonly cabinetNumber?: string | undefined;
	readonly floorNumber?: string | number | null | undefined;
	readonly entranceNumber?: string | number | null | undefined;
	readonly intercomCode?: string | null | undefined;
	readonly doctorFullName: string;
	readonly patientFullName: string;
	readonly scenarioId: EmergencyScenarioId;
	readonly timeZone?: string | null | undefined;
	readonly generatedAt?: Date | string | undefined;
	readonly vitals?: EmergencyDispatchVitals | undefined;
	readonly completedSteps: readonly EmergencyExecutedStep[];
}

export interface EmergencyRelativeNoticeParams {
	readonly clinicName: string;
	readonly clinicAddress: string;
	readonly clinicPhone: string;
	readonly cabinetNumber: string;
	readonly patientName: string;
	readonly scenarioTitleRu: string;
	readonly doctorFullName: string;
}

export interface EmergencyRescueModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onApplyToDiary?: ((actText: string) => void) | undefined;
	readonly initialPatientName?: string | undefined;
	readonly visitId?: string | null | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly cabinetNumber?: string | undefined;
	readonly floorNumber?: string | number | null | undefined;
	readonly entranceNumber?: string | number | null | undefined;
	readonly intercomCode?: string | null | undefined;
	readonly doctorFullName?: string | undefined;
	readonly defaultScenarioId?: EmergencyScenarioId | undefined;
}

function cleanText(value: string | number | null | undefined): string {
	if (value === null || value === undefined) return '';
	return String(value).trim();
}

export function buildEmergencyAccessDetails(input: {
	readonly entranceNumber?: string | number | null | undefined;
	readonly floorNumber?: string | number | null | undefined;
	readonly intercomCode?: string | null | undefined;
}): string {
	return [
		cleanText(input.entranceNumber) ? `вход/подъезд ${cleanText(input.entranceNumber)}` : '',
		cleanText(input.floorNumber) ? `этаж ${cleanText(input.floorNumber)}` : '',
		cleanText(input.intercomCode) ? `домофон ${cleanText(input.intercomCode)}` : '',
	]
		.filter(Boolean)
		.join(', ');
}

function formatClinicStamp(generatedAt?: Date | string, timeZone?: string | null): string {
	const instant = generatedAt ? (typeof generatedAt === 'string' ? new Date(generatedAt) : generatedAt) : new Date();
	if (Number.isNaN(instant.getTime())) return '—';
	const safeTz = resolveClinicTimeZone(timeZone ?? DEFAULT_CLINIC_TIMEZONE);
	return formatInClinicTz(instant, safeTz, 'DD.MM.YYYY HH:mm');
}

export function formatEmergencyRelativeNotice(params: EmergencyRelativeNoticeParams): string {
	const clinicName = cleanText(params.clinicName);
	const clinicHeader = clinicName ? `клиника «${clinicName}»` : 'Стоматологическая клиника';
	const address = cleanText(params.clinicAddress) || '[укажите адрес клиники]';
	const cabinet = cleanText(params.cabinetNumber);
	const cabinetPart = cabinet ? `, кабинет ${cabinet}` : '';
	const phone = cleanText(params.clinicPhone);
	const patient = cleanText(params.patientName) || '—';
	const doctor = cleanText(params.doctorFullName);

	return (
		`Экстренное сообщение (${clinicHeader}):\n` +
		`Пациент: ${patient}\n` +
		`Состояние: ${params.scenarioTitleRu}\n` +
		`В клинике оказываем неотложную помощь и вызвали скорую (103 / 112).\n` +
		`Адрес: ${address}${cabinetPart}.\n` +
		(doctor ? `Врач: ${doctor}.\n` : '') +
		`Телефон клиники: ${phone ? `${phone}.` : '—'}`
	);
}

/**
 * Generates clipboard text for 103 / 112 dispatcher STRICTLY from real facts
 * and doctor-entered values. Never invents vitals, doses, or completed steps.
 */
export function generateSmpDispatchCheatSheet(input: EmergencyIncidentInput): string {
	const scenario = EMERGENCY_SCENARIOS[input.scenarioId];
	const address = cleanText(input.clinicAddress) || '[укажите адрес клиники]';
	const cabinet = cleanText(input.cabinetNumber);
	const accessDetails = buildEmergencyAccessDetails(input);
	const baseAddress = [address, cabinet ? `кабинет ${cabinet}` : ''].filter(Boolean).join(', ');
	const addressLine = accessDetails ? `${baseAddress} (${accessDetails})` : baseAddress;

	const clinicName = cleanText(input.clinicName);
	const clinicPhone = cleanText(input.clinicPhone);
	const doctor = cleanText(input.doctorFullName);
	const patient = cleanText(input.patientFullName);

	const callerParts = [
		doctor ? doctor : '',
		clinicName ? `клиника «${clinicName}»` : '',
		clinicPhone ? `тел. ${clinicPhone}` : '',
	].filter(Boolean);

	const v = input.vitals;
	const vitalParts = [
		cleanText(v?.eventTimeText) ? `время ${cleanText(v?.eventTimeText)}` : '',
		cleanText(v?.bpText) ? `АД ${cleanText(v?.bpText)} мм рт. ст.` : '',
		cleanText(v?.hrText) ? `пульс ${cleanText(v?.hrText)} уд/мин` : '',
		cleanText(v?.spo2Text) ? `SpO2 ${cleanText(v?.spo2Text)}%` : '',
		cleanText(v?.consciousnessText) ? `сознание: ${cleanText(v?.consciousnessText)}` : '',
	].filter(Boolean);

	const lines: string[] = [
		'Вызов скорой помощи (103 / 112):',
		`Адрес: ${addressLine}`,
		`Контакт: ${callerParts.length > 0 ? callerParts.join(', ') : '—'}`,
		`Повод: ${scenario.nameRu} (${scenario.icd10Code})`,
	];

	if (patient) {
		lines.push(`Пациент: ${patient}`);
	}
	if (vitalParts.length > 0) {
		lines.push(`Замеры: ${vitalParts.join(', ')}`);
	}
	if (input.completedSteps.length > 0) {
		const stepNames = input.completedSteps.map((s) =>
			s.timestamp ? `${s.stepTitleRu} (${s.timestamp})` : s.stepTitleRu,
		);
		lines.push(`Выполнено: ${stepNames.join('; ')}`);
	}
	const notes = cleanText(v?.notesText);
	if (notes) {
		lines.push(`Примечание: ${notes}`);
	}

	return lines.join('\n');
}

/**
 * Generates an honest plain-text handover sheet for ambulance / medical card diary.
 * Unfilled fields stay "—" and no steps/doses are ever fabricated.
 */
export function generateEmergencyIncidentAct(input: EmergencyIncidentInput): string {
	const scenario = EMERGENCY_SCENARIOS[input.scenarioId];
	const clinicName = cleanText(input.clinicName) || '—';
	const address = cleanText(input.clinicAddress) || '[укажите адрес клиники]';
	const accessDetails = buildEmergencyAccessDetails(input);
	const cabinet = cleanText(input.cabinetNumber) || '—';
	const phone = cleanText(input.clinicPhone) || '—';
	const doctor = cleanText(input.doctorFullName) || '—';
	const patient = cleanText(input.patientFullName) || '—';
	const stamp = formatClinicStamp(input.generatedAt, input.timeZone);
	const v = input.vitals;

	const lines: string[] = [
		'БЛАНК ПЕРЕДАЧИ БРИГАДЕ СКОРОЙ ПОМОЩИ (103 / 112)',
		`Сформировано: ${stamp}`,
		`Клиника: ${clinicName}`,
		`Адрес: ${address}${accessDetails ? ` (${accessDetails})` : ''}`,
		`Кабинет: ${cabinet}`,
		`Телефон клиники: ${phone}`,
		`Врач: ${doctor}`,
		`Пациент: ${patient}`,
		`Состояние: ${scenario.nameRu} (${scenario.icd10Code})`,
		`Время начала: ${cleanText(v?.eventTimeText) || '—'}`,
		`АД (мм рт. ст.): ${cleanText(v?.bpText) || '—'}`,
		`Пульс (уд/мин): ${cleanText(v?.hrText) || '—'}`,
		`SpO2 (%): ${cleanText(v?.spo2Text) || '—'}`,
		`Сознание: ${cleanText(v?.consciousnessText) || '—'}`,
		'',
		'Отмеченные выполненные шаги:',
	];

	if (input.completedSteps.length > 0) {
		input.completedSteps.forEach((step, idx) => {
			lines.push(`${idx + 1}. ${step.timestamp ? `[${step.timestamp}] ` : ''}${step.stepTitleRu}`);
		});
	} else {
		lines.push('Отмеченные шаги пока не указаны.');
	}

	const notes = cleanText(v?.notesText);
	lines.push('');
	lines.push(`Примечание / введённые препараты: ${notes || '—'}`);

	return lines.join('\n');
}

const PRINT_BASE_CSS = `
	body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; color: #111827; margin: 0; padding: 18px; line-height: 1.4; font-size: 12px; }
	h1 { font-size: 18px; margin: 0 0 6px; }
	h2 { font-size: 14px; margin: 14px 0 6px; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
	.card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; }
	.stop { border: 1.5px solid #991b1b; background: #fef2f2; color: #7f1d1d; padding: 8px 10px; border-radius: 6px; margin-bottom: 10px; font-weight: 600; }
	table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
	th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
	th { background: #f8fafc; width: 32%; font-weight: 600; }
	ol, ul { margin: 4px 0 0 18px; padding: 0; }
	li { margin-bottom: 4px; }
	.scenario-block { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; break-inside: avoid; }
	.scenario-head { font-weight: 700; font-size: 13px; margin-bottom: 3px; }
	.muted { color: #475569; font-size: 11px; }
	.sign-row { display: flex; gap: 24px; margin-top: 20px; }
	.sign-cell { flex: 1; border-top: 1px solid #475569; padding-top: 4px; font-size: 11px; color: #475569; }
	@media print { body { padding: 8px; } }
`;

/**
 * Generates sanitized A4 HTML handover sheet for the selected scenario.
 */
export function generateEmergencyPrintHtml(input: EmergencyIncidentInput): string {
	const scenario = EMERGENCY_SCENARIOS[input.scenarioId];
	const clinicName = cleanText(input.clinicName) || '—';
	const address = cleanText(input.clinicAddress) || '[укажите адрес клиники]';
	const accessDetails = buildEmergencyAccessDetails(input);
	const cabinet = cleanText(input.cabinetNumber) || '—';
	const phone = cleanText(input.clinicPhone) || '—';
	const doctor = cleanText(input.doctorFullName) || '—';
	const patient = cleanText(input.patientFullName) || '—';
	const stamp = formatClinicStamp(input.generatedAt, input.timeZone);
	const v = input.vitals;
	const checkedMap = new Map(input.completedSteps.map((s) => [s.stepId, s]));

	const rowsHtml = [
		['Клиника', clinicName],
		['Адрес для 103 / 112', `${address}${accessDetails ? ` (${accessDetails})` : ''}`],
		['Кабинет / телефон', `Кабинет: ${cabinet} | Тел.: ${phone}`],
		['Врач / пациент', `Врач: ${doctor} | Пациент: ${patient}`],
		['Состояние', `${scenario.nameRu} (${scenario.icd10Code})`],
		['Время начала', cleanText(v?.eventTimeText) || '—'],
		['Давление / пульс / SpO2', `АД: ${cleanText(v?.bpText) || '—'} | ЧСС: ${cleanText(v?.hrText) || '—'} | SpO2: ${cleanText(v?.spo2Text) || '—'}`],
		['Сознание', cleanText(v?.consciousnessText) || '—'],
		['Примечания / препараты', cleanText(v?.notesText) || '—'],
	]
		.map(([label, val]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(val)}</td></tr>`)
		.join('');

	const stepsHtml = scenario.actionSteps
		.map((step) => {
			const checked = checkedMap.get(step.id);
			const mark = checked ? '[x]' : '[ ]';
			const timeNote = checked?.timestamp ? ` (${escapeHtml(checked.timestamp)})` : '';
			return `<li><strong>${mark} ${escapeHtml(step.titleRu)}</strong>${timeNote} — ${escapeHtml(step.descriptionRu)}</li>`;
		})
		.join('');

	const rawHtml = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Памятка для скорой (103 / 112)</title><style>${PRINT_BASE_CSS}</style></head><body>` +
		`<h1>Памятка и бланк передачи скорой помощи (103 / 112)</h1>` +
		`<div class="muted">Сформировано: ${escapeHtml(stamp)}</div>` +
		`<div class="stop">Стоп: ${escapeHtml(scenario.stopWarningRu)}</div>` +
		`<table>${rowsHtml}</table>` +
		`<h2>Шаги по сценарию (отмечены только выполненные)</h2>` +
		`<ol>${stepsHtml}</ol>` +
		`<div class="muted" style="margin-top:8px;">Когда звонить 103 / 112: ${escapeHtml(scenario.callWhenRu)}</div>` +
		`<div class="sign-row"><div class="sign-cell">Подпись врача</div><div class="sign-cell">Подпись врача скорой помощи</div></div>` +
		`</body></html>`;

	return sanitizePrintHtml(rawHtml);
}

/**
 * Generates sanitized A4 laminated wall memo containing the clinic 103/112 card and all 8 short protocols.
 */
export function generateEmergencyWallMemoHtml(params: {
	readonly clinicName: string;
	readonly clinicAddress: string;
	readonly clinicPhone?: string | undefined;
	readonly cabinetNumber?: string | undefined;
	readonly floorNumber?: string | number | null | undefined;
	readonly entranceNumber?: string | number | null | undefined;
	readonly intercomCode?: string | null | undefined;
}): string {
	const clinicName = cleanText(params.clinicName) || 'Стоматологическая клиника';
	const address = cleanText(params.clinicAddress) || '[укажите адрес клиники]';
	const accessDetails = buildEmergencyAccessDetails(params);
	const cabinet = cleanText(params.cabinetNumber) || '—';
	const phone = cleanText(params.clinicPhone) || '—';

	const scenariosHtml = EMERGENCY_SCENARIO_LIST.map((s) => {
		const listItems = s.actionSteps
			.map((step) => `<li><strong>${escapeHtml(step.titleRu)}:</strong> ${escapeHtml(step.descriptionRu)}</li>`)
			.join('');
		return `<section class="scenario-block">` +
			`<div class="scenario-head">${escapeHtml(s.nameRu)} (${escapeHtml(s.icd10Code)})</div>` +
			`<div class="muted"><strong>Стоп:</strong> ${escapeHtml(s.stopWarningRu)}</div>` +
			`<ol>${listItems}</ol>` +
			`<div class="muted" style="margin-top:3px;"><strong>103 / 112:</strong> ${escapeHtml(s.callWhenRu)}</div>` +
			`</section>`;
	}).join('');

	const rawHtml = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Памятка А4 на стену — Экстренная помощь (103 / 112)</title><style>${PRINT_BASE_CSS}</style></head><body>` +
		`<h1>Экстренная помощь — памятка на стену (103 / 112)</h1>` +
		`<div class="card"><strong>${escapeHtml(clinicName)}</strong><br>` +
		`Адрес для скорой: ${escapeHtml(address)}${accessDetails ? ` (${escapeHtml(accessDetails)})` : ''}<br>` +
		`Кабинет: ${escapeHtml(cabinet)} | Телефон клиники: ${escapeHtml(phone)}</div>` +
		scenariosHtml +
		`</body></html>`;

	return sanitizePrintHtml(rawHtml);
}
