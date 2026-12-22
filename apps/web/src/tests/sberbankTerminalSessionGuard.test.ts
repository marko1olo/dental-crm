import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import { SberbankTerminalService, TerminalConnectionError } from "../services/hardware/sberbankTerminal.js";

const TEST_CONFIG = {
	terminalId: "19827340",
	merchantId: "981273948192031",
	hostIp: "127.0.0.1",
	hostPort: 59998,
	protocol: "pilot_nt" as const,
	hardwareModel: "sber_smartpos" as const,
	timeoutMs: 300,
	retryCount: 1,
	clinicName: "ООО «ДЕНТЕ»",
	clinicAddress: "г. Москва",
	clinicInn: "7701234567",
};

describe("SberbankTerminalService — registerBackendSession honest error handling", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("returns { ok: false, status, message } on non-2xx initiate response instead of swallowing", async () => {
		let capturedUrl = "";
		globalThis.fetch = async (input) => {
			capturedUrl = String(input);
			if (capturedUrl.includes("/api/payments/sberbank/pos/initiate")) {
				return new Response(
					JSON.stringify({ error: "AuthRequired", message: "Сессия истекла" }),
					{ status: 401, headers: { "content-type": "application/json" } },
				);
			}
			throw new TypeError("terminal offline");
		};

		const service = new SberbankTerminalService(TEST_CONFIG);
		const warningToasts: Array<{ type: string; text: string }> = [];
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			warningToasts.push({ type: detail.type, text: detail.text });
		});

		try {
			await assert.rejects(
				() => service.executeSale({ amountKopecks: 150_000, patientId: "pat-183" }),
				(err: unknown) => err instanceof TerminalConnectionError,
			);
			assert.ok(capturedUrl.length > 0);
			assert.ok(
				warningToasts.some(
					(t) =>
						t.type === "warning" &&
						t.text.includes("401") &&
						t.text.includes("Сессия истекла"),
				),
			);
		} finally {
			unsubToast();
		}
	});
});
