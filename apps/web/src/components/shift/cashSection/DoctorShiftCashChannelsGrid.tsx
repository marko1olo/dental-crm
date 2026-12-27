import React from "react";
import { Banknote, Coins, CreditCard, QrCode } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";

export interface DoctorShiftCashChannelsGridProps {
	readonly cashRub: number;
	readonly cardRub: number;
	readonly sbpRub: number;
	readonly depositRub: number;
}

export const DoctorShiftCashChannelsGrid: React.FC<DoctorShiftCashChannelsGridProps> = ({
	cashRub,
	cardRub,
	sbpRub,
	depositRub,
}) => {
	const { t, formatMoney } = useClinicLocale();
	const channels = [
		{ id: "cash", label: t("nav.shiftCashChannelCash"), amount: cashRub, hint: t("nav.shiftCashChannelCashHint"), icon: Banknote },
		{ id: "card", label: t("nav.shiftCashChannelCard"), amount: cardRub, hint: t("nav.shiftCashChannelCardHint"), icon: CreditCard },
		{ id: "sbp", label: t("nav.shiftCashChannelSbp"), amount: sbpRub, hint: t("nav.shiftCashChannelSbpHint"), icon: QrCode },
		{ id: "deposit", label: t("nav.shiftCashChannelDeposit"), amount: depositRub, hint: t("nav.shiftCashChannelDepositHint"), icon: Coins },
	];

	return (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "repeat(auto-fit, minmax(min(160px, 100%), 1fr))",
				gap: "8px",
			}}
		>
			{channels.map((chan) => {
				const Icon = chan.icon;
				return (
					<div
						key={chan.id}
						style={{
							padding: "10px 12px",
							borderRadius: "8px",
							background: "var(--paper-soft)",
							border: "1px solid var(--line)",
							display: "flex",
							flexDirection: "column",
							gap: "2px",
							opacity: chan.amount === 0 ? 0.62 : 1,
						}}
					>
						<span
							style={{
								fontSize: "11px",
								fontWeight: 600,
								color: "var(--muted)",
								display: "flex",
								alignItems: "center",
								gap: "5px",
							}}
						>
							<Icon size={13} style={{ color: "var(--primary-text, #0f766e)" }} aria-hidden="true" />
							{chan.label}
						</span>
						<strong className="dente-money font-sans tabular-nums" style={{ fontSize: "15px", fontWeight: 800, color: "var(--ink)", textAlign: "start" }}>
							<bdi dir="ltr">{formatMoney(rublesToKopecks(chan.amount))}</bdi>
						</strong>
						<span style={{ fontSize: "10.5px", color: "var(--muted)" }}>{chan.hint}</span>
					</div>
				);
			})}
		</div>
	);
};
