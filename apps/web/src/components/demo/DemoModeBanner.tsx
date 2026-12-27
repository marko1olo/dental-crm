import React, { useCallback, useState, useEffect } from "react";
import {
	Activity,
	Award,
	Crown,
	Eye,
	FileSpreadsheet,
	HelpCircle,
	Sparkles,
	Stethoscope,
	X,
} from "lucide-react";
import {
	isDemoShowcaseMode,
	disableDemoShowcaseMode,
} from "../../utils/demoModeEngine.js";
import {
	switchDemoRole,
	restoreLiveStaffSessionAfterDemo,
	DEMO_CLINICAL_ROLE_PROFILES,
	type DemoRoleProfile,
} from "../../utils/demo/demoInteractiveSimulation.js";
import { syncAuthTokensFromStorage } from "../../lib/apiAuthFetch.js";
import { isAppView } from "../../utils/routeUtils.js";
import { DemoCaseViewerModal } from "./DemoCaseViewerModal.js";
import { useAppStore } from "../../store/appStore.js";
import { usePatientStore } from "../../store/patientStore.js";
import { useSettingsStore } from "../../store/settingsStore.js";
import { onClinicEvent } from "../../lib/clinicEventBus.js";
import { logger } from "../../utils/logger.js";
import { showToast } from "../GlobalToast.js";
import { useTranslation } from "../../i18n";
import { DenteButton } from "../ui";

export interface DemoModeBannerProps {
	readonly onExitDemo?: () => void;
	readonly onRegisterClinic?: () => void;
}

export const DemoModeBanner: React.FC<DemoModeBannerProps> = ({
	onExitDemo,
	onRegisterClinic,
}) => {
	const { t } = useTranslation("nav");
	const isDemo = isDemoShowcaseMode();
	const [isDismissed, setIsDismissed] = useState(() => {
		if (typeof window !== "undefined") {
			try {
				return localStorage.getItem("dente_demo_banner_dismissed") === "true";
			} catch (err: unknown) {
				logger.warn("[DemoModeBanner] Failed to read dismiss flag from localStorage:", err);
				return false;
			}
		}
		return false;
	});
	const [activeRoleKey, setActiveRoleKey] = useState<string>("therapist");
	const [isCaseModalOpen, setIsCaseModalOpen] = useState(false);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const setClinicMode = useSettingsStore((s) => s.setClinicMode);
	const isSoloScale = clinicMode === "solo_doctor" || clinicMode === "one_chair";

	useEffect(() => {
		if (typeof window !== "undefined") {
			try {
				const savedRole = localStorage.getItem("dente_demo_active_role");
				if (savedRole && DEMO_CLINICAL_ROLE_PROFILES[savedRole]) {
					setActiveRoleKey(savedRole);
				}
			} catch (err: unknown) {
				logger.warn("[DemoModeBanner] Failed to read saved demo role:", err);
			}
		}
		return onClinicEvent("desktop:demo-role-switched", (detail) => {
			if (
				detail &&
				typeof detail === "object" &&
				"roleKey" in detail &&
				typeof detail.roleKey === "string" &&
				DEMO_CLINICAL_ROLE_PROFILES[detail.roleKey]
			) {
				setActiveRoleKey(detail.roleKey);
			}
		});
	}, []);

	const handleScaleSwitch = useCallback(
		(nextScale: "solo_doctor" | "small_clinic") => {
			setClinicMode(nextScale);
			showToast(
				nextScale === "solo_doctor"
					? t("nav.demoBannerToastScaleSolo")
					: t("nav.demoBannerToastScaleClinic"),
				"success",
			);
		},
		[setClinicMode, t],
	);

	const handleExitDemo = useCallback(() => {
		disableDemoShowcaseMode();
		restoreLiveStaffSessionAfterDemo();
		syncAuthTokensFromStorage();
		if (onExitDemo) {
			onExitDemo();
		} else if (typeof window !== "undefined") {
			const url = new URL(window.location.href);
			url.searchParams.delete("demo");
			url.searchParams.delete("showcase");
			if (url.hash.includes("demo")) {
				url.hash = "";
			}
			window.location.href = url.pathname + (url.search ? url.search : "");
		}
	}, [onExitDemo]);

	const handleRegisterClinic = useCallback(() => {
		disableDemoShowcaseMode();
		restoreLiveStaffSessionAfterDemo();
		if (onRegisterClinic) {
			onRegisterClinic();
		} else if (typeof window !== "undefined") {
			try {
				localStorage.removeItem("dente_clinic_token");
				localStorage.removeItem("dente_staff_token");
				localStorage.removeItem("dente_demo_showcase");
				localStorage.removeItem("dente_demo_active_role");
			} catch (err: unknown) {
				logger.warn("[DemoModeBanner] Failed to clear demo storage keys:", err);
			}
			syncAuthTokensFromStorage();
			const url = new URL(window.location.href);
			url.searchParams.delete("demo");
			url.searchParams.delete("showcase");
			url.hash = "#/auth/register";
			window.location.href = url.pathname + (url.search ? url.search : "") + url.hash;
			window.location.reload();
		}
	}, [onRegisterClinic]);

	const handleRoleSwitch = useCallback((roleKey: string) => {
		const result = switchDemoRole(roleKey);
		if (result.success && result.profile) {
			syncAuthTokensFromStorage();
			setActiveRoleKey(roleKey);

			// Мгновенная синхронизация Zustand без падений
			try {
				const appState = useAppStore.getState();
				if (appState?.setSelectedWorkspaceRole) {
					appState.setSelectedWorkspaceRole(result.profile.role);
				}
				if (appState?.setCurrentView && isAppView(result.profile.targetView)) {
					appState.setCurrentView(result.profile.targetView);
				}
				if (result.profile.targetPatientId) {
					const patientState = usePatientStore.getState();
					if (patientState?.setSelectedPatientId) {
						patientState.setSelectedPatientId(result.profile.targetPatientId);
					}
				}
			} catch (err: unknown) {
				logger.debug("[DemoModeBanner] Store role sync skipped outside mounted store:", err);
			}

			showToast(
				t("nav.demoBannerToastRoleSwitched", {
					doctor: result.profile.doctorName,
					role: result.profile.title,
				}),
				"success",
			);
		}
	}, [t]);

	if (!isDemo || isDismissed) {
		return null;
	}

	const roleButtons: Array<{
		key: string;
		label: string;
		icon: React.ComponentType<{ size?: number; className?: string }>;
	}> = [
		{ key: "therapist", label: t("nav.demoRoleTherapist"), icon: Stethoscope },
		{ key: "orthopedist", label: t("nav.demoRoleOrthopedist"), icon: Crown },
		{ key: "orthodontist", label: t("nav.demoRoleOrthodontist"), icon: Sparkles },
		{ key: "surgeon", label: t("nav.demoRoleSurgeon"), icon: Activity },
		{ key: "owner", label: t("nav.demoRoleOwner"), icon: Award },
		{ key: "admin", label: t("nav.demoRoleAdmin"), icon: FileSpreadsheet },
	];

	return (
		<>
			<aside
				role="status"
				aria-label={t("nav.demoBannerAria")}
				data-testid="demo-mode-banner"
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: "10px",
					height: "36px",
					minHeight: "36px",
					maxHeight: "36px",
					padding: "0 12px",
					background: "var(--paper-soft, #f8fafc)",
					borderBottom: "1px solid var(--line, #e2e8f0)",
					color: "var(--ink, #1e293b)",
					fontSize: "12px",
					fontWeight: 500,
					lineHeight: "1.4",
					zIndex: 35,
					flexWrap: "nowrap",
					overflow: "hidden",
					boxSizing: "border-box",
				}}
			>
				<div
					style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}
					title={t("nav.demoBannerTooltip")}
				>
					<Eye
						size={14}
						style={{ color: "var(--teal, #0d9488)", flexShrink: 0 }}
						aria-hidden="true"
					/>
					<span style={{ whiteSpace: "nowrap" }}>
						<strong>{t("nav.demoBannerTitle")}</strong>
					</span>
				</div>

				<div
					role="group"
					aria-label={t("nav.demoBannerScaleAria")}
					data-testid="demo-scale-switcher"
					style={{
						display: "flex",
						alignItems: "center",
						gap: "2px",
						background: "var(--paper-strong, #ffffff)",
						padding: "1px 3px",
						borderRadius: "6px",
						border: "1px solid var(--line, #cbd5e1)",
						flexShrink: 0,
					}}
				>
					<DenteButton
						type="button"
						variant={isSoloScale ? "secondary" : "ghost"}
						size="sm"
						data-testid="demo-scale-solo"
						aria-pressed={isSoloScale}
						onClick={() => handleScaleSwitch("solo_doctor")}
						className={`md:h-7 md:min-h-[28px] md:px-2 md:text-xs ${
							isSoloScale
								? "md:bg-[var(--teal-surface)] md:border-[var(--primary-border,var(--teal-border,var(--primary)))] md:text-[var(--primary-text,var(--accent-text))] font-semibold"
								: ""
						}`}
						title={t("nav.demoBannerScaleSoloTitle")}
					>
						{t("nav.demoBannerScaleSolo")}
					</DenteButton>
					<DenteButton
						type="button"
						variant={!isSoloScale ? "secondary" : "ghost"}
						size="sm"
						data-testid="demo-scale-clinic"
						aria-pressed={!isSoloScale}
						onClick={() => handleScaleSwitch("small_clinic")}
						className={`md:h-7 md:min-h-[28px] md:px-2 md:text-xs ${
							!isSoloScale
								? "md:bg-[var(--teal-surface)] md:border-[var(--primary-border,var(--teal-border,var(--primary)))] md:text-[var(--primary-text,var(--accent-text))] font-semibold"
								: ""
						}`}
						title={t("nav.demoBannerScaleClinicTitle")}
					>
						{t("nav.demoBannerScaleClinic")}
					</DenteButton>
				</div>

				<div
					className="demo-role-quick-switcher dente-tabs-scroll"
					style={{
						display: "flex",
						alignItems: "center",
						gap: "2px",
						background: "var(--paper-strong, #ffffff)",
						padding: "1px 3px",
						borderRadius: "6px",
						border: "1px solid var(--line, #cbd5e1)",
						minWidth: 0,
						overflowX: "auto",
					}}
				>
					<span
						style={{
							fontSize: "11px",
							color: "var(--muted, #64748b)",
							fontWeight: 600,
							marginRight: "2px",
							paddingLeft: "2px",
							whiteSpace: "nowrap",
						}}
					>
						{t("nav.demoBannerRolePrefix")}
					</span>
					{roleButtons.map((r) => {
						const Icon = r.icon;
						const isSelected = activeRoleKey === r.key;
						return (
							<DenteButton
								key={r.key}
								type="button"
								variant={isSelected ? "secondary" : "ghost"}
								size="sm"
								data-testid={`demo-role-btn-${r.key}`}
								onClick={() => handleRoleSwitch(r.key)}
								className={`md:h-7 md:min-h-[28px] md:px-2 md:text-xs ${
									isSelected
										? "md:bg-[var(--teal-surface)] md:border-[var(--primary-border,var(--teal-border,var(--primary)))] md:text-[var(--primary-text,var(--accent-text))] font-semibold"
										: ""
								}`}
								leftIcon={<Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								title={t("nav.demoBannerRoleTooltip", { role: r.label })}
							>
								<span>{r.label}</span>
							</DenteButton>
						);
					})}
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsCaseModalOpen(true)}
						data-testid="open-demo-case-btn"
						className="md:h-7 md:min-h-[28px] md:px-2.5 md:text-xs"
						leftIcon={<HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						title={t("nav.demoBannerCaseTitle")}
					>
						{t("nav.demoBannerCaseBtn")}
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleRegisterClinic}
						data-testid="create-clinic-free-btn"
						className="md:h-7 md:min-h-[28px] md:px-2.5 md:text-xs md:border-[var(--primary-border,var(--teal-border,var(--primary)))] md:text-[var(--primary-text,var(--primary))] hover:bg-[var(--teal-surface)] hover:border-[var(--primary)] font-semibold"
						leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						title={t("nav.demoBannerCreateClinicTitle")}
					>
						<span>{t("nav.demoBannerCreateClinic")}</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleExitDemo}
						data-testid="exit-demo-button"
						className="md:h-7 md:min-h-[28px] md:px-2.5 md:text-xs"
					>
						{t("nav.demoBannerExit")}
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsDismissed(true)}
						aria-label={t("nav.demoBannerDismissAria")}
						title={t("nav.demoBannerDismissTitle")}
						className="md:w-7 md:h-7 md:min-w-[28px] md:min-h-[28px] md:p-0"
					>
						<X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
					</DenteButton>
				</div>
			</aside>

			{/* Модалка с подробным клиническим сценарием текущей роли */}
			<DemoCaseViewerModal
				isOpen={isCaseModalOpen}
				activeRoleKey={activeRoleKey}
				onClose={() => setIsCaseModalOpen(false)}
				onSelectRole={handleRoleSwitch}
			/>
		</>
	);
};
