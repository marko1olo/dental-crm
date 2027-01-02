/**
 * metadataParser.ts — Извлечение тегов DICOM, классификация модальности,
 * нормализация параметров исследования и учет дозовой нагрузки по СанПиН 2.6.4115-25.
 */

import crypto from "node:crypto";
import {
	calculateAnnualRadiationDose,
	type DentalRadiologyStudyType,
	formatDateKeyInTimeZone,
	type RadiationDoseSheetPayload,
	type RadiationExposureEntry,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withSavepoint, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import {
	classifyDicomModality,
	cleanDicomString,
	type DicomIngestMetadata,
	type IngestModalityKind,
	parseDicomIngestBuffer,
} from "../dicomIngestMetadataParser.js";
import { dicomIngestLogger } from "./dicomIngestLogger.js";
import type {
	ImagingStudyKindValue,
	ParsedSliceBufferItem,
} from "./types.js";

export {
	classifyDicomModality,
	cleanDicomString,
	parseDicomIngestBuffer,
};

/**
 * Преобразование внутренней классификации модальности в enum базы данных imaging_study_kind.
 */
export function mapModalityKindToStudyKind(modalityKind: IngestModalityKind): ImagingStudyKindValue {
	switch (modalityKind) {
		case "ct":
			return "cbct";
		case "intraoral":
			return "periapical";
		case "panoramic":
			return "opg";
		case "cephalometric":
			return "ceph";
		case "secondary_capture":
		case "other":
		default:
			return "other";
	}
}

/**
 * Преобразование модальности DICOM в тип исследования СанПиН 2.6.4115-25.
 */
export function mapDicomToSanpinStudyType(modalityKind: IngestModalityKind): DentalRadiologyStudyType {
	switch (modalityKind) {
		case "ct":
			return "cbct_full_maxillofacial_15x15";
		case "intraoral":
			return "intraoral_radiovisiography";
		case "panoramic":
			return "optg_digital_panoramic";
		case "cephalometric":
			return "trg_cephalometric_lateral";
		default:
			return "intraoral_radiovisiography";
	}
}

/**
 * Строгий парсер календарной даты YYYY-MM-DD с round-trip проверкой
 * (отклоняет перекаты вроде "2026-02-30" -> "2026-03-02").
 */
export function parseStrictIsoCalendarDate(rawYmd: string): Date | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawYmd.trim());
	if (!match) return null;
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	const day = Number.parseInt(match[3] ?? "", 10);
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	const dt = new Date(Date.UTC(year, month - 1, day));
	if (
		Number.isNaN(dt.getTime()) ||
		dt.getUTCFullYear() !== year ||
		dt.getUTCMonth() !== month - 1 ||
		dt.getUTCDate() !== day
	) {
		return null;
	}
	return dt;
}

function resolveZonedWallClockUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	second: number,
	timeZone: string,
): Date {
	const validTz = resolveValidIanaTimeZone(timeZone, DEFAULT_CLINIC_TIMEZONE);
	const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
	let candidateMs = targetAsUtcMs;
	for (let i = 0; i < 2; i += 1) {
		const parts = getClinicWallClockParts(new Date(candidateMs), validTz);
		const observedAsUtcMs = Date.UTC(
			parts.year,
			parts.month - 1,
			parts.day,
			parts.hour,
			parts.minute,
			parts.second,
		);
		const diffMs = targetAsUtcMs - observedAsUtcMs;
		if (diffMs === 0) break;
		candidateMs += diffMs;
	}
	return new Date(candidateMs);
}

/**
 * Вычисление даты и времени съемки из тегов StudyDate / StudyTime с учётом clinicTimezone
 * и строгой календарной проверкой (отклоняет "2026-02-30").
 */
export function parseStudyCapturedAtDate(
	metadata: DicomIngestMetadata,
	timeZone: string = DEFAULT_CLINIC_TIMEZONE,
): Date {
	if (!metadata.studyDate) {
		return new Date();
	}
	const trimmedDate = metadata.studyDate.trim();
	const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmedDate);
	const isoDate = compactMatch
		? `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`
		: trimmedDate;
	const strictDay = parseStrictIsoCalendarDate(isoDate);
	if (!strictDay) {
		return new Date();
	}
	let hour = 0;
	let minute = 0;
	let second = 0;
	if (metadata.studyTime) {
		const timeMatch = /^(\d{2}):?(\d{2})(?::?(\d{2}))?/.exec(metadata.studyTime.trim());
		if (timeMatch) {
			const h = Number.parseInt(timeMatch[1] ?? "0", 10);
			const m = Number.parseInt(timeMatch[2] ?? "0", 10);
			const s = Number.parseInt(timeMatch[3] ?? "0", 10);
			if (h >= 0 && h <= 23 && m >= 0 && m <= 59 && s >= 0 && s <= 59) {
				hour = h;
				minute = m;
				second = s;
			}
		}
	}
	return resolveZonedWallClockUtc(
		strictDay.getUTCFullYear(),
		strictDay.getUTCMonth() + 1,
		strictDay.getUTCDate(),
		hour,
		minute,
		second,
		timeZone,
	);
}

/**
 * Форматирование разрешения матрицы снимка (Columns x Rows).
 */
export function formatStudyDimensions(metadata: DicomIngestMetadata): string | null {
	return metadata.rows && metadata.columns ? `${metadata.columns}x${metadata.rows}` : null;
}

/**
 * Форматирование шага вокселя / толщины среза.
 */
export function formatStudyVoxelSpacing(metadata: DicomIngestMetadata): string | null {
	if (metadata.pixelSpacing) {
		return `${metadata.pixelSpacing[0]}x${metadata.pixelSpacing[1]}`;
	}
	if (metadata.sliceThickness) {
		return `${metadata.sliceThickness}mm`;
	}
	return null;
}

/**
 * Формирование технического описания экспозиции и дозы для серии.
 */
export function formatTechnicalDoseNote(metadata: DicomIngestMetadata): string {
	return metadata.kvp
		? `${metadata.suggestedStudyTitle} (${metadata.kvp} кВ, ${metadata.ma ?? 7} мА${metadata.doseAreaProductDap ? `, DAP: ${metadata.doseAreaProductDap}` : ""})`
		: metadata.suggestedStudyTitle;
}

/**
 * Санитизация DICOM UID для безопасного использования в путях файловой системы.
 */
export function sanitizeDicomUidForPath(uid: string): string {
	return uid.replace(/[^a-zA-Z0-9.-]/g, "_");
}

/**
 * Пакетный разбор буферов срезов с дедупликацией по SOPInstanceUID в оперативной памяти.
 */
export function parseUniqueDicomSlices(buffers: Buffer[]): Map<string, ParsedSliceBufferItem> {
	const uniqueInstancesMap = new Map<string, ParsedSliceBufferItem>();

	for (const buf of buffers) {
		try {
			const meta = parseDicomIngestBuffer(buf);
			// Мандат 8bi: срез без SOPInstanceUID не участвует в дедупликации и не получает синтетического ключа
			if (!meta.sopInstanceUid) {
				dicomIngestLogger.warn("Пропуск DICOM-буфера без SOPInstanceUID (требуется ручная привязка)");
				continue;
			}
			if (!uniqueInstancesMap.has(meta.sopInstanceUid)) {
				uniqueInstancesMap.set(meta.sopInstanceUid, { buffer: buf, metadata: meta });
			}
		} catch (err) {
			dicomIngestLogger.warn("Пропуск поврежденного DICOM-буфера в пакете", err);
		}
	}

	return uniqueInstancesMap;
}

export type SanpinDoseMetadataInput = Partial<DicomIngestMetadata> & Pick<DicomIngestMetadata, "studyInstanceUid" | "sopInstanceUid" | "modalityKind">;

/**
 * Регистрация дозовой нагрузки исследования в официальном листе радиационного контроля (СанПиН 2.6.4115-25)
 */
export async function recordSanpinRadiationDose(
	organizationId: string,
	patientId: string,
	metadata: SanpinDoseMetadataInput,
	doctorId?: string | null,
	executor?: TenantDb | undefined,
): Promise<void> {
	if (!patientId || !organizationId) return;

	const runDose = async (tx: TenantDb): Promise<void> => {
		const [patient] = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
				administrativeProfile: schema.patients.administrativeProfile,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, patientId),
				),
			)
			.limit(1);

		if (!patient) return;

		const [orgRow] = await tx
			.select({ name: schema.organizations.name })
			.from(schema.organizations)
			.where(eq(schema.organizations.id, organizationId))
			.limit(1);
		const clinicLegalName = orgRow?.name?.trim() || "";

		let resolvedDoctorName = "";
		if (doctorId) {
			const [docRow] = await tx
				.select({ fullName: schema.users.fullName })
				.from(schema.users)
				.where(
					and(
						eq(schema.users.organizationId, organizationId),
						eq(schema.users.id, doctorId),
					),
				)
				.limit(1);
			resolvedDoctorName = docRow?.fullName?.trim() || "";
		}
		const safeDoctorLabel = resolvedDoctorName;

		const now = new Date();
		const resolvedClinicTz = resolveValidIanaTimeZone(
			await clinicTimeZone(organizationId, tx),
			DEFAULT_CLINIC_TIMEZONE,
		);
		const currentClinicYear = getClinicWallClockParts(now, resolvedClinicTz).year;
		const parsedStudyYear = metadata.studyDate
			? Number.parseInt(metadata.studyDate.slice(0, 4), 10)
			: Number.NaN;
		const reportingYear =
			Number.isFinite(parsedStudyYear) && parsedStudyYear > 1900
				? parsedStudyYear
				: currentClinicYear;

		const adminProfile: Record<string, unknown> = isPlainRecord(patient.administrativeProfile)
			? { ...patient.administrativeProfile }
			: {};
		const cardNum =
			(typeof adminProfile.chartNumber === "string" && adminProfile.chartNumber.trim()) ||
			(typeof adminProfile.medicalCardNumber === "string" && adminProfile.medicalCardNumber.trim()) ||
			(typeof adminProfile.vatechPatId === "string" && adminProfile.vatechPatId.trim()) ||
			metadata.patientChartNumber ||
			"—";

		const gender = adminProfile.gender === "female" ? "female" : "male";

		// 2. Ищем существующий лист дозовых нагрузок за текущий отчетный год
		const existingDocs = await tx
			.select()
			.from(schema.generatedDocuments)
			.where(
				and(
					eq(schema.generatedDocuments.organizationId, organizationId),
					eq(schema.generatedDocuments.patientId, patientId),
					eq(schema.generatedDocuments.kind, "radiation_dose_sheet"),
				),
			);

		const targetDoc = existingDocs.find((d) => d.taxYear === reportingYear);

		const studyType = mapDicomToSanpinStudyType(metadata.modalityKind);
		let anatomicalArea = "Челюстно-лицевая область и ВНЧС (КЛКТ)";
		if (metadata.modalityKind === "intraoral") {
			anatomicalArea = "Прицельная радиовизиография зуба";
		} else if (metadata.modalityKind === "panoramic") {
			anatomicalArea = "Зубочелюстная система (ОПТГ)";
		} else if (metadata.modalityKind === "cephalometric") {
			anatomicalArea = "Череп в боковой проекции (ТРГ)";
		}

		const effectiveDoseMsv = metadata.estimatedEffectiveDoseMsv ?? 0.055;
		const effectiveDoseMicrosieverts = Number((effectiveDoseMsv * 1000).toFixed(1));

		const newEntry: RadiationExposureEntry = {
			id: crypto.randomUUID(),
			studyDate: metadata.studyDate ?? todayDateKeyInTimeZone(resolvedClinicTz, now),
			studyType,
			anatomicalArea,
			apparatusModel: metadata.manufacturerModelName || metadata.manufacturer || "Дентальный цифровой аппарат",
			tubeVoltageKv: metadata.kvp ?? 85,
			tubeCurrentMa: metadata.ma ?? 7,
			exposureTimeSeconds: metadata.exposureTimeMs ? Number((metadata.exposureTimeMs / 1000).toFixed(3)) : 0.12,
			effectiveDoseMsv,
			effectiveDoseMicrosieverts,
			radiologistFullName: safeDoctorLabel,
			notes: `Исследование DICOM UID: ${metadata.studyInstanceUid}${metadata.doseAreaProductDap ? `, DAP: ${metadata.doseAreaProductDap}` : ""}`,
		};

		if (targetDoc && targetDoc.payloadJson) {
			let currentPayload: Record<string, unknown> = {};
			try {
				const parsedPayload: unknown = JSON.parse(targetDoc.payloadJson);
				currentPayload = isPlainRecord(parsedPayload) ? parsedPayload : {};
			} catch (parseErr: unknown) {
				dicomIngestLogger.warn("Некорректный JSON в журнале лучевой нагрузки, сброс к пустому объекту", parseErr);
				currentPayload = {};
			}

			const rawEntries = Array.isArray(currentPayload.exposureEntries)
				? currentPayload.exposureEntries
				: [];
			const currentEntries = rawEntries.filter(
				(entry): entry is RadiationExposureEntry =>
					isPlainRecord(entry) &&
					typeof entry.id === "string" &&
					typeof entry.studyDate === "string",
			);

			// Защита от дубликатов по точному токену studyInstanceUid в примечании
			const uidToken = metadata.studyInstanceUid;
			const isAlreadyLogged =
				uidToken != null &&
				currentEntries.some((e) => {
					if (typeof e.notes !== "string") return false;
					const match = e.notes.match(/DICOM UID:\s*([^\s,]+)/);
					return match?.[1] === uidToken;
				});

			if (!isAlreadyLogged) {
				const updatedEntries = [...currentEntries, newEntry];
				const annualSummary = calculateAnnualRadiationDose(updatedEntries, reportingYear);

				const updatedPayload: RadiationDoseSheetPayload = {
					formNumber: "Лист дозовых нагрузок",
					clinicLegalName: typeof currentPayload.clinicLegalName === "string" ? currentPayload.clinicLegalName : clinicLegalName,
					clinicAddress: typeof currentPayload.clinicAddress === "string" ? currentPayload.clinicAddress : undefined,
					clinicOgrn: typeof currentPayload.clinicOgrn === "string" ? currentPayload.clinicOgrn : undefined,
					clinicLicenseNumber: typeof currentPayload.clinicLicenseNumber === "string" ? currentPayload.clinicLicenseNumber : undefined,
					patientFullName: patient.fullName,
					patientBirthDate: patient.birthDate || "Не указана",
					patientSex: gender,
					medicalCardNumber: cardNum,
					reportingYear,
					exposureEntries: updatedEntries,
					annualSummary,
					responsibleOfficerFullName:
						typeof currentPayload.responsibleOfficerFullName === "string" &&
						currentPayload.responsibleOfficerFullName.trim().length > 0
							? currentPayload.responsibleOfficerFullName
							: safeDoctorLabel,
				};

				await tx
					.update(schema.generatedDocuments)
					.set({
						payloadJson: JSON.stringify(updatedPayload),
						totalAmountKopecks: 0n,
						taxYear: reportingYear,
					})
					.where(
						and(
							eq(schema.generatedDocuments.organizationId, organizationId),
							eq(schema.generatedDocuments.id, targetDoc.id),
						),
					);
			}
		} else {
			// Создаем новый документ журнала доз
			const initialEntries = [newEntry];
			const annualSummary = calculateAnnualRadiationDose(initialEntries, reportingYear);

			const newPayload: RadiationDoseSheetPayload = {
				formNumber: "Лист дозовых нагрузок",
				clinicLegalName,
				patientFullName: patient.fullName,
				patientBirthDate: patient.birthDate || "Не указана",
				patientSex: gender,
				medicalCardNumber: cardNum,
				reportingYear,
				exposureEntries: initialEntries,
				annualSummary,
				responsibleOfficerFullName: safeDoctorLabel,
			};

			await tx.insert(schema.generatedDocuments).values({
				organizationId,
				patientId,
				visitId: null,
				kind: "radiation_dose_sheet",
				status: "draft",
				title: `Лист учета дозовых нагрузок (${reportingYear} г.) — ${patient.fullName}`,
				taxYear: reportingYear,
				totalAmountKopecks: 0n,
				payloadJson: JSON.stringify(newPayload),
			});
		}
	};

	try {
		if (executor) {
			await withSavepoint(executor, runDose);
		} else {
			await withTenantWriteCtx(organizationId, runDose);
		}
	} catch (err) {
		// Ошибка логирования дозы не блокирует сохранение снимка
		dicomIngestLogger.error("Ошибка сохранения записи в журнал лучевой нагрузки", err);
	}
}

/**
 * Регистрация дозовой нагрузки исследования по его параметрам (для ручных снимков, RVG и автопривязки)
 */
export async function recordStudySanpinDose(
	organizationId: string,
	patientId: string,
	study: {
		id: string;
		kind: string;
		title: string;
		toothCode?: string | null | undefined;
		capturedAt?: string | Date | null | undefined;
		dicomStudyUid?: string | null | undefined;
	},
	doctorId?: string | null,
	executor?: TenantDb | undefined,
): Promise<void> {
	if (!patientId || !organizationId) return;

	let modalityKind: IngestModalityKind = "intraoral";
	let estimatedEffectiveDoseMsv = 0.002;

	switch (study.kind) {
		case "cbct":
			modalityKind = "ct";
			estimatedEffectiveDoseMsv = 0.055;
			break;
		case "opg":
			modalityKind = "panoramic";
			estimatedEffectiveDoseMsv = 0.015;
			break;
		case "ceph":
			modalityKind = "cephalometric";
			estimatedEffectiveDoseMsv = 0.010;
			break;
		case "bitewing":
			modalityKind = "intraoral";
			estimatedEffectiveDoseMsv = 0.003;
			break;
		case "photo":
			return; // Фотографические снимки не создают ионизирующей лучевой нагрузки
		case "periapical":
		default:
			modalityKind = "intraoral";
			estimatedEffectiveDoseMsv = 0.002;
			break;
	}

	const resolvedClinicTz = resolveValidIanaTimeZone(
		await clinicTimeZone(organizationId, executor),
		DEFAULT_CLINIC_TIMEZONE,
	);
	const dateStr = study.capturedAt
		? typeof study.capturedAt === "string"
			? /^\d{4}-\d{2}-\d{2}$/.test(study.capturedAt.trim())
				? study.capturedAt.trim()
				: formatDateKeyInTimeZone(study.capturedAt, resolvedClinicTz)
			: formatDateKeyInTimeZone(study.capturedAt, resolvedClinicTz)
		: todayDateKeyInTimeZone(resolvedClinicTz);

	const metadata: SanpinDoseMetadataInput = {
		studyInstanceUid: study.dicomStudyUid || `study-${study.id}`,
		sopInstanceUid: `sop-${study.id}`,
		studyDate: dateStr,
		modalityKind,
		suggestedStudyTitle: study.title || (study.toothCode ? `Снимок зуба ${study.toothCode}` : "Рентгеновский снимок"),
		estimatedEffectiveDoseMsv,
	};

	await recordSanpinRadiationDose(organizationId, patientId, metadata, doctorId, executor);
}

/**
 * Removes radiation exposure entries matching any of `studyUidTokens` from a patient's
 * radiation_dose_sheet documents inside the caller's TX (used when rebinding a study A -> B
 * so patient A never retains a phantom dose record).
 */
export async function removeStudySanpinDoseInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	studyUidTokens: readonly (string | null | undefined)[],
): Promise<number> {
	const uidSet = new Set(
		studyUidTokens
			.map((token) => (typeof token === "string" ? token.trim() : ""))
			.filter((token) => token.length > 0),
	);
	if (!organizationId || !patientId || uidSet.size === 0) {
		return 0;
	}

	const doseDocs = await tx
		.select({
			id: schema.generatedDocuments.id,
			taxYear: schema.generatedDocuments.taxYear,
			payloadJson: schema.generatedDocuments.payloadJson,
		})
		.from(schema.generatedDocuments)
		.where(
			and(
				eq(schema.generatedDocuments.organizationId, organizationId),
				eq(schema.generatedDocuments.patientId, patientId),
				eq(schema.generatedDocuments.kind, "radiation_dose_sheet"),
			),
		)
		.orderBy(asc(schema.generatedDocuments.id))
		.for("update");

	let removedCount = 0;
	const fallbackYear = getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year;

	for (const doc of doseDocs) {
		if (!doc.payloadJson) continue;
		let currentPayload: Record<string, unknown>;
		try {
			const parsed: unknown = JSON.parse(doc.payloadJson);
			if (!isPlainRecord(parsed)) continue;
			currentPayload = parsed;
		} catch (parseErr: unknown) {
			dicomIngestLogger.warn("Некорректный JSON в журнале лучевой нагрузки при перепривязке снимка", parseErr);
			continue;
		}

		const rawEntries = Array.isArray(currentPayload.exposureEntries)
			? currentPayload.exposureEntries
			: [];
		const currentEntries = rawEntries.filter(
			(entry): entry is RadiationExposureEntry =>
				isPlainRecord(entry) &&
				typeof entry.id === "string" &&
				typeof entry.studyDate === "string",
		);
		const remainingEntries = currentEntries.filter((entry) => {
			if (typeof entry.notes !== "string") return true;
			const match = entry.notes.match(/DICOM UID:\s*([^\s,]+)/);
			const token = match?.[1];
			if (token && uidSet.has(token)) {
				removedCount += 1;
				return false;
			}
			return true;
		});

		if (remainingEntries.length === currentEntries.length) continue;

		const reportingYear =
			typeof doc.taxYear === "number" && doc.taxYear > 1900 ? doc.taxYear : fallbackYear;
		const annualSummary = calculateAnnualRadiationDose(remainingEntries, reportingYear);
		const updatedPayload: Record<string, unknown> = {
			...currentPayload,
			exposureEntries: remainingEntries,
			annualSummary,
		};

		await tx
			.update(schema.generatedDocuments)
			.set({
				payloadJson: JSON.stringify(updatedPayload),
				totalAmountKopecks: 0n,
			})
			.where(
				and(
					eq(schema.generatedDocuments.organizationId, organizationId),
					eq(schema.generatedDocuments.id, doc.id),
				),
			);
	}

	return removedCount;
}

