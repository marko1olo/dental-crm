import type {
	Dashboard,
} from "@dental/shared";

export interface BillingDerivationsParams {
	dashboard?: Dashboard | null;
	clinicalRuleActionLabels?: Record<string, string>;
	clinicalRuleSeverityLabels?: Record<string, string>;
	serviceCategoryLabels?: Record<string, string>;
}

export function deriveBillingSettings(params: BillingDerivationsParams) {
	const {
		dashboard,
		clinicalRuleActionLabels,
		clinicalRuleSeverityLabels,
		serviceCategoryLabels,
	} = params;

	const typedClinicalRuleActionLabels = clinicalRuleActionLabels ?? {};
	const typedClinicalRuleActions = Object.keys(typedClinicalRuleActionLabels);
	const typedClinicalRuleSeverityLabels = clinicalRuleSeverityLabels ?? {};
	const typedClinicalRuleSeverities = Object.keys(typedClinicalRuleSeverityLabels);
	const typedClinicalRules = dashboard?.clinicalRules ?? [];
	const typedServiceCatalog = dashboard?.serviceCatalog ?? [];
	const typedServiceCategoryLabels = serviceCategoryLabels ?? {};
	const typedServiceCategories = Object.keys(typedServiceCategoryLabels);

	return {
		typedClinicalRuleActionLabels,
		typedClinicalRuleActions,
		typedClinicalRuleSeverityLabels,
		typedClinicalRuleSeverities,
		typedClinicalRules,
		typedServiceCatalog,
		typedServiceCategoryLabels,
		typedServiceCategories,
	};
}
