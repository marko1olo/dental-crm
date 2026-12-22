import {
	type VisitDraftAutosave,
	visitDraftAutosaveRequestSchema,
	visitDraftAutosaveResponseSchema,
	visitDraftAutosaveSchema,
} from "@dental/shared";
import { safeLogError } from "../../observability/logger.js";
import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/rls.js";
import { ensureClinicalStaffAccess } from "../../security/tenantContext.js";
import * as schema from "../../db/schema.js";
import {
	getVisitDraftAutosaveFromDb,
	upsertVisitDraftAutosaveInDb,
} from "../../db/visitsQuery.js";
import {
	noActiveVisitId,
	parseVisitPayload,
	sendNoActiveVisitRefusal,
	sendVisitDraftMutationError,
	visitDraftAutosaveValidationMessage,
	visitDraftNotFoundMessage,
	visitDraftSignedNoDraftMessage,
	visitDraftVoidedNoDraftMessage,
	visitRequestBody,
} from "./visitErrors.js";

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

function isNoActiveOrNilVisitId(visitId: string): boolean {
	const normalized = visitId.trim().toLowerCase();
	return !normalized || normalized === noActiveVisitId || normalized === NIL_UUID;
}

function readVisitIdParam(request: FastifyRequest): string {
	if (typeof request.params !== "object" || request.params === null) return "";
	const value = Reflect.get(request.params, "visitId");
	return typeof value === "string" ? value : "";
}

export async function handleGetVisitDraft(
	orgId: string,
	tx: TenantDb,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	if (!ensureClinicalStaffAccess(request, reply, "черновику приёма")) return;
	const visitId = readVisitIdParam(request);

	const trimmedVisitId = visitId.trim();
	if (isNoActiveOrNilVisitId(trimmedVisitId)) {
		return visitDraftAutosaveResponseSchema.parse({ serverDraft: null });
	}

	if (!UUID_PATTERN.test(trimmedVisitId)) {
		reply.code(400);
		return {
			error: "VisitValidationError",
			reason: "invalid_uuid",
			message: "Некорректный идентификатор приёма (ожидается UUID).",
		};
	}

	try {
		const lookup = await getVisitDraftAutosaveFromDb(orgId, trimmedVisitId, tx);
		const visit =
			lookup.outcome === "no_draft"
				? await tx
						.select()
						.from(schema.visits)
						.where(
							and(
								eq(schema.visits.id, trimmedVisitId),
								eq(schema.visits.organizationId, orgId),
							),
						)
						.limit(1)
						.then((rows) => rows[0] ?? null)
				: null;
		if (lookup.outcome === "visit_absent") {
			reply.code(404);
			return {
				error: "VisitNotFound",
				reason: "visit_not_found",
				message: visitDraftNotFoundMessage,
			};
		}
		if (lookup.outcome === "no_draft") {
			if (!visit) {
				reply.code(404);
				return {
					error: "VisitNotFound",
					reason: "visit_not_found",
					message: visitDraftNotFoundMessage,
				};
			}

			const parsedExistingDraft = visitDraftAutosaveSchema.safeParse(
				visit.draftAutosave,
			);
			const existingDraft: VisitDraftAutosave | null = parsedExistingDraft.success
				? parsedExistingDraft.data
				: null;
			const serverDraft: VisitDraftAutosave = existingDraft ?? {
				visitId: visit.id,
				patientId: visit.patientId,
				selectedSpecialty: "therapist",
				transcript: visit.transcript || "",
				draft: {
					warnings: [
						lookup.status === "signed"
							? "Приём подписан врачом (режим только для чтения)."
							: "Приём аннулирован (режим только для чтения).",
					],
					complaint: visit.complaint || "",
					anamnesis: visit.anamnesis || "",
					objectiveStatus: visit.objectiveStatus || "",
					diagnosis: visit.diagnosis || "",
					treatmentPlan: visit.treatmentPlan || "",
				},
				baseRevision: visit.revision,
				clientDraftId: null,
				clientSavedAt: null,
				serverSavedAt: (visit.signedAt ?? visit.updatedAt ?? new Date()).toISOString(),
				transcriptHash: "",
				hygieneIndices:
					typeof visit.hygieneIndices === "object" &&
					visit.hygieneIndices !== null &&
					!Array.isArray(visit.hygieneIndices)
						? Object.fromEntries(Object.entries(visit.hygieneIndices))
						: null,
			};

			return visitDraftAutosaveResponseSchema.parse({
				serverDraft,
				error: lookup.status === "signed" ? "VisitDraftSigned" : "VisitDraftVoided",
				reason: lookup.status === "signed" ? "visit_signed" : "visit_voided",
				message:
					lookup.status === "signed"
						? visitDraftSignedNoDraftMessage
						: visitDraftVoidedNoDraftMessage,
			});
		}
		return visitDraftAutosaveResponseSchema.parse({
			serverDraft: lookup.serverDraft,
		});
	} catch (error) {
		request.log.error({ err: safeLogError(error) }, "Ошибка получения черновика приёма");
		reply.code(500);
		return {
			error: "InternalServerError",
			message: "Не удалось загрузить черновик приёма.",
		};
	}
}

export async function handlePutVisitDraft(
	orgId: string,
	tx: TenantDb,
	request: FastifyRequest,
	reply: FastifyReply,
	deps?: {
		upsertVisitDraftAutosave?: typeof upsertVisitDraftAutosaveInDb | undefined;
	},
) {
	if (!ensureClinicalStaffAccess(request, reply, "черновику приёма")) return;
	const visitId = readVisitIdParam(request);
	const trimmedVisitId = visitId.trim();

	if (isNoActiveOrNilVisitId(trimmedVisitId)) {
		return sendNoActiveVisitRefusal(reply, "autosave");
	}
	const outcome = parseVisitPayload(
		visitDraftAutosaveRequestSchema,
		{ ...visitRequestBody(request.body), visitId: trimmedVisitId },
		visitDraftAutosaveValidationMessage,
		reply,
	);
	if (!outcome.ok) return outcome.refusal;

	const upsertDraft = deps?.upsertVisitDraftAutosave ?? upsertVisitDraftAutosaveInDb;
	try {
		const serverDraft = await upsertDraft(
			orgId,
			outcome.data,
			tx,
		);
		return visitDraftAutosaveResponseSchema.parse({ serverDraft });
	} catch (error) {
		return sendVisitDraftMutationError(error, reply, "autosave");
	}
}
