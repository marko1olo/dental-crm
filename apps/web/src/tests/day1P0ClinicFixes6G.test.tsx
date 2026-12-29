import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClinicalRuleEvaluation, Dashboard } from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClinicalRulePanel } from "../ClinicalRulePanel.js";
import { resolveNotificationBellWsUrl } from "../components/notifications/NotificationBell.js";
import { SomaticQuickNormBar } from "../components/visit/anamnesisTab/SomaticQuickNormBar.js";
import {
	getAnamnesisStorageKey,
	loadAnamnesisDraft,
	type AnamnesisDraftPayload,
} from "../components/visit/anamnesisTab/anamnesisDraftStorage.js";
import {
	hasNonNormSomaticText,
	isAnamnesisDraftEmpty,
	shouldPersistAnamnesisAutosave,
	syncAnamnesisPayloadWithPatient,
	useAnamnesisAutosave,
} from "../components/visit/anamnesisTab/useAnamnesisAutosave.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { networkBranchesResponseSchema } from "../features/network-hq/networkHqSchemas.js";
import { BranchesCrudCard } from "../features/settings-onboarding/sections/clinic/BranchesCrudCard.js";
import { useDashboardLoaderLogic } from "../hooks/domains/useDashboardLoaderLogic.js";
import { DEMO_SHOWCASE_ORG_ID, isDemoTenant, setRuntimeDemoMode } from "../lib/demoMode.js";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import {
	globalCircuitBreaker,
	isOptionalSubsystemUrl,
	resilientFetch,
} from "../lib/resilience/apiClientResilience.js";
import { clearInMemoryStorageCache } from "../lib/safeLocalStorage.js";
import {
	cacheActiveStaffUser,
	clearOfflineClinicCaches,
	createOfflineFallbackDashboard,
	isDemoIdString,
} from "../services/offline/offlineStorage.js";
import { DENTE_CACHED_CLINIC_PROFILE_KEY } from "../services/offline/storage/constants.js";
import { safeLocalStorageSetJson } from "../services/offline/storage/idbLocalStorageFallback.js";
import { createTestAppContext, createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures.js";

// Lightweight React 19 hook dispatcher for exercising real useEffect deps & cleanup in Node tests.
interface HookSlot {
	state?: unknown;
	memo?: { value: unknown; deps: readonly unknown[] | undefined };
	ref?: { current: unknown };
	effect?: {
		create: () => void | (() => void);
		deps: readonly unknown[] | undefined;
		cleanup?: void | (() => void);
		dirty: boolean;
	};
}

function depsChanged(
	prev: readonly unknown[] | undefined,
	next: readonly unknown[] | undefined,
): boolean {
	if (prev === undefined || next === undefined) return true;
	if (prev.length !== next.length) return true;
	for (let i = 0; i < prev.length; i += 1) {
		if (!Object.is(prev[i], next[i])) return true;
	}
	return false;
}

function createHookRunner<P, R>(
	renderFn: (props: P) => R,
	contextValue?: unknown,
) {
	const slots: HookSlot[] = [];
	let currentIndex = 0;
	let lastResult!: R;
	let lastProps!: P;
	let rerenderQueued = false;

	const internals = Reflect.get(
		React,
		"__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
	) as { H: unknown };

	const nextSlot = (): HookSlot => {
		const idx = currentIndex;
		currentIndex += 1;
		let slot = slots[idx];
		if (!slot) {
			slot = {};
			slots[idx] = slot;
		}
		return slot;
	};

	const dispatcher = {
		useState: (initial: unknown) => {
			const slot = nextSlot();
			if (!("state" in slot)) {
				slot.state = typeof initial === "function" ? (initial as () => unknown)() : initial;
			}
			const setState = (next: unknown) => {
				const resolved =
					typeof next === "function"
						? (next as (prev: unknown) => unknown)(slot.state)
						: next;
				if (!Object.is(slot.state, resolved)) {
					slot.state = resolved;
					rerenderQueued = true;
				}
			};
			return [slot.state, setState];
		},
		useRef: (initial: unknown) => {
			const slot = nextSlot();
			if (!slot.ref) {
				slot.ref = { current: initial };
			}
			return slot.ref;
		},
		useMemo: (factory: () => unknown, deps: readonly unknown[] | undefined) => {
			const slot = nextSlot();
			if (!slot.memo || depsChanged(slot.memo.deps, deps)) {
				slot.memo = { value: factory(), deps };
			}
			return slot.memo.value;
		},
		useCallback: (fn: unknown, deps: readonly unknown[] | undefined) => {
			const slot = nextSlot();
			if (!slot.memo || depsChanged(slot.memo.deps, deps)) {
				slot.memo = { value: fn, deps };
			}
			return slot.memo.value;
		},
		useEffect: (create: () => void | (() => void), deps: readonly unknown[] | undefined) => {
			const slot = nextSlot();
			if (!slot.effect) {
				slot.effect = { create, deps, dirty: true };
			} else if (depsChanged(slot.effect.deps, deps)) {
				slot.effect.create = create;
				slot.effect.deps = deps;
				slot.effect.dirty = true;
			}
		},
		useContext: (ctx: React.Context<unknown>) =>
			contextValue !== undefined
				? contextValue
				: Reflect.get(ctx, "_currentValue"),
	};

	const renderOnce = (props: P): R => {
		lastProps = props;
		const prevH = internals.H;
		internals.H = dispatcher;
		try {
			currentIndex = 0;
			rerenderQueued = false;
			lastResult = renderFn(props);
		} finally {
			internals.H = prevH;
		}
		for (const slot of slots) {
			if (slot.effect && slot.effect.dirty) {
				slot.effect.dirty = false;
				if (typeof slot.effect.cleanup === "function") {
					slot.effect.cleanup();
				}
				slot.effect.cleanup = slot.effect.create();
			}
		}
		return lastResult;
	};

	const render = (props: P): R => {
		let result = renderOnce(props);
		let guard = 0;
		while (rerenderQueued && guard < 10) {
			guard += 1;
			result = renderOnce(lastProps);
		}
		return result;
	};

	const flush = (): R => render(lastProps);

	const unmount = (): void => {
		for (const slot of slots) {
			if (slot.effect && typeof slot.effect.cleanup === "function") {
				slot.effect.cleanup();
				slot.effect.cleanup = undefined;
			}
		}
	};

	return { render, flush, unmount, getResult: () => lastResult };
}

function findElement(
	node: unknown,
	predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
	if (!node || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const child of node) {
			const found = findElement(child, predicate);
			if (found) return found;
		}
		return null;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		if (predicate(node)) return node;
		return findElement(node.props.children, predicate);
	}
	return null;
}

function extractText(node: unknown): string {
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (!node || typeof node !== "object") return "";
	if (Array.isArray(node)) return node.map(extractText).join(" ");
	if (React.isValidElement<Record<string, unknown>>(node)) {
		return extractText(node.props.children);
	}
	return "";
}

const EMPTY_ANAMNESIS_PAYLOAD: AnamnesisDraftPayload = {
	selectedAllergies: {},
	selectedRisks: [],
	anticoagulantName: "",
	bisphosphonateName: "",
	pregnancyTrimester: "trimester_2",
	selectedHistory: [],
	selectedComplaints: [],
	customNotes: "",
};

describe("Day-1 P0 Fixes: ClinicalRulePanel, AnamnesisAutosave, IDB Auth, 503 Burst, WS & Branches SSOT", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
		clearInMemoryStorageCache();
		clearOfflineClinicCaches();
		globalCircuitBreaker.reset();
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
		clearInMemoryStorageCache();
		clearOfflineClinicCaches();
		globalCircuitBreaker.reset();
	});

	it("1. ClinicalRulePanel resets live evaluations on patientId switch (A -> B) and aborts stale in-flight requests", async () => {
		const orgUuid = "11111111-1111-7111-8111-111111111111";
		const patAUuid = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
		const patBUuid = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
		const patientAEval: ClinicalRuleEvaluation = {
			id: "eval-a-1",
			ruleId: "rule-a-1",
			organizationId: orgUuid,
			patientId: patAUuid,
			scenarioId: null,
			title: "Секретное правило пациента А",
			message: "Требуется КЛКТ для пациента А",
			patientMessage: "Нужен снимок",
			severity: "warning",
			action: "show_warning",
			ownerRole: "doctor",
			resolved: false,
			missingRequiredServiceIds: [],
			missingCompletedServiceIds: [],
			blockedServiceIds: [],
			triggeredByServiceIds: ["srv-1"],
		};
		const dashboard = createTestDashboard({
			treatmentPlanItems: [
				{
					id: "plan-a-1",
					organizationId: orgUuid,
					patientId: patAUuid,
					serviceId: "srv-1",
					title: "Имплантация",
					quantity: 1,
					unitPriceRub: 35000,
					discountPercent: 0,
					status: "planned",
					toothNumber: null,
					scenarioId: null,
					notes: null,
					sortOrder: 0,
					createdAt: "2026-12-29T10:00:00.000Z",
					updatedAt: "2026-12-29T10:00:00.000Z",
				},
			],
		});
		const appCtx = createTestAppContext({ dashboard });
		const origContextCurrent = Reflect.get(
			React.createContext(null),
			"_currentValue",
		);
		void origContextCurrent;

		const prevFetch = globalThis.fetch;
		const seenSignals: AbortSignal[] = [];
		let resolveDeferred: ((r: Response) => void) | null = null;
		let fetchMode: "immediate" | "deferred" = "immediate";

		globalThis.fetch = async (_input, init) => {
			if (init?.signal) seenSignals.push(init.signal);
			if (fetchMode === "deferred") {
				return await new Promise<Response>((resolve) => {
					resolveDeferred = resolve;
				});
			}
			return new Response(
				JSON.stringify({
					evaluations: [patientAEval],
					summary: {
						activeRules: 1,
						evaluatedRules: 1,
						unresolved: 1,
						blockers: 0,
						warnings: 1,
						requiredServices: 0,
						coveredRules: 0,
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const runner = createHookRunner((props: { patientId: string }) =>
			ClinicalRulePanel({
				actionLabels: {
					add_required_service: "Добавить услугу",
					block_service: "Блокировка",
					show_warning: "Предупреждение",
					schedule_followup: "Записать контроль",
				},
				context: "finance",
				evaluations: [],
				patientId: props.patientId,
				serviceTitle: (id) => id,
				severityLabels: { info: "Инфо", warning: "Важно", blocker: "Критично" },
				staffRoleLabels: {
					owner: "Владелец",
					admin: "Админ",
					system_admin: "Сисадмин",
					head_doctor: "Главврач",
					manager: "Управляющий",
					accountant: "Бухгалтер",
					senior_admin: "Ст. админ",
					administrator: "Администратор",
					registrar: "Регистратор",
					doctor: "Врач",
					senior_nurse: "Ст. медсестра",
					assistant: "Ассистент",
					curator: "Куратор",
					call_center_operator: "Оператор",
					marketer: "Маркетолог",
					dental_technician: "Техник",
				},
				summary: {
					activeRules: 0,
					evaluatedRules: 0,
					unresolved: 0,
					blockers: 0,
					warnings: 0,
					requiredServices: 0,
					coveredRules: 0,
				},
			}),
			appCtx,
		);

		try {
			// Render for pat-A and trigger live evaluate
			const treeA1 = runner.render({ patientId: patAUuid });
			const recalcBtnA = findElement(
				treeA1,
				(el) => typeof el.props.onClick === "function" && extractText(el).includes("Пересчитать по плану"),
			);
			assert.ok(recalcBtnA, "Recalculate button must be rendered for pat-A");
			(recalcBtnA.props.onClick as () => void)();
			await new Promise((r) => setTimeout(r, 25));

			const treeA2 = runner.flush();
			assert.ok(
				extractText(treeA2).includes("Секретное правило пациента А"),
				"pat-A live evaluation must be displayed after evaluate",
			);

			// Switch mounted component from pat-A -> pat-B: stale rule MUST disappear immediately!
			const treeB = runner.render({ patientId: patBUuid });
			assert.equal(
				extractText(treeB).includes("Секретное правило пациента А"),
				false,
				"Switching patientId A -> B MUST clear pat-A live evaluations",
			);

			// Switch back to pat-A, fire deferred evaluate, switch to pat-B before resolve -> must abort & ignore late response
			fetchMode = "deferred";
			const treeA3 = runner.render({ patientId: patAUuid });
			const btnA3 = findElement(
				treeA3,
				(el) => typeof el.props.onClick === "function" && extractText(el).includes("Пересчитать по плану"),
			);
			assert.ok(btnA3);
			(btnA3.props.onClick as () => void)();
			await new Promise((r) => setTimeout(r, 10));
			const deferredSignal = seenSignals[seenSignals.length - 1];
			assert.ok(deferredSignal);
			assert.equal(deferredSignal.aborted, false);

			runner.render({ patientId: patBUuid });
			assert.equal(deferredSignal.aborted, true, "Switching patientId must abort in-flight request");

			resolveDeferred?.(
				new Response(
					JSON.stringify({ evaluations: [patientAEval] }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
			await new Promise((r) => setTimeout(r, 25));
			const treeBAfterLate = runner.flush();
			assert.equal(
				extractText(treeBAfterLate).includes("Секретное правило пациента А"),
				false,
				"Late response for pat-A must NEVER bleed onto pat-B",
			);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
		}
	});

	it("2a. useAnamnesisAutosave does NOT overwrite PG18 somaticNotes with empty draft after 300ms or unmount", async () => {
		const storageKey = getAnamnesisStorageKey("pat-somatic-1");
		const patient = {
			id: "pat-somatic-1",
			allergies: "",
			somaticNotes: "Сахарный диабет 2 типа",
			concomitantDiseases: "",
		};
		const noteCalls: Array<[string, string]> = [];
		const appLogic = {
			activePatient: patient,
			dashboard: { patients: [patient] },
			updateVisitNoteField: (field: string, value: string) => {
				noteCalls.push([field, value]);
			},
		};

		const runner = createHookRunner(
			(props: { payload: AnamnesisDraftPayload; isDirty: boolean }) =>
				useAnamnesisAutosave(storageKey, props.payload, appLogic, {
					isDirty: props.isDirty,
				}),
		);

		try {
			runner.render({ payload: EMPTY_ANAMNESIS_PAYLOAD, isDirty: false });
			await new Promise((r) => setTimeout(r, 380));
			runner.unmount();

			assert.equal(loadAnamnesisDraft(storageKey), null, "Untouched mount must NOT write empty draft to localStorage");
			assert.equal(patient.somaticNotes, "Сахарный диабет 2 типа", "PG18 somaticNotes must NOT be overwritten");
			assert.equal(noteCalls.length, 0, "Untouched mount must NOT call updateVisitNoteField");
		} finally {
			runner.unmount();
		}
	});

	it("2b. useAnamnesisAutosave persists explicit user edits and preserves unparsed somaticNotes without dangling 'Норма.'", async () => {
		assert.equal(isAnamnesisDraftEmpty(EMPTY_ANAMNESIS_PAYLOAD), true);
		assert.equal(shouldPersistAnamnesisAutosave({ payload: EMPTY_ANAMNESIS_PAYLOAD, isDirty: false }), false);
		assert.equal(shouldPersistAnamnesisAutosave({ payload: EMPTY_ANAMNESIS_PAYLOAD, isDirty: undefined }), false);
		assert.equal(hasNonNormSomaticText("Соматически здоров. Норма."), false);
		assert.equal(hasNonNormSomaticText("Бронхиальная астма"), true);

		// Complaint-only edit with unparsed server somaticNotes -> must preserve somaticNotes cleanly
		const patientAsthma = {
			id: "pat-asthma-1",
			allergies: "",
			somaticNotes: "Бронхиальная астма",
		};
		const noteCalls: Array<[string, string]> = [];
		syncAnamnesisPayloadWithPatient(
			{
				...EMPTY_ANAMNESIS_PAYLOAD,
				selectedComplaints: ["Острая боль при накусывании"],
			},
			{
				activePatient: patientAsthma,
				dashboard: { patients: [patientAsthma] },
				updateVisitNoteField: (field, value) => noteCalls.push([field, value]),
			},
			{ allowClearSomatic: false },
		);
		assert.equal(patientAsthma.somaticNotes, "Бронхиальная астма");
		const anamnesisUpdate = noteCalls.find(([f]) => f === "anamnesis")?.[1] ?? "";
		assert.ok(anamnesisUpdate.includes("Бронхиальная астма"));
		assert.equal(anamnesisUpdate.includes("Соматически здоров"), false);
		assert.equal(anamnesisUpdate.includes("Норма."), false, "Must NOT leave dangling 'Норма.'");

		// Explicit somatic clear (doctor added and removed risk) clears cleanly
		const patientTempRisk = {
			id: "pat-temp-risk",
			allergies: "",
			somaticNotes: "Сахарный диабет.",
		};
		syncAnamnesisPayloadWithPatient(
			EMPTY_ANAMNESIS_PAYLOAD,
			{ activePatient: patientTempRisk, dashboard: { patients: [patientTempRisk] } },
			{ allowClearSomatic: true },
		);
		assert.equal(patientTempRisk.somaticNotes, "Соматически здоров. Норма.");

		// Explicit user input saves draft after 300ms
		const storageKey = getAnamnesisStorageKey("pat-save-1");
		const patSave = { id: "pat-save-1", allergies: "", somaticNotes: "" };
		const runner = createHookRunner((p: AnamnesisDraftPayload) =>
			useAnamnesisAutosave(
				storageKey,
				p,
				{ activePatient: patSave, dashboard: { patients: [patSave] } },
				{ isDirty: true },
			),
		);
		try {
			runner.render({
				...EMPTY_ANAMNESIS_PAYLOAD,
				selectedRisks: ["Сахарный диабет"],
			});
			await new Promise((r) => setTimeout(r, 380));
			const saved = loadAnamnesisDraft(storageKey);
			assert.ok(saved);
			assert.deepEqual(saved.selectedRisks, ["Сахарный диабет"]);
			assert.match(patSave.somaticNotes, /Сахарный диабет/);
		} finally {
			runner.unmount();
		}
	});

	it("2c. SomaticQuickNormBar title does not lie when patient has saved allergies or somatic features", () => {
		const htmlWithServerSomatic = renderToStaticMarkup(
			createElement(SomaticQuickNormBar, {
				activePat: { fullName: "Тестовый Пациент", somaticNotes: "Гипертоническая болезнь" },
				totalCriticalAlerts: false,
				selectedRisks: [],
				selectedAllergies: {},
				selectedAllergyCount: 0,
				onApplyPhysiologicalNorm: () => {},
				onApplyToDiary: () => {},
			}),
		);
		assert.equal(htmlWithServerSomatic.includes("аллергоанамнез не отягощ"), false);
		assert.ok(htmlWithServerSomatic.includes("особенности останутся"));

		const htmlClean = renderToStaticMarkup(
			createElement(SomaticQuickNormBar, {
				activePat: { fullName: "Здоровый Пациент", somaticNotes: "" },
				totalCriticalAlerts: false,
				selectedRisks: [],
				selectedAllergies: {},
				selectedAllergyCount: 0,
				onApplyPhysiologicalNorm: () => {},
				onApplyToDiary: () => {},
			}),
		);
		assert.ok(htmlClean.includes("аллергоанамнез не отягощён"));
	});

	it("3. idbClinicDashboard & useDashboardLoaderLogic fail closed on roles, permissions, demo IDs, fitScore & readyToSign", async () => {
		// Demo ID detection (SSOT)
		for (const demoId of [
			DEMO_SHOWCASE_ORG_ID,
			"demo-org-99",
			"demo_clinic_spb",
			"01a00000-0000-0003-000000000001",
			"01a00000-0000-0000-0000-000000000001",
		]) {
			assert.equal(isDemoIdString(demoId), true, `Expected demo ID to be rejected: ${demoId}`);
		}
		assert.equal(isDemoTenant("01a00000-0000-0003-000000000005"), true);
		assert.equal(isDemoIdString("01a297f8-ac17-7826-96dc-71b431305028"), false);
		assert.equal(isDemoIdString("01a00000-0000-7000-8000-00000000aa11"), false);

		// Demo prefix rejected as real org
		const demoStaffPrefixFallback = createOfflineFallbackDashboard({
			organizationId: "01a00000-0000-0003-000000000001",
			clinicName: "Подделка",
		});
		assert.equal(demoStaffPrefixFallback.clinicSettings.profile.organizationId, "");
		assert.equal(demoStaffPrefixFallback.clinicSettings.staff.length, 0);

		const realOrgId = "99990000-0000-7000-8000-000000000077";

		// Non-clinical role with omitted flags: NOT promoted to doctor, canSignMedicalRecords === false
		for (const role of ["administrator", "admin", "registrar", "accountant", "curator"] as const) {
			const dash = createOfflineFallbackDashboard(
				{ organizationId: realOrgId, clinicName: "Клиника Восток" },
				{ activeStaffUser: { id: "real-u-1", fullName: "Тест", role } },
			);
			const member = dash.clinicSettings.staff[0];
			assert.ok(member);
			assert.equal(member.role, role);
			assert.notEqual(member.role, "doctor");
			assert.equal(member.canSignMedicalRecords, false, `Role ${role} must NEVER receive canSignMedicalRecords: true by default`);
			assert.equal(dash.shiftIntelligence.modeFit.fitScore, 0, "Offline fallback fitScore must NOT fake 100");
			assert.equal(dash.visitCloseChecklist.readyToSign, false, "Offline fallback readyToSign must NOT fake true");
			assert.equal(dash.visitCloseChecklist.score, 0, "Offline fallback checklist score must NOT fake 100");
		}

		// Invalid role string: must NOT become "doctor"
		const invalidRolePayload = {
			id: "real-u-bad",
			fullName: "Сломанная роль",
			role: "unknown_broken_role",
			canSignMedicalRecords: true,
		};
		const invalidRoleDash: Dashboard = Reflect.apply(
			createOfflineFallbackDashboard,
			undefined,
			[
				{ organizationId: realOrgId },
				{ activeStaffUser: invalidRolePayload },
			],
		);
		assert.equal(invalidRoleDash.clinicSettings.staff.length, 0, "Invalid role must NOT fabricate a doctor entry");

		// Missing canSignMedicalRecords even on doctor -> fail-closed false
		const doctorNoFlagDash = createOfflineFallbackDashboard(
			{ organizationId: realOrgId },
			{ activeStaffUser: { id: "real-doc-noflag", fullName: "Врач", role: "doctor" } },
		);
		assert.equal(doctorNoFlagDash.clinicSettings.staff[0]?.canSignMedicalRecords, false);

		// Demo showcase staff: administrator must NOT get canSignMedicalRecords: true
		setRuntimeDemoMode(true);
		const demoDash = createOfflineFallbackDashboard();
		const demoAdmin = demoDash.clinicSettings.staff.find((s) => s.role === "administrator");
		assert.ok(demoAdmin);
		assert.equal(demoAdmin.canSignMedicalRecords, false);
		setRuntimeDemoMode(false);

		// useDashboardLoaderLogic forwards explicit permission flags from cached active staff user
		safeLocalStorageSetJson(
			DENTE_CACHED_CLINIC_PROFILE_KEY,
			{ organizationId: realOrgId, clinicName: "Клиника Восток" },
			true,
		);
		cacheActiveStaffUser({
			id: "real-doc-explicit",
			organizationId: realOrgId,
			fullName: "Соколова Мария",
			role: "doctor",
			canSignMedicalRecords: true,
			canManageMoney: false,
			canManageImports: true,
		});
		const captured: Array<Dashboard | null> = [];
		const prevFetch = globalThis.fetch;
		globalThis.fetch = async () => new Response("{}", { status: 503 });
		const loaderRunner = createHookRunner(() =>
			useDashboardLoaderLogic({
				authRef: { current: { denteClinicalReadHeaders: () => ({}) } },
				setDashboard: (d) => captured.push(d),
				setAccessUnlockRequired: () => {},
				setAccessUnlockMessage: () => {},
				showToast: () => {},
				setError: () => {},
				loadPersistenceHealthRef: { current: undefined },
				refreshSpeechRuntimeRef: { current: undefined },
			}),
		);
		try {
			const { loadDashboard } = loaderRunner.render(undefined);
			await loadDashboard();
		} finally {
			loaderRunner.unmount();
			globalThis.fetch = prevFetch;
		}
		const loadedMember = captured[0]?.clinicSettings.staff[0];
		assert.ok(loadedMember);
		assert.equal(loadedMember.canSignMedicalRecords, true);
		assert.equal(loadedMember.canManageMoney, false);
		assert.equal(loadedMember.canManageImports, true);
	});

	it("4. apiClientResilience isolates /api/v1/speech/ and caps parallel 503 retry bursts without breaking single transient retry", async () => {
		assert.equal(isOptionalSubsystemUrl("/api/v1/speech/live/status"), true);
		assert.equal(isOptionalSubsystemUrl("/api/v1/speech/live/ticket"), true);

		// /api/v1/speech/ 503 -> 1 call, 0 retries, breaker stays closed
		let speechCalls = 0;
		const speechFetch: typeof fetch = async () => {
			speechCalls += 1;
			return new Response("{}", { status: 503 });
		};
		const speechRes = await resilientFetch("/api/v1/speech/live/status", undefined, {
			fetchFn: speechFetch,
			maxRetries: 3,
			retryDelays: [1, 2, 4],
			applyJitter: false,
		});
		assert.equal(speechRes.status, 503);
		assert.equal(speechCalls, 1);
		assert.equal(globalCircuitBreaker.getState(), "closed");

		// Parallel 503 burst: 10 concurrent GETs with maxRetries=3 -> breaker trips mid-wave, 0 zombie retries (10 calls, NOT 40!)
		let burstCalls = 0;
		const burstFetch: typeof fetch = async () => {
			burstCalls += 1;
			return new Response("{}", { status: 503 });
		};
		const burstResults = await Promise.all(
			Array.from({ length: 10 }, () =>
				resilientFetch("/api/branches", { method: "GET" }, {
					fetchFn: burstFetch,
					maxRetries: 3,
					retryDelays: [20, 40, 80],
					applyJitter: false,
				}),
			),
		);
		assert.ok(burstResults.every((r) => r.status === 503));
		assert.equal(burstCalls, 10, `Expected 10 initial calls with 0 retry storm, got ${burstCalls}`);
		assert.equal(globalCircuitBreaker.getState(), "offline-cache");

		// Single transient 503 + 503 + 200 STILL retries and succeeds cleanly
		globalCircuitBreaker.reset();
		let singleCalls = 0;
		const transientFetch: typeof fetch = async () => {
			singleCalls += 1;
			if (singleCalls <= 2) return new Response("{}", { status: 503 });
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};
		const recovered = await resilientFetch("/api/appointments", { method: "GET" }, {
			fetchFn: transientFetch,
			maxRetries: 3,
			retryDelays: [5, 10, 20],
			applyJitter: false,
		});
		assert.equal(recovered.status, 200);
		assert.equal(singleCalls, 3);
		assert.equal(globalCircuitBreaker.getState(), "closed");
		assert.equal(globalCircuitBreaker.getStatus().consecutiveFailures, 0);
	});

	it("5. NotificationBell delegates WS URL resolution to resolveClinicWsUrl", () => {
		setRuntimeDemoMode(true);
		assert.equal(resolveNotificationBellWsUrl(), "");

		setRuntimeDemoMode(false);
		assert.equal(
			resolveNotificationBellWsUrl({
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: "http://10.0.0.5:4100",
				activeBaseUrl: null,
				location: { protocol: "http:", host: "localhost:5173", hostname: "localhost", port: "5173" },
			}),
			"ws://10.0.0.5:4100/api/ws/schedule",
		);
		assert.equal(
			resolveNotificationBellWsUrl({
				envWsUrl: "wss://gw.clinic.ru/api/ws/telephony",
				lanServerUrl: null,
				activeBaseUrl: null,
				location: null,
			}),
			"wss://gw.clinic.ru/api/ws/schedule",
		);
		assert.equal(
			resolveNotificationBellWsUrl({
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: { protocol: "https:", host: "app.clinic.ru", hostname: "app.clinic.ru", port: "" },
			}),
			"wss://app.clinic.ru/api/ws/schedule",
		);
	});

	it("6. GET /api/branches uses a single SSOT queryKey and array-normalized Zod schema across Network HQ and Settings", () => {
		const orgId = "org-branch-ssot-1";
		assert.deepEqual(
			clinicQueryKeys.settings.branches(orgId),
			clinicQueryKeys.network.branches(orgId),
		);

		const arrayParsed = networkBranchesResponseSchema.parse([
			{ id: "b1", name: "Центр", address: "ул. Мира 1", chairCount: 3 },
		]);
		const wrappedParsed = networkBranchesResponseSchema.parse({
			data: [{ id: "b2", name: "Север", timezone: "Europe/Moscow" }],
			total: 1,
		});
		assert.equal(Array.isArray(arrayParsed), true);
		assert.equal(Array.isArray(wrappedParsed), true);
		assert.equal(wrappedParsed[0]?.id, "b2");

		// BranchesCrudCard reads cached branches directly from clinicQueryKeys.network.branches(orgId)
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		qc.setQueryData(clinicQueryKeys.network.branches(orgId), [
			{ id: "b-shared", name: "Общий филиал", address: "пр. Победы 10", chairCount: 2 },
		]);
		const html = renderToStaticMarkup(
			createElement(
				AppLogicProvider,
				{ value: createTestAppContext({}) },
				createElement(
					QueryClientProvider,
					{ client: qc },
					createElement(BranchesCrudCard, { organizationId: orgId }),
				),
			),
		);
		assert.ok(html.includes("Общий филиал"), "BranchesCrudCard must read from unified network.branches cache key");
	});
});
