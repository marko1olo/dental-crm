import type { StaffProfileExtended } from "@dental/shared";
import { ShieldCheck } from "lucide-react";
import type React from "react";
import { DenteCheckbox } from "../../../ui";
import { StaffSecurityTab } from "../../StaffSecurityTab";

interface SecurityColumnProps {
	staffMember: StaffProfileExtended;
	staffList?: readonly StaffProfileExtended[] | undefined;
	canSignMedicalRecords: boolean;
	setCanSignMedicalRecords: (val: boolean) => void;
	canManageMoney: boolean;
	setCanManageMoney: (val: boolean) => void;
	canManageImports: boolean;
	setCanManageImports: (val: boolean) => void;
	activeTabMobile: string;
	onStaffSecuritySaved?: (() => void) | undefined;
	clinicTimezone?: string | null | undefined;
}

export const StaffProfileSecurityColumn: React.FC<SecurityColumnProps> = ({
	staffMember,
	staffList,
	canSignMedicalRecords,
	setCanSignMedicalRecords,
	canManageMoney,
	setCanManageMoney,
	canManageImports,
	setCanManageImports,
	activeTabMobile,
	onStaffSecuritySaved,
	clinicTimezone,
}) => {
	return (
		<div className={`staff-profile-column ${activeTabMobile !== "security" ? "hidden md:flex" : ""}`}>
			<StaffSecurityTab
				staffMember={staffMember}
				staffList={staffList}
				clinicTimezone={clinicTimezone}
				onSaved={onStaffSecuritySaved}
			/>

			<section className="staff-profile-card-section space-y-3 p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)]">
				<h4 className="m-0 text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
					<ShieldCheck className="w-4 h-4 text-[var(--teal-text)]" />
					<span>Персональные полномочия</span>
				</h4>

				<div className="flex flex-col gap-2.5">
					<DenteCheckbox
						checked={canSignMedicalRecords}
						onCheckedChange={setCanSignMedicalRecords}
						label="Подпись медкарты (ЭМК)"
						description="Право завершать приём и подписывать дневники"
					/>

					<div className="pt-2 border-t border-[var(--line)]">
						<DenteCheckbox
							checked={canManageMoney}
							onCheckedChange={setCanManageMoney}
							label="Касса и чеки"
							description="Пробитие чеков, приём оплат и возвраты"
						/>
					</div>

					<div className="pt-2 border-t border-[var(--line)]">
						<DenteCheckbox
							checked={canManageImports}
							onCheckedChange={setCanManageImports}
							label="Управление прайсом и базой"
							description="Перенос данных и редактирование прейскуранта"
						/>
					</div>
				</div>
			</section>
		</div>
	);
};
