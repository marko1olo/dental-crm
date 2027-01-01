import React from "react";
import { Calculator } from "lucide-react";
import type { StaffListMember } from "../SettingsStaffTab";
import { DenteButton } from "../../ui";
import { StaffMemberCard } from "./StaffMemberCard";
import type { StaffCredentialKind } from "../staffMutationRequest";

interface StaffActiveListProps {
	staff: readonly StaffListMember[] | StaffListMember[];
	clinicDataLoaded: boolean;
	onOpenPayroll?: (() => void) | undefined;
	onOpenTimesheet?: (() => void) | undefined;
	onOpenProfile: (member: StaffListMember) => void;
	onUpdatePhone: (staffId: string, phone: string) => Promise<void>;
	onUpdateCredential: (staffId: string, kind: StaffCredentialKind, value: string) => Promise<void>;
	onDeleteStaff?: ((staffId: string, fullName?: string) => Promise<void>) | undefined;
	loading: boolean;
}

export const StaffActiveList: React.FC<StaffActiveListProps> = ({
	staff,
	clinicDataLoaded,
	onOpenPayroll,
	onOpenTimesheet,
	onOpenProfile,
	onUpdatePhone,
	onUpdateCredential,
	onDeleteStaff,
	loading,
}) => {
	const handleOpenPayroll = onOpenPayroll ?? onOpenTimesheet;

	return (
		<article className="settings-card col-span-full form-span-2 w-full" data-testid="active-staff-list-card">
			<div className="settings-card-header flex flex-wrap items-center justify-between gap-2 mb-3">
				<h4 className="m-0 text-sm font-semibold text-[var(--ink)]">Активный персонал</h4>
				{handleOpenPayroll && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="max-md:min-h-[44px] max-md:h-11"
						onClick={handleOpenPayroll}
						data-testid="btn-staff-open-payroll"
						leftIcon={<Calculator className="w-3.5 h-3.5 text-[var(--teal-text)]" />}
					>
						<span>Расчётный листок и зарплата</span>
					</DenteButton>
				)}
			</div>

			{staff.length === 0 && (
				<p className="text-sm text-[var(--muted)] m-0 py-6 text-center">
					{clinicDataLoaded
						? "Сотрудников пока нет. Добавьте первого в форме справа."
						: "Данные клиники загружаются..."}
				</p>
			)}

			<div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] w-full min-w-0">
				{staff.map((member) => (
					<StaffMemberCard
						key={member.id}
						member={member}
						onOpenProfile={onOpenProfile}
						onUpdatePhone={onUpdatePhone}
						onUpdateCredential={onUpdateCredential}
						onDeleteStaff={onDeleteStaff}
						loading={loading}
					/>
				))}
			</div>
		</article>
	);
};
