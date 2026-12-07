import React from "react";
import { RotateCcw } from "lucide-react";
import type { SettingScopeType } from "@dental/shared/settings";
import {
	DenteBadge,
	DenteButton,
	DenteSegmented,
	DenteSelect,
} from "../../../components/ui/index.js";
import type { SettingsBranchOption, SettingsWorkstationOption } from "./types.js";

export interface SettingsScopeSelectorProps {
	readonly branches: readonly SettingsBranchOption[];
	readonly workstations: readonly SettingsWorkstationOption[];
	readonly scopeType: SettingScopeType;
	readonly onScopeTypeChange: (scope: SettingScopeType) => void;
	readonly selectedBranchId: string | null;
	readonly onBranchChange: (branchId: string) => void;
	readonly selectedWorkstationId: string | null;
	readonly onWorkstationChange: (workstationId: string) => void;
	readonly activeSection?: string | undefined;
}

/**
 * Переключатель уровня настроек (Организация / Филиал / Рабочее место).
 * Полностью скрыт (0px), когда у клиники только 1 филиал и нет нескольких рабочих мест.
 */
export const SettingsScopeSelector: React.FC<SettingsScopeSelectorProps> = ({
	branches,
	workstations,
	scopeType,
	onScopeTypeChange,
	selectedBranchId,
	onBranchChange,
	selectedWorkstationId,
	onWorkstationChange,
	activeSection,
}) => {
	const hasMultipleBranches = branches.length > 1;
	const hasMultipleWorkstations =
		activeSection === "hardware" && workstations.length > 1;

	if (!hasMultipleBranches && !hasMultipleWorkstations) {
		return null;
	}

	const scopeOptions: Array<{ value: SettingScopeType; label: string; testId: string }> = [
		{ value: "org", label: "Вся клиника", testId: "scope-tab-org" },
		...(hasMultipleBranches
			? [{ value: "branch" as const, label: "Филиал", testId: "scope-tab-branch" }]
			: []),
		...(hasMultipleWorkstations
			? [{ value: "workstation" as const, label: "Этот ПК", testId: "scope-tab-workstation" }]
			: []),
	];

	const effectiveBranchId = selectedBranchId ?? branches[0]?.id ?? "";
	const effectiveWorkstationId = selectedWorkstationId ?? workstations[0]?.id ?? "";

	return (
		<div
			className="inline-flex max-w-full flex-wrap items-center gap-2.5 px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
			data-testid="settings-scope-selector"
		>
			<span className="text-xs font-medium text-[var(--ink-muted)] shrink-0">
				Уровень:
			</span>

			<DenteSegmented
				size="sm"
				ariaLabel="Уровень применения настроек"
				value={scopeType}
				onChange={(nextScope) => {
					onScopeTypeChange(nextScope);
					if (nextScope === "branch" && !selectedBranchId && branches[0]) {
						onBranchChange(branches[0].id);
					}
					if (
						nextScope === "workstation" &&
						!selectedWorkstationId &&
						workstations[0]
					) {
						onWorkstationChange(workstations[0].id);
					}
				}}
				options={scopeOptions}
			/>

			{scopeType === "branch" && hasMultipleBranches ? (
				<div className="min-w-[200px] max-w-xs flex-1">
					<DenteSelect
						ariaLabel="Выберите филиал"
						testId="settings-scope-branch-select"
						value={effectiveBranchId}
						onChange={onBranchChange}
						options={branches.map((b) => ({
							value: b.id,
							label: b.name,
							...(b.address ? { description: b.address } : {}),
						}))}
					/>
				</div>
			) : null}

			{scopeType === "workstation" && workstations.length > 0 ? (
				<div className="min-w-[200px] max-w-xs flex-1">
					<DenteSelect
						ariaLabel="Выберите рабочее место"
						testId="settings-scope-workstation-select"
						value={effectiveWorkstationId}
						onChange={onWorkstationChange}
						options={workstations.map((w) => ({
							value: w.id,
							label: w.displayName,
							description: w.platform,
						}))}
					/>
				</div>
			) : null}
		</div>
	);
};

export interface SettingInheritanceBadgeProps {
	readonly activeScope: SettingScopeType;
	readonly effectiveScope: SettingScopeType | "default";
	readonly allowedScopes: readonly SettingScopeType[];
	readonly onReset?: (() => void) | undefined;
}

const SCOPE_INHERITED_LABELS: Readonly<Record<SettingScopeType | "default", string>> = {
	default: "Унаследовано",
	org: "Унаследовано от клиники",
	branch: "Переопределено для филиала",
	workstation: "Переопределено для ПК",
	user: "Личный параметр",
};

/**
 * Показывает, унаследована ли настройка от организации/по умолчанию или переопределена на выбранном уровне.
 */
export const SettingInheritanceBadge: React.FC<SettingInheritanceBadgeProps> = ({
	activeScope,
	effectiveScope,
	allowedScopes,
	onReset,
}) => {
	const isOverriddenAtActive =
		activeScope !== "org" &&
		effectiveScope === activeScope &&
		allowedScopes.includes(activeScope);

	if (isOverriddenAtActive) {
		return (
			<div className="inline-flex items-center gap-1.5 flex-wrap">
				<DenteBadge tone="accent" dot>
					Изменено
				</DenteBadge>
				{onReset ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onReset}
						data-testid="btn-reset-setting-scope"
						leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
					>
						Сбросить
					</DenteButton>
				) : null}
			</div>
		);
	}

	return (
		<DenteBadge tone="neutral">
			{effectiveScope === "default"
				? "Унаследовано"
				: SCOPE_INHERITED_LABELS[effectiveScope]}
		</DenteBadge>
	);
};
