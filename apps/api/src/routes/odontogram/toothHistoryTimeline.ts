import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import {
	imagingStudies,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
	xrayScans,
} from "../../db/schema.js";
import { fetchToothPeriodontalEvents } from "../periodontogram/index.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const toothHistoryLog = createApiLogger("toothHistoryTimeline");

const canalDataSchema = z
	.object({
		canalName: z.string().optional(),
		workingLengthMm: z.union([z.number(), z.string()]).optional(),
	})
	.passthrough();

const parsedToothNotesSchema = z
	.object({
		canals: z.array(canalDataSchema).optional(),
	})
	.passthrough();

/**
 * Checks if a compound tooth string (e.g. "16, 17", "16-18", "1.6", "зуб 16") contains a specific FDI tooth number.
 */
export function isToothReferenced(
	diagnosisToothStr: string | null | undefined,
	targetTooth: number,
): boolean {
	if (!diagnosisToothStr || typeof diagnosisToothStr !== "string") return false;
	const trimmed = diagnosisToothStr.trim();
	if (!trimmed) return false;

	if (trimmed === String(targetTooth)) return true;

	// Regex check for word/symbol bounded tooth numbers
	const regex = new RegExp(`(?:^|[^0-9])${targetTooth}(?:[^0-9]|$)`);
	if (regex.test(trimmed)) return true;

	// Range check (e.g. "16-18", "11–13")
	const rangeRegex = /(\d{1,2})\s*[-–—]\s*(\d{1,2})/g;
	let match: RegExpExecArray | null = null;
	while ((match = rangeRegex.exec(trimmed)) !== null) {
		const startStr = match[1];
		const endStr = match[2];
		if (startStr && endStr) {
			const start = parseInt(startStr, 10);
			const end = parseInt(endStr, 10);
			if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end) {
				if (targetTooth >= start && targetTooth <= end) {
					return true;
				}
			}
		}
	}

	return false;
}

export interface ToothHistoryTimelineEvent {
	type:
		| "diary"
		| "diary_revision"
		| "plan"
		| "treatment_procedure"
		| "state_change"
		| "radiology_scan"
		| "periodontogram";
	date: Date | string;
	description: string;
	authorId: string;
	visitId?: string | null;
	isVoided?: boolean;
	studyId?: string | null;
	previewUrl?: string | null;
	scanType?: string | null;
}

const TOOTH_STATE_LABELS: Record<string, string> = {
	caries: "кариес",
	pulpitis: "пульпит",
	periodontitis: "периодонтит",
	filled: "пломба / пролечен",
	done: "пломба / пролечен",
	crown: "коронка",
	missing: "отсутствует",
	healthy: "здоров",
	idle: "здоров",
	root_canal_treated: "депульпирован / каналы",
	treatment: "депульпирован / каналы",
	implant: "имплантат",
	planned_implant: "план. имплантат",
	root: "корень",
	retained: "ретинированный",
	extracted: "удален",
	veneer: "винир",
	inlay: "вкладка",
	onlay: "вкладка / накладка",
	bridge: "мостовидный протез",
	bridge_abutment: "опора моста",
	wedge: "клиновидный дефект",
	attrition: "стираемость",
	calculus: "зубной камень",
	crack: "трещина",
	fracture: "перелом / скол",
	resorption: "резорбция",
	defective_restoration: "дефектная реставрация",
	mobility_i: "подвижность I ст.",
	mobility_ii: "подвижность II ст.",
	mobility_iii: "подвижность III ст.",
	mobility_iv: "подвижность IV ст.",
	furcation_i: "фуркация I",
	furcation_ii: "фуркация II",
	furcation_iii: "фуркация III",
};

export function formatToothStateLabel(state: string | null | undefined): string {
	if (!state) return "";
	const s = state.trim();
	if (s.includes("+")) {
		return s
			.split("+")
			.map((part) => {
				const trimmed = part.trim();
				return TOOTH_STATE_LABELS[trimmed.toLowerCase()] ?? trimmed;
			})
			.join(" + ");
	}
	return TOOTH_STATE_LABELS[s.toLowerCase()] ?? s;
}

export function formatToothStateTransition(
	previousState: string | null | undefined,
	newState: string,
	reason: string | null | undefined,
): string {
	const prevLabel = previousState ? formatToothStateLabel(previousState) : null;
	const newLabel = formatToothStateLabel(newState);
	const reasonSuffix = reason ? ` (${reason})` : "";
	if (prevLabel && prevLabel !== newLabel) {
		return `Статус зуба: ${prevLabel} → ${newLabel}${reasonSuffix}`;
	}
	return `Статус зуба: ${newLabel}${reasonSuffix}`;
}

export async function fetchToothHistoryTimeline(
	orgId: string,
	patientId: string,
	toothNum: number,
	log?: FastifyBaseLogger,
	tx?: TenantDb,
): Promise<ToothHistoryTimelineEvent[]> {
	const run = async (txDb: TenantDb): Promise<ToothHistoryTimelineEvent[]> => {
		const events: ToothHistoryTimelineEvent[] = [];

	// 1. Fetch Visit Diaries (Form 043/u) and join with Visit status and Doctor full name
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
			lockedByUserId: visitDiaries.lockedByUserId,
			coSignedByUserId: visitDiaries.coSignedByUserId,
			doctorId: visitDiaries.doctorId,
			doctorFullName: users.fullName,
			visitStatus: visits.status,
		})
		.from(visitDiaries)
		.leftJoin(visits, eq(visits.id, visitDiaries.visitId))
		.leftJoin(users, eq(users.id, visitDiaries.doctorId))
		.where(
			and(
				eq(visitDiaries.patientId, patientId),
				eq(visitDiaries.organizationId, orgId),
			),
		);

	// Match diaries referencing this tooth (single or compound notation)
	const matchingDiaries = diariesWithVisits.filter((d) =>
		isToothReferenced(d.diagnosisTooth, toothNum),
	);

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

		events.push({
			type: "diary",
			date: d.createdAt,
			description: `${prefix}${descParts.join(" | ")} (Версия ${d.version || 1})`,
			authorId: doctorName,
			visitId: d.visitId,
			isVoided,
		});
	}

	// 2. Fetch Diary Revisions (Audit Forensic Log for Form 043/u changes)
	if (matchedDiaryIds.length > 0) {
		try {
			const revisions = await txDb
				.select({
					id: visitDiaryRevisions.id,
					diaryId: visitDiaryRevisions.diaryId,
					revisedAt: visitDiaryRevisions.revisedAt,
					revisionReason: visitDiaryRevisions.revisionReason,
					previousDiagnosisTooth: visitDiaryRevisions.previousDiagnosisTooth,
					previousTreatmentDescription:
						visitDiaryRevisions.previousTreatmentDescription,
					revisedByUserId: visitDiaryRevisions.revisedByUserId,
					authorName: users.fullName,
				})
				.from(visitDiaryRevisions)
				.leftJoin(
					users,
					eq(users.id, visitDiaryRevisions.revisedByUserId),
				)
				.where(
					and(
						eq(visitDiaryRevisions.organizationId, orgId),
						inArray(visitDiaryRevisions.diaryId, matchedDiaryIds),
					),
				);

			for (const rev of revisions) {
				if (isToothReferenced(rev.previousDiagnosisTooth, toothNum)) {
					events.push({
						type: "diary_revision",
						date: rev.revisedAt,
						description: `Ревизия записи: ${rev.revisionReason || "Корректировка дневника"} (ранее: ${rev.previousTreatmentDescription || "нет данных"})`,
						authorId: rev.authorName?.trim() || "Администратор",
					});
				}
			}
		} catch (err) {
			log?.error(
				{ err, patientId, toothNum },
				"[toothHistory] Ошибка чтения ревизий дневника",
			);
			throw err;
		}
	}

	// 3. Fetch Treatment Plan Items
	const planItems = await txDb
		.select({
			createdAt: treatmentPlans.createdAt,
			name: treatmentPlans.name,
			priceId: treatmentPlanItemsNew.priceId,
			phase: treatmentPlanItemsNew.phase,
			quantity: treatmentPlanItemsNew.quantity,
			price: treatmentPlanItemsNew.price,
		})
		.from(treatmentPlanItemsNew)
		.innerJoin(
			treatmentPlans,
			eq(treatmentPlans.id, treatmentPlanItemsNew.planId),
		)
		.where(
			and(
				eq(treatmentPlans.patientId, patientId),
				eq(treatmentPlans.organizationId, orgId),
				eq(treatmentPlanItemsNew.toothNumber, toothNum),
			),
		);

	for (const p of planItems) {
		events.push({
			type: "plan",
			date: p.createdAt,
			description: `План лечения: ${p.name} - ${p.priceId} (Этап ${p.phase}, кол-во: ${p.quantity})`,
			authorId: "План лечения",
		});
	}

	// 4. Fetch Completed Performed Clinical Procedures (treatment_items)
	try {
		const procedures = await txDb
			.select({
				id: treatmentItems.id,
				title: treatmentItems.title,
				status: treatmentItems.status,
				visitId: treatmentItems.visitId,
				toothCode: treatmentItems.toothCode,
				visitSignedAt: visits.signedAt,
				visitCreatedAt: visits.createdAt,
			})
			.from(treatmentItems)
			.leftJoin(visits, eq(visits.id, treatmentItems.visitId))
			.where(
				and(
					eq(treatmentItems.organizationId, orgId),
					eq(treatmentItems.patientId, patientId),
					or(
						eq(treatmentItems.toothCode, String(toothNum)),
						sql`${treatmentItems.toothCode} LIKE ${String(toothNum) + "%"}`,
					),
				),
			);

		for (const proc of procedures) {
			const eventDate =
				proc.visitSignedAt || proc.visitCreatedAt || new Date();
			events.push({
				type: "treatment_procedure",
				date: eventDate,
				description: `Выполненная процедура: ${proc.title} [Статус: ${proc.status}]`,
				authorId: "Клинический протокол",
				visitId: proc.visitId,
			});
		}
	} catch (err) {
		log?.error(
			{ err, patientId, toothNum },
			"[toothHistory] Ошибка чтения процедур treatmentItems",
		);
		throw err;
	}

	// 5. Fetch Append-only Tooth State History
	let historyRows: Array<{
		previousState: string | null;
		newState: string;
		changedAt: Date | string;
		changedByUserId: string | null;
		authorName: string | null;
		reason: string | null;
		visitId: string | null;
	}> = [];

	try {
		historyRows = await txDb
			.select({
				previousState: toothStateHistory.previousState,
				newState: toothStateHistory.newState,
				changedAt: toothStateHistory.changedAt,
				changedByUserId: toothStateHistory.changedByUserId,
				authorName: users.fullName,
				reason: toothStateHistory.reason,
				visitId: toothStateHistory.visitId,
			})
			.from(toothStateHistory)
			.leftJoin(users, eq(users.id, toothStateHistory.changedByUserId))
			.where(
				and(
					eq(toothStateHistory.organizationId, orgId),
					eq(toothStateHistory.patientId, patientId),
					eq(toothStateHistory.toothNumber, toothNum),
				),
			)
			.orderBy(desc(toothStateHistory.changedAt));
	} catch (error) {
		log?.error(
			{ error, patientId, toothNum },
			"[toothHistory] История переходов недоступна",
		);
		throw error;
	}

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
				authorId: row.authorName ?? "Не указан",
				visitId: row.visitId ?? null,
			});
		}
	} else {
		// Fallback to current tooth states
		const states = await txDb
			.select()
			.from(toothStates)
			.where(
				and(
					eq(toothStates.patientId, patientId),
					eq(toothStates.organizationId, orgId),
					eq(toothStates.toothNumber, toothNum),
				),
			)
			.orderBy(desc(toothStates.updatedAt));

		for (const s of states) {
			let endoDetail = "";
			if (s.notes) {
				try {
					const rawJson: unknown = JSON.parse(s.notes);
					const parsed = parsedToothNotesSchema.safeParse(rawJson);
					if (parsed.success && Array.isArray(parsed.data.canals) && parsed.data.canals.length > 0) {
						const canalSummaries = parsed.data.canals
							.map(
								(c) =>
									`${c.canalName ?? "Канал"}: ${c.workingLengthMm ?? "—"}мм`,
							)
							.join(", ");
						endoDetail = ` (Каналы: ${canalSummaries})`;
					}
				} catch (err: unknown) {
					(log ?? toothHistoryLog).warn(
						{ err: safeLogError(err), patientId, toothNum },
						"[toothHistory] Failed to parse tooth state notes JSON",
					);
				}
			}
			events.push({
				type: "state_change",
				date: s.updatedAt || new Date(),
				description: `Текущий статус: ${s.state}${endoDetail} (история до включения журнала не сохранялась)`,
				authorId: "Не указан",
			});
		}
	}

	// 6. Fetch Linked Radiology Studies & X-Ray Scans (Mandate 8e: 1-click RVG/DICOM to FDI)
	try {
		const studies = await txDb
			.select({
				id: imagingStudies.id,
				title: imagingStudies.title,
				kind: imagingStudies.kind,
				modality: imagingStudies.modality,
				toothCode: imagingStudies.toothCode,
				capturedAt: imagingStudies.capturedAt,
				createdAt: imagingStudies.createdAt,
				visitId: imagingStudies.visitId,
				sourceName: imagingStudies.sourceName,
				aiSummary: imagingStudies.aiSummary,
			})
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, orgId),
					eq(imagingStudies.patientId, patientId),
				),
			);

		for (const s of studies) {
			if (isToothReferenced(s.toothCode, toothNum)) {
				const modalityBadge = s.modality || s.kind || "RVG";
				const summaryPart = s.aiSummary ? ` (${s.aiSummary})` : "";
				events.push({
					type: "radiology_scan",
					date: s.capturedAt || s.createdAt,
					description: `Рентген-снимок [${modalityBadge}]: ${s.title}${summaryPart}`,
					authorId: s.sourceName || "Рентген-кабинет",
					visitId: s.visitId,
					studyId: s.id,
					previewUrl: `/api/imaging/studies/${s.id}/file`,
					scanType: s.kind,
				});
			}
		}

		const scans = await txDb
			.select({
				id: xrayScans.id,
				toothCode: xrayScans.toothCode,
				capturedAt: xrayScans.capturedAt,
				createdAt: xrayScans.createdAt,
				visitId: xrayScans.visitId,
				originalFilename: xrayScans.originalFilename,
				aiSummary: xrayScans.aiSummary,
				kind: xrayScans.kind,
				fileUrl: xrayScans.fileUrl,
			})
			.from(xrayScans)
			.where(
				and(
					eq(xrayScans.organizationId, orgId),
					eq(xrayScans.patientId, patientId),
				),
			);

		for (const scan of scans) {
			if (isToothReferenced(scan.toothCode, toothNum)) {
				const summaryPart = scan.aiSummary ? ` (${scan.aiSummary})` : "";
				events.push({
					type: "radiology_scan",
					date: scan.capturedAt || scan.createdAt,
					description: `Визиограф RVG: ${scan.originalFilename || `Прицельный снимок зуба ${toothNum}`}${summaryPart}`,
					authorId: "Визиограф RVG",
					visitId: scan.visitId,
					studyId: scan.id,
					previewUrl: scan.fileUrl || `/api/imaging/studies/${scan.id}/file`,
					scanType: scan.kind,
				});
			}
		}
	} catch (err) {
		log?.error(
			{ err, patientId, toothNum },
			"[toothHistory] Ошибка чтения рентген-снимков",
		);
		throw err;
	}

		// 7. Periodontogram snapshot measurements (PD, BOP, mobility, furcations)
		const perioEvents = await fetchToothPeriodontalEvents(
			orgId,
			patientId,
			toothNum,
			log,
			txDb,
		);
		if (perioEvents.length > 0) {
			events.push(...perioEvents);
		}

		// Sort chronologically descending (newest events first)
		events.sort(
			(a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
		);

		return events;
	};

	return tx ? run(tx) : withTenantReadCtx(orgId, run);
}
