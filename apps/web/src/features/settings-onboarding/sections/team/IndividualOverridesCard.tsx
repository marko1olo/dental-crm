import { PERMISSION_DEFINITIONS } from "@dental/shared";
import { RotateCcw, UserCog } from "lucide-react";
import React, { useMemo, useState } from "react";
import { DenteBadge, DenteButton, DenteCard } from "../../../../components/ui/index.js";
import { ROLE_DISPLAY_NAMES } from "../../../../components/settings/roleMatrix/roleMatrixConstants";
import type {
	UserOverrideMode,
	UserPermissionOverridesMap,
} from "../../../../components/settings/roleMatrix/roleMatrixTypes";
import { useAppStore } from "../../../../store/appStore";

const OVERRIDABLE_PERMISSION_KEYS: readonly string[] = [
	"clinical.records.write",
	"clinical.treatment_plans.manage",
	"billing.discounts_unlimited",
	"patients.pii_full",
	"billing.cashbox",
	"finance.reports_pnl",
	"payroll.view_all_staff",
	"payroll.manage_rates",
	"settings.manage",
];

export interface IndividualOverridesCardProps {
	readonly userOverrides: UserPermissionOverridesMap;
	readonly onSetOverride: (
		staffId: string,
		permKey: string,
		mode: UserOverrideMode,
	) => void;
	readonly onClearStaffOverrides: (staffId: string) => void;
}

interface StaffLiteItem {
	readonly id: string;
	readonly fullName: string;
	readonly role: string;
}

function readStaffListFromStore(
	rawStaff: unknown,
): StaffLiteItem[] {
	if (!Array.isArray(rawStaff)) return [];
	const items: StaffLiteItem[] = [];
	for (const row of rawStaff) {
		if (typeof row !== "object" || row === null) continue;
		const id = Reflect.get(row, "id");
		const fullName = Reflect.get(row, "fullName");
		const name = Reflect.get(row, "name");
		const role = Reflect.get(row, "role");
		const active = Reflect.get(row, "active");
		if (active === false) continue;
		if (typeof id !== "string" || !id) continue;
		const label =
			typeof fullName === "string" && fullName.trim()
				? fullName.trim()
				: typeof name === "string" && name.trim()
					? name.trim()
					: "Сотрудник";
		items.push({
			id,
			fullName: label,
			role: typeof role === "string" ? role : "doctor",
		});
	}
	return items;
}

function resolveRoleTitle(role: string): string {
	const found = Object.entries(ROLE_DISPLAY_NAMES).find(([key]) => key === role);
	return found ? found[1] : role;
}

export const IndividualOverridesCard: React.FC<IndividualOverridesCardProps> = ({
	userOverrides,
	onSetOverride,
	onClearStaffOverrides,
}) => {
	const rawStaff = useAppStore((s) => s.dashboard?.clinicSettings?.staff);
	const staffList = useMemo(() => readStaffListFromStore(rawStaff), [rawStaff]);

	const [selectedStaffId, setSelectedStaffId] = useState<string>("");
	const activeStaffId =
		selectedStaffId && staffList.some((s) => s.id === selectedStaffId)
			? selectedStaffId
			: (staffList[0]?.id ?? "");

	const selectedMember = staffList.find((s) => s.id === activeStaffId) ?? null;
	const memberOverrides = activeStaffId ? (userOverrides[activeStaffId] ?? {}) : {};
	const overrideCount = Object.keys(memberOverrides).length;

	const keyPermissions = useMemo(
		() =>
			PERMISSION_DEFINITIONS.filter((def) =>
				OVERRIDABLE_PERMISSION_KEYS.includes(def.key),
			),
		[],
	);

	return (
		<DenteCard
			className="p-4 space-y-3 bg-[var(--paper-soft)]"
			data-testid="individual-rbac-overrides-card"
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
				<div className="flex items-start gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<UserCog className="w-4 h-4 shrink-0" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-2 flex-wrap">
							<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
								Индивидуальные исключения прав (Разрешить / Запретить)
							</h3>
							{overrideCount > 0 && (
								<DenteBadge tone="info">Исключений: {overrideCount}</DenteBadge>
							)}
						</div>
						<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)]">
							Точечные правила для конкретного сотрудника поверх его роли (сохраняются
							вместе с матрицей).
						</p>
					</div>
				</div>

				{selectedMember && overrideCount > 0 && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onClearStaffOverrides(selectedMember.id)}
						leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
					>
						Сбросить для сотрудника
					</DenteButton>
				)}
			</div>

			{staffList.length === 0 ? (
				<div className="text-xs text-[var(--ink-muted)] py-2">
					Добавьте сотрудников во вкладке «Сотрудники», чтобы назначать индивидуальные
					разрешения и запреты.
				</div>
			) : (
				<>
					<div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
						<label className="text-xs font-medium text-[var(--ink)] shrink-0">
							Сотрудник:
						</label>
						<select
							value={activeStaffId}
							onChange={(e) => setSelectedStaffId(e.target.value)}
							className="h-9 max-md:h-11 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--primary)] min-w-[220px]"
							data-testid="select-individual-override-staff"
						>
							{staffList.map((member) => (
								<option key={member.id} value={member.id}>
									{member.fullName} ({resolveRoleTitle(member.role)})
								</option>
							))}
						</select>
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 gap-2">
						{keyPermissions.map((perm) => {
							const currentMode: UserOverrideMode =
								memberOverrides[perm.key] ?? "inherit";
							return (
								<div
									key={perm.key}
									className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
								>
									<div className="min-w-0">
										<div className="text-xs font-semibold text-[var(--ink)]">
											{perm.title}
										</div>
										<div className="text-[11px] text-[var(--ink-muted)]">
											{perm.description}
										</div>
									</div>
									<div
										className="inline-flex items-center p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] shrink-0 gap-0.5"
										role="group"
										aria-label={perm.title}
									>
										{(
											[
												{ id: "inherit", label: "По роли" },
												{ id: "allow", label: "Разрешить" },
												{ id: "deny", label: "Запретить" },
											] as const
										).map((opt) => {
											const active = currentMode === opt.id;
											return (
												<DenteButton
													key={opt.id}
													type="button"
													variant="ghost"
													size="sm"
													onClick={() =>
														activeStaffId &&
														onSetOverride(activeStaffId, perm.key, opt.id)
													}
													data-testid={`override-${perm.key}-${opt.id}`}
													className={`!min-h-[32px] !h-8 max-md:!min-h-[44px] max-md:!h-11 px-2 text-[11px] font-semibold ${
														active
															? opt.id === "allow"
																? "bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)]/40"
																: opt.id === "deny"
																	? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/30"
																	: "bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] shadow-xs"
															: "text-[var(--ink-muted)]"
													}`}
												>
													{opt.label}
												</DenteButton>
											);
										})}
									</div>
								</div>
							);
						})}
					</div>
				</>
			)}
		</DenteCard>
	);
};
