import React from "react";
import { AuthArtBackground } from "../AuthArtBackground";
import { useTranslation } from "../../../i18n";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { DEMO_CHIEF_DOCTOR } from "../staffUnlockState";
import { StaffPinPadSelector } from "./StaffPinPadSelector";
import { StaffPinPadInput } from "./StaffPinPadInput";
import { useStaffPinPad } from "./useStaffPinPad";
import { type StaffPinPadProps, toStaffUser } from "./staffPinPadTypes";

export function StaffPinPad(props: StaffPinPadProps) {
	useTranslation("auth");
	const {
		selectedUser, setSelectedUser, pin, setPin, errorShake, loading, errorText, setErrorText,
		listPhase, activeStaff, handleKeyPress, handleBackspace, handleReset, submitPin, submitPasswordLogin,
	} = useStaffPinPad(props);

	return (
		<div className="auth-overlay">
			<AuthArtBackground surfaceVariant="auth_split" overlayAlpha={0.32} />
			<div className="auth-modal auth-modal--wide animate-fade-in-up">
				<StaffPinPadSelector
					listPhase={listPhase}
					activeStaff={activeStaff.map(toStaffUser)}
					selectedUser={selectedUser}
					staffListStatus={props.staffListStatus}
					onSelectUser={(staff) => {
						setSelectedUser(staff);
						setPin("");
						setErrorText(null);
					}}
					onRetryStaffList={props.onRetryStaffList}
					onClinicLogout={props.onClinicLogout}
				/>
				<StaffPinPadInput
					selectedUser={selectedUser}
					pin={pin}
					loading={loading}
					errorShake={errorShake}
					errorText={errorText}
					listPhase={listPhase}
					onKeyPress={handleKeyPress}
					onBackspace={handleBackspace}
					onReset={handleReset}
					onDemoLogin={() => {
						if (!isDemoShowcaseMode()) return;
						const target = selectedUser ?? toStaffUser(DEMO_CHIEF_DOCTOR);
						setSelectedUser(target);
						setPin("1111");
						void submitPin("1111", target);
					}}
					onPasswordUnlock={submitPasswordLogin}
				/>
			</div>
		</div>
	);
}
