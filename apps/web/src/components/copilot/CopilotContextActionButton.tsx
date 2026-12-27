/**
 * CopilotContextActionButton.tsx — Единый компактный ролевой триггер запуска ИИ-ассистента
 * с контекстом текущего экрана/сущности (SSOT).
 *
 * Инварианты:
 * - Только variant="secondary" | "ghost" (НИКОГДА primary — не конкурирует с главным CTA экрана, 8am).
 * - Строгая 12-ролевая и solo_doctor изоляция через SSOT rbacMatrix (`0px` при отсутствии доступа, 8n).
 * - Живой клинический русский язык без дев-жаргона, сокращений и многоточий (8zg, dente-editorial-copy).
 * - Touch-таргеты >= 44x44px на мобильных экранах <= 768px (8ze, Apple HIG).
 */

import React from "react";
import { Sparkles } from "lucide-react";
import {
	hasPermission,
	normalizeStaffRoleStrict,
} from "@dental/shared";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
import { useAppSessionBridgeStore } from "../../store/appSessionBridgeStore";
import { useAppStore } from "../../store/appStore";
import {
	launchCopilotWithContext,
	type CopilotFocusedEntity,
	type CopilotFocusedEntityKind,
} from "../../store/copilotStore";
import { useSettingsStore } from "../../store/settingsStore";
import { DenteButton } from "../ui";

export interface CopilotContextAccessParams {
	readonly kind: CopilotFocusedEntityKind;
	readonly role: string | null | undefined;
	readonly isSoloDoctor: boolean;
}

/**
 * Единая чистая проверка доступа роли к контекстному запуску ассистента для домена экрана.
 * Возвращает false (0px в UI), если у текущей роли нет прав на домен или модуль скрыт в режиме solo_doctor.
 */
export function canRoleUseCopilotContext({
	kind,
	role,
	isSoloDoctor,
}: CopilotContextAccessParams): boolean {
	const normalized = normalizeStaffRoleStrict(role);
	if (!normalized) return false;
	const opts = { isSoloDoctor };

	switch (kind) {
		case "patient":
		case "imaging":
			return hasPermission(normalized, "clinical.records.view", "read", opts);
		case "treatment_plan":
			return hasPermission(normalized, "clinical.treatment_plans.manage", "read", opts);
		case "lab_order":
			return (
				isSoloDoctor ||
				normalized === "dental_technician" ||
				hasPermission(normalized, "clinical.records.view", "read", opts)
			);
		case "inventory":
			return (
				hasPermission(normalized, "inventory.warehouse_manage", "read", opts) ||
				hasPermission(normalized, "inventory.materials_writeoff", "read", opts)
			);
		case "lead":
			if (isSoloDoctor) return false;
			return (
				normalized === "call_center_operator" ||
				normalized === "marketer" ||
				normalized === "curator" ||
				hasPermission(normalized, "communications.send_messages", "read", opts)
			);
		case "sanpin":
			return hasPermission(normalized, "inventory.sanpin_journals", "read", opts);
		case "document":
			return (
				hasPermission(normalized, "patients.view_basic", "read", opts) &&
				hasPermission(normalized, "clinical.records.view", "read", opts)
			);
		case "it_ops":
			return hasPermission(normalized, "settings.clinic_manage", "read", opts);
		case "task":
		case "knowledge_article":
			return true;
	}
}

export interface CopilotContextActionButtonProps {
	readonly label?: string | undefined;
	readonly shortLabel?: string | undefined;
	readonly prompt: string;
	readonly soloPrompt?: string | undefined;
	readonly focusedEntity: CopilotFocusedEntity;
	readonly sourceView?: string | null | undefined;
	readonly autoSend?: boolean | undefined;
	readonly variant?: "secondary" | "ghost" | undefined;
	readonly size?: "sm" | "md" | undefined;
	readonly iconOnlyOnMobile?: boolean | undefined;
	readonly iconOnlyBelowDesktopWide?: boolean | undefined;
	readonly className?: string | undefined;
	readonly title?: string | undefined;
	readonly onBeforeLaunch?: (() => void) | undefined;
	readonly "data-testid"?: string | undefined;
}

export const CopilotContextActionButton: React.FC<CopilotContextActionButtonProps> = React.memo(
	function CopilotContextActionButton({
		label = "Спросить ассистента",
		shortLabel,
		prompt,
		soloPrompt,
		focusedEntity,
		sourceView,
		autoSend = false,
		variant = "secondary",
		size = "md",
		iconOnlyOnMobile = false,
		iconOnlyBelowDesktopWide = false,
		className = "",
		title,
		onBeforeLaunch,
		"data-testid": testId,
	}) {
		const subscribedSessionStaffRole = useAppSessionBridgeStore(
			(s) => s.session?.sessionAuth?.activeStaffUser?.role ?? null,
		);
		const subscribedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
		const subscribedDashboardClinicMode = useAppStore(
			(s) => s.dashboard?.clinicSettings?.profile?.mode,
		);
		const subscribedSettingsClinicMode = useSettingsStore((s) => s.clinicMode);

		const isSsr = typeof window === "undefined";
		const sessionStaffRole = isSsr
			? (useAppSessionBridgeStore.getState().session?.sessionAuth?.activeStaffUser?.role ?? null)
			: subscribedSessionStaffRole;
		const fallbackWorkspaceRole = isSsr
			? useAppStore.getState().selectedWorkspaceRole
			: subscribedWorkspaceRole;
		const dashboardClinicMode = isSsr
			? useAppStore.getState().dashboard?.clinicSettings?.profile?.mode
			: subscribedDashboardClinicMode;
		const settingsClinicMode = isSsr
			? useSettingsStore.getState().clinicMode
			: subscribedSettingsClinicMode;

		const effectiveRole = sessionStaffRole ?? fallbackWorkspaceRole;
		const isSoloDoctor =
			resolveClinicMode(settingsClinicMode ?? dashboardClinicMode) === "solo_doctor";

		if (
			!canRoleUseCopilotContext({
				kind: focusedEntity.kind,
				role: effectiveRole,
				isSoloDoctor,
			})
		) {
			return null;
		}

		const effectivePrompt = (isSoloDoctor && soloPrompt ? soloPrompt : prompt).trim();
		const tooltipText = title ?? label;

		const handleClick = () => {
			onBeforeLaunch?.();
			launchCopilotWithContext({
				prompt: effectivePrompt,
				focusedEntity,
				...(sourceView !== undefined ? { sourceView } : {}),
				...(autoSend ? { autoSend: true } : {}),
			});
		};

		return (
			<DenteButton
				type="button"
				variant={variant}
				size={size}
				onClick={handleClick}
				title={tooltipText}
				aria-label={tooltipText}
				data-testid={testId ?? `btn-copilot-context-${focusedEntity.kind}`}
				data-copilot-context-kind={focusedEntity.kind}
				leftIcon={<Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />}
				className={[
					"shrink-0 whitespace-nowrap",
					iconOnlyOnMobile ? "max-sm:w-11 max-sm:min-w-[44px] max-sm:px-0 max-sm:gap-0" : "",
					iconOnlyBelowDesktopWide ? "max-[1399px]:w-9 max-[1399px]:min-w-[36px] max-[1399px]:px-0 max-[1399px]:gap-0 max-[769px]:w-11 max-[769px]:min-w-[44px] max-[769px]:h-11 max-[769px]:min-h-[44px]" : "",
					className,
				]
					.filter(Boolean)
					.join(" ")}
			>
				{shortLabel ? (
					<>
						<span
							className={
								iconOnlyBelowDesktopWide
									? "hidden min-[1400px]:inline min-[1600px]:hidden"
									: iconOnlyOnMobile
										? "hidden sm:inline xl:hidden"
										: "xl:hidden"
							}
						>
							{shortLabel}
						</span>
						<span className={iconOnlyBelowDesktopWide ? "hidden min-[1600px]:inline" : "hidden xl:inline"}>
							{label}
						</span>
					</>
				) : (
					<span
						className={
							iconOnlyBelowDesktopWide
								? "hidden min-[1600px]:inline"
								: iconOnlyOnMobile
									? "hidden sm:inline"
									: ""
						}
					>
						{label}
					</span>
				)}
			</DenteButton>
		);
	},
);

CopilotContextActionButton.displayName = "CopilotContextActionButton";
