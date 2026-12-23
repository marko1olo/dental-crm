/**
 * LoyaltyReferralActionsCard.tsx — Привязка реферального кода к пациенту
 * и начисление реферальной награды по подтверждённому платежу за первый визит.
 * Подключает POST /api/referrals/attribute и POST /api/referrals/reward-first-visit.
 */

import React, { useState } from "react";
import { Award, Link2 } from "lucide-react";
import {
	attributeReferralCodeApi,
	rewardReferralFirstVisitApi,
} from "../../services/loyaltyApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput } from "../ui";

export interface LoyaltyReferralActionsCardProps {
	readonly patientId: string;
	readonly onReferralUpdated: () => void;
}

export const LoyaltyReferralActionsCard: React.FC<LoyaltyReferralActionsCardProps> = ({
	patientId,
	onReferralUpdated,
}) => {
	const [referralCodeInput, setReferralCodeInput] = useState("");
	const [qualifyingPaymentIdInput, setQualifyingPaymentIdInput] = useState("");
	const [busyKey, setBusyKey] = useState<string | null>(null);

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
		const paymentId = qualifyingPaymentIdInput.trim();
		if (!paymentId) {
			showToast("Укажите номер подтверждённого платежа за первый визит", "warning");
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
					`Начислена награда рекомендателю: ${res.referrerTier1RewardedPoints ?? 0} б.`,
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
					placeholder="Например, DENTE-IVAN-4821"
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
				<DenteInput
					label="Номер оплаты первого визита"
					value={qualifyingPaymentIdInput}
					onChange={(e) => setQualifyingPaymentIdInput(e.target.value)}
					placeholder="Вставьте номер оплаченного платежа"
					containerClassName="flex-1 min-w-[180px]"
					data-testid="referral-reward-payment-input"
				/>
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
