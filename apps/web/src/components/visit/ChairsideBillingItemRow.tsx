/**
 * apps/web/src/components/visit/ChairsideBillingItemRow.tsx
 * Single item row in Chairside Service Billing list with inline price editing.
 */

import type { WorldCurrencyCode } from "@dental/shared";
import React, { useEffect, useRef, useState } from "react";
import { Check, ShieldCheck, Trash2 } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { getServiceBomMaterials, type ServiceBomMaterial } from "./chairsideBomMaterials.js";
import { ChairsideBomChips } from "./ChairsideBomChips.js";
import { ChairsidePriceEditor } from "./ChairsidePriceEditor.js";
import { ChairsideServiceHeader } from "./ChairsideServiceHeader.js";
import type { VisitBillingServiceItem } from "./visitBillingTypes.js";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { DenteButton } from "../ui";

export * from "./chairsideBomMaterials.js";

export interface ChairsideBillingItemRowProps {
	item: VisitBillingServiceItem;
	index: number;
	isWarranty100: boolean;
	readOnly?: boolean;
	onToggleWarranty: (id: string) => void;
	onQuantityChange: (id: string, delta: number) => void;
	onStepPrice: (id: string, delta: number) => void;
	onPriceChange: (id: string, newPrice: number) => void;
	onRemoveService: (id: string) => void;
	onStornoService?: (item: VisitBillingServiceItem, materials: ServiceBomMaterial[]) => void;
	onOpenMaterialDeduction?: (item: VisitBillingServiceItem) => void;
	visitId?: string | undefined;
	deductedConsumablesCount?: number | undefined;
	onConsumablesDeducted?: (() => void) | undefined;
	hasOverdraftWarning?: boolean;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export interface DelayedRemoveScheduler {
	readonly schedule: (id: string) => void;
	readonly cancel: () => void;
	readonly hasPending: () => boolean;
}

export function createDelayedRemoveScheduler(
	onRemove: (id: string) => void,
	delayMs = 180,
): DelayedRemoveScheduler {
	let timerId: ReturnType<typeof setTimeout> | null = null;
	const cancel = (): void => {
		if (timerId !== null) {
			clearTimeout(timerId);
			timerId = null;
		}
	};
	return {
		schedule: (id: string): void => {
			cancel();
			timerId = setTimeout(() => {
				timerId = null;
				onRemove(id);
			}, delayMs);
		},
		cancel,
		hasPending: (): boolean => timerId !== null,
	};
}

export const ChairsideBillingItemRow: React.FC<ChairsideBillingItemRowProps> = ({
	item, index, isWarranty100, readOnly = false, onToggleWarranty, onQuantityChange, onStepPrice,
	onPriceChange, onRemoveService, onStornoService, onOpenMaterialDeduction,
	visitId, deductedConsumablesCount, onConsumablesDeducted, hasOverdraftWarning = false,
	currencyCode, locale,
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
	const rowGrossRub = item.unitPriceRub * item.quantity;
	const isItemWarranty = item.isWarranty || isWarranty100;
	const rowDueRub = isItemWarranty ? 0 : rowGrossRub;
	const bomMaterials = getServiceBomMaterials(item.code804n, item.title, item.quantity);
	const showOverdraft = Boolean(hasOverdraftWarning || item.isOverdraft || item.hasOverdraft || bomMaterials.some((m) => m.isOverdraft));
	const [isCollapsing, setIsCollapsing] = useState(false);
	const [isFittingDone, setIsFittingDone] = useState(Boolean(item.fittingConfirmed));
	const onRemoveRef = useRef(onRemoveService);
	onRemoveRef.current = onRemoveService;
	const removeSchedulerRef = useRef<DelayedRemoveScheduler | null>(null);

	useEffect(() => {
		return () => {
			removeSchedulerRef.current?.cancel();
			removeSchedulerRef.current = null;
		};
	}, []);

	const handleRemove = () => {
		if (isCollapsing) return;
		setIsCollapsing(true);
		if (onStornoService) onStornoService(item, bomMaterials);
		if (typeof window !== "undefined") {
			emitClinicEvent("service:storno", { serviceId: item.id, serviceTitle: item.title, code804n: item.code804n, toothCode: item.toothCode, quantity: item.quantity, materials: bomMaterials, timestamp: new Date().toISOString() });
		}
		if (!removeSchedulerRef.current) {
			removeSchedulerRef.current = createDelayedRemoveScheduler((id) => onRemoveRef.current(id), 180);
		}
		removeSchedulerRef.current.schedule(item.id);
	};

	return (
		<div
			className={`p-3 rounded-xl border transition-all ${isCollapsing ? "animate-collapse" : ""} ${isItemWarranty ? "border-[var(--ok-border)] border-l-[3px] border-l-[var(--ok-fg)] bg-[var(--paper)]" : "border-[var(--line)] bg-[var(--paper-soft)]"}`}
			data-testid={`chairside-service-row-${item.id}`}
		>
			<div className="flex items-start justify-between gap-3 flex-wrap xl:flex-nowrap">
				<div className="min-w-0 flex-1 space-y-1">
					<ChairsideServiceHeader
						item={item}
						index={index}
						currencyCode={effectiveCurrency}
						locale={effectiveLocale}
					/>
					<div className="flex items-center gap-2 pt-0.5 flex-wrap">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleWarranty(item.id)}
							title={`Оформить как гарантийный случай (${zeroLabel})`}
							aria-pressed={Boolean(item.isWarranty)}
							className={`h-7 px-2.5 text-xs font-bold max-md:h-11 max-md:min-h-[44px] ${item.isWarranty ? "bg-[var(--ok-bg)] hover:opacity-90 text-[var(--ok-fg)] border-[var(--ok-border)] shadow-2xs" : "bg-[var(--paper)] hover:border-[var(--ok-border)] text-[var(--ok-fg)] border-[var(--line)]"}`}
							data-testid={`btn-warranty-toggle-${item.id}`}
							leftIcon={<ShieldCheck className="w-3 h-3 shrink-0 text-current" />}
						>
							<span>{item.isWarranty ? `Гарантия 100% (${zeroLabel})` : "По гарантии"}</span>
						</DenteButton>
						{(item.labOrderNumber || item.code804n?.startsWith("A16.07.004")) && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setIsFittingDone((p) => !p)}
								aria-pressed={isFittingDone}
								className={`h-7 px-2.5 text-xs font-bold max-md:h-11 max-md:min-h-[44px] ${isFittingDone ? "bg-[var(--ok-bg)] hover:opacity-90 text-[var(--ok-fg)] border-[var(--ok-border)] shadow-2xs" : "bg-[var(--paper)] text-[var(--ok-fg)] border-[var(--ok-border)] hover:bg-[var(--ok-bg)]"}`}
								data-testid={`chairside-confirm-fitting-btn-${item.id}`}
								leftIcon={<Check className="w-3 h-3 shrink-0 text-current" />}
							>
								<span>{isFittingDone ? "Примерка выполнена" : "Подтвердить примерку"}</span>
							</DenteButton>
						)}
					</div>
					<ChairsideBomChips
						item={item}
						materials={bomMaterials}
						showOverdraft={showOverdraft}
						visitId={visitId}
						deductedConsumablesCount={deductedConsumablesCount}
						readOnly={readOnly}
						onConsumablesDeducted={onConsumablesDeducted}
						onOpenMaterialDeduction={onOpenMaterialDeduction}
					/>
				</div>

				<div className="flex items-center gap-2 sm:gap-3 flex-wrap sm:flex-nowrap shrink-0 self-end sm:self-auto">
					<ChairsidePriceEditor
						item={item}
						onQuantityChange={onQuantityChange}
						onStepPrice={onStepPrice}
						onPriceChange={onPriceChange}
						currencyCode={effectiveCurrency}
						locale={effectiveLocale}
					/>
					<div className="w-20 sm:w-24 text-right">
						{item.isWarranty || isWarranty100 ? (
							<div className="dente-money text-xs font-bold font-sans tabular-nums text-[var(--ok-fg)]">{zeroLabel}<div className="text-xs font-normal text-[var(--ok-fg)]">Гарантия</div></div>
						) : item.requiresManualPricing && rowDueRub === 0 ? (
							<div
								className="dente-money text-xs font-semibold font-sans tabular-nums text-[var(--muted)]"
								title="Цена не задана в прейскуранте — укажите вручную"
								aria-label="Цена не задана"
							>
								—
								<div className="text-[11px] font-normal text-[var(--warn-fg)]">Цена не задана</div>
							</div>
						) : <div className="dente-money text-xs font-bold font-sans tabular-nums text-[var(--ink)]">{formatMajorDisplayMoney(rowDueRub, moneyOpts)}</div>}
					</div>
					{!readOnly && (
						<DenteButton
							type="button"
							variant="destructive-ghost"
							size="sm"
							onClick={handleRemove}
							title="Удалить услугу из визита"
							aria-label="Удалить услугу из визита"
							className="w-7 h-7 px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] text-[var(--ink-muted)] hover:text-[var(--bad-fg)] hover:bg-[var(--bad-bg)]"
							data-testid={`btn-remove-service-${item.id}`}
							leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0 text-current" />}
						/>
					)}
				</div>
			</div>
		</div>
	);
};
