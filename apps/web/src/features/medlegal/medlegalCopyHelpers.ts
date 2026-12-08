import { formatKopecksRu } from "@dental/shared";
import type {
	GeneratedLnaDoc,
	OrthoHandoverAct,
	PdnDestructionActRecord,
	VkkQualityAuditRecord,
} from "./medlegalSchemas";

export function isUuidString(value: string | null | undefined): value is string {
	if (!value) return false;
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
		value.trim(),
	);
}

export function formatRuDateTime(iso: string | null | undefined): string {
	if (!iso) return "Не указано";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return new Intl.DateTimeFormat("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}).format(date);
}

export function formatRuDate(iso: string | null | undefined): string {
	if (!iso) return "Не указано";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return new Intl.DateTimeFormat("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	}).format(date);
}

export function sanitizeClinicalEvidenceItemTitle(rawTitle: string): string {
	return rawTitle
		.replace(/\s*\(\d+-ФЗ\)/gi, "")
		.replace(/\s*\(ИДС\)/gi, "")
		.replace(/Согласие\s+о\s+применении\s+ПЭП/gi, "Согласие на электронную подпись")
		.replace(/Согласие\s+на\s+обработку\s+ПДн/gi, "Согласие на обработку персональных данных")
		.replace(/\bПЭП\b/g, "электронной подписи")
		.replace(/\bПДн\b/g, "персональных данных")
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
	formalResponseSentAtIso?: string | null,
): ZoZppTimerSummary {
	const baseDate = receivedAtIso ? new Date(receivedAtIso) : new Date();
	const deadline = deadlineAtIso
		? new Date(deadlineAtIso)
		: new Date(baseDate.getTime() + 10 * 24 * 60 * 60 * 1000);
	const deadlineLabel = formatRuDate(deadline.toISOString());

	if (formalResponseSentAtIso) {
		return {
			deadlineLabel,
			statusLabel: `Ответ направлен ${formatRuDate(formalResponseSentAtIso)}`,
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
): { label: string; isOverdue: boolean } {
	if (completedAtIso) {
		return {
			label: `Выполнено ${formatRuDateTime(completedAtIso)}`,
			isOverdue: false,
		};
	}
	const diffHours = Math.round(
		(new Date(deadlineIso).getTime() - Date.now()) / (60 * 60 * 1000),
	);
	if (diffHours < 0) {
		return {
			label: `Просрочен срок на ${Math.abs(diffHours)} ч`,
			isOverdue: true,
		};
	}
	return {
		label: `Осталось ${diffHours} ч (до ${formatRuDateTime(deadlineIso)})`,
		isOverdue: false,
	};
}

function escapeHtml(raw: string): string {
	return raw
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

export function buildVkkAuditPrintHtml(audit: VkkQualityAuditRecord): string {
	const findings = audit.findingsJson.map((item) => {
		const visitId = typeof item.visitId === "string" ? item.visitId : "";
		const score = typeof item.scorePercent === "number" ? `${item.scorePercent}%` : "";
		const titles = Array.isArray(item.missingRequiredTitlesRu)
			? item.missingRequiredTitlesRu.filter((v): v is string => typeof v === "string").join(", ")
			: "";
		return `<li>Приём ${escapeHtml(visitId.slice(0, 8))} — полнота ${escapeHtml(score)}${titles ? `: ${escapeHtml(titles)}` : ""}</li>`;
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

export function buildPdnDestructionActPrintHtml(act: PdnDestructionActRecord): string {
	const categories = act.destroyedCategoriesJson.map(escapeHtml).join(", ");
	const commission = (act.commissionMembersJson ?? [])
		.map((m) => `${escapeHtml(m.fullName)} (${escapeHtml(m.roleTitle)})`)
		.join(", ");
	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 12px;">
			<h1 style="font-size: 18px; margin-bottom: 6px;">Акт об удалении персональных данных № ${escapeHtml(act.actNumber)}</h1>
			<p>Дата составления: ${escapeHtml(formatRuDateTime(act.destroyedAt))}</p>
			<p>Субъект данных: <strong>${escapeHtml(act.subjectDisplayMasked)}</strong></p>
			<p>Правовое основание: ${escapeHtml(act.legalBasis)}</p>
			<p>Удалённые категории сведений: ${categories}</p>
			<p>Способ удаления: ${escapeHtml(act.destructionMethod)}</p>
			<p>Проверка целостности журнала регистрации: ${act.auditChainVerified ? "подтверждена" : "требует проверки"}</p>
			${commission ? `<p>Состав комиссии: ${commission}</p>` : ""}
			<p style="margin-top: 12px; font-size: 12px; color: #4b5563;">Срок хранения настоящего акта: до ${escapeHtml(formatRuDate(act.retainUntil))}. Медицинская документация (карта пациента и снимки) сохраняется отдельно в течение 25 лет в соответствии с законодательством об охране здоровья.</p>
		</article>
	`;
}

export function buildOrthoHandoverPrintHtml(act: OrthoHandoverAct, patientName: string): string {
	return `
		<article style="font-family: 'Times New Roman', serif; color: #111827; padding: 12px;">
			<h1 style="font-size: 18px; margin-bottom: 6px;">Акт передачи и взаиморасчётов по ортодонтическому лечению</h1>
			<p>Пациент: <strong>${escapeHtml(patientName)}</strong></p>
			<p>Дата оформления: ${escapeHtml(formatRuDateTime(act.createdAt))}</p>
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
