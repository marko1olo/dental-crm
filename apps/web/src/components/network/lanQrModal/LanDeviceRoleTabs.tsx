import React from "react";
import { Smartphone, Tablet } from "lucide-react";
import { DenteSegmented } from "../../ui";
import type { DeviceRole } from "../lanQrEngine";

export interface LanDeviceRoleTabsProps {
	readonly role: DeviceRole;
	readonly onRoleChange: (newRole: DeviceRole) => void;
}

export const LanDeviceRoleTabs: React.FC<LanDeviceRoleTabsProps> = ({
	role,
	onRoleChange,
}) => {
	return (
		<DenteSegmented
			ariaLabel="Выбор роли устройства"
			fullWidth
			mobileLayout="grid2"
			size="md"
			value={role}
			onChange={onRoleChange}
			options={[
				{
					value: "doctor",
					label: "Врач у кресла (Планшет)",
					shortLabel: "Врач (Планшет)",
					icon: <Tablet className="w-4 h-4 shrink-0" />,
					testId: "lan-qr-role-doctor-btn",
				},
				{
					value: "assistant",
					label: "Ассистент (Телефон)",
					shortLabel: "Ассистент",
					icon: <Smartphone className="w-4 h-4 shrink-0" />,
					testId: "lan-qr-role-assistant-btn",
				},
			]}
		/>
	);
};
