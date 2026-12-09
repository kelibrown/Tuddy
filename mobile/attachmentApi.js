import { File } from 'expo-file-system';

const MAX_BYTES = 10_000_000;

export function prepareAttachment(asset) {
  const file = asset.file ?? new File(asset.uri);
  if (!file.size) throw new Error('This file is empty or could not be opened.');
  if (file.size > MAX_BYTES) throw new Error('Choose a file up to 10 MB.');
  const name = asset.name || asset.fileName || file.name || 'Photo.jpg';
  if (!/\.(pdf|txt|docx|pptx|jpe?g|png|webp|heic|heif)$/i.test(name)) {
    throw new Error('Choose a PDF, TXT, DOCX, PPTX, JPEG, PNG, WebP or HEIC photo.');
  }
  return { file, name };
}

export async function encodeAttachment({ file, name }) {
  // Expo provides File.base64() on the phone and a browser File on web.
  try {
    const data = typeof file.base64 === 'function' ? await file.base64()
      : await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.onerror = reader.onabort = reject;
          reader.readAsDataURL(file);
        });
    if (!data || data.length > 4 * Math.ceil(MAX_BYTES / 3)) throw new Error();
    return { name, data_base64: data };
  } catch {
    throw new Error('Could not read this file. Download it to your device, then select it again.');
  }
}
