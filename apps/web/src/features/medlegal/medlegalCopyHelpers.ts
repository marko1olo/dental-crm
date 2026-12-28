import {
	escapeHtml,
	formatFdiToothDisplay,
	formatKopecksRu,
	isValidDateParts,
	parseStrictNonNegativeRublesToKopecks,
	type DisputeBasisCode,
	type DisputeDomainId,
} from "@dental/shared";
import type {
	GeneratedLnaDoc,
	MedicalExtractIssueResponse,
	OrthoHandoverAct,
	PdnDestructionActRecord,
	VkkProtocolGenerateResponse,
	VkkQualityAuditRecord,
} from "./medlegalSchemas";
import { resolveMedLegalClinicTimeZone } from "./medlegalW40bHelpers";

export function isUuidString(value: string | null | undefined): value is string {
	if (!value) return false;
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
		value.trim(),
	);
}

const DATE_ONLY_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatRuDateTime(
	iso: string | null | undefined,
	timeZone?: string | null | undefined,
): string {
	if (!iso) return "Не указано";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return new Intl.DateTimeFormat("ru-RU", {
		timeZone: resolveMedLegalClinicTimeZone(timeZone),
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}).format(date);
}

export function formatRuDate(
	iso: string | null | undefined,
	timeZone?: string | null | undefined,
): string {
	if (!iso) return "Не указано";
	const trimmed = iso.trim();
	const ymdMatch = DATE_ONLY_YMD_RE.exec(trimmed);
	if (ymdMatch) {
		const year = Number.parseInt(ymdMatch[1] ?? "", 10);
		const month = Number.parseInt(ymdMatch[2] ?? "", 10);
		const day = Number.parseInt(ymdMatch[3] ?? "", 10);
		if (isValidDateParts(year, month, day)) {
			return `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${String(year).padStart(4, "0")}`;
		}
		return iso;
	}
	const date = new Date(trimmed);
	if (Number.isNaN(date.getTime())) return iso;
	return new Intl.DateTimeFormat("ru-RU", {
		timeZone: resolveMedLegalClinicTimeZone(timeZone),
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	}).format(date);
}

export function sanitizeClinicalEvidenceItemTitle(rawTitle: string): string {
	return rawTitle
		.replace(/\s*\(\d+-ФЗ\)/gi, "")
		.replace(/\s*\(ИДС\)/gi, "")
		.replace(/Договор\s+платных\s+медуслуг/gi, "Договор на лечение")
		.replace(/Согласие\s+о\s+применении\s+ПЭП/gi, "Согласие на электронную подпись")
		.replace(/Согласие\s+на\s+обработку\s+ПДн/gi, "Согласие на обработку персональных данных")
		.replace(/(?<![\p{L}\p{N}_])ПЭП(?![\p{L}\p{N}_])/gu, "электронной подписи")
		.replace(/(?<![\p{L}\p{N}_])ПДн(?![\p{L}\p{N}_])/gu, "персональных данных")
		.trim();
}

export function formatAgeRegimeLabel(regime: string | undefined): string {
	switch (regime) {
		case "minor_under_15":
			return "До 15 лет — подпись законного представителя";
		case "teen_15_to_17":
			return "15–17 лет — пациент подписывает медсогласия сам, оплату подтверждает представитель";
		default:
			return "Совершеннолетний пациент (18+)";
	}
}

export function formatLegalSignatureClassLabel(sigClass: string | null | undefined): string {
	switch (sigClass) {
		case "pep_63fz_sms":
			return "Простая эл. подпись (СМС)";
		case "pep_63fz_portal":
			return "Простая эл. подпись (портал)";
		case "ukep_63fz_gost":
			return "Усиленная подпись врача";
		case "handwritten_paper_scan":
			return "Скан бумажного оригинала";
		case "advisory_vector_canvas":
			return "Векторная подпись на экране";
		default:
			return "Обычное оформление";
	}
}

export function formatWarrantyCycleStatusLabel(status: string): string {
	switch (status) {
		case "completed_on_time":
			return "Осмотр пройден";
		case "missed_confirmed":
			return "Осмотр пропущен";
		case "grace_period":
			return "Льготный период";
		case "scheduled":
			return "Ожидается профосмотр";
		case "notified_1":
			return "Отправлено 1-е напоминание";
		case "notified_2":
			return "Отправлено 2-е напоминание";
		default:
			return status;
	}
}

export function formatEgiszSlaLabel(slaState: string): string {
	switch (slaState) {
		case "registered":
			return "Передано";
		case "skipped_opt_out":
			return "Отказ пациента от передачи";
		case "sla_breached":
			return "Срок передачи просрочен";
		case "sla_warning":
			return "Истекает срок передачи";
		default:
			return "В пределах срока";
	}
}

export function formatMdlpDisposalReasonLabel(reason: string): string {
	switch (reason) {
		case "medical_care":
			return "Штатное медицинское применение";
		case "registrar_emergency":
			return "Резервное оформление без сканера";
		case "defect":
			return "Производственный брак";
		case "expired":
			return "Истёк срок годности";
		case "damage":
			return "Бой или повреждение упаковки";
		default:
			return reason;
	}
}

export function formatLegalFormLabel(legalForm: string): string {
	switch (legalForm) {
		case "ip_solo":
			return "Индивидуальный предприниматель без персонала";
		case "ip_with_staff":
			return "Индивидуальный предприниматель со штатом";
		default:
			return "Общество с ограниченной ответственностью";
	}
}

export function formatShortLegalFormLabel(legalForm: string): string {
	switch (legalForm) {
		case "ip_solo":
			return "ИП без персонала";
		case "ip_with_staff":
			return "ИП со штатом";
		default:
			return "ООО";
	}
}

export function formatTaxStatusLabel(status: string): string {
	switch (status) {
		case "draft":
			return "Черновик";
		case "validated":
			return "Проверена";
		case "signed_ukep":
			return "Подписана";
		case "exported_or_sent":
			return "Выгружена в архив";
		case "fns_accepted":
			return "Принята налоговой";
		case "fns_rejected":
			return "Требует уточнения";
		case "correction_required_after_refund":
			return "Нужна корректировка";
		case "superseded_by_correction":
			return "Заменена корректировкой";
		case "cancelled_999":
			return "Аннулирована";
		default:
			return status;
	}
}

export function formatFinancingKindLabel(kind: string): string {
	switch (kind) {
		case "clinic_internal_installment":
			return "Рассрочка клиники";
		case "bank_pos_credit":
			return "Банковский кредит";
		case "bank_subsidized_installment":
			return "Субсидируемая рассрочка";
		default:
			return "Прямая оплата (наличные, карта, СБП)";
	}
}

export interface ZoZppTimerSummary {
	readonly deadlineLabel: string;
	readonly statusLabel: string;
	readonly isOverdue: boolean;
	readonly isUrgent: boolean;
	readonly daysRemaining: number;
}

export function computeZoZppTimer(
	receivedAtIso: string | null | undefined,
	deadlineAtIso: string | null | undefined,
	formalResponseSentAtIso?: string | null | undefined,
	timeZone?: string | null | undefined,
): ZoZppTimerSummary {
	const baseDate = receivedAtIso ? new Date(receivedAtIso) : new Date();
	const deadline = deadlineAtIso
		? new Date(deadlineAtIso)
		: Number.isNaN(baseDate.getTime())
			? new Date(Number.NaN)
			: new Date(baseDate.getTime() + 10 * 24 * 60 * 60 * 1000);
	if (Number.isNaN(deadline.getTime())) {
		return {
			deadlineLabel: "Не указано",
			statusLabel: formalResponseSentAtIso
				? `Ответ направлен ${formatRuDate(formalResponseSentAtIso, timeZone)}`
				: "Дата не распознана",
			isOverdue: false,
			isUrgent: false,
			daysRemaining: 0,
		};
	}
	const deadlineLabel = formatRuDate(deadline.toISOString(), timeZone);

	if (formalResponseSentAtIso) {
		return {
			deadlineLabel,
			statusLabel: `Ответ направлен ${formatRuDate(formalResponseSentAtIso, timeZone)}`,
			isOverdue: false,
			isUrgent: false,
			daysRemaining: 0,
		};
	}

	const diffMs = deadline.getTime() - Date.now();
	const daysRemaining = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
	if (diffMs < 0) {
		return {
			deadlineLabel,
			statusLabel: `Просрочено на ${Math.abs(daysRemaining)} дн.`,
			isOverdue: true,
			isUrgent: true,
			daysRemaining,
		};
	}
	if (daysRemaining <= 2) {
		return {
			deadlineLabel,
			statusLabel: `Осталось ${Math.max(0, daysRemaining)} дн.`,
			isOverdue: false,
			isUrgent: true,
			daysRemaining,
		};
	}
	return {
		deadlineLabel,
		statusLabel: `Осталось ${daysRemaining} дн.`,
		isOverdue: false,
		isUrgent: false,
		daysRemaining,
	};
}

export function computeCountdownHoursLabel(
	deadlineIso: string,
	completedAtIso: string | null | undefined,
	timeZone?: string | null | undefined,
): { label: string; isOverdue: boolean } {
	if (completedAtIso) {
		return {
			label: `Выполнено ${formatRuDateTime(completedAtIso, timeZone)}`,
			isOverdue: false,
		};
	}
	const deadline = new Date(deadlineIso);
	if (Number.isNaN(deadline.getTime())) {
		return {
			label: "Срок не распознан",
			isOverdue: false,
		};
	}
	const diffHours = Math.round(
		(deadline.getTime() - Date.now()) / (60 * 60 * 1000),
	);
	if (diffHours < 0) {
		return {
			label: `Просрочен срок на ${Math.abs(diffHours)} ч`,
			isOverdue: true,
		};
	}
	return {
		label: `Осталось ${diffHours} ч (до ${formatRuDateTime(deadlineIso, timeZone)})`,
		isOverdue: false,
	};
}

export function buildVkkAuditPrintHtml(audit: VkkQualityAuditRecord): string {
	const findings = audit.findingsJson.map((item, idx) => {
		const score = typeof item.scorePercent === "number" ? `${item.scorePercent}%` : "";
		const titles = Array.isArray(item.missingRequiredTitlesRu)
			? item.missingRequiredTitlesRu.filter((v): v is string => typeof v === "string").join(", ")
			: "";
		return `<li>Приём № ${idx + 1} — полнота ${escapeHtml(score)}${titles ? `: ${escapeHtml(titles)}` : ""}</li>`;
	});

	const measures = audit.correctivePlanJson.map((m) => {
		const title = typeof m.title === "string" ? m.title : "Корректирующее мероприятие";
		return `<li>${escapeHtml(title)}</li>`;
	});

	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 12px;">
			<h1 style="font-size: 18px; margin-bottom: 6px;">Протокол внутреннего контроля качества и безопасности</h1>
			<p style="font-size: 13px; color: #4b5563;">Квартал: ${escapeHtml(audit.quarterKey)} · Формат: ${audit.auditMode === "solo_ip" ? "Единоличный контроль руководителя" : "Комиссионная проверка"} · Статус: ${audit.status === "signed" ? "Подписан" : "Черновик"}</p>
			<p style="font-size: 14px; margin-top: 12px;">Выборка приёмов: <strong>${audit.sampledVisitsCount}</strong> · Средняя полнота ведения карт: <strong>${escapeHtml(String(audit.meanEvidenceScore))}%</strong></p>
			<h2 style="font-size: 15px; margin-top: 16px;">Выявленные расхождения</h2>
			${findings.length > 0 ? `<ul>${findings.join("")}</ul>` : "<p>Существенных расхождений в выборке не выявлено.</p>"}
			<h2 style="font-size: 15px; margin-top: 16px;">План корректирующих мероприятий</h2>
			${measures.length > 0 ? `<ul>${measures.join("")}</ul>` : "<p>Дополнительные меры не требуются.</p>"}
		</article>
	`;
}

export function buildLnaBundlePrintHtml(
	legalForm: string,
	version: string,
	documents: readonly GeneratedLnaDoc[],
): string {
	const sections = documents
		.map(
			(doc, idx) => `
			<section style="margin-top: 18px; page-break-inside: avoid;">
				<h2 style="font-size: 15px; margin-bottom: 4px;">${idx + 1}. ${escapeHtml(doc.title)}</h2>
				<p style="font-size: 12px; color: #4b5563; margin-bottom: 6px;">${escapeHtml(doc.statutoryBasis)}</p>
				<pre style="white-space: pre-wrap; font-family: inherit; font-size: 13px; line-height: 1.45;">${escapeHtml(doc.contentMarkdown)}</pre>
			</section>
		`,
		)
		.join("");

	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 12px;">
			<h1 style="font-size: 18px; margin-bottom: 6px;">Комплект локальных актов по защите персональных данных</h1>
			<p style="font-size: 13px; color: #4b5563;">Организационная форма: ${escapeHtml(formatLegalFormLabel(legalForm))} · Версия пакета: ${escapeHtml(version)}</p>
			${sections}
		</article>
	`;
}

export function buildPdnDestructionActPrintHtml(
	act: PdnDestructionActRecord,
	timeZone?: string | null | undefined,
): string {
	const categories = act.destroyedCategoriesJson.map(escapeHtml).join(", ");
	const commission = (act.commissionMembersJson ?? [])
		.map((m) => `${escapeHtml(m.fullName)} (${escapeHtml(m.roleTitle)})`)
		.join(", ");
	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 12px;">
			<h1 style="font-size: 18px; margin-bottom: 6px;">Акт об удалении персональных данных № ${escapeHtml(act.actNumber)}</h1>
			<p>Дата составления: ${escapeHtml(formatRuDateTime(act.destroyedAt, timeZone))}</p>
			<p>Субъект данных: <strong>${escapeHtml(act.subjectDisplayMasked)}</strong></p>
			<p>Правовое основание: ${escapeHtml(act.legalBasis)}</p>
			<p>Удалённые категории сведений: ${categories}</p>
			<p>Способ удаления: ${escapeHtml(act.destructionMethod)}</p>
			<p>Проверка целостности журнала регистрации: ${act.auditChainVerified ? "подтверждена" : "требует проверки"}</p>
			${commission ? `<p>Состав комиссии: ${commission}</p>` : ""}
			<p style="margin-top: 12px; font-size: 12px; color: #4b5563;">Срок хранения настоящего акта: до ${escapeHtml(formatRuDate(act.retainUntil, timeZone))}. Медицинская документация (карта пациента и снимки) сохраняется отдельно в течение 25 лет в соответствии с законодательством об охране здоровья.</p>
		</article>
	`;
}

export function buildOrthoHandoverPrintHtml(
	act: OrthoHandoverAct,
	patientName: string,
	timeZone?: string | null | undefined,
): string {
	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 12px;">
			<h1 style="font-size: 18px; margin-bottom: 6px;">Акт передачи и взаиморасчётов по ортодонтическому лечению</h1>
			<p>Пациент: <strong>${escapeHtml(patientName.trim() || "—")}</strong></p>
			<p>Дата оформления: ${escapeHtml(formatRuDateTime(act.createdAt, timeZone))}</p>
			<p>Основание передачи: ${escapeHtml(act.reason)}</p>
			<ul>
				<li>Общая стоимость курса: ${escapeHtml(formatKopecksRu(act.totalCoursePriceKopecks))}</li>
				<li>Оплачено пациентом: ${escapeHtml(formatKopecksRu(act.totalPaidKopecks))}</li>
				<li>Фактически понесённые расходы и выполненный объём: ${escapeHtml(formatKopecksRu(act.incurredActualCostKopecks))}</li>
				<li>К возврату пациенту: ${escapeHtml(formatKopecksRu(act.refundDueToPatientKopecks))}</li>
				<li>Доплата клинике: ${escapeHtml(formatKopecksRu(act.patientAdditionalDueKopecks))}</li>
			</ul>
		</article>
	`;
}

function formatCommissionRoleRu(role: string): string {
	switch (role) {
		case "chair":
			return "Председатель комиссии";
		case "deputy":
			return "Заместитель председателя";
		case "secretary":
			return "Секретарь комиссии";
		default:
			return "Член комиссии";
	}
}

export function buildVkkProtocolPrintHtml(
	protocol: VkkProtocolGenerateResponse,
	patientName?: string | undefined,
	timeZone?: string | null | undefined,
	protocolDateIso?: string | null | undefined,
): string {
	const teethLabel = protocol.targetTeeth.map(formatFdiToothDisplay).join(", ");
	const membersHtml = protocol.votingCommissionMembers
		.map(
			(m) => `
			<tr>
				<td style="padding: 6px; border: 1px solid #d1d5db;">${escapeHtml(formatCommissionRoleRu(m.roleInCommission))}</td>
				<td style="padding: 6px; border: 1px solid #d1d5db;">${escapeHtml(m.name)}</td>
				<td style="padding: 6px; border: 1px solid #d1d5db; width: 150px;">_________________</td>
			</tr>`,
		)
		.join("");

	const visitsHtml = protocol.chronology
		.map(
			(v) => `
			<li style="margin-bottom: 6px;">
				<strong>${escapeHtml(formatRuDate(v.visitDateIso, timeZone))}</strong>
				${v.diagnosisIcd10 ? `(${escapeHtml(v.diagnosisIcd10)})` : ""} —
				${escapeHtml(v.treatmentDescription ?? v.diagnosis ?? v.complaint ?? "Приём по карте")}
			</li>`,
		)
		.join("");

	const guidelinesHtml = protocol.guidelines
		.map(
			(g) =>
				`<li>${escapeHtml(g.titleRu)} (${escapeHtml(g.rubricatorId)}, утв. ${escapeHtml(g.approvedDateRu)})</li>`,
		)
		.join("");

	const protocolDateLabel = formatRuDate(protocolDateIso ?? new Date().toISOString(), timeZone);
	const patientLabel = patientName?.trim() || "—";

	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 14px;">
			<h1 style="font-size: 18px; margin-bottom: 4px;">Протокол врачебной комиссии № ${protocol.protocolNumber ?? "черновик"}</h1>
			<p style="font-size: 13px; color: #4b5563;">Дата: ${escapeHtml(protocolDateLabel)} · Пациент: <strong>${escapeHtml(patientLabel)}</strong></p>
			<p style="font-size: 13px;">Спорные зубы: <strong>${escapeHtml(teethLabel)}</strong> · Коды диагноза: ${escapeHtml(protocol.icd10Codes.join(", "))}</p>
			<p style="font-size: 13px;">Лечащий врач-докладчик (без права голоса): <strong>${escapeHtml(protocol.speakerDoctorName)}</strong></p>
			<h2 style="font-size: 15px; margin-top: 14px;">Хронология клинических посещений</h2>
			${visitsHtml ? `<ul>${visitsHtml}</ul>` : "<p>Посещения в карте не зафиксированы.</p>"}
			<h2 style="font-size: 15px; margin-top: 14px;">Сверка финансового требования</h2>
			<ul>
				<li>Заявлено пациентом: ${escapeHtml(formatKopecksRu(protocol.financialComparison.claimedAmountKopecks))}</li>
				<li>Оплачено по спорным зубам: ${escapeHtml(formatKopecksRu(protocol.financialComparison.paidForTargetTeethKopecks))}</li>
				<li>Превышение требования: ${escapeHtml(formatKopecksRu(protocol.financialComparison.overclaimKopecks))}</li>
			</ul>
			${guidelinesHtml ? `<h2 style="font-size: 15px; margin-top: 14px;">Применённые клинические рекомендации</h2><ul>${guidelinesHtml}</ul>` : ""}
			<h2 style="font-size: 15px; margin-top: 14px;">Голосующий состав врачебной комиссии и подписи (кворум: ${protocol.votingQuorumCount})</h2>
			<table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px;">
				<thead>
					<tr>
						<th style="padding: 6px; border: 1px solid #d1d5db; text-align: left;">Роль в комиссии</th>
						<th style="padding: 6px; border: 1px solid #d1d5db; text-align: left;">ФИО специалиста</th>
						<th style="padding: 6px; border: 1px solid #d1d5db; text-align: left;">Подпись</th>
					</tr>
				</thead>
				<tbody>${membersHtml}</tbody>
			</table>
			<p style="margin-top: 12px; font-size: 12px; color: #374151;">Докладчик (без права голоса): ${escapeHtml(protocol.speakerDoctorName)} — _________________</p>
		</article>
	`;
}

export function buildMedicalExtractPrintHtml(
	extract: MedicalExtractIssueResponse,
	patientName?: string | undefined,
	timeZone?: string | null | undefined,
): string {
	const inventoryHtml = extract.inventoryItems
		.map(
			(item) =>
				`<li>${escapeHtml(item.title)} — листов: ${item.sheetsCount}</li>`,
		)
		.join("");
	const imagingHtml = extract.imagingLinks
		.map(
			(img) =>
				`<li>${escapeHtml(formatRuDate(img.capturedAtIso, timeZone))} · ${escapeHtml(img.modality)} · ${escapeHtml(img.title)}${img.toothCode ? ` (зуб ${escapeHtml(img.toothCode)})` : ""}</li>`,
		)
		.join("");

	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 14px;">
			<h1 style="font-size: 18px; margin-bottom: 4px;">Выписка из медицинской карты пациента</h1>
			<p style="font-size: 13px; color: #4b5563;">Пациент: <strong>${escapeHtml(patientName?.trim() || "—")}</strong> · Посещений в выписке: ${extract.visitsCount} · Всего листов: ${extract.totalSheetsCount}</p>
			${extract.recipientRepresentative ? `<p style="font-size: 13px;">Получатель / представитель: ${escapeHtml(extract.recipientRepresentative)}</p>` : ""}
			${extract.rpoTrackingNumber ? `<p style="font-size: 13px;">Почтовый трек-код: ${escapeHtml(extract.rpoTrackingNumber)}</p>` : ""}
			<h2 style="font-size: 15px; margin-top: 14px;">Опись передаваемых материалов</h2>
			<ul>${inventoryHtml}</ul>
			${imagingHtml ? `<h2 style="font-size: 15px; margin-top: 14px;">Перечень лучевых исследований</h2><ul>${imagingHtml}</ul>` : ""}
			<p style="margin-top: 14px; font-size: 12px; color: #4b5563;">Контрольная сумма: ${escapeHtml(extract.extractSha256.slice(0, 16))}</p>
		</article>
	`;
}

export type FormalResponseDecision =
	| "satisfied"
	| "partially_satisfied"
	| "denied"
	| "mediation_proposed";

export type FormalResponseOutcomeStatus =
	| "resolved"
	| "denied_awaiting_reaction"
	| "escalated_regulator"
	| "escalated_court";

export interface FormalResponseDraftInput {
	readonly domainId: DisputeDomainId;
	readonly disputeBasis: DisputeBasisCode;
	readonly decision: FormalResponseDecision;
	readonly outcomeStatus: FormalResponseOutcomeStatus;
	readonly refundRub: string;
	readonly responseText: string;
	readonly reworkDoctorHandover: boolean;
	readonly patientNoShowAct: boolean;
	readonly rpoTrackingNumber: string;
}

export type FormalResponseValidationResult =
	| {
			readonly ok: true;
			readonly payload: {
				readonly decision: FormalResponseDecision;
				readonly domainId: DisputeDomainId;
				readonly disputeBasis: DisputeBasisCode;
				readonly responseText: string;
				readonly refundApprovedKopecks: number;
				readonly reworkOffered: boolean;
				readonly reworkDoctorHandover: boolean;
				readonly sendChannel: "paper_print";
				readonly outcomeStatus: FormalResponseOutcomeStatus;
				readonly patientNoShowAct: boolean;
				readonly rpoTrackingNumber?: string | undefined;
			};
	  }
	| {
			readonly ok: false;
			readonly error: string;
	  };

export function validateFormalResponseSubmission(
	draft: FormalResponseDraftInput,
): FormalResponseValidationResult {
	const responseText = draft.responseText.trim();
	if (responseText.length < 10) {
		return {
			ok: false,
			error: "Укажите мотивированный текст ответа (не менее 10 символов).",
		};
	}

	const parsedRefundKopecks =
		draft.domainId === "emk_extract_only"
			? 0
			: parseStrictNonNegativeRublesToKopecks(draft.refundRub);
	if (parsedRefundKopecks === null) {
		return {
			ok: false,
			error:
				"Укажите корректную сумму возврата в рублях без букв и минуса (например, 15 000 или 1500.50).",
		};
	}

	const rpo = draft.rpoTrackingNumber.trim();
	const effectiveOutcome: FormalResponseOutcomeStatus =
		draft.decision === "denied" ? draft.outcomeStatus : "resolved";

	return {
		ok: true,
		payload: {
			decision: draft.decision,
			domainId: draft.domainId,
			disputeBasis: draft.disputeBasis,
			responseText,
			refundApprovedKopecks: parsedRefundKopecks,
			reworkOffered:
				draft.decision === "satisfied" ||
				draft.decision === "partially_satisfied" ||
				draft.reworkDoctorHandover,
			reworkDoctorHandover: draft.reworkDoctorHandover,
			sendChannel: "paper_print",
			outcomeStatus: effectiveOutcome,
			patientNoShowAct: draft.patientNoShowAct,
			...(rpo ? { rpoTrackingNumber: rpo } : {}),
		},
	};
}

export function buildFormalResponsePrintHtml(params: {
	readonly patientName?: string | undefined;
	readonly responseText: string;
	readonly decision: FormalResponseDecision;
	readonly refundApprovedKopecks: number;
	readonly reworkDoctorHandover?: boolean | undefined;
	readonly patientNoShowAct?: boolean | undefined;
	readonly rpoTrackingNumber?: string | undefined;
}): string {
	const patientLabel = params.patientName?.trim() || "—";
	const decisionLabels: Record<FormalResponseDecision, string> = {
		satisfied: "Требования удовлетворены",
		partially_satisfied: "Требования удовлетворены частично",
		mediation_proposed: "Предложено мировое урегулирование",
		denied: "В удовлетворении отказано",
	};
	const formattedRefund = formatKopecksRu(BigInt(Math.max(0, Math.round(params.refundApprovedKopecks))));
	const rpo = params.rpoTrackingNumber?.trim() ?? "";

	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 14px;">
			<h1 style="font-size: 18px; margin-bottom: 6px;">Ответ клиники на обращение пациента</h1>
			<p style="font-size: 13px;"><strong>Пациент:</strong> ${escapeHtml(patientLabel)}</p>
			<p style="font-size: 13px;"><strong>Решение:</strong> ${escapeHtml(decisionLabels[params.decision])}</p>
			${params.refundApprovedKopecks > 0 ? `<p style="font-size: 13px;"><strong>Одобренный возврат:</strong> ${escapeHtml(formattedRefund)}</p>` : ""}
			<p style="font-size: 13px; margin-top: 8px;">${escapeHtml(params.responseText.trim())}</p>
			${params.reworkDoctorHandover ? "<p style=\"font-size: 13px;\">Пациенту предложено долечивание у другого специалиста клиники.</p>" : ""}
			${params.patientNoShowAct ? "<p style=\"font-size: 13px;\">Зафиксирован акт неявки пациента на очный осмотр.</p>" : ""}
			${rpo ? `<p style="font-size: 13px;">Почтовый трек-код: ${escapeHtml(rpo)}</p>` : ""}
		</article>
	`;
}
