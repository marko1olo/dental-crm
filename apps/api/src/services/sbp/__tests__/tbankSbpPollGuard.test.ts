import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { TBankSbpAdapter } from "../sbpBankAdapters.js";

describe("Mine 2B: TBankSbpAdapter.pollStatus fails closed on missing/zero/negative Amount or gateway error", () => {
	let server: http.Server;
	let baseUrl = "";
	let nextStatus = 200;
	let nextBody: Record<string, unknown> = {};

	before(async () => {
		server = http.createServer((_req, res) => {
			res.writeHead(nextStatus, { "content-type": "application/json" });
			res.end(JSON.stringify(nextBody));
		});
		await new Promise<void>((resolve) => {
			server.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		baseUrl = `http://127.0.0.1:${addr.port}`;
	});

	after(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it("rejects CONFIRMED with missing Amount, Amount=0, negative Amount, or Success=false", async () => {
		const adapter = new TBankSbpAdapter({
			provider: "tbank",
			baseUrl,
			terminalKey: "TBankSbpTest",
			secretPassword: "SbpSecretPassword123",
			timeoutMs: 3000,
		});

		const failingPayloads: ReadonlyArray<{ label: string; status: number; body: Record<string, unknown> }> = [
			{ label: "CONFIRMED without Amount", status: 200, body: { Success: true, Status: "CONFIRMED", PaymentId: "p-1" } },
			{ label: "CONFIRMED with Amount=0", status: 200, body: { Success: true, Status: "CONFIRMED", Amount: 0, PaymentId: "p-2" } },
			{ label: "CONFIRMED with negative Amount", status: 200, body: { Success: true, Status: "CONFIRMED", Amount: -100, PaymentId: "p-3" } },
			{ label: "Success=false error", status: 200, body: { Success: false, Message: "Terminal locked" } },
			{ label: "HTTP 502 error", status: 502, body: { Message: "Bad gateway" } },
			{ label: "Missing Status", status: 200, body: { Success: true, Amount: 50_000 } },
		];

		for (const tc of failingPayloads) {
			nextStatus = tc.status;
			nextBody = tc.body;
			await assert.rejects(
				() =>
					adapter.pollStatus({
						organizationId: "0194f000-0000-7000-8000-000000000099",
						qrcId: "qr-1",
						providerOrderId: "ord-1",
					}),
				/T-Bank GetState/,
				`Expected rejection for ${tc.label}`,
			);
		}
	});

	it("accepts CONFIRMED with positive integer Amount", async () => {
		const adapter = new TBankSbpAdapter({
			provider: "tbank",
			baseUrl,
			terminalKey: "TBankSbpTest",
			secretPassword: "SbpSecretPassword123",
			timeoutMs: 3000,
		});

		nextStatus = 200;
		nextBody = { Success: true, Status: "CONFIRMED", Amount: 250_000, PaymentId: "p-valid" };
		const res = await adapter.pollStatus({
			organizationId: "0194f000-0000-7000-8000-000000000099",
			qrcId: "qr-valid",
			providerOrderId: "ord-valid",
		});
		assert.equal(res.status, "paid");
		assert.equal(res.amountKopecks, 250_000);
		assert.equal(res.providerTrxId, "p-valid");
		assert.ok(res.paidAt);
	});
});
