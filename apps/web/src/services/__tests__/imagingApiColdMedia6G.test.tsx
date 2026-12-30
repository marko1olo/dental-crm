import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ImagingStudy } from "@dental/shared";
import { findButtonTags, hasDisabledAttrOnTag } from "../../tests/helpers/htmlButtonAssertions.js";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import {
	fetchAnonymizedStudyDicomApi,
	fetchColdMediaStatusApi,
	fetchImagingStudiesApi,
	fetchStudyColdStatusApi,
	hydrateStudyMediaApi,
	type ColdStudyStatusDto,
} from "../imagingApi";
import { RadiologyStudyRow } from "../../components/radiology/archive/RadiologyStudyRow";
import {
	fetchVkBotSettings,
	sendVkTestMessage,
} from "../../features/settings-onboarding/sections/integrations/integrationsApi";
import { VkChannelPanel } from "../../features/settings-onboarding/sections/integrations/VkChannelPanel";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import {
	ATMOSPHERE_GALLERY_BASE_PREFIX,
} from "../../components/auth/atmospherePreferences";
import { resolveArtAssetUrl } from "../../components/auth/authArtSelector";

const UUIDV7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readHeaderValue(headers: HeadersInit | undefined, key: string): string | undefined {
	if (!headers) return undefined;
	if (headers instanceof Headers) return headers.get(key) ?? undefined;
	if (Array.isArray(headers)) {
		const hit = headers.find(([k]) => k.toLowerCase() === key.toLowerCase());
		return hit?.[1];
	}
	const targetLower = key.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === targetLower && typeof v === "string") {
			return v;
		}
	}
	return undefined;
}

function createMemoryStorage(seed: Record<string, string>): Storage {
	const store = new Map<string, string>(Object.entries(seed));
	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		key(index: number) {
			return [...store.keys()][index] ?? null;
		},
		removeItem(key: string) {
			store.delete(key);
		},
		setItem(key: string, value: string) {
			store.set(key, String(value));
		},
	};
}

function makeSampleStudy(id: string): ImagingStudy {
	return {
		id,
		organizationId: DEMO_SHOWCASE_ORG_ID,
		patientId: "01a00000-0000-0000-0000-000000000001",
		patientFullName: "Захаров Иван Дмитриевич",
		dicomPatientName: "Zakharov Ivan",
		dicomPatientId: "DICOM-CT-89412",
		dicomBirthDate: "1985-04-12",
		kind: "cbct",
		title: "3D КЛКТ верхней и нижней челюсти 8x8",
		modality: "CT",
		seriesDescription: "KaVo OP 3D Pro",
		studyDate: "2026-08-25",
		capturedAt: "2026-08-25T10:30:00.000Z",
		sliceCount: 420,
		dimensions: "512x512x420",
		voxelSpacing: "0.2mm",
		fileSizeBytes: 185400000,
		bindingStatus: "auto_bound",
		bindingConfidence: 98,
		sourceKind: "folder_watch",
		sourceName: "KaVo eXam Vision PACS",
		status: "available",
		visitId: null,
		toothCode: null,
		region: null,
		aiSummary: null,
		previewUrl: "/radiology/sample_rvg_tooth16.jpg",
		viewerUrl: null,
	};
}

describe("H-65 Cold Media API, Radiology Archive UI & Reverse Wire Integrity (6G)", () => {
	const originalFetch = globalThis.fetch;
	const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

	afterEach(() => {
		globalThis.fetch = originalFetch;
		resetInMemoryAuthTokens();
		clearInMemoryStorageCache();
		if (originalLocalStorage) {
			Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	it("1. fetchColdMediaStatusApi sends staffToken Authorization, parses envelope, and fails loudly on HTTP 503", async () => {
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: createMemoryStorage({
				dente_staff_token: "staff-token-h65",
				dente_clinic_token: "clinic-token-fallback",
			}),
		});

		const calls: Array<{ url: string; auth: string | undefined }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({
				url: String(input),
				auth: readHeaderValue(init?.headers, "Authorization"),
			});
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						items: [
							{
								jobId: "job-1",
								clinicId: "clinic-1",
								targetPatientId: "patient-1",
								studyId: "study-arch-1",
								operation: "cold_archive",
								coldState: "archived",
								queueState: "completed",
								sha256: "abc123",
								attempts: 1,
								nextRetryAt: "2026-08-26T00:00:00.000Z",
								lastError: null,
								scoutSizeBytes: 24576,
								originalSizeBytes: 185400000,
								createdAt: "2026-08-25T10:00:00.000Z",
								updatedAt: "2026-08-25T10:05:00.000Z",
							},
						],
						nextCursor: "cursor-next-1",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const page = await fetchColdMediaStatusApi({
			state: "completed",
			limit: 25,
			cursor: "cursor-0",
		});
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.url, "/api/imaging/cold-media/status?state=completed&limit=25&cursor=cursor-0");
		assert.equal(calls[0]?.auth, "Bearer staff-token-h65");
		assert.equal(page.nextCursor, "cursor-next-1");
		assert.equal(page.items.length, 1);
		assert.equal(page.items[0]?.studyId, "study-arch-1");
		assert.equal(page.items[0]?.coldState, "archived");

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Холодное хранилище недоступно" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() => fetchColdMediaStatusApi({ limit: 10 }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 503,
		);
	});

	it("2. fetchStudyColdStatusApi & hydrateStudyMediaApi use clinicToken fallback, UUIDv7 Idempotency-Key, and reject invalid envelopes", async () => {
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: createMemoryStorage({
				dente_clinic_token: "clinic-only-token",
			}),
		});

		const requests: Array<{
			url: string;
			method: string;
			auth: string | undefined;
			idempotencyKey: string | undefined;
			body: string | undefined;
		}> = [];

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			requests.push({
				url,
				method,
				auth: readHeaderValue(init?.headers, "Authorization"),
				idempotencyKey: readHeaderValue(init?.headers, "Idempotency-Key"),
				body: typeof init?.body === "string" ? init.body : undefined,
			});

			if (url.endsWith("/cold-status")) {
				return new Response(
					JSON.stringify({
						success: true,
						data: {
							studyId: "study/special",
							organizationId: DEMO_SHOWCASE_ORG_ID,
							patientId: "patient-1",
							coldState: "archived",
							queueState: "completed",
							jobId: "job-77",
							sha256: "deadbeef",
							attempts: 1,
							nextRetryAt: null,
							lastError: null,
							localOriginalAvailable: false,
							localOriginalPath: null,
							scoutAvailable: true,
							scoutRelativePath: "scouts/study.webp",
							scoutSizeBytes: 18432,
							originalSizeBytes: 120000000,
							archivedAt: "2026-08-25T11:00:00.000Z",
							hydratedAt: null,
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			return new Response(
				JSON.stringify({
					success: true,
					data: {
						action: "hydrate",
						studyId: "study/special",
						hydrated: true,
						coldState: "hydrated",
						queueState: "completed",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const coldStatus = await fetchStudyColdStatusApi("study/special");
		assert.equal(coldStatus.coldState, "archived");
		assert.equal(coldStatus.localOriginalAvailable, false);
		assert.equal(coldStatus.scoutAvailable, true);

		const hydrateRes = await hydrateStudyMediaApi("study/special", { action: "hydrate" });
		assert.equal(hydrateRes.hydrated, true);
		assert.equal(hydrateRes.coldState, "hydrated");

		assert.equal(requests.length, 2);
		assert.equal(requests[0]?.url, "/api/imaging/studies/study%2Fspecial/cold-status");
		assert.equal(requests[0]?.auth, "Bearer clinic-only-token");
		assert.equal(requests[1]?.url, "/api/imaging/studies/study%2Fspecial/hydrate");
		assert.equal(requests[1]?.method, "POST");
		assert.equal(requests[1]?.auth, "Bearer clinic-only-token");
		assert.ok(UUIDV7_RE.test(requests[1]?.idempotencyKey ?? ""), "Must send UUIDv7 Idempotency-Key");
		assert.deepEqual(JSON.parse(requests[1]?.body ?? "{}"), {
			action: "hydrate",
		});

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ success: true, data: { invalid: true } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() => fetchStudyColdStatusApi("study-bad"),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});

	it("3. fetchImagingStudiesApi propagates query filters and throws on non-OK HTTP status (never silent [])", async () => {
		const validUuid = "02b00000-0000-0000-0000-000000000099";
		const seenUrls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			seenUrls.push(String(input));
			return new Response(
				JSON.stringify({
					success: true,
					data: { items: [{ ...makeSampleStudy(validUuid), coldState: "hot" }] },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const list = await fetchImagingStudiesApi({ patientId: "p-42", limit: 30 });
		assert.equal(list.length, 1);
		assert.equal(list[0]?.id, validUuid);
		assert.equal(seenUrls[0], "/api/imaging/studies?patientId=p-42&limit=30");

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Forbidden" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() => fetchImagingStudiesApi({ patientId: "p-42" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});

	it("4. RadiologyStudyRow keeps 0px cold noise for hot studies and renders Secondary hydrate CTA for archived studies", () => {
		const study = makeSampleStudy("study-ui-1");
		const hotStatus: ColdStudyStatusDto = {
			studyId: study.id,
			organizationId: DEMO_SHOWCASE_ORG_ID,
			patientId: study.patientId,
			coldState: "hot",
			queueState: null,
			jobId: null,
			sha256: null,
			attempts: 0,
			nextRetryAt: null,
			lastError: null,
			localOriginalAvailable: true,
			localOriginalPath: "/media/ct.dcm",
			scoutAvailable: false,
			scoutRelativePath: null,
			scoutSizeBytes: null,
			originalSizeBytes: 185400000,
			archivedAt: null,
			hydratedAt: null,
		};

		const hotHtml = renderToStaticMarkup(
			<table>
				<tbody>
					<RadiologyStudyRow
						study={study}
						coldStatus={hotStatus}
						onControlBinding={() => undefined}
						onHydrateStudy={() => undefined}
					/>
				</tbody>
			</table>,
		);
		assert.ok(!hotHtml.includes("badge-cold-state-study-ui-1"), "Hot study must have 0px cold-state badge");
		assert.ok(!hotHtml.includes("btn-hydrate-study-study-ui-1"), "Hot study must not show hydrate button");

		const archivedStatus: ColdStudyStatusDto = {
			...hotStatus,
			coldState: "archived",
			localOriginalAvailable: false,
			scoutAvailable: true,
		};
		const archivedHtml = renderToStaticMarkup(
			<table>
				<tbody>
					<RadiologyStudyRow
						study={study}
						coldStatus={archivedStatus}
						onControlBinding={() => undefined}
						onHydrateStudy={() => undefined}
					/>
				</tbody>
			</table>,
		);
		assert.ok(archivedHtml.includes("badge-cold-state-study-ui-1"));
		assert.ok(archivedHtml.includes("В холодном архиве"));
		assert.ok(archivedHtml.includes("btn-hydrate-study-study-ui-1"));
		assert.ok(archivedHtml.includes("Восстановить"));

		const hydratingBtnHtml = renderToStaticMarkup(
			<table>
				<tbody>
					<RadiologyStudyRow
						study={study}
						coldStatus={archivedStatus}
						isHydrating={true}
						onControlBinding={() => undefined}
						onHydrateStudy={() => undefined}
					/>
				</tbody>
			</table>,
		);
		const hydrateBtnTags = findButtonTags(hydratingBtnHtml).filter((tag) =>
			tag.includes("btn-hydrate-study-study-ui-1"),
		);
		assert.equal(hydrateBtnTags.length, 1);
		assert.equal(hasDisabledAttrOnTag(hydrateBtnTags[0] ?? ""), true);

		const hydratingStateHtml = renderToStaticMarkup(
			<table>
				<tbody>
					<RadiologyStudyRow
						study={study}
						coldStatus={{ ...archivedStatus, coldState: "hydrating" }}
						onControlBinding={() => undefined}
						onHydrateStudy={() => undefined}
					/>
				</tbody>
			</table>,
		);
		assert.ok(hydratingStateHtml.includes("Загрузка оригинала..."));
	});

	it("5. integrationsApi VK client sends strict { recipientId, message } payload and VkChannelPanel renders canonical webhook without /api/vk/callback", async () => {
		const postedBodies: Array<{ url: string; body: unknown }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url === "/api/vk/bot/settings") {
				return new Response(
					JSON.stringify({
						success: true,
						data: {
							configured: true,
							groupId: "987654",
							confirmationCode: "cf-code",
							webhookUrl: "https://clinic.dente.ru/api/public/org-1/vk/webhook",
							isEnabled: true,
							isActive: true,
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			const parsedBody: unknown =
				typeof init?.body === "string"
					? JSON.parse(init.body)
					: {};
			postedBodies.push({ url, body: parsedBody });
			return new Response(JSON.stringify({ success: true, data: { sent: true } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const settings = await fetchVkBotSettings();
		assert.equal(settings.groupId, "987654");
		assert.equal(settings.webhookUrl, "https://clinic.dente.ru/api/public/org-1/vk/webhook");

		await sendVkTestMessage({ peerId: "vk-user-42", message: "Проверка связи" });
		assert.equal(postedBodies.length, 1);
		assert.equal(postedBodies[0]?.url, "/api/vk/bot/test-message");
		assert.deepEqual(postedBodies[0]?.body, {
			recipientId: "vk-user-42",
			message: "Проверка связи",
		});
		const sentBody = postedBodies[0]?.body;
		assert.equal(
			typeof sentBody === "object" && sentBody !== null && "peerId" in sentBody,
			false,
		);

		const queryClient = new QueryClient();
		const panelHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<VkChannelPanel publicWebhookBaseUrl="https://crm.dente.example" />
			</QueryClientProvider>,
		);
		assert.ok(!panelHtml.includes("/api/vk/callback"), "Dead /api/vk/callback URL must not appear in VkChannelPanel");
		assert.ok(panelHtml.includes("ВКонтакте"));
	});

	it("6. resolveArtAssetUrl preserves clean URL with ATMOSPHERE_GALLERY_BASE_PREFIX (/api/public/atmosphere/)", () => {
		assert.equal(ATMOSPHERE_GALLERY_BASE_PREFIX, "/api/public/atmosphere/");
		assert.equal(
			resolveArtAssetUrl(
				{
					avif: "/nature/morning.avif",
					sourceBase: ATMOSPHERE_GALLERY_BASE_PREFIX,
				},
				true,
			),
			"/api/public/atmosphere/nature/morning.avif",
		);
		assert.equal(
			resolveArtAssetUrl(
				{
					avif: "nature/morning.avif",
					sourceBase: ATMOSPHERE_GALLERY_BASE_PREFIX,
				},
				true,
			),
			"/api/public/atmosphere/nature/morning.avif",
		);
	});

	it("7. fetchAnonymizedStudyDicomApi rejects non-UUID locally, parses 200 metadata headers, and throws typed HttpResponseError on 422", async () => {
		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			return new Response(new Uint8Array([1, 2, 3]), {
				status: 200,
				headers: {
					"Content-Type": "application/dicom",
					"Content-Disposition": 'attachment; filename="anonymized_cbct.dcm"',
					"X-Dente-Anonymized-Tags-Count": "14",
					"X-Dente-Burned-In-Annotation": "YES",
				},
			});
		}) as typeof fetch;

		await assert.rejects(
			() => fetchAnonymizedStudyDicomApi("local-folder-id"),
			/Обезличенная копия DICOM доступна/,
		);
		assert.equal(fetchCalls, 0);

		const studyUuid = "0195f1a0-0000-7000-8000-000000000999";
		const okRes = await fetchAnonymizedStudyDicomApi(studyUuid);
		assert.equal(fetchCalls, 1);
		assert.equal(okRes.filename, "anonymized_cbct.dcm");
		assert.equal(okRes.strippedTagsCount, 14);
		assert.equal(okRes.hasBurnedInAnnotation, true);
		assert.equal(okRes.blob.size, 3);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Файл повреждён" }), {
				status: 422,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(
			() => fetchAnonymizedStudyDicomApi(studyUuid),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 422 &&
				err.message.includes("Файл повреждён"),
		);
	});
});
