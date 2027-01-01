/**
 * LoyaltyReferralActionsCard.tsx — Привязка реферального кода к пациенту
 * и начисление реферальной награды по подтверждённому платежу за первый визит.
 * Подключает POST /api/referrals/attribute и POST /api/referrals/reward-first-visit.
 */

import React, { useMemo, useState } from "react";
import { formatKopecksToRub } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { Award, Link2 } from "lucide-react";
import {
	attributeReferralCodeApi,
	rewardReferralFirstVisitApi,
	type LoyaltyPaidPaymentOption,
} from "../../services/loyaltyApi";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../services/logging/clientLogger";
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

export interface LoyaltyReferralActionsCardProps {
	readonly patientId: string;
	readonly paidPayments?: readonly LoyaltyPaidPaymentOption[] | undefined;
	readonly onReferralUpdated: () => void;
}

export const LoyaltyReferralActionsCard: React.FC<LoyaltyReferralActionsCardProps> = ({
	patientId,
	paidPayments = [],
	onReferralUpdated,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const [referralCodeInput, setReferralCodeInput] = useState("");
	const [qualifyingPaymentIdInput, setQualifyingPaymentIdInput] = useState("");
	const [busyKey, setBusyKey] = useState<string | null>(null);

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

	const effectivePaymentId =
		qualifyingPaymentIdInput && paymentOptions.some((o) => o.value === qualifyingPaymentIdInput)
			? qualifyingPaymentIdInput
			: (paymentOptions[0]?.value ?? "");

	const runStep = async (key: string, task: () => Promise<void>) => {
		setBusyKey(key);
		try {
			await task();
		} catch (err: unknown) {
			clientLogger.warn(`[LoyaltyReferralActionsCard] Action ${key} failed`, err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить реферальную операцию. Повторите попытку.",
				"error",
			);
		} finally {
			setBusyKey(null);
		}
	};

	const handleAttribute = () => {
		const code = referralCodeInput.trim();
		if (code.length < 3) {
			showToast("Введите реферальный код пригласившего пациента", "warning");
			return;
		}
		void runStep("attribute", async () => {
			await attributeReferralCodeApi({
				refereePatientId: patientId,
				referralCode: code,
			});
			setReferralCodeInput("");
			showToast("Реферальный код привязан к карте пациента", "success");
			onReferralUpdated();
		});
	};

	const handleRewardFirstVisit = () => {
		const paymentId = effectivePaymentId.trim();
		if (!paymentId) {
			showToast("Выберите подтверждённую оплату первого визита из списка", "warning");
			return;
		}
		void runStep("reward", async () => {
			const res = await rewardReferralFirstVisitApi({
				refereePatientId: patientId,
				paymentId,
			});
			if (res.rewarded) {
				setQualifyingPaymentIdInput("");
				showToast(
					res.referrerTier1RewardedPoints !== undefined
						? `Начислена награда рекомендателю: ${res.referrerTier1RewardedPoints} б.`
						: "Награда рекомендателю начислена",
					"success",
				);
				onReferralUpdated();
			} else {
				showToast(
					res.message || "Сумма первого чека ниже порога активации бонуса",
					"info",
				);
			}
		});
	};

	return (
		<div className="loyalty-card space-y-3" data-testid="loyalty-referral-actions-card">
			<div className="loyalty-card-title">
				<span>Привязка кода и награда за первый визит</span>
			</div>

			<div className="flex flex-wrap items-end gap-2">
				<DenteInput
					label="Код от пригласившего пациента"
					value={referralCodeInput}
					onChange={(e) => setReferralCodeInput(e.target.value)}
					placeholder="Например, код из приглашения"
					containerClassName="flex-1 min-w-[180px]"
					data-testid="referral-attribute-code-input"
				/>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={busyKey === "attribute"}
					onClick={handleAttribute}
					leftIcon={<Link2 className="w-4 h-4" />}
					data-testid="referral-attribute-submit-btn"
				>
					Привязать код
				</DenteButton>
			</div>

			<div className="flex flex-wrap items-end gap-2 pt-2 border-t border-[var(--line-subtle)]">
				{paymentOptions.length > 0 ? (
					<div className="flex-1 min-w-[220px]">
						<DenteSelect
							label="Оплата первого визита"
							value={effectivePaymentId}
							onChange={setQualifyingPaymentIdInput}
							options={paymentOptions}
							testId="referral-reward-payment-select"
						/>
					</div>
				) : (
					<p className="flex-1 min-w-[220px] m-0 text-xs text-[var(--ink-muted)] py-2">
						У пациента пока нет подтверждённых оплат — награду можно начислить после первой оплаты лечения.
					</p>
				)}
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={busyKey === "reward"}
					onClick={handleRewardFirstVisit}
					leftIcon={<Award className="w-4 h-4" />}
					data-testid="referral-reward-submit-btn"
				>
					Начислить награду
				</DenteButton>
			</div>
		</div>
	);
};
