/**
 * useMarketingPromos.ts — Хук управления маркетинговыми акциями клиники с персистенцией в PostgreSQL 18.
 *
 * Схема синхронизации:
 * - GET /api/marketing/promos — загрузка списка акций из PostgreSQL 18
 * - POST /api/marketing/promos — сохранение новой акции в PostgreSQL 18
 * - PATCH /api/marketing/promos/:id/status — переключение статуса акции (active / archived) в PostgreSQL 18
 */

import { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../GlobalToast";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	createMarketingPromoApi,
	fetchMarketingPromosApi,
	toggleMarketingPromoStatusApi,
} from "../../services/marketingApi";
import { DEFAULT_MARKETING_PROMOS } from "./marketingPresets";
import type { MarketingPromo } from "./marketingTypes";

export function useMarketingPromos() {
	const isDemo = isDemoShowcaseMode();
	const [promos, setPromos] = useState<readonly MarketingPromo[]>(() =>
		isDemo ? DEFAULT_MARKETING_PROMOS : [],
	);
	const [selectedPromoId, setSelectedPromoId] = useState<string>(() =>
		isDemo ? (DEFAULT_MARKETING_PROMOS[0]?.id ?? "") : "",
	);
	const [isNewModalOpen, setIsNewModalOpen] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);

	const reloadPromos = useCallback(async () => {
		setLoadError(null);
		try {
			const list = await fetchMarketingPromosApi();
			setPromos(list);
			setSelectedPromoId((prev) =>
				prev && list.some((p) => p.id === prev) ? prev : (list[0]?.id ?? ""),
			);
		} catch (err) {
			const msg =
				err instanceof Error && err.message
					? err.message
					: "Не удалось загрузить акции клиники";
			setLoadError(msg);
			clientLogger.error("[useMarketingPromos] Ошибка загрузки акций клиники:", err);
			showToast("Не удалось загрузить акции клиники", "error", 6000, {
				label: "Повторить",
				onAction: () => { void reloadPromos(); },
			});
		}
	}, []);

	// Подгрузка акций из PostgreSQL 18 при монтировании
	useEffect(() => {
		let cancelled = false;
		setLoadError(null);
		fetchMarketingPromosApi()
			.then((list) => {
				if (cancelled) return;
				setPromos(list);
				setSelectedPromoId((prev) =>
					prev && list.some((p) => p.id === prev) ? prev : (list[0]?.id ?? ""),
				);
			})
			.catch((err) => {
				if (cancelled) return;
				const msg =
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить акции клиники";
				setLoadError(msg);
				clientLogger.error("[useMarketingPromos] Ошибка загрузки акций клиники:", err);
				showToast("Не удалось загрузить акции клиники", "error", 6000, {
					label: "Повторить",
					onAction: () => { void reloadPromos(); },
				});
			});
		return () => {
			cancelled = true;
		};
	}, [reloadPromos]);

	const selectedPromo = promos.find((p) => p.id === selectedPromoId) || promos[0];

	const handleTogglePromoStatus = useCallback((promoId: string, retryKey?: string) => {
		const targetPromo = promos.find((p) => p.id === promoId);
		if (!targetPromo) return;
		const previousStatus = targetPromo.status;
		const nextStatus: MarketingPromo["status"] = previousStatus === "active" ? "archived" : "active";
		const idempotencyKey = retryKey ?? generateUuidV7();

		setPromos((prev) =>
			prev.map((p) => (p.id === promoId ? { ...p, status: nextStatus } : p)),
		);

		toggleMarketingPromoStatusApi(promoId, nextStatus, { idempotencyKey })
			.catch((err) => {
				clientLogger.error("[useMarketingPromos] Ошибка смены статуса акции:", err);
				setPromos((prev) =>
					prev.map((p) => (p.id === promoId ? { ...p, status: previousStatus } : p)),
				);
				showToast("Не удалось обновить статус акции", "error", 6000, {
					label: "Повторить",
					onAction: () => handleTogglePromoStatus(promoId, idempotencyKey),
				});
			});
	}, [promos]);

	const handleSaveNewPromo = useCallback((newPromo: MarketingPromo, retryKey?: string) => {
		const idempotencyKey = retryKey ?? generateUuidV7();
		let previousPromos: readonly MarketingPromo[] = [];
		let previousSelectedId = "";
		setPromos((prev) => {
			previousPromos = prev;
			return [newPromo, ...prev.filter((p) => p.id !== newPromo.id)];
		});
		setSelectedPromoId((prevId) => {
			previousSelectedId = prevId;
			return newPromo.id;
		});

		createMarketingPromoApi(newPromo, { idempotencyKey })
			.catch((err) => {
				clientLogger.error("[useMarketingPromos] Ошибка сохранения новой акции:", err);
				setPromos(previousPromos);
				setSelectedPromoId(previousSelectedId);
				showToast("Не удалось сохранить акцию в базе", "error", 6000, {
					label: "Повторить",
					onAction: () => handleSaveNewPromo(newPromo, idempotencyKey),
				});
			});
	}, []);

	return {
		promos,
		selectedPromo,
		selectedPromoId,
		setSelectedPromoId,
		isNewModalOpen,
		setIsNewModalOpen,
		loadError,
		reloadPromos,
		handleTogglePromoStatus,
		handleSaveNewPromo,
	};
}
