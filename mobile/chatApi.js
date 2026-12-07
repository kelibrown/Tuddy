const CHAT_PATH = '/gradio_api/call/chat';

export function cleanServerUrl(value) {
  const address = value.trim();
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(address) ? address : 'http://' + address);
  } catch {
    throw new Error("Enter your computer's address, like http://192.168.1.20:7860.");
  }
  if (!['http:', 'https:'].includes(url.protocol) ||
      !url.hostname || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error("Enter just the computer's address and port, like http://192.168.1.20:7860.");
  }
  return url.origin;
}

export function newSession() {
  if (globalThis.crypto?.getRandomValues) {
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
      value => value.toString(16).padStart(2, '0')).join('');
  }
  return [Date.now().toString(36), Math.random().toString(36).slice(2),
    Math.random().toString(36).slice(2)].join('-');
}

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error("Can't reach Tuddy. Check Wi-Fi, the address, and that UserInterface.py is running with --lan.");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    if (response.status === 404) {
      throw new Error('Tuddy chat was not found at that address. Use the Gradio address on port 7860.');
    }
    throw new Error(typeof data?.detail === 'string' ? data.detail :
      'Tuddy returned an error (HTTP ' + response.status + ').');
  }
  return response;
}

export async function checkConnection(baseUrl, signal) {
  const response = await request(baseUrl + '/gradio_api/info', { signal });
  const info = await response.json().catch(() => null);
  if (!info?.named_endpoints?.['/chat']) {
    throw new Error('That address does not have the Tuddy chat endpoint.');
  }
}

export async function sendChat(baseUrl, sessionId, message, signal) {
  const submitted = await request(baseUrl + CHAT_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: [message], session_hash: sessionId }),
    signal,
  });
  const { event_id: eventId } = await submitted.json();
  if (typeof eventId !== 'string' || !eventId) {
    throw new Error('The Tuddy server did not accept the message.');
  }

  const response = await request(baseUrl + CHAT_PATH + '/' + encodeURIComponent(eventId), {
    headers: { Accept: 'text/event-stream' },
    signal,
  });
  const events = (await response.text()).replace(/\r\n/g, '\n').split('\n\n');
  for (const event of events) {
    const lines = event.split('\n');
    const kind = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
    if (kind === 'error') {
      throw new Error('Tuddy could not answer. Check the Python window and try again.');
    }
    if (kind === 'complete') {
      const payload = lines.filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n');
      const [reply] = JSON.parse(payload);
      if (typeof reply === 'string' && reply.trim()) return reply;
    }
  }
  throw new Error('Tuddy did not return a reply.');
}
