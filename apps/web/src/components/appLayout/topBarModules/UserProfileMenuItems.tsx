/**
 * UserProfileMenuItems — Пункты меню профиля (Мандат 8b, <= 120 строк).
 */

import React from "react";
import { Activity, ClipboardCheck, Lock, Moon, QrCode, Shield } from "lucide-react";
import { togglePatientPrivacyShield } from "../../../lib/chairsideErgonomics";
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
	onClose: () => void;
}

export function UserProfileMenuItems({
	selectedWorkspaceRole,
	onOpenDoctorShiftCockpit,
	onOpenLanQr,
	onReopenOnboarding,
	onLockSession,
	showAdministrationTopActions,
	onClose,
}: UserProfileMenuItemsProps) {
	const { t } = useTranslation("nav");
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
				className="justify-start text-left"
				type="button"
				id="topbar-patient-privacy-btn"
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
