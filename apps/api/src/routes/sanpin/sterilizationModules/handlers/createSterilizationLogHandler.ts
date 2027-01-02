/**
 * apps/api/src/routes/sanpin/sterilizationModules/handlers/createSterilizationLogHandler.ts
 *
 * Обработчик создания записи цикла стерилизации.
 * Мандат 8b: строго <= 120 строк.
 */

import { onTenantTxCommit } from "../../../../db/rls.js";
import { sterilizationLogs } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import { extractIdempotencyKey, isValidUuid } from "../../../../utils/httpIdempotency.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import {
	computeSterilizationExpiration,
	evaluateAutoclaveCycle,
	generateSterilizationBarcode,
	isAutoclaveOwnedByOrganization,
} from "../sterilizationCycleEngine.js";
import {
	createSterilizationLogDtoSchema,
	normalizeSterilizationBody,
} from "../sterilizationSchemas.js";
import { executeSterilizationConsumablesDeduction } from "./sterilizationConsumablesDeduction.js";

export async function handleCreateSterilizationLog({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const idempotencyKey = extractIdempotencyKey(req);
	if (idempotencyKey && !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const rawBody: Record<string, unknown> =
		typeof req.body === "object" && req.body !== null && !Array.isArray(req.body)
			? { ...req.body }
			: {};
	const rawBatchCount = rawBody.packagesCount ?? rawBody.batchSize;
	let batchCount = 1;
	if (rawBatchCount !== undefined && rawBatchCount !== null && rawBatchCount !== "") {
		const parsedCount =
			typeof rawBatchCount === "number" || typeof rawBatchCount === "string"
				? Number(rawBatchCount)
				: Number.NaN;
		if (!Number.isFinite(parsedCount) || !Number.isInteger(parsedCount) || parsedCount < 1) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Количество упаковок (packagesCount) должно быть целым положительным числом.",
			});
		}
		batchCount = parsedCount;
	}
	const normalizedBody = normalizeSterilizationBody(rawBody);
	// Validate packagesCount/batchSize above and strip them so current @dental/shared dist .strict() accepts them cleanly until dist rebuild.
	delete normalizedBody.packagesCount;
	delete normalizedBody.batchSize;
	const parsed = createSterilizationLogDtoSchema.safeParse(normalizedBody);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные данные стерилизации.",
		});
	}
	const data = parsed.data;

	const now = new Date();
	const evaluation = evaluateAutoclaveCycle({
		temperatureCelsius: data.temperatureCelsius,
		pressureBar: data.pressureBar ?? null,
		durationMin: data.durationMin,
		passedIndicator: data.passedIndicator,
		biologicalTestResult: data.biologicalTestResult,
	});
	const status = evaluation.status;

	const expiresAt = computeSterilizationExpiration(data.packagingType, now, status);
	const explicitBarcode =
		typeof rawBody.barcode === "string" ? rawBody.barcode.trim() : "";
	const tz = explicitBarcode ? null : await clinicTimeZone(organizationId, tx);
	const generatedBarcode = explicitBarcode
		? explicitBarcode
		: generateSterilizationBarcode(data.cycleNumber, now, tz);

	const rawNotes = typeof rawBody.notes === "string" ? rawBody.notes.trim() : "";
	const combinedItemsDesc = rawNotes ? `${data.itemsDescription} | ${rawNotes}` : data.itemsDescription;

	const operatorId = data.operatorId ?? principal?.userId ?? null;

	const explicitAutoclaveId =
		(data.autoclaveId?.trim() ||
			(typeof rawBody.serialNumber === "string" ? rawBody.serialNumber.trim() : "")) ||
		null;
	if (explicitAutoclaveId !== null) {
		const isOwned = await isAutoclaveOwnedByOrganization(tx, organizationId, explicitAutoclaveId);
		if (!isOwned) {
			return reply.code(404).send({
				success: false,
				error: "AutoclaveNotFound",
				message: "Указанный автоклав не найден в вашей клинике.",
			});
		}
	}

	const [log] = await tx
		.insert(sterilizationLogs)
		.values({
			organizationId,
			deviceName: data.deviceName,
			autoclaveId: explicitAutoclaveId,
			cycleNumber: data.cycleNumber,
			itemsDescription: combinedItemsDesc,
			packagingType: data.packagingType,
			temperatureCelsius: String(data.temperatureCelsius),
			pressureBar:
				data.pressureBar !== null && data.pressureBar !== undefined ? String(data.pressureBar) : null,
			durationMin: data.durationMin,
			indicatorType: data.indicatorType,
			passedIndicator: data.passedIndicator,
			status,
			barcode: generatedBarcode,
			expiresAt,
			operatorId,
			timestamp: now,
		})
		.returning();

	const stockDeduction = await executeSterilizationConsumablesDeduction({
		organizationId,
		userId: operatorId,
		count: batchCount,
		packagingType: data.packagingType,
		indicatorType: data.indicatorType,
		cycleNumber: data.cycleNumber,
		barcode: generatedBarcode,
		logger: req.log,
	}, tx);

	if (!stockDeduction.success) {
		req.log.error(
			{ organizationId, cycleNumber: data.cycleNumber, barcode: generatedBarcode },
			"[SanPiN] Цикл стерилизации сохранён, но списание расходников завершилось ошибкой",
		);
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "SANPIN_STERILIZATION_ADDED",
			payload: log,
		});
	});

	if (!stockDeduction.success) {
		return reply.code(207).send({
			...(log ?? {}),
			stockDeduction,
			warning: "Запись стерилизации сохранена, но списать расходники со склада не удалось. Проверьте остатки на складе.",
		});
	}

	return reply.code(201).send(log);
}

export async function handleCreateSanpinCycle(ctx: SanpinStreamContext) {
	return handleCreateSterilizationLog(ctx);
}
