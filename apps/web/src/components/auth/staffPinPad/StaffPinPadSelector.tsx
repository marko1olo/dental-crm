import React from "react";
import { LogOut, Users, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { panelStateText } from "../../../lib/panelStateText";
import { PanelLoadFailure } from "../../PanelLoadFailure";
import { DEMO_CHIEF_DOCTOR, STAFF_UNLOCK_LIST_SUBJECT } from "../staffUnlockState";
import { getDemoShowcaseStaff, isDemoShowcaseMode } from "../../../utils/demoModeEngine";
import { useTranslation } from "../../../i18n";
import { StaffPinPadCard } from "./StaffPinPadCards";
import { type StaffUser, demoStaffToStaffUser, toStaffUser } from "./staffPinPadTypes";

interface StaffPinPadSelectorProps {
	listPhase: "loading" | "failed" | "empty" | "ready";
	activeStaff: StaffUser[];
	selectedUser: StaffUser | null;
	staffListStatus: number | null;
	onSelectUser: (staff: StaffUser) => void;
	onRetryStaffList: () => void;
	onClinicLogout: () => void;
}

export function StaffPinPadSelector({
	listPhase,
	activeStaff,
	selectedUser,
	staffListStatus,
	onSelectUser,
	onRetryStaffList,
	onClinicLogout,
}: StaffPinPadSelectorProps) {
	const { t } = useTranslation("auth");
	return (
		<div className="auth-modal-left">
			<div className="auth-header">
				<h3 className="auth-title">
					<Users size={18} className="auth-icon-inline" />
					{t("auth.staffListTitle")}
				</h3>
				<p className="auth-subtitle">{t("auth.staffListSubtitle")}</p>
			</div>

			<div className="auth-staff-grid">
				{listPhase === "loading" && (
					<div className="col-span-full flex flex-col gap-2.5">
						<div
							className="p-2.5 text-center rounded-xl border border-[var(--line)] text-xs text-[var(--muted)] bg-[var(--paper-soft)] flex items-center justify-center gap-2"
							role="status"
							aria-live="polite"
						>
							<span className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse" />
							<span>{panelStateText(STAFF_UNLOCK_LIST_SUBJECT, { phase: "loading" }).title}</span>
						</div>
						{isDemoShowcaseMode() ? (
							<div className="flex flex-col gap-1.5">
								<div className="text-[11px] font-semibold text-[var(--muted)] flex items-center gap-1.5 px-0.5">
									<Zap size={12} className="text-[var(--primary-text)]" />
									<span>{t("auth.quickDemoProfileHeading")}</span>
								</div>
								{getDemoShowcaseStaff().slice(0, 4).map(demoStaffToStaffUser).map((staff) => (
									<StaffPinPadCard
										key={staff.id}
										staff={staff}
										isSelected={selectedUser?.id === staff?.id}
										pinHint={t("auth.pinHintDefault")}
										onSelect={onSelectUser}
									/>
								))}
							</div>
						) : null}
					</div>
				)}

				{listPhase === "failed" && (
					<div className="col-span-full flex flex-col gap-3">
						<PanelLoadFailure subject={STAFF_UNLOCK_LIST_SUBJECT} status={staffListStatus} onRetry={onRetryStaffList} className="col-span-full" />
						{isDemoShowcaseMode() ? (
							<div className="p-3 rounded-xl bg-[var(--primary-soft)] border border-[var(--primary)]/25 flex flex-col gap-2">
								<div className="text-xs text-[var(--primary-text)] font-semibold flex items-center gap-1.5">
									<Zap size={14} /> <span>{t("auth.offlineModeHeading")}</span>
								</div>
								<StaffPinPadCard staff={toStaffUser(DEMO_CHIEF_DOCTOR)} isSelected={selectedUser?.id === DEMO_CHIEF_DOCTOR.id} pinHint={t("auth.pinHintFallback")} onSelect={onSelectUser} />
							</div>
						) : null}
					</div>
				)}

				{listPhase === "empty" && (
					<div className="col-span-full flex flex-col gap-3">
						<div className="p-4 text-center rounded-xl border border-[var(--line)] text-xs text-[var(--muted)] bg-[var(--paper-soft)]">
							{panelStateText(STAFF_UNLOCK_LIST_SUBJECT, { phase: "empty" }).title}. {panelStateText(STAFF_UNLOCK_LIST_SUBJECT, { phase: "empty" }).hint}
						</div>
						{isDemoShowcaseMode() ? (
							<div className="p-3 rounded-xl bg-[var(--primary-soft)] border border-[var(--primary)]/25 flex flex-col gap-2">
								<div className="text-xs text-[var(--primary-text)] font-semibold flex items-center gap-1.5">
									<Zap size={14} /> <span>{t("auth.fallbackProfileHeading")}</span>
								</div>
								<StaffPinPadCard staff={toStaffUser(DEMO_CHIEF_DOCTOR)} isSelected={selectedUser?.id === DEMO_CHIEF_DOCTOR.id} pinHint={t("auth.pinHintFallback")} onSelect={onSelectUser} />
							</div>
						) : null}
					</div>
				)}

				{listPhase === "ready" &&
					(activeStaff ?? []).map((staff) => (
						<StaffPinPadCard
							key={staff?.id}
							staff={staff}
							isSelected={selectedUser?.id === staff?.id}
							onSelect={onSelectUser}
						/>
					))}
			</div>

			<div className="auth-footer-actions">
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					className="auth-link-btn auth-link-btn--muted"
					onClick={onClinicLogout}
				>
					<LogOut size={14} /> {t("auth.signOutClinicAccount")}
				</DenteButton>
			</div>
		</div>
	);
}
