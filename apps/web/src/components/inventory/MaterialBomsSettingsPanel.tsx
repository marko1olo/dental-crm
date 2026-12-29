import React, { useCallback, useRef } from "react";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { readDenteClinicToken, readDenteStaffToken } from "../../lib/safeLocalStorage";
import { MaterialBomsDeleteModal } from "./MaterialBomsDeleteModal.js";
import { MaterialBomEditModal } from "./bomModules/MaterialBomEditModal.js";
import { MaterialBomHeaderStats } from "./bomModules/MaterialBomHeaderStats.js";
import { MaterialBomListTable } from "./bomModules/MaterialBomListTable.js";
import type { ProcedureMaterialRuleViewItem } from "./bomModules/materialBomTypes.js";
import { useMaterialBomsData } from "./bomModules/useMaterialBomsData.js";

export type { ProcedureMaterialRuleViewItem };

export interface MaterialBomsSettingsPanelProps {
	readonly organizationId?: string | undefined;
}

export function MaterialBomsSettingsPanel({
	organizationId: propOrgId,
}: MaterialBomsSettingsPanelProps) {
	const appLogic = useAppLogicContext();
	const auth = appLogic?.auth;
	const dashboard = appLogic?.dashboard;
	const legacyDashboardOrg =
		dashboard && "organization" in dashboard ? dashboard.organization : undefined;
	const legacyDashboardOrgId =
		legacyDashboardOrg &&
		typeof legacyDashboardOrg === "object" &&
		"id" in legacyDashboardOrg &&
		typeof legacyDashboardOrg.id === "string"
			? legacyDashboardOrg.id
			: "";
	const legacyAuthOrgId =
		auth && "organizationId" in auth && typeof auth.organizationId === "string"
			? auth.organizationId
			: "";
	const orgId =
		propOrgId ||
		dashboard?.clinicSettings?.profile?.organizationId ||
		legacyDashboardOrgId ||
		legacyAuthOrgId ||
		"";

	const authRef = useRef(auth);
	authRef.current = auth;
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();

	const getHeaders = useCallback(
		(extra?: Record<string, string>) => {
			const currentAuth = authRef.current;
			return currentAuth && typeof currentAuth.denteClinicalReadHeaders === "function"
				? currentAuth.denteClinicalReadHeaders(extra)
				: extra || {};
		},
		[staffToken, clinicToken],
	);

	const bomsData = useMaterialBomsData({
		orgId,
		getHeaders,
		dashboardServices: dashboard?.serviceCatalog,
	});

	const handleOpenAddModal = (serviceId?: string) => {
		bomsData.setModalState({
			isOpen: true,
			serviceId: serviceId || bomsData.availableServices[0]?.id || "",
			inventoryItemId: bomsData.warehouseItems[0]?.id || "",
			quantityToDeduct: "1",
		});
	};

	const handleEditRule = (rule: ProcedureMaterialRuleViewItem) => {
		bomsData.setModalState({
			isOpen: true,
			ruleId: rule.id,
			serviceId: rule.serviceId,
			inventoryItemId: rule.inventoryItemId,
			quantityToDeduct: String(rule.quantityToDeduct),
		});
	};

	return (
		<div className="flex flex-col gap-4 w-full min-w-0 text-[var(--ink)]">
			<MaterialBomHeaderStats
				isLoading={bomsData.isLoading}
				isSeeding={bomsData.isSeeding}
				stats={bomsData.stats}
				searchQuery={bomsData.searchQuery}
				selectedCategory={bomsData.selectedCategory}
				onRefresh={bomsData.fetchAllRules}
				onSeedDefaults={bomsData.handleSeedDefaults}
				onOpenAddModal={() => handleOpenAddModal()}
				onSearchChange={bomsData.setSearchQuery}
				onCategoryChange={bomsData.setSelectedCategory}
			/>

			<MaterialBomListTable
				groupedServices={bomsData.groupedServices}
				warehouseItems={bomsData.warehouseItems}
				isLoading={bomsData.isLoading}
				searchQuery={bomsData.searchQuery}
				isSeeding={bomsData.isSeeding}
				onSeedDefaults={bomsData.handleSeedDefaults}
				onAddMaterialToService={(svcId) => handleOpenAddModal(svcId)}
				onEditRule={handleEditRule}
				onDeleteRule={(ruleId) => bomsData.setConfirmDeleteId(ruleId)}
			/>

			<MaterialBomEditModal
				modalState={bomsData.modalState}
				availableServices={bomsData.availableServices}
				warehouseItems={bomsData.warehouseItems}
				isSaving={bomsData.isSaving}
				onClose={() => bomsData.setModalState(null)}
				onSave={bomsData.handleSaveRule}
				onChangeModalState={(next) => bomsData.setModalState(next)}
			/>

			<MaterialBomsDeleteModal
				confirmDeleteId={bomsData.confirmDeleteId}
				onClose={() => bomsData.setConfirmDeleteId(null)}
				onConfirm={bomsData.handleDeleteRule}
			/>
		</div>
	);
}
