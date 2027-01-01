// Telegram Bot API over the mixnet. Telegram still sees the bot token and the
// message text (that is the point of a message), but not our IP address.

import { config } from '../config.js';
import { privateFetch } from '../net/privateFetch.js';

const MAX_LENGTH = 4_000; // Telegram's limit is 4096 characters.

async function call<T>(method: string, body?: Record<string, unknown>): Promise<T> {
  if (!config.telegram.token) throw new Error('TELEGRAM_BOT_TOKEN is not set in .env');
  const res = await privateFetch(`https://api.telegram.org/bot${config.telegram.token}/${method}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method} failed: ${json.description ?? res.status}`);
  return json.result as T;
}

export async function telegramGetMe(): Promise<{ username?: string }> {
  return call('getMe');
}

export async function sendTelegram(text: string): Promise<void> {
  if (!config.telegram.chatId) throw new Error('TELEGRAM_CHAT_ID is not set. Run: npm run mixguard -- telegram-chats');
  const clipped = text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 20)}\n…(truncated)` : text;
  await call('sendMessage', { chat_id: config.telegram.chatId, text: clipped, disable_web_page_preview: true });
}

/** Lists chats that have messaged the bot, so the user can find their TELEGRAM_CHAT_ID. */
export async function telegramChats(): Promise<Array<{ id: number; name: string }>> {
  type Update = { message?: { chat: { id: number; username?: string; title?: string; first_name?: string } } };
  const updates = await call<Update[]>('getUpdates');
  const chats = new Map<number, string>();
  for (const u of updates) {
    const chat = u.message?.chat;
    if (chat) chats.set(chat.id, chat.title ?? chat.username ?? chat.first_name ?? String(chat.id));
  }
  return [...chats.entries()].map(([id, name]) => ({ id, name }));
}
