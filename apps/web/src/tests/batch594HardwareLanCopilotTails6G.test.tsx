/**
 * batch594HardwareLanCopilotTails6G.test.tsx
 *
 * Web 6G unit verification suite for Batch594:
 * 1. upsertWorkstationHeartbeatOnServer omits protected fields (lowSpecOverride, nodeRole)
 *    under bare clinicToken (pre-PIN) and sends them when staffToken is present or explicitly requested.
 * 2. useLanConnection reads payload.peersCount even when clinic_token receives masked peers: [].
 * 3. duplicateScorer / findPotentialDuplicates respect clinicCountryCode ("DE" vs "RU").
 * 4. CopilotVisitClinicalDigest empty starter omits hardcoded "Клинический протокол СтАР".
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Patient } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CopilotVisitClinicalDigest } from "../components/copilot/CopilotVisitClinicalDigest.js";
import { useLanConnection } from "../components/network/lanQrModal/useLanConnection.js";
import { findPotentialDuplicates } from "../components/patients/patientSearch/duplicateFinder.js";
import { scorePhoneDuplicate } from "../components/patients/patientSearch/duplicateScorer.js";
import { upsertWorkstationHeartbeatOnServer } from "../hooks/useHardwareSettings.js";
import { clearInMemoryStorageCache, resetInMemoryAuthTokens } from "../lib/safeLocalStorage.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const ORIGINAL_FETCH = globalThis.fetch;

function createMemoryStorage() {
	const map = new Map<string, string>();
	return {
		getItem(key: string) {
			return map.get(key) ?? null;
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
		removeItem(key: string) {
			map.delete(key);
		},
		clear() {
			map.clear();
		},
	};
}

function makePatient(overrides: Partial<Patient> = {}): Patient {
	return {
		id: "pat-b594-1",
		organizationId: "00000000-0000-4000-8000-000000000594",
		status: "active",
		fullName: "Тест Пациент",
		birthDate: "1990-01-01",
		gender: "male",
		phone: "+493012345678",
		email: null,
		notes: null,
		administrativeProfile: null,
		balanceRub: 0,
		balanceKopecks: 0,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	clearInMemoryStorageCache();
	resetInMemoryAuthTokens();
});

describe("Batch594 — Hardware pre-PIN, LAN peersCount, duplicateScorer countryCode & Copilot starter (6G)", () => {
	it("1. upsertWorkstationHeartbeatOnServer omits lowSpecOverride/nodeRole under bare clinicToken and sends them with staffToken", async () => {
		const origStorage = globalThis.localStorage;
		const origWindow = globalThis.window;
		const storage = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
		Object.defineProperty(globalThis, "window", {
			value: { localStorage: storage, location: { search: "", hash: "" } },
			configurable: true,
			writable: true,
		});

		try {
			const sentBodies: Array<Record<string, unknown>> = [];
			const mockFetch: typeof fetch = async (_input, init) => {
				sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
				return new Response(
					JSON.stringify({
						ok: true,
						workstation: {
							id: "01950000-0000-7000-8000-000000000594",
							displayName: "Ресепшен",
							nodeRole: "client_workstation",
							lowSpecOverride: "auto",
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			};

			// Bare clinicToken (pre-PIN)
			storage.setItem("dente_clinic_token", "eyJhbGciOiJIUzI1NiJ9.eyJvcmdJZCI6IjEifQ.sig");
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();

			const passport = {
				workstationId: null,
				deviceFingerprint: "web-b594-fp",
				displayName: "Ресепшен",
				platform: "web_desktop" as const,
				nodeRole: "client_workstation" as const,
				lowSpecOverride: "force_low_spec" as const,
			};

			await upsertWorkstationHeartbeatOnServer(passport, mockFetch);
			assert.equal("lowSpecOverride" in (sentBodies[0] ?? {}), false);
			assert.equal("nodeRole" in (sentBodies[0] ?? {}), false);

			// With staffToken present
			storage.setItem("dente_staff_token", "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoib3duZXIifQ.sig");
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();

			await upsertWorkstationHeartbeatOnServer(passport, mockFetch);
			assert.equal(sentBodies[1]?.lowSpecOverride, "force_low_spec");
			assert.equal(sentBodies[1]?.nodeRole, "client_workstation");
		} finally {
			if (origStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
			else globalThis.localStorage = origStorage;
			if (origWindow === undefined) delete (globalThis as { window?: unknown }).window;
			else globalThis.window = origWindow;
		}
	});

	it("2. useLanConnection reads payload.peersCount when peers list is masked to [] under clinic_token", async () => {
		const origWindow = globalThis.window;
		const origStorage = globalThis.localStorage;
		const storage = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: storage,
				location: { search: "", hash: "", hostname: "127.0.0.1", origin: "http://127.0.0.1:5173" },
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes("/api/network/lan-mesh/status")) {
				return new Response(
					JSON.stringify({ ok: true, peers: [], peersCount: 4 }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/network/lan-info")) {
				return new Response(
					JSON.stringify({
						ok: true,
						primaryIp: "192.168.1.10",
						lanAddresses: ["192.168.1.10"],
						interfaces: [],
						requiresAuth: true,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		const runner = createHookRunner((props: { isOpen: boolean }) =>
			useLanConnection(props.isOpen, "doctor", () => {}),
		);
		try {
			runner.render({ isOpen: true });
			await new Promise((resolve) => setTimeout(resolve, 25));
			await runner.flushAll();
			assert.equal(runner.getResult().connectedPeersCount, 4);
		} finally {
			runner.unmount();
			if (origStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
			else globalThis.localStorage = origStorage;
			if (origWindow === undefined) delete (globalThis as { window?: unknown }).window;
			else globalThis.window = origWindow;
		}
	});

	it("3. duplicateScorer & findPotentialDuplicates honor clinicCountryCode ('DE' vs 'RU')", () => {
		const ruPatient = makePatient({ id: "pat-ru", phone: "+79165550100" });
		const dePatient = makePatient({ id: "pat-de", phone: "+493012345678" });

		// In RU clinic: local 89165550100 matches +79165550100
		assert.equal(scorePhoneDuplicate(ruPatient, "89165550100", "89165550100", "RU"), 100);
		// In DE clinic: local 89165550100 must NOT normalize as RU +79165550100
		assert.equal(scorePhoneDuplicate(ruPatient, "89165550100", "89165550100", "DE"), 0);
		// In DE clinic: German national 03012345678 matches +493012345678
		assert.equal(scorePhoneDuplicate(dePatient, "03012345678", "03012345678", "DE"), 100);

		const deDups = findPotentialDuplicates([ruPatient, dePatient], {
			phone: "89165550100",
			clinicCountryCode: "DE",
		});
		assert.equal(deDups.some((d) => d.patient.id === "pat-ru"), false);

		const ruDups = findPotentialDuplicates([ruPatient, dePatient], {
			phone: "89165550100",
			clinicCountryCode: "RU",
		});
		assert.equal(ruDups.some((d) => d.patient.id === "pat-ru"), true);
	});

	it("4. CopilotVisitClinicalDigest omits hardcoded 'Клинический протокол СтАР' in empty starter prompt", () => {
		const sent: string[] = [];
		const html = renderToStaticMarkup(
			React.createElement(CopilotVisitClinicalDigest, {
				onSendMessage: (p) => sent.push(p),
			}),
		);
		assert.ok(html.includes("Протокол: кариес дентина"));
		assert.equal(html.includes("СтАР"), false);
	});
});
