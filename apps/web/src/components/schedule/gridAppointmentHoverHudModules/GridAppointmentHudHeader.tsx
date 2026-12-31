import React from "react";
import type { Patient } from "@dental/shared";
import { AlertTriangle, User } from "lucide-react";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

interface GridAppointmentHudHeaderProps {
	pName: string;
	pBalance: number | null;
	patObj?: Patient | { id?: string } | null | undefined;
	pAllergyAlert: string | null;
}

export function GridAppointmentHudHeader({
	pName,
	pBalance,
	patObj,
	pAllergyAlert,
}: GridAppointmentHudHeaderProps) {
	return (
		<div className="space-y-2 border-b border-[var(--line)] pb-2.5">
			<div className="flex items-start justify-between gap-2">
				<span className="text-[15px] leading-snug font-black text-[var(--ink)] flex items-start gap-1.5 min-w-0 break-words">
					<User className="w-4 h-4 text-[var(--teal-text)] shrink-0 mt-0.5" />
					<span className="min-w-0 break-words">{pName || "ФИО не заполнено"}</span>
				</span>
				{pBalance !== null && (
					<span className="inline-flex rounded-lg bg-[var(--paper)] shrink-0">
						<DenteButton
							type="button"
							variant={pBalance > 0 ? "secondary" : pBalance < 0 ? "destructive" : "ghost"}
							size="sm"
							onClick={(e) => {
								e.stopPropagation();
								if (patObj?.id) {
									usePatientStore.getState().setSelectedPatientId(patObj.id);
								}
								useAppStore.getState().setCurrentView("finance");
								showToast(`Касса: расчёт ${pName}`, "info");
							}}
							className={`dente-money font-sans tabular-nums font-black transition-all hover:scale-105 active:scale-95 ${
								pBalance > 0
									? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)]"
									: pBalance === 0
										? "text-[var(--muted)]"
										: ""
							}`}
							title={
								pBalance > 0
									? "Депозит пациента"
									: pBalance < 0
										? "Долг за лечение. Оформить оплату"
										: "Баланс нулевой"
							}
						>
							{pBalance > 0
								? `Депозит: +${pBalance.toLocaleString("ru-RU")} ₽`
								: pBalance < 0
									? `Долг: ${Math.abs(pBalance).toLocaleString("ru-RU")} ₽`
									: "0 ₽"}
						</DenteButton>
					</span>
				)}
			</div>

			{pAllergyAlert && (
				<div className="rounded-xl bg-[var(--paper)]">
					<div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] font-bold text-[11px]">
						<AlertTriangle className="w-3.5 h-3.5 text-current shrink-0" />
						<span className="truncate">{pAllergyAlert}</span>
					</div>
				</div>
			)}
		</div>
	);
}
