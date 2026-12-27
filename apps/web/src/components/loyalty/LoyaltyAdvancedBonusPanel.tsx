/**
 * LoyaltyAdvancedBonusPanel.tsx — Кассовый резерв бонусов (hold/confirm/release),
 * доначисление кэшбэка по оплате и пакетное списание просроченных баллов.
 *
 * По умолчанию свёрнуто (`<details>`), скрыто для роли `doctor` в командной клинике.
 */

import React, { useState } from "react";
import { kopecksToRubles } from "@dental/shared";
import { Check, ChevronDown, Clock, Lock, Percent, Unlock } from "lucide-react";
import {
	accrueLoyaltyCashbackApi,
	confirmLoyaltyHoldApi,
	holdLoyaltyPointsApi,
	processExpiredLoyaltyBonusesApi,
	releaseLoyaltyHoldApi,
} from "../../services/loyaltyApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput } from "../ui";

export interface LoyaltyAdvancedBonusPanelProps {
	readonly patientId: string;
	readonly currentInvoiceAmountKop: number;
	readonly onBalanceChanged: () => void;
}

export const LoyaltyAdvancedBonusPanel: React.FC<LoyaltyAdvancedBonusPanelProps> = ({
	patientId,
	currentInvoiceAmountKop,
	onBalanceChanged,
}) => {
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const role = useAppStore((s) => s.selectedWorkspaceRole);

	// В командной клинике кассовый резерв и обслуживание сгораний доступны кассиру/админу/владельцу
	const isSolo = clinicMode === "solo_doctor";
	const canManageCashboxLoyalty =
		isSolo ||
		role === "owner" ||
		role === "administrator" ||
		role === "senior_admin" ||
		role === "registrar" ||
		role === "accountant";

	const [holdPointsInput, setHoldPointsInput] = useState("500");
	const [activeHoldId, setActiveHoldId] = useState<string>("");
	const [cashbackPaidRubInput, setCashbackPaidRubInput] = useState("");
	const [cashbackPaymentIdInput, setCashbackPaymentIdInput] = useState("");
	const [cashbackPercentInput, setCashbackPercentInput] = useState("3");
	const [busyKey, setBusyKey] = useState<string | null>(null);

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
			if (nextHoldId) setActiveHoldId(nextHoldId);
			showToast(`Зарезервировано ${pts} бонусов до печати чека`, "success");
			onBalanceChanged();
		});
	};

	const handleConfirmHold = () => {
		if (!activeHoldId.trim()) {
			showToast("Сначала зарезервируйте бонусы или введите номер резерва", "warning");
			return;
		}
		void runStep("confirm", async () => {
			await confirmLoyaltyHoldApi({ holdId: activeHoldId.trim() });
			setActiveHoldId("");
			showToast("Списание зарезервированных бонусов подтверждено", "success");
			onBalanceChanged();
		});
	};

	const handleReleaseHold = () => {
		if (!activeHoldId.trim()) {
			showToast("Укажите номер активного резерва для возврата бонусов", "warning");
			return;
		}
		void runStep("release", async () => {
			await releaseLoyaltyHoldApi({
				holdId: activeHoldId.trim(),
				reason: "Отмена оплаты на кассе",
			});
			setActiveHoldId("");
			showToast("Резерв снят, бонусы вернулись на баланс пациента", "info");
			onBalanceChanged();
		});
	};

	const handleAccrueCashback = () => {
		const paidRub = Number(cashbackPaidRubInput);
		const percent = Number(cashbackPercentInput);
		if (!Number.isFinite(paidRub) || paidRub <= 0) {
			showToast("Укажите оплаченную сумму чека больше нуля", "warning");
			return;
		}
		if (!cashbackPaymentIdInput.trim()) {
			showToast("Укажите номер подтверждённого платежа", "warning");
			return;
		}
		void runStep("cashback", async () => {
			const res = await accrueLoyaltyCashbackApi({
				patientId,
				paidAmountRub: paidRub,
				paymentId: cashbackPaymentIdInput.trim(),
				cashbackPercent: Number.isFinite(percent) && percent >= 0 ? percent : 3,
			});
			setCashbackPaidRubInput("");
			setCashbackPaymentIdInput("");
			showToast(
				res.message || `Кэшбэк начислен (${res.accruedPoints ?? 0} б.)`,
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
						<DenteInput
							label="Номер резерва"
							value={activeHoldId}
							onChange={(e) => setActiveHoldId(e.target.value)}
							placeholder="Заполнится автоматически"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							containerClassName="flex-1 min-w-[180px]"
						/>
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
							label="Оплата, ₽"
							value={cashbackPaidRubInput}
							onChange={(e) => setCashbackPaidRubInput(e.target.value)}
							placeholder="5000"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							containerClassName="w-32"
						/>
						<DenteInput
							type="number"
							label="Кэшбэк, %"
							value={cashbackPercentInput}
							onChange={(e) => setCashbackPercentInput(e.target.value)}
							placeholder="3"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							containerClassName="w-24"
						/>
						<DenteInput
							label="Номер подтверждённого платежа"
							value={cashbackPaymentIdInput}
							onChange={(e) => setCashbackPaymentIdInput(e.target.value)}
							placeholder="Вставьте номер платежа"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							containerClassName="flex-1 min-w-[200px]"
						/>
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
