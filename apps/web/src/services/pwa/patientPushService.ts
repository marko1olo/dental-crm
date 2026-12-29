import { z } from "zod";
import {
	ApkBuildStatusSchema,
	CLINIC_SLUG_REGEX,
	formatShortEntityCode,
	generateUuidV7,
} from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler.js";
import { clientLogger } from "../logging/clientLogger";

const PushSubscribeResponseSchema = z
	.object({
		vapidPublicKey: z.string().nullable().optional(),
	})
	.passthrough();

const PushRevokeResponseSchema = z
	.object({
		revokedCount: z.number().int().nonnegative().optional(),
	})
	.passthrough();

export const ClinicGetAppInfoSchema = z
	.object({
		clinicSlug: z.string().min(1),
		appName: z.string().min(1),
		shortName: z.string().min(1),
		themeColor: z.string().min(4),
		backgroundColor: z.string().min(4),
		manifestUrl: z.string().min(1),
		portalStartUrl: z.string().min(1),
		icon180Url: z.string().min(1),
		icon192Url: z.string().min(1),
		rustoreUrl: z.string().nullable(),
		apkBuildStatus: ApkBuildStatusSchema,
		apkDownloadReady: z.boolean(),
		vapidPublicKey: z.string().nullable().optional(),
		iosInstallSteps: z.array(z.string()),
		androidInstallSteps: z.array(z.string()),
		tableTentPayload: z.object({
			qrTargetUrl: z.string(),
			headline: z.string(),
			subtitle: z.string(),
		}),
	})
	.passthrough();

export type ClinicGetAppInfo = z.infer<typeof ClinicGetAppInfoSchema>;

export interface PortalInstallEnvironment {
	readonly isIosSafari: boolean;
	readonly isAndroid: boolean;
	readonly isStandalone: boolean;
	readonly pushSupported: boolean;
	readonly notificationPermission: NotificationPermission | "unsupported";
}

export interface RegisterPatientPushInput {
	readonly clinicSlug: string;
	readonly portalToken: string;
	readonly endpoint: string;
	readonly p256dh: string;
	readonly auth: string;
}

export interface EnablePatientWebPushInput {
	readonly clinicSlug: string;
	readonly portalToken: string;
	readonly vapidPublicKey?: string | null | undefined;
}

export interface PatientPushActionResult {
	readonly ok: boolean;
	readonly vapidPublicKey?: string | null | undefined;
	readonly endpoint?: string | undefined;
	readonly revokedCount?: number | undefined;
	readonly permissionDenied?: boolean | undefined;
	readonly error?: string | undefined;
}

export interface ClinicGetAppFetchResult {
	readonly ok: boolean;
	readonly data?: ClinicGetAppInfo | undefined;
	readonly notConfigured?: boolean | undefined;
	readonly error?: string | undefined;
}

const PORTAL_PATH_SLUG_REGEX = /^\/p\/([a-z][a-z0-9_-]{1,40})(?:\/|$)/i;

export function resolvePortalClinicSlug(params: {
	readonly explicitSlug?: string | null | undefined;
	readonly organizationId?: string | null | undefined;
	readonly pathname?: string | undefined;
	readonly search?: string | undefined;
}): string | null {
	if (params.explicitSlug && CLINIC_SLUG_REGEX.test(params.explicitSlug.trim())) {
		return params.explicitSlug.trim();
	}

	const path =
		params.pathname ??
		(typeof window !== "undefined" ? window.location.pathname : "");
	const pathMatch = PORTAL_PATH_SLUG_REGEX.exec(path);
	if (pathMatch?.[1] && CLINIC_SLUG_REGEX.test(pathMatch[1].toLowerCase())) {
		return pathMatch[1].toLowerCase();
	}

	const searchStr =
		params.search ??
		(typeof window !== "undefined" ? window.location.search : "");
	if (searchStr) {
		const qs = new URLSearchParams(searchStr);
		const rawQuerySlug = (
			qs.get("clinicSlug") ??
			qs.get("slug") ??
			qs.get("clinic") ??
			""
		)
			.trim()
			.toLowerCase();
		if (rawQuerySlug && CLINIC_SLUG_REGEX.test(rawQuerySlug)) {
			return rawQuerySlug;
		}
	}

	const orgId = (params.organizationId ?? "").trim();
	const orgCode = formatShortEntityCode(orgId, 8).toLowerCase();
	if (orgId.length >= 8 && orgCode.length > 0) {
		const candidate = `clinic-${orgCode}`;
		if (CLINIC_SLUG_REGEX.test(candidate)) {
			return candidate;
		}
	}
	return null;
}

export function detectPortalInstallEnvironment(): PortalInstallEnvironment {
	if (typeof window === "undefined" || typeof navigator === "undefined") {
		return {
			isIosSafari: false,
			isAndroid: false,
			isStandalone: false,
			pushSupported: false,
			notificationPermission: "unsupported",
		};
	}

	const ua = navigator.userAgent || "";
	const isTouchMac =
		navigator.platform === "MacIntel" &&
		typeof navigator.maxTouchPoints === "number" &&
		navigator.maxTouchPoints > 1;
	const isIosDevice = (/iPad|iPhone|iPod/.test(ua) || isTouchMac) && !("MSStream" in window);
	const isThirdPartyIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(ua);
	const isIosSafari = isIosDevice && !isThirdPartyIosBrowser;
	const isAndroid = /Android/i.test(ua);

	const navStandalone =
		"standalone" in navigator &&
		Reflect.get(navigator, "standalone") === true;
	const displayStandalone =
		typeof window.matchMedia === "function" &&
		window.matchMedia("(display-mode: standalone)").matches;
	const isStandalone = Boolean(navStandalone || displayStandalone);

	const pushSupported =
		"serviceWorker" in navigator &&
		"PushManager" in window &&
		"Notification" in window;
	const notificationPermission: NotificationPermission | "unsupported" =
		"Notification" in window ? Notification.permission : "unsupported";

	return {
		isIosSafari,
		isAndroid,
		isStandalone,
		pushSupported,
		notificationPermission,
	};
}

function upsertHeadLink(rel: string, href: string, sizes?: string): void {
	if (typeof document === "undefined" || !document.head) return;
	const selector = sizes
		? `link[rel="${rel}"][sizes="${sizes}"]`
		: `link[rel="${rel}"][data-dente-pwa="true"]`;
	let el = document.head.querySelector(selector);
	if (!el || (typeof HTMLLinkElement !== "undefined" && !(el instanceof HTMLLinkElement))) {
		el = document.createElement("link");
		el.setAttribute("rel", rel);
		el.setAttribute("data-dente-pwa", "true");
		if (sizes) {
			el.setAttribute("sizes", sizes);
		}
		document.head.appendChild(el);
	}
	el.setAttribute("href", href);
}

function upsertHeadMeta(name: string, content: string): void {
	if (typeof document === "undefined" || !document.head) return;
	let el = document.head.querySelector(`meta[name="${name}"]`);
	if (!el || (typeof HTMLMetaElement !== "undefined" && !(el instanceof HTMLMetaElement))) {
		el = document.createElement("meta");
		el.setAttribute("name", name);
		el.setAttribute("data-dente-pwa", "true");
		document.head.appendChild(el);
	}
	el.setAttribute("content", content);
}

export function syncClinicPwaHeadMeta(info: Pick<
	ClinicGetAppInfo,
	"appName" | "shortName" | "themeColor" | "manifestUrl" | "icon180Url"
>): void {
	upsertHeadLink("manifest", info.manifestUrl);
	upsertHeadLink("apple-touch-icon", info.icon180Url, "180x180");
	upsertHeadMeta("apple-mobile-web-app-capable", "yes");
	upsertHeadMeta("apple-mobile-web-app-title", info.shortName);
	upsertHeadMeta("apple-mobile-web-app-status-bar-style", "default");
	upsertHeadMeta("theme-color", info.themeColor);
	if (typeof document !== "undefined" && info.appName) {
		document.title = info.appName;
	}
}

export async function fetchClinicGetAppInfo(
	clinicSlug: string,
	signal?: AbortSignal,
): Promise<ClinicGetAppFetchResult> {
	try {
		const res = await fetch(
			`/api/portal/${encodeURIComponent(clinicSlug)}/get-app`,
			{
				method: "GET",
				headers: { Accept: "application/json" },
				...(signal ? { signal } : {}),
			},
		);

		if (!res.ok) {
			if (res.status === 404) {
				return { ok: false, notConfigured: true };
			}
			const errPayload = await readApiErrorPayload(res);
			return {
				ok: false,
				error: extractErrorMessageFromPayload(
					errPayload,
					"Не удалось загрузить настройки приложения клиники.",
					res.status,
				),
			};
		}

		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const parsed = ClinicGetAppInfoSchema.safeParse(unwrapped);
		if (!parsed.success) {
			clientLogger.warn("[patientPushService] Invalid get-app payload", {
				issues: parsed.error.issues,
			});
			return {
				ok: false,
				error: "Сервер вернул некорректные параметры приложения клиники.",
			};
		}
		return { ok: true, data: parsed.data };
	} catch (err) {
		if (err instanceof DOMException && err.name === "AbortError") {
			return { ok: false };
		}
		clientLogger.warn("[patientPushService] fetchClinicGetAppInfo failed", {
			clinicSlug,
			error: String(err),
		});
		return {
			ok: false,
			error: "Сетевая ошибка при загрузке настроек приложения.",
		};
	}
}

export async function registerPatientServiceWorker(
	clinicSlug: string,
): Promise<ServiceWorkerRegistration | null> {
	if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
		return null;
	}
	const targetScope = `/p/${clinicSlug}/`;
	const currentPath = typeof window !== "undefined" ? window.location.pathname : "";
	const scopeToUse = currentPath.startsWith(targetScope) ? targetScope : "/";
	try {
		return await navigator.serviceWorker.register("/sw-patient.js", {
			scope: scopeToUse,
		});
	} catch (err) {
		clientLogger.warn("[patientPushService] SW registration failed", {
			clinicSlug,
			scopeToUse,
			error: String(err),
		});
		return null;
	}
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
	const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
	const rawData = atob(base64);
	const buffer = new ArrayBuffer(rawData.length);
	const outputArray = new Uint8Array(buffer);
	for (let i = 0; i < rawData.length; i += 1) {
		outputArray[i] = rawData.charCodeAt(i);
	}
	return outputArray;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
	if (!buf) return "";
	const bytes = new Uint8Array(buf);
	let binary = "";
	for (let i = 0; i < bytes.byteLength; i += 1) {
		const byte = bytes[i];
		if (byte !== undefined) {
			binary += String.fromCharCode(byte);
		}
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function subscribePatientWebPush(
	input: RegisterPatientPushInput,
): Promise<PatientPushActionResult> {
	try {
		const res = await fetch(
			`/api/portal/${encodeURIComponent(input.clinicSlug)}/push/subscribe`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${input.portalToken}`,
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify({
					platform: "webpush",
					endpoint: input.endpoint,
					p256dh: input.p256dh,
					auth: input.auth,
					userAgent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 250) : undefined,
				}),
			},
		);

		if (!res.ok) {
			const errPayload = await readApiErrorPayload(res);
			return {
				ok: false,
				error: extractErrorMessageFromPayload(
					errPayload,
					"Не удалось подключить уведомления о визите.",
					res.status,
				),
			};
		}

		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const parsed = PushSubscribeResponseSchema.safeParse(unwrapped);
		if (!parsed.success) {
			clientLogger.warn("[patientPushService] Invalid subscribe response", {
				issues: parsed.error.issues,
			});
			return {
				ok: false,
				error: "Сервер вернул некорректный ответ при подключении уведомлений.",
			};
		}
		return {
			ok: true,
			endpoint: input.endpoint,
			vapidPublicKey: parsed.data.vapidPublicKey ?? null,
		};
	} catch (err) {
		clientLogger.warn("[patientPushService] subscribePatientWebPush failed", {
			error: String(err),
		});
		return {
			ok: false,
			error: "Не удалось подключиться к серверу для включения уведомлений.",
		};
	}
}

export async function enablePatientWebPush(
	input: EnablePatientWebPushInput,
): Promise<PatientPushActionResult> {
	if (
		typeof window === "undefined" ||
		typeof navigator === "undefined" ||
		!("Notification" in window) ||
		!("serviceWorker" in navigator) ||
		!("PushManager" in window)
	) {
		return {
			ok: false,
			error: "Ваш браузер не поддерживает уведомления о визитах.",
		};
	}

	if (!input.portalToken) {
		return {
			ok: false,
			error: "Войдите в личный кабинет по номеру телефона, чтобы включить напоминания.",
		};
	}

	const permission = await Notification.requestPermission();
	if (permission !== "granted") {
		return {
			ok: false,
			permissionDenied: permission === "denied",
			error:
				permission === "denied"
					? "Уведомления запрещены в настройках браузера."
					: "Вы отменили запрос на показ уведомлений.",
		};
	}

	const registration = await registerPatientServiceWorker(input.clinicSlug);
	if (!registration || !registration.pushManager) {
		return {
			ok: false,
			error: "Не удалось подготовить устройство к получению уведомлений.",
		};
	}

	try {
		let subscription = await registration.pushManager.getSubscription();
		if (!subscription) {
			const appKey = input.vapidPublicKey?.trim();
			if (!appKey) {
				return {
					ok: false,
					error: "Клиника ещё не завершила настройку уведомлений для приложения.",
				};
			}
			subscription = await registration.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: urlBase64ToUint8Array(appKey),
			});
		}

		const subJson = subscription.toJSON();
		const p256dh =
			subJson.keys?.p256dh ||
			arrayBufferToBase64Url(subscription.getKey("p256dh"));
		const auth =
			subJson.keys?.auth ||
			arrayBufferToBase64Url(subscription.getKey("auth"));

		if (!subscription.endpoint || !p256dh || !auth) {
			return {
				ok: false,
				error: "Браузер не выдал ключи безопасности для уведомлений.",
			};
		}

		return await subscribePatientWebPush({
			clinicSlug: input.clinicSlug,
			portalToken: input.portalToken,
			endpoint: subscription.endpoint,
			p256dh,
			auth,
		});
	} catch (err) {
		clientLogger.warn("[patientPushService] enablePatientWebPush failed", {
			clinicSlug: input.clinicSlug,
			error: String(err),
		});
		return {
			ok: false,
			error: "Не удалось включить уведомления о визите. Попробуйте ещё раз.",
		};
	}
}

export async function getActivePatientPushEndpoint(
	clinicSlug?: string | null,
): Promise<string | null> {
	if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
		return null;
	}
	try {
		const scopeUrl = clinicSlug ? `/p/${clinicSlug}/` : undefined;
		const reg =
			(scopeUrl ? await navigator.serviceWorker.getRegistration(scopeUrl) : undefined) ??
			(await navigator.serviceWorker.getRegistration());
		const sub = await reg?.pushManager?.getSubscription();
		return sub?.endpoint ?? null;
	} catch (err) {
		clientLogger.warn("[patientPushService] getActivePatientPushEndpoint failed", {
			error: String(err),
		});
		return null;
	}
}

export async function unsubscribePatientWebPush(params: {
	readonly clinicSlug?: string | null | undefined;
	readonly portalToken: string;
	readonly endpoint?: string | undefined;
}): Promise<PatientPushActionResult> {
	let resolvedEndpoint = params.endpoint;
	if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
		try {
			const scopeUrl = params.clinicSlug ? `/p/${params.clinicSlug}/` : undefined;
			const reg =
				(scopeUrl ? await navigator.serviceWorker.getRegistration(scopeUrl) : undefined) ??
				(await navigator.serviceWorker.getRegistration());
			const sub = await reg?.pushManager?.getSubscription();
			if (sub) {
				if (!resolvedEndpoint) {
					resolvedEndpoint = sub.endpoint;
				}
				await sub.unsubscribe();
			}
		} catch (err) {
			clientLogger.warn("[patientPushService] Browser push unsubscribe failed", {
				error: String(err),
			});
		}
	}

	try {
		const useClinicEndpoint = Boolean(params.clinicSlug && resolvedEndpoint);
		const url = useClinicEndpoint
			? `/api/portal/${encodeURIComponent(params.clinicSlug ?? "")}/push/unsubscribe`
			: "/api/portal/push-subscriptions";
		const res = await fetch(url, {
			method: useClinicEndpoint ? "POST" : "DELETE",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${params.portalToken}`,
				...(useClinicEndpoint ? { "Idempotency-Key": generateUuidV7() } : {}),
			},
			body: JSON.stringify(resolvedEndpoint ? { endpoint: resolvedEndpoint } : {}),
		});

		if (!res.ok) {
			const errPayload = await readApiErrorPayload(res);
			return {
				ok: false,
				error: extractErrorMessageFromPayload(
					errPayload,
					"Не удалось отключить уведомления о визите.",
					res.status,
				),
			};
		}

		const raw: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(raw);
		const parsed = PushRevokeResponseSchema.safeParse(unwrapped);
		if (!parsed.success) {
			clientLogger.warn("[patientPushService] Invalid revoke response", {
				issues: parsed.error.issues,
			});
			return {
				ok: false,
				error: "Сервер вернул некорректный ответ при отключении уведомлений.",
			};
		}
		return {
			ok: true,
			revokedCount: parsed.data.revokedCount ?? 0,
		};
	} catch (err) {
		clientLogger.warn("[patientPushService] unsubscribePatientWebPush failed", {
			error: String(err),
		});
		return {
			ok: false,
			error: "Сетевая ошибка при отключении уведомлений.",
		};
	}
}

export async function unsubscribePatientWebPushOnLogout(params: {
	readonly clinicSlug?: string | null | undefined;
	readonly portalToken: string;
	readonly endpoint?: string | undefined;
}): Promise<PatientPushActionResult> {
	if (
		typeof navigator !== "undefined" &&
		"serviceWorker" in navigator &&
		navigator.serviceWorker.controller
	) {
		navigator.serviceWorker.controller.postMessage({ type: "DENTE_PORTAL_LOGOUT" });
	}
	if (typeof window !== "undefined" && window.localStorage && params.clinicSlug) {
		try {
			window.localStorage.removeItem(`dente_portal_outbox_v1:${params.clinicSlug}`);
		} catch (err) {
			clientLogger.warn("[patientPushService] Failed to clear portal outbox on logout", {
				error: String(err),
			});
		}
	}
	return unsubscribePatientWebPush(params);
}
