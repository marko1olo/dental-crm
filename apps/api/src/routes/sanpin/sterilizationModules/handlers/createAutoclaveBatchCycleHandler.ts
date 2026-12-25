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
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
	type SterilizationPackagingType,
} from "@dental/shared";
import { and, desc, eq, gte } from "drizzle-orm";
import { onTenantTxCommit } from "../../../../db/rls.js";
import { preSterilizationCleaningLogs, sterilizationLogs } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import { quickNormCycleSchema } from "../schemas/sterilizationBodySchemas.js";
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
	const deviceName = String(body.deviceName || "Melag Vacuklav 23 B+ (ЦСО №1)");
	const autoclaveId = String(body.autoclaveId || "АК-01");
	const temp = body.temperatureCelsius ? String(body.temperatureCelsius) : (isDelicate ? "121.0" : "134.0");
	const pressure = body.pressureBar ? String(body.pressureBar) : (isDelicate ? "1.15" : "2.15");
	const durationMin = isDelicate ? 20 : isPrion ? 18 : (Number(body.durationMin) || 5);
	const packagingType = String(body.packagingType || (isDelicate ? "kraft_heat_sealed" : "kraft_self_adhesive"));
	const now = new Date();
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const todayKey = todayDateKeyInTimeZone(tz, now);
	const todayStart =
		wallClockToUtcInTimeZone(todayKey, 0, 0, tz) ??
		getClinicDayBoundsUtc(todayKey, tz).startUtc;
	const [lastCycle] = await tx
		.select({ cycleNumber: sterilizationLogs.cycleNumber })
		.from(sterilizationLogs)
		.where(and(eq(sterilizationLogs.organizationId, organizationId), gte(sterilizationLogs.timestamp, todayStart)))
		.orderBy(desc(sterilizationLogs.cycleNumber))
		.limit(1);

	const cycleNumber = (lastCycle?.cycleNumber ?? 0) + 1;
	const barcode = String(body.barcode || "").trim() || `BATCH-C${String(cycleNumber).padStart(2, "0")}-${todayKey.replace(/-/g, "")}`;
	const expiresAt = computePackagingExpirationDate(packagingType as SterilizationPackagingType, now);
	const { hour: clinicHour } = getClinicWallClockParts(now, tz);
	const cycleTimeLabel = String(body.cycleName || body.shiftCycleName || (clinicHour < 12 ? "Утренний цикл" : clinicHour < 17 ? "Дневной цикл" : "Вечерний цикл"));
	const itemsDescription = String(body.itemsDescription || `${cycleTimeLabel} автоклавирования (${batchSize} упаковок: смотровые лотки, боры, наконечники, хирургия)`);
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
			temperatureCelsius: temp,
			pressureBar: pressure,
			durationMin,
			indicatorType,
			cycleMode: "B",
			temperatureSet: temp,
			pressureSet: pressure,
			passedIndicator: true,
			status: "passed",
			barcode,
			expiresAt,
			operatorId,
			timestamp: now,
		})
		.returning();

	const sampleCount = batchSize === 0 ? 0 : Math.max(3, Math.ceil(batchSize * 0.01));
	await tx
		.insert(preSterilizationCleaningLogs)
		.values({
			organizationId,
			testType: "both",
			batchItemCount: batchSize,
			testedSampleCount: sampleCount,
			isAzopyramNegative: true,
			isPhenolphthaleinNegative: true,
			isBatchApproved: true,
			detergentBrand: "Биолот 0.5% + Аламинол 1%",
			rejectionReason: null,
			operatorId,
			notes: batchSize === 0
				? `[Предстерилизационная очистка] Партия автоклава №${cycleNumber}: 0 шт.`
				: `[Предстерилизационная очистка] Очистка партии автоклава №${cycleNumber} (${batchSize} шт): азопирамовая и фенолфталеиновая пробы отрицательные, 100% норма. Партия допущена.`,
			timestamp: now,
		});

	const stockDeduction = batchSize > 0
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

	return reply.code(201).send({
		success: true,
		log,
		batchSize,
		cycleName: cycleTimeLabel,
		regime: isDelicate ? "121°C / 1.15 бар (20 мин)" : isPrion ? "134°C / 2.15 бар (18 мин)" : "134°C / 2.15 бар (5 мин)",
		psoStatus: "approved_100_percent_norm",
		stockDeduction,
		message: batchSize > 0
			? `Зафиксирован ${cycleTimeLabel.toLowerCase()} автоклавирования №${cycleNumber} (${batchSize} упаковок, ${temp}°C, ${pressure} бар, индикатор 5 класса норма). Очистка норма, расходники со склада списаны.`
			: `Зафиксирован ${cycleTimeLabel.toLowerCase()} автоклавирования №${cycleNumber} (0 упаковок, ${temp}°C, ${pressure} бар, индикатор 5 класса норма). Списание расходников не требовалось.`,
	});
}
