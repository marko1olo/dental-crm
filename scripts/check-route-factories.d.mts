export interface RawHttpRouteFinding {
	file: string;
	line: number;
	receiver: string;
	method: string;
	path: string | null;
}

export interface LineFinding {
	file: string;
	line: number;
}

export interface PublicPermissionFinding {
	file: string;
	line: number;
	factory: string;
	path: string | null;
}

export interface AccessGuardImportFinding {
	file: string;
	line: number;
	specifier: string;
}

export interface FactoryCounts {
	defineTenantQuery: number;
	defineTenantMutation: number;
	defineStreamRoute: number;
	definePublicRoute: number;
	defineWebhookRoute: number;
}

export interface RouteFactoryInspectionResult {
	file: string;
	rawHttpRoutes: RawHttpRouteFinding[];
	tenantTxSelfManaged: LineFinding[];
	publicInTenantFactories: PublicPermissionFinding[];
	withTenantCtxCalls: LineFinding[];
	accessGuardImports: AccessGuardImportFinding[];
	factoryCounts: FactoryCounts;
}

export interface DomainRouteFactoryBreakdown {
	domain: string;
	rawHttpRoutes: number;
	tenantTxSelfManaged: number;
	publicInTenantFactories: number;
	withTenantCtxCalls: number;
	accessGuardImports: number;
}

export interface RouteFactoriesTreeReport {
	scannedFiles: number;
	totals: {
		rawHttpRoutes: number;
		rawHttpRouteFiles: number;
		tenantTxSelfManaged: number;
		tenantTxSelfManagedFiles: number;
		publicInTenantFactories: number;
		publicInTenantFactoryFiles: number;
		withTenantCtxCalls: number;
		withTenantCtxFiles: number;
		accessGuardImports: number;
		accessGuardFiles: number;
		factories: FactoryCounts;
	};
	findings: {
		rawHttpRoutes: RawHttpRouteFinding[];
		tenantTxSelfManaged: LineFinding[];
		publicInTenantFactories: PublicPermissionFinding[];
		withTenantCtxCalls: LineFinding[];
		accessGuardImports: AccessGuardImportFinding[];
	};
	byDomain: DomainRouteFactoryBreakdown[];
}

export function inspectRouteFactorySource(
	filePath: string,
	sourceText: string,
): RouteFactoryInspectionResult;

export function scanRouteFactoriesTree(
	routesDir?: string,
	baseRoot?: string,
): RouteFactoriesTreeReport;
