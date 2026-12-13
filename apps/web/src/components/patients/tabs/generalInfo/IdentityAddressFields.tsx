import React from "react";
import { MapPin } from "lucide-react";
import { DenteCheckbox, DenteInput } from "../../../ui";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface IdentityAddressFieldsProps {
	patient?: PatientGeneralInfo | null | undefined;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
	disabled?: boolean | undefined;
	addressesMatchState: boolean;
	setAddressesMatchState: React.Dispatch<React.SetStateAction<boolean>>;
}

export const IdentityAddressFields: React.FC<IdentityAddressFieldsProps> = ({
	patient, onUpdatePatient, disabled = false, addressesMatchState, setAddressesMatchState,
}) => {
	return (
		<div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2 border-t border-[var(--glass-border)]">
			<div className="flex flex-col gap-1">
				<label className="text-xs font-bold text-[var(--ink)] flex items-center justify-between">
					<span className="flex items-center gap-1.5">
						<MapPin className="w-3.5 h-3.5 text-[var(--muted)]" />
						<span>Адрес регистрации (по паспорту)</span>
					</span>
				</label>
				<DenteInput
					type="text"
					className="text-xs sm:text-sm"
					value={patient?.registrationAddress ?? patient?.address ?? ""}
					onChange={(e) => {
						const val = e.target.value;
						onUpdatePatient?.("address", val);
						onUpdatePatient?.("registrationAddress", val);
						if (addressesMatchState) {
							onUpdatePatient?.("residentialAddress", val);
						}
					}}
					placeholder="г. Москва, ул. Ленина, д. 10, кв. 25"
					disabled={disabled}
					data-testid="input-patient-address"
				/>
			</div>

			<div className="flex flex-col gap-1">
				<div className="flex items-center justify-between gap-2">
					<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
						<MapPin className="w-3.5 h-3.5 text-[var(--muted)]" />
						<span>Адрес фактического проживания</span>
					</label>
					<DenteCheckbox
						checked={addressesMatchState}
						onCheckedChange={(checked) => {
							setAddressesMatchState(checked);
							onUpdatePatient?.("addressesMatch", checked);
							if (checked) {
								onUpdatePatient?.("residentialAddress", patient?.registrationAddress || patient?.address || "");
							}
						}}
						label={<span className="text-[11px] text-[var(--muted)]">Совпадает с регистрацией</span>}
						data-testid="checkbox-addresses-match"
					/>
				</div>
				<DenteInput
					type="text"
					className={`text-xs sm:text-sm ${
						addressesMatchState ? "opacity-60 cursor-not-allowed" : ""
					}`}
					value={addressesMatchState ? (patient?.registrationAddress ?? patient?.address ?? "") : (patient?.residentialAddress ?? "")}
					onChange={(e) => onUpdatePatient?.("residentialAddress", e.target.value)}
					placeholder="Фактическое место жительства"
					readOnly={disabled || addressesMatchState}
					data-testid="input-residential-address"
				/>
			</div>
		</div>
	);
};
