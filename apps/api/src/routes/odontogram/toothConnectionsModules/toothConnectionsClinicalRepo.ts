import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { FastifyBaseLogger } from "fastify";
import type { TenantDb } from "../../../db/rls.js";
import {
	toothStateHistory,
	toothStates,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
} from "../../../db/schema.js";
import type {
	ToothConnectionDiary,
	ToothHistoryTimelineEvent,
} from "./toothConnections.types.js";
import {
	extractExternalWorkFlag,
	formatEndoCanalsDetail,
	formatToothStateLabel,
	formatToothStateTransition,
	isToothReferenced,
	normalizeSurfacesArray,
	toIsoStringSafe,
} from "./toothConnectionsFormatters.pure.js";

export function buildSqlToothMatch(column: AnyPgColumn, toothNum: number): SQL<unknown> {
	const toothStr = String(toothNum);
	const boundaryRegex = `(^|[^0-9])${toothNum}([^0-9]|$)`;
	return sql`(${column} IS NOT NULL AND (${column} = ${toothStr} OR ${column} ~ ${boundaryRegex} OR ${column} ~ '[-–—]'))`;
}

export interface ToothStateAndDiariesFetchResult {
	currentStateRaw: string;
	currentStateRu: string;
	currentSurfaces: string[];
	isExternalWork: boolean;
	currentStateUpdatedAtIso: string | null;
	connectedDiaries: ToothConnectionDiary[];
	events: ToothHistoryTimelineEvent[];
}

export async function fetchToothStateAndDiariesInTx(
	txDb: TenantDb,
	orgId: string,
	patientId: string,
	toothNum: number,
	sqlScanLimit: number,
	activeLog: FastifyBaseLogger,
): Promise<ToothStateAndDiariesFetchResult> {
	const events: ToothHistoryTimelineEvent[] = [];

	// 0. Current tooth state (including isExternalWork flag)
	const [currentStateRow] = await txDb
		.select()
		.from(toothStates)
		.where(
			and(
				eq(toothStates.organizationId, orgId),
				eq(toothStates.patientId, patientId),
				eq(toothStates.toothNumber, toothNum),
			),
		)
		.orderBy(desc(toothStates.updatedAt))
		.limit(1);

	const isExternalWork = currentStateRow
		? extractExternalWorkFlag(currentStateRow.clinicalData, currentStateRow.notes)
		: false;
	const currentStateRaw = currentStateRow?.state ?? "Healthy";
	const currentStateRu = formatToothStateLabel(currentStateRaw) || "здоров";
	const currentSurfaces = normalizeSurfacesArray(currentStateRow?.surfaces);

	// 1. Visit Diaries — SQL-level tooth filtering + ordering
	const diariesWithVisits = await txDb
		.select({
			diaryId: visitDiaries.id,
			visitId: visitDiaries.visitId,
			diagnosisTooth: visitDiaries.diagnosisTooth,
			diagnosisIcd10: visitDiaries.diagnosisIcd10,
			treatmentDescription: visitDiaries.treatmentDescription,
			anamnesis: visitDiaries.anamnesis,
			statusLocalis: visitDiaries.statusLocalis,
			version: visitDiaries.version,
			createdAt: visitDiaries.createdAt,
			updatedAt: visitDiaries.updatedAt,
			doctorId: visitDiaries.doctorId,
			doctorFullName: users.fullName,
			visitStatus: visits.status,
		})
		.from(visitDiaries)
		.leftJoin(
			visits,
			and(eq(visits.id, visitDiaries.visitId), eq(visits.organizationId, orgId)),
		)
		.leftJoin(
			users,
			and(eq(users.id, visitDiaries.doctorId), eq(users.organizationId, orgId)),
		)
		.where(
			and(
				eq(visitDiaries.patientId, patientId),
				eq(visitDiaries.organizationId, orgId),
				buildSqlToothMatch(visitDiaries.diagnosisTooth, toothNum),
			),
		)
		.orderBy(desc(visitDiaries.createdAt))
		.limit(sqlScanLimit);

	const matchingDiaries = diariesWithVisits.filter((d) =>
		isToothReferenced(d.diagnosisTooth, toothNum),
	);

	const connectedDiaries: ToothConnectionDiary[] = [];
	const matchedDiaryIds: string[] = [];
	for (const d of matchingDiaries) {
		matchedDiaryIds.push(d.diaryId);
		const isVoided = d.visitStatus === "voided";
		const prefix = isVoided ? "[АННУЛИРОВАННЫЙ ВИЗИТ] " : "";
		const doctorName = d.doctorFullName?.trim() || "Врач клиники";
		const descParts: string[] = [];

		if (d.diagnosisIcd10) {
			descParts.push(`Диагноз: ${d.diagnosisIcd10}`);
		}
		if (d.statusLocalis) {
			descParts.push(`Status localis: ${d.statusLocalis}`);
		}
		if (d.treatmentDescription) {
			descParts.push(`Лечение: ${d.treatmentDescription}`);
		} else if (d.anamnesis) {
			descParts.push(`Анамнез: ${d.anamnesis}`);
		}

		connectedDiaries.push({
			diaryId: d.diaryId,
			visitId: d.visitId,
			dateIso: toIsoStringSafe(d.createdAt),
			diagnosisIcd10: d.diagnosisIcd10 ?? null,
			treatmentDescription: d.treatmentDescription ?? null,
			doctorName,
			isVoided,
		});

		events.push({
			type: "diary",
			date: d.createdAt,
			description: `${prefix}${descParts.join(" | ") || "Запись осмотра зуба"} (Версия ${d.version || 1})`,
			authorId: doctorName,
			visitId: d.visitId,
			isVoided,
			links: { visitId: d.visitId },
		});
	}

	// 2. Diary Revisions (Audit trail)
	if (matchedDiaryIds.length > 0) {
		const revisions = await txDb
			.select({
				id: visitDiaryRevisions.id,
				diaryId: visitDiaryRevisions.diaryId,
				revisedAt: visitDiaryRevisions.revisedAt,
				revisionReason: visitDiaryRevisions.revisionReason,
				previousDiagnosisTooth: visitDiaryRevisions.previousDiagnosisTooth,
				previousTreatmentDescription: visitDiaryRevisions.previousTreatmentDescription,
				authorName: users.fullName,
			})
			.from(visitDiaryRevisions)
			.leftJoin(
				users,
				and(eq(users.id, visitDiaryRevisions.revisedByUserId), eq(users.organizationId, orgId)),
			)
			.where(
				and(
					eq(visitDiaryRevisions.organizationId, orgId),
					inArray(visitDiaryRevisions.diaryId, matchedDiaryIds),
				),
			)
			.orderBy(desc(visitDiaryRevisions.revisedAt))
			.limit(sqlScanLimit);

		for (const rev of revisions) {
			if (isToothReferenced(rev.previousDiagnosisTooth, toothNum)) {
				const matchingDiary = connectedDiaries.find((d) => d.diaryId === rev.diaryId);
				events.push({
					type: "diary_revision",
					date: rev.revisedAt,
					description: `Ревизия записи: ${rev.revisionReason || "Корректировка дневника"} (ранее: ${rev.previousTreatmentDescription || "не указано"})`,
					authorId: rev.authorName?.trim() || "Администратор",
					visitId: matchingDiary?.visitId ?? null,
					links: matchingDiary?.visitId ? { visitId: matchingDiary.visitId } : undefined,
				});
			}
		}
	}

	// 5. Append-only Tooth State History (with Russian fallback if no history rows)
	const historyRows = await txDb
		.select({
			previousState: toothStateHistory.previousState,
			newState: toothStateHistory.newState,
			changedAt: toothStateHistory.changedAt,
			authorName: users.fullName,
			reason: toothStateHistory.reason,
			visitId: toothStateHistory.visitId,
		})
		.from(toothStateHistory)
		.leftJoin(
			users,
			and(eq(users.id, toothStateHistory.changedByUserId), eq(users.organizationId, orgId)),
		)
		.where(
			and(
				eq(toothStateHistory.organizationId, orgId),
				eq(toothStateHistory.patientId, patientId),
				eq(toothStateHistory.toothNumber, toothNum),
			),
		)
		.orderBy(desc(toothStateHistory.changedAt))
		.limit(sqlScanLimit);

	if (historyRows.length > 0) {
		for (const row of historyRows) {
			events.push({
				type: "state_change",
				date: row.changedAt,
				description: formatToothStateTransition(
					row.previousState,
					row.newState,
					row.reason,
				),
				authorId: row.authorName?.trim() || "Не указан",
				visitId: row.visitId ?? null,
				links: row.visitId ? { visitId: row.visitId } : undefined,
			});
		}
	} else if (currentStateRow) {
		const endoDetail = formatEndoCanalsDetail(
			currentStateRow.notes,
			patientId,
			toothNum,
			activeLog,
		);
		const externalSuffix = isExternalWork ? ", работа другого врача" : "";
		events.push({
			type: "state_change",
			date: currentStateRow.updatedAt || new Date(),
			description: `Текущий статус: ${currentStateRu}${endoDetail}${externalSuffix}`,
			authorId: "Не указан",
		});
	}

	return {
		currentStateRaw,
		currentStateRu,
		currentSurfaces,
		isExternalWork,
		currentStateUpdatedAtIso: currentStateRow?.updatedAt
			? currentStateRow.updatedAt.toISOString()
			: null,
		connectedDiaries,
		events,
	};
}
