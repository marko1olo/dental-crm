/**
 * @file apps/web/src/views/settingsView/types.ts
 * @description Layer 0: Contracts and types for SettingsView.
 */

import type React from "react";
import type { DentalPricelistAnalysisResponse } from "@dental/shared";
import type { SettingsTabGroup, SettingsTab as SettingsTabId } from "../../AppConstants";
import type { WorkspaceFeatureFlags } from "../../hooks/useWorkspaceProfile";
import type { SettingsClinicTabPropsBag } from "../../components/settings/clinicTabModules/clinicChairsAndCabinetsTypes";

export interface SettingsClinicGeneralTabProps {
	props?: SettingsClinicTabPropsBag | Record<string, unknown> | undefined;
	settingsTab?: string | undefined;
}

export type CanonicalSettingsTabId = "clinic" | "prices" | "staff" | "hardware" | "imports";

export interface CanonicalSettingsTabDefinition {
	id: CanonicalSettingsTabId;
	title: string;
	description: string;
}

export const CANONICAL_SETTINGS_TABS: CanonicalSettingsTabDefinition[] = [
	{ id: "clinic", title: "Клиника и кресла", description: "Профиль клиники, реквизиты, масштаб и мастер кресел" },
	{ id: "prices", title: "Прайс-лист процедур", description: "Каталог услуг, клинические шаблоны, себестоимость и тарифы" },
	{ id: "staff", title: "Сотрудники и доступ", description: "Персонал, права доступа, роли и ставки врачей" },
	{ id: "hardware", title: "Оборудование и касса", description: "Касса и чеки, ККТ, визиографы, датчики и оповещения" },
	{ id: "imports", title: "Импорт данных", description: "Экспресс-перенос из других МИС, 1С и Excel" },
];

export interface SettingsStaffUser {
	id?: string | undefined;
	role?: string | undefined;
	fullName?: string | undefined;
	email?: string | null | undefined;
	phone?: string | null | undefined;
	specialties?: string[] | undefined;
	active?: boolean | undefined;
}

export type SettingsViewFeatureFlags = Partial<WorkspaceFeatureFlags>;

export interface SettingsTabItem {
	id: SettingsTabId;
	title: string;
	group: SettingsTabGroup;
}

export interface SettingsViewProps {
	activeStaffUser?: SettingsStaffUser | null | undefined;
	activePatient?: unknown;
	[key: string]: unknown;
}

export interface SettingsViewLogicBag {
	activeSettingsTabButtonRef?: React.RefObject<HTMLButtonElement | null> | undefined;
	reopenOnboarding?: (() => void) | undefined;
	setSettingsTab?: ((tab: string) => void) | undefined;
	settingsTab?: string | undefined;
	settingsTabs?: SettingsTabItem[] | undefined;
	pricelistAnalysis?: DentalPricelistAnalysisResponse | null | undefined;
	pricelistImageNote?: string | undefined;
	pricelistWarningsText?: ((warnings: unknown[]) => string) | undefined;
	pricelistItemMaterialText?: ((item: unknown) => string) | undefined;
	pricelistMaterialSummaryText?: ((summary: unknown) => string) | undefined;
	[key: string]: unknown;
}

export type SettingsAppLogicBag = {
	clinicMode?: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic" | undefined;
	changeClinicMode?: ((mode: "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic") => void) | undefined;
	[key: string]: unknown;
} | null | undefined;
