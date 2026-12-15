import type {
	MigrationEntityKind,
	MigrationFieldLineage,
	MigrationTargetField,
} from "@dental/shared";
import { formatKopecksRu, rublesToKopecks } from "@dental/shared";
import { dateOnlyPart } from "../valueNormalize.js";
import {
	fieldName,
	latestCalendarDateOnEarth,
} from "./rowTransformSynonyms.js";
import type {
	NegativeAmountSemantics,
	RowIssue,
} from "./rowTransformTypes.js";

/** Обязательные целевые поля сущности. */
export function requiredFieldsFor(
	entityKind: MigrationEntityKind,
): MigrationTargetField[] {
	switch (entityKind) {
		case "patient":
			return ["patient.fullName"];
		case "doctor":
			return ["doctor.fullName"];
		case "service":
			return ["service.name"];
		case "appointment":
			return ["appointment.patientRef", "appointment.startsAt"];
		case "visit":
			return ["visit.patientRef"];
		case "payment":
			return ["payment.patientRef", "payment.amountRub"];
		case "tooth_state":
			return ["toothState.patientRef", "toothState.toothCode"];
		case "treatment_plan":
			return ["treatmentPlan.patientRef"];
		case "document":
			return ["document.patientRef"];
		default:
			return [];
	}
}

export function isRequiredField(
	entityKind: MigrationEntityKind,
	field: MigrationTargetField,
): boolean {
	return requiredFieldsFor(entityKind).includes(field);
}

export function collectMissingRequiredFieldIssues(
	entityKind: MigrationEntityKind,
	values: Record<string, unknown>,
	existingIssues: readonly RowIssue[],
): RowIssue[] {
	const missing: RowIssue[] = [];
	for (const field of requiredFieldsFor(entityKind)) {
		const key = fieldName(field);
		const hasAlternativeKopecks =
			field === "payment.amountRub" && typeof values.amountKopecks === "number";
		const hasAlternativeServiceKopecks =
			field === "service.priceRub" && typeof values.priceKopecks === "number";
		if (hasAlternativeKopecks || hasAlternativeServiceKopecks) continue;
		if (
			values[key] === undefined ||
			values[key] === null ||
			values[key] === ""
		) {
			if (existingIssues.some((issue) => issue.fieldPath === key)) continue;
			missing.push({
				reason: "missing_required_field",
				blocking: true,
				fieldPath: key,
				message: `Не заполнено обязательное поле «${key}»: в источнике нет колонки с этими данными либо значение пустое.`,
				suggestedFix:
					"Сопоставьте нужную колонку вручную либо заполните значение и перенесите строку из карантина.",
			});
		}
	}
	return missing;
}

/**
 * Доменные правила, которые нельзя выразить нормализацией отдельного значения.
 */
export function domainRuleIssues(
	entityKind: MigrationEntityKind,
	values: Record<string, unknown>,
	negativeAmountSemantics?: NegativeAmountSemantics | undefined,
): RowIssue[] {
	const issues: RowIssue[] = [];
	const today = latestCalendarDateOnEarth(new Date());

	if (entityKind === "patient") {
		const birthDate =
			typeof values.birthDate === "string" ? values.birthDate : undefined;
		if (birthDate && birthDate > today) {
			issues.push({
				reason: "validation_failed",
				blocking: false,
				fieldPath: "birthDate",
				message: `Дата рождения ${birthDate} находится в будущем.`,
				suggestedFix:
					"Проверьте значение в источнике; поле перенесено как есть и требует исправления.",
			});
		}
	}

	if (entityKind === "appointment") {
		const startsAt =
			typeof values.startsAt === "string" ? values.startsAt : undefined;
		const endsAt =
			typeof values.endsAt === "string" ? values.endsAt : undefined;
		if (startsAt && endsAt && endsAt < startsAt) {
			issues.push({
				reason: "validation_failed",
				blocking: false,
				fieldPath: "endsAt",
				message: `Окончание приёма (${endsAt}) раньше начала (${startsAt}).`,
				suggestedFix:
					"Окончание будет рассчитано по длительности приёма по умолчанию.",
			});
		}
	}

	if (entityKind === "payment") {
		const rawAmountKopecks =
			typeof values.amountKopecks === "number"
				? values.amountKopecks
				: typeof values.amountRub === "number"
					? rublesToKopecks(values.amountRub)
					: undefined;
		const negSemantics = negativeAmountSemantics ?? "refund";
		if (typeof rawAmountKopecks === "number" && rawAmountKopecks < 0) {
			if (negSemantics === "error_blocking") {
				issues.push({
					reason: "validation_failed",
					blocking: true,
					fieldPath: "amountKopecks",
					message: `Сумма платежа отрицательная (${formatKopecksRu(rawAmountKopecks)}) — требуется ручное подтверждение.`,
					suggestedFix:
						"Укажите в мастере импорта, что означают отрицательные суммы (возврат, долг или списание аванса).",
				});
			} else {
				values.signedAmountKopecks = rawAmountKopecks;
				values.amountKopecks = Math.abs(rawAmountKopecks);
				values.paymentKind = negSemantics;
				if (negSemantics === "refund") {
					values.status = "refunded";
				}
			}
		} else if (typeof rawAmountKopecks === "number") {
			values.amountKopecks = rawAmountKopecks;
			values.signedAmountKopecks = rawAmountKopecks;
		}
		const paidAt =
			typeof values.paidAt === "string" ? values.paidAt : undefined;
		if (paidAt && dateOnlyPart(paidAt) > today) {
			issues.push({
				reason: "validation_failed",
				blocking: false,
				fieldPath: "paidAt",
				message: `Дата платежа ${dateOnlyPart(paidAt)} находится в будущем.`,
				suggestedFix: "Значение перенесено как есть; проверьте источник.",
			});
		}
	}

	return issues;
}

export function evaluateRowConfidence(
	lineage: readonly MigrationFieldLineage[],
	minConfidence: number,
	confidenceThreshold: number,
	issues: RowIssue[],
): number {
	const confidence = lineage.some((entry) => entry.confidence > 0)
		? minConfidence
		: 0;
	if (
		confidence > 0 &&
		confidence < confidenceThreshold &&
		!issues.some((issue) => issue.blocking)
	) {
		const weakest = [...lineage]
			.filter((entry) => entry.confidence > 0)
			.sort((left, right) => left.confidence - right.confidence)[0];
		issues.push({
			reason: "low_confidence",
			blocking: false,
			fieldPath: weakest ? fieldName(weakest.field) : null,
			message: `Уверенность разбора строки ${Math.round(confidence * 100)}% ниже порога ${Math.round(
				confidenceThreshold * 100,
			)}%${weakest ? `; слабое место — колонка «${weakest.sourceColumn}»` : ""}.`,
			suggestedFix:
				"Проверьте строку в предпросмотре; при верном разборе подтвердите её из карантина.",
		});
	}
	return confidence;
}
