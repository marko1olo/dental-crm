import { scheduleSptRecallBodySchema } from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import { schedulePatientSptRecall } from "../../services/aesthetic/perioTimelineAndRecallService.js";
import {
	fetchPatientLatestPeriodontogram,
	resolvePerioPatientId,
	upsertPatientFullPeriodontogram,
	upsertPatientFullPeriodontogramBodySchema,
} from "../../services/periodontogramService.js";
import {
	getHygieneRecommendations,
	getHygienePlanText,
} from "../../services/periodontogramIndices.js";
import { ensurePeriodontogramClinicalAccess } from "./routesMutationsSites.js";

const PERIO_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
};
const PERIO_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
};
const PERIO_READ_PERMISSION = {
	anyOf: ["clinical.read", "patients.read"],
} as const;
const PERIO_WRITE_PERMISSION = "clinical.write" as const;

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patientParamsSchema = z.object({
	patientId: z.string().trim().min(1),
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPerioError(err: unknown): {
	statusCode?: number | undefined;
	code?: string | undefined;
	message?: string | undefined;
} {
	if (!isPlainRecord(err)) return {};
	const statusCode = Reflect.get(err, "statusCode");
	const code = Reflect.get(err, "code");
	const message = Reflect.get(err, "message");
	return {
		statusCode: typeof statusCode === "number" ? statusCode : undefined,
		code: typeof code === "string" ? code : undefined,
		message: typeof message === "string" ? message : undefined,
	};
}

function parseStrictPsrCode(raw: unknown): number | null {
	if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 4) {
		return raw;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (/^[0-4]$/.test(trimmed)) {
			return Number.parseInt(trimmed, 10);
		}
	}
	return null;
}

function handlePerioMutationError(err: unknown, reply: FastifyReply): boolean {
	const e = readPerioError(err);
	if (e.statusCode === 404 || e.code === "PatientNotFound" || e.code === "VisitNotFound") {
		reply.code(404).send({
			error: e.code === "VisitNotFound" ? "VisitNotFound" : "PatientNotFound",
			message: e.message || (e.code === "VisitNotFound" ? "Визит не найден" : "Пациент не найден"),
		});
		return true;
	}
	if (e.statusCode === 400 || e.code === "InvalidPatientId") {
		reply.code(400).send({
			error: "InvalidPatientId",
			message: e.message || "Некорректный идентификатор пациента",
		});
		return true;
	}
	return false;
}

export async function registerPatientPeriodontogramRoutes(
	app: FastifyInstance,
	demoOptions?: { readonly allowSyntheticDemoIds?: boolean | undefined },
) {
	const handleGet = async (
		orgId: string,
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const paramsParsed = patientParamsSchema.safeParse(request.params);
		if (!paramsParsed.success) {
			return reply.code(400).send({
				error: "InvalidPatientId",
				message: "Некорректный идентификатор пациента",
			});
		}
		const rawPatientId = paramsParsed.data.patientId;

		let patientId: string;
		let data: Awaited<ReturnType<typeof fetchPatientLatestPeriodontogram>>;
		try {
			const resolvedPatientId = await resolvePerioPatientId(
				orgId,
				rawPatientId,
				tx,
				demoOptions,
			);
			const latestData = await fetchPatientLatestPeriodontogram(
				orgId,
				resolvedPatientId,
				tx,
			);
			patientId = resolvedPatientId;
			data = latestData;
		} catch (err: unknown) {
			const e = readPerioError(err);
			if (e.statusCode === 404 || e.code === "PatientNotFound") {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: e.message || "Пациент не найден",
				});
			}
			if (e.statusCode === 400 || e.code === "InvalidPatientId") {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: e.message || "Некорректный идентификатор пациента",
				});
			}
			throw err;
		}

		if (!data) {
			return reply.send({ success: true, data: null });
		}

		// Связка с рекомендациями гигиены по коду PSR
		const dataIndices =
			data && typeof data === "object" && "indices" in data && isPlainRecord(data.indices)
				? data.indices
				: null;
		const psrCode = parseStrictPsrCode(dataIndices?.psr);
		const hasAsterisk = Boolean(dataIndices?.hasAsterisk);
		const hygieneRecommendations =
			psrCode !== null ? getHygieneRecommendations(psrCode, hasAsterisk) : [];
		const hygienePlan =
			psrCode !== null ? getHygienePlanText(psrCode, hasAsterisk) : "";

		return reply.send({
			success: true,
			data: {
				...data,
				patientId,
				psrCode,
				hygieneRecommendations,
				hygienePlan,
			},
		});
	};

	const handlePost = async (
		orgId: string,
		userId: string | null,
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const paramsParsed = patientParamsSchema.safeParse(request.params);
		if (!paramsParsed.success) {
			return reply.code(400).send({
				error: "InvalidPatientId",
				message: "Некорректный идентификатор пациента",
			});
		}
		const rawPatientId = paramsParsed.data.patientId;

		const rawIdemHeader = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
		const idempotencyKey = typeof rawIdemHeader === "string" ? rawIdemHeader : undefined;
		if (idempotencyKey) {
			if (!UUID_REGEX.test(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);
		}

		const parsedBody = upsertPatientFullPeriodontogramBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректное тело запроса сохранения пародонтограммы",
				details: parsedBody.error.format(),
			});
		}
		const body = parsedBody.data;
		const recordedByUserId = userId;

		const rawIndices = isPlainRecord(body.indices) ? body.indices : undefined;
		const rawPsrData = isPlainRecord(rawIndices?.psrData)
			? rawIndices.psrData
			: isPlainRecord(body.psrData)
				? body.psrData
				: undefined;

		const resolvedPatientId = await resolvePerioPatientId(
			orgId,
			rawPatientId,
			tx,
			demoOptions,
		);
		const upsertResult = await upsertPatientFullPeriodontogram({
			orgId,
			patientId: resolvedPatientId,
			rawPatientId,
			recordedByUserId,
			visitId: typeof body.visitId === "string" && body.visitId.trim() ? body.visitId.trim() : undefined,
			teeth: body.teeth,
			sites: body.sites,
			notes: typeof body.notes === "string" ? body.notes : undefined,
			status: body.status === "closed" ? "closed" : "draft",
			autoClose: Boolean(body.autoClose),
			psrData: rawPsrData,
			tx,
			demoOptions,
		});
		const patientId = resolvedPatientId;
		const result = upsertResult;

		// Расчет рекомендаций гигиены
		const resIndices =
			result && typeof result === "object" && "indices" in result && isPlainRecord(result.indices)
				? result.indices
				: null;
		const psrCode = parseStrictPsrCode(resIndices?.psr ?? body.psrCode);
		const hasAsterisk = Boolean(resIndices?.hasAsterisk ?? body.hasAsterisk);
		const hygieneRecommendations =
			psrCode !== null ? getHygieneRecommendations(psrCode, hasAsterisk) : [];
		const hygienePlan =
			psrCode !== null ? getHygienePlanText(psrCode, hasAsterisk) : "";

		return reply.send({
			success: true,
			data: {
				...result,
				patientId,
				psrCode,
				hygieneRecommendations,
				hygienePlan,
			},
		});
	};

	// Единый SSOT роут: /api/periodontogram/:patientId
	for (const path of ["/api/periodontogram/:patientId"] as const) {
		defineTenantQuery(app, {
			path,
			permission: PERIO_READ_PERMISSION,
			authOptions: PERIO_READ_AUTH,
			handler: async ({ principal, organizationId, tx, request, reply }) => {
				if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.read")) return undefined;
				return handleGet(organizationId, tx, request, reply);
			},
		});
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: PERIO_WRITE_PERMISSION,
			authOptions: PERIO_WRITE_AUTH,
			idempotency: "optional_header",
			onHandlerError: handlePerioMutationError,
			execute: async ({ principal, organizationId, tx, request, reply }) => {
				if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.write")) return undefined;
				return handlePost(organizationId, principal.userId ?? null, tx, request, reply);
			},
		});
	}

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/periodontogram/:patientId/schedule-spt-recall",
		permission: PERIO_WRITE_PERMISSION,
		authOptions: PERIO_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: patientParamsSchema,
		bodySchema: scheduleSptRecallBodySchema,
		validationErrorMessage: "Некорректные параметры напоминания",
		onHandlerError: handlePerioMutationError,
		execute: async ({ principal, organizationId, tx, params, body, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.write")) return undefined;
			const resolvedPatientId = await resolvePerioPatientId(
				organizationId,
				params.patientId,
				tx,
				demoOptions,
			);
			const scheduled = await schedulePatientSptRecall(
				tx,
				organizationId,
				resolvedPatientId,
				body,
			);
			return reply.code(201).send({ success: true, data: scheduled });
		},
	});
}
