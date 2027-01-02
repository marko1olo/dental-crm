import { useEffect, useState } from "react";
import { formatPhoneInputForLocale } from "../../../i18n/phoneSample";

export function useBookingFormState(
	initialName?: string,
	initialPhone?: string,
	initialComment?: string,
	countryCode?: string | null | undefined,
) {
	const [patientName, setPatientName] = useState(initialName || "");
	const [patientPhone, setPatientPhone] = useState(
		initialPhone ? formatPhoneInputForLocale(initialPhone, countryCode) : "",
	);
	const [patientComment, setPatientComment] = useState(initialComment || "");
	const [hasAgreedToPrivacy, setHasAgreedToPrivacy] = useState(true);

	useEffect(() => {
		if (initialName && !patientName) {
			setPatientName(initialName);
		}
	}, [initialName, patientName]);

	useEffect(() => {
		if (initialPhone && !patientPhone) {
			setPatientPhone(formatPhoneInputForLocale(initialPhone, countryCode));
		}
	}, [initialPhone, patientPhone, countryCode]);

	useEffect(() => {
		if (initialComment && !patientComment) {
			setPatientComment(initialComment);
		}
	}, [initialComment, patientComment]);

	const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const raw = e.target.value;
		setPatientPhone(formatPhoneInputForLocale(raw, countryCode));
	};

	return {
		patientName,
		setPatientName,
		patientPhone,
		setPatientPhone,
		handlePhoneChange,
		patientComment,
		setPatientComment,
		hasAgreedToPrivacy,
		setHasAgreedToPrivacy,
	};
}
