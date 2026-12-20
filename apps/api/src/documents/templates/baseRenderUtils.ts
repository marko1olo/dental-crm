import type {
	ClinicProfile,
	GeneratedDocument,
	Payment,
	ServiceCatalogItem,
	TreatmentPlanItem,
} from "@dental/shared";

import type { DocumentPageLayoutMode } from "./printLayoutTemplates.js";

export type DocumentRenderContext = {
	clinicProfile?: ClinicProfile;
	payments?: Payment[];
	documents?: GeneratedDocument[];
	serviceCatalog?: ServiceCatalogItem[];
	treatmentPlanItems?: TreatmentPlanItem[];
	isDraft?: boolean;
	origin?: string | undefined;
	pageLayout?: DocumentPageLayoutMode | undefined;
};

export type { DocumentPageLayoutMode };
export * from "./renderUtilsModules/renderTypographyAndCss.js";
export * from "./renderUtilsModules/renderHeaderFooterAndStamps.js";
