/**
 * @file bindingOrchestrator.ts
 * @description Candidate lookup in PostgreSQL 18, confident (>=92%) auto-binding,
 * homonym disambiguation, and batch study scanning for DICOM/CBCT imaging.
 */

import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { inferMimeTypeFromStoragePath } from "../imagingHelpers.js";
import {
	calculateMatchScore,
	FIO_AUTO_BIND_MIN_CONFIDENCE,
} from "./fioMatcher.js";
import { cleanDicomName } from "./translitUtils.js";
import { recordStudySanpinDose } from "../../../services/dicom/ingest/metadataParser.js";
import type {
	AutoBindScanSummary,
	BindingStatus,
	PatientFioBindingResult,
	ScoredMatch,
} from "./types.js";

export interface PatientCandidateRecord {
	readonly id: string;
	readonly fullName: string;
	readonly birthDate: string | null;
	readonly mergedIntoPatientId: string | null;
}

export function evaluatePatientMatchCandidates(
	dicomData: {
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	},
	allPatients: readonly PatientCandidateRecord[],
	cleanedName: string,
): PatientFioBindingResult {
	if (allPatients.length === 0) {
		return {
			patientId: null,
			patientFullName: null,
			confidence: 0,
			status: "unassigned",
			matchMethod: "empty_patient_directory",
			matchDetails: "В клинике нет зарегистрированных пациентов",
		};
	}

	const candidates: ScoredMatch[] = [];

	for (const p of allPatients) {
		const targetId = p.mergedIntoPatientId ?? p.id;
		const scored = calculateMatchScore(dicomData, {
			id: targetId,
			fullName: p.fullName,
			birthDate: p.birthDate,
		});

		if (scored.confidence >= 50) {
			candidates.push(scored);
		}
	}

	candidates.sort((a, b) => {
		if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
		if (b.exactBirthDateMatch !== a.exactBirthDateMatch) {
			return b.exactBirthDateMatch ? 1 : -1;
		}
		return b.confidence - a.confidence;
	});

	const [bestCandidate, secondCandidate] = candidates;
	if (!bestCandidate) {
		return {
			patientId: null,
			patientFullName: null,
			confidence: 0,
			status: "unassigned",
			matchMethod: "no_matching_candidate",
			matchDetails: `Пациент с именем "${cleanedName}" не найден среди пациентов клиники`,
		};
	}

	if (secondCandidate) {
		const isDisambiguatedByBirthDate =
			bestCandidate.exactBirthDateMatch &&
			!secondCandidate.exactBirthDateMatch &&
			bestCandidate.confidence >= FIO_AUTO_BIND_MIN_CONFIDENCE;
		const isHighConfidenceCandidate =
			bestCandidate.confidence >= FIO_AUTO_BIND_MIN_CONFIDENCE ||
			(bestCandidate.rawScore >= FIO_AUTO_BIND_MIN_CONFIDENCE &&
				bestCandidate.confidence >= 85);

		if (
			!isDisambiguatedByBirthDate &&
			isHighConfidenceCandidate &&
			bestCandidate.confidence - secondCandidate.confidence < 8
		) {
			return {
				patientId: bestCandidate.patientId,
				patientFullName: bestCandidate.patientFullName,
				confidence: bestCandidate.confidence,
				status: "pending_review",
				matchMethod: "homonym_collision_pending_review",
				matchDetails: `Найдено несколько похожих пациентов (${bestCandidate.patientFullName} и ${secondCandidate.patientFullName}). Требуется подтверждение врача.`,
				candidates: candidates.slice(0, 5),
			};
		}
	}

	return {
		patientId:
			bestCandidate.status === "unassigned" ? null : bestCandidate.patientId,
		patientFullName: bestCandidate.patientFullName,
		confidence: bestCandidate.confidence,
		status: bestCandidate.status,
		matchMethod: bestCandidate.matchMethod,
		matchDetails: bestCandidate.matchDetails,
		candidates: candidates.slice(0, 5),
	};
}

/**
 * Поиск наиболее подходящего пациента для исследования DICOM в рамках организации
 */
export async function matchPatientForDicom(
	organizationId: string,
	dicomData: {
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	},
	targetDb?: TenantDb | undefined,
	preloadedPatients?: readonly PatientCandidateRecord[] | undefined,
): Promise<PatientFioBindingResult> {
	const runLookup = async (tx: TenantDb): Promise<PatientFioBindingResult> => {
		// 1. Поиск по прямому PatientID (только если значение является валидным UUID)
		if (dicomData.dicomPatientId) {
			const trimmedId = dicomData.dicomPatientId.trim();
			const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedId);
			if (isUuid) {
				const [patientById] = await tx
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
							eq(schema.patients.id, trimmedId),
						),
					)
					.limit(1);

				if (patientById) {
					const targetId = patientById.mergedIntoPatientId ?? patientById.id;
					return {
						patientId: targetId,
						patientFullName: patientById.fullName,
						confidence: 100,
						status: "auto_bound",
						matchMethod: "dicom_patient_id",
						matchDetails: "Прямое совпадение по номеру/ID карты пациента",
					};
				}
			}

			// 1b. Поиск по номеру карты / ID аппарата (не-UUID безопасный поиск с детектом дублей)
			if (!isUuid && trimmedId.length > 0) {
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
							sql`(${schema.patients.administrativeProfile}->>'chartNumber' = ${trimmedId} 
								OR ${schema.patients.administrativeProfile}->>'vatechPatId' = ${trimmedId}
								OR ${schema.patients.administrativeProfile}->>'medicalCardNumber' = ${trimmedId})`,
						),
					)
					.limit(2);

				if (chartMatches.length > 1) {
					return {
						patientId: null,
						patientFullName: null,
						confidence: 70,
						status: "pending_review",
						matchMethod: "ambiguous_chart_number",
						matchDetails: `Найдено несколько пациентов с номером карты/ID аппарата (${trimmedId}). Требуется ручная привязка.`,
					};
				}

				const patientByChart = chartMatches[0];
				if (patientByChart) {
					const targetId = patientByChart.mergedIntoPatientId ?? patientByChart.id;
					return {
						patientId: targetId,
						patientFullName: patientByChart.fullName,
						confidence: 100,
						status: "auto_bound",
						matchMethod: "dicom_chart_number",
						matchDetails: `Точное совпадение по номеру карты/ID аппарата (${trimmedId}): ${patientByChart.fullName}`,
					};
				}
			}
		}

		const cleanedName = cleanDicomName(dicomData.dicomPatientName);
		if (!cleanedName) {
			return {
				patientId: null,
				patientFullName: null,
				confidence: 0,
				status: "unassigned",
				matchMethod: "no_dicom_identity",
				matchDetails: "В заголовке DICOM отсутствует PatientName и PatientID",
			};
		}

		// 2. Получение пациентов клиники для скоринга (используем предзагруженный список при батче)
		const allPatients =
			preloadedPatients ??
			(await tx
				.select({
					id: schema.patients.id,
					fullName: schema.patients.fullName,
					birthDate: schema.patients.birthDate,
					mergedIntoPatientId: schema.patients.mergedIntoPatientId,
				})
				.from(schema.patients)
				.where(eq(schema.patients.organizationId, organizationId)));

		return evaluatePatientMatchCandidates(dicomData, allPatients, cleanedName);
	};

	if (targetDb) {
		return runLookup(targetDb);
	}
	return withTenantReadCtx(organizationId, async (tx) => runLookup(tx));
}

/**
 * Пакетное сканирование и автопривязка неразобранных КТ по базе пациентов клиники
 */
export async function autoBindUnassignedStudies(
	organizationId: string,
): Promise<AutoBindScanSummary> {
	return withTenantWriteCtx(organizationId, async (tx) => {
		const studies = await tx
			.select({
				id: schema.imagingStudies.id,
				kind: schema.imagingStudies.kind,
				title: schema.imagingStudies.title,
				patientId: schema.imagingStudies.patientId,
				storagePath: schema.imagingStudies.storagePath,
				toothCode: schema.imagingStudies.toothCode,
				capturedAt: schema.imagingStudies.capturedAt,
				dicomPatientName: schema.imagingStudies.dicomPatientName,
				dicomPatientId: schema.imagingStudies.dicomPatientId,
				dicomBirthDate: schema.imagingStudies.dicomBirthDate,
				bindingStatus: schema.imagingStudies.bindingStatus,
			})
			.from(schema.imagingStudies)
			.where(
				and(
					eq(schema.imagingStudies.organizationId, organizationId),
					ne(schema.imagingStudies.status, "failed"),
					or(
						isNull(schema.imagingStudies.patientId),
						inArray(schema.imagingStudies.bindingStatus, [
							"unassigned",
							"pending_review",
						]),
					),
				),
			)
			.limit(200);

		const summary: AutoBindScanSummary = {
			scanned: studies.length,
			autoBound: 0,
			pendingReview: 0,
			unassigned: 0,
			results: [],
		};

		// Однократная выборка картотеки на весь батч (устраняет N+1 в цикле по 200 снимкам)
		const preloadedPatients =
			studies.length > 0
				? await tx
						.select({
							id: schema.patients.id,
							fullName: schema.patients.fullName,
							birthDate: schema.patients.birthDate,
							mergedIntoPatientId: schema.patients.mergedIntoPatientId,
						})
						.from(schema.patients)
						.where(eq(schema.patients.organizationId, organizationId))
				: [];

		for (const study of studies) {
			const matchResult = await matchPatientForDicom(
				organizationId,
				{
					dicomPatientName: study.dicomPatientName,
					dicomPatientId: study.dicomPatientId,
					dicomBirthDate: study.dicomBirthDate,
				},
				tx,
				preloadedPatients,
			);

			let newStatus: BindingStatus = matchResult.status;
			let assignedPatientId = matchResult.patientId;

			if (matchResult.status === "auto_bound" && assignedPatientId) {
				summary.autoBound++;
				await tx
					.update(schema.imagingStudies)
					.set({
						patientId: assignedPatientId,
						bindingStatus: "auto_bound",
						bindingConfidence: matchResult.confidence,
						aiSummary: `Автопривязано к пациенту: ${matchResult.patientFullName} (${matchResult.matchMethod}). ${matchResult.matchDetails}`,
					})
					.where(
						and(
							eq(schema.imagingStudies.id, study.id),
							eq(schema.imagingStudies.organizationId, organizationId),
						),
					);

				const [existingXray] = await tx
					.select({ id: schema.xrayScans.id })
					.from(schema.xrayScans)
					.where(
						and(
							eq(schema.xrayScans.id, study.id),
							eq(schema.xrayScans.organizationId, organizationId),
						),
					)
					.limit(1);

				if (existingXray) {
					await tx
						.update(schema.xrayScans)
						.set({ patientId: assignedPatientId, updatedAt: new Date() })
						.where(
							and(
								eq(schema.xrayScans.id, study.id),
								eq(schema.xrayScans.organizationId, organizationId),
							),
						);
				} else if (["periapical", "bitewing", "opg", "other"].includes(study.kind)) {
					await tx
						.insert(schema.xrayScans)
						.values({
							id: study.id,
							organizationId,
							patientId: assignedPatientId,
							storagePath: study.storagePath ?? null,
							fileUrl: `/api/imaging/studies/${study.id}/file`,
							originalFilename: study.title,
							mimeType: inferMimeTypeFromStoragePath(study.storagePath),
							kind: study.kind,
							toothCode: study.toothCode ?? null,
							notes: study.title,
							status: "done",
							capturedAt: study.capturedAt ? new Date(study.capturedAt) : new Date(),
						})
						.onConflictDoNothing();
				}

				await recordStudySanpinDose(
					organizationId,
					assignedPatientId,
					{
						id: study.id,
						kind: study.kind,
						title: study.title || (study.dicomPatientName ? `Исследование DICOM: ${study.dicomPatientName}` : "Исследование DICOM"),
					},
					null,
					tx,
				);
			} else if (matchResult.status === "pending_review") {
				summary.pendingReview++;
				const isHomonymCollision =
					matchResult.matchMethod === "homonym_collision_pending_review";
				const pendingPatientId = isHomonymCollision
					? study.patientId
					: (assignedPatientId ?? study.patientId);
				if (isHomonymCollision) {
					assignedPatientId = study.patientId;
				}
				await tx
					.update(schema.imagingStudies)
					.set({
						patientId: pendingPatientId,
						bindingStatus: "pending_review",
						bindingConfidence: matchResult.confidence,
						aiSummary: `Требует подтверждения врача: кандидат ${matchResult.patientFullName ?? "не определен"} (${matchResult.confidence}%). ${matchResult.matchDetails}`,
					})
					.where(
						and(
							eq(schema.imagingStudies.id, study.id),
							eq(schema.imagingStudies.organizationId, organizationId),
						),
					);
			} else {
				summary.unassigned++;
				newStatus = "unassigned";
				assignedPatientId = null;
			}

			summary.results.push({
				studyId: study.id,
				patientId: assignedPatientId,
				patientFullName: matchResult.patientFullName,
				status: newStatus,
				confidence: matchResult.confidence,
				matchMethod: matchResult.matchMethod,
			});
		}

		return summary;
	});
}
