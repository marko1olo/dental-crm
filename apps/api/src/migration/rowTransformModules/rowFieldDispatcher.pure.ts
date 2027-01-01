import type {
	MigrationColumnMapping,
	MigrationEntityKind,
	MigrationFieldLineage,
	MigrationTargetField,
} from "@dental/shared";
import {
	type DateFormatHint,
	formatNormalizedDateTime,
	isNullToken,
	normalizeDateTimeValue,
	normalizeDateValue,
	normalizeEmailValue,
	normalizeEnumValue,
	normalizeGenderValue,
	normalizeMoneyRubles,
	normalizeMoneyValue,
	normalizeNameValue,
	normalizePhoneValue,
	normalizeSignedMoneyKopecks,
	normalizeText,
	normalizeToothCode,
} from "../valueNormalize.js";
import { dispatchClinicalOrIdentityField } from "./rowClinicalFieldDispatcher.pure.js";
import {
	APPOINTMENT_STATUS_SYNONYMS,
	fieldName,
	lineageSourceValue,
	PASSTHROUGH_REF_FIELDS,
	PATIENT_STATUS_SYNONYMS,
	PAYMENT_METHOD_SYNONYMS,
} from "./rowTransformSynonyms.js";
import type {
	ApplyParsedField,
	ToothNotationInput,
} from "./rowTransformTypes.js";

export function dispatchMappedField(params: {
	entityKind: MigrationEntityKind;
	field: MigrationTargetField;
	column: MigrationColumnMapping;
	rawValue: string;
	dateHint: DateFormatHint | undefined;
	toothNotation: ToothNotationInput;
	values: Record<string, unknown>;
	lineage: MigrationFieldLineage[];
	apply: ApplyParsedField;
}): number | null {
	const {
		entityKind,
		field,
		column,
		rawValue,
		dateHint,
		toothNotation,
		values,
		lineage,
		apply,
	} = params;

	if (PASSTHROUGH_REF_FIELDS.has(field)) {
		const trimmed = rawValue.trim();
		if (trimmed === "" || isNullToken(trimmed)) return null;
		values[fieldName(field)] = trimmed;
		lineage.push({
			field,
			sourceColumn: column.sourceColumn,
			sourceValue: lineageSourceValue(rawValue),
			transforms: ["trim"],
			decidedBy: column.decidedBy,
			confidence: column.confidence,
		});
		return column.confidence;
	}

	if (
		dispatchClinicalOrIdentityField({
			field,
			column,
			rawValue,
			toothNotation,
			values,
			apply,
		})
	) {
		return null;
	}

	switch (field) {
		case "patient.birthDate":
		case "inventoryItem.expirationDate":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeDateValue(rawValue, dateHint),
				column.decidedBy,
				column.confidence,
			);
			break;

		case "patient.createdAt":
		case "appointment.startsAt":
		case "appointment.endsAt":
		case "visit.date":
		case "payment.paidAt":
		case "toothState.recordedAt":
		case "invoice.issuedAt":
		case "document.signedAt":
		case "imagingStudy.capturedAt":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeDateTimeValue(rawValue, dateHint),
				column.decidedBy,
				column.confidence,
				formatNormalizedDateTime,
			);
			break;

		case "clinic.phone":
		case "patient.phone":
		case "patient.secondaryPhone":
		case "doctor.phone": {
			const parsedPhone = normalizePhoneValue(rawValue);
			apply(
				field,
				column.sourceColumn,
				rawValue,
				parsedPhone,
				column.decidedBy,
				column.confidence,
				(phone) => phone.e164,
			);
			if (parsedPhone.value?.extension) {
				const noteKey = entityKind === "doctor" ? "specialty" : "notes";
				const prevNote = values[noteKey];
				const existing = typeof prevNote === "string" ? `${prevNote}\n` : "";
				values[noteKey] =
					`${existing}Добавочный номер: ${parsedPhone.value.extension}`;
			}
			break;
		}

		case "patient.email":
		case "doctor.email":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeEmailValue(rawValue),
				column.decidedBy,
				column.confidence,
			);
			break;

		case "patient.fullName":
		case "doctor.fullName":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeNameValue(rawValue),
				column.decidedBy,
				column.confidence,
				(name) => name.fullName,
			);
			break;

		case "patient.gender":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeGenderValue(rawValue),
				column.decidedBy,
				column.confidence,
			);
			break;

		case "service.priceRub":
		case "payment.amountRub": {
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeMoneyRubles(rawValue),
				column.decidedBy,
				column.confidence,
			);
			const exact = normalizeMoneyValue(rawValue);
			if (exact.value !== null) {
				values[
					field === "payment.amountRub" ? "amountKopecks" : "priceKopecks"
				] = exact.value;
			}
			break;
		}

		case "service.durationMinutes":
		case "appointment.durationMinutes":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeMoneyRubles(rawValue),
				column.decidedBy,
				column.confidence,
				(minutes) => Math.max(5, Math.min(600, Math.round(minutes))),
			);
			break;

		case "patient.discountPercent":
		case "doctor.commissionPercent":
		case "invoice.discountPercent":
		case "treatmentPlan.quantity":
		case "invoice.quantity":
		case "inventoryItem.quantity":
		case "inventoryItem.minQty":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeMoneyRubles(rawValue),
				column.decidedBy,
				column.confidence,
			);
			break;

		case "appointment.toothNumber":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeToothCode(rawValue, toothNotation),
				column.decidedBy,
				column.confidence,
				(code) => {
					const num = Number.parseInt(code, 10);
					return Number.isFinite(num) ? num : code;
				},
			);
			break;

		case "doctor.isActive":
		case "service.isActive": {
			const normalized = rawValue.trim().toLowerCase();
			const boolVal =
				normalized === ""
					? null
					: !/^(0|false|no|нет|архив|archived|inactive|удален)$/i.test(
							normalized,
						);
			if (boolVal !== null) {
				apply(
					field,
					column.sourceColumn,
					rawValue,
					{
						value: boolVal,
						issue: null,
						transforms: ["boolean"],
						confidence: 0.95,
					},
					column.decidedBy,
					column.confidence,
				);
			}
			break;
		}

		case "appointment.status":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeEnumValue(rawValue, APPOINTMENT_STATUS_SYNONYMS, "planned"),
				column.decidedBy,
				column.confidence,
			);
			break;

		case "payment.method":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeEnumValue(rawValue, PAYMENT_METHOD_SYNONYMS, "other"),
				column.decidedBy,
				column.confidence,
			);
			break;

		case "patient.status":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeEnumValue(rawValue, PATIENT_STATUS_SYNONYMS, "active"),
				column.decidedBy,
				column.confidence,
			);
			break;

		case "familyGroup.balanceKopecks":
		case "service.priceKopecks":
		case "service.salaryPriceKopecks":
		case "treatmentPlan.totalPriceKopecks":
		case "treatmentPlan.priceKopecks":
		case "treatmentPlan.discountKopecks":
		case "invoice.totalPriceKopecks":
		case "invoice.unitPriceKopecks":
		case "invoice.itemTotalPriceKopecks":
		case "inventoryItem.costKopecks":
		case "inventoryItem.priceKopecks":
		case "payment.amountKopecks":
		case "patient.advanceBalanceKopecks":
		case "patient.debtBalanceKopecks":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeSignedMoneyKopecks(rawValue),
				column.decidedBy,
				column.confidence,
			);
			break;

		default:
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeText(rawValue),
				column.decidedBy,
				column.confidence,
			);
			break;
	}
	return null;
}
