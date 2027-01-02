/**
 * dicomPatientAutoBinder.ts — Единый SSOT автопривязки и регистрации DICOM-исследований к пациентам в PostgreSQL 18
 * (поиск по UUID/номеру карты/ФИО, авто-создание карты, регистрация study/series и зеркалирование в xray_scans).
 */

import {
	isValidUuid,
	type DicomAutoBindPolicy,
	type ImagingFilenameHints,
} from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { resolveCanonicalPatientInTx } from "../../db/imaging/imagingStudyBinding.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import {
	evaluateBirthDateScore,
	FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE,
} from "../../routes/imaging/fioBinding/fioMatcher.js";
import { matchPatientForDicom } from "../../routes/imaging/patientFioBindingEngine.js";
import { resolveClinicTimeZone } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	reactivateUnmatchedImagingTaskInTx,
	resolveUnmatchedImagingTaskInTx,
} from "../tasks/actionTaskMaterializer.js";
import { classifyDicomModality } from "./dicomIngestMetadataParser.js";
import {
	formatStudyDimensions,
	formatStudyVoxelSpacing,
	formatTechnicalDoseNote,
	parseStudyCapturedAtDate,
} from "./ingest/metadataParser.js";
import type {
	DicomIngestMetadata,
	DicomIngestMetadataWithRequiredUids,
	ImagingSourceKindValue,
	ImagingStudyKindValue,
} from "./ingest/types.js";

function isStrictPgUuid(value: string): boolean {
	return value.trim() === value && isValidUuid(value);
}

export interface PatientBindingResult {
	patientId: string | null;
	patientFullName: string | null;
	isNewPatientCreated: boolean;
	bindingStatus: "auto_bound" | "manual_bound" | "pending_review" | "unassigned";
	bindingConfidence: number;
	matchMethod: string;
	matchDetails: string;
}

export interface PatientResolutionInput {
	patientFullName: string | null;
	patientChartNumber: string | null;
	patientBirthDate: string | null;
	patientSex?: "male" | "female" | null | undefined;
	/** MANDATE §4: по умолчанию false — фоновый инжест НЕ создает пациентов-дублей. */
	autoCreateDraftIfNotFound?: boolean | undefined;
	/** Политика автопривязки маршрута DICOM AE (patient_id_only | patient_id_then_name_dob | unassigned_inbox). */
	autoBindPolicy?: DicomAutoBindPolicy | undefined;
	/** Необязательные подсказки из имени файла / архива / папки (extractImagingFilenameHints). */
	filenameHints?: ImagingFilenameHints | null | undefined;
	/** Активное кресло датчика (chair_id) для привязки при шаблонном/пустом имени. */
	activeChairId?: string | null | undefined;
	/** Время съёмки для окна активного визита в кресле. */
	capturedAt?: Date | undefined;
}

export interface EnsureStudyRecordParams {
	organizationId: string;
	visitId: string | null;
	doctorId: string | null;
	sourceKind: ImagingSourceKindValue;
	sourceName: string;
	toothCode: string | null;
	region: string | null;
	studyKind: ImagingStudyKindValue;
	storagePath: string;
	initialSliceCount: number;
	initialFileSizeBytes: number;
	metadata: DicomIngestMetadataWithRequiredUids;
	patientBinding: PatientBindingResult;
}

/**
 * Резолвинг или авто-создание пациента для входящего DICOM-исследования.
 */
export async function resolveOrAutoCreatePatientForDicom(
	organizationId: string,
	input: PatientResolutionInput,
	targetDb?: TenantDb | undefined,
): Promise<PatientBindingResult> {
	const {
		patientFullName,
		patientChartNumber,
		patientBirthDate,
		patientSex,
		autoCreateDraftIfNotFound = false,
		autoBindPolicy = "patient_id_then_name_dob",
		filenameHints,
		activeChairId,
		capturedAt,
	} = input;

	const runResolve = async (tx: TenantDb): Promise<PatientBindingResult> => {
		// 0. Политика маршрута "unassigned_inbox": без автопривязки и без авто-создания, сразу в очередь разбора
		if (autoBindPolicy === "unassigned_inbox") {
			return {
				patientId: null,
				patientFullName: null,
				isNewPatientCreated: false,
				bindingStatus: "unassigned",
				bindingConfidence: 0,
				matchMethod: "unassigned_policy",
				matchDetails:
					"Маршрут аппарата настроен на очередь неразобранных снимков (unassigned_inbox).",
			};
		}

		const effectiveDicomBirthDate =
			patientBirthDate?.trim() || filenameHints?.birthDate?.trim() || null;

		// 1. Поиск по прямому номеру карты / UUID / подсказке из имени файла
		const effectiveChartNumber =
			patientChartNumber?.trim() ||
			filenameHints?.uuid?.trim() ||
			filenameHints?.chartNumber?.trim() ||
			"";
		if (effectiveChartNumber.length > 0) {
			const rawChart = effectiveChartNumber;

			// Если это валидный UUID нашего CRM
			if (isStrictPgUuid(rawChart)) {
				const [directUuidMatch] = await tx
					.select({
						id: schema.patients.id,
						fullName: schema.patients.fullName,
						birthDate: schema.patients.birthDate,
						mergedIntoPatientId: schema.patients.mergedIntoPatientId,
					})
					.from(schema.patients)
					.where(
						and(
							eq(schema.patients.organizationId, organizationId),
							eq(schema.patients.id, rawChart),
						),
					)
					.limit(1);

				if (directUuidMatch) {
					const canonical = await resolveCanonicalPatientInTx(tx, organizationId, directUuidMatch.id);
					const effectiveId = canonical?.id ?? directUuidMatch.id;
					const effectiveName = canonical?.fullName ?? directUuidMatch.fullName;
					const birthDateEval = evaluateBirthDateScore(
						effectiveDicomBirthDate,
						directUuidMatch.birthDate,
					);
					if (birthDateEval.conflict) {
						return {
							patientId: effectiveId,
							patientFullName: effectiveName,
							isNewPatientCreated: false,
							bindingStatus: "pending_review",
							bindingConfidence: FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE,
							matchMethod: "uuid_birth_year_conflict_pending_review",
							matchDetails: `UUID карты совпал с ${effectiveName}, но обнаружен конфликт даты рождения. ${birthDateEval.explanation}. Требуется ручная проверка.`,
						};
					}
					return {
						patientId: effectiveId,
						patientFullName: effectiveName,
						isNewPatientCreated: false,
						bindingStatus: "auto_bound",
						bindingConfidence: 100,
						matchMethod: "exact_uuid_match",
						matchDetails: `Прямое совпадение по UUID пациента: ${effectiveName}`,
					};
				}
			}

			// Поиск по administrativeProfile->chartNumber, vatechPatId или medicalCardNumber (детект дублей)
			const chartMatches = await tx
				.select({
					id: schema.patients.id,
					fullName: schema.patients.fullName,
					birthDate: schema.patients.birthDate,
					mergedIntoPatientId: schema.patients.mergedIntoPatientId,
				})
				.from(schema.patients)
				.where(
					and(
						eq(schema.patients.organizationId, organizationId),
						sql`(${schema.patients.administrativeProfile}->>'chartNumber' = ${rawChart} 
							OR ${schema.patients.administrativeProfile}->>'vatechPatId' = ${rawChart}
							OR ${schema.patients.administrativeProfile}->>'medicalCardNumber' = ${rawChart})`,
					),
				)
				.limit(2);

			if (chartMatches.length > 1) {
				return {
					patientId: null,
					patientFullName: null,
					isNewPatientCreated: false,
					bindingStatus: "pending_review",
					bindingConfidence: 70,
					matchMethod: "ambiguous_chart_number_match",
					matchDetails: `Найдено несколько пациентов с номером карты/ID аппарата (${rawChart}). Требуется ручная привязка.`,
				};
			}

			const chartMatch = chartMatches[0];
			if (chartMatch) {
				const canonical = await resolveCanonicalPatientInTx(tx, organizationId, chartMatch.id);
				const effectiveId = canonical?.id ?? chartMatch.id;
				const effectiveName = canonical?.fullName ?? chartMatch.fullName;
				const birthDateEval = evaluateBirthDateScore(
					effectiveDicomBirthDate,
					chartMatch.birthDate,
				);
				if (birthDateEval.conflict) {
					return {
						patientId: effectiveId,
						patientFullName: effectiveName,
						isNewPatientCreated: false,
						bindingStatus: "pending_review",
						bindingConfidence: FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE,
						matchMethod: "chart_number_birth_year_conflict_pending_review",
						matchDetails: `Номер карты/ID аппарата (${rawChart}) совпал с ${effectiveName}, но обнаружен конфликт даты рождения. ${birthDateEval.explanation}. Требуется ручная проверка.`,
					};
				}
				return {
					patientId: effectiveId,
					patientFullName: effectiveName,
					isNewPatientCreated: false,
					bindingStatus: "auto_bound",
					bindingConfidence: 100,
					matchMethod: "exact_chart_number_match",
					matchDetails: `Точное совпадение по номеру карты/ID аппарата (${rawChart}): ${effectiveName}`,
				};
			}
		}

		// 2. Интеллектуальный поиск по ФИО, подсказкам имени файла, телефону, ДР и активному креслу
		const hasLookupSignal = Boolean(
			(patientFullName && patientFullName.trim().length > 0) ||
				filenameHints?.parsedFullName ||
				filenameHints?.phoneLast10 ||
				filenameHints?.birthDate ||
				(activeChairId && isStrictPgUuid(activeChairId)),
		);
		if (autoBindPolicy !== "patient_id_only" && hasLookupSignal) {
			const autoBindRes = await matchPatientForDicom(
				organizationId,
				{
					dicomPatientName: patientFullName,
					dicomPatientId: patientChartNumber,
					dicomBirthDate: patientBirthDate,
				},
				tx,
				undefined,
				{
					...(activeChairId !== undefined ? { activeChairId } : {}),
					...(capturedAt !== undefined ? { capturedAt } : {}),
					...(filenameHints !== undefined ? { filenameHints } : {}),
				},
			);

			if (autoBindRes.patientId && autoBindRes.status === "auto_bound") {
				return {
					patientId: autoBindRes.patientId,
					patientFullName: autoBindRes.patientFullName,
					isNewPatientCreated: false,
					bindingStatus: "auto_bound",
					bindingConfidence: autoBindRes.confidence,
					matchMethod: autoBindRes.matchMethod,
					matchDetails: autoBindRes.matchDetails,
				};
			}

			// Если уверенность частичная (pending_review), возвращаем кандидата
			if (autoBindRes.patientId && autoBindRes.status === "pending_review") {
				return {
					patientId: autoBindRes.patientId,
					patientFullName: autoBindRes.patientFullName,
					isNewPatientCreated: false,
					bindingStatus: "pending_review",
					bindingConfidence: autoBindRes.confidence,
					matchMethod: autoBindRes.matchMethod,
					matchDetails: autoBindRes.matchDetails,
				};
			}
		}

		// 3. Авто-создание карточки пациента при прямом приеме с аппарата
		if (autoCreateDraftIfNotFound && (patientFullName || patientChartNumber)) {
			const trimmedPatientName = patientFullName?.trim() ?? "";
			const generatedFullName =
				trimmedPatientName.length > 0
					? trimmedPatientName
					: `Пациент карты ${
							patientChartNumber ??
							formatInClinicTz(
								new Date(),
								await resolveClinicTimeZone(tx, organizationId),
								"DD.MM.YYYY",
							)
						}`;

			const adminProfile = (patientChartNumber || patientSex) ? {
				chartNumber: patientChartNumber ?? null,
				medicalCardNumber: patientChartNumber ?? null,
				vatechPatId: patientChartNumber ?? null,
				gender: patientSex ?? null,
			} : null;

			const [newPatient] = await tx
				.insert(schema.patients)
				.values({
					organizationId,
					fullName: generatedFullName,
					birthDate: patientBirthDate,
					status: "active",
					isSynced: false,
					notes: "Автоматически создан при прямом приеме снимка с аппарата лучевой диагностики.",
					administrativeProfile: adminProfile,
				})
				.returning({
					id: schema.patients.id,
					fullName: schema.patients.fullName,
				});

			if (newPatient) {
				return {
					patientId: newPatient.id,
					patientFullName: newPatient.fullName,
					isNewPatientCreated: true,
					bindingStatus: "auto_bound",
					bindingConfidence: 95,
					matchMethod: "auto_created_from_dicom",
					matchDetails: `Создана новая амбулаторная карточка пациента: ${newPatient.fullName}`,
				};
			}
		}

		// 4. Пациент не идентифицирован — исследование уходит в неразобранную очередь PACS
		return {
			patientId: null,
			patientFullName: null,
			isNewPatientCreated: false,
			bindingStatus: "unassigned",
			bindingConfidence: 0,
			matchMethod: "unassigned",
			matchDetails: "Данные пациента не совпали с картотекой клиники (направлено в очередь неразобранных снимков).",
		};
	};

	if (targetDb) {
		return runResolve(targetDb);
	}
	return withTenantWriteCtx(organizationId, async (tx) => runResolve(tx));
}

/**
 * Разрешение или автоматическое создание карточки пациента на основе разобранных метаданных DICOM.
 */
export async function bindPatientFromDicomMetadata(
	organizationId: string,
	metadata: DicomIngestMetadata,
	autoCreateDraftIfNotFound = false,
	executor?: TenantDb | undefined,
	autoBindPolicy?: DicomAutoBindPolicy | undefined,
): Promise<PatientBindingResult> {
	return resolveOrAutoCreatePatientForDicom(
		organizationId,
		{
			patientFullName: metadata.patientFullName,
			patientChartNumber: metadata.patientChartNumber,
			patientBirthDate: metadata.patientBirthDate,
			patientSex: metadata.patientSex,
			autoCreateDraftIfNotFound,
			...(autoBindPolicy !== undefined ? { autoBindPolicy } : {}),
		},
		executor,
	);
}

/**
 * Обновление привязки существующего исследования, если ранее пациент не был определен.
 */
export async function syncExistingStudyPatientBinding(
	studyId: string,
	existingPatientId: string | null,
	patientBinding: PatientBindingResult,
	executor: TenantDb,
	organizationId: string,
): Promise<void> {
	if (existingPatientId === null && patientBinding.patientId) {
		const isResolvedBind =
			patientBinding.bindingStatus === "auto_bound" ||
			patientBinding.bindingStatus === "manual_bound";
		const nextStatus = isResolvedBind ? "available" : "needs_review";
		await executor
			.update(schema.imagingStudies)
			.set({
				patientId: patientBinding.patientId,
				bindingStatus: patientBinding.bindingStatus,
				bindingConfidence: patientBinding.bindingConfidence,
				status: nextStatus,
			})
			.where(
				and(
					eq(schema.imagingStudies.organizationId, organizationId),
					eq(schema.imagingStudies.id, studyId),
				),
			);
		if (isResolvedBind) {
			await resolveUnmatchedImagingTaskInTx(executor, organizationId, studyId, "bound");
		}
	}
}

/**
 * Идемпотентный поиск или создание записи исследования в таблице imaging_studies.
 */
export async function ensureStudyRecord(
	params: EnsureStudyRecordParams,
	executor: TenantDb,
): Promise<{ studyId: string; isNewStudy: boolean }> {
	const {
		organizationId,
		visitId,
		doctorId,
		sourceKind,
		sourceName,
		toothCode,
		region,
		studyKind,
		storagePath,
		initialSliceCount,
		initialFileSizeBytes,
		metadata,
		patientBinding,
	} = params;

	// Serialize parallel study creation until DDL adds UNIQUE (organization_id, study_instance_uid).
	const studyLockKey = `dente_imaging_study:${organizationId}:${metadata.studyInstanceUid}`;
	await executor.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${studyLockKey}, 0))`,
	);

	const [existingStudy] = await executor
		.select()
		.from(schema.imagingStudies)
		.where(
			and(
				eq(schema.imagingStudies.organizationId, organizationId),
				eq(schema.imagingStudies.studyInstanceUid, metadata.studyInstanceUid),
			),
		)
		.limit(1);

	if (existingStudy) {
		await syncExistingStudyPatientBinding(
			existingStudy.id,
			existingStudy.patientId,
			patientBinding,
			executor,
			organizationId,
		);
		return { studyId: existingStudy.id, isNewStudy: false };
	}

	const initialStudyStatus =
		patientBinding.bindingStatus === "unassigned" ||
		patientBinding.bindingStatus === "pending_review"
			? "needs_review"
			: "available";
	const clinicTimeZone = metadata.studyDate
		? await resolveClinicTimeZone(executor, organizationId)
		: undefined;
	const capturedAtDate = parseStudyCapturedAtDate(metadata, clinicTimeZone);
	const dimensionsStr = formatStudyDimensions(metadata);
	const voxelSpacingStr = formatStudyVoxelSpacing(metadata);
	const technicalDoseNote = formatTechnicalDoseNote(metadata);

	const [insertedStudy] = await executor
		.insert(schema.imagingStudies)
		.values({
			organizationId,
			patientId: patientBinding.patientId,
			visitId,
			doctorId,
			kind: studyKind,
			title: metadata.suggestedStudyTitle,
			toothCode,
			region,
			capturedAt: capturedAtDate,
			sourceKind,
			sourceName,
			status: initialStudyStatus,
			storagePath,
			dicomStudyUid: metadata.studyInstanceUid,
			studyInstanceUid: metadata.studyInstanceUid,
			seriesInstanceUid: metadata.seriesInstanceUid,
			modality: metadata.modalityRaw ?? metadata.modalityKind.toUpperCase(),
			seriesDescription: metadata.seriesDescription ?? technicalDoseNote,
			studyDate: metadata.studyDate,
			sliceCount: initialSliceCount,
			dimensions: dimensionsStr,
			voxelSpacing: voxelSpacingStr,
			fileSizeBytes: BigInt(Math.round(initialFileSizeBytes)),
			bindingStatus: patientBinding.bindingStatus,
			bindingConfidence: patientBinding.bindingConfidence,
			dicomPatientName: metadata.patientFullName,
			dicomPatientId: metadata.patientChartNumber,
			dicomBirthDate: metadata.patientBirthDate,
		})
		.onConflictDoNothing()
		.returning({ id: schema.imagingStudies.id });

	if (!insertedStudy) {
		const [winnerStudy] = await executor
			.select({
				id: schema.imagingStudies.id,
				patientId: schema.imagingStudies.patientId,
			})
			.from(schema.imagingStudies)
			.where(
				and(
					eq(schema.imagingStudies.organizationId, organizationId),
					eq(schema.imagingStudies.studyInstanceUid, metadata.studyInstanceUid),
				),
			)
			.limit(1);
		if (!winnerStudy) {
			throw new Error("Не удалось создать запись исследования в PostgreSQL.");
		}
		await syncExistingStudyPatientBinding(
			winnerStudy.id,
			winnerStudy.patientId,
			patientBinding,
			executor,
			organizationId,
		);
		return { studyId: winnerStudy.id, isNewStudy: false };
	}

	return { studyId: insertedStudy.id, isNewStudy: true };
}

/**
 * Идемпотентный поиск или создание записи серии в таблице imaging_series.
 */
export async function ensureSeriesRecord(
	organizationId: string,
	studyId: string,
	metadata: DicomIngestMetadataWithRequiredUids,
	executor: TenantDb,
): Promise<string> {
	// Serialize parallel series creation until DDL adds UNIQUE (organization_id, study_id, dicom_series_uid).
	const seriesLockKey = `dente_imaging_series:${organizationId}:${studyId}:${metadata.seriesInstanceUid}`;
	await executor.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${seriesLockKey}, 0))`,
	);

	const [existingSeries] = await executor
		.select()
		.from(schema.imagingSeries)
		.where(
			and(
				eq(schema.imagingSeries.organizationId, organizationId),
				eq(schema.imagingSeries.studyId, studyId),
				eq(schema.imagingSeries.dicomSeriesUid, metadata.seriesInstanceUid),
			),
		)
		.limit(1);

	if (existingSeries) {
		return existingSeries.id;
	}

	const [insertedSeries] = await executor
		.insert(schema.imagingSeries)
		.values({
			organizationId,
			studyId,
			dicomSeriesUid: metadata.seriesInstanceUid,
			seriesNumber: 1,
			modality: metadata.modalityRaw ?? metadata.modalityKind.toUpperCase(),
			bodyPartExamined: "JAW",
			seriesDescription: metadata.seriesDescription ?? metadata.suggestedStudyTitle,
		})
		.onConflictDoNothing()
		.returning({ id: schema.imagingSeries.id });

	if (!insertedSeries) {
		const [winnerSeries] = await executor
			.select({ id: schema.imagingSeries.id })
			.from(schema.imagingSeries)
			.where(
				and(
					eq(schema.imagingSeries.organizationId, organizationId),
					eq(schema.imagingSeries.studyId, studyId),
					eq(schema.imagingSeries.dicomSeriesUid, metadata.seriesInstanceUid),
				),
			)
			.limit(1);
		if (!winnerSeries) {
			throw new Error("Не удалось создать запись серии в PostgreSQL.");
		}
		return winnerSeries.id;
	}

	return insertedSeries.id;
}

/**
 * Зеркалирование прицельных снимков визиографа в таблицу xray_scans.
 */
export async function mirrorIntraoralXrayScan(
	params: {
		organizationId: string;
		patientId: string | null;
		visitId: string | null;
		studyId: string;
		relativeStoragePath: string | null;
		fileSizeBytes: number;
		toothCode: string | null;
		metadata: DicomIngestMetadata;
	},
	executor: TenantDb,
): Promise<string | null> {
	const {
		organizationId,
		patientId,
		visitId,
		studyId,
		relativeStoragePath,
		fileSizeBytes,
		toothCode,
		metadata,
	} = params;

	if (metadata.modalityKind !== "intraoral" || !patientId) {
		return null;
	}

	const originalFilename = metadata.sopInstanceUid
		? `${metadata.sopInstanceUid}.dcm`
		: `${studyId}.dcm`;
	const existingMatch = metadata.sopInstanceUid
		? or(
				eq(schema.xrayScans.id, studyId),
				and(
					eq(schema.xrayScans.patientId, patientId),
					eq(schema.xrayScans.originalFilename, originalFilename),
				),
			)
		: eq(schema.xrayScans.id, studyId);

	const [existingXray] = await executor
		.select({
			id: schema.xrayScans.id,
			patientId: schema.xrayScans.patientId,
			visitId: schema.xrayScans.visitId,
		})
		.from(schema.xrayScans)
		.where(and(eq(schema.xrayScans.organizationId, organizationId), existingMatch))
		.limit(1);

	if (existingXray) {
		if (
			existingXray.patientId !== patientId ||
			(visitId !== null && existingXray.visitId !== visitId)
		) {
			await executor
				.update(schema.xrayScans)
				.set({
					patientId,
					...(visitId !== null ? { visitId } : {}),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(schema.xrayScans.organizationId, organizationId),
						eq(schema.xrayScans.id, existingXray.id),
					),
				);
		}
		return existingXray.id;
	}

	const kvpNote = metadata.kvp ? ` ${metadata.kvp} кВ` : "";
	const maNote = metadata.ma ? ` ${metadata.ma} мА` : "";
	const expNote = metadata.exposureTimeMs ? ` ${metadata.exposureTimeMs} мс` : "";
	const dapNote = metadata.doseAreaProductDap ? ` (DAP: ${metadata.doseAreaProductDap})` : "";
	const technicalNote = `Визиограф:${kvpNote}${maNote}${expNote}${dapNote}`.trim();

	const [insertedXray] = await executor
		.insert(schema.xrayScans)
		.values({
			id: studyId,
			organizationId,
			patientId,
			visitId,
			storagePath: relativeStoragePath,
			fileUrl: `/api/imaging/studies/${studyId}/file`,
			fileSizeBytes: BigInt(Math.round(fileSizeBytes)),
			originalFilename,
			mimeType: "application/dicom",
			status: "done",
			kind: "periapical",
			toothCode,
			notes: technicalNote,
		})
		.onConflictDoNothing()
		.returning({ id: schema.xrayScans.id });

	if (insertedXray) {
		return insertedXray.id;
	}

	const [winnerXray] = await executor
		.select({ id: schema.xrayScans.id })
		.from(schema.xrayScans)
		.where(
			and(
				eq(schema.xrayScans.organizationId, organizationId),
				eq(schema.xrayScans.id, studyId),
			),
		)
		.limit(1);

	return winnerXray?.id ?? null;
}

/**
 * Ручная перепривязка исследования к другому пациенту из картотеки.
 */
export async function rebindStudyToPatient(
	organizationId: string,
	studyId: string,
	targetPatientId: string,
): Promise<{
	success: boolean;
	studyId: string;
	patientId: string;
	patientFullName: string;
	bindingStatus: "manual_bound";
	bindingConfidence: number;
	matchMethod: "manual_bound_by_doctor";
	matchDetails: string;
}> {
	if (!isStrictPgUuid(studyId)) {
		throw new Error(`Невалидный UUID исследования: ${studyId}`);
	}
	if (!isStrictPgUuid(targetPatientId)) {
		throw new Error(`Невалидный UUID пациента: ${targetPatientId}`);
	}

	return withTenantWriteCtx(organizationId, async (tx) => {
		const canonical = await resolveCanonicalPatientInTx(tx, organizationId, targetPatientId);
		if (!canonical) {
			throw new Error(`Пациент с ID ${targetPatientId} не найден в базе клиники.`);
		}

		const effectivePatientId = canonical.id;
		const effectivePatientName = canonical.fullName;

		const [updatedStudy] = await tx
			.update(schema.imagingStudies)
			.set({
				patientId: effectivePatientId,
				bindingStatus: "manual_bound",
				bindingConfidence: 100,
				status: "available",
				aiSummary: `Вручную привязано врачом к пациенту: ${effectivePatientName}`,
			})
			.where(
				and(
					eq(schema.imagingStudies.organizationId, organizationId),
					eq(schema.imagingStudies.id, studyId),
				),
			)
			.returning({
				id: schema.imagingStudies.id,
				visitId: schema.imagingStudies.visitId,
				kind: schema.imagingStudies.kind,
				modality: schema.imagingStudies.modality,
				storagePath: schema.imagingStudies.storagePath,
				fileSizeBytes: schema.imagingStudies.fileSizeBytes,
				toothCode: schema.imagingStudies.toothCode,
				title: schema.imagingStudies.title,
				seriesDescription: schema.imagingStudies.seriesDescription,
				studyInstanceUid: schema.imagingStudies.studyInstanceUid,
				seriesInstanceUid: schema.imagingStudies.seriesInstanceUid,
				studyDate: schema.imagingStudies.studyDate,
				dicomPatientName: schema.imagingStudies.dicomPatientName,
				dicomPatientId: schema.imagingStudies.dicomPatientId,
				dicomBirthDate: schema.imagingStudies.dicomBirthDate,
			});

		if (!updatedStudy) {
			throw new Error(`Исследование с ID ${studyId} не найдено в базе клиники.`);
		}

		// Зеркалирование прицельных RVG-снимков в xray_scans пациента (и обновление patientId при перепривязке)
		const [firstInstance] = await tx
			.select({
				sopInstanceUid: schema.imagingInstances.dicomSopInstanceUid,
				sopClassUid: schema.imagingInstances.sopClassUid,
				storagePath: schema.imagingInstances.storagePath,
				fileSizeBytes: schema.imagingInstances.fileSizeBytes,
			})
			.from(schema.imagingInstances)
			.innerJoin(
				schema.imagingSeries,
				and(
					eq(schema.imagingInstances.seriesId, schema.imagingSeries.id),
					eq(schema.imagingSeries.organizationId, organizationId),
				),
			)
			.where(
				and(
					eq(schema.imagingInstances.organizationId, organizationId),
					eq(schema.imagingSeries.studyId, studyId),
				),
			)
			.orderBy(asc(schema.imagingInstances.instanceNumber), asc(schema.imagingInstances.createdAt))
			.limit(1);

		const classifiedModality = classifyDicomModality(
			updatedStudy.modality,
			firstInstance?.sopClassUid ?? null,
			updatedStudy.seriesDescription ?? updatedStudy.title,
			null,
			null,
		);
		const isIntraoralStudy =
			classifiedModality === "intraoral" ||
			(classifiedModality === "other" && updatedStudy.kind === "periapical");

		if (isIntraoralStudy) {
			const effectiveSizeBytes = Number(updatedStudy.fileSizeBytes ?? firstInstance?.fileSizeBytes ?? 0n);
			await mirrorIntraoralXrayScan(
				{
					organizationId,
					patientId: effectivePatientId,
					visitId: updatedStudy.visitId ?? null,
					studyId,
					relativeStoragePath: updatedStudy.storagePath ?? firstInstance?.storagePath ?? null,
					fileSizeBytes: Number.isFinite(effectiveSizeBytes) && effectiveSizeBytes >= 0 ? effectiveSizeBytes : 0,
					toothCode: updatedStudy.toothCode ?? null,
					metadata: {
						patientFullName: updatedStudy.dicomPatientName ?? effectivePatientName,
						patientChartNumber: updatedStudy.dicomPatientId ?? null,
						patientBirthDate: updatedStudy.dicomBirthDate ?? null,
						patientSex: null,
						studyDate: updatedStudy.studyDate ?? null,
						studyTime: null,
						studyInstanceUid: updatedStudy.studyInstanceUid ?? null,
						seriesInstanceUid: updatedStudy.seriesInstanceUid ?? null,
						sopInstanceUid: firstInstance?.sopInstanceUid ?? null,
						sopClassUid: firstInstance?.sopClassUid ?? null,
						studyDescription: null,
						seriesDescription: updatedStudy.seriesDescription ?? null,
						instanceNumber: 1,
						manufacturer: null,
						manufacturerModelName: null,
						stationName: null,
						institutionName: null,
						kvp: null,
						ma: null,
						exposureTimeMs: null,
						exposureInMas: null,
						doseAreaProductDap: null,
						ctdiVol: null,
						estimatedEffectiveDoseMsv: null,
						rows: null,
						columns: null,
						bitsAllocated: null,
						bitsStored: null,
						pixelSpacing: null,
						sliceThickness: null,
						sliceLocation: null,
						spacingBetweenSlices: null,
						windowCenter: null,
						windowWidth: null,
						rescaleIntercept: null,
						rescaleSlope: null,
						modalityRaw: updatedStudy.modality ?? "IO",
						modalityKind: "intraoral",
						suggestedStudyTitle: updatedStudy.title || "Прицельный снимок (визиограф)",
						warnings: [],
					},
				},
				tx,
			);
		}

		await resolveUnmatchedImagingTaskInTx(tx, organizationId, studyId, "bound");

		return {
			success: true,
			studyId,
			patientId: effectivePatientId,
			patientFullName: effectivePatientName,
			bindingStatus: "manual_bound",
			bindingConfidence: 100,
			matchMethod: "manual_bound_by_doctor",
			matchDetails: `Исследование КТ успешно перепривязано врачом к пациенту ${effectivePatientName}.`,
		};
	});
}

/**
 * Ручная отвязка исследования от пациента (перевод в неразобранную очередь).
 */
export async function unbindStudy(
	organizationId: string,
	studyId: string,
): Promise<{
	success: boolean;
	studyId: string;
	patientId: null;
	bindingStatus: "unassigned";
}> {
	if (!isStrictPgUuid(studyId)) {
		throw new Error(`Невалидный UUID исследования: ${studyId}`);
	}

	return withTenantWriteCtx(organizationId, async (tx) => {
		const [updatedStudy] = await tx
			.update(schema.imagingStudies)
			.set({
				patientId: null,
				bindingStatus: "unassigned",
				bindingConfidence: 0,
				aiSummary: "Исследование отвязано от пациента врачом",
			})
			.where(
				and(
					eq(schema.imagingStudies.organizationId, organizationId),
					eq(schema.imagingStudies.id, studyId),
				),
			)
			.returning({
				id: schema.imagingStudies.id,
				title: schema.imagingStudies.title,
				modality: schema.imagingStudies.modality,
				kind: schema.imagingStudies.kind,
				toothCode: schema.imagingStudies.toothCode,
				dicomPatientName: schema.imagingStudies.dicomPatientName,
				capturedAt: schema.imagingStudies.capturedAt,
			});

		if (!updatedStudy) {
			throw new Error(`Исследование с ID ${studyId} не найдено в базе клиники.`);
		}

		await reactivateUnmatchedImagingTaskInTx(tx, organizationId, {
			id: updatedStudy.id,
			title: updatedStudy.title,
			modality: updatedStudy.modality,
			kind: updatedStudy.kind,
			toothCode: updatedStudy.toothCode,
			dicomPatientName: updatedStudy.dicomPatientName,
			capturedAt: updatedStudy.capturedAt,
		});

		return {
			success: true,
			studyId,
			patientId: null,
			bindingStatus: "unassigned",
		};
	});
}
