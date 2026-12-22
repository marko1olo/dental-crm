import type { FastifyReply, FastifyRequest } from "fastify";
import { clinicalAdminSecret } from "./authSecret.js";
import { unguardedBypassAllowed } from "./bypass.js";
import { getRequestIdentity, verifyActiveStaffSession } from "./identity.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";

export const denteAdminSecretHeader = "x-dente-admin-secret";

export function configuredSuperadminSecret(): string | null {
	return process.env.DENTE_SUPERADMIN_SECRET?.trim() || null;
}

export async function requireSuperadmin(
	request: FastifyRequest,
	reply: FastifyReply,
	protectedArea = "superadmin action",
): Promise<boolean> {
	const superadminSecret = configuredSuperadminSecret();
	const providedSuperadmin = request.headers["x-dente-superadmin-secret"];
	const candidateSecret = Array.isArray(providedSuperadmin)
		? providedSuperadmin[0]
		: providedSuperadmin;

	if (
		superadminSecret &&
		timingSafeSecretEqual(
			typeof candidateSecret === "string" ? candidateSecret : null,
			superadminSecret,
		)
	) {
		return true;
	}

	const identity = getRequestIdentity(request);
	if (identity.verified && identity.role === "superadmin") {
		if (identity.userId) {
			return await verifyActiveStaffSession(
				request,
				reply,
				identity.organizationId,
				identity.userId,
				identity.sessionId,
			);
		}
		return true;
	}

	if (!superadminSecret) {
		const providedAdminHeader = request.headers[denteAdminSecretHeader];
		if (clinicalAdminSecret() || providedSuperadmin || providedAdminHeader) {
			reply.code(403).send({
				error: "ClinicalAdminSecretRequired",
				message:
					"Требуются права суперадминистратора или отдельный секрет суперадминистратора.",
				protectedArea,
			});
			return false;
		}
		if (unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS")) {
			return true;
		}
		reply.code(503).send({
			error: "ClinicalAdminSecretMissing",
			message:
				"На сервере не задан секрет суперадминистратора для выполнения системной операции.",
			protectedArea,
		});
		return false;
	}

	reply.code(403).send({
		error: "ClinicalAdminSecretRequired",
		message:
			"Требуются права суперадминистратора или действующий секрет администратора.",
		protectedArea,
	});
	return false;
}
