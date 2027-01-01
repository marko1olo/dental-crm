import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	OnboardingV2AiPreviewBody,
	OnboardingV2CompleteBody,
	OnboardingV2MyProgressPatch,
} from "@dental/shared";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "../../../lib/query/clinicQueryKeys";
import { shouldRetryClinicQuery } from "../../../lib/queryClient";
import { getCachedActiveStaffUser } from "../../../services/offline/offlineStorage";
import { useAppStore } from "../../../store/appStore";
import {
	completeOnboardingV2,
	createTrainingSandboxV2,
	deleteTrainingSandboxV2,
	fetchOnboardingChecklistV2,
	fetchOnboardingMyProgressV2,
	lookupClinicByInnOrQueryV2,
	patchOnboardingMyProgressV2,
	previewOnboardingAiSetupV2,
} from "./onboardingV2Api";

export function onboardingQueryKeys(orgId: string, staffUserId = "anon") {
	return {
		all: ["clinic", orgId, "onboarding"] as const,
		checklist: ["clinic", orgId, "onboarding", "checklist"] as const,
		myProgress: ["clinic", orgId, "onboarding", "my-progress", staffUserId] as const,
	};
}

function useActiveOnboardingScope(): { readonly orgId: string; readonly staffUserId: string } {
	const storeOrgId = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? null,
	);
	const cachedStaff = getCachedActiveStaffUser();
	const staffUserId =
		cachedStaff && typeof cachedStaff === "object" && "id" in cachedStaff && typeof cachedStaff.id === "string" && cachedStaff.id.trim()
			? cachedStaff.id.trim()
			: "anon";
	return {
		orgId: resolveActiveClinicQueryOrgId(storeOrgId),
		staffUserId,
	};
}

export function useOnboardingChecklistQuery(enabled = true) {
	const { orgId } = useActiveOnboardingScope();
	const keys = onboardingQueryKeys(orgId);
	return useQuery({
		queryKey: keys.checklist,
		queryFn: ({ signal }) => fetchOnboardingChecklistV2(signal),
		enabled,
		staleTime: 60_000,
		retry: shouldRetryClinicQuery,
		retryOnMount: false,
	});
}

export function useOnboardingMyProgressQuery(enabled = true) {
	const { orgId, staffUserId } = useActiveOnboardingScope();
	const keys = onboardingQueryKeys(orgId, staffUserId);
	return useQuery({
		queryKey: keys.myProgress,
		queryFn: ({ signal }) => fetchOnboardingMyProgressV2(signal),
		enabled,
		staleTime: 60_000,
		retry: shouldRetryClinicQuery,
		retryOnMount: false,
	});
}

export function usePatchOnboardingProgressMutation() {
	const queryClient = useQueryClient();
	const { orgId, staffUserId } = useActiveOnboardingScope();
	const keys = onboardingQueryKeys(orgId, staffUserId);

	return useMutation({
		mutationFn: (patch: OnboardingV2MyProgressPatch) => patchOnboardingMyProgressV2(patch),
		onSuccess: (updated) => {
			queryClient.setQueryData(keys.myProgress, updated);
		},
	});
}

export function useOnboardingAiPreviewMutation() {
	return useMutation({
		mutationFn: (body: OnboardingV2AiPreviewBody) => previewOnboardingAiSetupV2(body),
	});
}

export function useCompleteOnboardingMutation() {
	const queryClient = useQueryClient();
	const { orgId } = useActiveOnboardingScope();
	const keys = onboardingQueryKeys(orgId);

	return useMutation({
		mutationFn: (body: OnboardingV2CompleteBody) => completeOnboardingV2(body),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: keys.all }),
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.bootstrap(orgId) }),
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.settings.all(orgId) }),
			]);
		},
	});
}

export function useTrainingSandboxMutations() {
	const queryClient = useQueryClient();
	const { orgId, staffUserId } = useActiveOnboardingScope();
	const keys = onboardingQueryKeys(orgId, staffUserId);

	const activateMutation = useMutation({
		mutationFn: () => createTrainingSandboxV2(),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: keys.myProgress }),
				queryClient.invalidateQueries({ queryKey: keys.checklist }),
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.patients.all(orgId) }),
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.schedule.all(orgId) }),
			]);
		},
	});

	const purgeMutation = useMutation({
		mutationFn: () => deleteTrainingSandboxV2(),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: keys.myProgress }),
				queryClient.invalidateQueries({ queryKey: keys.checklist }),
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.patients.all(orgId) }),
				queryClient.invalidateQueries({ queryKey: clinicQueryKeys.schedule.all(orgId) }),
			]);
		},
	});

	return { activateMutation, purgeMutation };
}

export function useClinicInnLookupMutation() {
	return useMutation({
		mutationFn: (params: { readonly inn?: string | undefined; readonly clinicName?: string | undefined }) =>
			lookupClinicByInnOrQueryV2(params),
	});
}
