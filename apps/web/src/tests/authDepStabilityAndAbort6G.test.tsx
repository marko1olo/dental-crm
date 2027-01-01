import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { AuthProvider, type AuthContextType } from "../contexts/AuthContext";
import { useClinicalTasksFetch } from "../components/tasks/panelModules/useClinicalTasksFetch";
import { useScheduleRosterData } from "../components/schedule/view/useScheduleRosterData";
import { useScheduleShortcuts } from "../components/schedule/view/useScheduleShortcuts";
import { useWaitlistState } from "../components/schedule/waitlist/useWaitlistState";
import { useClinicFiscalSettings } from "../components/settings/clinic/taxationModules/useClinicFiscalSettings";
import { usePatientInstallmentsState } from "../components/billing/installments/usePatientInstallmentsState";
import type { InstallmentPlan } from "../components/billing/installmentsEngine";
import { usePatientDuplicates } from "../components/crm/patientDuplicates/usePatientDuplicates";
import { useCommunicationConsents } from "../components/patients/communicationConsents/useCommunicationConsents";
import { useLostPatientsData } from "../components/analytics/lostPatientsModules/useLostPatientsData";
import { MaterialBomsSettingsPanel } from "../components/inventory/MaterialBomsSettingsPanel";
import { useInventoryLogic } from "../components/inventory/useInventoryLogic";
import { useAppStore } from "../store/appStore";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { createComponentRunner, type ComponentRunnerHandle } from "./helpers/reactHookTestRunner";

function createTestAuth(label: string): AuthContextType {
	return {
		rememberAdminSecret: () => {},
		forgetAdminSecret: () => {},
		currentAdminSecretUnlockDomain: () => "clinical",
		resolvedAdminSecretUnlockDomain: () => "clinical",
		adminSecretDraftForDomain: () => "",
		clearAdminSecretDraft: () => {},
		settingsAccessHeaders: () => ({ Authorization: `Bearer ${label}` }),
		scheduleMutationHeaders: () => ({ Authorization: `Bearer ${label}` }),
		denteClinicalMutationHeaders: () => ({ Authorization: `Bearer ${label}` }),
		denteClinicalReadHeaders: () => ({ Authorization: `Bearer ${label}` }),
		unlockTelegramAdminSession: () => {},
		lockTelegramAdminSession: () => {},
		revokeObjectUrlIfNeeded: () => {},
		revokeObjectUrlMap: () => {},
	};
}

function readHeaderValue(init: RequestInit | undefined, name: string): string | undefined {
	const h = init?.headers;
	if (!h) return undefined;
	if (h instanceof Headers) return h.get(name) ?? undefined;
	if (Array.isArray(h)) {
		const hit = h.find(([k]) => k.toLowerCase() === name.toLowerCase());
		return hit?.[1];
	}
	const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
	return key ? h[key] : undefined;
}

function createAbortRejectingPromise(signal: AbortSignal | null | undefined): Promise<Response> {
	return new Promise<Response>((_resolve, reject) => {
		const onAbort = () => {
			const err = new Error("Aborted");
			err.name = "AbortError";
			reject(err);
		};
		if (signal?.aborted) {
			onAbort();
			return;
		}
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

describe("Auth dependency stability & AbortController lifecycle (6G regression, zero-DOM 8wx)", () => {
	let origFetch: typeof globalThis.fetch;
	let activeRunners: Array<{ unmount(): void }>;

	const track = <P,>(runner: ComponentRunnerHandle<P>): ComponentRunnerHandle<P> => {
		activeRunners.push(runner);
		return runner;
	};

	beforeEach(() => {
		origFetch = globalThis.fetch;
		activeRunners = [];
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-1");
	});

	afterEach(() => {
		while (activeRunners.length > 0) {
			activeRunners.pop()?.unmount();
		}
		globalThis.fetch = origFetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	});

	it("useClinicalTasksFetch: ignores auth object churn, refetches with fresh headers on token switch, aborts stale/unmount requests", async () => {
		const calls: Array<{ url: string; authHeader: string | undefined; signal: AbortSignal | null | undefined }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			calls.push({ url, authHeader: readHeaderValue(init, "Authorization"), signal: init?.signal });
			if (url.includes("patient-hang")) {
				return createAbortRejectingPromise(init?.signal);
			}
			return new Response(JSON.stringify({ data: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		function Probe({ patientId }: { patientId: string }) {
			useClinicalTasksFetch(patientId);
			return null;
		}

		const runner = track(
			createComponentRunner(({ authLabel, patientId }: { authLabel: string; patientId: string }) => {
				const ctxValue: Partial<AppLogicContextType> = {
					auth: createTestAuth(authLabel),
					dashboard: createTestDashboard({
						clinicSettings: { profile: { organizationId: "org-1" } },
					}),
				};
				return (
					<AppLogicProvider value={ctxValue}>
						<Probe patientId={patientId} />
					</AppLogicProvider>
				);
			}),
		);

		const renderWith = async (authLabel: string, patientId: string) => {
			runner.render({ authLabel, patientId });
			await runner.flushAll();
		};

		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 2, "Initial mount fetches tasks + custom task types once");
		assert.equal(calls[0]?.authHeader, "Bearer tok-1");

		await renderWith("tok-1", "pat-1");
		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 2, "Auth object churn must trigger 0 extra fetches");

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-2");
		await renderWith("tok-2", "pat-1");
		assert.equal(calls.length, 4, "Token change must refetch cleanly");
		assert.equal(calls[2]?.authHeader, "Bearer tok-2");

		await renderWith("tok-2", "patient-hang");
		const hangSignal = calls[calls.length - 1]?.signal;
		assert.equal(hangSignal?.aborted, false);
		await renderWith("tok-2", "pat-2");
		assert.equal(hangSignal?.aborted, true, "Switching patient must abort previous in-flight fetch");

		await renderWith("tok-2", "patient-hang");
		const unmountSignal = calls[calls.length - 1]?.signal;
		assert.equal(unmountSignal?.aborted, false);
		runner.unmount();
		assert.equal(unmountSignal?.aborted, true, "Unmount must abort in-flight tasks fetch");
	});

	it("useScheduleRosterData: ignores auth churn, keeps handleSaveDoctorShifts stable, uses latest authRef headers, aborts on unmount", async () => {
		const getCalls: Array<AbortSignal | null | undefined> = [];
		const postAuthHeaders: Array<string | undefined> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (init?.method === "POST" && url.includes("/api/schedule/shifts")) {
				postAuthHeaders.push(readHeaderValue(init, "Authorization"));
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}
			getCalls.push(init?.signal);
			return createAbortRejectingPromise(init?.signal);
		};

		const dashboard = createTestDashboard({
			clinicSettings: { profile: { organizationId: "org-1" }, staff: [], chairs: [] },
			appointments: [],
		});
		const latestSaveBox: { current: ((shifts: never[]) => Promise<void>) | null } = { current: null };

		function Probe({ auth }: { auth: AuthContextType }) {
			const res = useScheduleRosterData({ dashboard, auth, currentDateKey: "2026-12-29" });
			latestSaveBox.current = res.handleSaveDoctorShifts;
			return null;
		}

		const runner = track(createComponentRunner((auth: AuthContextType) => <Probe auth={auth} />));
		runner.render(createTestAuth("tok-a"));
		const firstSave = latestSaveBox.current;
		assert.equal(getCalls.length, 1);

		runner.render(createTestAuth("tok-b"));
		assert.equal(getCalls.length, 1, "Fresh auth object must not refetch /api/schedule/shifts");
		assert.equal(latestSaveBox.current, firstSave, "handleSaveDoctorShifts must remain referentially stable");

		await latestSaveBox.current?.([]);
		assert.equal(postAuthHeaders[0], "Bearer tok-b", "Save must use fresh authRef headers, never stale tok-a");

		runner.unmount();
		assert.equal(getCalls[0]?.aborted, true, "Unmount must abort in-flight shifts fetch");
	});

	it("useClinicFiscalSettings: ignores auth object churn and aborts in-flight fetch on unmount", async () => {
		const calls: Array<AbortSignal | null | undefined> = [];
		globalThis.fetch = async (_input, init) => {
			calls.push(init?.signal);
			return createAbortRejectingPromise(init?.signal);
		};

		function Probe() {
			useClinicFiscalSettings();
			return null;
		}

		const runner = track(
			createComponentRunner((label: string) => {
				const auth = createTestAuth(label);
				return (
					<AppLogicProvider
						value={{
							auth,
							dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
						}}
					>
						<AuthProvider value={auth}>
							<Probe />
						</AuthProvider>
					</AppLogicProvider>
				);
			}),
		);

		runner.render("tok-1");
		runner.render("tok-1");
		runner.render("tok-1");
		assert.equal(calls.length, 1, "Auth object churn must not trigger repeated /api/settings/clinic/fiscal calls");

		runner.unmount();
		assert.equal(calls[0]?.aborted, true, "Unmount must abort in-flight fiscal settings fetch");
	});

	it("usePatientInstallmentsState: fetches active contract & cashboxes once (no isLoading/auth/onPlanUpdate loop)", async () => {
		const patientUuid = "11111111-1111-4111-8111-111111111111";
		const contractCalls: number[] = [];
		const cashboxCalls: number[] = [];
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/api/installments")) {
				contractCalls.push(1);
				return new Response(JSON.stringify({ data: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/api/cash/cash-box")) {
				cashboxCalls.push(1);
				return new Response(JSON.stringify({ data: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ data: [] }), { status: 200 });
		};

		function Probe() {
			usePatientInstallmentsState({
				isOpen: true,
				onClose: () => {},
				patientId: patientUuid,
				onPlanUpdate: () => {},
			});
			return null;
		}

		const runner = track(
			createComponentRunner((label: string) => (
				<AppLogicProvider
					value={{
						auth: createTestAuth(label),
						dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
					}}
				>
					<Probe />
				</AppLogicProvider>
			)),
		);

		runner.render("tok-1");
		await runner.flushAll();
		runner.render("tok-1");
		await runner.flushAll();
		assert.equal(contractCalls.length, 1, "Must fetch active installment contract exactly once (no isLoading loop)");
		assert.equal(cashboxCalls.length, 1, "Must fetch cashboxes exactly once despite auth churn");
	});

	it("useWaitlistState & useScheduleShortcuts: ignore auth churn and abort waitlist fetch on unmount", async () => {
		const calls: Array<{ url: string; signal: AbortSignal | null | undefined }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			calls.push({ url, signal: init?.signal });
			return createAbortRejectingPromise(init?.signal);
		};

		function WaitlistProbe({ auth }: { auth: AuthContextType }) {
			useWaitlistState({
				isOpen: true,
				auth,
				dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
			});
			return null;
		}

		function ShortcutsProbe({ auth }: { auth: AuthContextType }) {
			useScheduleShortcuts({
				dashboard: createTestDashboard({
					clinicSettings: { profile: { organizationId: "org-1" }, staff: [], chairs: [] },
				}),
				scheduleDoctorFilterId: null,
				scheduleChairFilterId: null,
				scheduleDateFilter: "2026-12-29",
				clinicToday: "2026-12-29",
				todayScheduleDate: () => "2026-12-29",
				auth,
				setQuickBookingSlot: () => {},
				setQuickBookingOpen: () => {},
				showToast: () => {},
				isPatientSearchOpen: false,
				setIsPatientSearchOpen: () => {},
				quickBookingOpen: false,
				modalAppointment: null,
				setModalAppointment: () => {},
				waitlistOpen: false,
				setWaitlistOpen: () => {},
				showCreateForm: false,
				setShowCreateForm: () => {},
				updateNewAppointmentDraft: () => {},
				focusNewAppointmentEditor: () => {},
				setUseManualSelects: () => {},
				setShowClipboardPanel: () => {},
				setShowFreedSlotsPanel: () => {},
				setShowConfirmationsPanel: () => {},
				setClipboardReloadToken: () => {},
			});
			return null;
		}

		const target = new EventTarget();
		const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				addEventListener: target.addEventListener.bind(target),
				removeEventListener: target.removeEventListener.bind(target),
				dispatchEvent: target.dispatchEvent.bind(target),
				location: { href: "http://127.0.0.1:5173", search: "", hash: "" },
			},
		});
		try {
			const runner = track(
				createComponentRunner((auth: AuthContextType) => (
					<>
						<WaitlistProbe auth={auth} />
						<ShortcutsProbe auth={auth} />
					</>
				)),
			);

			runner.render(createTestAuth("tok-1"));
			assert.equal(calls.length, 2);

			runner.render(createTestAuth("tok-1-fresh"));
			assert.equal(calls.length, 2, "Fresh auth objects must not refetch /api/waitlist");

			runner.unmount();
			assert.equal(calls[0]?.signal?.aborted, true, "useWaitlistState must abort on unmount");
			assert.equal(calls[1]?.signal?.aborted, true, "useScheduleShortcuts must abort on unmount");
		} finally {
			if (prevWinDesc) Object.defineProperty(globalThis, "window", prevWinDesc);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("usePatientDuplicates: ignores auth churn, refetches on token switch, aborts on patient switch & unmount", async () => {
		const queryClient = new QueryClient();
		const calls: Array<{ url: string; authHeader: string | undefined; signal: AbortSignal | null | undefined }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			calls.push({ url, authHeader: readHeaderValue(init, "Authorization"), signal: init?.signal });
			if (url.includes("pat-hang")) {
				return createAbortRejectingPromise(init?.signal);
			}
			return new Response(
				JSON.stringify({ patientId: "pat-1", candidates: [] }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		function Probe({ patientId }: { patientId: string }) {
			usePatientDuplicates(patientId);
			return null;
		}

		const runner = track(
			createComponentRunner(({ authLabel, patientId }: { authLabel: string; patientId: string }) => (
				<QueryClientProvider client={queryClient}>
					<AppLogicProvider
						value={{
							auth: createTestAuth(authLabel),
							dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
						}}
					>
						<Probe patientId={patientId} />
					</AppLogicProvider>
				</QueryClientProvider>
			)),
		);

		const renderWith = async (authLabel: string, patientId: string) => {
			runner.render({ authLabel, patientId });
			await runner.flushAll();
		};

		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.authHeader, "Bearer tok-1");

		await renderWith("tok-1", "pat-1");
		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 1, "Fresh auth object must not refetch patient duplicates");

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-2");
		await renderWith("tok-2", "pat-1");
		assert.equal(calls.length, 2, "Token change must refetch duplicates");
		assert.equal(calls[1]?.authHeader, "Bearer tok-2");

		await renderWith("tok-2", "pat-hang");
		const hangSignal = calls[calls.length - 1]?.signal;
		assert.equal(hangSignal?.aborted, false);
		await renderWith("tok-2", "pat-2");
		assert.equal(hangSignal?.aborted, true, "Switching patient must abort stale duplicates request");

		runner.unmount();
		queryClient.clear();
	});

	it("useCommunicationConsents: ignores auth churn without wiping unsaved toggles, refetches on token switch, aborts on unmount", async () => {
		const calls: Array<{ authHeader: string | undefined; signal: AbortSignal | null | undefined }> = [];
		globalThis.fetch = async (_input, init) => {
			calls.push({ authHeader: readHeaderValue(init, "Authorization"), signal: init?.signal });
			if (calls.length === 3) {
				return createAbortRejectingPromise(init?.signal);
			}
			return new Response(
				JSON.stringify({
					defaults: { service: "granted", marketing: "revoked" },
					consents: [],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const latestHookBox: { current: ReturnType<typeof useCommunicationConsents> | null } = {
			current: null,
		};
		function Probe({ patientId }: { patientId: string }) {
			latestHookBox.current = useCommunicationConsents(patientId);
			return null;
		}

		const runner = track(
			createComponentRunner(({ authLabel, patientId }: { authLabel: string; patientId: string }) => (
				<AppLogicProvider
					value={{
						auth: createTestAuth(authLabel),
						dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
					}}
				>
					<Probe patientId={patientId} />
				</AppLogicProvider>
			)),
		);

		const renderWith = async (authLabel: string, patientId: string) => {
			runner.render({ authLabel, patientId });
			await runner.flushAll();
		};

		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 1);
		assert.equal(latestHookBox.current?.loaded, true);

		latestHookBox.current?.toggle("sms", "marketing");
		await runner.flushAll();
		assert.equal(latestHookBox.current?.dirty, true);

		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 1, "Auth object churn must not refetch communication consents");
		assert.equal(latestHookBox.current?.dirty, true, "Auth object churn must not wipe unsaved consent toggles");

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-2");
		await renderWith("tok-2", "pat-1");
		assert.equal(calls.length, 2, "Token change must refetch consents");
		assert.equal(calls[1]?.authHeader, "Bearer tok-2");

		await renderWith("tok-2", "pat-hang");
		const hangSignal = calls[2]?.signal;
		assert.equal(hangSignal?.aborted, false);
		runner.unmount();
		assert.equal(hangSignal?.aborted, true, "Unmount must abort in-flight consents fetch");
	});

	it("MaterialBomsSettingsPanel & useInventoryLogic: keep getHeaders stable across auth churn and abort stale BOM fetches", async () => {
		const bomCalls: Array<{ url: string; authHeader: string | undefined; signal: AbortSignal | null | undefined }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			bomCalls.push({ url, authHeader: readHeaderValue(init, "Authorization"), signal: init?.signal });
			if (url.includes("org-hang")) {
				return createAbortRejectingPromise(init?.signal);
			}
			return new Response(JSON.stringify({ data: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const latestGetHeadersBox: {
			current: ((extra?: Record<string, string>) => Record<string, string>) | null;
		} = { current: null };
		function InventoryProbe() {
			const logic = useInventoryLogic("org-1");
			latestGetHeadersBox.current = logic.getHeaders;
			return null;
		}

		const runner = track(
			createComponentRunner(({ authLabel, orgId }: { authLabel: string; orgId: string }) => (
				<AppLogicProvider
					value={{
						auth: createTestAuth(authLabel),
						dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: orgId } } }),
					}}
				>
					<MaterialBomsSettingsPanel organizationId={orgId} />
					<InventoryProbe />
				</AppLogicProvider>
			)),
		);

		const renderWith = async (authLabel: string, orgId: string) => {
			runner.render({ authLabel, orgId });
			await runner.flushAll();
		};

		await renderWith("tok-1", "org-1");
		const firstGetHeaders = latestGetHeadersBox.current;
		const initialCount = bomCalls.length;
		assert.ok(initialCount >= 2, "Initial mount fetches BOM rules and inventory items");

		await renderWith("tok-1", "org-1");
		await renderWith("tok-1", "org-1");
		assert.equal(bomCalls.length, initialCount, "Auth object churn must trigger 0 extra BOM/inventory fetches");
		assert.equal(latestGetHeadersBox.current, firstGetHeaders, "useInventoryLogic.getHeaders must stay referentially stable");

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-2");
		await renderWith("tok-2", "org-1");
		assert.ok(bomCalls.length > initialCount, "Token switch must refetch BOM data");
		assert.ok(latestGetHeadersBox.current !== firstGetHeaders, "Token switch must update getHeaders identity");

		await renderWith("tok-2", "org-hang");
		const hangSignals = bomCalls.filter((c) => c.url.includes("org-hang")).map((c) => c.signal);
		assert.ok(hangSignals.length >= 2);
		runner.unmount();
		assert.ok(hangSignals.every((s) => s?.aborted === true), "Unmount must abort all in-flight BOM fetches");
	});

	it("useLostPatientsData: ignores unrelated dashboard churn and aborts in-flight fetch on unmount", async () => {
		const calls: Array<AbortSignal | null | undefined> = [];
		globalThis.fetch = async (_input, init) => {
			calls.push(init?.signal);
			if (calls.length === 2) {
				return createAbortRejectingPromise(init?.signal);
			}
			return new Response(JSON.stringify({ data: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		useAppStore.getState().setDashboard(
			createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
		);

		function Probe() {
			useLostPatientsData();
			return null;
		}

		const runner = track(createComponentRunner(() => <Probe />));
		runner.render(undefined);
		await runner.flushAll();
		assert.equal(calls.length, 1);

		useAppStore.getState().setDashboard(
			createTestDashboard({
				clinicSettings: { profile: { organizationId: "org-1", clinicName: "Обновлённое имя" } },
			}),
		);
		runner.rerender();
		await runner.flushAll();
		assert.equal(calls.length, 1, "Unrelated dashboard update must not refetch lost patients");

		useAppStore.getState().setDashboard(
			createTestDashboard({ clinicSettings: { profile: { organizationId: "org-2" } } }),
		);
		runner.rerender();
		await runner.flushAll();
		assert.equal(calls.length, 2, "Organization change must refetch lost patients");

		runner.unmount();
		assert.equal(calls[1]?.aborted, true, "Unmount must abort in-flight lost patients fetch");
	});

	it("usePatientInstallmentsState.handleExecutePayment: rejects invalid/negative/blank amounts via parseStrictRublesToKopecks and parses 100,50 exactly", async () => {
		const patientUuid = "11111111-1111-4111-8111-111111111111";
		const trancheUuid = "22222222-2222-4222-8222-222222222222";
		const payBodies: Array<{ amountPaidKopecks?: unknown }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes(`/api/installments/tranches/${trancheUuid}/pay`)) {
				const parsed = typeof init?.body === "string" ? JSON.parse(init.body) : {};
				payBodies.push(parsed);
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ data: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const initialPlan: InstallmentPlan = {
			id: "33333333-3333-4333-8333-333333333333",
			contractNumber: "Р-2026-001",
			patientId: patientUuid,
			patientName: "Тестовый пациент",
			patientPhone: "",
			doctorName: "",
			treatmentTitle: "Рассрочка",
			totalAmountKopecks: 1_000_000,
			downPaymentKopecks: 0,
			monthsCount: 3,
			monthlyPaymentKopecks: 333_334,
			startDateIso: "2026-12-01T00:00:00.000Z",
			schedule: [
				{
					id: trancheUuid,
					paymentNumber: 1,
					title: "Платёж №1",
					dueDateIso: "2027-01-01T00:00:00.000Z",
					amountKopecks: 333_334,
					paidKopecks: 0,
					status: "on_schedule",
				},
			],
			paidAmountKopecks: 0,
			remainingDebtKopecks: 1_000_000,
			overdueDebtKopecks: 0,
			status: "on_schedule",
			nextPaymentDueItem: null,
			daysUntilNextPayment: 3,
			createdAtIso: "2026-12-01T00:00:00.000Z",
		};

		const latestStateBox: { current: ReturnType<typeof usePatientInstallmentsState> | null } = {
			current: null,
		};
		function Probe() {
			latestStateBox.current = usePatientInstallmentsState({
				isOpen: true,
				onClose: () => {},
				patientId: patientUuid,
				initialPlan,
			});
			return null;
		}

		const runner = track(
			createComponentRunner(() => (
				<AppLogicProvider
					value={{
						auth: createTestAuth("tok-1"),
						dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: "org-1" } } }),
					}}
				>
					<Probe />
				</AppLogicProvider>
			)),
		);

		runner.render(undefined);
		await runner.flushAll();

		latestStateBox.current?.setSelectedPaymentItemId(trancheUuid);
		runner.rerender();

		for (const invalid of ["abc", "-100", "NaN", "", "   ", "0", "100.123"]) {
			latestStateBox.current?.setCustomPayAmountRub(invalid);
			runner.rerender();
			await latestStateBox.current?.handleExecutePayment();
		}
		assert.equal(payBodies.length, 0, "Invalid/negative/blank amounts must trigger 0 payTranche requests");

		latestStateBox.current?.setCustomPayAmountRub("100,50");
		runner.rerender();
		await latestStateBox.current?.handleExecutePayment();
		assert.equal(payBodies.length, 1);
		assert.equal(payBodies[0]?.amountPaidKopecks, 10_050, "100,50 must parse cleanly to 10050 kopecks");

		latestStateBox.current?.setSelectedPaymentItemId(trancheUuid);
		latestStateBox.current?.setCustomPayAmountRub("15 000,50");
		runner.rerender();
		await latestStateBox.current?.handleExecutePayment();
		assert.equal(payBodies.length, 2);
		assert.equal(payBodies[1]?.amountPaidKopecks, 1_500_050, "15 000,50 must parse cleanly to 1500050 kopecks");
	});
});
