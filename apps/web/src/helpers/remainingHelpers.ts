/**
 * @file apps/web/src/helpers/remainingHelpers.ts
 * @description Legacy compatibility shim delegating auth headers to SSOT `lib/denteRequestHeaders.ts`
 * (strictly no raw `x-dente-admin-secret` forwarding).
 */

import {
	defaultUiPreferences,
	type UiPreferences,
} from "../constants/uiPreferencesConstants";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";

export const initialUiPreferences: UiPreferences = defaultUiPreferences;

export const auth = {
	denteClinicalReadHeaders: (
		customHeaders: Record<string, string> = {},
	): Record<string, string> => denteClinicalReadHeaders(customHeaders),
	denteClinicalMutationHeaders: (
		customHeaders: Record<string, string> = {},
	): Record<string, string> =>
		denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			...customHeaders,
		}),
};
