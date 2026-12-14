import multipart from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import { safeLogError } from "../observability/logger.js";
import {
	isValidLanProbeOrigin,
	signPhotoBridgeLanOrigin,
	verifyPhotoBridgeLanOrigin,
} from "./photoBridgeModules/photoBridgeCrypto.js";
import { registerPhotoBridgeSessionRoutes } from "./photoBridgeModules/photoBridgeSessionRoutes.js";
import { sessionsMap } from "./photoBridgeModules/photoBridgeSessionStore.js";
import { registerPhotoBridgeTransportRoutes } from "./photoBridgeModules/photoBridgeTransportRoutes.js";
import {
	MAX_PHOTO_UPLOAD_BYTES,
	type PhotoBridgeSession,
	type PhotoBridgeSessionSlot,
	type PhotoBridgeUploadedItem,
} from "./photoBridgeModules/photoBridgeTypes.js";
import { registerPhotoBridgeUploadRoute } from "./photoBridgeModules/photoBridgeUploadRoute.js";

export {
	isValidLanProbeOrigin,
	signPhotoBridgeLanOrigin,
	verifyPhotoBridgeLanOrigin,
	sessionsMap,
};
export type {
	PhotoBridgeSession,
	PhotoBridgeSessionSlot,
	PhotoBridgeUploadedItem,
};

export function registerPhotoBridgeRoutes(app: FastifyInstance) {
	// Автоочистка просроченных токенов каждые 5 минут с очисткой при остановке Fastify
	const cleanupTimer = setInterval(() => {
		sessionsMap.pruneExpired();
	}, 5 * 60 * 1000);
	cleanupTimer.unref();
	app.addHook("onClose", async () => {
		clearInterval(cleanupTimer);
	});

	// Если @fastify/multipart ещё не зарегистрирован (например, в изолированных тестах),
	// подключаем потоковый multipart-парсер вместо ручного разбора boundary.
	if (!app.hasContentTypeParser("multipart/form-data")) {
		app.register(multipart, {
			limits: {
				files: 1,
				fields: 20,
				fieldSize: 64 * 1024,
				fileSize: MAX_PHOTO_UPLOAD_BYTES,
			},
		});
	}

	// Добавляем потоковую поддержку raw-бинарных тел изображений без буферизации в RAM
	const binaryTypes = [
		"image/jpeg",
		"image/png",
		"image/webp",
		"image/heic",
		"image/heif",
		"application/octet-stream",
	];
	for (const ct of binaryTypes) {
		try {
			if (!app.hasContentTypeParser(ct)) {
				app.addContentTypeParser(ct, (_req, payload, done) => {
					done(null, payload);
				});
			}
		} catch (err) {
			app.log.debug(
				{ contentType: ct, err: safeLogError(err) },
				"[photo-bridge] Content-type parser registration skipped",
			);
		}
	}

	registerPhotoBridgeSessionRoutes(app);
	registerPhotoBridgeTransportRoutes(app);
	registerPhotoBridgeUploadRoute(app);
}
