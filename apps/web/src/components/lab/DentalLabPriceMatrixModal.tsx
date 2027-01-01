import { Check, Clock } from "lucide-react";
import React, { useState, useEffect } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { DenteButton, ResponsiveModalSurface } from "../ui/index.js";
import { DentalLabPriceMatrixHeader } from "./priceMatrixModules/DentalLabPriceMatrixHeader";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { isPlainRecord, isStringUnionValue, readOptionalStringProp } from "../../utils/typeGuards";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	CANONICAL_LAB_PRICE_MATRIX,
	type LabPriceMatrixItem,
} from "./priceMatrixModules/labPriceMatrixData";

const LAB_PRICE_CATEGORIES = ["crowns", "aesthetics", "removable", "aligners", "implants"] as const;

export { CANONICAL_LAB_PRICE_MATRIX, type LabPriceMatrixItem };

export interface DentalLabPriceMatrixModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSelectWorkType?: (item: LabPriceMatrixItem) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function DentalLabPriceMatrixModal({
	isOpen,
	onClose,
	onSelectWorkType,
	currencyCode,
	locale,
}: DentalLabPriceMatrixModalProps) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const [searchQuery, setSearchQuery] = useState("");
	const [categoryFilter, setCategoryFilter] = useState<string>("all");
	const [matrixItems, setMatrixItems] = useState<readonly LabPriceMatrixItem[]>(CANONICAL_LAB_PRICE_MATRIX);

	useEffect(() => {
		if (!isOpen) return;
		let isCancelled = false;
		async function loadPresets() {
			try {
				const res = await fetch("/api/clinical/dental-lab/presets", { headers: denteClinicalReadHeaders() });
				if (!res.ok) return;
				const rawPayload: unknown = await res.json();
				const unwrapped = unwrapApiEnvelope(rawPayload);
				const dataRec = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(rawPayload) ? rawPayload : null;
				const rawItems = Array.isArray(dataRec?.items)
					? dataRec.items
					: Array.isArray(dataRec?.presets)
						? dataRec.presets
						: null;
				if (rawItems && rawItems.length > 0 && !isCancelled) {
					const items: LabPriceMatrixItem[] = rawItems.filter(isPlainRecord).map((p, idx) => {
						const cat = isStringUnionValue(p.category, LAB_PRICE_CATEGORIES)
							? p.category
							: "crowns";
						const nameRu = readOptionalStringProp(p, "nameRu") || "Ортопедическая конструкция";
						return {
							id: readOptionalStringProp(p, "id") || `preset_${idx}`,
							category: cat,
							categoryTitleRu: readOptionalStringProp(p, "categoryTitleRu") || "Коронки и конструкции",
							nameRu,
							shortTitle: readOptionalStringProp(p, "shortTitle") || nameRu || "Конструкция",
							material: readOptionalStringProp(p, "material") || "Материал",
							turnaroundBusinessDays: Number(p.turnaroundBusinessDays || 5),
							suggestedCostRub: Number(p.suggestedCostRub || 0),
							suggestedPriceRub: Number(p.suggestedPriceRub || 0),
							doctorDeductionPct: Number(p.doctorDeductionPct || 50),
							...(p.specialInstructions ? { specialInstructions: String(p.specialInstructions) } : {}),
						};
					});
					setMatrixItems(items);
				}
			} catch (err) {
				clientLogger.warn("[DentalLabPriceMatrixModal] Ошибка загрузки пресетов ЗТЛ", err, { module: "DentalLab" });
			}
		}
		void loadPresets();
		return () => { isCancelled = true; };
	}, [isOpen]);

	if (!isOpen) return null;

	const filteredItems = matrixItems.filter((item) => {
		const matchCat =
			categoryFilter === "all" ||
			item.category === categoryFilter ||
			(categoryFilter === "fixed" && (item.category === "crowns" || item.category === "aesthetics"));
		const matchQuery =
			!searchQuery.trim() ||
			item.nameRu.toLowerCase().includes(searchQuery.toLowerCase()) ||
			item.material.toLowerCase().includes(searchQuery.toLowerCase());
		return matchCat && matchQuery;
	});

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Прайс-лист зуботехнических работ (ЗТЛ)"
			subtitle="Рекомендованные цены, себестоимость и клинические сроки"
			size="lg"
			testId="dental-lab-price-matrix-modal"
		>
			<div className="space-y-3">
				<DentalLabPriceMatrixHeader
					searchQuery={searchQuery}
					setSearchQuery={setSearchQuery}
					categoryFilter={categoryFilter}
					setCategoryFilter={setCategoryFilter}
				/>
				<div className="space-y-2">
					{filteredItems.map((item) => (
						<DenteButton
							key={item.id}
							type="button"
							variant="secondary"
							size="lg"
							fullWidth
							onClick={() => {
								onSelectWorkType?.(item);
								onClose();
							}}
							className="h-auto p-3 text-left bg-[var(--paper-soft)] hover:bg-[var(--paper)] justify-between gap-3"
						>
							<div className="min-w-0">
								<div className="font-semibold text-xs text-[var(--ink)] truncate">
									{item.nameRu}
								</div>
								<div className="text-xs text-[var(--ink-muted)] truncate">
									{item.material}
								</div>
								<div className="text-xs text-[var(--ink-muted)] mt-0.5 flex items-center gap-1">
									<Clock className="w-3.5 h-3.5 shrink-0" />
									<span>Срок: {item.turnaroundBusinessDays} раб. дн.</span>
								</div>
							</div>
							<div className="text-right shrink-0">
								<div className="dente-money font-sans tracking-tight font-medium text-right tabular-nums text-xs text-[var(--ink)]">
									{formatMajorDisplayMoney(item.suggestedPriceRub, moneyOpts)}
								</div>
								<div className="dente-money font-sans tracking-tight font-medium text-right tabular-nums text-xs text-[var(--ink-muted)]">
									ЗТЛ: {formatMajorDisplayMoney(item.suggestedCostRub, moneyOpts)}
								</div>
								<span className="mt-1 h-7 px-2.5 rounded-lg text-xs font-medium border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] inline-flex items-center gap-1.5 shadow-2xs">
									<Check className="w-3.5 h-3.5 shrink-0" />
									<span>Выбрать</span>
								</span>
							</div>
						</DenteButton>
					))}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
}

export default DentalLabPriceMatrixModal;
