import type { StaffUser } from "../staffPinPad/staffPinPadTypes";

export interface ClinicLoginProfile {
	id?: string | undefined;
	organizationId?: string | undefined;
	name?: string | undefined;
	email?: string | undefined;
	[key: string]: unknown;
}

export interface UserLoginProps {
	onSuccess: (clinicProfile: ClinicLoginProfile | null, userProfile: StaffUser | null) => void;
	onSwitchToRegister: () => void;
	onSwitchToClinicMode?: (() => void) | undefined;
	onSwitchToDemoTour?: (() => void) | undefined;
}
