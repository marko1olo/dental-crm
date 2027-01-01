import type { CountryCode, WorldCurrencyCode } from "@dental/shared/intl";
import type { SupportedUiLocale } from "./types.js";

export const activeStaffUiLocaleState: {
	current: SupportedUiLocale;
	currencyCode: WorldCurrencyCode;
	countryCode: CountryCode;
} = {
	current: "ru-RU",
	currencyCode: "RUB",
	countryCode: "RU",
};
