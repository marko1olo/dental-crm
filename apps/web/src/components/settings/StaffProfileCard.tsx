import type { ClinicBranch, StaffProfileExtended } from "@dental/shared";
import React, { useState } from "react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import { StaffProfileContent } from "./staff/profile/StaffProfileContent";
import { StaffProfileFooter } from "./staff/profile/StaffProfileFooter";
import { StaffProfileHeaderActions } from "./staff/profile/StaffProfileHeader";
import { useStaffProfileForm } from "./staff/profile/useStaffProfileForm";
import "./staffProfile.css";

export interface StaffProfileCardProps {
	readonly staffMember: StaffProfileExtended;
	readonly staffList?: readonly StaffProfileExtended[] | undefined;
	readonly callerRole?: string;
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSaved: (updated: StaffProfileExtended) => void;
	readonly onSecuritySaved?: (() => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export const StaffProfileCard: React.FC<StaffProfileCardProps> = ({
	staffMember,
	staffList,
	callerRole = "doctor",
	isOpen,
	onClose,
	onSaved,
	onSecuritySaved,
	clinicTimezone,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const dashboard = appLogic?.dashboard;
	const resolvedClinicTimezone =
		clinicTimezone ?? dashboard?.clinicSettings?.profile?.timezone ?? null;
	const clinicsList: readonly ClinicBranch[] = [];
	const chairsList = dashboard?.clinicSettings?.chairs || [];
	const [activeTabMobile, setActiveTabMobile] = useState<"requisites" | "payroll" | "security">("requisites");

	const form = useStaffProfileForm(staffMember, onSaved, onClose);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={form.fullName || "Сотрудник"}
			subtitle="Расширенная карточка сотрудника"
			size="xl"
			testId="staff-profile-card-modal"
			headerActions={<StaffProfileHeaderActions color={form.color} setColor={form.setColor} />}
			footer={<StaffProfileFooter onClose={onClose} onSave={form.handleSave} isSaving={form.isSaving} />}
		>
			<div className="flex md:hidden border-b border-[var(--line)] pb-2 gap-1 mb-2">
				<DenteButton
					type="button"
					variant={activeTabMobile === "requisites" ? "secondary" : "ghost"}
					size="sm"
					onClick={() => setActiveTabMobile("requisites")}
					className={`flex-1 text-xs font-semibold ${activeTabMobile === "requisites" ? "bg-[var(--primary-soft)] text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
				>
					Данные
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeTabMobile === "payroll" ? "secondary" : "ghost"}
					size="sm"
					onClick={() => setActiveTabMobile("payroll")}
					className={`flex-1 text-xs font-semibold ${activeTabMobile === "payroll" ? "bg-[var(--primary-soft)] text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
				>
					Оплата
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeTabMobile === "security" ? "secondary" : "ghost"}
					size="sm"
					onClick={() => setActiveTabMobile("security")}
					className={`flex-1 text-xs font-semibold ${activeTabMobile === "security" ? "bg-[var(--primary-soft)] text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
				>
					Доступ
				</DenteButton>
			</div>

			<StaffProfileContent
				form={form}
				staffMember={staffMember}
				staffList={staffList}
				callerRole={callerRole}
				clinicsList={clinicsList}
				chairsList={chairsList}
				activeTabMobile={activeTabMobile}
				onOpenFinanceCommissions={onClose}
				onStaffSecuritySaved={onSecuritySaved}
				clinicTimezone={resolvedClinicTimezone}
			/>
		</ResponsiveModalSurface>
	);
};

export default StaffProfileCard;
