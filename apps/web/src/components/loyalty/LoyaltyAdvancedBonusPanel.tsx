/**
 * LoyaltyAdvancedBonusPanel.tsx — Кассовый резерв бонусов (hold/confirm/release),
 * доначисление кэшбэка по оплате и пакетное списание просроченных баллов.
 *
 * По умолчанию свёрнуто (`<details>`), скрыто для роли `doctor` в командной клинике.
 */

import React, { useMemo, useState } from "react";
import { formatKopecksToRub, kopecksToRubles } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { Check, ChevronDown, Clock, Lock, Percent, Unlock } from "lucide-react";
import {
	accrueLoyaltyCashbackApi,
	confirmLoyaltyHoldApi,
	holdLoyaltyPointsApi,
	processExpiredLoyaltyBonusesApi,
	releaseLoyaltyHoldApi,
	type LoyaltyPaidPaymentOption,
} from "../../services/loyaltyApi";
import { extractStaffTokenClaims } from "../../lib/denteRequestHeaders";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { readDenteStaffToken } from "../../lib/safeLocalStorage";
import { clientLogger } from "../../services/logging/clientLogger";
import { useSettingsStore } from "../../store/settingsStore";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput, DenteSelect } from "../ui";

const PAYMENT_METHOD_LABELS_RU: Readonly<Record<string, string>> = {
	cash: "Наличные",
	card: "Карта",
	sbp: "СБП",
	online: "Онлайн",
	bank_transfer: "Безналичный расчёт",
	certificate: "Сертификат",
	deposit: "Депозит",
	bonus: "Бонусы",
};

export interface LoyaltyActiveHoldOption {
	readonly id: string;
	readonly amountPoints: number;
	readonly description: string;
	readonly createdAt: string;
}

export interface LoyaltyAdvancedBonusPanelProps {
	readonly patientId: string;
	readonly currentInvoiceAmountKop: number;
	readonly activeHolds?: readonly LoyaltyActiveHoldOption[] | undefined;
	readonly paidPayments?: readonly LoyaltyPaidPaymentOption[] | undefined;
	readonly serverCashbackPercent?: number | null | undefined;
	readonly onBalanceChanged: () => void;
}

export const LoyaltyAdvancedBonusPanel: React.FC<LoyaltyAdvancedBonusPanelProps> = ({
	patientId,
	currentInvoiceAmountKop,
	activeHolds = [],
	paidPayments = [],
	serverCashbackPercent = null,
	onBalanceChanged,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const staffClaims = extractStaffTokenClaims(readDenteStaffToken());
	const role = staffClaims.role;

	// В командной клинике кассовый резерв и обслуживание сгораний доступны строго по подписанным правам staffToken
	const isSolo = clinicMode === "solo_doctor";
	const canManageCashboxLoyalty =
		isSolo ||
		role === "owner" ||
		role === "administrator" ||
		role === "senior_admin" ||
		role === "registrar" ||
		role === "accountant" ||
		role === "cashier" ||
		role === "head_doctor";

	const [holdPointsInput, setHoldPointsInput] = useState("");
	const [activeHoldId, setActiveHoldId] = useState<string>("");
	const [localCreatedHold, setLocalCreatedHold] = useState<LoyaltyActiveHoldOption | null>(null);
	const [cashbackPaidRubInput, setCashbackPaidRubInput] = useState("");
	const [cashbackPaymentIdInput, setCashbackPaymentIdInput] = useState("");
	const [cashbackPercentInput, setCashbackPercentInput] = useState("");
	const [busyKey, setBusyKey] = useState<string | null>(null);

	const holdOptions = useMemo(() => {
		const merged: LoyaltyActiveHoldOption[] = [...activeHolds];
		if (localCreatedHold && !merged.some((h) => h.id === localCreatedHold.id)) {
			merged.unshift(localCreatedHold);
		}
		return merged.map((h) => {
			const dateLabel = h.createdAt
				? formatInClinicTz(h.createdAt, clinicTimezone, "DD.MM.YYYY HH:mm")
				: "Без даты";
			return {
				value: h.id,
				label: `${dateLabel} · ${h.amountPoints} б.${h.description ? ` · ${h.description}` : ""}`,
			};
		});
	}, [activeHolds, localCreatedHold, clinicTimezone]);

	const paymentOptions = useMemo(
		() =>
			paidPayments.map((payment) => {
				const rawDate = payment.paidAt ?? payment.createdAt;
				const dateLabel = rawDate
					? formatInClinicTz(rawDate, clinicTimezone, "DD.MM.YYYY")
					: "Без даты";
				const methodLabel = PAYMENT_METHOD_LABELS_RU[payment.method] ?? payment.method;
				return {
					value: payment.id,
					label: `${dateLabel} · ${formatKopecksToRub(payment.amountKopecks)} · ${methodLabel}`,
				};
			}),
		[paidPayments, clinicTimezone],
	);

	const selectedHoldId =
		activeHoldId && holdOptions.some((o) => o.value === activeHoldId)
			? activeHoldId
			: (holdOptions[0]?.value ?? "");
	const selectedPaymentId =
		cashbackPaymentIdInput && paymentOptions.some((o) => o.value === cashbackPaymentIdInput)
			? cashbackPaymentIdInput
			: (paymentOptions[0]?.value ?? "");

	if (!canManageCashboxLoyalty) return null;

	const runStep = async (key: string, task: () => Promise<void>) => {
		setBusyKey(key);
		try {
			await task();
		} catch (err: unknown) {
			clientLogger.warn(`[LoyaltyAdvancedBonusPanel] Action ${key} failed`, err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию с бонусами. Повторите попытку.",
				"error",
			);
		} finally {
			setBusyKey(null);
		}
	};

	const handleHold = () => {
		const pts = Number(holdPointsInput);
		const invoiceRub =
			currentInvoiceAmountKop > 0 ? kopecksToRubles(currentInvoiceAmountKop) : pts;
		if (!Number.isFinite(pts) || pts <= 0) {
			showToast("Укажите сумму бонусов для резервирования", "warning");
			return;
		}
		void runStep("hold", async () => {
			const res = await holdLoyaltyPointsApi({
				patientId,
				invoiceAmountRub: invoiceRub,
				pointsToHold: pts,
			});
			const nextHoldId = res.holdId || res.id || "";
			if (nextHoldId) {
				setActiveHoldId(nextHoldId);
				setLocalCreatedHold({
					id: nextHoldId,
					amountPoints: pts,
					description: "Резерв до печати чека",
					createdAt: new Date().toISOString(),
				});
			}
			setHoldPointsInput("");
			showToast(`Зарезервировано ${pts} бонусов до печати чека`, "success");
			onBalanceChanged();
		});
	};

	const handleConfirmHold = () => {
		if (!selectedHoldId.trim()) {
			showToast("Сначала зарезервируйте бонусы или выберите активный резерв из списка", "warning");
			return;
		}
		void runStep("confirm", async () => {
			await confirmLoyaltyHoldApi({ holdId: selectedHoldId.trim() });
			setActiveHoldId("");
			setLocalCreatedHold(null);
			showToast("Списание зарезервированных бонусов подтверждено", "success");
			onBalanceChanged();
		});
	};

	const handleReleaseHold = () => {
		if (!selectedHoldId.trim()) {
			showToast("Выберите активный резерв из списка для возврата бонусов", "warning");
			return;
		}
		void runStep("release", async () => {
			await releaseLoyaltyHoldApi({
				holdId: selectedHoldId.trim(),
				reason: "Отмена оплаты на кассе",
			});
			setActiveHoldId("");
			setLocalCreatedHold(null);
			showToast("Резерв снят, бонусы вернулись на баланс пациента", "info");
			onBalanceChanged();
		});
	};

	const handleSelectCashbackPayment = (paymentId: string) => {
		setCashbackPaymentIdInput(paymentId);
		const matched = paidPayments.find((p) => p.id === paymentId);
		if (matched) {
			setCashbackPaidRubInput(String(kopecksToRubles(matched.amountKopecks)));
		}
	};

	const handleAccrueCashback = () => {
		const matchedPayment = paidPayments.find((p) => p.id === selectedPaymentId);
		const paidRub = cashbackPaidRubInput.trim()
			? Number(cashbackPaidRubInput)
			: matchedPayment
				? kopecksToRubles(matchedPayment.amountKopecks)
				: NaN;
		const effectiveDefaultPct = serverCashbackPercent ?? 3;
		const percent = cashbackPercentInput.trim() ? Number(cashbackPercentInput) : effectiveDefaultPct;
		if (!Number.isFinite(paidRub) || paidRub <= 0) {
			showToast("Укажите оплаченную сумму чека больше нуля", "warning");
			return;
		}
		if (!selectedPaymentId.trim()) {
			showToast("Выберите подтверждённый платёж из списка", "warning");
			return;
		}
		void runStep("cashback", async () => {
			const res = await accrueLoyaltyCashbackApi({
				patientId,
				paidAmountRub: paidRub,
				paymentId: selectedPaymentId.trim(),
				cashbackPercent: Number.isFinite(percent) && percent >= 0 ? percent : effectiveDefaultPct,
			});
			setCashbackPaidRubInput("");
			setCashbackPaymentIdInput("");
			showToast(
				res.message ||
					(res.accruedPoints !== undefined
						? `Кэшбэк начислен (${res.accruedPoints} б.)`
						: "Кэшбэк начислен"),
				"success",
			);
			onBalanceChanged();
		});
	};

	const handleProcessExpired = () => {
		void runStep("expired", async () => {
			const res = await processExpiredLoyaltyBonusesApi();
			const count = res.expiredTransactionsCount ?? 0;
			showToast(
				count > 0
					? `Списано просроченных операций: ${count}`
					: "Просроченных бонусов для списания не найдено",
				"info",
			);
			onBalanceChanged();
		});
	};

	return (
		<details
			className="group loyalty-card mt-3"
			data-testid="loyalty-advanced-bonus-panel"
		>
			<summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] max-[769px]:min-h-[44px]">
				<span>Кассовый резерв, кэшбэк по оплате и списание просроченных бонусов</span>
				<ChevronDown className="w-4 h-4 shrink-0 text-[var(--ink-muted)] transition-transform duration-150 group-open:rotate-180" aria-hidden="true" />
			</summary>

			<div className="mt-3 pt-3 border-t border-[var(--line)] space-y-4">
				{/* 1. Двухфазный резерв бонусов */}
				<div className="space-y-2">
					<div className="text-xs font-semibold text-[var(--ink)]">
						Резерв бонусов до печати кассового чека
					</div>
					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							type="number"
							label="Бонусы в резерв"
							value={holdPointsInput}
							onChange={(e) => setHoldPointsInput(e.target.value)}
							placeholder="Сумма бонусов"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							containerClassName="w-36"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={busyKey === "hold"}
							onClick={handleHold}
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							leftIcon={<Lock className="w-3.5 h-3.5" />}
							data-testid="loyalty-hold-btn"
						>
							Зарезервировать
						</DenteButton>
						{holdOptions.length > 0 ? (
							<div className="flex-1 min-w-[200px]">
								<DenteSelect
									label="Активный резерв"
									value={selectedHoldId}
									onChange={setActiveHoldId}
									options={holdOptions}
									testId="loyalty-active-hold-select"
								/>
							</div>
						) : (
							<span className="flex-1 min-w-[180px] text-xs text-[var(--ink-muted)] py-2">
								Активных резервов пока нет
							</span>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={busyKey === "confirm"}
							onClick={handleConfirmHold}
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							leftIcon={<Check className="w-3.5 h-3.5" />}
							data-testid="loyalty-confirm-hold-btn"
						>
							Подтвердить
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							loading={busyKey === "release"}
							onClick={handleReleaseHold}
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							leftIcon={<Unlock className="w-3.5 h-3.5" />}
							data-testid="loyalty-release-hold-btn"
						>
							Снять резерв
						</DenteButton>
					</div>
				</div>

				{/* 2. Кэшбэк по подтверждённой оплате */}
				<div className="space-y-2 pt-3 border-t border-[var(--line-subtle)]">
					<div className="text-xs font-semibold text-[var(--ink)]">
						Начислить кэшбэк по оплаченному чеку
					</div>
					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							type="number"
							label="Оплата"
							value={cashbackPaidRubInput}
							onChange={(e) => setCashbackPaidRubInput(e.target.value)}
							placeholder="Сумма чека"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							containerClassName="w-32"
						/>
						<DenteInput
							type="number"
							label="Кэшбэк, %"
							value={cashbackPercentInput}
							onChange={(e) => setCashbackPercentInput(e.target.value)}
							placeholder={serverCashbackPercent !== null ? String(serverCashbackPercent) : "По уровню"}
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							containerClassName="w-28"
						/>
						{paymentOptions.length > 0 ? (
							<div className="flex-1 min-w-[220px]">
								<DenteSelect
									label="Подтверждённый платёж"
									value={selectedPaymentId}
									onChange={handleSelectCashbackPayment}
									options={paymentOptions}
									testId="loyalty-cashback-payment-select"
								/>
							</div>
						) : (
							<span className="flex-1 min-w-[200px] text-xs text-[var(--ink-muted)] py-2">
								Оплаченных платежей пациента пока нет
							</span>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={busyKey === "cashback"}
							onClick={handleAccrueCashback}
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							leftIcon={<Percent className="w-3.5 h-3.5" />}
							data-testid="loyalty-accrue-cashback-btn"
						>
							Начислить кэшбэк
						</DenteButton>
					</div>
				</div>

				{/* 3. Списание просроченных бонусов */}
				<div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--line-subtle)]">
					<span className="text-xs text-[var(--ink-muted)]">
						Проверить сроки действия и списать истёкшие бонусы по клинике
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={busyKey === "expired"}
						onClick={handleProcessExpired}
						className="max-[769px]:min-h-[44px] max-[769px]:h-11"
						leftIcon={<Clock className="w-3.5 h-3.5" />}
						data-testid="loyalty-process-expired-btn"
					>
						Списать просроченные
					</DenteButton>
				</div>
			</div>
		</details>
	);
};
