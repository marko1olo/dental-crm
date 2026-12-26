import {
	acceptVisitDraftResponseSchema,
	acceptVisitDraftSchema,
} from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { VerifiedPrincipal } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import { ensureClinicalStaffAccess } from "../../security/tenantContext.js";
import {
	acceptVisitDraftInDb,
	VisitSignedResponseIncompleteError,
} from "../../db/visitsQuery.js";
import { executeVisitCompletionSideEffects } from "./visitCompletionEffects.js";
import {
	noActiveVisitId,
	parseVisitPayload,
	sendNoActiveVisitRefusal,
	sendVisitDraftMutationError,
	visitDraftAcceptResponseIncompleteMessage,
	visitDraftAcceptValidationMessage,
	visitRequestBody,
} from "./visitErrors.js";

export async function handleAcceptVisitDraft(
	principal: VerifiedPrincipal | null,
	orgId: string,
	tx: TenantDb,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	if (!ensureClinicalStaffAccess(request, reply, "подписанию черновика приёма")) return;
	const rawVisitId =
		typeof request.params === "object" && request.params !== null
			? Reflect.get(request.params, "visitId")
			: undefined;
	const visitId = typeof rawVisitId === "string" ? rawVisitId : "";

	if (visitId === noActiveVisitId) {
		return sendNoActiveVisitRefusal(reply, "accept");
	}
	const outcome = parseVisitPayload(
		acceptVisitDraftSchema,
		{ ...visitRequestBody(request.body), visitId },
		visitDraftAcceptValidationMessage,
		reply,
	);
	if (!outcome.ok) return outcome.refusal;

	let result: Awaited<ReturnType<typeof acceptVisitDraftInDb>>;
	try {
		if (process.env.DENTAL_MOCK_ACCEPT_VISIT_DRAFT_ERROR) {
			throw new Error(process.env.DENTAL_MOCK_ACCEPT_VISIT_DRAFT_ERROR);
		}
		result = await acceptVisitDraftInDb(orgId, outcome.data, tx);
		if (result?.visit) {
			await executeVisitCompletionSideEffects({
				orgId,
				visit: result.visit,
				doctorId: principal?.userId ?? request.user?.id ?? null,
				log: request.log,
				tx,
			});
		}
	} catch (error) {
		if (error instanceof VisitSignedResponseIncompleteError) {
			request.log.error(
				{
					visitId: error.acceptedVisitId,
					revision: error.newRevision,
					cause: error.cause,
				},
				"Прием подписан, но слой доступа не собрал ответ по контракту acceptVisitDraftResponseSchema",
			);
			reply.code(500);
			return {
				error: "VisitDraftAcceptResponseIncomplete",
				reason: "visit_signed_response_incomplete",
				visitId: error.acceptedVisitId,
				revision: error.newRevision,
				message: visitDraftAcceptResponseIncompleteMessage,
			};
		}
		return sendVisitDraftMutationError(error, reply, "accept");
	}

	const response = acceptVisitDraftResponseSchema.safeParse(result);
	if (!response.success) {
		request.log.error(
			{
				visitId: result.visit.id,
				revision: result.visit.revision,
				issues: response.error.issues,
			},
			"Прием подписан, но ответ маршрута не собран по контракту acceptVisitDraftResponseSchema",
		);
		reply.code(500);
		return {
			error: "VisitDraftAcceptResponseIncomplete",
			reason: "visit_signed_response_incomplete",
			visitId: result.visit.id,
			revision: result.visit.revision,
			message: visitDraftAcceptResponseIncompleteMessage,
		};
	}
	return response.data;
}
