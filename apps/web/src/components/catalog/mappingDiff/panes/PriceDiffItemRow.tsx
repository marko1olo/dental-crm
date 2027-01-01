/**
 * DENTE Dental CRM — Mapped Service Row Presentation & 1-Click Action Controls
 * Unified SSOT Presentation Module (Mandates 8b, 8zi, 8e, 8am)
 */

import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { Check, Link2, Plus, X } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	getCurrencyInputMeta,
} from "../../../../i18n/formatDisplayMoney";
import { DenteButton, DenteInput, DenteSelect } from "../../../ui";
import type {
	ExistingCatalogReference,
	IngestedMappingItem,
	MappingConfidenceKind,
	SuggestedAction,
} from "../types";

/* --- Subcomponent: Confidence & Action Badges --- */

export const PriceDiffRowBadges: React.FC<{
	readonly confidence: number;
	readonly kind: MappingConfidenceKind;
	readonly action: SuggestedAction;
}> = ({ confidence, kind, action }) => {
	const percent = Math.round(confidence * 100);

	const renderConfidenceBadge = () => {
		if (kind === "exact_code") {
			return (
				<span
					className="pricelist-diff-confidence-badge exact"
					title="Точный код классификатора прейскуранта"
				>
					{`${percent}% Код услуги`}
				</span>
			);
		}
		if (confidence >= 0.85 || kind === "high_keyword") {
			return (
				<span
					className="pricelist-diff-confidence-badge high"
					title="Высокая уверенность сопоставления"
				>
					{`${percent}% Высокая`}
				</span>
			);
		}
		if (confidence >= 0.7 || kind === "medium_category") {
			return (
				<span
					className="pricelist-diff-confidence-badge medium"
					title="Средняя уверенность сопоставления"
				>
					{`${percent}% Средняя`}
				</span>
			);
		}
		return (
			<span
				className="pricelist-diff-confidence-badge low"
				title="Низкая уверенность: требуется ручной выбор соответствия"
			>
				{`${percent}% Требует выбора`}
			</span>
		);
	};

	const renderActionBadge = () => {
		switch (action) {
			case "create_new":
				return <span className="pricelist-diff-action-tag create">+ Новая</span>;
			case "update_existing":
				return <span className="pricelist-diff-action-tag update">Обновить цену</span>;
			case "link_existing":
				return <span className="pricelist-diff-action-tag link">Привязана</span>;
			default:
				return null;
		}
	};

	return (
		<>
			{renderConfidenceBadge()}
			{renderActionBadge()}
		</>
	);
};

/* --- Subcomponent: Row Price Column & 1-Click Modifiers --- */

export const PriceDiffRowPriceCol: React.FC<{
	readonly item: IngestedMappingItem;
	readonly editingPriceId: string | null;
	readonly editingPriceBuffer: string;
	readonly onStartEditPrice: () => void;
	readonly onPriceBufferChange: (val: string) => void;
	readonly onCommitPrice: (val: string) => void;
	readonly onCancelEditPrice: () => void;
	readonly onModifyDelta: (deltaRub: number) => void;
	readonly onSetZeroPrice: () => void;
	readonly formatPrice: (rub: number) => string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}> = ({
	item,
	editingPriceId,
	editingPriceBuffer,
	onStartEditPrice,
	onPriceBufferChange,
	onCommitPrice,
	onCancelEditPrice,
	onModifyDelta,
	onSetZeroPrice,
	formatPrice,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const formatStep = (amount: number): string =>
		formatMajorDisplayMoney(amount, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			trimWholeFraction: true,
		});
	const safeFormatPrice = (amount: number): string =>
		effectiveCurrency === "RUB" && currencyCode === undefined && locale === undefined
			? formatPrice(amount)
			: formatStep(amount);
	const zeroLabel = formatStep(0);
	const step100Label = formatStep(100);
	const step500Label = formatStep(500);
	const isWarranty = item.priceRub === 0;
	const isEditingPrice = editingPriceId === item.id;

	return (
		<div className="pricelist-diff-price-col">
			{isEditingPrice ? (
				<div className="pricelist-diff-inline-input-box">
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						containerClassName="min-w-0"
						className="pricelist-diff-price-input"
						autoFocus
						value={editingPriceBuffer}
						onChange={(e) => onPriceBufferChange(e.target.value.replace(/[^\d]/g, ""))}
						onKeyDown={(e) => {
							if (e.key === "Enter") onCommitPrice(editingPriceBuffer);
							else if (e.key === "Escape") onCancelEditPrice();
						}}
						onBlur={() => onCommitPrice(editingPriceBuffer)}
					/>
					<span style={{ fontSize: "0.6875rem", color: "var(--muted)" }}>{inputMeta.symbol}</span>
				</div>
			) : (
				<DenteButton
					variant="ghost"
					size="sm"
					className={isWarranty ? "text-[var(--ok-fg)]" : ""}
					onClick={onStartEditPrice}
					title="Нажмите, чтобы изменить цену вручную"
				>
					{isWarranty ? `${zeroLabel} (Гарантия)` : safeFormatPrice(item.priceRub)}
				</DenteButton>
			)}

			<div className="pricelist-diff-price-modifiers">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onModifyDelta(-500)}
					title={`Вычесть ${step500Label}`}
				>
					{`${RU_MONEY_MINUS}${step500Label}`}
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onModifyDelta(-100)}
					title={`Вычесть ${step100Label}`}
				>
					{`${RU_MONEY_MINUS}${step100Label}`}
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onModifyDelta(100)}
					title={`Прибавить ${step100Label}`}
				>
					{`+${step100Label}`}
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onModifyDelta(500)}
					title={`Прибавить ${step500Label}`}
				>
					{`+${step500Label}`}
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					className={isWarranty ? "border-[var(--ok-fg)] text-[var(--ok-fg)]" : ""}
					onClick={onSetZeroPrice}
					title={`Установить ${zeroLabel} (Гарантия / Бесплатно)`}
				>
					{zeroLabel}
				</DenteButton>
			</div>
		</div>
	);
};

/* --- Subcomponent: Row Actions & Link Drawer --- */

export const PriceDiffRowActions: React.FC<{
	readonly item: IngestedMappingItem;
	readonly isLinking: boolean;
	readonly onSetCreateNew: () => void;
	readonly onStartLinking: () => void;
	readonly onCancelLinking: () => void;
	readonly onToggleApprove: () => void;
}> = ({
	item,
	isLinking,
	onSetCreateNew,
	onStartLinking,
	onCancelLinking,
	onToggleApprove,
}) => {
	return (
		<div className="pricelist-diff-row-actions">
			<DenteButton
				variant={item.suggestedAction === "create_new" ? "secondary" : "ghost"}
				size="sm"
				className={item.suggestedAction === "create_new" ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}
				onClick={onSetCreateNew}
				title="Создать новую услугу в прейскуранте"
				leftIcon={<Plus className="w-3 h-3" />}
			>
				Новая
			</DenteButton>

			<DenteButton
				variant={item.suggestedAction === "link_existing" ? "secondary" : "ghost"}
				size="sm"
				className={item.suggestedAction === "link_existing" ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}
				onClick={isLinking ? onCancelLinking : onStartLinking}
				title="Привязать к существующей позиции каталога"
				leftIcon={<Link2 className="w-3 h-3" />}
			>
				Привязать
			</DenteButton>

			<DenteButton
				variant={item.isApproved ? "secondary" : "ghost"}
				size="sm"
				className={item.isApproved ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}
				onClick={onToggleApprove}
				title={
					item.isApproved
						? "Услуга будет загружена (нажмите, чтобы исключить)"
						: "Исключено из загрузки (нажмите, чтобы включить)"
				}
				aria-label={item.isApproved ? "Исключить услугу" : "Включить услугу"}
				leftIcon={<Check className="w-3.5 h-3.5" />}
			/>
		</div>
	);
};

export function formatCatalogOptionPrice(
	basePriceRub: number | null | undefined,
	formatPrice: (amount: number) => string,
): string {
	return typeof basePriceRub === "number" && Number.isFinite(basePriceRub)
		? formatPrice(basePriceRub)
		: "—";
}

export const PriceDiffRowLinkDrawer: React.FC<{
	readonly item: IngestedMappingItem;
	readonly existingCatalog: readonly ExistingCatalogReference[];
	readonly onLinkExisting: (targetServiceId: string) => void;
	readonly onCancelLinking: () => void;
	readonly formatPrice: (rub: number) => string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}> = ({ item, existingCatalog, onLinkExisting, onCancelLinking, formatPrice, currencyCode, locale }) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const safeFormatPrice = (amount: number): string =>
		effectiveCurrency === "RUB" && currencyCode === undefined && locale === undefined
			? formatPrice(amount)
			: formatMajorDisplayMoney(amount, {
					currencyCode: effectiveCurrency,
					...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
					trimWholeFraction: true,
				});
	return (
		<div className="pricelist-diff-link-drawer">
			{existingCatalog.length > 0 ? (
				<DenteSelect
					className="flex-1 min-w-0"
					placeholder="Выберите существующую услугу клиники..."
					options={existingCatalog.map((catItem) => ({
						value: catItem.id,
						label: `${catItem.code ? `[${catItem.code}] ` : ""}${catItem.title} (${formatCatalogOptionPrice(catItem.basePriceRub, safeFormatPrice)})`,
					}))}
					value={item.matchedExistingServiceId ?? ""}
					onChange={(value) => {
						if (value) onLinkExisting(value);
					}}
				/>
			) : (
				<div style={{ fontSize: "0.75rem", color: "var(--muted)", flex: 1 }}>
					В каталоге клиники пока нет сохранённых услуг. Будет создана как новая.
				</div>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onCancelLinking}
				title="Отмена"
				aria-label="Отмена привязки"
				leftIcon={<X className="w-3.5 h-3.5" />}
			/>
		</div>
	);
};

/* --- Subcomponent: Single Mapped Item Row --- */

export interface PriceDiffItemRowProps {
	readonly item: IngestedMappingItem;
	readonly isLinking: boolean;
	readonly isHovered: boolean;
	readonly editingPriceId: string | null;
	readonly editingPriceBuffer: string;
	readonly existingCatalog: readonly ExistingCatalogReference[];
	readonly onHover: (id: string | null) => void;
	readonly onToggleApprove: () => void;
	readonly onSetCreateNew: () => void;
	readonly onStartLinking: () => void;
	readonly onCancelLinking: () => void;
	readonly onLinkExisting: (targetId: string) => void;
	readonly onStartEditPrice: () => void;
	readonly onPriceBufferChange: (val: string) => void;
	readonly onCommitPrice: (val: string) => void;
	readonly onCancelEditPrice: () => void;
	readonly onModifyDelta: (deltaRub: number) => void;
	readonly onSetZeroPrice: () => void;
	readonly formatPrice: (rub: number) => string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const PriceDiffItemRow: React.FC<PriceDiffItemRowProps> = ({
	item,
	isLinking,
	isHovered,
	editingPriceId,
	editingPriceBuffer,
	existingCatalog,
	onHover,
	onToggleApprove,
	onSetCreateNew,
	onStartLinking,
	onCancelLinking,
	onLinkExisting,
	onStartEditPrice,
	onPriceBufferChange,
	onCommitPrice,
	onCancelEditPrice,
	onModifyDelta,
	onSetZeroPrice,
	formatPrice,
	currencyCode,
	locale,
}) => {
	const isDismissed = !item.isApproved;

	return (
		<div
			className={`pricelist-diff-mapped-row ${isHovered ? "is-hovered" : ""} ${isDismissed ? "is-dismissed" : ""}`}
			onMouseEnter={() => onHover(item.id)}
			onMouseLeave={() => onHover(null)}
			data-testid={`diff-mapped-row-${item.id}`}
		>
			<div className="pricelist-diff-mapped-header">
				<div className="pricelist-diff-badges-wrap">
					{item.code804n ? (
						<span className="pricelist-diff-statutory-code" title={item.statutoryTitle804n}>
							{item.code804n}
						</span>
					) : null}
					<PriceDiffRowBadges
						confidence={item.confidence}
						kind={item.confidenceKind}
						action={item.suggestedAction}
					/>
				</div>

				<div className="pricelist-diff-mapped-title-block">
					<div className="pricelist-diff-title-row">
						<span className="pricelist-diff-commercial-title" title={item.cleanedTitle}>
							{item.cleanedTitle}
						</span>
					</div>
					<div
						className="pricelist-diff-statutory-title"
						title={`Номенклатура: ${item.statutoryTitle804n}`}
					>
						{`Номенклатура: ${item.statutoryTitle804n}`}
					</div>
				</div>
			</div>

			<PriceDiffRowPriceCol
				item={item}
				editingPriceId={editingPriceId}
				editingPriceBuffer={editingPriceBuffer}
				onStartEditPrice={onStartEditPrice}
				onPriceBufferChange={onPriceBufferChange}
				onCommitPrice={onCommitPrice}
				onCancelEditPrice={onCancelEditPrice}
				onModifyDelta={onModifyDelta}
				onSetZeroPrice={onSetZeroPrice}
				formatPrice={formatPrice}
				currencyCode={currencyCode}
				locale={locale}
			/>

			<PriceDiffRowActions
				item={item}
				isLinking={isLinking}
				onSetCreateNew={onSetCreateNew}
				onStartLinking={onStartLinking}
				onCancelLinking={onCancelLinking}
				onToggleApprove={onToggleApprove}
			/>

			{isLinking && (
				<PriceDiffRowLinkDrawer
					item={item}
					existingCatalog={existingCatalog}
					onLinkExisting={onLinkExisting}
					onCancelLinking={onCancelLinking}
					formatPrice={formatPrice}
					currencyCode={currencyCode}
					locale={locale}
				/>
			)}
		</div>
	);
};
