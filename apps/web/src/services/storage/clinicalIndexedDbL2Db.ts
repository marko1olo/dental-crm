/**
 * DENTE CRM — Clinical IndexedDB L2 Low-Level Database Adapter
 *
 * Conforms to Mandate 8b (< 500 lines limit).
 */

import { logger } from "../../utils/logger";
import {
	isIndexedDbAvailable,
	openOfflineOutboxDb,
	resetOfflineDbConnection,
} from "../offline/storage/idbDatabase";

export async function openClinicalL2Db(): Promise<IDBDatabase | null> {
	if (!isIndexedDbAvailable()) {
		return null;
	}
	try {
		return await openOfflineOutboxDb();
	} catch (err) {
		logger.warn("[L2Storage] Exception while opening unified offline store", err);
		return null;
	}
}

export async function idbPutRecord<T>(
	storeName: string,
	record: T,
): Promise<void> {
	const db = await openClinicalL2Db();
	if (!db || !db.objectStoreNames.contains(storeName)) return;

	await new Promise<void>((resolve, reject) => {
		try {
			const tx = db.transaction(storeName, "readwrite");
			const store = tx.objectStore(storeName);
			const req = store.put(record);
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error);
		} catch (err) {
			reject(err);
		}
	});
}

export async function idbGetRecord<T>(
	storeName: string,
	key: string,
): Promise<T | null> {
	const db = await openClinicalL2Db();
	if (!db || !db.objectStoreNames.contains(storeName)) return null;

	return new Promise<T | null>((resolve, reject) => {
		try {
			const tx = db.transaction(storeName, "readonly");
			const store = tx.objectStore(storeName);
			const req = store.get(key);
			req.onsuccess = () => resolve((req.result as T) ?? null);
			req.onerror = () => reject(req.error);
		} catch (err) {
			reject(err);
		}
	});
}

export async function idbGetAllRecords<T>(storeName: string): Promise<T[]> {
	const db = await openClinicalL2Db();
	if (!db || !db.objectStoreNames.contains(storeName)) return [];

	return new Promise<T[]>((resolve, reject) => {
		try {
			const tx = db.transaction(storeName, "readonly");
			const store = tx.objectStore(storeName);
			const req = store.getAll();
			req.onsuccess = () =>
				resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
			req.onerror = () => reject(req.error);
		} catch (err) {
			reject(err);
		}
	});
}

export async function idbDeleteRecord(
	storeName: string,
	key: string,
): Promise<void> {
	const db = await openClinicalL2Db();
	if (!db || !db.objectStoreNames.contains(storeName)) return;

	await new Promise<void>((resolve, reject) => {
		try {
			const tx = db.transaction(storeName, "readwrite");
			const store = tx.objectStore(storeName);
			const req = store.delete(key);
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error);
		} catch (err) {
			reject(err);
		}
	});
}

export function resetL2DbConnection(): void {
	resetOfflineDbConnection(false);
}
