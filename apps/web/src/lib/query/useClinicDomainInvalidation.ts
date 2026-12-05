import { useCallback, useContext } from "react";
import { QueryClientContext, type QueryClient } from "@tanstack/react-query";
import { denteQueryClient } from "../queryClient.js";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "./clinicQueryKeys.js";

export type ClinicInvalidationDomain =
	| "bootstrap"
	| "dashboard"
	| "patients"
	| "schedule"
	| "visit"
	| "billing"
	| "invoices"
	| "documents"
	| "imaging"
	| "treatmentPlans"
	| "staffSettings"
	| "catalogs";

export function useSafeClinicQueryClient(): QueryClient {
	return useContext(QueryClientContext) ?? denteQueryClient;
}

export async function invalidateClinicDomains(
	queryClient: QueryClient,
	domains: readonly ClinicInvalidationDomain[],
	orgId: string = resolveActiveClinicQueryOrgId(),
): Promise<void> {
	const keyMap: Record<ClinicInvalidationDomain, readonly unknown[]> = {
		bootstrap: clinicQueryKeys.bootstrap(orgId),
		dashboard: clinicQueryKeys.dashboard(orgId),
		patients: clinicQueryKeys.patients.all(orgId),
		schedule: clinicQueryKeys.schedule.all(orgId),
		visit: clinicQueryKeys.visit.all(orgId),
		billing: clinicQueryKeys.billing.all(orgId),
		invoices: clinicQueryKeys.invoices.all(orgId),
		documents: clinicQueryKeys.documents.all(orgId),
		imaging: clinicQueryKeys.imaging.all(orgId),
		treatmentPlans: clinicQueryKeys.treatmentPlans.all(orgId),
		staffSettings: clinicQueryKeys.staffSettings.all(orgId),
		catalogs: clinicQueryKeys.catalogs.all(orgId),
	};
	await Promise.all(
		domains.map((domain) =>
			queryClient.invalidateQueries({
				queryKey: keyMap[domain],
			}),
		),
	);
}

export function useClinicDomainInvalidation(orgId?: string) {
	const queryClient = useSafeClinicQueryClient();
	const effectiveOrgId = orgId ?? resolveActiveClinicQueryOrgId();

	return useCallback(
		(domains: readonly ClinicInvalidationDomain[]) =>
			invalidateClinicDomains(queryClient, domains, effectiveOrgId),
		[queryClient, effectiveOrgId],
	);
}
