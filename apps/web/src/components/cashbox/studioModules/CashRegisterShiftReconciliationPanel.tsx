/**
 * CashRegisterShiftReconciliationPanel.tsx — Панель «Сверка смены и корректировки»
 * внутри вкладки «Смена и Z-отчёт» Кассовой студии.
 *
 * Доступно владельцу, администратору, руководителю и бухгалтеру; строго 0px для врача (8n).
 * Подключает 9 кассовых эндпоинтов без стены кнопок и без конкурирующего Primary CTA (8am).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import { useIsMobile } from "../../../hooks/useIsMobile.js";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { fetchCashboxShiftsRaw } from "../../shift/cashShiftService.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteSegmented } from "../../ui/DenteSegmented.js";
import { DenteSelect } from "../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../ui/DenteStatusBanner.js";
import {
	canAccessCashboxReconciliation,
	parseCashShiftOptions,
	type CashShiftOptionItem,
} from "./reconciliation/shiftReconciliationHelpers.js";
import { ShiftAcquiringReconciliationTab } from "./reconciliation/ShiftAcquiringReconciliationTab.js";
import { ShiftSberbankGatewayTab } from "./reconciliation/ShiftSberbankGatewayTab.js";
import { ShiftHandoverDiscrepancyTab } from "./reconciliation/ShiftHandoverDiscrepancyTab.js";
import { ShiftAccountingAdjustmentsTab } from "./reconciliation/ShiftAccountingAdjustmentsTab.js";

export type ReconciliationSubTab = "acquiring" | "sberbank" | "discrepancy" | "adjustments";

export interface CashRegisterShiftReconciliationPanelProps {
	readonly shiftId?: string | undefined;
	readonly initialCashDrawerKopecks: bigint;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly visitId?: string | undefined;
	readonly invoiceId?: string | undefined;
	readonly userRole?: string | null | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly defaultExpanded?: boolean | undefined;
	readonly initialSubTab?: ReconciliationSubTab | undefined;
}

const SUB_TABS: readonly {
	readonly value: ReconciliationSubTab;
	readonly label: string;
	readonly shortLabel: string;
	readonly testId: string;
}[] = [
	{ value: "acquiring", label: "Терминал", shortLabel: "Терминал", testId: "recon-tab-acquiring" },
	{ value: "sberbank", label: "Сбербанк", shortLabel: "Сбербанк", testId: "recon-tab-sberbank" },
	{ value: "discrepancy", label: "Расхождения", shortLabel: "Расхождения", testId: "recon-tab-discrepancy" },
	{ value: "adjustments", label: "Корректировки", shortLabel: "Записи", testId: "recon-tab-adjustments" },
];

export const CashRegisterShiftReconciliationPanel: React.FC<CashRegisterShiftReconciliationPanelProps> = ({
	shiftId: propShiftId,
	initialCashDrawerKopecks,
	patientId,
	patientName,
	visitId,
	invoiceId,
	userRole,
	clinicTimezone,
	defaultExpanded = false,
	initialSubTab = "acquiring",
}) => {
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const isMobile = useIsMobile(768);
	const canAccess = canAccessCashboxReconciliation({ userRole, clinicMode });

	const [isExpanded, setIsExpanded] = useState(defaultExpanded);
	const [activeSubTab, setActiveSubTab] = useState<ReconciliationSubTab>(initialSubTab);
	const [shifts, setShifts] = useState<readonly CashShiftOptionItem[]>([]);
	const [selectedShiftId, setSelectedShiftId] = useState(propShiftId ?? "");
	const [shiftsError, setShiftsError] = useState<string | null>(null);
	const [isLoadingShifts, setIsLoadingShifts] = useState(false);
	const isMountedRef = useRef(true);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
		};
	}, []);

	const loadShifts = useCallback(async () => {
		if (!canAccess || typeof fetch !== "function") return;
		setIsLoadingShifts(true);
		setShiftsError(null);
		try {
			const res = await fetchCashboxShiftsRaw();
			if (!isMountedRef.current) return;
			if (!res.ok) {
				setShiftsError("Не удалось загрузить список кассовых смен. Вы можете повторить попытку.");
				return;
			}
			const raw: unknown = await res.json();
			if (!isMountedRef.current) return;
			const parsed = parseCashShiftOptions(unwrapApiEnvelope(raw));
			setShifts(parsed);
			setSelectedShiftId((current) => {
				if (current && parsed.some((s) => s.id === current)) return current;
				const openShift = parsed.find((s) => s.status === "open");
				return openShift?.id ?? parsed[0]?.id ?? current;
			});
		} catch (err: unknown) {
			if (!isMountedRef.current) return;
			setShiftsError(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить кассовые смены.",
			);
		} finally {
			if (isMountedRef.current) {
				setIsLoadingShifts(false);
			}
		}
	}, [canAccess]);

	useEffect(() => {
		if (!isExpanded || !canAccess) return;
		if (propShiftId && !selectedShiftId) {
			setSelectedShiftId(propShiftId);
		}
		if (shifts.length === 0) {
			void loadShifts();
		}
	}, [isExpanded, canAccess, propShiftId, selectedShiftId, shifts.length, loadShifts]);

	const activeShift = useMemo(
		() => shifts.find((s) => s.id === selectedShiftId) ?? null,
		[shifts, selectedShiftId],
	);

	// Mandate 8n: strictly 0px for non-solo clinical roles ("doctor", etc.)
	if (!canAccess) {
		return null;
	}

	const effectiveShiftId = selectedShiftId || propShiftId || "";

	return (
		<section
			className="pt-3 border-t border-[var(--line-subtle)] space-y-3"
			data-testid="cashbox-shift-reconciliation-panel"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0 flex items-center gap-2">
					<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<div className="min-w-0">
						<h4 className="m-0 text-xs font-bold text-[var(--ink)]">
							Сверка смены и корректировки
						</h4>
						<p className="m-0 text-[11px] text-[var(--ink-muted)]">
							Терминал оплаты, Сбербанк, акты расхождения и корректировки периодов
						</p>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setIsExpanded((prev) => !prev)}
					rightIcon={
						isExpanded ? (
							<ChevronUp className="w-3.5 h-3.5 shrink-0" />
						) : (
							<ChevronDown className="w-3.5 h-3.5 shrink-0" />
						)
					}
					data-testid="btn-toggle-shift-reconciliation-panel"
					className="max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
				>
					{isExpanded ? "Свернуть" : "Открыть сверку"}
				</DenteButton>
			</div>

			{isExpanded ? (
				<div className="space-y-4">
					{shiftsError ? (
						<DenteStatusBanner
							tone="warning"
							message={shiftsError}
							actionLabel="Повторить"
							onAction={() => void loadShifts()}
						/>
					) : null}

					{shifts.length > 0 ? (
						<div className="flex flex-col sm:flex-row sm:items-center gap-2">
							<span className="text-xs text-[var(--ink-muted)] shrink-0">Смена:</span>
							<div className="flex-1 min-w-0">
								<DenteSelect
									ariaLabel="Выбор кассовой смены для сверки"
									testId="select-reconciliation-shift"
									value={effectiveShiftId}
									onChange={setSelectedShiftId}
									options={shifts.map((s) => ({
										value: s.id,
										label: `Смена №${s.shiftNumber || 1} (${s.status === "open" ? "открыта" : "закрыта"})`,
									}))}
								/>
							</div>
						</div>
					) : isLoadingShifts ? (
						<div className="text-xs text-[var(--ink-muted)]">Загружаем список смен</div>
					) : null}

					{isMobile ? (
						<DenteSelect
							ariaLabel="Раздел сверки смены"
							testId="select-reconciliation-subtab"
							value={activeSubTab}
							onChange={(val) => {
								const found = SUB_TABS.find((t) => t.value === val);
								if (found) setActiveSubTab(found.value);
							}}
							options={SUB_TABS.map((t) => ({ value: t.value, label: t.label }))}
						/>
					) : (
						<DenteSegmented
							size="sm"
							value={activeSubTab}
							onChange={setActiveSubTab}
							ariaLabel="Разделы сверки смены"
							options={SUB_TABS}
						/>
					)}

					{activeSubTab === "acquiring" ? (
						<ShiftAcquiringReconciliationTab
							shiftId={effectiveShiftId}
							clinicTimezone={clinicTimezone}
						/>
					) : null}

					{activeSubTab === "sberbank" ? (
						<ShiftSberbankGatewayTab
							defaultPatientId={patientId}
							defaultPatientName={patientName}
							defaultVisitId={visitId}
							defaultInvoiceId={invoiceId}
						/>
					) : null}

					{activeSubTab === "discrepancy" ? (
						<ShiftHandoverDiscrepancyTab
							shiftId={effectiveShiftId}
							cashBoxId={activeShift?.cashBoxId}
							expectedCashKopecks={initialCashDrawerKopecks}
						/>
					) : null}

					{activeSubTab === "adjustments" ? (
						<ShiftAccountingAdjustmentsTab
							shiftId={effectiveShiftId || undefined}
							cashBoxId={activeShift?.cashBoxId}
							clinicTimezone={clinicTimezone}
						/>
					) : null}
				</div>
			) : null}
		</section>
	);
};
