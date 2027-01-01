/**
 * @dental/web/components/hygiene/HygieneStudioProtocolSection.tsx
 *
 * Секция выбора клинического протокола чистки у кресла и списания расходников.
 * Мандаты: 8b (<=300 строк), 8am, 8e.
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { countLabel } from "../../lib/russianPlural";
import { CLEANING_PROTOCOLS, type CleaningProtocol } from "./hygieneCatalogData";
import { DenteButton } from "../ui/DenteButton";

export interface HygieneStudioProtocolSectionProps {
	readonly selectedProtocol: CleaningProtocol | null;
	readonly setSelectedProtocol: (p: CleaningProtocol | null) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const HygieneStudioProtocolSection: React.FC<HygieneStudioProtocolSectionProps> = ({
	selectedProtocol,
	setSelectedProtocol,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	return (
		<>
			{/* Процедуры у кресла */}
			<div>
				<div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Процедуры у кресла
					</span>
					<span className="text-xs text-[var(--ink-muted)]">
						{selectedProtocol ? "Услуга и материалы добавятся при сохранении" : "Необязательно — выберите для счёта и склада"}
					</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2">
					{CLEANING_PROTOCOLS.map((proto) => {
						const isSelected = selectedProtocol?.id === proto.id;
						return (
							<DenteButton
								key={proto.id}
								type="button"
								variant="ghost"
								size="md"
								aria-pressed={isSelected}
								data-testid={`hygiene-protocol-${proto.id}`}
								onClick={() => setSelectedProtocol(isSelected ? null : proto)}
								className={`!h-auto p-1.5 sm:p-2 text-left rounded-xl border flex-col items-stretch justify-between min-h-[56px] sm:min-h-[70px] whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full ${
									isSelected
										? "border-[var(--primary)] ring-2 ring-[var(--primary)]/20 bg-[var(--primary-soft)]"
										: "border-[var(--line)] bg-[var(--paper)] hover:border-[var(--primary)]/50"
								}`}
							>
								<div className="w-full">
									<div className="flex items-center justify-between gap-2">
										<span className="text-sm font-bold text-[var(--ink)]">
											{proto.title}
										</span>
										<span className="text-xs font-semibold px-2 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] shrink-0">
											{formatMajorDisplayMoney(proto.primaryService.priceRub, {
												currencyCode: effectiveCurrency,
												locale: effectiveLocale,
												trimWholeFraction: true,
											})}
										</span>
									</div>
									<p className="text-xs text-[var(--ink-muted)] mt-0.5 leading-snug font-normal">
										{proto.description}
									</p>
								</div>

								<div className="w-full flex items-center justify-between text-[11px] text-[var(--ink-muted)] pt-1 border-t border-[var(--line-subtle)] mt-1">
									<span>{countLabel(proto.consumables.length, "расходник", "расходника", "расходников")}</span>
									<span>{proto.durationMinutes} мин</span>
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
