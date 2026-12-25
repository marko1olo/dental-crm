import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { withSavepoint } from "../../../../db/rls.js";
import { sterilizationLogs, users } from "../../../../db/schema.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import { executeSterilizationConsumablesDeduction } from "../handlers/sterilizationConsumablesDeduction.js";
import { buildUnsealKraftPackageResponse } from "../sterilizationHelpers.js";
import { unsealBodySchema } from "../sterilizationSchemas.js";
import { executeLinkDiaryTransaction } from "./sterilizationLinkTransaction.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

export async function handleUnsealKraftPackage({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsed = unsealBodySchema.safeParse(req.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные данные для списания крафт-пакета.",
			details: parsed.error.format(),
		});
	}
	const data = parsed.data;
	const now = new Date();
	const effectiveOperatorId = data.operatorId ?? principal?.userId ?? null;
	const tz = resolveValidIanaTimeZone(
		await clinicTimeZone(organizationId, tx),
		DEFAULT_CLINIC_TIMEZONE,
	);
	const explicitOrVisitBarcode =
		(data.barcode || "").trim() ||
		(data.visitId ? `TRAY-VISIT-${data.visitId}` : "");

	const effectiveBarcode =
		explicitOrVisitBarcode ||
		`BATCH-SHIFT-${formatDateKeyInTimeZone(now, tz).replace(/-/g, "")}`;
	if (data.barcode && data.barcode.trim()) {
		const [existingLog] = await tx
			.select()
			.from(sterilizationLogs)
			.where(
				and(
					eq(sterilizationLogs.organizationId, organizationId),
					eq(sterilizationLogs.barcode, effectiveBarcode),
				),
			)
			.orderBy(asc(sterilizationLogs.id))
			.limit(1)
			.for("update");

		if (existingLog) {
			await tx
				.update(sterilizationLogs)
				.set({
					status: "unsealed",
				})
				.where(
					and(
						eq(sterilizationLogs.id, existingLog.id),
						eq(sterilizationLogs.organizationId, organizationId),
					),
				);
		}
	}

	// Если передан visitId — привязываем стерильный лоток к визиту у кресла
	if (data.visitId) {
		try {
			const visitId = data.visitId;
			await withSavepoint(tx, (spTx) =>
				executeLinkDiaryTransaction({
					organizationId,
					visitId,
					trimmedBarcode: effectiveBarcode,
					doctorUserId: data.operatorId || null,
					isEmergencyAdmission: false,
					emergencyAdmissionNote: "",
					tx: spTx,
				}),
			);
		} catch (linkErr) {
			req.log.warn(
				{ err: linkErr, visitId: data.visitId, barcode: effectiveBarcode },
				"Не удалось привязать стерильный лоток к дневнику визита при вскрытии упаковки",
			);
		}
	}

	await executeSterilizationConsumablesDeduction({
		organizationId,
		userId: effectiveOperatorId,
		count: 1,
		cycleNumber: 1,
		barcode: effectiveBarcode,
		logger: req.log,
	}, tx);

	let resolvedOperatorName = (data.operatorName ?? "").trim();
	if (!resolvedOperatorName && effectiveOperatorId) {
		const [staffRow] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.id, effectiveOperatorId),
					eq(users.organizationId, organizationId),
				),
			)
			.limit(1);
		resolvedOperatorName = staffRow?.fullName?.trim() ?? "";
	}

	return reply.send(
		buildUnsealKraftPackageResponse({
			barcode: effectiveBarcode,
			operatorName: resolvedOperatorName,
			operatorId: effectiveOperatorId,
			notes: data.notes,
			now,
			timeZone: tz,
		}),
	);
}
