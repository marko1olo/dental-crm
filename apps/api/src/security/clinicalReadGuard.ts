import type { FastifyReply, FastifyRequest } from "fastify";
import { clinicalAdminSecret } from "./authSecret.js";
import {
	isDevelopmentDemoClinicToken,
	isDevelopmentDemoStaffToken,
	unguardedBypassAllowed,
} from "./bypass.js";
import { getRequestIdentity, verifyActiveStaffSession } from "./identity.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";

export const clinicalReadAdminSecretHeader = "x-dente-admin-secret";

function clinicalReadsUnguardedAllowed(): boolean {
	return unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_READS");
}

function clinicalMutationsUnguardedAllowed(): boolean {
	return unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS");
}

function isDemoShowcaseReadTokenRequest(request: FastifyRequest): boolean {
	const clinicHeader = request.headers["x-dente-clinic-token"];
	const clinicToken = Array.isArray(clinicHeader) ? clinicHeader[0] : clinicHeader;
	if (isDevelopmentDemoClinicToken(clinicToken)) {
		return true;
	}
	const staffHeader = request.headers["x-dente-staff-token"];
	const staffToken = Array.isArray(staffHeader) ? staffHeader[0] : staffHeader;
	return isDevelopmentDemoStaffToken(staffToken);
}

export async function requireClinicalReadAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	protectedArea = "clinical read",
): Promise<boolean> {
	if (isDemoShowcaseReadTokenRequest(request)) {
		return true;
	}

	const identity = getRequestIdentity(request);
	if (
		identity.verified &&
		identity.organizationId &&
		(identity.userId || identity.role)
	) {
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

	const adminSecret = clinicalAdminSecret();
	if (!adminSecret) {
		if (clinicalReadsUnguardedAllowed()) return true;
		reply.code(503).send({
			error: "ClinicalReadSecretMissing",
			message:
				"На сервере не задан секрет администратора клиники для просмотра защищенных данных.",
			protectedArea,
		});
		return false;
	}

	const providedSecret = request.headers[clinicalReadAdminSecretHeader];
	const normalizedProvidedSecret = Array.isArray(providedSecret)
		? providedSecret[0]
		: providedSecret;
	if (
		timingSafeSecretEqual(
			typeof normalizedProvidedSecret === "string"
				? normalizedProvidedSecret
				: null,
			adminSecret,
		)
	) {
		return true;
	}

	reply.code(403).send({
		error: "ClinicalReadSecretRequired",
		message:
			"Нужен действующий секрет администратора клиники для просмотра защищенных данных.",
		protectedArea,
	});
	return false;
}

export async function requireClinicalMutationAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	protectedArea = "clinical mutation",
): Promise<boolean> {
	if (isDemoShowcaseReadTokenRequest(request)) {
		return true;
	}

	const identity = getRequestIdentity(request);
	if (
		identity.verified &&
		identity.organizationId &&
		(identity.userId || identity.role)
	) {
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

	const adminSecret = clinicalAdminSecret();
	if (!adminSecret) {
		if (clinicalMutationsUnguardedAllowed()) return true;
		reply.code(503).send({
			error: "ClinicalAdminSecretMissing",
			message:
				"На сервере не задан секрет администратора клиники для изменения защищенных данных.",
			protectedArea,
		});
		return false;
	}

	const providedSecret = request.headers[clinicalReadAdminSecretHeader];
	const normalizedProvidedSecret = Array.isArray(providedSecret)
		? providedSecret[0]
		: providedSecret;
	if (
		timingSafeSecretEqual(
			typeof normalizedProvidedSecret === "string"
				? normalizedProvidedSecret
				: null,
			adminSecret,
		)
	) {
		return true;
	}

	reply.code(403).send({
		error: "ClinicalAdminSecretRequired",
		message:
			"Нужен действующий секрет администратора клиники для изменения защищенных данных.",
		protectedArea,
	});
	return false;
}
