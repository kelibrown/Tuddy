import { fetch } from 'expo/fetch';

const API_PATH = '/api/mobile';

export function isLocalHost(hostname) {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '[::1]' || host.endsWith('.local')) return true;
  const parts = host.split('.').map(Number);
  const [first, second] = parts;
  return parts.length === 4 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255) &&
    (first === 127 || first === 10 || (first === 172 && second >= 16 && second <= 31) ||
     (first === 192 && second === 168));
}

export function cleanServerUrl(value, { allowLocalHttp = false } = {}) {
  const address = value.trim();
  const invalid = () => new Error("Enter just the Tuddy server's address, such as https://tuddy.example.com.");
  if (!address) throw new Error('Enter the Tuddy server address before logging in.');
  let url;
  try {
    const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(address);
    url = new URL(hasScheme ? address : 'https://' + address);
    if (!hasScheme && allowLocalHttp && isLocalHost(url.hostname)) url = new URL('http://' + address);
  } catch {
    throw invalid();
  }
  if (!url.hostname || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw invalid();
  if (url.protocol !== 'https:' &&
      (url.protocol !== 'http:' || !allowLocalHttp || !isLocalHost(url.hostname))) {
    throw new Error('Use HTTPS for a hosted address. In Expo Go, HTTP is only for your local network.');
  }
  return url.origin;
}

const mobileErrors = {
  attachment_too_large: 'Choose a file up to 10 MB, or resize the photo and try again.',
  pdf_too_long: 'Choose a PDF with 30 pages or fewer. You can save just the pages you need.',
  text_too_long: 'That document has over 50,000 characters. Send a shorter section.',
  unsupported_attachment: 'Choose a PDF, TXT, DOCX, PPTX, JPEG, PNG, WebP or HEIC photo.',
  invalid_attachment: 'Tuddy couldn’t read this file. Try an unlocked copy or a clear screenshot.',
  ai_attachment: 'The model couldn’t read that attachment. Try a smaller file or send a screenshot as a JPEG.',
  pair_disabled: 'Start MobileApi.py with --pair on your PC to use Live AI.',
  pair_wrong: 'That code did not match. Check the latest 8 digits on your PC.',
  pair_expired: 'That code expired. Enter the fresh code in the Python window.',
  pair_locked: 'Too many incorrect codes. Use the new code in the Python window.',
  student_wrong: 'Incorrect email or password. Please try again.',
  student_expired: 'The connection expired. Enter the latest code from your PC.',
  student_locked: 'Too many sign-in attempts. Reconnect with the latest code from your PC.',
  student_exists: 'An account with that email already exists on this PC. Log in or use a different email.',
  student_signup_used: 'An account was already created on this connection. Go back to log in.',
  student_store: 'Accounts are temporarily unavailable on this PC. Please try again.',
  account_config: 'Your PC needs the team’s database settings for account login. Use Live AI with a PC code instead.',
  ai_key: 'OpenAI rejected the key. Restart the Python server with a valid API key.',
  ai_access: 'Check model access and API key permissions on your PC.',
  ai_credit: 'Check your OpenAI API balance and spending limit.',
  ai_busy: 'OpenAI is busy. Wait a moment and try again.',
  ai_network: 'Your phone reached the PC, but the PC could not reach OpenAI. Check the PC’s internet connection.',
  ai_timeout: 'OpenAI took too long to reply. Try a shorter question.',
};

class TuddyRequestError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'TuddyRequestError';
    this.status = status;
  }
}

async function request(baseUrl, endpoint, { signal, body, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  let response;
  try {
    response = await fetch(baseUrl + API_PATH + endpoint, {
      method: endpoint === '/health' ? 'GET' : 'POST',
      headers,
      signal,
      redirect: 'error',
      credentials: 'omit',
      ...(body && { body: JSON.stringify(body) }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new TuddyRequestError("Can't reach Tuddy. Check the server address and that the mobile API is running.", 0);
  }
  if (!response.ok) {
    const status = response.status;
    const detail = await response.json().catch(() => null);
    const code = detail?.detail?.code;
    if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(mobileErrors, code)) {
      throw new TuddyRequestError(mobileErrors[code], status);
    }
    const message = status === 401
      ? (endpoint === '/login' ? 'That email or password did not match a Tuddy account.' : 'Your session expired. Please log in again.')
      : status === 403 && endpoint === '/login' ? 'This account is not allowed to log in.'
      : status === 404 && endpoint === '/student-signup' ? 'Update and restart the Tuddy server on your PC to enable sign-up.'
      : status === 404 ? (endpoint === '/chat' ? 'This conversation is no longer available. Tap New chat to continue.' : 'The Tuddy mobile API was not found at that address.')
      : status === 413 ? 'The file is too large. Choose a file up to 10 MB.'
      : status === 422 && body?.attachment ? 'Check the file and make sure the updated Python server is running.'
      : status === 422 && endpoint === '/student-signup' ? 'Enter a valid email address and a password with 8 to 128 characters.'
      : status === 429 ? 'Too many requests. Wait a moment, then try again.'
      : status === 400 || status === 422 ? (endpoint === '/login' || endpoint === '/student-login' ? 'Check your email and password and try again.' : 'Tuddy could not accept that message.')
      : endpoint === '/chat' && status === 503 ? 'The tutor is unavailable. Ask the server owner to check OpenAI and account connectivity.'
      : endpoint === '/login' && status === 503 ? 'Tuddy can’t verify accounts right now. Ask the server owner to check the database connection.'
      : endpoint === '/chat' && status >= 500 ? 'The tutor could not reply. Try again in a moment.'
      : status >= 500 ? 'The Tuddy server is unavailable. Try again in a moment.'
      : 'The Tuddy server could not complete that request.';
    throw new TuddyRequestError(message, status);
  }
  return response;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    throw new TuddyRequestError('This address did not return a usable reply from Tuddy.', response.status);
  }
}

export async function checkConnection(baseUrl, signal) {
  const info = await readJson(await request(baseUrl, '/health', { signal }));
  if (info?.service !== 'tuddy-mobile') throw new Error('This address is not the Tuddy mobile API.');
  return info;
}

export async function pairPhone(baseUrl, code, signal) {
  const data = await readJson(await request(baseUrl, '/pair', { body: { code }, signal }));
  if (typeof data?.ticket !== 'string' || !data.ticket) {
    throw new Error('Restart the updated Python server, then enter its new pairing code.');
  }
  return data.ticket;
}

export function logInStudent(baseUrl, ticket, email, password, signal) {
  return startSession(baseUrl, '/student-login', { ticket, email, password }, signal);
}

export async function signUpStudent(baseUrl, ticket, email, password, signal) {
  const data = await readJson(await request(baseUrl, '/student-signup', { body: { ticket, email, password }, signal }));
  if (data?.created !== true) throw new Error('Tuddy did not confirm account creation. Try logging in before signing up again.');
}

export function logIn(baseUrl, email, password, signal) {
  return startSession(baseUrl, '/login', { email, password }, signal);
}

async function startSession(baseUrl, endpoint, body, signal) {
  const data = await readJson(await request(baseUrl, endpoint, { body, signal }));
  if (typeof data?.token !== 'string' || !data.token.trim()) throw new Error('Tuddy did not return a login session.');
  return data.token;
}

export async function sendChat(baseUrl, token, conversationId, message, signal, attachment) {
  const data = await readJson(await request(baseUrl, '/chat', {
    body: { message, conversation_id: conversationId, attachment }, token, signal,
  }));
  if (typeof data?.reply !== 'string' || !data.reply.trim() ||
      typeof data?.conversation_id !== 'string' || !data.conversation_id.trim()) {
    throw new Error('Tuddy did not return a complete reply. Please try again.');
  }
  return { reply: data.reply, conversationId: data.conversation_id };
}

export async function logOut(baseUrl, token, signal) {
  await request(baseUrl, '/logout', { token, signal });
}
