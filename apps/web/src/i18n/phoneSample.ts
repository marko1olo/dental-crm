import { type CountryCode, formatPhoneForLocale } from "@dental/shared/intl";

const COUNTRY_SAMPLE_LOCAL_PHONE: Readonly<Record<CountryCode, string>> = {
	RU: "9991234567",
	KZ: "7011234567",
	UZ: "901234567",
	BY: "291234567",
	AM: "91123456",
	GE: "555123456",
	AZ: "501234567",
	DE: "15123456789",
	GB: "7700900123",
	FR: "612345678",
	ES: "612345678",
	TR: "5321234567",
	AE: "501234567",
	SA: "501234567",
	KW: "50123456",
	BH: "36123456",
	OM: "91234567",
	IL: "501234567",
	US: "5551234567",
	CA: "4165550123",
	JP: "9012345678",
};

/**
 * Returns a localized, country-appropriate synthetic sample phone number
 * formatted via `@dental/shared/intl` (`formatPhoneForLocale`) without
 * hardcoding `+7` in UI components.
 */
export function getSamplePhoneForCountry(countryCode: CountryCode = "RU"): string {
	const localSample = COUNTRY_SAMPLE_LOCAL_PHONE[countryCode] ?? COUNTRY_SAMPLE_LOCAL_PHONE.RU;
	return formatPhoneForLocale(localSample, countryCode);
}
