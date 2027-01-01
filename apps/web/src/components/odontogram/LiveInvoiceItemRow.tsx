import { getCurrencySpec, majorToMinorUnits, type WorldCurrencyCode } from "@dental/shared";
import { Minus, Plus, Trash2 } from "lucide-react";
import type React from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { DenteButton } from "../ui";
import type { LiveInvoiceItem } from "./odontogramLiveInvoiceCalculations";

export interface LiveInvoiceItemRowProps {
	readonly item: LiveInvoiceItem;
	readonly onUpdateQty: (itemKey: string, delta: number) => void;
	readonly onExcludeItem: (itemKey: string) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const LiveInvoiceItemRow: React.FC<LiveInvoiceItemRowProps> = ({
	item,
	onUpdateQty,
	onExcludeItem,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const spec = getCurrencySpec(effectiveCurrency);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const itemKey = `${item.toothNumber}-${item.code}`;
	const unitMinor =
		typeof item.price === "number" && Number.isFinite(item.price)
			? majorToMinorUnits(item.price.toFixed(spec.minorUnitDigits), effectiveCurrency)
			: null;
	const subtotalMinor =
		effectiveCurrency === "RUB" &&
		typeof item.grossAmountKopecks === "number" &&
		Number.isSafeInteger(item.grossAmountKopecks)
			? BigInt(item.grossAmountKopecks)
			: unitMinor !== null
				? unitMinor * BigInt(Math.max(1, Math.round(item.quantity)))
				: null;

	return (
		<div className="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] hover:border-[var(--info-border)]/60 hover:bg-[var(--paper-strong)] transition-all">
			<div className="flex flex-col gap-0.5 flex-1 min-w-0">
				<div className="flex items-center gap-1.5 flex-wrap">
					<span className="text-xs font-black text-[var(--info-fg)] bg-[var(--info-bg)] px-1.5 py-0.5 rounded border border-[var(--info-border)]/30 font-mono">
						#{item.toothNumber}
					</span>
					<span className="text-xs text-[var(--muted)] font-mono font-semibold">
						{item.code}
					</span>
					<span className="text-xs px-1.5 py-0.2 rounded-md bg-[var(--paper-strong)] text-[var(--muted)] font-bold border border-[var(--line)]">
						{item.category}
					</span>
				</div>
				<span className="text-xs font-medium text-[var(--ink)] line-clamp-2">
					{item.title}
				</span>
				<div className="flex items-center gap-2 mt-1">
					<div className="flex items-center gap-1 bg-[var(--paper-strong)] border border-[var(--line)] rounded-md px-1 py-0.5">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onUpdateQty(itemKey, -1)}
							className="!px-1.5"
							title="Уменьшить количество"
							aria-label={`Уменьшить количество для зуба ${item.toothNumber}`}
							leftIcon={<Minus className="w-3.5 h-3.5 shrink-0 text-current" />}
						/>
						<span className="text-xs font-mono font-bold px-1.5">
							{item.quantity}
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onUpdateQty(itemKey, 1)}
							className="!px-1.5"
							title="Увеличить количество"
							aria-label={`Увеличить количество для зуба ${item.toothNumber}`}
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0 text-current" />}
						/>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onExcludeItem(itemKey)}
						className="text-rose-500 hover:text-rose-600 ml-1"
						title="Исключить из сметы"
						leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0 text-current" />}
					>
						<span>Убрать</span>
					</DenteButton>
				</div>
			</div>
			<div className="text-right shrink-0">
				<span className="dente-money text-sm font-bold text-[var(--ink)] font-sans tabular-nums">
					{subtotalMinor !== null ? formatMinorDisplayMoney(subtotalMinor, moneyOpts) : "Не в прайсе"}
				</span>
				{item.quantity > 1 && unitMinor !== null && (
					<div className="dente-money text-xs text-[var(--muted)] font-sans tabular-nums font-semibold">
						{formatMinorDisplayMoney(unitMinor, moneyOpts)}/ед.
					</div>
				)}
			</div>
		</div>
	);
};
