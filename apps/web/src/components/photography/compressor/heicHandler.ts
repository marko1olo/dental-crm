/**
 * Apple HEIC / HEIF Photo Decoding for Chairside Photos
 */

import { decodeHeicImage } from '../../../services/imaging/heicDecoder';
import { isHeicFileNameOrMime } from '@dental/shared';
import { clientLogger } from '../../../services/logging/clientLogger';
import { dataUrlToBlob } from '../../../services/imagingApi';

export async function tryDecodeHeic(
	fileOrBlob: File | Blob,
	quality: number,
	maxDimension: number,
): Promise<Blob | null> {
	const fileName = fileOrBlob instanceof File ? fileOrBlob.name : '';
	const fileType = fileOrBlob.type || '';

	if (isHeicFileNameOrMime(fileName) || isHeicFileNameOrMime(fileType)) {
		try {
			const decoded = await decodeHeicImage(fileOrBlob, {
				targetFormat: 'webp',
				quality,
				maxDimension,
				preserveColorProfile: true,
				applyExifRotation: true,
			});
			const blob = dataUrlToBlob(decoded.dataUrl);
			if (blob) {
				return blob;
			}
		} catch (err: unknown) {
			clientLogger.debug('HEIC decode fallback to standard Image loader', err, { module: 'heicHandler', fileName });
		}
	}
	return null;
}
