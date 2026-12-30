/**
 * PublicPortalSurfaceContainer.tsx
 * Isolated lazy entry for public patient/lab portals loading lightweight CSS (< 25 KB)
 * instead of the 1.4 MB workspace stylesheet bundle.
 */

import "../styles/portalLightweight.css";
import React, { Suspense, useCallback, useEffect, useState } from "react";
import { isValidUuid, publicBookingWidgetPolicyDtoSchema } from "@dental/shared";
import { isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { DenteButton } from "../components/ui/DenteButton.js";
import { isPlainRecord, unwrapApiEnvelope } from "../lib/apiResponseHandler.js";
import type { PublicPortalRoute } from "../lib/publicPortalRoute.js";
import { lazyWithRetry } from "../lib/lazyWithRetry.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import { fetchPublicBookingClinicInfoResponseApi } from "../services/portalApi.js";

const GuestLabPortal = lazyWithRetry(() =>
	import("../GuestLabPortal.js").then((m) => ({ default: m.GuestLabPortal })),
);
const PublicBookingPage = lazyWithRetry(() =>
	import("../pages/PublicBookingPage.js").then((m) => ({ default: m.PublicBookingPage })),
);
const PublicBookingWidget = lazyWithRetry(() =>
	import("../components/booking/PublicBookingWidget.js").then((m) => ({
		default: m.PublicBookingWidget,
	})),
);
const PublicBudgetSignPage = lazyWithRetry(() =>
	import("../pages/public/PublicBudgetSignPage.js").then((m) => ({ default: m.PublicBudgetSignPage })),
);
const PublicConsentSignPage = lazyWithRetry(() =>
	import("../pages/public/PublicConsentSignPage.js").then((m) => ({ default: m.PublicConsentSignPage })),
);
const PublicWarrantyVerificationPage = lazyWithRetry(() =>
	import("../pages/PublicWarrantyVerificationPage.js").then((m) => ({
		default: m.PublicWarrantyVerificationPage,
	})),
);
const PublicImplantPassportPage = lazyWithRetry(() =>
	import("../pages/PublicImplantPassportPage.js").then((m) => ({
		default: m.PublicImplantPassportPage,
	})),
);
const MobileSelfCheckinModal = lazyWithRetry(() =>
	import("../components/portal/selfCheckin/MobileSelfCheckinModal.js").then((m) => ({
		default: m.MobileSelfCheckinModal,
	})),
);
const MobilePhotoUploadPage = lazyWithRetry(() =>
	import("../components/photography/mobileBridge/MobilePhotoUploadPage.js").then((m) => ({
		default: m.MobilePhotoUploadPage,
	})),
);
const TelegramMiniAppView = lazyWithRetry(() =>
	import("../components/portal/telegramMiniApp/TelegramMiniAppView.js").then((m) => ({
		default: m.TelegramMiniAppView,
	})),
);

function KioskHost({ organizationId }: { readonly organizationId: string | null | undefined }) {
	const [kioskSessionKey, setKioskSessionKey] = useState(0);
	const handleClose = useCallback(() => {
		setKioskSessionKey((prev) => prev + 1);
		if (typeof window !== "undefined") {
			window.location.hash = organizationId
				? `#/portal/kiosk/${encodeURIComponent(organizationId)}`
				: "#/portal/kiosk";
		}
	}, [organizationId]);

	return (
		<div
			className="w-screen h-screen overflow-auto flex items-center justify-center p-2 sm:p-4"
			style={{ backgroundColor: "var(--paper-soft, var(--paper))" }}
		>
			<MobileSelfCheckinModal
				key={`kiosk-session-${kioskSessionKey}`}
				isOpen={true}
				organizationId={organizationId}
				onClose={handleClose}
			/>
		</div>
	);
}

const PortalFallback: React.FC<{ readonly label: string }> = ({ label }) => (
	<div className="min-h-screen bg-[var(--paper)] text-[var(--ink-muted)] flex items-center justify-center text-sm font-medium">
		{label}
	</div>
);

interface ResolvedEmbedClinicMeta {
	readonly organizationId: string;
	readonly clinicName?: string | undefined;
	readonly timezone?: string | undefined;
	readonly requirePhoneOtp?: boolean | undefined;
	readonly showDoctorExperience?: boolean | undefined;
	readonly showDoctorPhoto?: boolean | undefined;
	readonly allowedServicesMode?: "consultations_only" | "basic_treatments" | "all_services" | undefined;
	readonly bookingHorizonDays?: number | undefined;
	readonly honeypotSpamShield?: boolean | undefined;
}

function useResolvedPublicClinicMeta(organizationIdOrSlug: string | null) {
	const trimmedTarget = organizationIdOrSlug?.trim() ?? "";
	const isDirectUuid = isValidUuid(trimmedTarget);
	const [resolved, setResolved] = useState<ResolvedEmbedClinicMeta | null>(() =>
		isDirectUuid ? { organizationId: trimmedTarget } : null,
	);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [isNotFound, setIsNotFound] = useState(false);
	const [isLoading, setIsLoading] = useState<boolean>(() => Boolean(trimmedTarget) && !isDirectUuid);
	const [retryToken, setRetryToken] = useState(0);

	useEffect(() => {
		if (!trimmedTarget) {
			setResolved(null);
			setErrorText(null);
			setIsNotFound(false);
			setIsLoading(false);
			return;
		}
		if (isDirectUuid) {
			setResolved({ organizationId: trimmedTarget });
			setErrorText(null);
			setIsNotFound(false);
			setIsLoading(false);
			return;
		}
		const controller = new AbortController();
		setIsLoading(true);
		setErrorText(null);
		setIsNotFound(false);
		void (async () => {
			try {
				const res = await fetchPublicBookingClinicInfoResponseApi(trimmedTarget, {
					signal: controller.signal,
				});
				if (controller.signal.aborted) return;
				if (!res.ok) {
					setResolved(null);
					setIsNotFound(res.status === 404);
					setErrorText(
						res.status === 404
							? "Страница клиники не найдена. Проверьте ссылку или обратитесь в клинику."
							: "Не удалось загрузить расписание клиники. Проверьте соединение и повторите попытку.",
					);
					return;
				}
				const raw: unknown = await res.json();
				if (controller.signal.aborted) return;
				const unwrapped = unwrapApiEnvelope(raw);
				const json = isPlainRecord(unwrapped) ? unwrapped : null;
				const orgId =
					json && typeof json.organizationId === "string" && isValidUuid(json.organizationId)
						? json.organizationId
						: null;
				if (!orgId) {
					setResolved(null);
					setIsNotFound(true);
					setErrorText("Страница клиники не найдена. Проверьте ссылку или обратитесь в клинику.");
					return;
				}
				const parsedPolicy = publicBookingWidgetPolicyDtoSchema.safeParse(json?.bookingPolicy);
				const rawTz = typeof json?.timezone === "string" ? json.timezone.trim() : "";
				setResolved({
					organizationId: orgId,
					clinicName: typeof json?.name === "string" ? json.name : undefined,
					timezone: rawTz && isValidIanaTimeZone(rawTz) ? rawTz : undefined,
					...(parsedPolicy.success
						? {
								requirePhoneOtp: parsedPolicy.data.requirePhoneOtp,
								showDoctorExperience: parsedPolicy.data.showDoctorExperience,
								showDoctorPhoto: parsedPolicy.data.showDoctorPhoto,
								allowedServicesMode: parsedPolicy.data.allowedServicesMode,
								bookingHorizonDays: parsedPolicy.data.bookingHorizonDays,
								honeypotSpamShield: parsedPolicy.data.honeypotSpamShield,
							}
						: {}),
				});
			} catch (err: unknown) {
				if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn("[PublicPortalSurfaceContainer] Failed to resolve clinic slug", err);
				setResolved(null);
				setIsNotFound(false);
				setErrorText("Не удалось загрузить расписание клиники. Проверьте соединение и повторите попытку.");
			} finally {
				if (!controller.signal.aborted) setIsLoading(false);
			}
		})();
		return () => controller.abort();
	}, [trimmedTarget, isDirectUuid, retryToken]);

	const retry = useCallback(() => setRetryToken((prev) => prev + 1), []);
	return { trimmedTarget, resolved, errorText, isNotFound, isLoading, retry };
}

const EmbedBookingHost: React.FC<{ readonly organizationIdOrSlug: string | null }> = ({
	organizationIdOrSlug,
}) => {
	const { trimmedTarget, resolved, errorText, isNotFound, isLoading, retry } =
		useResolvedPublicClinicMeta(organizationIdOrSlug);

	if (!trimmedTarget) {
		return (
			<main className="w-full min-h-[160px] flex items-center justify-center p-4 text-center text-sm text-[var(--ink-muted)] bg-transparent">
				В ссылке для записи не указана клиника. Откройте страницу записи на сайте клиники.
			</main>
		);
	}
	if (isLoading) {
		return <PortalFallback label="Загрузка записи…" />;
	}
	if (errorText || !resolved) {
		return (
			<main className="w-full min-h-[160px] flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-[var(--ink)] bg-transparent">
				<p className="m-0 text-[var(--ink-muted)]">
					{errorText ?? "Страница клиники не найдена. Проверьте ссылку или обратитесь в клинику."}
				</p>
				{!isNotFound && (
					<DenteButton variant="secondary" size="sm" onClick={retry}>
						Повторить
					</DenteButton>
				)}
			</main>
		);
	}
	return (
		<main className="w-full min-h-0 bg-transparent p-0" data-embed-booking-host="true">
			<PublicBookingWidget
				organizationId={resolved.organizationId}
				embedMode="iframe"
				compact={true}
				artBackground={false}
				clinicName={resolved.clinicName}
				clinicTimezone={resolved.timezone}
				requireSmsVerification={resolved.requirePhoneOtp}
				showDoctorExperience={resolved.showDoctorExperience}
				showDoctorPhoto={resolved.showDoctorPhoto}
				allowedServicesMode={resolved.allowedServicesMode}
				bookingHorizonDays={resolved.bookingHorizonDays}
				honeypotSpamShield={resolved.honeypotSpamShield}
			/>
		</main>
	);
};

const SlugAwarePublicBookingHost: React.FC<{
	readonly organizationIdOrSlug: string | null;
	readonly defaultMode: "booking" | "cabinet";
}> = ({ organizationIdOrSlug, defaultMode }) => {
	const trimmed = organizationIdOrSlug?.trim() ?? "";
	const needsSlugLookup = Boolean(trimmed) && !isValidUuid(trimmed);
	if (!needsSlugLookup) {
		return <PublicBookingPage organizationId={organizationIdOrSlug} defaultMode={defaultMode} />;
	}
	return <ResolvedSlugPublicBookingPage slug={trimmed} defaultMode={defaultMode} />;
};

const ResolvedSlugPublicBookingPage: React.FC<{
	readonly slug: string;
	readonly defaultMode: "booking" | "cabinet";
}> = ({ slug, defaultMode }) => {
	const { resolved, errorText, isNotFound, isLoading, retry } = useResolvedPublicClinicMeta(slug);
	if (isLoading) {
		return <PortalFallback label="Загрузка страницы…" />;
	}
	if (errorText || !resolved) {
		return (
			<main
				data-testid="public-clinic-not-found"
				className="min-h-screen bg-[var(--paper)] text-[var(--ink)] flex flex-col items-center justify-center gap-3 p-6 text-center"
			>
				<h1 className="m-0 text-xl font-bold">
					{isNotFound ? "Клиника не найдена" : "Не удалось открыть страницу клиники"}
				</h1>
				<p className="m-0 max-w-md text-sm text-[var(--ink-muted)] leading-relaxed">
					{errorText ?? "Проверьте ссылку или обратитесь в клинику."}
				</p>
				{!isNotFound && (
					<DenteButton variant="secondary" size="md" onClick={retry}>
						Повторить
					</DenteButton>
				)}
			</main>
		);
	}
	return <PublicBookingPage organizationId={resolved.organizationId} defaultMode={defaultMode} />;
};

export const PublicPortalSurfaceContainer: React.FC<{ readonly route: PublicPortalRoute }> = ({ route }) => (
	<Suspense fallback={<PortalFallback label="Загрузка страницы…" />}>
		{route.kind === "embed-booking" ? (
			<EmbedBookingHost organizationIdOrSlug={route.organizationId} />
		) : route.kind === "booking" ? (
			<SlugAwarePublicBookingHost organizationIdOrSlug={route.organizationId} defaultMode="booking" />
		) : route.kind === "cabinet" ? (
			<SlugAwarePublicBookingHost organizationIdOrSlug={route.organizationId} defaultMode="cabinet" />
		) : route.kind === "kiosk" ? (
			<KioskHost organizationId={route.organizationId} />
		) : route.kind === "tgapp" ? (
			<TelegramMiniAppView
				organizationId={route.organizationId ?? null}
				patientId={route.patientId ?? null}
			/>
		) : route.kind === "budget" ? (
			<PublicBudgetSignPage token={route.token} />
		) : route.kind === "consent-sign" ? (
			<PublicConsentSignPage
				token={route.token}
				patientId={route.patientId ?? undefined}
				consentKind={route.consentKind ?? undefined}
			/>
		) : route.kind === "warranty" ? (
			<PublicWarrantyVerificationPage certificateNumber={route.certificateNumber} />
		) : route.kind === "implant-passport" ? (
			<PublicImplantPassportPage token={route.token} />
		) : route.kind === "lab-order" ? (
			<GuestLabPortal token={route.token} />
		) : (
			<MobilePhotoUploadPage tokenFromUrl={route.token} />
		)}
	</Suspense>
);

export default PublicPortalSurfaceContainer;
