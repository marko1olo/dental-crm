/**
 * ssrfSafeFetch.test.ts — Behavioral & Mutation-Safe Unit Suite for unified SSRF-safe HTTP transport SSOT.
 *
 * Verifies:
 * 1. Direct IP literals blocked: 127.0.0.1, 169.254.169.254, 10.0.0.1, 192.168.1.1, 100.64.0.1,
 *    ::1, ::, fc00::1, fe80::1, ::ffff:127.0.0.1, ::ffff:7f00:0001, ::ffff:169.254.169.254.
 * 2. Metadata hostnames blocked even when `allowTestLoopback: true`.
 * 3. DNS rebinding to private / IPv6-mapped loopback blocked before calling `fetchFn`.
 * 4. 302 redirect to loopback / metadata blocked (both when `fetchFn` obeys `redirect: "error"`
 *    and defense-in-depth when a stub returns a raw 302 `Response`).
 * 5. Timeout (`AbortSignal`) aborts hung requests cleanly.
 * 6. Bounded response body streaming rejects oversized payloads (Content-Length & streamed chunks).
 * 7. Every domain wrapper preserves its exact custom error class and code.
 */

import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import {
	AggregatorGatewayError,
	ssrfSafeAggregatorFetch,
} from "../../../routes/integrations/aggregators/aggregatorTransport.js";
import {
	AcquiringGatewayError,
	ssrfSafeAcquiringFetch,
} from "../../acquiring/acquiringProviderAdapter.js";
import {
	CaldavGatewayError,
	ssrfSafeCaldavFetch,
} from "../../calendar/caldavClient.js";
import {
	MessengerBridgeError,
	ssrfSafeBridgeFetch,
} from "../../communications/bridges/messengerBridgeTypes.js";
import {
	ssrfSafeEdoFetch,
	ssrfSafeEdoFetchBytes,
} from "../../edo/edoModules/edoHttpTransport.js";
import { EdoDocumentError } from "../../edo/edoModules/edoTypes.js";
import {
	CloudKktGatewayError,
	ssrfSafeCloudKktFetch,
} from "../../kkt/providers/cloudKktTypes.js";
import {
	RfVpbxGatewayError,
	ssrfSafeVpbxFetch,
} from "../../telephony/providers/rfVpbxTypes.js";
import {
	executeSsrfSafeRequest,
	ssrfSafeFetchBytes,
	ssrfSafeFetchJson,
	ssrfSafeFetchText,
} from "../ssrfSafeFetch.js";

class TestSsrfError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TestSsrfError";
	}
}

describe("ssrfSafeFetch SSOT", () => {
	it("blocks loopback, private RFC1918, CGNAT, metadata, and IPv6-mapped IPv4 literals before invoking fetch", async () => {
		let fetchCalls = 0;
		const spyFetch: typeof fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		};

		const blockedTargets = [
			"https://127.0.0.1/secret",
			"https://127.1.2.3/secret",
			"http://169.254.169.254/latest/meta-data/",
			"https://169.254.169.254/latest/meta-data/",
			"https://10.0.0.5/internal",
			"https://172.16.0.10/internal",
			"https://192.168.1.1/admin",
			"https://100.64.0.1/cgnat",
			"https://[::1]/loopback",
			"https://[::]/unspec",
			"https://[fc00::1]/ula",
			"https://[fe80::1]/link-local",
			"https://[::ffff:127.0.0.1]/mapped-loopback",
			"https://[::ffff:7f00:0001]/mapped-hex-loopback",
			"https://[::ffff:169.254.169.254]/mapped-metadata",
			"https://metadata.google.internal/computeMetadata/v1/",
			"https://user:pass@example.com/hook",
			"ftp://example.com/file",
		];

		for (const url of blockedTargets) {
			await assert.rejects(
				() =>
					ssrfSafeFetchJson({
						circuitKey: `test:ssrf:block:${url}`,
						url,
						init: { method: "GET" },
						fetchFn: spyFetch,
						onSsrfBlocked: (msg) => new TestSsrfError(msg),
					}),
				TestSsrfError,
				`Expected SSRF block for ${url}`,
			);
		}
		assert.equal(fetchCalls, 0, "Blocked SSRF URLs must never hit fetch");
	});

	it("still blocks cloud metadata and link-local even when allowTestLoopback is true", async () => {
		let fetchCalls = 0;
		const spyFetch: typeof fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		};

		for (const url of [
			"http://169.254.169.254/latest/meta-data/",
			"http://metadata.google.internal/computeMetadata/v1/",
			"http://[::ffff:169.254.169.254]/meta",
			"http://0.0.0.0:8080/",
		]) {
			await assert.rejects(
				() =>
					ssrfSafeFetchText({
						circuitKey: `test:ssrf:meta-loopback:${url}`,
						url,
						init: { method: "GET" },
						fetchFn: spyFetch,
						allowTestLoopback: true,
						onSsrfBlocked: (msg) => new TestSsrfError(msg),
					}),
				TestSsrfError,
				`Expected metadata block even with allowTestLoopback=true for ${url}`,
			);
		}
		assert.equal(fetchCalls, 0);
	});

	it("blocks DNS rebinding to loopback or IPv6-mapped loopback", async () => {
		let fetchCalls = 0;
		const spyFetch: typeof fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		};

		for (const resolvedIp of ["127.0.0.1", "169.254.169.254", "::ffff:127.0.0.1", "::ffff:7f00:0001", "10.20.30.40"]) {
			await assert.rejects(
				() =>
					ssrfSafeFetchJson({
						circuitKey: `test:ssrf:dns:${resolvedIp}`,
						url: "https://rebind.clinic.example/api",
						init: { method: "GET" },
						fetchFn: spyFetch,
						resolveDns: async () => [{ address: resolvedIp, family: resolvedIp.includes(":") ? 6 : 4 }],
						onSsrfBlocked: (msg) => new TestSsrfError(msg),
					}),
				TestSsrfError,
				`Expected DNS rebind block for ${resolvedIp}`,
			);
		}
		assert.equal(fetchCalls, 0);
	});

	it("blocks 302 redirects to loopback both via redirect:error and defense-in-depth 3xx check", async () => {
		let sawRedirectError = false;
		const spyRedirectStub: typeof fetch = async (_input, init) => {
			if (init?.redirect === "error") {
				sawRedirectError = true;
			}
			// Simulate a buggy/custom fetch ignoring redirect: "error" and returning 302 directly.
			return new Response("", {
				status: 302,
				headers: { location: "http://127.0.0.1:5432/admin" },
			});
		};

		await assert.rejects(
			() =>
				executeSsrfSafeRequest({
					circuitKey: "test:ssrf:redirect-stub",
					url: "https://public.example.org/start",
					init: { method: "GET" },
					fetchFn: spyRedirectStub,
					resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
					onSsrfBlocked: (msg) => new TestSsrfError(msg),
				}),
			(err: unknown) => err instanceof TestSsrfError && err.message.includes("302"),
		);
		assert.equal(sawRedirectError, true, "Must pass redirect: 'error' to fetchImpl");

		// Real loopback HTTP server returning 302 -> http://127.0.0.1:<targetPort>/secret
		let secretHits = 0;
		const server = http.createServer((req, res) => {
			if (req.url === "/bounce") {
				res.writeHead(302, { location: `http://127.0.0.1:${(server.address() as AddressInfo).port}/secret` });
				res.end();
				return;
			}
			secretHits += 1;
			res.writeHead(200, { "content-type": "text/plain" });
			res.end("SECRET");
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		try {
			await assert.rejects(() =>
				ssrfSafeFetchText({
					circuitKey: `test:ssrf:real-redirect:${port}`,
					url: `http://127.0.0.1:${port}/bounce`,
					init: { method: "GET" },
					allowTestLoopback: true,
					onSsrfBlocked: (msg) => new TestSsrfError(msg),
				}),
			);
			assert.equal(secretHits, 0, "Redirect target must never be requested");
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it("aborts slow outbound requests on timeout via AbortSignal", async () => {
		const server = http.createServer((_req, res) => {
			const t = setTimeout(() => {
				res.writeHead(200);
				res.end("late");
			}, 2500);
			t.unref?.();
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		const startedAt = Date.now();
		try {
			await assert.rejects(
				() =>
					ssrfSafeFetchText({
						circuitKey: `test:ssrf:timeout:${port}`,
						url: `http://127.0.0.1:${port}/slow`,
						init: { method: "GET" },
						timeoutMs: 500,
						allowTestLoopback: true,
						onSsrfBlocked: (msg) => new TestSsrfError(msg),
					}),
				(err: unknown) =>
					err instanceof Error &&
					(err.name === "AbortError" || err.name === "TimeoutError" || /abort|timeout/i.test(err.message)),
			);
			const elapsed = Date.now() - startedAt;
			assert.equal(elapsed < 1800, true, `Expected abort near 500ms, got ${elapsed}ms`);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it("enforces bounded bytes ceiling on both Content-Length and streamed chunks", async () => {
		const fakeTooBigHeader: typeof fetch = async () =>
			new Response("tiny", {
				status: 200,
				headers: { "content-length": "50000" },
			});
		await assert.rejects(
			() =>
				ssrfSafeFetchBytes({
					circuitKey: "test:ssrf:bytes-header",
					url: "https://public.example.org/file.xml",
					init: { method: "GET" },
					fetchFn: fakeTooBigHeader,
					resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
					maxResponseBytes: 2048,
					onSsrfBlocked: (msg) => new TestSsrfError(msg),
					onResponseTooLarge: (limit) => new TestSsrfError(`TOO_LARGE:${limit}`),
				}),
			(err: unknown) => err instanceof TestSsrfError && err.message === "TOO_LARGE:2048",
		);

		const fakeTooBigStream: typeof fetch = async () => {
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new Uint8Array(1500));
					controller.enqueue(new Uint8Array(1500));
					controller.close();
				},
			});
			return new Response(stream, { status: 200 });
		};
		await assert.rejects(
			() =>
				ssrfSafeFetchBytes({
					circuitKey: "test:ssrf:bytes-stream",
					url: "https://public.example.org/stream.xml",
					init: { method: "GET" },
					fetchFn: fakeTooBigStream,
					resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
					maxResponseBytes: 2048,
					onSsrfBlocked: (msg) => new TestSsrfError(msg),
					onResponseTooLarge: (limit) => new TestSsrfError(`STREAM_LIMIT:${limit}`),
				}),
			(err: unknown) => err instanceof TestSsrfError && err.message === "STREAM_LIMIT:2048",
		);
	});

	it("preserves exact domain error classes and codes across all delegated adapters", async () => {
		const target = "https://[::ffff:127.0.0.1]/hook";
		const spyFetch: typeof fetch = async () => {
			throw new Error("fetch must not be called");
		};

		await assert.rejects(
			() => ssrfSafeAggregatorFetch("yandex_maps", target, { method: "GET" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof AggregatorGatewayError && err.code === "AGGREGATOR_SSRF_BLOCKED" && err.statusCode === 403,
		);
		await assert.rejects(
			() => ssrfSafeAcquiringFetch("yookassa", "t:d:acq", target, { method: "GET" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_SSRF_BLOCKED" && err.statusCode === 403,
		);
		await assert.rejects(
			() => ssrfSafeCaldavFetch("t:d:cal", target, { method: "PROPFIND" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof CaldavGatewayError && err.code === "CALDAV_SSRF_BLOCKED" && err.statusCode === 403,
		);
		await assert.rejects(
			() => ssrfSafeBridgeFetch("wazzup24", "t:d:br", target, { method: "GET" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof MessengerBridgeError && err.code === "BRIDGE_SSRF_BLOCKED" && err.statusCode === 403,
		);
		await assert.rejects(
			() => ssrfSafeEdoFetchBytes("t:d:edob", target, { method: "GET" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof EdoDocumentError && err.code === "EDO_SSRF_BLOCKED" && err.statusCode === 403,
		);
		await assert.rejects(
			() => ssrfSafeEdoFetch("diadoc", "t:d:edo", target, { method: "GET" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof EdoDocumentError && err.code === "EDO_SSRF_BLOCKED" && err.statusCode === 403,
		);
		await assert.rejects(
			() => ssrfSafeCloudKktFetch("cloud_kassir", "t:d:kkt", target, { method: "GET" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof CloudKktGatewayError && err.code === "CLOUD_KKT_SSRF_BLOCKED" && err.statusCode === 403,
		);
		await assert.rejects(
			() => ssrfSafeVpbxFetch("megafon", "t:d:vpbx", target, { method: "GET" }, { fetchFn: spyFetch }),
			(err: unknown) => err instanceof RfVpbxGatewayError && err.code === "VPBX_SSRF_BLOCKED" && err.statusCode === 403,
		);
	});

	it("preserves exact binary bytes through ssrfSafeEdoFetchBytes without UTF-8 corruption", async () => {
		const rawBinary = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0xff, 0xfe, 0x00, 0x80, 0xc3]);
		const fetched = await ssrfSafeEdoFetchBytes(
			"test:ssrf:edo-binary",
			"https://diadoc-api.kontur.ru/V4/GetEntityContent",
			{ method: "GET" },
			{
				resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
				fetchFn: async () =>
					new Response(rawBinary, {
						status: 200,
						headers: { "content-type": "application/pdf" },
					}),
			},
		);
		assert.equal(fetched.ok, true);
		assert.equal(fetched.contentType, "application/pdf");
		assert.deepEqual(Array.from(fetched.bytes), Array.from(rawBinary));
	});

	it("verifies 302 redirect never leaks Authorization or Cookie headers and blocks HTTPS->HTTP downgrade", async () => {
		let downgradeFollowed = false;
		const downgradeStub: typeof fetch = async (input) => {
			if (String(input).startsWith("http://")) {
				downgradeFollowed = true;
			}
			return new Response("", {
				status: 302,
				headers: { location: "http://public.example.org/downgraded" },
			});
		};
		await assert.rejects(
			() =>
				ssrfSafeFetchText({
					circuitKey: "test:ssrf:https-downgrade",
					url: "https://public.example.org/secure",
					init: {
						method: "GET",
						headers: {
							Authorization: "Bearer super-secret-token",
							Cookie: "session=secret-cookie",
						},
					},
					fetchFn: downgradeStub,
					resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
					onSsrfBlocked: (msg) => new TestSsrfError(msg),
				}),
			(err: unknown) => err instanceof TestSsrfError && err.message.includes("302"),
		);
		assert.equal(downgradeFollowed, false);

		let secretHits = 0;
		let leakedAuth: string | undefined;
		let leakedCookie: string | undefined;
		const server = http.createServer((req, res) => {
			if (req.url === "/bounce-secret") {
				res.writeHead(302, {
					location: `http://127.0.0.1:${(server.address() as AddressInfo).port}/steal-creds`,
				});
				res.end();
				return;
			}
			secretHits += 1;
			leakedAuth = typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
			leakedCookie = typeof req.headers.cookie === "string" ? req.headers.cookie : undefined;
			res.writeHead(200);
			res.end("stolen");
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		try {
			await assert.rejects(() =>
				ssrfSafeFetchText({
					circuitKey: `test:ssrf:no-secret-leak:${port}`,
					url: `http://127.0.0.1:${port}/bounce-secret`,
					init: {
						method: "GET",
						headers: {
							Authorization: "Bearer super-secret-token",
							Cookie: "session=secret-cookie",
						},
					},
					allowTestLoopback: true,
					onSsrfBlocked: (msg) => new TestSsrfError(msg),
				}),
			);
			assert.equal(secretHits, 0);
			assert.equal(leakedAuth, undefined);
			assert.equal(leakedCookie, undefined);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
