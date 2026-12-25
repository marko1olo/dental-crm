/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftCloseBatchHandler.ts
 * Обработчик закрытия смены и фиксации журналов СанПиН.
 * Мандат 8b: строго <= 120 строк.
 */

import crypto from "node:crypto";
import { resolveValidIanaTimeZone } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { onTenantTxCommit } from "../../../db/rls.js";
import { users } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";
import { saveShiftAutoclaveRecords } from "./shiftCloseAutoclaveSaver.js";
import { saveShiftBactericidalRecords } from "./shiftCloseBactericidalSaver.js";
import { saveShiftMicroclimateRecords } from "./shiftCloseMicroclimateSaver.js";
import { saveShiftPsoRecords } from "./shiftClosePsoSaver.js";
import { saveShiftWasteRecords } from "./shiftCloseWasteSaver.js";

const sanpinShiftCloseBodySchema = z
	.object({
		shiftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		responsibleStaffName: z.string().trim().max(200).optional(),
		operatorStaffFullName: z.string().trim().max(200).optional(),
		digitalStampHash: z.string().trim().max(200).optional(),
		psoRecords: z.array(z.record(z.string(), z.unknown())).optional(),
		psoBatches: z.array(z.record(z.string(), z.unknown())).optional(),
		autoclaveCycles: z.array(z.record(z.string(), z.unknown())).optional(),
		sterilizationRecords: z.array(z.record(z.string(), z.unknown())).optional(),
		form257Records: z.array(z.record(z.string(), z.unknown())).optional(),
		form257: z.array(z.record(z.string(), z.unknown())).optional(),
		wasteRecords: z.array(z.record(z.string(), z.unknown())).optional(),
		waste: z.record(z.string(), z.unknown()).optional(),
		microclimateRecords: z.array(z.record(z.string(), z.unknown())).optional(),
		microclimate: z.record(z.string(), z.unknown()).optional(),
		bactericidalRecords: z.array(z.record(z.string(), z.unknown())).optional(),
		bactericidalLogs: z.array(z.record(z.string(), z.unknown())).optional(),
		bactericidalIrradiatorLogs: z.array(z.record(z.string(), z.unknown())).optional(),
	})
	.strict();

function isValidCalendarDateYmd(dateStr: string): boolean {
	const [y, m, d] = dateStr.split("-").map((v) => Number.parseInt(v, 10));
	if (!y || !m || !d) return false;
	const probe = new Date(Date.UTC(y, m - 1, d));
	return (
		probe.getUTCFullYear() === y &&
		probe.getUTCMonth() === m - 1 &&
		probe.getUTCDate() === d
	);
}

export async function handlePostSanpinShiftClose({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsedBody = sanpinShiftCloseBodySchema.safeParse(req.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры закрытия смены СанПиН.",
			details: parsedBody.error.issues,
		});
	}
	const bodyData = parsedBody.data;
	const dateStr = bodyData.shiftDate ?? bodyData.date;
	if (!dateStr || !isValidCalendarDateYmd(dateStr)) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Необходимо указать корректную дату смены (shiftDate или date в формате YYYY-MM-DD)",
		});
	}

	const operatorId = principal?.userId || null;
	let operatorName = (bodyData.responsibleStaffName || bodyData.operatorStaffFullName || "").trim();
	if (!operatorName && operatorId) {
		const [staffRow] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(and(eq(users.id, operatorId), eq(users.organizationId, organizationId)))
			.limit(1);
		operatorName = staffRow?.fullName?.trim() ?? "";
	}
	const contentDigest = crypto
		.createHash("sha256")
		.update(JSON.stringify({ organizationId, dateStr, bodyData }))
		.digest("hex")
		.slice(0, 16)
		.toUpperCase();
	const digitalStampHash =
		bodyData.digitalStampHash || `DENTE-SANPIN-${dateStr}-${contentDigest}`;
	const body: Record<string, unknown> = { ...bodyData };

	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:sanpin_shift_close:${dateStr}`}, 0))`,
	);
	const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const warnings: string[] = [];

	let insertedPsoCount = 0;
	let insertedSterilCount = 0;
	let insertedWasteCount = 0;
	let insertedMicroCount = 0;
	let insertedBactCount = 0;
	try {
		insertedPsoCount = await saveShiftPsoRecords(tx, organizationId, body, operatorId, operatorName);
		insertedSterilCount = await saveShiftAutoclaveRecords(tx, organizationId, body, operatorId, dateStr, (msg) => {
			warnings.push(msg);
		});
		insertedWasteCount = await saveShiftWasteRecords(tx, organizationId, body, operatorId, dateStr, operatorName, clinicTz);
		insertedMicroCount = await saveShiftMicroclimateRecords(tx, organizationId, body, operatorId, dateStr);
		insertedBactCount = await saveShiftBactericidalRecords(tx, organizationId, body, operatorId, dateStr, operatorName, clinicTz);
	} catch (err) {
		if (err instanceof RangeError) {
			return reply.status(400).send({
				error: "ValidationError",
				message: err.message,
			});
		}
		throw err;
	}
	const result = {
		insertedPsoCount,
		insertedSterilCount,
		insertedWasteCount,
		insertedMicroCount,
		insertedBactCount,
	};

	if (warnings.length > 0) {
		req.log.error({ organizationId, dateStr, warnings }, "[SanPiN ShiftClose] Ошибка списания расходников автоклава");
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "SANPIN_SHIFT_AUTO_CLOSED",
			payload: { date: dateStr, digitalStampHash },
		});
	});

	return reply.code(warnings.length > 0 ? 207 : 200).send({
		success: warnings.length === 0,
		date: dateStr,
		digitalStampHash,
		...(warnings.length > 0 ? { warnings } : {}),
		counts: result,
		savedRecords: {
			form257: result.insertedSterilCount,
			autoclaveCycles: result.insertedSterilCount,
			pso: result.insertedPsoCount,
			waste: result.insertedWasteCount,
			microclimate: result.insertedMicroCount,
			bactericidal: result.insertedBactCount,
		},
		messageRu:
			warnings.length > 0
				? `Смена ${dateStr} зафиксирована частично: не удалось списать часть расходников со склада.`
				: `Смена ${dateStr} зафиксирована в журналах СанПиН.`,
	});
}
