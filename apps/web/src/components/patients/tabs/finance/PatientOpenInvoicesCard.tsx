import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CreditCard, ReceiptText, RefreshCw } from "lucide-react";
import {
	formatInClinicTz,
	formatKopecksHumanRu,
	formatShortEntityCode,
	resolveClinicTimeZone,
	rublesToKopecks,
	sumKopecks,
} from "@dental/shared";
import { extractInvoicesFromResponse, fetchInvoicesKeysetPage } from "../../../../lib/query/useInvoicesQuery";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { onClinicEvent } from "../../../../lib/clinicEventBus";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { navigateClinicHash } from "../../../../router/hashRouteBus";
import { useAppStore } from "../../../../store/appStore";
import { usePatientStore } from "../../../../store/patientStore";
import { DenteButton } from "../../../ui";

export interface PatientInvoiceRow {
	readonly id: string;
	readonly invoiceNumber: string;
	readonly status: string;
	readonly remainingKopecks: number;
	readonly totalKopecks: number;
	readonly createdAt: string | null;
}

const INVOICE_STATUS_META: Readonly<Record<string, { readonly label: string; readonly className: string }>> = {
	issued: {
		label: "К оплате",
		className: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border-[var(--warning-line)]",
	},
	partially_paid: {
		label: "Частично оплачен",
		className: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border-[var(--warning-line)]",
	},
	paid: {
		label: "Оплачен",
		className: "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]",
	},
	draft: {
		label: "Черновик",
		className: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
	},
	cancelled: {
		label: "Отменён",
		className: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
	},
	refunded: {
		label: "Возврат",
		className: "bg-[var(--danger-soft)] text-[var(--danger-ink)] border-[var(--danger-line)]",
	},
};

function readFiniteNumberField(rec: Record<string, unknown>, key: string): number | undefined {
	const value = rec[key];
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
		const parsed = Number(value.trim());
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	return undefined;
}

export function normalizePatientInvoiceRows(rawItems: readonly unknown[]): PatientInvoiceRow[] {
	const rows: PatientInvoiceRow[] = [];
	for (const item of rawItems) {
		if (!isPlainRecord(item) || typeof item.id !== "string" || !item.id.trim()) continue;
		const status = typeof item.status === "string" && item.status.trim() ? item.status.trim() : "issued";
		const totalKopRaw = readFiniteNumberField(item, "totalAmountKopecks");
		const paidKopRaw = readFiniteNumberField(item, "paidAmountKopecks");
		const remainingKopRaw = readFiniteNumberField(item, "remainingAmountKopecks");
		const totalRubRaw =
			readFiniteNumberField(item, "totalAmountRub") ?? readFiniteNumberField(item, "totalRub");
		const remainingRubRaw = readFiniteNumberField(item, "remainingAmountRub");

		const totalKopecks =
			totalKopRaw !== undefined
				? Math.max(0, Math.round(totalKopRaw))
				: totalRubRaw !== undefined
					? Math.max(0, rublesToKopecks(totalRubRaw))
					: 0;
		const remainingKopecks =
			remainingKopRaw !== undefined
				? Math.max(0, Math.round(remainingKopRaw))
				: paidKopRaw !== undefined
					? Math.max(0, totalKopecks - Math.max(0, Math.round(paidKopRaw)))
					: remainingRubRaw !== undefined
						? Math.max(0, rublesToKopecks(remainingRubRaw))
						: status === "paid"
							? 0
							: totalKopecks;

		const rawNumber =
			(typeof item.invoiceNumber === "string" && item.invoiceNumber.trim()) ||
			(typeof item.number === "string" && item.number.trim()) ||
			"";
		const invoiceNumber = rawNumber || `Счёт ${formatShortEntityCode(item.id, 6)}`;
		const createdAt =
			typeof item.createdAt === "string" && item.createdAt.trim() ? item.createdAt.trim() : null;

		rows.push({
			id: item.id,
			invoiceNumber,
			status,
			totalKopecks,
			remainingKopecks,
			createdAt,
		});
	}
	return rows;
}

export function resolveInvoiceStatusMeta(status: string | null | undefined): {
	readonly label: string;
	readonly className: string;
} {
	const key = (status ?? "").trim().toLowerCase();
	return (
		INVOICE_STATUS_META[key] ?? {
			label: "Выставлен",
			className: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
		}
	);
}

export interface PatientOpenInvoicesCardProps {
	readonly patientId?: string | null | undefined;
	readonly personalBalanceRub?: number | undefined;
	readonly canCashierOperate?: boolean | undefined;
	readonly initialInvoices?: readonly PatientInvoiceRow[] | undefined;
	readonly isLoading?: boolean | undefined;
	readonly onOpenCashbox?: (() => void) | undefined;
	readonly ctaVariant?: "primary" | "secondary" | undefined;
	readonly onInvoicesLoaded?: ((count: number, openCount: number) => void) | undefined;
}

export const PatientOpenInvoicesCard: React.FC<PatientOpenInvoicesCardProps> = ({
	patientId,
	personalBalanceRub = 0,
	canCashierOperate = true,
	initialInvoices,
	isLoading: isLoadingProp = false,
	onOpenCashbox,
	ctaVariant = "secondary",
	onInvoicesLoaded,
}) => {
	const clinicTimezone = useAppStore((s) =>
		resolveClinicTimeZone(
			s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
		),
	);
	const [invoices, setInvoices] = useState<PatientInvoiceRow[]>(() =>
		initialInvoices ? [...initialInvoices] : [],
	);
	const [isLoadingInternal, setIsLoadingInternal] = useState<boolean>(false);
	const [error, setError] = useState<string | null>(null);
	const requestSeqRef = useRef(0);
	const isLoading = isLoadingProp || isLoadingInternal;

	const loadInvoices = useCallback(async () => {
		if (!patientId || !patientId.trim() || initialInvoices !== undefined) return;
		const reqId = ++requestSeqRef.current;
		setIsLoadingInternal(true);
		setError(null);
		try {
			const page = await fetchInvoicesKeysetPage({
				patientId: patientId.trim(),
				limit: 50,
			});
			if (reqId !== requestSeqRef.current) return;
			const nextRows = normalizePatientInvoiceRows(extractInvoicesFromResponse(page));
			const nextOpenCount = nextRows.filter(
				(inv) => (inv.status === "issued" || inv.status === "partially_paid") && inv.remainingKopecks > 0,
			).length;
			setInvoices(nextRows);
			onInvoicesLoaded?.(nextRows.length, nextOpenCount);
		} catch (err) {
			if (reqId !== requestSeqRef.current) return;
			clientLogger.warn("[PatientOpenInvoicesCard] Не удалось загрузить счета пациента", err, {
				module: "PatientCard",
			});
			setError("Не удалось загрузить счета пациента. Попробуйте обновить список.");
		} finally {
			if (reqId === requestSeqRef.current) {
				setIsLoadingInternal(false);
			}
		}
	}, [patientId, initialInvoices, onInvoicesLoaded]);

	useEffect(() => {
		if (initialInvoices !== undefined) {
			requestSeqRef.current += 1;
			const nextRows = [...initialInvoices];
		setInvoices(nextRows);
		const nextOpenCount = nextRows.filter(
			(inv) => (inv.status === "issued" || inv.status === "partially_paid") && inv.remainingKopecks > 0,
		).length;
		onInvoicesLoaded?.(nextRows.length, nextOpenCount);
			setError(null);
			setIsLoadingInternal(false);
			return;
		}
		if (initialInvoices !== undefined || !patientId || !patientId.trim()) {
			return;
		}
		void loadInvoices();
		return () => {
			requestSeqRef.current += 1;
		};
	}, [initialInvoices, loadInvoices]);

	useEffect(() => {
		if (initialInvoices !== undefined || !patientId || !patientId.trim()) return;
		const refresh = () => {
			void loadInvoices();
		};
		const unsubs = [
			onClinicEvent("invoice:settled", refresh),
			onClinicEvent("invoice:created", refresh),
			onClinicEvent("invoices:updated", refresh),
			onClinicEvent("payment:completed", refresh),
			onClinicEvent("cashbox:refresh", refresh),
		];
		return () => {
			for (const unsub of unsubs) unsub();
		};
	}, [initialInvoices, patientId, loadInvoices]);

	const openInvoices = invoices.filter(
		(inv) => (inv.status === "issued" || inv.status === "partially_paid") && inv.remainingKopecks > 0,
	);
	const openTotalKop = sumKopecks(openInvoices.map((inv) => inv.remainingKopecks));
	const totalDebtKop = personalBalanceRub < 0 ? rublesToKopecks(-personalBalanceRub) : 0;
	const unbilledPlanKop = Math.max(0, totalDebtKop - openTotalKop);

	if (!patientId && openInvoices.length === 0 && !error && !isLoading) {
		return null;
	}
	if (!isLoading && !error && openInvoices.length === 0 && invoices.length === 0) {
		return null;
	}

	const handleOpenCashbox = () => {
		if (onOpenCashbox) {
			onOpenCashbox();
			return;
		}
		if (patientId) {
			usePatientStore.getState().setSelectedPatientId(patientId);
		}
		useAppStore.getState().setCurrentView("finance");
		navigateClinicHash({
			view: "finance",
			...(patientId ? { patientId } : {}),
			preserveParams: true,
		});
	};

	const displayedRows = openInvoices.length > 0 ? openInvoices : invoices.slice(0, 5);
	const showCashboxCta = openInvoices.length > 0 && canCashierOperate;

	return (
		<div
			className="p-3 sm:p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-xs flex flex-col gap-2"
			data-testid="patient-open-invoices-card"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[var(--line)]">
				<div className="flex items-center gap-2 min-w-0">
					<ReceiptText className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<h3 className="text-sm font-black m-0 text-[var(--ink)]">
						{openInvoices.length > 0
							? `Счета к оплате (${openInvoices.length})`
							: "Выставленные счета"}
					</h3>
				</div>
				{showCashboxCta && (
					<div className="hidden sm:block shrink-0">
						<DenteButton
							type="button"
							variant={ctaVariant}
							size="sm"
							onClick={handleOpenCashbox}
							data-testid="btn-patient-invoices-open-cashbox"
							leftIcon={<CreditCard className="w-3.5 h-3.5 shrink-0" />}
						>
							В кассу ({formatKopecksHumanRu(openTotalKop)})
						</DenteButton>
					</div>
				)}
			</div>

			{openTotalKop > 0 && unbilledPlanKop > 0 && (
				<div
					className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-y-0.5 sm:gap-x-4 text-xs text-[var(--ink-muted)] bg-[var(--paper-soft)] rounded-xl px-3 py-1.5"
					data-testid="patient-debt-breakdown-note"
				>
					<div className="flex items-baseline justify-between sm:justify-start gap-2">
						<span>К оплате сейчас</span>
						<strong className="dente-money font-sans tabular-nums whitespace-nowrap text-[var(--ink)]">{formatKopecksHumanRu(openTotalKop)}</strong>
					</div>
					<div className="flex items-baseline justify-between sm:justify-start gap-2">
						<span>Не выставлено по плану</span>
						<strong className="dente-money font-sans tabular-nums whitespace-nowrap text-[var(--ink)]">{formatKopecksHumanRu(unbilledPlanKop)}</strong>
					</div>
					<div className="flex items-baseline justify-between sm:justify-start gap-2">
						<span>Общий остаток</span>
						<strong className="dente-money font-sans tabular-nums whitespace-nowrap text-[var(--danger-ink)]">{formatKopecksHumanRu(totalDebtKop)}</strong>
					</div>
				</div>
			)}

			{isLoading && invoices.length === 0 && !error && (
				<div
					className="flex flex-col gap-2"
					role="status"
					aria-live="polite"
					data-testid="patient-open-invoices-loading"
				>
					<div className="dente-skeleton h-12 rounded-xl" />
					<div className="text-xs text-[var(--ink-muted)]">Загружаем счета пациента</div>
				</div>
			)}

			{error && (
				<div
					className="p-3 rounded-xl bg-[var(--danger-soft)] text-[var(--danger-ink)] flex items-center justify-between gap-2 text-xs"
					role="alert"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span className="break-words">{error}</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadInvoices()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{!error && invoices.length > 0 && (
				<div className="flex flex-col divide-y divide-[var(--line)]">
					{displayedRows.map((inv) => {
						const meta = resolveInvoiceStatusMeta(inv.status);
						const shownKop = inv.remainingKopecks > 0 ? inv.remainingKopecks : inv.totalKopecks;
						const dateLabel =
							inv.createdAt && !Number.isNaN(Date.parse(inv.createdAt))
								? formatInClinicTz(inv.createdAt, clinicTimezone, "DD.MM.YYYY")
								: null;
						return (
							<div
								key={inv.id}
								className="py-1.5 first:pt-0.5 last:pb-0.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-3 text-xs"
								data-testid={`patient-invoice-row-${inv.id}`}
							>
								<div className="flex items-center justify-between sm:justify-start gap-2 min-w-0">
									<span className="font-bold text-[var(--ink)] whitespace-nowrap shrink-0">
										{inv.invoiceNumber}
									</span>
									<span className={`sm:hidden text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${meta.className}`}>
										{meta.label}
									</span>
								</div>
								<div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-2.5 shrink-0">
									{dateLabel && (
										<span className="text-[11px] text-[var(--muted)] whitespace-nowrap tabular-nums">
											{dateLabel}
										</span>
									)}
									<span className="dente-money text-sm font-black font-sans tabular-nums whitespace-nowrap text-[var(--ink)]">
										{formatKopecksHumanRu(shownKop)}
									</span>
									<span className={`hidden sm:inline-flex text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${meta.className}`}>
										{meta.label}
									</span>
								</div>
							</div>
						);
					})}
				</div>
			)}

			{showCashboxCta && (
				<div className="sm:hidden w-full">
					<DenteButton
						type="button"
						variant={ctaVariant}
						size="md"
						fullWidth
						onClick={handleOpenCashbox}
						data-testid="btn-patient-invoices-open-cashbox-mobile"
						className="min-h-[44px]"
						leftIcon={<CreditCard className="w-4 h-4 shrink-0" />}
					>
						В кассу ({formatKopecksHumanRu(openTotalKop)})
					</DenteButton>
				</div>
			)}
		</div>
	);
};
