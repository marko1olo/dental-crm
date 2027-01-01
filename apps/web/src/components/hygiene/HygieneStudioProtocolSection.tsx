/**
 * @dental/web/components/hygiene/HygieneStudioProtocolSection.tsx
 *
 * Секция выбора клинического протокола чистки у кресла и списания расходников.
 * Мандаты: 8b (<=300 строк), 8am, 8e.
 */

import React from "react";
import { rublesToKopecks, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatCompactMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { countLabel } from "../../lib/russianPlural";
import type { Dashboard } from "../../types";
import { CLEANING_PROTOCOLS, type CleaningProtocol } from "./hygieneCatalogData";
import { DenteButton } from "../ui/DenteButton";

type ServiceCatalogItem = Dashboard["serviceCatalog"][number];

export interface HygieneProtocolPriceResolution {
	readonly priceKopecks: number | null;
	readonly source: "clinic_pricelist" | "template_unlinked";
}

export function resolveHygieneProtocolPrice(
	proto: CleaningProtocol,
	serviceCatalog: readonly ServiceCatalogItem[] | undefined,
): HygieneProtocolPriceResolution {
	if (Array.isArray(serviceCatalog) && serviceCatalog.length > 0) {
		const codeKey = proto.primaryService.code.trim().toLowerCase();
		const titleKey = proto.primaryService.title.trim().toLowerCase();
		const match = serviceCatalog.find((item) => {
			if (item.active === false) return false;
			const itemCode = (item.code ?? item.nomenclatureCode ?? "").trim().toLowerCase();
			const itemTitle = (item.title ?? item.name ?? "").trim().toLowerCase();
			if (itemCode && itemCode === codeKey) return true;
			return Boolean(itemTitle && itemTitle === titleKey);
		});
		if (match) {
			const unitPriceKopecks =
				typeof match.basePriceKopecks === "number" && match.basePriceKopecks > 0
					? match.basePriceKopecks
					: typeof match.priceKopecks === "number" && match.priceKopecks > 0
						? match.priceKopecks
						: typeof match.basePriceRub === "number" && match.basePriceRub > 0
							? rublesToKopecks(match.basePriceRub)
							: 0;
			if (unitPriceKopecks > 0) {
				return { priceKopecks: unitPriceKopecks, source: "clinic_pricelist" };
			}
		}
	}
	return { priceKopecks: null, source: "template_unlinked" };
}

export interface HygieneStudioProtocolSectionProps {
	readonly selectedProtocol: CleaningProtocol | null;
	readonly setSelectedProtocol: (p: CleaningProtocol | null) => void;
	readonly serviceCatalog?: readonly ServiceCatalogItem[] | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const HygieneStudioProtocolSection: React.FC<HygieneStudioProtocolSectionProps> = ({
	selectedProtocol,
	setSelectedProtocol,
	serviceCatalog,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const hasCatalog = Array.isArray(serviceCatalog) && serviceCatalog.length > 0;
	return (
		<>
			{/* Процедуры у кресла */}
			<div>
				<div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Процедуры у кресла
					</span>
					<span className="text-xs text-[var(--ink-muted)]">
						{selectedProtocol
							? "Услуга и материалы добавятся при сохранении"
							: "Необязательно: выберите, чтобы добавить в счёт и списать материалы"}
					</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2">
					{CLEANING_PROTOCOLS.map((proto) => {
						const isSelected = selectedProtocol?.id === proto.id;
						const resolvedPrice = resolveHygieneProtocolPrice(proto, serviceCatalog);
						return (
							<DenteButton
								key={proto.id}
								type="button"
								variant="ghost"
								size="md"
								aria-pressed={isSelected}
								data-testid={`hygiene-protocol-${proto.id}`}
								onClick={() => setSelectedProtocol(isSelected ? null : proto)}
								className={`!h-auto p-2 sm:p-2.5 text-left rounded-xl border flex-col items-stretch justify-between min-h-[56px] sm:min-h-[70px] whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full ${
									isSelected
										? "border-[var(--primary)] ring-2 ring-[var(--primary)]/20 bg-[var(--primary-soft)]"
										: "border-[var(--line)] bg-[var(--paper)] hover:border-[var(--primary)]/50"
								}`}
							>
								<div className="w-full">
									<div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
										<span className="text-sm font-bold text-[var(--ink)]">
											{proto.title}
										</span>
										{resolvedPrice.priceKopecks !== null ? (
											<span className="dente-money text-xs font-semibold text-[var(--ink)] shrink-0 tabular-nums">
												{formatCompactMinorDisplayMoney(resolvedPrice.priceKopecks, {
													currencyCode: effectiveCurrency,
													locale: effectiveLocale,
												})}
											</span>
										) : (
											<span className="text-[11px] font-medium text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
												{hasCatalog ? "Не в прайсе" : "Цена из прайса при выборе"}
											</span>
										)}
									</div>
									<p className="text-xs text-[var(--ink-muted)] mt-0.5 leading-snug font-normal">
										{proto.description}
									</p>
								</div>

								<div className="w-full flex items-center justify-between text-[11px] text-[var(--ink-muted)] pt-1 border-t border-[var(--line-subtle)] mt-1">
									<span>{countLabel(proto.consumables.length, "расходник", "расходника", "расходников")}</span>
									<span className="tabular-nums">{proto.durationMinutes} мин</span>
								</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Сводка материалов по выбранному протоколу */}
			{selectedProtocol && (
				<div className="p-2.5 sm:p-3 bg-[var(--paper-soft)] rounded-xl text-xs space-y-1">
					<div className="font-semibold text-[var(--ink)] flex items-center justify-between gap-2">
						<span>Материалы по протоколу</span>
						<span className="text-[var(--ink-muted)] font-medium">Спишутся при сохранении</span>
					</div>
					<div className="flex flex-wrap gap-1.5 pt-1">
						{selectedProtocol.consumables.map((item, idx) => (
							<span
								key={idx}
								className="px-2 py-0.5 rounded-md bg-[var(--paper-soft)] text-[var(--ink-muted)] text-[11px] border border-[var(--line-subtle)]"
							>
								{item}
							</span>
						))}
					</div>
				</div>
			)}
		</>
	);
};

HygieneStudioProtocolSection.displayName = "HygieneStudioProtocolSection";
