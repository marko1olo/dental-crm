/**
 * apps/web/src/components/shift/ShiftStudioModal.tsx
 *
 * Canonical SSOT Cashier Shift Studio & Fiscal Z-Report Modal.
 * First Principles Architecture for Russian Dental Clinics (1-5 Chairs).
 *
 * Governed by:
 * - Mandate 8e: Doctor & Cashier Autonomy (0 disabled buttons, soft-focus defaults).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (No forced citizen INN).
 * - Mandate 8am: Exactly ONE Primary CTA in var(--primary).
 * - Mandate 8x & 8ap: Living clinical language (No raw law codes in UI).
 * - Apple HIG: Native Mobile Bottom Sheet, touch targets >= 44x44px.
 * - Integer Kopeck Math: Strict integer kopecks (0 floating-point errors).
 * - Sweet Spot size: 250-350 lines (Mandates 8b and 8zi).
 */

import React, { useState, useEffect, useId, useMemo } from "react";
import { createPortal } from "react-dom";
import { Calendar, CheckCircle2, FileText, Layers, RefreshCw, ShieldCheck, X } from "lucide-react";
import { generateUuidV7, kopecksToRub, parseStrictFiniteNumber, rubToKopecks } from "@dental/shared";
import { closeCashboxShiftRequest, fetchCashboxShiftRawRequest } from "../../services/cashboxApi";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import { fetchCashboxShiftsRaw } from "./cashShiftService";
import { DenteButton, DenteSegmented } from "../ui";
import {
	type CashShiftRecord,
	ACTIVE_SHIFT_PRESET,
	SHIFT_JOURNAL_FIXTURES,
	calculateTotalRevenueKopecks,
	calculateExpectedCashInDrawerKopecks,
	calculateEncashmentKopecks,
	buildZReportPrintData,
} from "./shiftCatalogData";
import {
	ShiftSummaryCard,
	ShiftZReportPreview,
	ShiftDrawerActions,
	ShiftJournalList,
} from "./studio/index";
import "./styles/shiftStudio.css";

export interface ShiftStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: "current" | "closing" | "journal" | undefined;
	readonly initialShift?: CashShiftRecord | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly kktSerialNumber?: string | undefined;
	readonly fnSerialNumber?: string | undefined;
	readonly onShiftClosed?: ((zReportData: ReturnType<typeof buildZReportPrintData>) => void) | undefined;
}

function createEmptyLiveShift(): CashShiftRecord {
	return {
		id: "live-shift",
		shiftNumber: 0,
		status: "open",
		openedAt: new Date().toISOString(),
		closedAt: null,
		cashierId: "",
		cashierFullName: "Администратор / Кассир",
		clinicLegalName: "Стоматологическая клиника",
		cashboxModel: "Основная касса",
		initialChangeFundKopecks: 0,
		revenue: {
			cashKopecks: 0,
			cardKopecks: 0,
			sbpKopecks: 0,
			depositKopecks: 0,
		},
		totalRevenueKopecks: 0,
		countedCashKopecks: 0,
		expectedCashInDrawerKopecks: 0,
		cashDiscrepancyKopecks: 0,
		isBalanced: true,
		isTerminalReconciled: true,
		encashmentKopecks: 0,
		retainedChangeFundKopecks: 0,
		ofdStatus: "pending",
		zReportNumber: null,
		doctorsEarnings: [],
	};
}

interface ApiReconciliationSnapshot {
	hasOpenShift?: boolean;
	shiftId?: string;
	shiftNumber?: number;
	openedAt?: string;
	cashierId?: string;
	startingBalanceRub?: number;
	expectedCashInDrawerRub?: number;
	incomeCashRub?: number;
	incomeElectronicRub?: number;
	incomeSbpRub?: number;
	advanceOffsetRub?: number;
	netRevenueRub?: number;
}

interface ApiJournalShiftRow {
	id: string;
	shiftNumber: number;
	status: "open" | "closed";
	openedAt: string;
	closedAt?: string | null;
	cashierName?: string | null;
	startBalanceRub?: number | null;
	startBalanceKopecks?: number | null;
	closingBalanceRub?: number | null;
	incomeTotalRub?: number | null;
	incomeTotalKopecks?: number | null;
	incomeCashRub?: number | null;
	incomeElectronicRub?: number | null;
	incomeSbpRub?: number | null;
	advanceOffsetRub?: number | null;
	ofdStatus?: "delivered" | "pending" | "error" | "not_fiscalized";
	zReportNumber?: string | null;
}

export function parseShiftApiMoneyKopecks(
	kopecksField: number | null | undefined,
	rubField: number | null | undefined,
	fieldLabel: string,
): number {
	if (kopecksField !== undefined && kopecksField !== null) {
		const parsedKop = parseStrictFiniteNumber(kopecksField);
		if (parsedKop === null || !Number.isInteger(parsedKop) || !Number.isSafeInteger(parsedKop)) {
			throw new RangeError(`Некорректное значение копеек (${fieldLabel}): ${String(kopecksField)}`);
		}
		return parsedKop;
	}
	if (rubField === undefined) {
		return 0;
	}
	if (rubField === null) {
		throw new RangeError(`Отсутствует сумма (${fieldLabel}): null`);
	}
	const parsedRub = parseStrictFiniteNumber(rubField);
	if (parsedRub === null) {
		throw new RangeError(`Некорректная сумма (${fieldLabel}): ${String(rubField)}`);
	}
	return rubToKopecks(parsedRub);
}

export function mapApiReconciliationSnapshotToShift(
	snap: ApiReconciliationSnapshot,
	base: CashShiftRecord = createEmptyLiveShift(),
): CashShiftRecord {
	const startKop = parseShiftApiMoneyKopecks(undefined, snap.startingBalanceRub, "startingBalanceRub");
	const cashKop = parseShiftApiMoneyKopecks(undefined, snap.incomeCashRub, "incomeCashRub");
	const cardKop = parseShiftApiMoneyKopecks(undefined, snap.incomeElectronicRub, "incomeElectronicRub");
	const sbpKop = parseShiftApiMoneyKopecks(undefined, snap.incomeSbpRub, "incomeSbpRub");
	const depKop = parseShiftApiMoneyKopecks(undefined, snap.advanceOffsetRub, "advanceOffsetRub");
	const expectedKop =
		snap.expectedCashInDrawerRub !== undefined && snap.expectedCashInDrawerRub !== null
			? parseShiftApiMoneyKopecks(undefined, snap.expectedCashInDrawerRub, "expectedCashInDrawerRub")
			: startKop + cashKop;
	const totalKop =
		snap.netRevenueRub !== undefined && snap.netRevenueRub !== null
			? parseShiftApiMoneyKopecks(undefined, snap.netRevenueRub, "netRevenueRub")
			: cashKop + cardKop + sbpKop + depKop;

	return {
		...base,
		id: snap.shiftId || "live-shift",
		shiftNumber: snap.shiftNumber || 1,
		status: "open",
		openedAt: snap.openedAt || new Date().toISOString(),
		cashierId: snap.cashierId || "",
		initialChangeFundKopecks: startKop,
		revenue: {
			cashKopecks: cashKop,
			cardKopecks: cardKop,
			sbpKopecks: sbpKop,
			depositKopecks: depKop,
		},
		totalRevenueKopecks: totalKop,
		countedCashKopecks: expectedKop,
		expectedCashInDrawerKopecks: expectedKop,
		retainedChangeFundKopecks: startKop,
		encashmentKopecks: Math.max(0, expectedKop - startKop),
	};
}

export function mapApiJournalShiftRowToRecord(
	r: ApiJournalShiftRow,
	base: CashShiftRecord = createEmptyLiveShift(),
): CashShiftRecord {
	const startKop = parseShiftApiMoneyKopecks(
		r.startBalanceKopecks,
		r.startBalanceRub,
		"startBalance",
	);
	const cashKop = parseShiftApiMoneyKopecks(undefined, r.incomeCashRub, "incomeCashRub");
	const cardKop = parseShiftApiMoneyKopecks(undefined, r.incomeElectronicRub, "incomeElectronicRub");
	const sbpKop = parseShiftApiMoneyKopecks(undefined, r.incomeSbpRub, "incomeSbpRub");
	const depKop = parseShiftApiMoneyKopecks(undefined, r.advanceOffsetRub, "advanceOffsetRub");
	const totalKop =
		r.incomeTotalKopecks !== undefined
			? parseShiftApiMoneyKopecks(r.incomeTotalKopecks, undefined, "incomeTotalKopecks")
			: cashKop + cardKop + sbpKop + depKop;
	const closingKop =
		r.closingBalanceRub !== null && r.closingBalanceRub !== undefined
			? parseShiftApiMoneyKopecks(undefined, r.closingBalanceRub, "closingBalanceRub")
			: startKop + cashKop;
	return {
		...base,
		id: r.id,
		shiftNumber: r.shiftNumber,
		status: r.status,
		openedAt: r.openedAt,
		closedAt: r.closedAt ?? null,
		cashierFullName: typeof r.cashierName === "string" ? r.cashierName.trim() : "",
		initialChangeFundKopecks: startKop,
		revenue: {
			cashKopecks: cashKop,
			cardKopecks: cardKop,
			sbpKopecks: sbpKop,
			depositKopecks: depKop,
		},
		totalRevenueKopecks: totalKop,
		countedCashKopecks: closingKop,
		expectedCashInDrawerKopecks: startKop + cashKop,
		retainedChangeFundKopecks: startKop,
		ofdStatus: r.ofdStatus || "pending",
		zReportNumber: r.zReportNumber ?? null,
	};
}

export const ShiftStudioModal: React.FC<ShiftStudioModalProps> = ({
	isOpen,
	onClose,
	initialTab = "current",
	initialShift,
	clinicAddress,
	clinicInn,
	kktSerialNumber,
	fnSerialNumber,
	onShiftClosed,
}) => {
	const titleId = useId();
	const isDemo = isDemoShowcaseMode();
	const clinicProfile = useAppStore((s) => s.dashboard?.clinicSettings?.profile);
	const effectiveClinicTimezone = useEffectiveClinicTimezone();
	const resolvedClinicMeta = useMemo(
		() => ({
			clinicLegalName: clinicProfile?.legalName?.trim() || clinicProfile?.clinicName?.trim() || undefined,
			clinicAddress: clinicAddress?.trim() || clinicProfile?.address?.trim() || undefined,
			clinicInn: clinicInn?.trim() || clinicProfile?.inn?.trim() || undefined,
			kktSerialNumber: kktSerialNumber?.trim() || undefined,
			fnSerialNumber: fnSerialNumber?.trim() || undefined,
		}),
		[clinicProfile?.legalName, clinicProfile?.clinicName, clinicProfile?.address, clinicProfile?.inn, clinicAddress, clinicInn, kktSerialNumber, fnSerialNumber],
	);
	const resolvedDefaultShift = useMemo<CashShiftRecord>(() => {
		const base = initialShift ?? (isDemo ? ACTIVE_SHIFT_PRESET : createEmptyLiveShift());
		return {
			...base,
			...(resolvedClinicMeta.clinicLegalName && !initialShift?.clinicLegalName && !isDemo
				? { clinicLegalName: resolvedClinicMeta.clinicLegalName }
				: {}),
			...(resolvedClinicMeta.clinicAddress && !base.clinicAddress
				? { clinicAddress: resolvedClinicMeta.clinicAddress }
				: {}),
			...(resolvedClinicMeta.clinicInn && !base.clinicInn
				? { clinicInn: resolvedClinicMeta.clinicInn }
				: {}),
			...(resolvedClinicMeta.kktSerialNumber && !base.kktSerialNumber
				? { kktSerialNumber: resolvedClinicMeta.kktSerialNumber }
				: {}),
			...(resolvedClinicMeta.fnSerialNumber && !base.fnSerialNumber
				? { fnSerialNumber: resolvedClinicMeta.fnSerialNumber }
				: {}),
		};
	}, [initialShift, isDemo, resolvedClinicMeta]);
	const [activeTab, setActiveTab] = useState<"current" | "closing" | "journal">(initialTab);
	const [currentShift, setCurrentShift] = useState<CashShiftRecord>(resolvedDefaultShift);
	const [shiftsJournal, setShiftsJournal] = useState<readonly CashShiftRecord[]>(() =>
		isDemo ? SHIFT_JOURNAL_FIXTURES : [],
	);
	const [journalFilter, setJournalFilter] = useState<"all" | "open" | "closed">("all");

	// Closing form local state
	const [countedCashRub, setCountedCashRub] = useState<number>(() => kopecksToRub(resolvedDefaultShift.countedCashKopecks));
	const [isTerminalReconciled, setIsTerminalReconciled] = useState<boolean>(true);
	const [encashmentOption, setEncashmentOption] = useState<"full" | "retain_change">("retain_change");
	const [retainedChangeRub, setRetainedChangeRub] = useState<number>(() => kopecksToRub(resolvedDefaultShift.retainedChangeFundKopecks));
	const [printZReport, setPrintZReport] = useState<boolean>(true);

	// Execution state
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [successNotice, setSuccessNotice] = useState<string | null>(null);

	// Reset state on modal open/close & hydrate live shift + journal from PostgreSQL 18 API
	useEffect(() => {
		if (!isOpen) {
			setErrorMessage(null);
			setSuccessNotice(null);
			return;
		}
		setActiveTab(initialTab);
		setCurrentShift(resolvedDefaultShift);
		setCountedCashRub(kopecksToRub(resolvedDefaultShift.countedCashKopecks));
		setRetainedChangeRub(kopecksToRub(resolvedDefaultShift.retainedChangeFundKopecks));
		setErrorMessage(null);
		setSuccessNotice(null);

		if (initialShift || isDemo) {
			return;
		}

		let cancelled = false;
		const loadLiveShiftData = async () => {
			try {
				const [shiftRes, journalRes] = await Promise.all([
					fetchCashboxShiftRawRequest(),
					fetchCashboxShiftsRaw(),
				]);

				if (!cancelled && shiftRes.ok) {
					let raw: unknown = null;
					try {
						raw = await shiftRes.json();
					} catch (parseErr) {
						showToast(
							parseErr instanceof Error
								? `Ошибка чтения смены: ${parseErr.message}`
								: "Ошибка чтения данных кассовой смены",
							"error",
						);
						return;
					}
					const snap = (
						raw && typeof raw === "object" && "data" in raw
							? (raw as { data?: ApiReconciliationSnapshot }).data
							: raw
					) as ApiReconciliationSnapshot | null;

					if (snap && snap.hasOpenShift) {
						const hydrated = mapApiReconciliationSnapshotToShift(snap);
						setCurrentShift(hydrated);
						setCountedCashRub(kopecksToRub(hydrated.expectedCashInDrawerKopecks));
						setRetainedChangeRub(kopecksToRub(hydrated.retainedChangeFundKopecks));
					} else if (snap && snap.hasOpenShift === false) {
						setCurrentShift({ ...createEmptyLiveShift(), status: "closed" });
						setCountedCashRub(0);
						setRetainedChangeRub(0);
					}
				}

				if (!cancelled && journalRes.ok) {
					let rawJ: unknown = null;
					try {
						rawJ = await journalRes.json();
					} catch (parseErr) {
						showToast(
							parseErr instanceof Error
								? `Ошибка чтения журнала смен: ${parseErr.message}`
								: "Ошибка чтения журнала смен",
							"error",
						);
						return;
					}
					const rows = (
						rawJ && typeof rawJ === "object" && "data" in rawJ
							? (rawJ as { data?: unknown }).data
							: rawJ
					) as ApiJournalShiftRow[] | null;

					if (Array.isArray(rows)) {
						setShiftsJournal(rows.map((r) => mapApiJournalShiftRowToRecord(r)));
					}
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : "Не удалось загрузить данные кассовой смены";
				if (!cancelled) setErrorMessage(msg);
			}
		};

		void loadLiveShiftData();
		return () => {
			cancelled = true;
		};
	}, [isOpen, initialTab, initialShift, isDemo, resolvedDefaultShift]);

	// Escape key dismissal
	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !isSubmitting) onClose();
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose, isSubmitting]);

	// Derived calculations in integer kopecks
	const totalRevenueKop = useMemo(() => calculateTotalRevenueKopecks(currentShift.revenue), [currentShift.revenue]);
	const expectedCashInDrawerKop = useMemo(
		() => calculateExpectedCashInDrawerKopecks(currentShift.initialChangeFundKopecks, currentShift.revenue.cashKopecks),
		[currentShift.initialChangeFundKopecks, currentShift.revenue.cashKopecks],
	);

	const countedCashKop = rubToKopecks(countedCashRub);
	const cashDiscrepancyKop = countedCashKop - expectedCashInDrawerKop;
	const isCashMatched = Math.abs(cashDiscrepancyKop) === 0;
	const encashmentKop = useMemo(
		() => calculateEncashmentKopecks(countedCashKop, encashmentOption, rubToKopecks(retainedChangeRub)),
		[countedCashKop, encashmentOption, retainedChangeRub],
	);

	if (!isOpen) return null;

	// Execute shift close
	const handleExecuteCloseShift = async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setErrorMessage(null);

		const closedAtIso = new Date().toISOString();
		const baseClosedRecord: CashShiftRecord = {
			...currentShift,
			status: "closed",
			closedAt: closedAtIso,
			countedCashKopecks: countedCashKop,
			expectedCashInDrawerKopecks: expectedCashInDrawerKop,
			cashDiscrepancyKopecks: cashDiscrepancyKop,
			isBalanced: isCashMatched,
			isTerminalReconciled,
			encashmentKopecks: encashmentKop,
			retainedChangeFundKopecks: rubToKopecks(retainedChangeRub),
			zReportNumber: `Z-${currentShift.shiftNumber}`,
			ofdStatus: "pending",
		};

		try {
			const idempotencyKey = generateUuidV7();
			const payload = {
				shiftNumber: currentShift.shiftNumber,
				cashierFullName: currentShift.cashierFullName,
				countedCashRub: kopecksToRub(countedCashKop),
				differenceRub: kopecksToRub(cashDiscrepancyKop),
				isBalanced: isCashMatched,
				force: true,
				closedAt: closedAtIso,
			};

			const res = await closeCashboxShiftRequest(payload, { idempotencyKey });

			if (!res.ok) {
				let errorDetail = "";
				try {
					const rawErr: unknown = await res.json();
					const unwrapped =
						rawErr != null && typeof rawErr === "object" && "data" in rawErr
							? (rawErr as { data?: unknown }).data
							: rawErr;
					if (unwrapped && typeof unwrapped === "object") {
						const errObj = unwrapped as { message?: unknown; error?: unknown };
						if (typeof errObj.message === "string" && errObj.message) errorDetail = errObj.message;
						else if (typeof errObj.error === "string" && errObj.error) errorDetail = errObj.error;
					}
				} catch (parseErr) {
					showToast(
						parseErr instanceof Error
							? `Ошибка чтения ответа кассы: ${parseErr.message}`
							: "Некорректный ответ сервера",
						"error",
					);
				}
				throw new Error(
					errorDetail || `Ошибка закрытия смены (HTTP ${res.status})`,
				);
			}

			let rawSuccess: unknown = null;
			try {
				rawSuccess = await res.json();
			} catch (parseErr) {
				throw new Error(
					parseErr instanceof Error
						? `Некорректный JSON-ответ при закрытии смены: ${parseErr.message}`
						: "Некорректный JSON-ответ при закрытии смены",
				);
			}
			const responseData = (
				rawSuccess != null && typeof rawSuccess === "object" && "data" in rawSuccess
					? (rawSuccess as { data?: unknown }).data
					: rawSuccess
			) as {
				zReportNumber?: string;
				ofdStatus?: string;
				kktReportData?: { fiscalDocNumber?: string; zReportNumber?: string };
			} | null;

			const resolvedZReport =
				responseData?.zReportNumber ||
				responseData?.kktReportData?.zReportNumber ||
				baseClosedRecord.zReportNumber;
			const resolvedOfdStatus: CashShiftRecord["ofdStatus"] =
				responseData?.ofdStatus === "error"
					? "error"
					: responseData?.ofdStatus === "not_fiscalized"
						? "not_fiscalized"
						: responseData?.ofdStatus === "delivered" || Boolean(responseData?.kktReportData?.fiscalDocNumber)
							? "delivered"
							: "pending";
			const closedRecord: CashShiftRecord = {
				...baseClosedRecord,
				...(resolvedClinicMeta.clinicAddress && !baseClosedRecord.clinicAddress
					? { clinicAddress: resolvedClinicMeta.clinicAddress }
					: {}),
				...(resolvedClinicMeta.clinicInn && !baseClosedRecord.clinicInn
					? { clinicInn: resolvedClinicMeta.clinicInn }
					: {}),
				...(resolvedClinicMeta.kktSerialNumber && !baseClosedRecord.kktSerialNumber
					? { kktSerialNumber: resolvedClinicMeta.kktSerialNumber }
					: {}),
				...(resolvedClinicMeta.fnSerialNumber && !baseClosedRecord.fnSerialNumber
					? { fnSerialNumber: resolvedClinicMeta.fnSerialNumber }
					: {}),
				zReportNumber: resolvedZReport,
				ofdStatus: resolvedOfdStatus,
			};

			setCurrentShift(closedRecord);
			setShiftsJournal((prev) => [closedRecord, ...prev.filter((s) => s.id !== closedRecord.id)]);
			const statusSuffix =
				closedRecord.ofdStatus === "delivered"
					? "Z-отчёт принят ОФД."
					: closedRecord.ofdStatus === "error"
						? "Внимание: ошибка передачи Z-отчёта в ОФД."
						: closedRecord.ofdStatus === "not_fiscalized"
							? "Z-отчёт сформирован без фискализации."
							: "Z-отчёт ожидает подтверждения ОФД.";
			setSuccessNotice(`Смена №${currentShift.shiftNumber} закрыта. ${statusSuffix}`);
			onShiftClosed?.(buildZReportPrintData(closedRecord));
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось закрыть кассовую смену";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	const modalContent = (
		<div className="shift-studio-backdrop" role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="shift-studio-modal">
			<div className="shift-studio-modal">
				{/* Apple HIG Tactile Drag Handle */}
				<div className="shift-studio-drag-handle" aria-hidden="true">
					<div className="shift-studio-drag-pill" />
				</div>

				{/* Header */}
				<div className="shift-studio-header">
					<div className="flex items-center gap-3">
						<div className="w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--teal-soft)] text-[var(--primary-text)] shrink-0">
							<ShieldCheck className="w-5 h-5" />
						</div>
						<div>
							<h2 id={titleId} className="text-base sm:text-lg font-bold text-[var(--ink)] tracking-tight leading-snug">
								Студия кассовой смены и Z-отчёт
							</h2>
							<p className="text-xs text-[var(--muted)]">
								{[
									`Смена №${currentShift.shiftNumber}`,
									currentShift.cashierFullName.trim(),
									currentShift.clinicLegalName.trim(),
								]
									.filter(Boolean)
									.join(" • ")}
							</p>
						</div>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="shift-studio-close-btn shrink-0"
						aria-label="Закрыть окно"
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>

				{/* Navigation Tabs */}
				<div className="shift-studio-nav-tabs">
					<DenteSegmented<"current" | "closing" | "journal">
						size="sm"
						fullWidth
						value={activeTab}
						onChange={setActiveTab}
						ariaLabel="Разделы смены"
						options={[
							{
								value: "current",
								label: "Текущая смена и выручка",
								shortLabel: "Смена",
								icon: <Layers className="w-4 h-4 shrink-0" />,
								testId: "tab-shift-current",
							},
							{
								value: "closing",
								label: "Закрытие смены и Z-отчёт",
								shortLabel: "Z-отчёт",
								icon: <FileText className="w-4 h-4 shrink-0" />,
								testId: "tab-shift-closing",
							},
							{
								value: "journal",
								label: "Журнал смен",
								shortLabel: "Журнал",
								count: shiftsJournal.length,
								icon: <Calendar className="w-4 h-4 shrink-0" />,
								testId: "tab-shift-journal",
							},
						]}
					/>
				</div>

				{/* Body Content */}
				<div className="shift-studio-body space-y-4">
					{/* TAB 1: CURRENT SHIFT */}
					{activeTab === "current" && (
						<ShiftSummaryCard shift={currentShift} totalRevenueKop={totalRevenueKop} />
					)}

					{/* TAB 2: CLOSING & Z-REPORT */}
					{activeTab === "closing" && (
						<div className="space-y-4" data-testid="shift-closing-section">
							<ShiftDrawerActions
								expectedCashInDrawerKop={expectedCashInDrawerKop}
								countedCashRub={countedCashRub}
								setCountedCashRub={setCountedCashRub}
								cashDiscrepancyKop={cashDiscrepancyKop}
								isCashMatched={isCashMatched}
								cardRevenueKop={currentShift.revenue.cardKopecks}
								isTerminalReconciled={isTerminalReconciled}
								setIsTerminalReconciled={setIsTerminalReconciled}
								encashmentOption={encashmentOption}
								setEncashmentOption={setEncashmentOption}
								retainedChangeRub={retainedChangeRub}
								setRetainedChangeRub={setRetainedChangeRub}
								printZReport={printZReport}
								setPrintZReport={setPrintZReport}
								onPrintXReport={() => window.print()}
								onExportJournal={() => window.print()}
							/>

							<ShiftZReportPreview shift={currentShift} clinicTimezone={effectiveClinicTimezone} onPrint={() => window.print()} />

							{errorMessage && (
								<div className="p-3 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-[var(--danger)] text-xs flex items-center justify-between gap-2">
									<span>{errorMessage}</span>
									<DenteButton type="button" variant="destructive" size="sm" onClick={handleExecuteCloseShift}>
										Повторить
									</DenteButton>
								</div>
							)}

							{successNotice && (
								<div className="p-3 rounded-xl bg-[var(--success-soft)] border border-[var(--success-line,var(--line))] text-[var(--success-ink,var(--success))] text-xs flex items-center gap-2">
									<CheckCircle2 className="w-4 h-4 text-[var(--success-ink,var(--success))] shrink-0" />
									<span>{successNotice}</span>
								</div>
							)}
						</div>
					)}

					{/* TAB 3: SHIFT JOURNAL */}
					{activeTab === "journal" && (
						<ShiftJournalList
							shifts={shiftsJournal}
							filter={journalFilter}
							onFilterChange={setJournalFilter}
							clinicTimezone={effectiveClinicTimezone}
							onPrintZReport={() => window.print()}
						/>
					)}
				</div>

				{/* Footer with exactly 1 Primary CTA button */}
				<div className="shift-studio-footer">
					<DenteButton type="button" variant="secondary" onClick={onClose} aria-busy={isSubmitting}>
						Отмена
					</DenteButton>

					{activeTab === "closing" ? (
						<DenteButton
							type="button"
							variant="primary"
							loading={isSubmitting}
							onClick={handleExecuteCloseShift}
							aria-busy={isSubmitting}
							data-testid="btn-confirm-close-shift-z-report"
							className="flex-1 max-w-md"
						>
							{isSubmitting ? (
								<>
									<RefreshCw className="w-4 h-4 animate-spin shrink-0" />
									<span>Закрытие смены и печать Z-отчёта...</span>
								</>
							) : (
								<span>✓ Снять Z-отчёт и закрыть смену</span>
							)}
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="primary"
							onClick={() => setActiveTab("closing")}
							data-testid="btn-nav-to-closing-tab"
							className="flex-1 max-w-md"
						>
							<span>Перейти к закрытию смены и Z-отчёту</span>
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);

	return typeof document !== "undefined"
		? createPortal(modalContent, document.body)
		: modalContent;
};

export default ShiftStudioModal;
