import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { isValidUuid } from "@dental/shared";
import type { TenantDb } from "../../db/client.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { communicationEvents, patients } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { TelephonyGatewayService } from "../../services/telephony/telephonyGatewayService.js";
import {
	normalizePhoneNumber,
} from "../../services/telephony/telephonySecurity.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { telephonyOutboundCallBodySchema } from "./types.js";

const inFlightOutboundDials = new BoundedTtlMap<string, true>({
	maxEntries: 512,
	ttlMs: 120_000,
	touchOnGet: false,
});

export async function telephonyOutboundCallHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: {
		organizationId: string;
		runWriteTx?: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	},
) {
	const paramsObj = request.params && typeof request.params === "object" ? request.params : null;
	const rawOrgId = paramsObj && "organizationId" in paramsObj && typeof paramsObj.organizationId === "string"
		? paramsObj.organizationId
		: undefined;
	let resolvedOrgId = ctx?.organizationId;
	if (!resolvedOrgId) {
		const verified = await requireVerifiedPrincipal(
			request,
			reply,
			{ anyOf: ["communications.write", "schedule.write"] },
			{ requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		);
		if (!verified) return;
		resolvedOrgId = verified.organizationId;
	}

	if (rawOrgId && rawOrgId !== resolvedOrgId) {
		return reply.status(403).send({
			error: "OrganizationMismatch",
			message: "Идентификатор организации в параметрах маршрута не совпадает с авторизованным контекстом клиники",
		});
	}
	const orgId = resolvedOrgId;
	const runWriteTx =
		ctx?.runWriteTx ??
		(<T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> => withTenantWriteCtx(orgId, fn));

	const parsedBody = telephonyOutboundCallBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "InvalidPhoneNumber",
			message: "Некорректные параметры исходящего звонка",
		});
	}

	const body = parsedBody.data;
	const rawPhone = body.phone;
	const cleanDigits = rawPhone.replace(/\D/g, "");
	const isSipExtension = cleanDigits.length === 3 && /^\d{3}$/.test(rawPhone);

	let callerPhone = normalizePhoneNumber(body.phone);
	if (!callerPhone.isValid && isSipExtension) {
		callerPhone = {
			raw: rawPhone,
			cleanDigits,
			e164: cleanDigits,
			national10: cleanDigits,
			isValid: true,
		};
	}

	if (!callerPhone.isValid) {
		return reply.status(400).send({
			error: "InvalidPhoneNumber",
			message: "Некорректный номер телефона для исходящего звонка",
		});
	}

	const patientName = body.patientName?.trim() || "";
	const patientId = body.patientId && isValidUuid(body.patientId) ? body.patientId : null;
	if (patientId) {
		const patientExists = await withTenantReadCtx(orgId, async (tx) => {
			const [row] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.id, patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.limit(1);
			return Boolean(row);
		});
		if (!patientExists) {
			return reply.status(404).send({
				error: "PatientNotFound",
				message: "Пациент не найден в вашей клинике.",
			});
		}
	}

	const rawIdempotencyKey = request.headers["idempotency-key"] || request.headers["x-idempotency-key"];
	const idempotencyKey = typeof rawIdempotencyKey === "string" && rawIdempotencyKey.trim()
		? rawIdempotencyKey.trim()
		: null;
	if (idempotencyKey && !isValidUuid(idempotencyKey)) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID).",
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
		const existingEvent = await withTenantReadCtx(orgId, async (tx) => {
			const [row] = await tx
				.select()
				.from(communicationEvents)
				.where(
					and(
						eq(communicationEvents.organizationId, orgId),
						eq(communicationEvents.idempotencyKey, idempotencyKey),
					),
				)
				.limit(1);
			return row ?? null;
		});
		if (existingEvent) {
			reply.header("idempotency-replayed", "true");
			if (existingEvent.status === "needs_call") {
				return reply.status(422).send({
					success: false,
					error: "TelephonyNotConfigured",
					message: existingEvent.message || "АТС не подключена в клинике",
					callId: existingEvent.providerCallId,
					telephonyConfigured: false,
					replayed: true,
				});
			}
			return reply.status(200).send({
				success: true,
				callId: existingEvent.providerCallId,
				phone: existingEvent.callerPhone,
				patientId: existingEvent.patientId,
				patientName,
				status: "dialing",
				provider: existingEvent.providerName,
				pbxDispatched: true,
				replayed: true,
			});
		}
	}

	const inFlightKey = idempotencyKey ? `${orgId}:${idempotencyKey}` : null;
	if (inFlightKey) {
		if (inFlightOutboundDials.has(inFlightKey)) {
			return reply.status(409).send({
				error: "OutboundCallInFlight",
				message: "Исходящий вызов с этим ключом идемпотентности уже выполняется.",
			});
		}
		inFlightOutboundDials.set(inFlightKey, true);
	}

	let outboundResult: Awaited<ReturnType<typeof TelephonyGatewayService.initiateOutboundCall>>;
	try {
		// Real dispatch to PBX gateway strictly outside PG TX
		outboundResult = await TelephonyGatewayService.initiateOutboundCall({
			organizationId: orgId,
			callerPhone,
			patientId,
			patientName,
			logger: request.log,
		});

		if (!outboundResult.dispatched) {
			await runWriteTx(async (tx) => {
				await tx.insert(communicationEvents).values({
					organizationId: orgId,
					providerCallId: outboundResult.callId,
					providerName: outboundResult.provider,
					patientId,
					callerPhone: callerPhone.e164,
					channel: "phone",
					direction: "outbound",
					status: "needs_call",
					message: `Исходящий вызов на ${callerPhone.e164} отклонён: АТС не подключена`,
					idempotencyKey,
				});
			});

			return reply.status(422).send({
				success: false,
				error: "TelephonyNotConfigured",
				message: outboundResult.error || "АТС не подключена в клинике",
				callId: outboundResult.callId,
				telephonyConfigured: false,
			});
		}

		const callId = outboundResult.callId;

		// In progress call recorded as queued, never fake completed before talk
		await runWriteTx(async (tx) => {
			await tx.insert(communicationEvents).values({
				organizationId: orgId,
				providerCallId: callId,
				providerName: outboundResult.provider,
				patientId,
				callerPhone: callerPhone.e164,
				channel: "phone",
				direction: "outbound",
				status: "queued",
				message: `Исходящий вызов на ${callerPhone.e164} через ${outboundResult.provider}`,
				idempotencyKey,
			});

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(resolvedOrgId, {
					type: "TELEPHONY_OUTBOUND_CALL",
					payload: {
						callId,
						phone: callerPhone.e164,
						patientId,
						patientName,
						status: "dialing",
						provider: outboundResult.provider,
						timestamp: new Date().toISOString(),
					},
				});
			});
		});

		return reply.status(200).send({
			success: true,
			callId,
			phone: callerPhone.e164,
			patientId,
			patientName,
			status: "dialing",
			provider: outboundResult.provider,
			pbxDispatched: true,
		});
	} finally {
		if (inFlightKey) {
			inFlightOutboundDials.delete(inFlightKey);
		}
	}
}

export const telephonyOutboundHandler = telephonyOutboundCallHandler;
