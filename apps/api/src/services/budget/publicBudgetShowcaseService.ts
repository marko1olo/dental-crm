import { and, asc, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	patientPhotoProtocols,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
} from "../../db/schema.js";
import { toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import { isPlainRecord, toPlainRecord } from "../../lib/safeHttpJson.js";
import {
	type PublicClinicBrandingSummary,
	resolveClinicBrandingInTx,
	toPublicBrandingSummary,
} from "../settings/clinicBrandingService.js";

export interface PublicBudgetPhotoItem {
	readonly id: string;
	readonly slotId: string;
	readonly label: string;
	readonly stage: "before" | "after" | "dsd";
	readonly imageUrl: string;
	readonly toothNumbers: string[];
	readonly fdiZones?: string[] | undefined;
	readonly dsdAnalysis?: Record<string, unknown> | undefined;
	readonly landmarks?: Record<string, { readonly x: number; readonly y: number }> | undefined;
}

export interface PublicBudgetTimelineVisit {
	readonly visitNumber: number;
	readonly stageId: string;
	readonly title: string;
	readonly durationLabel: string;
	readonly estimatedMinutes: number;
	readonly toothNumbers: string[];
	readonly fdiZones?: string[] | undefined;
	readonly proceduresCount: number;
	readonly itemsSummary: string[];
	readonly totalKopecks: number;
}

export interface PublicBudgetTimelineSummary {
	readonly totalVisits: number;
	readonly estimatedWeeks: number;
	readonly summaryText: string;
}

export interface PublicBudgetGuaranteeItem {
	readonly title: string;
	readonly periodLabel: string;
	readonly description: string;
}

export interface PublicBudgetShowcasePayload {
	readonly branding: PublicClinicBrandingSummary;
	readonly beforeAfterPhotos: PublicBudgetPhotoItem[];
	readonly timelineVisits: PublicBudgetTimelineVisit[];
	readonly timelineSummary: PublicBudgetTimelineSummary;
	readonly guarantees: PublicBudgetGuaranteeItem[];
	readonly priceFrozenUntil: string | null;
}

function pluralizeRu(count: number, one: string, few: string, many: string): string {
	const mod100 = Math.abs(count) % 100;
	const mod10 = mod100 % 10;
	if (mod100 >= 11 && mod100 <= 19) return many;
	if (mod10 === 1) return one;
	if (mod10 >= 2 && mod10 <= 4) return few;
	return many;
}

export function formatVisitTimelineSummaryText(totalVisits: number, estimatedWeeks: number): string {
	const safeVisits = Math.max(1, totalVisits);
	const safeWeeks = Math.max(1, estimatedWeeks);
	const visitWord = pluralizeRu(safeVisits, "визит", "визита", "визитов");
	const weekWord = pluralizeRu(safeWeeks, "неделю", "недели", "недель");
	return `Всего ${safeVisits} ${visitWord} за ${safeWeeks} ${weekWord}`;
}

function formatDurationMinutes(minutes: number): string {
	const safeMin = Math.max(20, Math.round(minutes));
	if (safeMin < 60) {
		return `${safeMin} мин`;
	}
	const hours = Math.floor(safeMin / 60);
	const rem = safeMin % 60;
	if (rem === 0) {
		return `${hours} ч`;
	}
	return `${hours} ч ${rem} мин`;
}

function normalizePhotoStage(raw: unknown): "before" | "after" | "dsd" {
	if (typeof raw !== "string") return "before";
	const lower = raw.trim().toLowerCase();
	if (lower === "after" || lower === "после") return "after";
	if (lower === "dsd" || lower === "design" || lower === "моделирование") return "dsd";
	return "before";
}

function sanitizePublicPhotoUrl(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || trimmed.startsWith("blob:") || /^javascript:/i.test(trimmed)) {
		return null;
	}
	return trimmed;
}

function extractToothNumbers(raw: unknown): string[] {
	if (typeof raw === "number" && Number.isFinite(raw)) {
		return [String(Math.trunc(raw))];
	}
	if (typeof raw === "string") {
		const cleaned = raw.trim();
		if (/^\d{2}$/.test(cleaned)) {
			return [cleaned];
		}
		return cleaned
			.split(/[\s,;]+/)
			.map((part) => part.trim())
			.filter((part) => /^\d{2}$/.test(part));
	}
	return [];
}

function parseLandmarks(
	raw: unknown,
): Record<string, { readonly x: number; readonly y: number }> | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const out: Record<string, { readonly x: number; readonly y: number }> = {};
	let count = 0;
	for (const [key, value] of Object.entries(raw)) {
		if (!isPlainRecord(value)) continue;
		const x = typeof value.x === "number" && Number.isFinite(value.x) ? value.x : null;
		const y = typeof value.y === "number" && Number.isFinite(value.y) ? value.y : null;
		if (x !== null && y !== null) {
			out[key] = { x, y };
			count += 1;
		}
	}
	return count > 0 ? out : undefined;
}

function buildDefaultGuarantees(): PublicBudgetGuaranteeItem[] {
	return [
		{
			title: "Гарантия на выполненное лечение",
			periodLabel: "до 2 лет",
			description: "Действует при плановых профилактических осмотрах каждые 6 месяцев.",
		},
		{
			title: "Фиксация согласованной стоимости",
			periodLabel: "30 дней",
			description: "Стоимость этапов закрепляется после согласования плана на весь срок действия сметы.",
		},
		{
			title: "Налоговый вычет 13%",
			periodLabel: "Справка для ФНС",
			description: "Подготовим полный пакет документов для возврата части стоимости лечения.",
		},
	];
}

export async function loadPublicBudgetShowcaseData(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly patientId: string;
		readonly planId: string | null | undefined;
		readonly rawBudgetItems: readonly Record<string, unknown>[];
	},
): Promise<PublicBudgetShowcasePayload> {
	const { organizationId, patientId, planId, rawBudgetItems } = params;
	const brandingConfig = await resolveClinicBrandingInTx(tx, organizationId);
	const branding = toPublicBrandingSummary(brandingConfig);

	// 1. Загрузка фото «До/После» и DSD-ориентиров пациента
	const protocolRows = await tx
		.select({
			id: patientPhotoProtocols.id,
			stage: patientPhotoProtocols.stage,
			slots: patientPhotoProtocols.slots,
			updatedAt: patientPhotoProtocols.updatedAt,
		})
		.from(patientPhotoProtocols)
		.where(
			and(
				eq(patientPhotoProtocols.organizationId, organizationId),
				eq(patientPhotoProtocols.patientId, patientId),
			),
		)
		.orderBy(desc(patientPhotoProtocols.updatedAt))
		.limit(6);

	const beforeAfterPhotos: PublicBudgetPhotoItem[] = [];
	const seenUrls = new Set<string>();

	for (const row of protocolRows) {
		const rowStage = normalizePhotoStage(row.stage);
		const slotsRecord = toPlainRecord(row.slots);
		for (const [slotId, slotVal] of Object.entries(slotsRecord)) {
			if (slotId === "dsdAnalysis" || slotId === "dsdCalibration") continue;
			if (typeof slotVal === "string") {
				const imageUrl = sanitizePublicPhotoUrl(slotVal);
				if (!imageUrl || seenUrls.has(imageUrl)) continue;
				seenUrls.add(imageUrl);
				beforeAfterPhotos.push({
					id: `${row.id}:${slotId}`,
					slotId,
					label: rowStage === "after" ? "После лечения" : "Исходная ситуация",
					stage: rowStage,
					imageUrl,
					toothNumbers: [],
				});
				continue;
			}
			if (!isPlainRecord(slotVal)) continue;
			const imageUrl = sanitizePublicPhotoUrl(slotVal.imageUrl ?? slotVal.url ?? slotVal.previewUrl);
			if (!imageUrl || seenUrls.has(imageUrl)) continue;
			seenUrls.add(imageUrl);
			const stage = normalizePhotoStage(slotVal.stage ?? row.stage);
			const label =
				typeof slotVal.label === "string" && slotVal.label.trim()
					? slotVal.label.trim()
					: stage === "after"
						? "Результат лечения"
						: stage === "dsd"
							? "Дизайн улыбки"
							: "Исходная ситуация";
			const landmarks = parseLandmarks(slotVal.landmarks);
			const dsdAnalysis = isPlainRecord(slotVal.dsdAnalysis) ? slotVal.dsdAnalysis : undefined;
			const parsedTeeth = extractToothNumbers(slotVal.toothCode);
			beforeAfterPhotos.push({
				id: `${row.id}:${slotId}`,
				slotId,
				label,
				stage,
				imageUrl,
				toothNumbers: parsedTeeth,
				fdiZones: parsedTeeth,
				...(dsdAnalysis ? { dsdAnalysis } : {}),
				...(landmarks ? { landmarks } : {}),
			});
		}
	}

	const stageOrder: Record<PublicBudgetPhotoItem["stage"], number> = {
		before: 0,
		dsd: 1,
		after: 2,
	};
	beforeAfterPhotos.sort((a, b) => stageOrder[a.stage] - stageOrder[b.stage]);

	// 2. Построение таймлайна визитов из этапов и позиций плана лечения
	const timelineVisits: PublicBudgetTimelineVisit[] = [];
	let priceFrozenUntil: string | null = null;

	if (planId) {
		const [planRow] = await tx
			.select({
				id: treatmentPlans.id,
				priceFrozenUntil: treatmentPlans.priceFrozenUntil,
			})
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, planId),
					eq(treatmentPlans.organizationId, organizationId),
				),
			)
			.limit(1);

		priceFrozenUntil = planRow?.priceFrozenUntil
			? planRow.priceFrozenUntil.toISOString()
			: null;

		const stages = await tx
			.select({
				id: treatmentPlanStages.id,
				stageOrder: treatmentPlanStages.stageOrder,
				stageName: treatmentPlanStages.stageName,
			})
			.from(treatmentPlanStages)
			.where(
				and(
					eq(treatmentPlanStages.organizationId, organizationId),
					eq(treatmentPlanStages.planId, planId),
				),
			)
			.orderBy(asc(treatmentPlanStages.stageOrder), asc(treatmentPlanStages.createdAt));

		const planItems = await tx
			.select({
				id: treatmentPlanItemsNew.id,
				stageId: treatmentPlanItemsNew.stageId,
				toothNumber: treatmentPlanItemsNew.toothNumber,
				name: treatmentPlanItemsNew.name,
				quantity: treatmentPlanItemsNew.quantity,
				priceKopecks: treatmentPlanItemsNew.priceKopecks,
				discountKopecks: treatmentPlanItemsNew.discountKopecks,
				phase: treatmentPlanItemsNew.phase,
			})
			.from(treatmentPlanItemsNew)
			.where(
				and(
					eq(treatmentPlanItemsNew.organizationId, organizationId),
					eq(treatmentPlanItemsNew.planId, planId),
				),
			)
			.orderBy(asc(treatmentPlanItemsNew.phase), asc(treatmentPlanItemsNew.createdAt));

		if (stages.length > 0) {
			stages.forEach((stage, index) => {
				const stageItems = planItems.filter(
					(it) => it.stageId === stage.id || (!it.stageId && it.phase === stage.stageOrder),
				);
				const teeth = new Set<string>();
				const summaryNames: string[] = [];
				let totalKopecks = 0;

				for (const item of stageItems) {
					if (typeof item.toothNumber === "number" && item.toothNumber > 0) {
						teeth.add(String(item.toothNumber));
					}
					const title = item.name?.trim();
					if (title && !summaryNames.includes(title) && summaryNames.length < 4) {
						summaryNames.push(title);
					}
					const qty = Math.max(1, item.quantity ?? 1);
					const itemPriceKop = toSafeKopecksNumber(item.priceKopecks ?? 0n);
					const itemDiscountKop = toSafeKopecksNumber(item.discountKopecks ?? 0n);
					const net = Math.max(0, itemPriceKop * qty - itemDiscountKop);
					totalKopecks += net;
				}

				const estimatedMinutes = Math.max(30, Math.min(180, stageItems.length * 30 || 45));
				const stageTeeth = Array.from(teeth);
				timelineVisits.push({
					visitNumber: index + 1,
					stageId: stage.id,
					title: stage.stageName.trim() || `Визит ${index + 1}`,
					durationLabel: formatDurationMinutes(estimatedMinutes),
					estimatedMinutes,
					toothNumbers: stageTeeth,
					fdiZones: stageTeeth,
					proceduresCount: stageItems.length,
					itemsSummary: summaryNames,
					totalKopecks,
				});
			});
		} else if (planItems.length > 0) {
			const byPhase = new Map<number, typeof planItems>();
			for (const item of planItems) {
				const phase = item.phase > 0 ? item.phase : 1;
				const bucket = byPhase.get(phase);
				if (bucket) {
					bucket.push(item);
				} else {
					byPhase.set(phase, [item]);
				}
			}
			const sortedPhases = Array.from(byPhase.keys()).sort((a, b) => a - b);
			sortedPhases.forEach((phase, index) => {
				const phaseItems = byPhase.get(phase) ?? [];
				const teeth = new Set<string>();
				const summaryNames: string[] = [];
				let totalKopecks = 0;

				for (const item of phaseItems) {
					if (typeof item.toothNumber === "number" && item.toothNumber > 0) {
						teeth.add(String(item.toothNumber));
					}
					const title = item.name?.trim();
					if (title && !summaryNames.includes(title) && summaryNames.length < 4) {
						summaryNames.push(title);
					}
					const qty = Math.max(1, item.quantity ?? 1);
					const itemPriceKop = toSafeKopecksNumber(item.priceKopecks ?? 0n);
					const itemDiscountKop = toSafeKopecksNumber(item.discountKopecks ?? 0n);
					const net = Math.max(0, itemPriceKop * qty - itemDiscountKop);
					totalKopecks += net;
				}

				const estimatedMinutes = Math.max(30, Math.min(180, phaseItems.length * 30));
				const phaseTeeth = Array.from(teeth);
				timelineVisits.push({
					visitNumber: index + 1,
					stageId: `phase-${phase}`,
					title: index === 0 ? "Подготовка и диагностика" : `Этап ${index + 1}`,
					durationLabel: formatDurationMinutes(estimatedMinutes),
					estimatedMinutes,
					toothNumbers: phaseTeeth,
					fdiZones: phaseTeeth,
					proceduresCount: phaseItems.length,
					itemsSummary: summaryNames,
					totalKopecks,
				});
			});
		}
	}

	if (timelineVisits.length === 0 && rawBudgetItems.length > 0) {
		const byPhase = new Map<number, Record<string, unknown>[]>();
		for (const item of rawBudgetItems) {
			const rawPhase = typeof item.phase === "number" && item.phase > 0 ? item.phase : 1;
			const bucket = byPhase.get(rawPhase);
			if (bucket) {
				bucket.push(item);
			} else {
				byPhase.set(rawPhase, [item]);
			}
		}
		const phases = Array.from(byPhase.keys()).sort((a, b) => a - b);
		phases.forEach((phase, idx) => {
			const list = byPhase.get(phase) ?? [];
			const teeth = new Set<string>();
			const summaryNames: string[] = [];
			let totalKopecks = 0;
			for (const entry of list) {
				for (const t of extractToothNumbers(entry.toothNumber ?? entry.tooth)) {
					teeth.add(t);
				}
				const rawTitle =
					typeof entry.title === "string"
						? entry.title.trim()
						: typeof entry.name === "string"
							? entry.name.trim()
							: "";
				if (rawTitle && !summaryNames.includes(rawTitle) && summaryNames.length < 4) {
					summaryNames.push(rawTitle);
				}
				const qty = typeof entry.quantity === "number" && entry.quantity > 0 ? entry.quantity : 1;
				const pKop = typeof entry.priceKopecks === "number" ? entry.priceKopecks : 0;
				const dKop = typeof entry.discountKopecks === "number" ? entry.discountKopecks : 0;
				totalKopecks += Math.max(0, pKop * qty - dKop);
			}
			const estimatedMinutes = Math.max(30, Math.min(180, list.length * 30));
			const budgetPhaseTeeth = Array.from(teeth);
			timelineVisits.push({
				visitNumber: idx + 1,
				stageId: `budget-phase-${phase}`,
				title: `Визит ${idx + 1}`,
				durationLabel: formatDurationMinutes(estimatedMinutes),
				estimatedMinutes,
				toothNumbers: budgetPhaseTeeth,
				fdiZones: budgetPhaseTeeth,
				proceduresCount: list.length,
				itemsSummary: summaryNames,
				totalKopecks,
			});
		});
	}

	const totalVisits = timelineVisits.length;
	const estimatedWeeks = totalVisits <= 1 ? 1 : Math.max(1, Math.ceil(totalVisits * 0.7));
	const timelineSummary: PublicBudgetTimelineSummary = {
		totalVisits,
		estimatedWeeks,
		summaryText:
			totalVisits > 0
				? formatVisitTimelineSummaryText(totalVisits, estimatedWeeks)
				: "Индивидуальный график визитов согласовывается с врачом",
	};

	return {
		branding,
		beforeAfterPhotos,
		timelineVisits,
		timelineSummary,
		guarantees: buildDefaultGuarantees(),
		priceFrozenUntil,
	};
}
