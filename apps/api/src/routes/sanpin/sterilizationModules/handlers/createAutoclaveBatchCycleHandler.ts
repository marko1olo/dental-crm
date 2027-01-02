/**
 * apps/api/src/routes/sanpin/sterilizationModules/handlers/createAutoclaveBatchCycleHandler.ts
 * Экспресс-запуск нормативного батча автоклава с автофиксацией нормы очистки и списанием расходников.
 */
import {
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import {
	computePackagingExpirationDate,
	parseStrictFiniteNumber,
	resolveValidIanaTimeZone,
	STERILIZATION_PACKAGING_TYPES,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
	type SterilizationPackagingType,
} from "@dental/shared";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { onTenantTxCommit } from "../../../../db/rls.js";
import { sterilizationLogs } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import { quickNormCycleSchema } from "../schemas/sterilizationBodySchemas.js";
import {
	evaluateAutoclaveCycle,
	isAutoclaveOwnedByOrganization,
} from "../sterilizationCycleEngine.js";
import { executeSterilizationConsumablesDeduction } from "./sterilizationConsumablesDeduction.js";

const STRICT_BATCH_INT_RE = /^\d+$/;

export function parseStrictBatchSize(raw: unknown): { ok: true; value: number } | { ok: false } {
	if (raw === undefined) {
		return { ok: true, value: 0 };
	}
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0 || raw > 100) {
			return { ok: false };
		}
		return { ok: true, value: Object.is(raw, -0) ? 0 : raw };
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!STRICT_BATCH_INT_RE.test(trimmed)) {
			return { ok: false };
		}
		const parsed = Number(trimmed);
		if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
			return { ok: false };
		}
		return { ok: true, value: parsed };
	}
	return { ok: false };
}

export async function handleQuickNormCycle({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsed = quickNormCycleSchema.safeParse(req.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({ success: false, error: "Некорректные параметры цикла", details: parsed.error.format() });
	}
	const body: Record<string, unknown> = { ...parsed.data };
	const operatorId = principal?.userId ?? null;
	const isDelicate = body.regime === "delicate_121";
	const isPrion = body.regime === "prion_134";
	const rawBatchInput = Object.prototype.hasOwnProperty.call(body, "batchSize") && body.batchSize !== undefined
		? body.batchSize
		: body.packagesCount;
	const parsedBatchSize = parseStrictBatchSize(rawBatchInput);
	if (!parsedBatchSize.ok) {
		return reply.code(400).send({
			success: false,
			error: "ValidationError",
			message: "Размер партии должен быть целым числом от 0 до 100.",
		});
	}
	const batchSize = parsedBatchSize.value;
	const rawDeviceName = typeof body.deviceName === "string" ? body.deviceName.trim() : "";
	const rawAutoclaveId = typeof body.autoclaveId === "string" ? body.autoclaveId.trim() : "";
	const deviceName = rawDeviceName || "Паровой автоклав";
	const autoclaveId = rawAutoclaveId || null;
	if (autoclaveId !== null) {
		const isOwned = await isAutoclaveOwnedByOrganization(tx, organizationId, autoclaveId);
		if (!isOwned) {
			return reply.code(404).send({
				success: false,
				error: "AutoclaveNotFound",
				message: "Указанный автоклав не найден в вашей клинике.",
			});
		}
	}
	const tempNum = parseStrictFiniteNumber(body.temperatureCelsius);
	const pressNum = parseStrictFiniteNumber(body.pressureBar);
	const durNum = parseStrictFiniteNumber(body.durationMin);
	const rawPackagingType = typeof body.packagingType === "string" ? body.packagingType.trim().toLowerCase() : "";
	let packagingType: SterilizationPackagingType | null = null;
	if (rawPackagingType) {
		if (!Object.hasOwn(STERILIZATION_PACKAGING_TYPES, rawPackagingType)) {
			return reply.code(400).send({
				success: false,
				error: "ValidationError",
				message: "Укажите допустимый тип упаковки стерилизации.",
			});
		}
		packagingType = rawPackagingType as SterilizationPackagingType;
	}
	const hasExplicitIndicator = typeof body.passedIndicator === "boolean";
	const passedIndicator = hasExplicitIndicator ? body.passedIndicator === true : false;
	const bioTestResult = typeof body.biologicalTestResult === "string" ? body.biologicalTestResult : undefined;
	const hasCompleteTelemetry = tempNum !== null && pressNum !== null && durNum !== null && hasExplicitIndicator;
	const cycleStatus: "draft" | "passed" | "failed" = hasCompleteTelemetry
		? evaluateAutoclaveCycle({
				temperatureCelsius: tempNum,
				pressureBar: pressNum,
				durationMin: durNum,
				passedIndicator,
				...(bioTestResult !== undefined ? { biologicalTestResult: bioTestResult } : {}),
			}).status
		: hasExplicitIndicator && !passedIndicator
			? "failed"
			: "draft";
	const now = new Date();
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const todayKey = todayDateKeyInTimeZone(tz, now);
	const todayStart =
		wallClockToUtcInTimeZone(todayKey, 0, 0, tz) ??
		getClinicDayBoundsUtc(todayKey, tz).startUtc;
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:sterilization:${todayKey}`}, 0))`,
	);
	const [lastCycle] = await tx
		.select({ cycleNumber: sterilizationLogs.cycleNumber })
		.from(sterilizationLogs)
		.where(and(eq(sterilizationLogs.organizationId, organizationId), gte(sterilizationLogs.timestamp, todayStart)))
		.orderBy(desc(sterilizationLogs.cycleNumber))
		.limit(1);

	const cycleNumber = (lastCycle?.cycleNumber ?? 0) + 1;
	const barcode = String(body.barcode || "").trim() || `BATCH-C${String(cycleNumber).padStart(2, "0")}-${todayKey.replace(/-/g, "")}`;
	const expiresAt =
		cycleStatus === "passed" && packagingType
			? computePackagingExpirationDate(packagingType, now)
			: null;
	const { hour: clinicHour } = getClinicWallClockParts(now, tz);
	const cycleTimeLabel = String(body.cycleName || body.shiftCycleName || (clinicHour < 12 ? "Утренний цикл" : clinicHour < 17 ? "Дневной цикл" : "Вечерний цикл"));
	const rawItemsDescription = typeof body.itemsDescription === "string" ? body.itemsDescription.trim() : "";
	const itemsDescription = rawItemsDescription || cycleTimeLabel;
	const indicatorType = String(body.indicatorType || (body.indicatorClass === "4" ? "class4_multivariable" : "class5_integrating"));

	const [log] = await tx
		.insert(sterilizationLogs)
		.values({
			organizationId,
			deviceName,
			autoclaveId,
			cycleNumber,
			itemsDescription: `${itemsDescription} | Партия ${batchSize} шт.`,
			packagingType,
			temperatureCelsius: tempNum !== null ? String(tempNum) : null,
			pressureBar: pressNum !== null ? String(pressNum) : null,
			durationMin: durNum !== null ? Math.round(durNum) : null,
			indicatorType,
			cycleMode: "B",
			temperatureSet: tempNum !== null ? String(tempNum) : null,
			pressureSet: pressNum !== null ? String(pressNum) : null,
			passedIndicator,
			status: cycleStatus,
			barcode,
			expiresAt,
			operatorId,
			timestamp: now,
		})
		.returning();

	const shouldDeductPackaging = batchSize > 0 && packagingType !== null;
	const stockDeduction = shouldDeductPackaging
		? await executeSterilizationConsumablesDeduction({
			organizationId,
			userId: operatorId,
			count: batchSize,
			packagingType,
			indicatorType,
			cycleNumber,
			barcode,
			logger: req.log,
		}, tx)
		: { success: true, deductedItems: [] };

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, { type: "SANPIN_STERILIZATION_ADDED", payload: log });
	});

	const deductionSuffix =
		shouldDeductPackaging
			? "Расходники со склада списаны."
			: batchSize > 0 && packagingType === null
				? "Упаковка не указана — списание пакетов со склада не выполнялось."
				: "Списание расходников не требовалось.";

	const statusMessage =
		cycleStatus === "passed"
			? `Зафиксирован ${cycleTimeLabel.toLowerCase()} автоклавирования №${cycleNumber} (${batchSize} упаковок, ${tempNum}°C, ${pressNum} бар, индикатор подтверждён). ${deductionSuffix}`
			: cycleStatus === "failed"
				? `Цикл автоклавирования №${cycleNumber} отмечен как брак — проверьте параметры стерилизации и индикатор.`
				: `Создан черновик цикла автоклавирования №${cycleNumber} (${batchSize} упаковок) — укажите фактические параметры и результат индикатора.`;

	return reply.code(201).send({
		success: true,
		log,
		status: cycleStatus,
		batchSize,
		cycleName: cycleTimeLabel,
		regime: isDelicate ? "121°C / 1.15 бар (20 мин)" : isPrion ? "134°C / 2.15 бар (18 мин)" : "134°C / 2.15 бар (5 мин)",
		stockDeduction,
		message: statusMessage,
	});
}
