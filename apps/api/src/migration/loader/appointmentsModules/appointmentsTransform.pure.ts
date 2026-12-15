import type { visitDiaries } from "../../../db/schema.js";
import { dateOnlyPart, storedDateTimeToUtc } from "../../valueNormalize.js";
import {
	APPOINTMENT_DEFAULT_MINUTES,
	DEFAULT_APPOINTMENT_MINUTES,
	PAYMENT_DEFAULT_MINUTES,
} from "../constants.js";
import { transferredMoment } from "../timezonePolicy.js";
import type { LoadOutcome, StagedRow } from "../types.js";
import {
	readInt,
	readNumber,
	readString,
	recordRowIssue,
} from "../valueAccessors.js";
import type {
	AppointmentLookupResolver,
	AppointmentStatus,
	PreparedAppointment,
	PreparedRowsBatch,
	PreparedVisit,
	VisitLookupResolver,
} from "./appointmentsTypes.js";

const DIRECT_APPOINTMENT_STATUS_MAP: ReadonlyMap<string, AppointmentStatus> =
	new Map<string, AppointmentStatus>([
		["planned", "planned"],
		["confirmed", "confirmed"],
		["arrived", "arrived"],
		["in_treatment", "in_treatment"],
		["completed", "completed"],
		["cancelled", "cancelled"],
		["no_show", "no_show"],
	]);

/** Нормализует строковый статус записи расписания к каноническому enum DENTE. */
export function normalizeAppointmentStatus(
	raw: string | null,
): AppointmentStatus {
	if (!raw) return "planned";
	const lower = raw.trim().toLowerCase();
	const direct = DIRECT_APPOINTMENT_STATUS_MAP.get(lower);
	if (direct) return direct;
	if (/заверш|выполн|состоял|проведен|done|finish/.test(lower)) {
		return "completed";
	}
	if (/отмен|cancel/.test(lower)) return "cancelled";
	if (/неяв|no.?show|не приш/.test(lower)) return "no_show";
	if (/подтверд|confirm/.test(lower)) return "confirmed";
	if (/приш|ожид|arriv/.test(lower)) return "arrived";
	if (/прием|кресл|лечен|treat/.test(lower)) return "in_treatment";
	return "planned";
}

/** Вычисляет устойчивый ключ внешней сущности строки для `migration_entity_links`. */
export function linkKeyOf(row: StagedRow): string {
	const ext = readString(row.transformed.values, "externalId");
	if (ext) return `id:${ext}`;
	if (row.naturalKey?.trim()) return row.naturalKey.trim();
	return `row:${row.sourceTable}:${row.sourceRowNumber}`;
}

/** Валидирует и подготавливает пакет строк расписания до открытия PG-транзакции. */
export function prepareAppointmentsRows(params: {
	rows: readonly StagedRow[];
	resolver: AppointmentLookupResolver;
	timeZone: string;
	nowMs: number;
	outcome: LoadOutcome;
}): PreparedRowsBatch<PreparedAppointment> {
	const { rows, resolver, timeZone, nowMs, outcome } = params;
	const loadable = rows.filter(
		(row) => !row.issues.some((issue) => issue.blocking),
	);

	const prepared: PreparedAppointment[] = [];
	const unlinkedQuarantineIds: string[] = [];

	for (const row of loadable) {
		const v = row.transformed.values;
		const patientRef = readString(v, "patientRef");
		const patientMatch = resolver.resolvePatient({
			ref: patientRef,
			phone: readString(v, "patientPhone"),
			fullName: readString(v, "patientFullName"),
			birthDate: readString(v, "patientBirthDate"),
		});
		if (!patientMatch) {
			recordRowIssue(outcome, row, {
				reason: "broken_reference",
				blocking: true,
				fieldPath: "patientRef",
				message: patientRef
					? `Пациент с идентификатором «${patientRef}» не найден среди перенесённых. Запись расписания без пациента не создаётся.`
					: "В строке нет ссылки на пациента.",
				suggestedFix:
					"Перенесите сначала таблицу пациентов, затем повторите загрузку расписания.",
			});
			unlinkedQuarantineIds.push(row.stagingId);
			continue;
		}

		const startsAtRaw = readString(v, "startsAt");
		const startsAt = startsAtRaw
			? storedDateTimeToUtc(startsAtRaw, timeZone, APPOINTMENT_DEFAULT_MINUTES)
			: null;
		if (!startsAt) {
			recordRowIssue(outcome, row, {
				reason: "unparsable_value",
				blocking: true,
				fieldPath: "startsAt",
				message: `Строка ${row.sourceRowNumber} (расписание): некорректное или пустое время начала приёма.`,
				suggestedFix: "Укажите дату и время начала приёма.",
			});
			unlinkedQuarantineIds.push(row.stagingId);
			continue;
		}

		const duration =
			readNumber(v, "durationMinutes") ?? DEFAULT_APPOINTMENT_MINUTES;
		const endsAtRaw = readString(v, "endsAt");
		let endsAt = endsAtRaw
			? storedDateTimeToUtc(endsAtRaw, timeZone, APPOINTMENT_DEFAULT_MINUTES)
			: null;
		if (!endsAt || endsAt <= startsAt) {
			endsAt = new Date(startsAt.getTime() + duration * 60_000);
		}

		const doctorMatch = resolver.resolveDoctor({
			ref: readString(v, "doctorRef", "doctorExternalId"),
			fullName: readString(v, "doctorName"),
		});
		const clinicId = resolver.resolveClinicId(readString(v, "clinicRef"));
		const chairId = resolver.resolveChairId(
			readString(v, "chairName"),
			clinicId,
		);
		const status = normalizeAppointmentStatus(readString(v, "status"));
		const toothNumber = readInt(v, "toothNumber");
		const diagnosisMkb10 = readString(v, "icd10Code");
		const isHistorical =
			endsAt.getTime() < nowMs ||
			status === "completed" ||
			status === "cancelled" ||
			status === "no_show";

		prepared.push({
			row,
			sourceEntityId: linkKeyOf(row),
			patientId: patientMatch.id,
			doctorUserId: doctorMatch?.id ?? null,
			chairId,
			status,
			startsAt,
			endsAt,
			reason: readString(v, "reason"),
			comment: readString(v, "comment"),
			toothNumber:
				toothNumber !== null && toothNumber >= 11 && toothNumber <= 85
					? toothNumber
					: null,
			diagnosisMkb10,
			isHistorical,
		});
	}

	return { prepared, unlinkedQuarantineIds };
}

/** Валидирует и подготавливает пакет строк визитов до открытия PG-транзакции. */
export function prepareVisitsRows(params: {
	rows: readonly StagedRow[];
	resolver: VisitLookupResolver;
	timeZone: string;
	sourceName: string;
	outcome: LoadOutcome;
}): PreparedRowsBatch<PreparedVisit> {
	const { rows, resolver, timeZone, sourceName, outcome } = params;
	const loadable = rows.filter(
		(row) => !row.issues.some((issue) => issue.blocking),
	);

	const prepared: PreparedVisit[] = [];
	const unlinkedQuarantineIds: string[] = [];

	for (const row of loadable) {
		const v = row.transformed.values;
		const patientRef = readString(v, "patientRef");
		const patientMatch = resolver.resolvePatient({
			ref: patientRef,
			phone: readString(v, "patientPhone"),
			fullName: readString(v, "patientFullName"),
			birthDate: readString(v, "patientBirthDate"),
		});
		if (!patientMatch) {
			recordRowIssue(outcome, row, {
				reason: "broken_reference",
				blocking: true,
				fieldPath: "patientRef",
				message: patientRef
					? `Приём ссылается на пациента «${patientRef}», которого нет среди перенесённых.`
					: "В строке приёма нет ссылки на пациента.",
				suggestedFix:
					"Перенесите таблицу пациентов, затем повторите загрузку приёмов.",
			});
			unlinkedQuarantineIds.push(row.stagingId);
			continue;
		}

		const dateRaw = readString(v, "date");
		const parsedDate = dateRaw
			? storedDateTimeToUtc(dateRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
			: null;
		const moment = transferredMoment(parsedDate);
		const signedAt = moment.known ? moment.at : null;

		const appointmentId = resolver.resolveAppointmentId({
			ref: readString(v, "appointmentRef"),
			patientId: patientMatch.id,
			startsAt: parsedDate,
		});
		const doctorMatch = resolver.resolveDoctor({
			ref: readString(v, "doctorRef", "doctorExternalId"),
			fullName: readString(v, "doctorName"),
		});

		const doctorSummary = [
			readString(v, "doctorSummary") ?? "",
			`Перенесено из «${sourceName}»${
				dateRaw ? `, дата приёма ${dateOnlyPart(dateRaw)}` : ""
			}.`,
		]
			.filter(Boolean)
			.join("\n");

		prepared.push({
			row,
			sourceEntityId: linkKeyOf(row),
			patientId: patientMatch.id,
			patientName:
				readString(v, "patientFullName") ?? patientRef ?? "Пациент",
			appointmentId,
			doctorId: doctorMatch?.id ?? null,
			complaint: readString(v, "complaint"),
			anamnesis: readString(v, "anamnesis"),
			objectiveStatus: readString(v, "objectiveStatus"),
			diagnosis: readString(v, "diagnosis"),
			icd10Code: readString(v, "icd10Code"),
			toothCode: readString(v, "toothCode"),
			treatmentPlanText: readString(v, "treatmentPlan"),
			doctorSummary,
			signedAt,
		});
	}

	return { prepared, unlinkedQuarantineIds };
}

/** Собирает строку закрытого дневника `visit_diaries` (`isLocked: true`) для перенесённого визита. */
export function buildVisitDiaryInsert(
	organizationId: string,
	visitId: string,
	item: PreparedVisit,
): typeof visitDiaries.$inferInsert {
	return {
		organizationId,
		visitId,
		patientId: item.patientId,
		doctorId: item.doctorId,
		authorId: item.doctorId,
		complaint: item.complaint,
		anamnesis: item.anamnesis,
		statusLocalis: item.objectiveStatus,
		diagnosisIcd10: item.icd10Code,
		diagnosisTooth: item.toothCode,
		treatmentDescription: item.treatmentPlanText,
		content: [
			item.complaint ? `Жалобы: ${item.complaint}` : "",
			item.anamnesis ? `Анамнез: ${item.anamnesis}` : "",
			item.objectiveStatus ? `Объективно: ${item.objectiveStatus}` : "",
			item.diagnosis ? `Диагноз: ${item.diagnosis}` : "",
			item.treatmentPlanText ? `Лечение: ${item.treatmentPlanText}` : "",
			item.doctorSummary,
		]
			.filter(Boolean)
			.join("\n"),
		isLocked: true,
		lockedAt: item.signedAt ?? new Date(),
	};
}
