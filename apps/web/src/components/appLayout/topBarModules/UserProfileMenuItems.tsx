/**
 * UserProfileMenuItems — Пункты меню профиля (Мандат 8b, <= 120 строк).
 */

import React, { useEffect, useState } from "react";
import { Activity, ClipboardCheck, Lock, Moon, QrCode, Shield } from "lucide-react";
import { isPatientPrivacyShieldActive, togglePatientPrivacyShield } from "../../../lib/chairsideErgonomics";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton } from "../../ui";
import { useTranslation } from "../../../i18n";
import { toggleTheme } from "./themeToggleHelper";
import type { StaffRole } from "@dental/shared";

export interface UserProfileMenuItemsProps {
	selectedWorkspaceRole: StaffRole;
	onOpenDoctorShiftCockpit?: (() => void) | undefined;
	onOpenLanQr?: (() => void) | undefined;
	onReopenOnboarding?: (() => void) | undefined;
	onLockSession?: (() => void) | undefined;
	showAdministrationTopActions?: boolean | undefined;
	isPrivacyShieldActive?: boolean | undefined;
	onClose: () => void;
}

export function UserProfileMenuItems({
	selectedWorkspaceRole,
	onOpenDoctorShiftCockpit,
	onOpenLanQr,
	onReopenOnboarding,
	onLockSession,
	showAdministrationTopActions,
	isPrivacyShieldActive,
	onClose,
}: UserProfileMenuItemsProps) {
	const { t } = useTranslation("nav");
	const [localPrivacyActive, setLocalPrivacyActive] = useState<boolean>(() => isPatientPrivacyShieldActive());
	useEffect(() => {
		return onClinicEvent("ui:privacy-shield-toggled", (detail) => {
			if (detail && typeof detail === "object" && "active" in detail && typeof detail.active === "boolean") {
				setLocalPrivacyActive(detail.active);
			}
		});
	}, []);
	const privacyActive = isPrivacyShieldActive ?? localPrivacyActive;
	return (
		<div className="flex flex-col gap-1" role="menu">
			{selectedWorkspaceRole === "doctor" && onOpenDoctorShiftCockpit && (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-left"
					type="button"
					data-testid="topbar-doctor-cockpit-btn"
					onClick={() => {
						onClose();
						onOpenDoctorShiftCockpit();
					}}
					leftIcon={<Activity className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
				>
					{t("nav.topbarDoctorCockpit")}
				</DenteButton>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className={`justify-start text-left ${privacyActive ? "bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold" : ""}`}
				type="button"
				id="topbar-patient-privacy-btn"
				aria-pressed={privacyActive}
				onClick={() => {
					onClose();
					togglePatientPrivacyShield();
				}}
				leftIcon={<Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarPatientScreen")}
			</DenteButton>
			{onOpenLanQr && (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-left"
					type="button"
					id="topbar-lan-qr-connect-btn"
					onClick={() => {
						onClose();
						onOpenLanQr();
					}}
					leftIcon={<QrCode className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
				>
					{t("nav.topbarLanQr")}
				</DenteButton>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-left"
				type="button"
				onClick={() => {
					onClose();
					toggleTheme();
				}}
				leftIcon={<Moon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
			>
				{t("common.themeLabel")}
			</DenteButton>
			{showAdministrationTopActions && onReopenOnboarding && (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-left"
					type="button"
					onClick={() => {
						onClose();
						onReopenOnboarding();
					}}
					leftIcon={<ClipboardCheck aria-hidden="true" />}
				>
					{t("nav.topbarSetup")}
				</DenteButton>
			)}
			{onLockSession && (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-left"
					type="button"
					onClick={() => {
						onClose();
						onLockSession();
					}}
					leftIcon={<Lock aria-hidden="true" />}
				>
					{t("nav.topbarLock")}
				</DenteButton>
			)}
		</div>
	);
}
