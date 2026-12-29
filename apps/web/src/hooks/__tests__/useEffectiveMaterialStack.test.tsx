import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	resolveEffectiveMaterialStack,
} from "@dental/shared/settings";
import { CANONICAL_SURGICAL_OPERATION_NORMS } from "@dental/shared";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage.js";
import { clinicQueryKeys } from "../../lib/query/index.js";
import {
	EMPTY_EFFECTIVE_MATERIAL_STACK,
	MATERIAL_STACK_QUERY_SECTION,
	fetchClinicMaterialStackResolvedEntry,
	getPreferredImplantBrandFromStack,
	parseClinicMaterialStackEntry,
	readCachedMaterialStackMap,
	resolveEffectiveMaterialStackFromMap,
	useEffectiveMaterialStack,
} from "../useEffectiveMaterialStack.js";
import { CLINICAL_BUNDLES } from "../../components/treatment-plans/bundlesEngine/index.js";
import {
	StudioClinicalBundlesTab,
	enrichBundleWithMaterialStack,
	getBundleMaterialStackHint,
} from "../../components/treatment-plans/studioTabs/StudioClinicalBundlesTab.js";
import { VisitSurgeryPerioBar } from "../../components/visit/surgery/VisitSurgeryPerioBar.js";
import { VisitSurgeryProtocolTab } from "../../components/visit/surgery/VisitSurgeryProtocolTab.js";
import { VisitSurgerySinusGbrBar } from "../../components/visit/surgery/VisitSurgerySinusGbrBar.js";
import { VisitSurgeryExtractionBar } from "../../components/visit/surgery/VisitSurgeryExtractionBar.js";
import { ChairsideSurgeryHubModal } from "../../components/surgery/ChairsideSurgeryHubModal.js";
import { hasDisabledButtonAttr } from "../../tests/helpers/htmlButtonAssertions.js";

const ORIGINAL_FETCH = globalThis.fetch;
const ORG_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";
const BANNED_BRANDS_RE =
	/\b(?:straumann|nobel|osstem|dentium|e\.?max|filtek|estelite|bio-?oss|bio-?gide|vicryl|prolene|ultracaine|ubistesin|air\s*flow)\b/i;

const activeQueryClients: QueryClient[] = [];

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	resetInMemoryAuthTokens();
	while (activeQueryClients.length > 0) {
		activeQueryClients.pop()?.clear();
	}
});

function createTestQueryClient(): QueryClient {
	const client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, gcTime: 0 },
			mutations: { retry: false },
		},
	});
	activeQueryClients.push(client);
	return client;
}

function renderWithQuery(node: React.ReactElement, qc?: QueryClient): string {
	const client = qc ?? createTestQueryClient();
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client }, node),
	);
}

const CONFIGURED_STACK = resolveEffectiveMaterialStack({
	orgStack: {
		implants: { optimum: "Конусная система К1" },
		sutures: "Монофиламент 6-0",
		boneGraft: "Гранулят 0.5 см³",
		barrierMembrane: "Резорбируемая мембрана 20×30",
		composite: "Нанокомпозит светлый",
		adhesive: "Универсальный адгезив",
		anesthesia: "Артикаин 4%, 1:200 000",
		ceramicsLab: "Диоксид циркония",
		hygieneMethod: "Ультразвук и полировка",
	},
});

describe("useEffectiveMaterialStack & clinical UI wiring (Wave 2B)", () => {
	it("1. empty, missing, default, and corrupt entries resolve strictly to empty stack with zero brands", () => {
		assert.equal(EMPTY_EFFECTIVE_MATERIAL_STACK.hasAnyValue, false);
		assert.equal(getPreferredImplantBrandFromStack(EMPTY_EFFECTIVE_MATERIAL_STACK), "");

		for (const raw of [undefined, null, {}, { effectiveScope: "default", value: { sutures: "Шёлк" } }]) {
			const parsed = parseClinicMaterialStackEntry(raw);
			assert.equal(parsed.wasCorrupt, false);
			assert.equal(parsed.branchStack, null);
			assert.equal(parsed.orgStack, null);
		}

		const corrupt = parseClinicMaterialStackEntry({
			effectiveScope: "org",
			value: { unknownKey: "bad" },
		});
		assert.equal(corrupt.wasCorrupt, true);
		assert.equal(corrupt.orgStack, null);

		const emptyResolved = resolveEffectiveMaterialStackFromMap({
			[CLINIC_MATERIAL_STACK_SETTING_KEY]: { effectiveScope: "org", value: null },
		});
		assert.equal(emptyResolved.hasAnyValue, false);
		assert.equal(emptyResolved.sutures, null);
		assert.equal(emptyResolved.boneGraft, null);
		assert.equal(emptyResolved.barrierMembrane, null);
		assert.equal(emptyResolved.implants.optimum, null);
		assert.equal(BANNED_BRANDS_RE.test(JSON.stringify(emptyResolved)), false);
	});

	it("2. configured org/branch entries and doctorStyle follow strict precedence", () => {
		const orgResolved = resolveEffectiveMaterialStackFromMap({
			[CLINIC_MATERIAL_STACK_SETTING_KEY]: {
				effectiveScope: "org",
				value: {
					implants: { economy: "База Т1", optimum: "Конусная система К1" },
					sutures: "Монофиламент 4-0",
				},
			},
		});
		assert.equal(orgResolved.hasAnyValue, true);
		assert.equal(orgResolved.primarySource, "org");
		assert.equal(getPreferredImplantBrandFromStack(orgResolved), "Конусная система К1");
		assert.equal(orgResolved.sutures, "Монофиламент 4-0");

		const branchResolved = resolveEffectiveMaterialStackFromMap(
			{
				[CLINIC_MATERIAL_STACK_SETTING_KEY]: {
					effectiveScope: "branch",
					value: {
						implants: { optimum: "Филиальный титан" },
						sutures: "Монофиламент 5-0",
					},
				},
			},
			{ preferredImplantSystem: "Личный выбор врача" },
		);
		assert.equal(branchResolved.primarySource, "doctor");
		assert.equal(getPreferredImplantBrandFromStack(branchResolved), "Личный выбор врача");
		assert.equal(branchResolved.sutures, "Монофиламент 5-0");
		assert.equal(branchResolved.fieldSources.sutures, "branch");
	});

	it("3. readCachedMaterialStackMap isolates branches and falls back to full settings.resolved cache", () => {
		const qc = createTestQueryClient();
		qc.setQueryData(
			clinicQueryKeys.settings.resolved(ORG_ID, { branchId: BRANCH_A }),
			{
				[CLINIC_MATERIAL_STACK_SETTING_KEY]: {
					effectiveScope: "branch",
					value: { sutures: "Шов филиала А" },
				},
			},
		);

		const hitA = readCachedMaterialStackMap(qc, ORG_ID, BRANCH_A);
		assert.ok(hitA);
		assert.equal(resolveEffectiveMaterialStackFromMap(hitA).sutures, "Шов филиала А");

		const missB = readCachedMaterialStackMap(qc, ORG_ID, BRANCH_B);
		assert.equal(missB, undefined, "Branch A cache must never leak into Branch B");

		const missOrg = readCachedMaterialStackMap(qc, ORG_ID, null);
		assert.equal(missOrg, undefined, "Branch A cache must never leak into Org scope");

		qc.setQueryData(
			clinicQueryKeys.settings.resolved(ORG_ID),
			{
				resolved: {
					[CLINIC_MATERIAL_STACK_SETTING_KEY]: {
						effectiveScope: "org",
						value: { sutures: "Общий шов клиники" },
					},
				},
			},
		);
		const hitOrg = readCachedMaterialStackMap(qc, ORG_ID, null);
		assert.ok(hitOrg);
		assert.equal(resolveEffectiveMaterialStackFromMap(hitOrg).sutures, "Общий шов клиники");
	});

	it("4. clinicQueryKeys.settings.all(orgId) invalidates and refetches material stack (Zero-Refresh Sync)", async () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-test-jwt");
		let serverSutures: string | null = null;
		let fetchCount = 0;

		globalThis.fetch = (async (input) => {
			const url = String(input);
			assert.ok(url.includes("/api/settings/v2/resolved"));
			assert.ok(url.includes(encodeURIComponent(CLINIC_MATERIAL_STACK_SETTING_KEY)));
			fetchCount += 1;
			return new Response(
				JSON.stringify({
					ok: true,
					resolved: {
						[CLINIC_MATERIAL_STACK_SETTING_KEY]: {
							key: CLINIC_MATERIAL_STACK_SETTING_KEY,
							value: serverSutures ? { sutures: serverSutures } : {},
							effectiveScope: serverSutures ? "org" : "default",
							effectiveScopeId: null,
							valueVersion: fetchCount,
							updatedAt: null,
						},
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const qc = createTestQueryClient();
		const key = clinicQueryKeys.settings.resolved(ORG_ID, {
			section: MATERIAL_STACK_QUERY_SECTION,
		});

		const firstData = await qc.fetchQuery({
			queryKey: key,
			queryFn: ({ signal }) => fetchClinicMaterialStackResolvedEntry({ signal }),
		});
		assert.equal(resolveEffectiveMaterialStackFromMap(firstData).hasAnyValue, false);

		// Simulate save in ClinicMaterialStackCard / ClinicLaunchWizard followed by invalidation
		serverSutures = "Монофиламент 4-0";
		await qc.invalidateQueries({ queryKey: clinicQueryKeys.settings.all(ORG_ID) });
		assert.equal(qc.getQueryState(key)?.isInvalidated, true);

		const secondData = await qc.fetchQuery({
			queryKey: key,
			queryFn: ({ signal }) => fetchClinicMaterialStackResolvedEntry({ signal }),
		});
		assert.equal(resolveEffectiveMaterialStackFromMap(secondData).sutures, "Монофиламент 4-0");
		assert.equal(fetchCount, 2);

		let capturedHookResult: ReturnType<typeof useEffectiveMaterialStack> | null = null;
		function HookProbe() {
			capturedHookResult = useEffectiveMaterialStack({ organizationId: ORG_ID });
			return null;
		}
		renderWithQuery(React.createElement(HookProbe), qc);
		assert.ok(capturedHookResult);
		assert.equal(capturedHookResult.stack.sutures, "Монофиламент 4-0");
		assert.equal(capturedHookResult.hasAnyValue, true);
	});

	it("5. StudioClinicalBundlesTab shows zero stack noise when empty and enriches copies when configured", () => {
		const emptyHtml = renderWithQuery(
			React.createElement(StudioClinicalBundlesTab, {
				onAddBundleToStages: () => {},
				materialStack: EMPTY_EFFECTIVE_MATERIAL_STACK,
			}),
		);
		assert.equal(emptyHtml.includes("bundle-material-stack-"), false);
		assert.equal(emptyHtml.includes("Материалы клиники:"), false);
		assert.equal(hasDisabledButtonAttr(emptyHtml), false);

		const configuredHtml = renderWithQuery(
			React.createElement(StudioClinicalBundlesTab, {
				onAddBundleToStages: () => {},
				materialStack: CONFIGURED_STACK,
			}),
		);
		assert.ok(configuredHtml.includes("Материалы клиники:"));
		assert.ok(configuredHtml.includes("Нанокомпозит светлый"));
		assert.equal(BANNED_BRANDS_RE.test(configuredHtml), false);
		assert.equal(hasDisabledButtonAttr(configuredHtml), false);

		const implantBundle = CLINICAL_BUNDLES.find((b) => b.id === "implant_turnkey");
		assert.ok(implantBundle, "implant_turnkey bundle must exist in CLINICAL_BUNDLES");
		assert.equal(getBundleMaterialStackHint(implantBundle, EMPTY_EFFECTIVE_MATERIAL_STACK), null);
		const origMaterials = implantBundle.items.map((it) => it.materials);
		const enriched = enrichBundleWithMaterialStack(implantBundle, CONFIGURED_STACK);
		assert.equal(
			enriched.items.some((it) => it.materials.includes("Конусная система К1") || it.materials.includes("Монофиламент 6-0")),
			true,
		);
		assert.deepEqual(
			implantBundle.items.map((it) => it.materials),
			origMaterials,
			"CLINICAL_BUNDLES must never be mutated in place",
		);
	});

	it("6. VisitSurgeryPerioBar, VisitSurgeryProtocolTab, SinusGbr, Extraction, and SurgeryHub respect empty vs configured stack", () => {
		const ctgNorm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_mucogingival_ctg");
		assert.ok(ctgNorm);

		const perioEmpty = renderWithQuery(
			React.createElement(VisitSurgeryPerioBar, {
				effectiveTooth: 13,
				norm: ctgNorm,
				onApplyProtocolText: () => {},
				materialStack: EMPTY_EFFECTIVE_MATERIAL_STACK,
			}),
		);
		assert.equal(perioEmpty.includes('aria-pressed="true"'), false, "Perio bar must not preselect Prolene 6-0 on empty stack");
		assert.equal(perioEmpty.includes("btn-suture-clinic-default"), false);
		assert.equal(hasDisabledButtonAttr(perioEmpty), false);

		const perioConfigured = renderWithQuery(
			React.createElement(VisitSurgeryPerioBar, {
				effectiveTooth: 13,
				norm: ctgNorm,
				onApplyProtocolText: () => {},
				materialStack: CONFIGURED_STACK,
			}),
		);
		assert.ok(perioConfigured.includes('data-testid="btn-suture-clinic-default"'));
		assert.ok(perioConfigured.includes("Монофиламент 6-0"));
		assert.ok(perioConfigured.includes('aria-pressed="true"'));

		const protocolEmpty = renderWithQuery(
			React.createElement(VisitSurgeryProtocolTab, {
				activeTooth: null,
				materialStack: EMPTY_EFFECTIVE_MATERIAL_STACK,
			}),
		);
		assert.equal(protocolEmpty.includes("ФДМ · Prolene 4-0"), false);
		assert.equal(protocolEmpty.includes("Заглушка · Vicryl"), false);
		assert.equal(protocolEmpty.includes("btn-implant-system-clinic-default"), false);
		assert.equal(hasDisabledButtonAttr(protocolEmpty), false);

		const protocolConfigured = renderWithQuery(
			React.createElement(VisitSurgeryProtocolTab, {
				activeTooth: 36,
				materialStack: CONFIGURED_STACK,
			}),
		);
		assert.ok(protocolConfigured.includes('data-testid="btn-implant-system-clinic-default"'));
		assert.ok(protocolConfigured.includes("Конусная система К1"));
		assert.ok(protocolConfigured.includes('data-testid="btn-suture-clinic-default"'));
		assert.ok(protocolConfigured.includes("ФДМ · Монофиламент 6-0"));
		assert.ok(protocolConfigured.includes("Заглушка · Монофиламент 6-0"));
		assert.equal(hasDisabledButtonAttr(protocolConfigured), false);

		const sinusEmpty = renderWithQuery(
			React.createElement(VisitSurgerySinusGbrBar, {
				effectiveTooth: 16,
				onApplyProtocolText: () => {},
				materialStack: EMPTY_EFFECTIVE_MATERIAL_STACK,
			}),
		);
		assert.equal(sinusEmpty.includes('aria-pressed="true"'), false, "Sinus bar must not preselect Bio-Oss/Bio-Gide on empty stack");

		const sinusConfigured = renderWithQuery(
			React.createElement(VisitSurgerySinusGbrBar, {
				effectiveTooth: 16,
				onApplyProtocolText: () => {},
				materialStack: CONFIGURED_STACK,
			}),
		);
		assert.ok(sinusConfigured.includes('data-testid="btn-graft-clinic-default"'));
		assert.ok(sinusConfigured.includes('data-testid="btn-membrane-clinic-default"'));
		assert.ok(sinusConfigured.includes("Гранулят 0.5 см³"));
		assert.ok(sinusConfigured.includes("Резорбируемая мембрана 20×30"));

		const extractionEmpty = renderWithQuery(
			React.createElement(VisitSurgeryExtractionBar, {
				effectiveTooth: 38,
				onApplyProtocolText: () => {},
				materialStack: EMPTY_EFFECTIVE_MATERIAL_STACK,
			}),
		);
		assert.equal(extractionEmpty.includes('aria-pressed="true"'), false, "Extraction bar must not preselect Викрил 4-0 on empty stack");

		const extractionConfigured = renderWithQuery(
			React.createElement(VisitSurgeryExtractionBar, {
				effectiveTooth: 38,
				onApplyProtocolText: () => {},
				materialStack: CONFIGURED_STACK,
			}),
		);
		assert.ok(extractionConfigured.includes('data-testid="btn-suture-clinic-default"'));
		assert.ok(extractionConfigured.includes("Монофиламент 6-0"));

		const hubEmpty = renderWithQuery(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: () => {},
				initialScenario: "implant",
				materialStack: EMPTY_EFFECTIVE_MATERIAL_STACK,
			}),
		);
		assert.ok(hubEmpty.includes("Система не выбрана"));
		assert.ok(hubEmpty.includes("Шовный материал не выбран"));
		assert.equal(hubEmpty.includes('data-testid="brand-clinic-default"'), false);

		const hubConfigured = renderWithQuery(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: () => {},
				initialScenario: "implant",
				materialStack: CONFIGURED_STACK,
			}),
		);
		assert.ok(hubConfigured.includes('data-testid="brand-clinic-default"'));
		assert.ok(hubConfigured.includes("Конусная система К1"));
		assert.ok(hubConfigured.includes("Монофиламент 6-0"));
		assert.equal(hasDisabledButtonAttr(hubConfigured), false);
	});

	it("7. clearing a saved stack field and switching branches propagate instantaneously without stale cache leak", async () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-test-jwt");
		let branchASutures: string | null = "Монофиламент 4-0";
		let branchAGraft: string | null = "Гранулят 0.5 см³";
		const branchBSutures: string | null = "Шов филиала Б";

		globalThis.fetch = (async (input) => {
			const url = String(input);
			const parsedUrl = new URL(url, "http://127.0.0.1");
			const branch = parsedUrl.searchParams.get("branchId");
			const value =
				branch === BRANCH_B
					? { sutures: branchBSutures }
					: {
							...(branchASutures ? { sutures: branchASutures } : {}),
							...(branchAGraft ? { boneGraft: branchAGraft } : {}),
						};
			const hasVal = Object.keys(value).length > 0;
			return new Response(
				JSON.stringify({
					ok: true,
					resolved: {
						[CLINIC_MATERIAL_STACK_SETTING_KEY]: {
							key: CLINIC_MATERIAL_STACK_SETTING_KEY,
							value,
							effectiveScope: hasVal ? "branch" : "default",
							effectiveScopeId: branch,
							valueVersion: 1,
							updatedAt: null,
						},
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const qc = createTestQueryClient();
		const keyA = clinicQueryKeys.settings.resolved(ORG_ID, {
			branchId: BRANCH_A,
			section: MATERIAL_STACK_QUERY_SECTION,
		});
		const keyB = clinicQueryKeys.settings.resolved(ORG_ID, {
			branchId: BRANCH_B,
			section: MATERIAL_STACK_QUERY_SECTION,
		});

		await qc.fetchQuery({
			queryKey: keyA,
			queryFn: ({ signal }) => fetchClinicMaterialStackResolvedEntry({ branchId: BRANCH_A, signal }),
		});
		await qc.fetchQuery({
			queryKey: keyB,
			queryFn: ({ signal }) => fetchClinicMaterialStackResolvedEntry({ branchId: BRANCH_B, signal }),
		});

		// Verify Branch A and Branch B stay strictly isolated
		let stackA: ReturnType<typeof useEffectiveMaterialStack> | null = null;
		let stackB: ReturnType<typeof useEffectiveMaterialStack> | null = null;
		function ProbeBranch({ id, out }: { id: string; out: (v: ReturnType<typeof useEffectiveMaterialStack>) => void }) {
			out(useEffectiveMaterialStack({ organizationId: ORG_ID, branchId: id }));
			return null;
		}
		renderWithQuery(React.createElement(ProbeBranch, { id: BRANCH_A, out: (v) => { stackA = v; } }), qc);
		renderWithQuery(React.createElement(ProbeBranch, { id: BRANCH_B, out: (v) => { stackB = v; } }), qc);
		const initialStackA: ReturnType<typeof useEffectiveMaterialStack> | null = stackA;
		const initialStackB: ReturnType<typeof useEffectiveMaterialStack> | null = stackB;
		assert.ok(initialStackA);
		assert.ok(initialStackB);
		assert.equal(initialStackA.stack.sutures, "Монофиламент 4-0");
		assert.equal(initialStackA.stack.boneGraft, "Гранулят 0.5 см³");
		assert.equal(initialStackB.stack.sutures, "Шов филиала Б");
		assert.equal(initialStackB.stack.boneGraft, null);

		// Simulate clearing boneGraft and sutures in Branch A followed by invalidation
		branchAGraft = null;
		branchASutures = null;
		await qc.invalidateQueries({ queryKey: clinicQueryKeys.settings.all(ORG_ID) });
		await qc.fetchQuery({
			queryKey: keyA,
			queryFn: ({ signal }) => fetchClinicMaterialStackResolvedEntry({ branchId: BRANCH_A, signal }),
		});

		renderWithQuery(React.createElement(ProbeBranch, { id: BRANCH_A, out: (v) => { stackA = v; } }), qc);
		const clearedStackA: ReturnType<typeof useEffectiveMaterialStack> | null = stackA;
		assert.ok(clearedStackA);
		assert.equal(clearedStackA.stack.sutures, null, "Cleared suture must disappear immediately");
		assert.equal(clearedStackA.stack.boneGraft, null, "Cleared boneGraft must disappear immediately");
		assert.equal(clearedStackA.hasAnyValue, false);

		const clearedBundlesHtml = renderWithQuery(
			React.createElement(StudioClinicalBundlesTab, {
				onAddBundleToStages: () => {},
				materialStack: clearedStackA.stack,
			}),
		);
		assert.ok(clearedBundlesHtml.includes('data-testid="bundles-open-material-stack-settings-btn"'));
		assert.equal(clearedBundlesHtml.includes("Гранулят 0.5 см³"), false);
		assert.equal(clearedBundlesHtml.includes("Монофиламент 4-0"), false);

		const ctgNorm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_mucogingival_ctg");
		assert.ok(ctgNorm);
		const clearedPerioHtml = renderWithQuery(
			React.createElement(VisitSurgeryPerioBar, {
				effectiveTooth: 13,
				norm: ctgNorm,
				onApplyProtocolText: () => {},
				materialStack: clearedStackA.stack,
			}),
		);
		assert.equal(clearedPerioHtml.includes("btn-suture-clinic-default"), false);
		assert.equal(clearedPerioHtml.includes("Монофиламент 4-0"), false);
	});
});
