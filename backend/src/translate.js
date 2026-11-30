import { config } from './config.js';

// Display-only captions. The original text still goes through recognition, tools and speech.
// sarvam-translate:v1 (formal) measured 0.65–1.0 s from India and handled Hinglish lines that
// mayura:v1 garbled ("Rahul का order set हो गया" → "Your order for Rahul's order has been placed").
const BASE = 'https://api.sarvam.ai/';
const TIMEOUT_MS = 3_000;
const MAX_CHARS = 1_000;
const CACHE_SIZE = 300;

const cache = new Map();

class TranslateError extends Error {}

export async function captionText(text, source, roman = false) {
  if (!config.sarvam.apiKey) throw new TranslateError('no_sarvam_key');
  const input = text.slice(0, MAX_CHARS);
  const path = roman ? 'transliterate' : 'translate';
  const cacheKey = path + ':' + source + ':' + input;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  let res;
  let body;
  try {
    res = await fetch(BASE + path, {
      method: 'POST',
      headers: { 'api-subscription-key': config.sarvam.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input,
        source_language_code: source,
        target_language_code: 'en-IN',
        ...(!roman && { model: 'sarvam-translate:v1', mode: 'formal' }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await res.json();
  } catch (error) {
    throw new TranslateError(error?.name === 'TimeoutError' ? `timeout_${TIMEOUT_MS}ms` : res ? 'bad_json' : 'network_error');
  }
  const output = (roman ? body?.transliterated_text : body?.translated_text)?.trim();
  if (!res.ok || !output || (roman && /\p{Script=Devanagari}/u.test(output))) throw new TranslateError(`http_${res.status}`);

  cache.set(cacheKey, output);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
  return output;
}
