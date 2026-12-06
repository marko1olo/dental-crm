import { and, asc, eq } from "drizzle-orm";
import type {
	AmbientEvidenceCreateBatchRequest,
	AmbientEvidenceItemDto,
} from "@dental/shared";
import { visits } from "../../db/schema/clinical/visitsSchema.js";
import { visitAmbientEvidence } from "../../db/schema/v2v5ClinicalAiBrain.js";
import type { TenantDb } from "../../db/rls.js";

function mapAmbientEvidenceRow(
	row: typeof visitAmbientEvidence.$inferSelect,
): AmbientEvidenceItemDto {
	const numericConfidence = Number(row.confidence);
	return {
		id: row.id,
		visitId: row.visitId,
		diaryField: row.diaryField,
		targetEntityType: row.targetEntityType,
		targetEntityId: row.targetEntityId,
		transcriptChunkId: row.transcriptChunkId,
		speakerRole: row.speakerRole,
		quoteText: row.quoteText,
		startMs: row.startMs,
		endMs: row.endMs,
		confidence: Number.isFinite(numericConfidence) ? numericConfidence : 0.9,
		createdAt: row.createdAt.toISOString(),
	};
}

export async function listVisitAmbientEvidence(
	tx: TenantDb,
	organizationId: string,
	visitId: string,
): Promise<AmbientEvidenceItemDto[]> {
	const rows = await tx
		.select()
		.from(visitAmbientEvidence)
		.where(
			and(
				eq(visitAmbientEvidence.organizationId, organizationId),
				eq(visitAmbientEvidence.visitId, visitId),
			),
		)
		.orderBy(asc(visitAmbientEvidence.startMs), asc(visitAmbientEvidence.createdAt))
		.limit(500);

	return rows.map(mapAmbientEvidenceRow);
}

export async function recordVisitAmbientEvidenceBatch(
	tx: TenantDb,
	organizationId: string,
	input: AmbientEvidenceCreateBatchRequest,
): Promise<AmbientEvidenceItemDto[]> {
	const visitRows = await tx
		.select({ id: visits.id })
		.from(visits)
		.where(
			and(
				eq(visits.organizationId, organizationId),
				eq(visits.id, input.visitId),
			),
		)
		.limit(1);

	if (!visitRows[0]) {
		throw new Error("VISIT_NOT_FOUND");
	}

	const inserted = await tx
		.insert(visitAmbientEvidence)
		.values(
			input.items.map((item) => ({
				organizationId,
				visitId: input.visitId,
				diaryField: item.diaryField,
				targetEntityType: item.targetEntityType ?? null,
				targetEntityId: item.targetEntityId ?? null,
				transcriptChunkId: item.transcriptChunkId,
				speakerRole: item.speakerRole,
				quoteText: item.quoteText.trim(),
				startMs: item.startMs,
				endMs: item.endMs,
				confidence: item.confidence.toFixed(3),
			})),
		)
		.returning();

	return inserted.map(mapAmbientEvidenceRow);
}
