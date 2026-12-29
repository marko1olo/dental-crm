import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
	ANDROID_PACKAGE_ID_REGEX,
	CLINIC_SLUG_REGEX,
	HEX_COLOR_REGEX,
	type ApkBuildStatus,
} from "@dental/shared";
import { withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { clinicMobileApps } from "../../db/schema/index.js";
import { encryptSecretWithKeyRing } from "../../security/keyRing.js";
import { WhiteLabelDomainError } from "./errors.js";
import { getWhitelabelStorageDir } from "./iconSlicerService.js";

const KEYSTORE_KEYRING_PURPOSE = "apk_signing_keystore";

export const ApkBuildInputSchema = z.object({
	androidPackageId: z.string().regex(ANDROID_PACKAGE_ID_REGEX),
	clinicSlug: z.string().regex(CLINIC_SLUG_REGEX),
	appName: z.string().min(2).max(40),
	shortName: z.string().min(2).max(16),
	themeColor: z.string().regex(HEX_COLOR_REGEX),
	backgroundColor: z.string().regex(HEX_COLOR_REGEX),
	originHost: z.string().min(3).max(200),
	versionCode: z.number().int().min(1).default(1),
	versionName: z.string().min(1).max(32).default("1.0.0"),
}).strict();

export type ApkBuildSpec = z.infer<typeof ApkBuildInputSchema>;

function escapeXmlValue(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

export function buildTwaGradleArtifacts(spec: ApkBuildSpec): {
	twaManifestJson: string;
	androidManifestXml: string;
	assetLinksJson: string;
	specSha256: string;
} {
	const validated = ApkBuildInputSchema.parse(spec);
	const safeAppName = escapeXmlValue(validated.appName);
	const safeShortName = escapeXmlValue(validated.shortName);
	const safeHost = escapeXmlValue(validated.originHost);
	const safePackage = escapeXmlValue(validated.androidPackageId);

	const twaManifestJson = JSON.stringify(
		{
			packageId: validated.androidPackageId,
			host: validated.originHost,
			name: validated.appName,
			launcherName: validated.shortName,
			display: "standalone",
			themeColor: validated.themeColor,
			backgroundColor: validated.backgroundColor,
			startUrl: `/p/${validated.clinicSlug}/`,
			appVersionCode: validated.versionCode,
			appVersionName: validated.versionName,
			enableNotifications: true,
		},
		null,
		2,
	);

	const androidManifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${safePackage}"
    android:versionCode="${validated.versionCode}"
    android:versionName="${escapeXmlValue(validated.versionName)}">
    <application
        android:label="${safeAppName}"
        android:allowBackup="false">
        <meta-data android:name="dente_short_name" android:value="${safeShortName}" />
        <activity
            android:name="com.google.androidbrowserhelper.trusted.LauncherActivity"
            android:exported="true"
            android:label="${safeAppName}">
            <meta-data
                android:name="android.support.customtabs.trusted.DEFAULT_URL"
                android:value="https://${safeHost}/p/${escapeXmlValue(validated.clinicSlug)}/" />
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${safeHost}" android:pathPrefix="/p/${escapeXmlValue(validated.clinicSlug)}" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

	const assetLinksJson = JSON.stringify(
		[
			{
				relation: ["delegate_permission/common.handle_all_urls"],
				target: {
					namespace: "android_app",
					package_name: validated.androidPackageId,
				},
			},
		],
		null,
		2,
	);

	const specSha256 = crypto
		.createHash("sha256")
		.update(twaManifestJson)
		.update(androidManifestXml)
		.digest("hex");

	return {
		twaManifestJson,
		androidManifestXml,
		assetLinksJson,
		specSha256,
	};
}

export async function saveClinicApkSigningKeystore(params: {
	tx?: TenantDb | undefined;
	organizationId: string;
	keystoreBase64: string;
	keyAlias: string;
	keyPassword: string;
}): Promise<{ readonly hasSigningKeystore: true; readonly keyAlias: string }> {
	const raw = Buffer.from(params.keystoreBase64, "base64");
	if (raw.byteLength < 64 || raw.byteLength > 256 * 1024) {
		throw new WhiteLabelDomainError(
			400,
			"INVALID_KEYSTORE_SIZE",
			"Некорректный размер PKCS12-хранилища подписи Android.",
		);
	}
	const aad = `clinic_mobile_apps:${params.organizationId}:keystore`;
	const encKeystore = encryptSecretWithKeyRing(params.keystoreBase64, aad, {
		purpose: KEYSTORE_KEYRING_PURPOSE,
	});
	const encPassword = encryptSecretWithKeyRing(params.keyPassword, aad, {
		purpose: KEYSTORE_KEYRING_PURPOSE,
	});

	const run = async (tx: TenantDb) => {
		const [updated] = await tx
			.update(clinicMobileApps)
			.set({
				signingKeystoreEncrypted: encKeystore.payload,
				signingKeyAlias: params.keyAlias.trim().slice(0, 80),
				signingKeyPasswordEncrypted: encPassword.payload,
				updatedAt: new Date(),
			})
			.where(eq(clinicMobileApps.organizationId, params.organizationId))
			.returning({ id: clinicMobileApps.id });

		if (!updated) {
			throw new WhiteLabelDomainError(
				404,
				"MOBILE_APP_CONFIG_NOT_FOUND",
				"Сначала сохраните настройки мобильного приложения клиники.",
			);
		}
		return { hasSigningKeystore: true as const, keyAlias: params.keyAlias.trim().slice(0, 80) };
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}

export interface ApkEnqueueResult {
	status: ApkBuildStatus;
	androidPackageId: string | null;
	specStorageKey: string | null;
	specSha256: string | null;
	errorMessage: string | null;
}

export type ExternalApkRunner = (input: {
	organizationId: string;
	specDir: string;
	specSha256: string;
}) => Promise<{ readonly artifactKey: string; readonly apkSha256: string }>;

/**
 * Fail-closed Android TWA/APK queue: refuses to fabricate fake APK binaries without a signing keystore.
 */
export async function enqueueClinicApkBuild(params: {
	organizationId: string;
	originHost: string;
	androidPackageIdOverride?: string | undefined;
	externalRunner?: ExternalApkRunner | undefined;
}): Promise<ApkEnqueueResult> {
	const current = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const [row] = await tx
			.select()
			.from(clinicMobileApps)
			.where(eq(clinicMobileApps.organizationId, params.organizationId))
			.limit(1);

		if (!row) {
			throw new WhiteLabelDomainError(
				404,
				"MOBILE_APP_CONFIG_NOT_FOUND",
				"Настройки мобильного приложения клиники не найдены.",
			);
		}

		const targetPackageId = params.androidPackageIdOverride ?? row.androidPackageId;
		if (!targetPackageId || !ANDROID_PACKAGE_ID_REGEX.test(targetPackageId)) {
			throw new WhiteLabelDomainError(
				400,
				"INVALID_ANDROID_PACKAGE_ID",
				"Укажите корректный Android packageId (например, ru.clinic.patient).",
			);
		}

		const hasKeystore = Boolean(
			row.signingKeystoreEncrypted &&
				row.signingKeyAlias &&
				row.signingKeyPasswordEncrypted,
		);

		if (!hasKeystore) {
			const msg =
				"Сборка невозможна: отсутствует ключ подписи Android (PKCS12). Загрузите keystore в разделе безопасности.";
			await tx
				.update(clinicMobileApps)
				.set({
					androidPackageId: targetPackageId,
					apkBuildStatus: "signing_key_missing",
					apkLastError: msg,
					apkArtifactKey: null,
					apkSha256: null,
					updatedAt: new Date(),
				})
				.where(eq(clinicMobileApps.id, row.id));

			return {
				row,
				targetPackageId,
				hasKeystore: false,
				errorMessage: msg,
			};
		}

		const nextVersionCode = row.apkVersionCode + 1;
		await tx
			.update(clinicMobileApps)
			.set({
				androidPackageId: targetPackageId,
				apkBuildStatus: "queued",
				apkVersionCode: nextVersionCode,
				apkLastError: null,
				updatedAt: new Date(),
			})
			.where(eq(clinicMobileApps.id, row.id));

		return {
			row: { ...row, apkVersionCode: nextVersionCode },
			targetPackageId,
			hasKeystore: true,
			errorMessage: null,
		};
	});

	if (!current.hasKeystore) {
		return {
			status: "signing_key_missing",
			androidPackageId: current.targetPackageId,
			specStorageKey: null,
			specSha256: null,
			errorMessage: current.errorMessage,
		};
	}

	// Write sanitized Gradle / TWA build manifest off-TX
	const artifacts = buildTwaGradleArtifacts({
		androidPackageId: current.targetPackageId,
		clinicSlug: current.row.clinicSlug,
		appName: current.row.appName,
		shortName: current.row.shortName,
		themeColor: current.row.themeColor,
		backgroundColor: current.row.backgroundColor,
		originHost: params.originHost,
		versionCode: current.row.apkVersionCode,
		versionName: current.row.apkVersionName,
	});

	const specDir = path.resolve(
		getWhitelabelStorageDir(),
		"apk-specs",
		current.row.clinicSlug,
		`v${current.row.apkVersionCode}`,
	);
	try {
		await fs.mkdir(specDir, { recursive: true });
		await Promise.all([
			fs.writeFile(path.join(specDir, "twa-manifest.json"), artifacts.twaManifestJson, "utf8"),
			fs.writeFile(path.join(specDir, "AndroidManifest.xml"), artifacts.androidManifestXml, "utf8"),
			fs.writeFile(path.join(specDir, "assetlinks.json"), artifacts.assetLinksJson, "utf8"),
		]);
	} catch (err) {
		const msg =
			err instanceof Error
				? `Не удалось сохранить файлы сборки Android: ${err.message}`
				: "Не удалось сохранить файлы сборки Android.";
		const truncated = msg.slice(0, 480);
		await withTenantWriteCtx(params.organizationId, async (tx) => {
			await tx
				.update(clinicMobileApps)
				.set({
					apkBuildStatus: "failed",
					apkLastError: truncated,
					updatedAt: new Date(),
				})
				.where(eq(clinicMobileApps.id, current.row.id));
		});
		return {
			status: "failed",
			androidPackageId: current.targetPackageId,
			specStorageKey: null,
			specSha256: artifacts.specSha256,
			errorMessage: truncated,
		};
	}

	if (params.externalRunner) {
		try {
			const built = await params.externalRunner({
				organizationId: params.organizationId,
				specDir,
				specSha256: artifacts.specSha256,
			});
			await withTenantWriteCtx(params.organizationId, async (tx) => {
				await tx
					.update(clinicMobileApps)
					.set({
						apkBuildStatus: "ready",
						apkArtifactKey: built.artifactKey,
						apkSha256: built.apkSha256,
						apkLastError: null,
						updatedAt: new Date(),
					})
					.where(eq(clinicMobileApps.id, current.row.id));
			});
			return {
				status: "ready",
				androidPackageId: current.targetPackageId,
				specStorageKey: built.artifactKey,
				specSha256: built.apkSha256,
				errorMessage: null,
			};
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Ошибка сборочного воркера Android.";
			await withTenantWriteCtx(params.organizationId, async (tx) => {
				await tx
					.update(clinicMobileApps)
					.set({
						apkBuildStatus: "failed",
						apkLastError: msg.slice(0, 480),
						updatedAt: new Date(),
					})
					.where(eq(clinicMobileApps.id, current.row.id));
			});
			return {
				status: "failed",
				androidPackageId: current.targetPackageId,
				specStorageKey: specDir,
				specSha256: artifacts.specSha256,
				errorMessage: msg.slice(0, 480),
			};
		}
	}

	const runnerUnavailableMessage =
		`Файлы сборки Android подготовлены, но внешний сборочный сервис Android не подключён — пакет для установки не создан. Сейчас пациенты могут установить веб-приложение клиники по ссылке /p/${current.row.clinicSlug}/.`;
	await withTenantWriteCtx(params.organizationId, async (tx) => {
		await tx
			.update(clinicMobileApps)
			.set({
				apkBuildStatus: "failed",
				apkLastError: runnerUnavailableMessage,
				updatedAt: new Date(),
			})
			.where(eq(clinicMobileApps.id, current.row.id));
	});

	return {
		status: "failed",
		androidPackageId: current.targetPackageId,
		specStorageKey: `whitelabel/apk-specs/${current.row.clinicSlug}/v${current.row.apkVersionCode}`,
		specSha256: artifacts.specSha256,
		errorMessage: runnerUnavailableMessage,
	};
}
