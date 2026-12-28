const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeImageSource(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (SAFE_IMAGE_DATA_URL_RE.test(trimmed)) return true;
  return isSafeHttpUrl(trimmed);
}

/**
 * Compresses an uploaded Telebirr/bank receipt or campaign photo client-side
 * into a lightweight JPEG data URL (max 1000px edge, <= 550KB) for zero-cost
 * PostgreSQL storage and fast loading over Ethiopian mobile networks.
 */
export async function compressImageToDataUrl(
  file: File,
  maxDimension = 1000,
  initialQuality = 0.72,
): Promise<string> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    throw new Error('Please choose a JPEG, PNG, or WebP photo.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });

    let { width, height } = img;
    if (width > maxDimension || height > maxDimension) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDimension) / width));
        width = maxDimension;
      } else {
        width = Math.max(1, Math.round((width * maxDimension) / height));
        height = maxDimension;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image compression is not supported in this browser.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let quality = initialQuality;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > 560_000 && quality > 0.35) {
      quality = Math.max(0.35, quality - 0.12);
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    if (dataUrl.length > 590_000) {
      throw new Error('Photo is still too large after compression. Please try a smaller screenshot.');
    }

    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function parseUrlListJson(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}
