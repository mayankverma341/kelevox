import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, configWarnings, mapsConfigured, validateConfig } from './config.js';
import { geocodeAddress, guidanceRoute, MapsError, PLACE_CATEGORIES, placesNear } from './maps/index.js';
import { weatherAt } from './weather.js';
import { activeAgentCount, familyPresence, startRide, stopAllRides, stopRide } from './agora.js';
import {
  guardianEnabled,
  guardianRideForToken,
  joinCredentials,
  linkFor,
  registerLink,
  rideHasLinks,
  riderIsOk,
  shortId,
  statusOf,
  touchLinks,
  updateLocation,
} from './guardian.js';
import { jevEnabled } from './jev.js';
import {
  clientIp,
  geocodeAllowed,
  hasAppKey,
  publicMode,
  rateLimiter,
  reserveRideStart,
  rideCallAllowed,
  translateAllowed,
} from './limits.js';
import { acceptCallEvent, answerFromPhone, newestRide, rideForToken } from './rides.js';
import { callEndedThink, callRingingThink, callVoiceLanguage } from './prompt.js';
import { onRiderTurn, replyLanguage, runTool } from './tools.js';
import { captionText } from './translate.js';

let voiceReady = false;
try {
  validateConfig();
  voiceReady = Boolean(config.publicBaseUrl);
} catch (error) {
  console.warn('[config] Live voice unavailable. The web app can run in preview.');
}
for (const warning of configWarnings()) console.warn(`[config] ${warning}`);

const app = express();
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
app.use(express.json({ limit: '10kb' }));

const webLive = process.env.WEB_LIVE_ENABLED === 'true';
const webMaps = () => webLive && mapsConfigured();
const webVoice = () => webLive && voiceReady && config.limits.ridesEnabled;
const androidInstallUrl = (() => {
  try {
    const url = new URL(process.env.WEB_ANDROID_INSTALL_URL ?? '');
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // The install link is optional when no Android build is hosted.
  }
  return undefined;
})();
const webRequests = rateLimiter({ max: 30, windowMs: 60_000 });
function webLimit(req, res, next) {
  return webRequests(clientIp(req)) ? next() : res.status(429).json({ error: 'Try again in a minute.' });
}

function validPoint(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90
    && Number.isFinite(point?.lng) && Math.abs(point.lng) <= 180;
}

app.get('/web/capabilities', (_req, res) => res.json({ voice: webVoice(), maps: webMaps(), weather: webLive, androidInstallUrl }));

app.post('/web/route', webLimit, async (req, res) => {
  if (!webMaps()) return res.status(503).json({ error: 'Live maps need a configured provider.' });
  const { origin, destination, area } = req.body ?? {};
  if (!validPoint(origin) || !(validPoint(destination) || typeof destination === 'string' && destination.trim() && destination.length <= 250)) {
    return res.status(400).json({ error: 'A location and valid delivery address are required.' });
  }
  try {
    const locality = typeof area === 'string' ? area.trim().slice(0, 80) : null;
    const target = typeof destination === 'string'
      ? await geocodeAddress(destination, { area: locality, near: origin }) : destination;
    if (!validPoint(target)) return res.status(422).json({ error: 'The delivery address could not be located.' });
    const route = await guidanceRoute(origin, target);
    res.json({ ...route, destination: { lat: target.lat, lng: target.lng }, ...(target.status === 'approximate' && { approximate: true }) });
  } catch {
    res.status(424).json({ error: 'Directions are unavailable right now.' });
  }
});

app.post('/web/nearby', webLimit, async (req, res) => {
  if (!webMaps()) return res.status(503).json({ error: 'Live maps need a configured provider.' });
  const { origin, category } = req.body ?? {};
  if (!validPoint(origin) || !PLACE_CATEGORIES.includes(category) || category === 'other') {
    return res.status(400).json({ error: 'Choose a supported place type and allow location.' });
  }
  try {
    res.json(await placesNear(origin, { category }));
  } catch {
    res.status(424).json({ error: 'Nearby results are unavailable right now.' });
  }
});

app.post('/web/weather', webLimit, async (req, res) => {
  if (!webLive) return res.status(503).json({ error: 'Live weather is unavailable in preview.' });
  if (!validPoint(req.body)) return res.status(400).json({ error: 'Allow location to get weather.' });
  try {
    res.json(await weatherAt(req.body));
  } catch {
    res.status(424).json({ error: 'Weather is unavailable right now.' });
  }
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    liveVoice: voiceReady,
    voiceStack: config.voiceStack,
    llm: config.llm.provider === 'gemini' ? config.gemini.model : config.llm.openaiModel,
    tools: Boolean(config.publicBaseUrl),
    // Which tunnel this process was started with (.env changes need a restart); scripts/start.ps1 compares it.
    tunnel: config.publicBaseUrl ? new URL(config.publicBaseUrl).host : null,
    jev: jevEnabled(),
    guardian: guardianEnabled(),
    maps: mapsConfigured() ? config.maps.provider : false,
    mode: publicMode() ? 'public' : 'local',
    rides: config.limits.ridesEnabled,
    activeAgents: activeAgentCount(),
  });
});

// Starting and stopping agents bills the Agora account.
// Public mode (APP_KEY set, e.g. on Render): only with the release app's key, from anywhere. The
// socket address means nothing there (every request comes from the host's own proxy).
// Local mode: the tunnel is there for Agora's tool calls, so these stay on this laptop and its local
// network (the phone over Wi-Fi when HOST=0.0.0.0): requests forwarded by Cloudflare carry cf-ray /
// cf-connecting-ip, the rest must come from a private address.
function appOnly(req, res, next) {
  if (publicMode()) return hasAppKey(req) ? next() : res.status(401).json({ error: 'app_key_required' });
  if (process.env.RENDER === 'true') return res.status(503).json({ error: 'Hosted Android access needs an app key.' });
  return localOnly(req, res, next);
}

function localOnly(req, res, next) {
  const viaTunnel = Boolean(req.get('cf-ray') || req.get('cf-connecting-ip'));
  if (viaTunnel || req.get('x-forwarded-for') || process.env.RAILWAY_ENVIRONMENT_ID || process.env.RENDER === 'true') {
    return res.status(403).json({ error: 'Not available through the public tunnel.' });
  }
  if (!isPrivateAddress(req.socket.remoteAddress)) {
    return res.status(403).json({ error: 'Only available on the local network.' });
  }
  return next();
}

function rideAppAccess(req, res, next) {
  if (!publicMode() && config.allowPublicRideStart && isPrivateAddress(req.socket.remoteAddress) &&
      (req.get('cf-ray') || req.get('cf-connecting-ip')) &&
      !process.env.RAILWAY_ENVIRONMENT_ID && process.env.RENDER !== 'true') return next();
  return appOnly(req, res, next);
}

// Loopback, RFC 1918 and link-local addresses (IPv4, or IPv4-mapped IPv6 as Node reports them).
function isPrivateAddress(address = '') {
  const ip = address.replace(/^::ffff:/, '');
  return ip === '::1' || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

// Every ride-scoped call (Agora's tool calls and the rider app's own) carries the ride's secret.
function withRide(handler, resolveRide = rideForToken) {
  return async (req, res) => {
    const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
    const ride = resolveRide(token);
    if (!ride) return res.status(401).json({ error: 'unknown_or_ended_ride' });
    if (!rideCallAllowed(ride)) return res.status(429).json({ error: 'slow_down' });
    return handler(ride, req, res);
  };
}

// Persisted Live Guardian links survive process restarts when in-memory rides do not.
const guardianRide = (token) => rideForToken(token) ?? guardianRideForToken(token);
const withGuardianRide = (handler) => withRide(handler, guardianRide);

// Agora ConvoAI custom tools: the LLM decided to call `name` with these arguments.
app.post(
  '/tools/:name',
  withRide(async (ride, req, res) => {
    const { tool_call_id: _id, ...args } = req.body ?? {};
    const { status, body } = await runTool(ride, req.params.name, args);
    res.status(status).json(body);
  }),
);

// The app posts each final rider transcript: Jev reads it while the LLM does.
app.post(
  '/ride/turn',
  withRide((ride, req, res) => {
    const text = String(req.body?.text ?? '').trim().slice(0, 500);
    if (text) onRiderTurn(ride, { turnId: Number(req.body?.turnId ?? -1), text });
    res.status(202).json({ ok: true });
  }),
);

// The phone's answer to a request relayed over RTM (GPS fix, earnings, SMS sent, call placed…).
app.post(
  '/ride/device-result',
  withRide((ride, req, res) => {
    const known = answerFromPhone(ride, req.body ?? {});
    res.status(known ? 200 : 410).json({ ok: known });
  }),
);

// Safety alerts from the phone ("Aap theek ho?", "SOS sent to 2 contacts"): the agent speaks the
// text now through Agora's speak API. INTERRUPT cuts off whatever it was saying; not interruptable,
// so road noise can't cut the alert short. The phone speaks it itself if this fails or is slow.
app.post(
  '/ride/say',
  withRide(async (ride, req, res) => {
    const text = String(req.body?.text ?? '').trim();
    // Agora's limit is 512 bytes (Devanagari is 3 bytes a character).
    if (!text || Buffer.byteLength(text) > 500 || !ride.session) {
      return res.status(400).json({ error: 'text (max 500 bytes) and a started ride are required' });
    }
    const priority = req.body?.interrupt === false ? 'APPEND' : 'INTERRUPT';
    const startedAt = Date.now();
    try {
      await ride.session.say(text, { priority, interruptable: false });
      console.log(`[say] ride=${ride.channel.slice(-6)} ${priority} in ${Date.now() - startedAt} ms (${text.length} chars)`);
      res.json({ ok: true });
    } catch (error) {
      console.warn(`[say] failed: ${describe(error)}`);
      res.status(424).json({ error: 'say_failed' });
    }
  }),
);

// --- Answer calls by voice (CALL_ANSWER_ENABLED). The phone says who is calling by kind and name
// (customer, emergency contact or unknown), never the number; logs carry neither the name nor what
// was said: state, caller kind and timing only.

function callAnswerOnly(_req, res, next) {
  return config.callAnswer.enabled ? next() : res.status(404).json({ error: 'call_answer_off' });
}

const CALLER_KINDS = ['customer', 'emergency_contact', 'unknown'];
// Letters and spaces only, so a contact's name can't carry a number or instructions into the LLM.
const callerName = (raw) => String(raw ?? '').replace(/[^\p{L}\p{M} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);

// The phone is ringing (Kelevox asks the rider through Agora's think API: the LLM words the
// question in the rider's language and keeps the call in its history), or a call it asked about ended.
app.post(
  '/ride/call-event',
  callAnswerOnly,
  withRide(async (ride, req, res) => {
    const state = req.body?.state;
    const tag = `[call] ride=${ride.channel.slice(-6)}`;
    if (state !== 'ringing' && state !== 'ended') return res.status(400).json({ error: 'state must be ringing or ended' });
    if (!acceptCallEvent(ride, req.body?.call_id, state)) return res.json({ ok: true });
    const language = callVoiceLanguage(ride.language, replyLanguage(ride.turn, ride.language));
    if (state === 'ended') {
      const call = ride.incomingCall;
      ride.incomingCall = null;
      const answered = req.body?.answered === true;
      console.log(`${tag} ended${call ? ` ${Math.round((Date.now() - call.at) / 1000)} s after ringing` : ''} (${answered ? 'answered' : 'not answered'})`);
      // Back from a call the rider took: one short line. Declined or missed: nothing to say.
      if (answered && ride.session) {
        await ride.session.think(callEndedThink(language)).catch((error) => console.warn(`${tag} ended think failed: ${describe(error)}`));
      }
      return res.json({ ok: true });
    }

    if (!ride.session) return res.status(409).json({ error: 'voice_not_running' });
    const caller = CALLER_KINDS.includes(req.body?.caller) ? req.body.caller : 'unknown';
    const call = { caller, name: callerName(req.body?.name), orderActive: req.body?.order_active === true };
    const localPrompt = req.body?.local_prompt === true;
    ride.incomingCall = { caller, localPrompt, at: Date.now() };
    if (localPrompt) return res.json({ ok: true });
    const startedAt = Date.now();
    try {
      // Ask now, whatever Kelevox is doing; the ringtone mustn't cut the question off.
      await ride.session.think(callRingingThink(call, language), {
        on_listening_action: 'interrupt',
        on_thinking_action: 'interrupt',
        on_speaking_action: 'interrupt',
        interruptable: false,
      });
      console.log(`${tag} ringing caller=${caller}${call.name ? ' (named)' : ''}${call.orderActive ? ' order=on' : ''} · think in ${Date.now() - startedAt} ms`);
      res.json({ ok: true });
    } catch (error) {
      console.warn(`${tag} ringing think failed: ${describe(error)}`);
      res.status(424).json({ error: 'think_failed' });
    }
  }),
);

// Optional English subtitles and Roman-script captions for Hinglish. Independent of live audio.
app.post(
  '/ride/translate',
  withRide(async (ride, req, res) => {
    const text = String(req.body?.text ?? '').trim();
    if (!text) return res.status(400).json({ error: 'text is required' });
    if (!translateAllowed(ride)) return res.status(429).json({ error: 'slow_down' });
    const source = /[\u0C80-\u0CFF]/u.test(text) ? 'kn-IN' : ride.language === 'mr-IN' ? 'mr-IN' : 'hi-IN';
    const wantRoman = req.body?.roman === true && ride.language === 'hinglish' && /\p{Script=Devanagari}/u.test(text);
    const wantEnglish = req.body?.english !== false;
    const safeCaption = (roman) => captionText(text, source, roman).catch(error => {
      console.warn(`[translate] ${roman ? 'roman' : 'english'} failed: ${error.message}`);
    });
    const [english, roman] = await Promise.all([wantEnglish && safeCaption(false), wantRoman && safeCaption(true)]);
    if (!english && !roman) return res.status(424).json({ error: 'translate_failed' });
    res.json({ ...(english && { english }), ...(roman && { roman }) });
  }),
);

// The rider set a scanned order: where is its drop? Asked before or during a ride, so it needs no
// ride token; the same access as starting a ride (it spends the maps quota), rate-limited per IP.
app.post('/order/geocode', rideAppAccess, findDeliveryPoint);
app.post('/web/geocode', webLimit, (req, res) => {
  if (!webMaps()) return res.status(503).json({ error: 'maps_not_configured' });
  return findDeliveryPoint(req, res);
});

async function findDeliveryPoint(req, res) {
  if (!geocodeAllowed(req)) return res.status(429).json({ error: 'slow_down' });
  const address = String(req.body?.address ?? '').trim().slice(0, 300);
  const area = String(req.body?.area ?? '').trim().slice(0, 80) || null;
  const near = validPoint(req.body?.near) ? req.body.near : null;
  if (!address) return res.status(400).json({ error: 'address is required' });
  if (!mapsConfigured()) return res.status(503).json({ error: 'maps_not_configured' });
  const startedAt = Date.now();
  try {
    const result = await geocodeAddress(address, { area, near });
    console.log(`[geocode] ${result.status} in ${Date.now() - startedAt} ms${near ? '' : ' (no rider position)'}`);
    res.json(result);
  } catch (error) {
    const code = error instanceof MapsError ? error.message.split(':')[0] : 'internal_error';
    console.warn(`[geocode] failed: ${error.message}`);
    res.status(error instanceof MapsError ? 424 : 500).json({ error: code });
  }
}

// --- Live Guardian (GUARDIAN_ENABLED): see guardian.js. Nothing here logs names, places or numbers.

function guardianOnly(_req, res, next) {
  return guardianEnabled() ? next() : res.status(404).json({ error: 'guardian_off' });
}

// The phone put <base>/g/<token> in an SOS SMS (it made the token, so the SMS didn't wait for us).
app.post(
  '/ride/guardian/link',
  guardianOnly,
  withGuardianRide((ride, req, res) => {
    const error = registerLink(ride, { token: req.body?.token, name: req.body?.name });
    res.status(error ? 400 : 200).json(error ? { error } : { ok: true });
  }),
);

// Every ~5 s while a link is live: the rider's fix (or no fix: "still here"). `live: false` = stop.
app.post(
  '/ride/guardian/location',
  guardianOnly,
  withGuardianRide((ride, req, res) => {
    const token = req.body?.token;
    if (validPoint(req.body)) {
      const { lat, lng, accuracyM, ageMs } = req.body;
      updateLocation(ride, { lat, lng, accuracyM, ageMs }, token);
    } else {
      touchLinks(ride, token);
    }
    res.json({ live: rideHasLinks(ride, token) });
  }),
);

// The rider tapped I'M OK NOW: pages say so, location sharing stops.
app.post(
  '/ride/guardian/ok',
  guardianOnly,
  withGuardianRide((ride, req, res) => {
    riderIsOk(ride, req.body?.token);
    res.json({ ok: true });
  }),
);

// The phone saw family join (any) or leave (all) the RTC channel: the agent steps aside / comes back.
app.post(
  '/ride/guardian/presence',
  guardianOnly,
  withGuardianRide((ride, req, res) => {
    const present = req.body?.present === true;
    console.log(`[guardian] ride=${ride.channel.slice(-6)} family ${present ? 'joined' : 'left'}`);
    if (!ride.guardianOnly) familyPresence(ride, present);
    res.json({ ok: true });
  }),
);

// Public: whoever has the link. Unknown and expired tokens look the same.
const pageLimit = rateLimiter({ max: 60, windowMs: 60_000 });
const pageHtml = readFileSync(new URL('../public/guardian.html', import.meta.url), 'utf8');
const expiredHtml = readFileSync(new URL('../public/expired.html', import.meta.url), 'utf8');

function publicPage(req, res, next) {
  res.set({
    'Cache-Control': 'no-store',
    // Map tiles and the CDN see our origin at most, never the token in the path.
    'Referrer-Policy': 'strict-origin',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  if (!pageLimit(clientIp(req))) return res.status(429).json({ error: 'slow_down' });
  return next();
}

const liveLink = (req) => (guardianEnabled() ? linkFor(req.params.token) : undefined);

app.get('/g/:token', publicPage, (req, res) => {
  res.status(liveLink(req) ? 200 : 410).type('html').send(liveLink(req) ? pageHtml : expiredHtml);
});

app.get('/g/:token/status', publicPage, (req, res) => {
  const link = liveLink(req);
  if (!link) return res.status(410).json({ error: 'expired' });
  return res.json(statusOf(link, Boolean(guardianRide(link.rideToken))));
});

app.post('/g/:token/join', publicPage, (req, res) => {
  const link = liveLink(req);
  if (!link || link.riderOkAt || !guardianRide(link.rideToken)) return res.status(410).json({ error: 'expired' });
  const credentials = joinCredentials(link);
  if (!credentials) return res.status(429).json({ error: 'slow_down' });
  console.log(`[guardian] link ${shortId(link.token)}: family joining`);
  return res.json(credentials);
});

// /debug/*: local mode by default; off in public mode unless DEBUG_ROUTES=true.
function debugOnly(_req, res, next) {
  return config.debugRoutes ? next() : res.status(404).json({ error: 'not_found' });
}

// Testing without speaking: sends text into the ride's LLM as if the rider had said it.
app.post(
  '/debug/think',
  debugOnly,
  withRide(async (ride, req, res) => {
    const text = String(req.body?.text ?? '').trim();
    if (!text || !ride.session) return res.status(400).json({ error: 'text and a started ride are required' });
    try {
      await ride.session.think(text);
      res.json({ ok: true });
    } catch (error) {
      res.status(502).json({ error: describe(error) });
    }
  }),
);

// Screenshots and demo recordings from the laptop: the same, into the newest ride (whose token only
// the phone has). Debug routes on and this machine / local network only, never through Cloudflare.
app.post('/debug/think-latest', debugOnly, localOnly, async (req, res) => {
  const ride = newestRide();
  const text = String(req.body?.text ?? '').trim();
  if (!text || !ride?.session) return res.status(400).json({ error: 'text and a started ride are required' });
  try {
    await ride.session.think(text);
    res.json({ ok: true, ride: ride.channel.slice(-6) });
  } catch (error) {
    res.status(502).json({ error: describe(error) });
  }
});

app.get(
  '/debug/history',
  debugOnly,
  withRide(async (ride, _req, res) => {
    if (!ride.session) return res.status(409).json({ error: 'voice_not_running' });
    try {
      res.json(await ride.session.getHistory());
    } catch (error) {
      res.status(502).json({ error: describe(error) });
    }
  }),
);

app.post('/agent/start', rideAppAccess, async (req, res) => {
  if (!voiceReady) return res.status(503).json({ error: 'Live voice needs provider credentials and a public HTTPS callback.' });
  const { refusal: refused, finish } = reserveRideStart(req, activeAgentCount());
  if (refused) {
    console.log(`[start] refused: ${refused.error}`);
    return res.status(refused.status).json({ error: refused.error });
  }
  const startedAt = Date.now();
  try {
    const ride = await startRide({ language: safeLanguage(req.body?.language), handsFreeWhatsApp: req.body?.handsFreeWhatsApp === true });
    finish(true);
    console.log(`[start] agent=${ride.agentId} channel=${ride.channel} uid=${ride.uid} in ${Date.now() - startedAt} ms (jev ${jevEnabled() ? 'on' : 'off'})`);
    res.json(ride);
  } catch (error) {
    finish(false);
    console.error(`[start] failed: ${describe(error)}`);
    // 424, not 502: Cloudflare swaps an origin's 502 for its own HTML page. No Agora detail in public mode.
    res.status(424).json({ error: 'Could not start the Kelevox agent.', ...(publicMode() ? {} : { detail: describe(error) }) });
  }
});

function safeLanguage(value) {
  return ['en-IN', 'hi-IN', 'kn-IN', 'mr-IN', 'hinglish'].includes(value) ? value : 'hinglish';
}

app.post('/web/agent/start', webLimit, async (req, res) => {
  if (!webVoice()) return res.status(503).json({ error: 'Live browser voice is disabled.' });
  const { refusal: refused, finish } = reserveRideStart(req, activeAgentCount());
  if (refused) return res.status(refused.status).json({ error: refused.error });
  try {
    const ride = await startRide({ platform: 'web', language: safeLanguage(req.body?.language) });
    finish(true);
    if (res.destroyed) { await stopRide(ride.agentId); return; }
    res.json(ride);
  } catch (error) {
    finish(false);
    console.warn('[web] agent start failed: ' + describe(error));
    res.status(424).json({ error: 'Could not connect live voice.' });
  }
});

app.post('/web/agent/stop', withRide(async (ride, _req, res) => {
  if (ride.platform !== 'web') return res.status(403).json({ error: 'Only browser rides can use this endpoint.' });
  try {
    await stopRide(ride.agentId ?? [...ride.agentIds][0]);
    res.json({ ok: true });
  } catch {
    res.status(424).json({ error: 'Could not stop the browser voice session.' });
  }
}));

app.post('/agent/stop', withRide(async (ride, req, res) => {
  const agentId = req.body?.agentId;
  if (typeof agentId !== 'string' || !agentId.trim()) {
    return res.status(400).json({ error: 'agentId is required.' });
  }
  if (ride.platform !== 'android' || !ride.agentIds.has(agentId)) return res.status(403).json({ error: 'agent_not_owned' });
  try {
    await stopRide(agentId);
    console.log(`[stop] agent=${agentId}`);
    res.json({ ok: true });
  } catch (error) {
    console.error(`[stop] agent=${agentId} failed: ${describe(error)}`);
    // 424, not 502: Cloudflare swaps an origin's 502 for its own HTML page. No Agora detail in public mode.
    res.status(424).json({ error: 'Could not stop the Kelevox agent.', ...(publicMode() ? {} : { detail: describe(error) }) });
  }
}));

const secrets = [
  config.agora.appCertificate,
  config.gemini.apiKey,
  config.llm.openaiApiKey,
  config.sarvam.apiKey,
  config.jev.apiKey,
  config.maps.geoapifyApiKey,
  config.maps.googleApiKey,
].filter(Boolean);

// Debug app builds mirror their per-turn latency breakdown here (ASR / LLM / TTS from Agora metrics).
app.post('/debug/latency', debugOnly, appOnly, (req, res) => {
  const line = String(req.body?.line ?? '').slice(0, 300);
  if (line) console.log(`[latency] ${line}`);
  res.json({ ok: true });
});

// Agora SDK errors carry the upstream status and body; keep it short and never echo a secret.
function describe(error) {
  const status = error?.statusCode ? `HTTP ${error.statusCode} ` : '';
  const body = error?.body ? JSON.stringify(error.body) : error?.message ?? String(error);
  let text = `${status}${body}`;
  for (const secret of secrets) text = text.replaceAll(secret, '***');
  return text.slice(0, 500);
}

app.use(express.static(fileURLToPath(new URL('../../web/dist/', import.meta.url))));

const server = app.listen(config.port, config.host, () => {
  console.log(`Kelevox backend on http://${config.host}:${config.port} (voice: ${config.voiceStack}, llm: ${config.llm.provider === 'gemini' ? config.gemini.model : config.llm.openaiModel})`);
});

// Don't leave agents running (and billing) when the server stops: Ctrl+C locally, SIGTERM from the
// host on a deploy or restart (Render waits 30 s). Open keep-alive connections mustn't hold it up.
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: stopping ${activeAgentCount()} active agent(s)...`);
  setTimeout(() => process.exit(0), 10_000).unref();
  await stopAllRides();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
