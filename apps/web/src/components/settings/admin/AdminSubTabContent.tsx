import type React from "react";
import { ErrorBoundary } from "../../ErrorBoundary";
import { EgiszBlankPermissionsWidget } from "../../integrations/egiszModules/EgiszBlankPermissionsWidget";
import { YandexCalendarSyncsWidget } from "../../integrations/YandexCalendarSyncsWidget";
import { PublicBookingLinkPanel } from "../PublicBookingLinkPanel";
import { SettingsAccessTab } from "../SettingsAccessTab";
import { SettingsBpmnTab } from "../SettingsBpmnTab";
import { SettingsClinicTab } from "../SettingsClinicTab";
import { SettingsMarketingTab } from "../SettingsMarketingTab";
import { SettingsModulesTab } from "../SettingsModulesTab";
import { SettingsStaffTab } from "../SettingsStaffTab";
import {
	IntegrationsSection,
	MessageTemplatesPanel,
} from "../../../features/settings-onboarding/sections/integrations";
import type { AdminSettingsPropsBag, AdminSubTab } from "./AdminSettingsTypes";

interface AdminSubTabContentProps {
	readonly activeSubTab: AdminSubTab;
	readonly props: AdminSettingsPropsBag;
}

export const AdminSubTabContent: React.FC<AdminSubTabContentProps> = ({
	activeSubTab,
	props,
}) => {
	return (
		<div className="pt-2">
			{activeSubTab === "clinic" && (
				<ErrorBoundary moduleName="График клиники и кресла">
					<SettingsClinicTab props={props} settingsTab="clinic" />
				</ErrorBoundary>
			)}

			{activeSubTab === "staff" && (
				<ErrorBoundary moduleName="Сотрудники">
					<SettingsStaffTab props={props} />
				</ErrorBoundary>
			)}

			{activeSubTab === "access" && (
				<ErrorBoundary moduleName="Права доступа (RBAC)">
					<div className="space-y-6">
						<SettingsAccessTab props={props} settingsTab="access" />
						<EgiszBlankPermissionsWidget />
					</div>
				</ErrorBoundary>
			)}

			{(activeSubTab === "messengers" || activeSubTab === "telegram") && (
				<ErrorBoundary moduleName="Мессенджеры и рассылки">
					<IntegrationsSection
						resolvedSubTab="messengers"
						flags={{}}
						renderRegistryList={() => null}
					/>
				</ErrorBoundary>
			)}

			{activeSubTab === "templates" && (
				<ErrorBoundary moduleName="Шаблоны сообщений">
					<MessageTemplatesPanel />
				</ErrorBoundary>
			)}

			{activeSubTab === "booking" && (
				<ErrorBoundary moduleName="Онлайн-запись">
					<PublicBookingLinkPanel />
				</ErrorBoundary>
			)}

			{activeSubTab === "modules" && (
				<ErrorBoundary moduleName="Модули">
					<div className="space-y-6">
						<SettingsModulesTab />
						<YandexCalendarSyncsWidget />
					</div>
				</ErrorBoundary>
			)}

			{activeSubTab === "marketing" && (
				<ErrorBoundary moduleName="Отзывы и сценарии">
					<div className="space-y-6">
						<SettingsMarketingTab />
						<SettingsBpmnTab />
					</div>
				</ErrorBoundary>
			)}

			{activeSubTab === "bpmn" && (
				<ErrorBoundary moduleName="Бизнес-сценарии">
					<SettingsBpmnTab />
				</ErrorBoundary>
			)}
		</div>
	);
};
