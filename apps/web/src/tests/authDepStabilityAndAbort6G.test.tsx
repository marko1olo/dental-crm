import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setupMockDom } from "../components/booking/__tests__/bookingErgonomics/bookingTestDomHarness";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { AuthProvider, type AuthContextType } from "../contexts/AuthContext";
import { useClinicalTasksFetch } from "../components/tasks/panelModules/useClinicalTasksFetch";
import { useScheduleRosterData } from "../components/schedule/view/useScheduleRosterData";
import { useScheduleShortcuts } from "../components/schedule/view/useScheduleShortcuts";
import { useWaitlistState } from "../components/schedule/waitlist/useWaitlistState";
import { useClinicFiscalSettings } from "../components/settings/clinic/taxationModules/useClinicFiscalSettings";
import { usePatientInstallmentsState } from "../components/billing/installments/usePatientInstallmentsState";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";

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

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe("Auth dependency stability & AbortController lifecycle (6G regression)", () => {
	let origFetch: typeof globalThis.fetch;
	let container: HTMLElement;
	let root: Root;

	beforeEach(() => {
		origFetch = globalThis.fetch;
		setupMockDom();
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-1");
		const el = document.createElement("div");
		document.body.appendChild(el);
		container = el;
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.parentNode?.removeChild(container);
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

		const renderWith = async (authLabel: string, patientId: string) => {
			const ctxValue: Partial<AppLogicContextType> = {
				auth: createTestAuth(authLabel),
				dashboard: createTestDashboard({
					clinicSettings: { profile: { organizationId: "org-1" } },
				}),
			};
			await act(async () => {
				root.render(
					<AppLogicProvider value={ctxValue}>
						<Probe patientId={patientId} />
					</AppLogicProvider>,
				);
			});
			await flushMicrotasks();
		};

		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 2, "Initial mount fetches tasks + custom task types once");
		assert.equal(calls[0]?.authHeader, "Bearer tok-1");

		// Fresh auth object identity with same token/org must NOT trigger refetch storm
		await renderWith("tok-1", "pat-1");
		await renderWith("tok-1", "pat-1");
		assert.equal(calls.length, 2, "Auth object churn must trigger 0 extra fetches");

		// Real token switch refetches with fresh authRef headers
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-2");
		await renderWith("tok-2", "pat-1");
		assert.equal(calls.length, 4, "Token change must refetch cleanly");
		assert.equal(calls[2]?.authHeader, "Bearer tok-2");

		// In-flight request aborts on patient switch and unmount
		await renderWith("tok-2", "patient-hang");
		const hangSignal = calls[calls.length - 1]?.signal;
		assert.equal(hangSignal?.aborted, false);
		await renderWith("tok-2", "pat-2");
		assert.equal(hangSignal?.aborted, true, "Switching patient must abort previous in-flight fetch");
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

		let latestSave: ((shifts: never[]) => Promise<void>) | null = null;
		function Probe({ auth }: { auth: AuthContextType }) {
			const res = useScheduleRosterData({
				dashboard: createTestDashboard({
					clinicSettings: { profile: { organizationId: "org-1" }, staff: [], chairs: [] },
					appointments: [],
				}),
				auth,
				currentDateKey: "2026-12-29",
			});
			latestSave = res.handleSaveDoctorShifts;
			return null;
		}

		await act(async () => {
			root.render(<Probe auth={createTestAuth("tok-a")} />);
		});
		const firstSave = latestSave;
		assert.equal(getCalls.length, 1);

		await act(async () => {
			root.render(<Probe auth={createTestAuth("tok-b")} />);
		});
		assert.equal(getCalls.length, 1, "Fresh auth object must not refetch /api/schedule/shifts");
		assert.equal(latestSave, firstSave, "handleSaveDoctorShifts must remain referentially stable");

		await act(async () => {
			await latestSave?.([]);
		});
		assert.equal(postAuthHeaders[0], "Bearer tok-b", "Save must use fresh authRef headers, never stale tok-a");

		await act(async () => {
			root.unmount();
		});
		assert.equal(getCalls[0]?.aborted, true, "Unmount must abort in-flight shifts fetch");
		root = createRoot(container);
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

		const renderWith = async (label: string) => {
			const auth = createTestAuth(label);
			await act(async () => {
				root.render(
					<AppLogicProvider
						value={{
							auth,
							dashboard: createTestDashboard({
								clinicSettings: { profile: { organizationId: "org-1" } },
							}),
						}}
					>
						<AuthProvider value={auth}>
							<Probe />
						</AuthProvider>
					</AppLogicProvider>,
				);
			});
		};

		await renderWith("tok-1");
		await renderWith("tok-1");
		await renderWith("tok-1");
		assert.equal(calls.length, 1, "Auth object churn must not trigger repeated /api/settings/clinic/fiscal calls");

		await act(async () => {
			root.unmount();
		});
		assert.equal(calls[0]?.aborted, true, "Unmount must abort in-flight fiscal settings fetch");
		root = createRoot(container);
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

		const renderWith = async (label: string) => {
			await act(async () => {
				root.render(
					<AppLogicProvider
						value={{
							auth: createTestAuth(label),
							dashboard: createTestDashboard({
								clinicSettings: { profile: { organizationId: "org-1" } },
							}),
						}}
					>
						<Probe />
					</AppLogicProvider>,
				);
			});
			await flushMicrotasks();
		};

		await renderWith("tok-1");
		await flushMicrotasks();
		await renderWith("tok-1");
		await flushMicrotasks();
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
				dashboard: createTestDashboard({
					clinicSettings: { profile: { organizationId: "org-1" } },
				}),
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

		await act(async () => {
			root.render(
				<>
					<WaitlistProbe auth={createTestAuth("tok-1")} />
					<ShortcutsProbe auth={createTestAuth("tok-1")} />
				</>,
			);
		});
		assert.equal(calls.length, 2);

		await act(async () => {
			root.render(
				<>
					<WaitlistProbe auth={createTestAuth("tok-1-fresh")} />
					<ShortcutsProbe auth={createTestAuth("tok-1-fresh")} />
				</>,
			);
		});
		assert.equal(calls.length, 2, "Fresh auth objects must not refetch /api/waitlist");

		await act(async () => {
			root.unmount();
		});
		assert.equal(calls[0]?.signal?.aborted, true, "useWaitlistState must abort on unmount");
		assert.equal(calls[1]?.signal?.aborted, true, "useScheduleShortcuts must abort on unmount");
		root = createRoot(container);
	});
});
