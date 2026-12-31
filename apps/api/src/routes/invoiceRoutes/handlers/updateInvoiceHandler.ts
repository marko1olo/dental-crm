import { isValidUuid, kopecksToRubles } from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { patientInvoices } from "../../../db/schema/billing.js";
import { requireClinicalMutationContext } from "../../../security/tenantContext.js";
import { updateInvoiceSchema } from "../types.js";

function readInvoiceIdParam(params: unknown): string {
	if (typeof params !== "object" || params === null) return "";
	const raw = Reflect.get(params, "id");
	return typeof raw === "string" ? raw.trim() : "";
}

const IMMUTABLE_INVOICE_STATUSES = new Set([
	"paid",
	"paid_warranty",
	"partially_paid",
	"refunded",
	"partially_refunded",
	"voided",
	"cancelled",
	"canceled",
]);

const ALLOWED_MANUAL_INVOICE_TRANSITIONS: Readonly<Record<string, ReadonlySet<string>>> = {
	draft: new Set(["draft", "issued", "voided", "cancelled"]),
	issued: new Set(["issued", "voided", "cancelled"]),
};

function serializeInvoiceSnapshot(row: typeof patientInvoices.$inferSelect) {
	const totalKopecks = requireSafeKopecksNumber(
		row.totalPriceKopecks ?? 0n,
		"patientInvoices.totalPriceKopecks",
	);
	return {
		id: row.id,
		organizationId: row.organizationId,
		patientId: row.patientId,
		visitId: row.visitId ?? null,
		treatmentPlanId: row.treatmentPlanId ?? null,
		totalAmountKopecks: totalKopecks,
		totalAmountRub: kopecksToRubles(totalKopecks),
		status: row.status,
		version: row.version,
		issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
		paidAt: row.paidAt ? row.paidAt.toISOString() : null,
		updatedAt: row.updatedAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
	};
}

export async function handleUpdateInvoice(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	if (reply.sent) return;
	const context = await requireClinicalMutationContext(request, reply, "invoice update");
	if (!context) return;
	const orgId = context.organizationId;

	const id = readInvoiceIdParam(request.params);
	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор счёта.",
		});
	}

	const parsedBody = updateInvoiceSchema.safeParse(request.body);
	if (!parsedBody.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные данные обновления счёта.",
			details: parsedBody.error.issues,
		});
	}

	const body = parsedBody.data;
	const headerUnmodified =
		typeof request.headers["if-unmodified-since"] === "string"
			? request.headers["if-unmodified-since"].trim()
			: undefined;
	const expectedUpdatedAtRaw = body.expectedUpdatedAt ?? headerUnmodified;
	let expectedUpdatedAtMs: number | null = null;
	if (expectedUpdatedAtRaw && expectedUpdatedAtRaw.length > 0) {
		const parsedMs = Date.parse(expectedUpdatedAtRaw);
		if (Number.isNaN(parsedMs)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат expectedUpdatedAt.",
			});
		}
		expectedUpdatedAtMs = parsedMs;
	}

	const txResult = await withTenantWriteCtx(orgId, async (tx) => {
		const [currentRow] = await tx
			.select()
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, id),
					eq(patientInvoices.organizationId, orgId),
				),
			)
			.orderBy(asc(patientInvoices.id))
			.for("update");

		if (!currentRow) {
			return { kind: "not_found" as const };
		}

		if (expectedUpdatedAtMs !== null) {
			const currentMs = currentRow.updatedAt.getTime();
			if (currentMs !== expectedUpdatedAtMs) {
				const snapshot = serializeInvoiceSnapshot(currentRow);
				return {
					kind: "conflict" as const,
					serverEntity: snapshot,
					serverUpdatedAt: snapshot.updatedAt,
				};
			}
		}

		if (IMMUTABLE_INVOICE_STATUSES.has((currentRow.status ?? "").trim().toLowerCase())) {
			return {
				kind: "immutable" as const,
				message: "Нельзя изменять оплаченный, частично оплаченный, возвращённый или отменённый счёт.",
			};
		}

		if (body.status !== undefined && body.status !== currentRow.status) {
			const allowedNext = ALLOWED_MANUAL_INVOICE_TRANSITIONS[currentRow.status];
			if (!allowedNext || !allowedNext.has(body.status)) {
				return {
					kind: "immutable" as const,
					message: `Переход статуса счёта из '${currentRow.status}' в '${body.status}' вручную запрещён — используйте кассовые операции.`,
				};
			}
		}

		if (
			body.totalPriceKopecks !== undefined &&
			currentRow.status !== "draft"
		) {
			return {
				kind: "immutable" as const,
				message: "Сумму можно редактировать только у счёта в статусе черновика.",
			};
		}

		const now = new Date();
		const patch: {
			status?: string;
			visitId?: string | null;
			totalPriceKopecks?: bigint;
			issuedAt?: Date | null;
			updatedAt: Date;
			version: number;
		} = {
			updatedAt: now,
			version: (currentRow.version ?? 1) + 1,
		};

		if (body.status !== undefined) {
			patch.status = body.status;
			if (body.status === "issued" && !currentRow.issuedAt) {
				patch.issuedAt = now;
			}
		}
		if (body.visitId !== undefined) {
			patch.visitId = body.visitId;
		}
		if (body.totalPriceKopecks !== undefined) {
			patch.totalPriceKopecks = BigInt(body.totalPriceKopecks);
		}

		const [updatedRow] = await tx
			.update(patientInvoices)
			.set({
				...patch,
				version: sql`${patientInvoices.version} + 1`,
			})
			.where(
				and(
					eq(patientInvoices.id, id),
					eq(patientInvoices.organizationId, orgId),
				),
			)
			.returning();

		if (!updatedRow) {
			return { kind: "not_found" as const };
		}

		return {
			kind: "ok" as const,
			invoice: serializeInvoiceSnapshot(updatedRow),
		};
	});

	if (txResult.kind === "not_found") {
		return reply.code(404).send({
			error: "InvoiceNotFound",
			message: `Счёт с идентификатором '${id}' не найден.`,
		});
	}

	if (txResult.kind === "conflict") {
		return reply.code(409).send({
			ok: false,
			code: "CONFLICT",
			error: "CONFLICT",
			message:
				"Счёт был изменён другим пользователем. Обновите данные и повторите сохранение.",
			serverEntity: txResult.serverEntity,
			serverUpdatedAt: txResult.serverUpdatedAt,
		});
	}

	if (txResult.kind === "immutable") {
		return reply.code(409).send({
			ok: false,
			code: "INVOICE_IMMUTABLE",
			error: "InvoiceImmutable",
			message: txResult.message,
		});
	}

	return reply.code(200).send({
		success: true,
		invoice: txResult.invoice,
		...txResult.invoice,
	});
}
