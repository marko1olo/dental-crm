import type { WorldCurrencyCode } from "@dental/shared/intl";
import type { SupportedUiLocale } from "./types.js";

export const activeStaffUiLocaleState: {
	current: SupportedUiLocale;
	currencyCode: WorldCurrencyCode;
} = {
	current: "ru-RU",
	currencyCode: "RUB",
};
