/**
 * apps/web/src/components/shift/CashShiftClosingModal.tsx
 *
 * Canonical SSOT Cash Register Shift Close & Z-Report Modal.
 * Governed by:
 * - Mandate 8e: Doctor & Cashier Autonomy (0 disabled buttons, soft-focus defaults).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (No forced citizen INN).
 * - Mandate 8am: Exactly ONE Primary CTA button in var(--teal) per visible context.
 * - Mandate 8x & 8ap: Clean clinical and cashier language without Soviet law codes.
 * - Apple HIG: Native Mobile Bottom Sheet, touch targets >= 44x44px, safe-area protection.
 * - Integer Kopeck Math: Strict rubToKopecks/kopecksToRub without floating-point errors.
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { generateUuidV7, kopecksToRub, rubToKopecks } from "@dental/shared";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton, DenteSegmented, ResponsiveModalSurface } from "../ui";
import {
	reconcileAcquiringWithKkt,
	type AcquiringTerminalTransaction,
	type KktFiscalElectronicRecord,
} from "./acquiringReconciliation.js";
import { CashShiftRevenueAndCashPanel } from "./cashShiftClosing/CashShiftRevenueAndCashPanel";
import { PaymentSagaAndMarkingPanel } from "./cashShiftClosing/PaymentSagaAndMarkingPanel";
import {
	closeCashShift,
	fetchCurrentCashShift,
	type CashShiftAutoFetchedData,
	type ZReportData,
} from "./cashShiftClosing/shiftClosingApi";

export type { ZReportData };

export interface CashShiftClosingModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly shiftNumber?: number | undefined;
	readonly cashierFullName?: string | undefined;
	readonly cashierName?: string | undefined;
	readonly clinicLegalName?: string | undefined;
	readonly initialChangeFundRub?: number | undefined;
	readonly cashInDrawerRub?: number | undefined;
	readonly incomeCashRub?: number | undefined;
	readonly incomeElectronicRub?: number | undefined;
	readonly incomeSbpRub?: number | undefined;
	readonly advanceOffsetRub?: number | undefined;
	readonly returnTotalRub?: number | undefined;
	readonly insuranceTotalRub?: number | undefined;
	readonly netRevenueRub?: number | undefined;
	readonly acquiringTransactions?: readonly AcquiringTerminalTransaction[] | undefined;
	readonly kktElectronicRecords?: readonly KktFiscalElectronicRecord[] | undefined;
	readonly onShiftClosed?: ((zReportData: ZReportData) => void) | undefined;
}

export const CashShiftClosingModal: React.FC<CashShiftClosingModalProps> = ({
	isOpen,
	onClose,
	shiftNumber: shiftNumberProp,
	cashierFullName: cashierFullNameProp,
	cashierName,
	clinicLegalName = "",
	initialChangeFundRub: initialChangeFundRubProp,
	cashInDrawerRub: cashInDrawerRubProp,
	incomeCashRub: incomeCashRubProp,
	incomeElectronicRub: incomeElectronicRubProp,
	incomeSbpRub: incomeSbpRubProp,
	advanceOffsetRub: advanceOffsetRubProp,
	returnTotalRub: returnTotalRubProp,
	insuranceTotalRub: insuranceTotalRubProp,
	netRevenueRub: netRevenueRubProp,
	acquiringTransactions,
	kktElectronicRecords,
	onShiftClosed,
}) => {
	const cashierFullName = cashierFullNameProp || cashierName || "Администратор / Кассир";

	const [autoFetchedData, setAutoFetchedData] = useState<CashShiftAutoFetchedData | null>(null);
	const [shiftLoadError, setShiftLoadError] = useState<string | null>(null);
	const [isShiftLoading, setIsShiftLoading] = useState<boolean>(false);
	const needsAutoFetch = incomeCashRubProp === undefined;

	const loadCurrentShift = useCallback(async (isActiveRef?: { current: boolean }) => {
		if (!needsAutoFetch) return;
		setIsShiftLoading(true);
		setShiftLoadError(null);
		try {
			const data = await fetchCurrentCashShift();
			if (isActiveRef && !isActiveRef.current) return;
			setAutoFetchedData(data);
		} catch (err: unknown) {
			if (isActiveRef && !isActiveRef.current) return;
			const message =
				err instanceof Error && err.message.trim()
					? err.message
					: "Ошибка соединения с сервером при загрузке кассовой смены";
			clientLogger.warn(
				"[CashShiftClosingModal] Не удалось загрузить данные кассовой смены",
				err,
				{ module: "Shift" },
			);
			setAutoFetchedData(null);
			setShiftLoadError(message);
		} finally {
			if (!isActiveRef || isActiveRef.current) {
				setIsShiftLoading(false);
			}
		}
	}, [needsAutoFetch]);

	useEffect(() => {
		if (!isOpen || !needsAutoFetch) return;
		const isActiveRef = { current: true };
		void loadCurrentShift(isActiveRef);
		return () => {
			isActiveRef.current = false;
		};
	}, [isOpen, needsAutoFetch, loadCurrentShift]);

	const hasShiftData = !needsAutoFetch || autoFetchedData !== null;
	const shiftNumber = autoFetchedData?.shiftNumber ?? shiftNumberProp ?? (hasShiftData ? 1 : 0);
	const initialChangeFundRub =
		initialChangeFundRubProp ?? autoFetchedData?.initialChangeFundRub ?? 0;
	const cashInDrawerRub = cashInDrawerRubProp ?? autoFetchedData?.cashInDrawerRub;

	// Revenue numbers in integer kopecks
	const totalCashRevenue = Math.max(0, incomeCashRubProp ?? autoFetchedData?.incomeCashRub ?? 0);
	const totalCardRevenue = Math.max(
		0,
		incomeElectronicRubProp ?? autoFetchedData?.incomeElectronicRub ?? 0,
	);
	const totalSbpRevenue = Math.max(0, incomeSbpRubProp ?? autoFetchedData?.incomeSbpRub ?? 0);
	const totalAdvanceOffset = Math.max(
		0,
		advanceOffsetRubProp ?? autoFetchedData?.advanceOffsetRub ?? 0,
	);
	const totalReturnRub = Math.max(0, returnTotalRubProp ?? autoFetchedData?.returnTotalRub ?? 0);
	const totalInsuranceRub = Math.max(
		0,
		insuranceTotalRubProp ?? autoFetchedData?.insuranceTotalRub ?? 0,
	);

	const computedNetRevenueRub = kopecksToRub(
		rubToKopecks(totalCashRevenue) +
			rubToKopecks(totalCardRevenue) +
			rubToKopecks(totalSbpRevenue) +
			rubToKopecks(totalAdvanceOffset) +
			rubToKopecks(totalInsuranceRub) -
			rubToKopecks(totalReturnRub),
	);
	const netRevenueRub =
		netRevenueRubProp ?? autoFetchedData?.netRevenueRub ?? computedNetRevenueRub;
	const expectedCashInDrawer =
		cashInDrawerRub !== undefined
			? cashInDrawerRub
			: Math.max(
					0,
					kopecksToRub(
						rubToKopecks(initialChangeFundRub) +
							rubToKopecks(totalCashRevenue) -
							rubToKopecks(totalReturnRub),
					),
				);

	const hasRealAcquiringData = Boolean(
		(acquiringTransactions && acquiringTransactions.length > 0) ||
			(kktElectronicRecords && kktElectronicRecords.length > 0),
	);
	const acquiringReport = useMemo(() => {
		const termTxs: AcquiringTerminalTransaction[] = acquiringTransactions
			? [...acquiringTransactions]
			: [];
		const kktTxs: KktFiscalElectronicRecord[] = kktElectronicRecords
			? [...kktElectronicRecords]
			: [];
		return reconcileAcquiringWithKkt(termTxs, kktTxs);
	}, [acquiringTransactions, kktElectronicRecords]);

	const hasUserEditedCountedCashRef = useRef(false);
	const [countedCashRub, setCountedCashRub] = useState<number>(expectedCashInDrawer);
	const [isTerminalReconciled, setIsTerminalReconciled] = useState<boolean>(true);
	const [encashmentOption, setEncashmentOption] = useState<"full" | "retain_change">(
		"retain_change",
	);
	const [changeFundRetainRub, setChangeFundRetainRub] = useState<number>(initialChangeFundRub);
	const [printZReport, setPrintZReport] = useState<boolean>(true);

	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [closedSuccessData, setClosedSuccessData] = useState<ZReportData | null>(null);
	const [closingSectionTab, setClosingSectionTab] = useState<"summary" | "terminal_marking">(
		"summary",
	);

	useEffect(() => {
		if (!isOpen) {
			hasUserEditedCountedCashRef.current = false;
			setAutoFetchedData(null);
			setShiftLoadError(null);
			setIsShiftLoading(false);
			setIsTerminalReconciled(true);
			setEncashmentOption("retain_change");
			setPrintZReport(true);
			setCountedCashRub(expectedCashInDrawer);
			setClosingSectionTab("summary");
		} else if (!hasUserEditedCountedCashRef.current) {
			setCountedCashRub(expectedCashInDrawer);
		}
		setChangeFundRetainRub(initialChangeFundRub);
		setErrorMessage(null);
		setClosedSuccessData(null);
	}, [expectedCashInDrawer, initialChangeFundRub, isOpen]);

	useEffect(() => {
		if (!closedSuccessData || !isOpen) return;
		const timer = setTimeout(() => {
			onClose();
		}, 900);
		return () => clearTimeout(timer);
	}, [closedSuccessData, isOpen, onClose]);

	if (!isOpen) return null;

	const diffKop = rubToKopecks(countedCashRub) - rubToKopecks(expectedCashInDrawer);
	const discrepancyRub = kopecksToRub(diffKop);
	const isCashMatched = diffKop === 0;

	const handleExecuteCloseShift = async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setErrorMessage(null);

		const encashmentKop =
			encashmentOption === "full"
				? rubToKopecks(countedCashRub)
				: Math.max(0, rubToKopecks(countedCashRub) - rubToKopecks(changeFundRetainRub));
		const encashmentAmountRub = kopecksToRub(encashmentKop);
		const idempotencyKey = generateUuidV7();

		try {
			const zReport = await closeCashShift(
				{
					shiftNumber,
					cashierFullName,
					countedCashRub,
					incomeCashRub: totalCashRevenue,
					incomeElectronicRub: totalCardRevenue,
					incomeSbpRub: totalSbpRevenue,
					advanceOffsetRub: totalAdvanceOffset,
					netRevenueRub,
					differenceRub: discrepancyRub,
					isBalanced: isCashMatched,
					force: true,
					allowUnfinishedVisits: true,
					idempotencyKey,
				},
				expectedCashInDrawer,
				encashmentAmountRub,
			);
			setClosedSuccessData(zReport);
			setIsSubmitting(false);
			onShiftClosed?.(zReport);
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : "Ошибка соединения с сервером";
			setErrorMessage(
				`Сбой закрытия смены: ${message}. Проверьте подключение и повторите попытку.`,
			);
			setIsSubmitting(false);
		}
	};

	const handleSurfaceClose = () => {
		if (!isSubmitting) onClose();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleSurfaceClose}
			title="Закрытие смены и Z-отчёт"
			subtitle={
				shiftLoadError
					? ["Данные смены не загружены", cashierFullName.trim(), clinicLegalName.trim()].filter(Boolean).join(" • ")
					: isShiftLoading
						? ["Загрузка смены...", cashierFullName.trim(), clinicLegalName.trim()].filter(Boolean).join(" • ")
						: [`Смена №${shiftNumber}`, cashierFullName.trim(), clinicLegalName.trim()].filter(Boolean).join(" • ")
			}
			size="lg"
			testId="cash-shift-closing-modal"
			footer={
				<div className="flex w-full items-center justify-end gap-2 sm:gap-3">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onClose}
						aria-busy={isSubmitting}
						className="max-md:min-h-[44px]"
					>
						Отмена
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						loading={isSubmitting}
						onClick={handleExecuteCloseShift}
						aria-busy={isSubmitting}
						data-testid="btn-confirm-close-shift-z-report"
						className="flex-1 sm:flex-initial max-md:min-h-[44px]"
					>
						{isSubmitting ? (
							<>
								<span className="hidden sm:inline">Закрытие смены и печать Z-отчёта...</span>
								<span className="sm:hidden">Закрытие смены...</span>
							</>
						) : (
							<>
								<span className="hidden sm:inline">Закрыть смену и напечатать Z-отчёт</span>
								<span className="sm:hidden">Закрыть смену и Z-отчёт</span>
							</>
						)}
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-2.5 md:space-y-4">
					<DenteSegmented<"summary" | "terminal_marking">
						value={closingSectionTab}
						onChange={setClosingSectionTab}
						size="sm"
						fullWidth
						ariaLabel="Разделы закрытия смены"
						options={[
							{
								value: "summary",
								label: "Итоги смены",
								testId: "tab-shift-summary",
							},
							{
								value: "terminal_marking",
								label: "Терминал и маркировка",
								shortLabel: "Терминал",
								testId: "tab-shift-terminal-marking",
							},
						]}
					/>

					{closingSectionTab === "summary" ? (
						shiftLoadError ? (
							<div
								className="p-4 rounded-xl border bg-[var(--danger-soft)] border-[var(--danger)] text-[var(--danger)] flex flex-wrap items-center justify-between gap-3 text-xs"
								role="alert"
								data-testid="shift-load-error-alert"
							>
								<div className="flex items-start gap-2 min-w-0">
									<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
									<div className="space-y-0.5">
										<div className="font-semibold">Не удалось загрузить данные кассовой смены</div>
										<div>{shiftLoadError}. Нулевые суммы не подставляются, чтобы избежать ошибочного Z-отчёта.</div>
									</div>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void loadCurrentShift()}
									data-testid="btn-retry-load-shift"
								>
									Повторить
								</DenteButton>
							</div>
						) : (
							<CashShiftRevenueAndCashPanel
								hasOpenShift={autoFetchedData?.hasOpenShift}
								netRevenueRub={netRevenueRub}
								initialChangeFundRub={initialChangeFundRub}
								totalReturnRub={totalReturnRub}
								totalInsuranceRub={totalInsuranceRub}
								totalCashRevenue={totalCashRevenue}
								totalCardRevenue={totalCardRevenue}
								totalSbpRevenue={totalSbpRevenue}
								totalAdvanceOffset={totalAdvanceOffset}
								expectedCashInDrawer={expectedCashInDrawer}
								countedCashRub={countedCashRub}
								onCountedCashChange={(val) => {
									hasUserEditedCountedCashRef.current = true;
									setCountedCashRub(val);
								}}
								isCashMatched={isCashMatched}
								discrepancyRub={discrepancyRub}
								isTerminalReconciled={isTerminalReconciled}
								onToggleTerminalReconciled={() => setIsTerminalReconciled((prev) => !prev)}
								hasRealAcquiringData={hasRealAcquiringData}
								acquiringReport={acquiringReport}
								encashmentOption={encashmentOption}
								onEncashmentOptionChange={setEncashmentOption}
								changeFundRetainRub={changeFundRetainRub}
								onChangeFundRetainChange={setChangeFundRetainRub}
								printZReport={printZReport}
								onPrintZReportChange={setPrintZReport}
							/>
						)
					) : (
						<PaymentSagaAndMarkingPanel
							isOpen={isOpen}
							defaultExpanded
							hideCollapseToggle
						/>
					)}

					{errorMessage && (
						<div
							className="p-3 rounded-xl border flex items-center justify-between gap-2 text-xs animate-in fade-in duration-150 bg-[var(--danger-soft)] border-[var(--danger)] text-[var(--danger)]"
							role="alert"
						>
							<div className="flex items-center gap-2 min-w-0">
								<AlertTriangle className="w-4 h-4 shrink-0" />
								<span>{errorMessage}</span>
							</div>
							<DenteButton
								type="button"
								variant="destructive"
								size="sm"
								onClick={handleExecuteCloseShift}
							>
								Повторить
							</DenteButton>
						</div>
					)}

					{closedSuccessData && (
						<div className="p-3 rounded-xl bg-[var(--success-soft)] border border-[var(--success-line)] text-[var(--success-ink)] flex items-center gap-2 text-xs">
							<ShieldCheck className="w-4 h-4 shrink-0" />
							<span>Смена №{shiftNumber} закрыта Z-отчёт сформирован.</span>
						</div>
					)}
			</div>
		</ResponsiveModalSurface>
	);
};

export default CashShiftClosingModal;
