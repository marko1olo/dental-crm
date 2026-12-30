import React, { useEffect, useState } from "react";
import { CheckCircle2, Lock, Wallet } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
import { StaffActionAuditService } from "../../../services/audit/staffActionAuditService";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { DoctorShiftEncashmentPresets } from "./DoctorShiftEncashmentPresets";

export interface DoctorShiftEncashmentControlsProps {
	readonly cashRub: number;
	readonly effectiveTotalRub: number;
}

export const DoctorShiftEncashmentControls: React.FC<DoctorShiftEncashmentControlsProps> = ({
	cashRub,
	effectiveTotalRub,
}) => {
	const { t, formatMoney, formatDate } = useClinicLocale();
	const [encashmentAmount, setEncashmentAmount] = useState<number>(cashRub);
	const [encashmentCompleted, setEncashmentCompleted] = useState<boolean>(false);
	const [isCustomMode, setIsCustomMode] = useState<boolean>(false);

	useEffect(() => {
		setEncashmentAmount(cashRub);
	}, [cashRub]);

	if (cashRub <= 0) {
		return (
			<div className="pt-3 border-t border-[var(--line)] flex items-center gap-2 text-xs text-[var(--muted)]" data-testid="shift-encashment-empty">
				<Wallet className="w-4 h-4 shrink-0" aria-hidden="true" />
				<span>{t("nav.shiftEncashEmpty")}</span>
			</div>
		);
	}

	const handleExecuteEncashment = () => {
		if (encashmentAmount <= 0) {
			showToast(t("nav.shiftEncashPositiveWarn"), "warning");
			return;
		}

		StaffActionAuditService.logShiftClose({
			cashRegisterId: "main_cashier",
			shiftNumber: formatDate(new Date()),
			totalRevenueKopecks: rublesToKopecks(effectiveTotalRub),
			closingCashKopecks: rublesToKopecks(encashmentAmount),
		});

		setEncashmentCompleted(true);
		showToast(
			t("nav.shiftEncashDoneToast", { amount: formatMoney(rublesToKopecks(encashmentAmount)) }),
			"info",
		);
	};

	const formattedEncashment = formatMoney(rublesToKopecks(encashmentAmount));
	const formattedRemainder = formatMoney(rublesToKopecks(Math.max(0, cashRub - encashmentAmount)));

	return (
		<div style={{ paddingTop: "12px", borderTop: "1px solid var(--line)", display: "flex", flexDirection: "column", gap: "10px" }}>
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
				<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
					<Wallet size={15} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span style={{ fontSize: "12.5px", fontWeight: 700, color: "var(--ink)" }}>
						{t("nav.shiftEncashHeading")}
					</span>
					<strong style={{ fontSize: "14px", fontWeight: 800, color: "var(--primary-text)" }}>
						<bdi dir="ltr">{formattedEncashment}</bdi>
					</strong>
				</div>

				<DoctorShiftEncashmentPresets
					cashRub={cashRub}
					encashmentAmount={encashmentAmount}
					isCustomMode={isCustomMode}
					onFullEncashment={() => { setEncashmentAmount(cashRub); setIsCustomMode(false); }}
					onKeepFloat={(amt) => { setEncashmentAmount(Math.max(0, cashRub - amt)); setIsCustomMode(false); }}
					onToggleCustomMode={() => setIsCustomMode((v) => !v)}
					onChangeAmount={setEncashmentAmount}
				/>
			</div>

			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", paddingTop: "6px", borderTop: "1px solid var(--line)" }}>
				<span style={{ fontSize: "11.5px", color: "var(--muted)" }}>
					{t("nav.shiftEncashRemainderLabel")}{" "}
					<strong style={{ color: "var(--ink)" }}><bdi dir="ltr">{formattedRemainder}</bdi></strong>
				</span>

				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleExecuteEncashment}
					data-testid="btn-execute-encashment"
				>
					{encashmentCompleted ? (
						<>
							<CheckCircle2 className="w-4 h-4 text-[var(--success)] shrink-0" aria-hidden="true" />
							<span>{t("nav.shiftEncashDoneBtn")}</span>
						</>
					) : (
						<>
							<Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
							<span>{t("nav.shiftEncashRunBtn", { amount: formattedEncashment })}</span>
						</>
					)}
				</DenteButton>
			</div>
		</div>
	);
};
