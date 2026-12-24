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
import { logger } from "../../utils/logger.js";
import { showToast } from "../GlobalToast.js";
import { DenteButton } from "../ui";

export interface DemoModeBannerProps {
	readonly onExitDemo?: () => void;
	readonly onRegisterClinic?: () => void;
}

export const DemoModeBanner: React.FC<DemoModeBannerProps> = ({
	onExitDemo,
	onRegisterClinic,
}) => {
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
	}, []);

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
				`Роль переключена: ${result.profile.doctorName} (${result.profile.title})`,
				"success",
			);
		}
	}, []);

	if (!isDemo || isDismissed) {
		return null;
	}

	const roleButtons: Array<{
		key: string;
		label: string;
		icon: React.ComponentType<{ size?: number; className?: string }>;
	}> = [
		{ key: "therapist", label: "Терапевт", icon: Stethoscope },
		{ key: "orthopedist", label: "Ортопед", icon: Crown },
		{ key: "orthodontist", label: "Ортодонт", icon: Sparkles },
		{ key: "surgeon", label: "Хирург", icon: Activity },
		{ key: "owner", label: "Главврач", icon: Award },
		{ key: "admin", label: "Ресепшен", icon: FileSpreadsheet },
	];

	return (
		<>
			<aside
				role="status"
				aria-label="Уведомление о демонстрационном режиме"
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
					title="Ознакомительный режим: живой клинический симулятор"
				>
					<Eye
						size={14}
						style={{ color: "var(--teal, #0d9488)", flexShrink: 0 }}
						aria-hidden="true"
					/>
					<span style={{ whiteSpace: "nowrap" }}>
						<strong>Демо-симулятор</strong>
					</span>
					<span style={{ display: "none" }}>Ознакомительный режим:</span>
				</div>

				{/* 1-клик переключатель между 6 клиническими ролями (Zero Dead-Ends) */}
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
						Роль:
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
										? "md:bg-[var(--teal-surface)] md:border-[var(--primary)]/55 md:text-[var(--primary-text,var(--accent-text))] font-semibold"
										: ""
								}`}
								leftIcon={<Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								title={`Переключить на роль: ${r.label}`}
							>
								<span>{r.label}</span>
							</DenteButton>
						);
					})}
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
					{/* Кнопка открытия деталей клинического кейса */}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsCaseModalOpen(true)}
						data-testid="open-demo-case-btn"
						className="md:h-7 md:min-h-[28px] md:px-2.5 md:text-xs"
						leftIcon={<HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						title="Посмотреть клинический кейс роли, медицинскую карту и смету"
					>
						Кейс роли
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleRegisterClinic}
						data-testid="create-clinic-free-btn"
						className="md:h-7 md:min-h-[28px] md:px-2.5 md:text-xs md:border-[var(--primary)]/50 md:text-[var(--primary-text,var(--primary))] hover:bg-[var(--teal-surface)] hover:border-[var(--primary)] font-semibold"
						leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						title="Создать свою клинику бесплатно"
					>
						<span>Создать клинику</span>
						<span style={{ display: "none" }}>Создать свою клинику бесплатно</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleExitDemo}
						data-testid="exit-demo-button"
						className="md:h-7 md:min-h-[28px] md:px-2.5 md:text-xs"
					>
						Выйти
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsDismissed(true)}
						aria-label="Скрыть предупреждение"
						title="Скрыть"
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
