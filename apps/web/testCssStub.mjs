/**
 * Заглушка для импорта файлов стилей и браузерных медиа-пакетов при запуске `node --import tsx --test`.
 *
 * ЗАЧЕМ. Тесты запускаются через `node --import tsx --test`, а node ничего не
 * знает про `import "./что-то.css"`: такой импорт падает с
 * ERR_UNKNOWN_FILE_EXTENSION и уносит ВЕСЬ файл теста, даже если проверяемая
 * функция к стилям отношения не имеет. В сборке это работает, потому что стили
 * обрабатывает vite.
 */
import { registerHooks } from "node:module";
import "tsx";
import React from "react";

process.env.NODE_ENV = process.env.NODE_ENV || "test";

globalThis.React = React;

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.endsWith(".css") || specifier.includes(".css")) {
			return {
				format: "module",
				shortCircuit: true,
				url: "data:text/javascript," + encodeURIComponent("export default {};"),
			};
		}
		if (specifier === "@cornerstonejs/dicom-image-loader") {
			return {
				format: "module",
				shortCircuit: true,
				url: "data:text/javascript," + encodeURIComponent(`
					const fileManager = {
						add: (file) => "wadouri:" + (file?.name || "image"),
						purge: () => {},
					};
					export default {
						wadouri: {
							fileManager,
						},
					};
				`),
			};
		}
		if (specifier === "@dental/shared") {
			return nextResolve(new URL("../../packages/shared/src/index.ts", import.meta.url).href, context);
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url.endsWith(".css")) {
			return {
				format: "module",
				shortCircuit: true,
				source: "export default {};",
			};
		}
		return nextLoad(url, context);
	},
});
