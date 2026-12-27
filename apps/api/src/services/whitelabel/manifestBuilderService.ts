import crypto from "node:crypto";
import {
	BCP47_LOCALE_REGEX,
	getLocaleDirection,
	WebAppManifestSchema,
	type ClinicMobileAppConfig,
	type WebAppManifest,
} from "@dental/shared";

export interface BuiltManifestResponse {
	manifest: WebAppManifest;
	etag: string;
	jsonString: string;
}

export interface ClinicGetAppPayload {
	clinicSlug: string;
	appName: string;
	shortName: string;
	themeColor: string;
	backgroundColor: string;
	manifestUrl: string;
	portalStartUrl: string;
	icon180Url: string;
	icon192Url: string;
	rustoreUrl: string | null;
	apkBuildStatus: ClinicMobileAppConfig["apkBuildStatus"];
	apkDownloadReady: boolean;
	iosInstallSteps: readonly string[];
	androidInstallSteps: readonly string[];
	tableTentPayload: {
		qrTargetUrl: string;
		headline: string;
		subtitle: string;
	};
}

function normalizeManifestLang(rawLocale: string | null | undefined): string {
	const cleaned = (rawLocale ?? "").trim().replace(/_/g, "-");
	if (cleaned && BCP47_LOCALE_REGEX.test(cleaned)) {
		return cleaned;
	}
	return "ru";
}

export function buildClinicWebAppManifest(config: {
	clinicSlug: string;
	appName: string;
	shortName: string;
	themeColor: string;
	backgroundColor: string;
	manifestVersion: number;
	locale?: string | null | undefined;
}): BuiltManifestResponse {
	const basePortalPath = `/api/portal/${config.clinicSlug}`;
	const startUrl = `/p/${config.clinicSlug}/`;
	const versionQuery = `?v=${config.manifestVersion}`;
	const lang = normalizeManifestLang(config.locale);
	const dir = getLocaleDirection(lang);

	const rawManifest = {
		id: `dente-portal-${config.clinicSlug}`,
		name: config.appName.slice(0, 60),
		short_name: config.shortName.slice(0, 20),
		description: `Личный кабинет пациента клиники «${config.shortName}»`,
		start_url: startUrl,
		scope: startUrl,
		display: "standalone" as const,
		orientation: "portrait-primary" as const,
		background_color: config.backgroundColor,
		theme_color: config.themeColor,
		lang,
		dir,
		icons: [
			{
				src: `${basePortalPath}/icon-192.png${versionQuery}`,
				sizes: "192x192",
				type: "image/png" as const,
				purpose: "any" as const,
			},
			{
				src: `${basePortalPath}/icon-512.png${versionQuery}`,
				sizes: "512x512",
				type: "image/png" as const,
				purpose: "any" as const,
			},
			{
				src: `${basePortalPath}/icon-512-maskable.png${versionQuery}`,
				sizes: "512x512",
				type: "image/png" as const,
				purpose: "maskable" as const,
			},
		],
		shortcuts: [
			{
				name: "Мои визиты",
				short_name: "Визиты",
				url: `${startUrl}?tab=visits`,
			},
			{
				name: "Записаться на приём",
				short_name: "Запись",
				url: `${startUrl}?tab=booking`,
			},
		],
	};

	const manifest = WebAppManifestSchema.parse(rawManifest);
	const jsonString = JSON.stringify(manifest);
	const digest = crypto.createHash("sha256").update(jsonString).digest("hex").slice(0, 16);
	const etag = `W/"manifest-${config.clinicSlug}-v${config.manifestVersion}-${digest}"`;

	return {
		manifest,
		etag,
		jsonString,
	};
}

export function buildClinicGetAppPayload(
	config: ClinicMobileAppConfig,
	publicOrigin: string,
): ClinicGetAppPayload {
	const normalizedOrigin = publicOrigin.replace(/\/+$/, "");
	const basePortalApi = `/api/portal/${config.clinicSlug}`;
	const portalStartUrl = `${normalizedOrigin}/p/${config.clinicSlug}/`;
	const getAppUrl = `${normalizedOrigin}${basePortalApi}/get-app`;

	return {
		clinicSlug: config.clinicSlug,
		appName: config.appName,
		shortName: config.shortName,
		themeColor: config.themeColor,
		backgroundColor: config.backgroundColor,
		manifestUrl: `${basePortalApi}/manifest.webmanifest?v=${config.manifestVersion}`,
		portalStartUrl,
		icon180Url: `${basePortalApi}/icon-180.png?v=${config.manifestVersion}`,
		icon192Url: `${basePortalApi}/icon-192.png?v=${config.manifestVersion}`,
		rustoreUrl: config.rustoreUrl ?? null,
		apkBuildStatus: config.apkBuildStatus,
		apkDownloadReady: config.apkBuildStatus === "ready" && Boolean(config.apkArtifactKey),
		iosInstallSteps: [
			"Откройте ссылку клиники в Safari на iPhone или iPad (iOS 16.4+).",
			"Нажмите кнопку «Поделиться» в нижней панели браузера.",
			"Выберите «На экран «Домой»» и подтвердите установку приложения.",
		],
		androidInstallSteps: [
			"Откройте ссылку клиники в браузере Chrome на смартфоне Android.",
			"Нажмите «Установить приложение» в верхней или нижней подсказке.",
			config.rustoreUrl
				? "Либо установите официальное приложение клиники из RuStore."
				: "После установки иконка кабинета пациента появится на главном экране.",
		],
		tableTentPayload: {
			qrTargetUrl: getAppUrl,
			headline: `Приложение клиники «${config.appName}»`,
			subtitle: "Наведите камеру, чтобы следить за визитами и планами лечения без звонков.",
		},
	};
}
