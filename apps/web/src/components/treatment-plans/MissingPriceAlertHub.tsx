/**
 * MissingPriceAlertHub.tsx — Единый канонический SSOT модуль инлайн-оценки стоимости услуг.
 * Ликвидирован циклический микро-шредер и круговые зависимости (Мандат 8b, Мандат 8am).
 * Спокойный вид без кричащих красных баннеров (Мандат 8e).
 * Валидация целочисленных копеек (amountKopecks) без float-погрешностей.
 */

import React, { useMemo } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { Coins, Check, X, Edit3, PackageCheck, ShieldCheck } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney, getCurrencyInputMeta } from "../../i18n/formatDisplayMoney";
import type { TreatmentPlanItem } from "./types";
import { useMissingPriceAlert } from "./useMissingPriceAlert";
import { loadCanonicalPricelist } from "../catalog/pricelistCatalogData";
import { createPriceUpdatedPlanItem } from "./missingPriceItemUtils";
import { MissingPriceInlineEditor, type MissingPriceInlineEditorProps } from "./MissingPriceInlineEditor";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";

export type { MissingPriceInlineEditorProps };

export interface MissingPriceAlertProps {
	readonly item: TreatmentPlanItem;
	readonly onUpdatePrice?: ((itemId: string, newPriceRub: number) => void) | undefined;
	readonly onUpdateItem?: ((updatedItem: TreatmentPlanItem) => void) | undefined;
	readonly onKeepAgreedPrice?: ((itemId: string) => void) | undefined;
	readonly onApplyBundleBasePrice?: ((itemId: string, basePriceRub: number) => void) | undefined;
	readonly bundleBasePriceRub?: number | undefined;
	readonly variant?: "full" | "banner" | "inline" | "compact" | undefined;
	readonly organizationId?: string | null | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly className?: string | undefined;
}

export interface MissingPriceBannerAlertProps {
	readonly item: TreatmentPlanItem;
	readonly state: ReturnType<typeof useMissingPriceAlert>;
	readonly basePrice?: number | undefined;
	readonly onApplyBasePrice?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly className?: string | undefined;
}

export interface MissingPriceBannerActionsProps {
	readonly item: TreatmentPlanItem;
	readonly state: ReturnType<typeof useMissingPriceAlert>;
	readonly basePrice?: number | undefined;
	readonly onApplyBasePrice?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export interface MissingPriceBannerActionButtonsProps {
	readonly item: TreatmentPlanItem;
	readonly state: ReturnType<typeof useMissingPriceAlert>;
	readonly basePrice?: number | undefined;
	readonly onApplyBasePrice?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export interface MissingPriceBannerEditingActionsProps {
	readonly itemId: string;
	readonly state: ReturnType<typeof useMissingPriceAlert>;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export interface MissingPriceInlineAlertProps {
	readonly item: TreatmentPlanItem;
	readonly state: ReturnType<typeof useMissingPriceAlert>;
	readonly basePrice?: number | undefined;
	readonly onApplyBasePrice?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly className?: string | undefined;
}

export const MissingPriceBannerEditingActions: React.FC<MissingPriceBannerEditingActionsProps> = ({
	itemId,
	state,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const zeroLabel = formatMajorDisplayMoney(0, {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	});
	const {
		inputPrice,
		setInputPrice,
		error,
		setError,
		inputRef,
		handleSavePrice,
		handleKeyDown,
		setIsEditing,
	} = state;

	return (
		<div className="flex items-center gap-1.5 flex-wrap">
			<div className="relative inline-flex items-center">
				<DenteInput
					ref={inputRef}
					type="text"
					inputMode="decimal"
					value={inputPrice}
					onChange={(e) => {
						setInputPrice(e.target.value);
						if (error) setError(null);
					}}
					onKeyDown={handleKeyDown}
					placeholder="0"
					containerClassName="!w-28"
					className="!h-8 !px-2.5 text-xs font-sans tabular-nums font-bold !border-[var(--teal-border)]"
					data-testid={`full-price-input-${itemId}`}
					aria-label={`Цена процедуры (${currencyMeta.symbol})`}
				/>
				<span className="ml-1 text-xs font-bold text-[var(--muted,#64748b)]">{currencyMeta.symbol}</span>
			</div>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => setInputPrice("0")}
				className="sm:!h-8 dente-money font-sans tabular-nums"
				title={`Установить ${zeroLabel} (Гарантия)`}
			>
				{zeroLabel}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleSavePrice}
				className="sm:!h-8 !border-[var(--teal-border)] !text-[var(--primary-text)] !bg-[var(--teal-soft)]"
				data-testid={`full-price-save-btn-${itemId}`}
				title="Сохранить цену (Enter)"
				leftIcon={<Check className="w-3.5 h-3.5" />}
			>
				Готово
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => {
					setIsEditing(false);
					setError(null);
				}}
				className="sm:!h-8 sm:!w-8 !px-0"
				title="Отмена (Esc)"
				aria-label="Отменить ввод цены"
				data-testid={`full-price-cancel-btn-${itemId}`}
				leftIcon={<X className="w-3.5 h-3.5" />}
			/>

			{error && (
				<span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold ml-1">{error}</span>
			)}
		</div>
	);
};

export const MissingPriceBannerActionButtons: React.FC<MissingPriceBannerActionButtonsProps> = ({
	item,
	state,
	basePrice,
	onApplyBasePrice,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);
	const basePriceLabel = formatMajorDisplayMoney(basePrice ?? 0, moneyOpts);
	const { setIsEditing, handleSetWarrantyZeroPrice, handleKeepAgreedPrice } = state;

	return (
		<div className="flex items-center gap-1.5 flex-wrap">
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => setIsEditing(true)}
				className="sm:!h-8"
				data-testid={`full-price-edit-btn-${item.id}`}
				title="Указать договорную стоимость услуги"
				leftIcon={<Coins className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
			>
				Указать цену
			</DenteButton>

			{Boolean(basePrice && basePrice > 0 && onApplyBasePrice) && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onApplyBasePrice}
					className="sm:!h-8 !text-[var(--primary-text)] !bg-[var(--teal-soft)] !border-[var(--teal-border)]"
					data-testid={`full-base-price-btn-${item.id}`}
					title={`Применить базовую цену из каталога (${basePriceLabel})`}
					leftIcon={<PackageCheck className="w-3.5 h-3.5" />}
				>
					{`Базовая ${basePriceLabel}`}
				</DenteButton>
			)}

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleSetWarrantyZeroPrice}
				className="sm:!h-8 !text-[var(--success-fg)] !bg-[var(--success-soft)] !border-[var(--success-line)]"
				data-testid={`full-warranty-btn-${item.id}`}
				title={`Гарантийная процедура (${zeroLabel})`}
				leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
			>
				{`Гарантия ${zeroLabel}`}
			</DenteButton>

			{Boolean(item.isArchivedInCatalog || item.priceRub > 0) && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleKeepAgreedPrice}
					className="sm:!h-8"
					data-testid={`full-keep-agreed-btn-${item.id}`}
					title="Сохранить согласованную цену"
					leftIcon={<Check className="w-3.5 h-3.5" />}
				>
					По плану
				</DenteButton>
			)}
		</div>
	);
};

export const MissingPriceBannerActions: React.FC<MissingPriceBannerActionsProps> = ({
	item,
	state,
	basePrice,
	onApplyBasePrice,
	currencyCode,
	locale,
}) => {
	return (
		<div className="flex items-center gap-2 shrink-0 self-end sm:self-auto flex-wrap">
			{state.isEditing ? (
				<MissingPriceBannerEditingActions itemId={item.id} state={state} currencyCode={currencyCode} locale={locale} />
			) : (
				<MissingPriceBannerActionButtons
					item={item}
					state={state}
					basePrice={basePrice}
					onApplyBasePrice={onApplyBasePrice}
					currencyCode={currencyCode}
					locale={locale}
				/>
			)}
		</div>
	);
};

export const MissingPriceBannerAlert: React.FC<MissingPriceBannerAlertProps> = ({
	item,
	state,
	basePrice,
	onApplyBasePrice,
	currencyCode,
	locale,
	className = "",
}) => {
	const { error } = state;
	const displayCode = item.serviceCode || item.code804n;

	return (
		<div
			className={`missing-price-alert-full flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-2.5 rounded-xl border bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink)] text-xs transition-all shadow-2xs ${className}`.trim()}
			data-testid={`missing-price-alert-${item.id}`}
		>
			<div className="flex items-center gap-2.5 min-w-0">
				<div className="p-1.5 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)] shrink-0">
					<Coins size={15} />
				</div>
				<div className="flex flex-col min-w-0">
					<div className="font-semibold text-[var(--ink)] leading-snug">
						Индивидуальная цена услуги
					</div>
					<div className="text-[11px] text-[var(--muted,#64748b)] truncate">
						{displayCode ? `${displayCode} · ` : ""}{item.name}
					</div>
				</div>
			</div>

			<MissingPriceBannerActions
				item={item}
				state={state}
				basePrice={basePrice}
				onApplyBasePrice={onApplyBasePrice}
				currencyCode={currencyCode}
				locale={locale}
			/>

			{error && (
				<div className="w-full text-[11px] text-rose-600 font-bold sm:hidden">{error}</div>
			)}
		</div>
	);
};

export const MissingPriceInlineAlert: React.FC<MissingPriceInlineAlertProps> = ({
	item,
	state,
	basePrice,
	onApplyBasePrice,
	currencyCode,
	locale,
	className = "",
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);
	const basePriceLabel = formatMajorDisplayMoney(basePrice ?? 0, moneyOpts);
	const {
		isEditing,
		setIsEditing,
		inputPrice,
		setInputPrice,
		error,
		setError,
		inputRef,
		handleSetWarrantyZeroPrice,
		handleKeepAgreedPrice,
		handleSavePrice,
		handleKeyDown,
	} = state;

	return (
		<div
			className={`missing-price-alert-inline inline-flex items-center gap-2 px-2.5 py-1 rounded-xl text-xs font-medium border transition-colors bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink)] shadow-2xs ${className}`.trim()}
			data-testid={`missing-price-alert-${item.id}`}
		>
			<Coins size={14} className="text-[var(--teal-text)] shrink-0" />

			{isEditing ? (
				<MissingPriceInlineEditor
					itemId={item.id}
					inputRef={inputRef}
					inputPrice={inputPrice}
					setInputPrice={setInputPrice}
					error={error}
					setError={setError}
					handleKeyDown={handleKeyDown}
					handleSavePrice={handleSavePrice}
					setIsEditing={setIsEditing}
					currencyCode={currencyCode}
					locale={locale}
				/>
			) : (
				<div className="inline-flex items-center gap-1.5 flex-wrap">
					<span className="text-[11px] font-semibold text-[var(--muted,#64748b)]">
						Индивидуальная цена:
					</span>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setIsEditing(true)}
						className="sm:!h-7"
						data-testid={`inline-price-edit-btn-${item.id}`}
						title="Ввести цену вручную"
						leftIcon={<Edit3 className="w-3 h-3 text-[var(--primary-text)]" />}
					>
						Указать цену
					</DenteButton>

					{Boolean(basePrice && basePrice > 0 && onApplyBasePrice) && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onApplyBasePrice}
							className="sm:!h-7 !text-[var(--primary-text)] !bg-[var(--teal-soft)] !border-[var(--teal-border)]"
							data-testid={`inline-base-price-btn-${item.id}`}
							title={`Применить базовую цену каталога (${basePriceLabel})`}
							leftIcon={<PackageCheck className="w-3 h-3" />}
						>
							{`Базовая ${basePriceLabel}`}
						</DenteButton>
					)}

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleSetWarrantyZeroPrice}
						className="sm:!h-7 !text-[var(--success-fg)] !bg-[var(--success-soft)] !border-[var(--success-line)]"
						data-testid={`inline-warranty-btn-${item.id}`}
						title={`Гарантийный случай: бесплатная процедура (${zeroLabel})`}
						leftIcon={<ShieldCheck className="w-3 h-3" />}
					>
						{`Гарантия ${zeroLabel}`}
					</DenteButton>

					{Boolean(item.isArchivedInCatalog || item.priceRub > 0) && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleKeepAgreedPrice}
							className="sm:!h-7"
							data-testid={`inline-keep-agreed-btn-${item.id}`}
							title="Зафиксировать согласованную цену"
							leftIcon={<Check className="w-3 h-3" />}
						>
							По плану
						</DenteButton>
					)}
				</div>
			)}

			{error && (
				<span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold ml-1">{error}</span>
			)}
		</div>
	);
};

export const MissingPriceAlert: React.FC<MissingPriceAlertProps> = ({
	item,
	onUpdatePrice,
	onUpdateItem,
	onKeepAgreedPrice,
	onApplyBundleBasePrice,
	bundleBasePriceRub,
	variant = "inline",
	organizationId,
	currencyCode,
	locale,
	className = "",
}) => {
	const state = useMissingPriceAlert({
		item,
		onUpdatePrice,
		onUpdateItem,
		onKeepAgreedPrice,
	});

	const resolvedBasePrice = useMemo(() => {
		if (bundleBasePriceRub && bundleBasePriceRub > 0) return bundleBasePriceRub;
		if (item.unitPriceRub && item.unitPriceRub > 0) return item.unitPriceRub;
		if (item.currentCatalogPriceRub && item.currentCatalogPriceRub > 0) return item.currentCatalogPriceRub;
		const catalogCode = (item.serviceCode || item.code804n || "").trim().toUpperCase();
		if (catalogCode) {
			const activePricelist = loadCanonicalPricelist(organizationId);
			const matched = activePricelist.find(
				(p) =>
					p.isActive &&
					!p.isArchived &&
					[p.code804n, p.statutoryCode, p.serviceCode]
						.map((c) => (c || "").trim().toUpperCase())
						.includes(catalogCode),
			);
			if (matched && typeof matched.basePriceRub === "number" && matched.basePriceRub > 0) {
				return matched.basePriceRub;
			}
		}
		return undefined;
	}, [bundleBasePriceRub, item.unitPriceRub, item.currentCatalogPriceRub, item.serviceCode, item.code804n, organizationId]);

	const handleApplyBasePrice = () => {
		if (!resolvedBasePrice || resolvedBasePrice <= 0) return;
		state.setError(null);
		state.setIsEditing(false);
		if (onApplyBundleBasePrice) {
			onApplyBundleBasePrice(item.id, resolvedBasePrice);
		} else if (onUpdatePrice) {
			onUpdatePrice(item.id, resolvedBasePrice);
		}
		if (onUpdateItem) {
			onUpdateItem(createPriceUpdatedPlanItem(item, resolvedBasePrice));
		}
	};

	if (!state.isMissingPrice && !state.isEditing) {
		return null;
	}

	if (variant === "compact" || variant === "inline") {
		return (
			<MissingPriceInlineAlert
				item={item}
				state={state}
				basePrice={resolvedBasePrice}
				onApplyBasePrice={resolvedBasePrice ? handleApplyBasePrice : undefined}
				currencyCode={currencyCode}
				locale={locale}
				className={className}
			/>
		);
	}

	return (
		<MissingPriceBannerAlert
			item={item}
			state={state}
			basePrice={resolvedBasePrice}
			onApplyBasePrice={resolvedBasePrice ? handleApplyBasePrice : undefined}
			currencyCode={currencyCode}
			locale={locale}
			className={className}
		/>
	);
};

export const MissingPriceAlertHub: React.FC<MissingPriceAlertProps> = (props) => {
	return <MissingPriceAlert {...props} />;
};

export default MissingPriceAlertHub;
