import { fetch } from 'expo/fetch';
import { File } from 'expo-file-system';

const MAX_ATTACHMENT_BYTES = 10_000_000;

export function prepareAttachment(asset) {
  const file = asset.file ?? new File(asset.uri);
  if (!file.size) throw new Error('This file is empty or could not be opened.');
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('Choose a file smaller than 10 MB.');
  return { file, name: asset.name || asset.fileName || file.name || 'Attachment', uploaded: false };
}

export async function uploadAttachment(baseUrl, attachment, signal) {
  const body = new FormData();
  body.append('files', attachment.file, attachment.name);
  let response;
  try {
    response = await fetch(baseUrl + '/gradio_api/upload', { method: 'POST', body, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("Couldn't reach Tuddy to upload the file. Check that Python is running on your PC.");
  }
  if (!response.ok) {
    throw new Error(response.status === 413 ? 'Tuddy rejected the file because it is too large.'
      : 'Tuddy could not upload the file (HTTP ' + response.status + ').');
  }
  const files = await response.json().catch(() => null);
  if (!Array.isArray(files) || typeof files[0] !== 'string' || !files[0]) {
    throw new Error("Tuddy didn't confirm the upload. Try again.");
  }
}
