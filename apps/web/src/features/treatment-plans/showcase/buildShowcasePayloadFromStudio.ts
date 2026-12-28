import { percentageOfKopecks, rublesToKopecks, splitKopecks } from "@dental/shared";
import { pluralizeRu } from "../../../lib/russianPlural";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import type {
	TreatmentPlanTier,
	TreatmentPlanTierId,
} from "../../../components/treatment-plans/types/planTierTypes";
import type { TreatmentPlanStage } from "../../../components/treatment-plans/types/planStageTypes";
import type {
	PatientShowcaseItem,
	PatientShowcasePayload,
	PatientShowcasePhoto,
	PatientShowcaseTier,
	PatientShowcaseTimelineVisit,
	ShowcaseTierKey,
} from "./types";

const NDFL_LIMIT_KOPECKS = rublesToKopecks(150000);

function mapTierIdToShowcaseKey(tierId: TreatmentPlanTierId): ShowcaseTierKey {
	if (tierId === "economy") return "economy";
	if (tierId === "premium") return "premium";
	return "optimum";
}

function formatSummaryText(totalVisits: number, estimatedWeeks: number): string {
	if (!Number.isFinite(totalVisits) || totalVisits <= 0 || !Number.isFinite(estimatedWeeks) || estimatedWeeks <= 0) {
		return "";
	}
	const visits = Math.trunc(totalVisits);
	const weeks = Math.max(1, Math.trunc(estimatedWeeks));
	return `Всего ${visits} ${pluralizeRu(visits, "визит", "визита", "визитов")} за ${weeks} ${pluralizeRu(weeks, "неделю", "недели", "недель")}`;
}

export function buildShowcasePayloadFromStudio(params: {
	readonly computedTiers: readonly TreatmentPlanTier[];
	readonly selectedTierId: TreatmentPlanTierId;
	readonly stages: readonly TreatmentPlanStage[];
	readonly patientName?: string | null | undefined;
	readonly doctorFullName?: string | null | undefined;
	readonly clinicName?: string | null | undefined;
	readonly photos?: readonly PatientShowcasePhoto[] | undefined;
}): PatientShowcasePayload {
	const {
		computedTiers,
		selectedTierId,
		stages,
		patientName,
		doctorFullName,
		clinicName,
		photos = [],
	} = params;

	const tiers: PatientShowcaseTier[] = computedTiers.map((tier) => {
		const id = mapTierIdToShowcaseKey(tier.tierId);
		const netKop =
			typeof tier.totalKopecks === "number" && Number.isFinite(tier.totalKopecks)
				? Math.max(0, Math.round(tier.totalKopecks))
				: rublesToKopecks(tier.totalRub || 0);
		const monthly12mKopecks =
			tier.installments?.[12]?.monthlyPaymentKopecks ??
			(splitKopecks(netKop, 12)[0] ?? 0);
		const taxDeduction13Kopecks =
			tier.ndflDetails?.refundKopecks ??
			percentageOfKopecks(Math.min(netKop, NDFL_LIMIT_KOPECKS), 1300);

		return {
			id,
			title: tier.title.replace(/^[^a-zA-Zа-яА-Я0-9]+/, "").trim() || tier.title,
			badgeText: tier.badge,
			description: tier.subtitle || "Индивидуальный комплексный план лечения",
			isRecommended: tier.isRecommended,
			netTotalKopecks: netKop,
			discountKopecks: 0,
			monthly12mKopecks,
			taxDeduction13Kopecks,
		};
	});

	const activeTier =
		computedTiers.find((t) => t.tierId === selectedTierId) ?? computedTiers[0];
	const sourceStages = activeTier?.stages?.length ? activeTier.stages : stages;

	const timelineVisits: PatientShowcaseTimelineVisit[] = [];
	const items: PatientShowcaseItem[] = [];

	sourceStages.forEach((stage, idx) => {
		const stageId = stage.id || `stage-${idx + 1}`;
		const teeth = new Set<string>();
		const summary: string[] = [];
		let stageKopecks = 0;

		for (const item of stage.items) {
			if (typeof item.toothNumber === "number" && item.toothNumber > 0) {
				teeth.add(String(item.toothNumber));
			}
			const cleanTitle = item.name?.trim();
			if (cleanTitle && !summary.includes(cleanTitle) && summary.length < 4) {
				summary.push(cleanTitle);
			}
			const qty = Math.max(1, item.quantity || 1);
			const unitKop =
				typeof item.priceKopecks === "number" && Number.isFinite(item.priceKopecks)
					? Math.max(0, Math.round(item.priceKopecks))
					: rublesToKopecks(item.priceRub || 0);
			const discKop = rublesToKopecks(item.discountRub || 0);
			const totalKop = Math.max(0, unitKop * qty - discKop);
			stageKopecks += totalKop;

			items.push({
				id: item.id,
				title: cleanTitle || "Стоматологическая процедура",
				toothNumber: item.toothNumber ?? null,
				phase: idx + 1,
				stageId,
				quantity: qty,
				priceKopecks: unitKop,
				discountKopecks: discKop,
				totalKopecks: totalKop,
			});
		}

		const estimatedMinutes = Math.max(30, Math.min(180, stage.items.length * 30 || 45));
		timelineVisits.push({
			visitNumber: idx + 1,
			stageId,
			title: stage.title?.trim() || `Визит ${idx + 1}`,
			durationLabel: estimatedMinutes >= 60 ? `${Math.floor(estimatedMinutes / 60)} ч${estimatedMinutes % 60 ? ` ${estimatedMinutes % 60} мин` : ""}` : `${estimatedMinutes} мин`,
			estimatedMinutes,
			toothNumbers: Array.from(teeth),
			proceduresCount: stage.items.length,
			itemsSummary: summary,
			totalKopecks: stageKopecks,
		});
	});

	const totalVisits = activeTier?.durationVisits ?? timelineVisits.length;
	const totalWeeks =
		activeTier?.durationWeeks ??
		(totalVisits > 0 ? Math.max(1, Math.ceil(totalVisits * 0.7)) : 0);
	const rawWarranty = activeTier?.warrantyYears;
	const warrantyPeriodLabel = (() => {
		if (typeof rawWarranty === "number" && Number.isFinite(rawWarranty) && rawWarranty > 0) {
			return `${rawWarranty} ${pluralizeRu(rawWarranty, "год", "года", "лет")}`;
		}
		if (typeof rawWarranty === "string") {
			const trimmed = rawWarranty.trim();
			if (/^\d+$/.test(trimmed)) {
				const parsed = Number.parseInt(trimmed, 10);
				if (parsed > 0) return `${parsed} ${pluralizeRu(parsed, "год", "года", "лет")}`;
			}
			if (trimmed) return trimmed;
		}
		return "до 2 лет";
	})();

	return {
		title: "План лечения",
		patientFirstName: patientName?.trim() || undefined,
		doctorName: doctorFullName?.trim() || undefined,
		beforeAfterPhotos: photos,
		timelineVisits,
		timelineSummaryText: formatSummaryText(totalVisits, totalWeeks),
		tiers,
		selectedTierId: mapTierIdToShowcaseKey(selectedTierId),
		items,
		guarantees: [
			{
				title: "Гарантия на выполненное лечение",
				periodLabel: warrantyPeriodLabel,
				description: "Поддержка результата при плановых профилактических осмотрах каждые 6 месяцев.",
			},
			{
				title: "Прозрачная фиксация стоимости",
				periodLabel: "30 дней",
				description: "Цена каждого этапа фиксируется после согласования вашего варианта.",
			},
			{
				title: "Возврат 13% через ФНС",
				periodLabel: "Справка об оплате",
				description: "Оформим документы для получения налогового вычета на лечение.",
			},
		],
		branding: clinicName ? { clinicName } : undefined,
	};
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractToothCodes(raw: unknown): string[] {
	if (typeof raw === "number" && Number.isFinite(raw)) {
		return [String(Math.trunc(raw))];
	}
	if (typeof raw === "string") {
		return raw
			.split(/[\s,;]+/)
			.map((s) => s.trim())
			.filter((s) => /^\d{2}$/.test(s));
	}
	return [];
}

export async function fetchShowcasePhotosForPatient(
	patientId: string,
	signal?: AbortSignal,
): Promise<PatientShowcasePhoto[]> {
	if (!patientId || !UUID_REGEX.test(patientId)) {
		return [];
	}
	try {
		const res = await fetch(
			`/api/patients/${encodeURIComponent(patientId)}/photo-protocol`,
			{
				method: "GET",
				headers: denteClinicalReadHeaders(),
				...(signal ? { signal } : {}),
			},
		);
		if (!res.ok) {
			clientLogger.warn("[Showcase] Failed to fetch patient photo protocol", undefined, {
				module: "TreatmentPlanShowcase",
				status: res.status,
			});
			return [];
		}
		const rawJson: unknown = await res.json();
		const payload = unwrapApiEnvelope(rawJson);
		if (!isPlainRecord(payload) || !isPlainRecord(payload.protocol)) {
			return [];
		}
		const slots = payload.protocol.slots;
		if (!isPlainRecord(slots)) {
			return [];
		}
		const result: PatientShowcasePhoto[] = [];
		const seen = new Set<string>();
		for (const [slotId, val] of Object.entries(slots)) {
			if (!isPlainRecord(val)) continue;
			const rawUrl =
				typeof val.imageUrl === "string"
					? val.imageUrl
					: typeof val.url === "string"
						? val.url
						: typeof val.previewUrl === "string"
							? val.previewUrl
							: "";
			const imageUrl = rawUrl.trim();
			if (!imageUrl || imageUrl.startsWith("blob:") || seen.has(imageUrl)) continue;
			seen.add(imageUrl);
			const stageRaw = typeof val.stage === "string" ? val.stage.toLowerCase() : "before";
			const stage: PatientShowcasePhoto["stage"] =
				stageRaw === "after" ? "after" : stageRaw === "dsd" ? "dsd" : "before";
			const label =
				typeof val.label === "string" && val.label.trim()
					? val.label.trim()
					: stage === "after"
						? "Прогноз результата"
						: "До лечения";
			result.push({
				id: `${slotId}`,
				slotId,
				label,
				stage,
				imageUrl,
				toothNumbers: extractToothCodes(val.toothCode),
			});
		}
		const order: Record<PatientShowcasePhoto["stage"], number> = { before: 0, dsd: 1, after: 2 };
		result.sort((a, b) => order[a.stage] - order[b.stage]);
		return result;
	} catch (err: unknown) {
		if (err instanceof DOMException && err.name === "AbortError") {
			return [];
		}
		clientLogger.warn("[Showcase] Error loading patient photo protocol", err, {
			module: "TreatmentPlanShowcase",
		});
		return [];
	}
}
