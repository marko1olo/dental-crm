import type { FastifyRequest } from "fastify";
import {
	DEMO_SHOWCASE_ORG_ID,
	DEMO_DOCTOR_1_ID,
	DEMO_DOCTOR_ORTHOPEDIST_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_DOCTOR_SURGEON_ID,
	DEMO_OWNER_ID,
	DEMO_ADMIN_ID,
} from "@dental/shared";
import { clinicalAdminSecret } from "../authSecret.js";
import {
	isDevelopmentDemoClinicToken,
	isDevelopmentDemoShowcaseAllowed,
	isDevelopmentDemoStaffToken,
	unguardedBypassAllowed,
} from "../bypass.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import {
	type IdentityRejection,
	type RequestIdentity,
} from "./identityTypes.js";

export function headerValue(request: FastifyRequest, name: string): string | null {
	const raw = request.headers[name];
	const value = Array.isArray(raw) ? raw[0] : raw;
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function devHeaderOrgAllowed(): boolean {
	return unguardedBypassAllowed("DENTE_DEV_ALLOW_HEADER_ORG");
}

const READ_ONLY_METHODS: ReadonlySet<string> = new Set([
	"GET",
	"HEAD",
	"OPTIONS",
]);

export function isStateChangingRequest(request: FastifyRequest): boolean {
	const method =
		typeof request.method === "string"
			? request.method.trim().toUpperCase()
			: "";
	if (!method) return true;
	return !READ_ONLY_METHODS.has(method);
}

export function serverAcceptsNetworkConnections(request: FastifyRequest): boolean {
	const httpServer = request.server?.server;
	if (!httpServer || typeof httpServer.listening !== "boolean") return true;
	return httpServer.listening;
}

export function unverifiedOrganizationUsable(request: FastifyRequest): boolean {
	if (!isStateChangingRequest(request)) return true;
	return !serverAcceptsNetworkConnections(request);
}

export function identityRejectionOf(
	request: FastifyRequest,
): IdentityRejection | null {
	return request.__denteIdentityRejection ?? null;
}

export function setIdentityRejection(
	request: FastifyRequest,
	rejection: IdentityRejection,
): void {
	request.__denteIdentityRejection = rejection;
}

export function looksLikeDemoToken(token: string | null | undefined): boolean {
	if (typeof token !== "string") return false;
	const trimmed = token.trim();
	return (
		trimmed.startsWith("demo-showcase-token") ||
		trimmed.startsWith("demo-showcase-clinic-token") ||
		trimmed.startsWith("demo-showcase-staff-token") ||
		trimmed.startsWith("demo-token-")
	);
}

export function resolveDemoTokenIdentity(
	clinicToken: string | null,
	staffToken: string | null,
): Partial<RequestIdentity> | null {
	if (!isDevelopmentDemoShowcaseAllowed()) {
		return null;
	}

	const isDemoClinicToken = isDevelopmentDemoClinicToken(clinicToken);
	const isDemoStaffToken = isDevelopmentDemoStaffToken(staffToken);

	if (!isDemoClinicToken && !isDemoStaffToken) {
		return null;
	}

	if (!isDemoStaffToken) {
		return {
			organizationId: DEMO_SHOWCASE_ORG_ID,
			userId: null,
			role: null,
			fullName: null,
			sessionId: null,
			verified: true,
		};
	}

	const roleHint = (staffToken ?? "")
		.replace("demo-showcase-staff-token-", "")
		.replace("demo-token-", "")
		.toLowerCase()
		.trim();

	let userId = DEMO_DOCTOR_1_ID;
	let role = "doctor";
	let fullName = "Д-р Соколов А. В.";

	if (roleHint === "orthopedist") {
		userId = DEMO_DOCTOR_ORTHOPEDIST_ID;
		role = "doctor";
		fullName = "Д-р Орлов А. В.";
	} else if (roleHint === "orthodontist") {
		userId = DEMO_DOCTOR_2_ID;
		role = "doctor";
		fullName = "Д-р Морозова Е. И.";
	} else if (roleHint === "surgeon") {
		userId = DEMO_DOCTOR_SURGEON_ID;
		role = "doctor";
		fullName = "Д-р Громов К. Д.";
	} else if (roleHint === "owner") {
		userId = DEMO_OWNER_ID;
		role = "owner";
		fullName = "Д-р Воронов М. С.";
	} else if (roleHint === "admin" || roleHint === "administrator") {
		userId = DEMO_ADMIN_ID;
		role = "administrator";
		fullName = "Смирнова А. П.";
	} else if (roleHint === "marketer" || roleHint === "marketing") {
		userId = "01a00000-0000-0000-0003-000000000006";
		role = "marketer";
		fullName = "Маркетолог Демо";
	} else if (roleHint === "receptionist") {
		userId = "01a00000-0000-0000-0003-000000000007";
		role = "receptionist";
		fullName = "Регистратор Демо";
	}

	return {
		organizationId: DEMO_SHOWCASE_ORG_ID,
		userId,
		role,
		fullName,
		sessionId: null,
		verified: true,
	};
}

/**
 * Чистая проверка явного заголовка административного секрета без мутации
 * идентичности запроса. Никогда не подставляет userId / role / authMode.
 */
export function hasExplicitValidAdminSecret(request: FastifyRequest): boolean {
	const adminSecretHeader =
		headerValue(request, "x-dente-admin-secret") ??
		headerValue(request, "x-admin-secret");

	if (!adminSecretHeader) return false;

	const configuredSecret = clinicalAdminSecret();
	return Boolean(
		configuredSecret &&
			timingSafeSecretEqual(adminSecretHeader, configuredSecret),
	);
}
