import { config } from './config.js';
import { reverseLocation } from './maps/geoapify.js';
import { classifyTurn, JevSkipped } from './jev.js';
import { geocodeAddress, MapsError, PLACE_CATEGORIES, placesNear, routeTo } from './maps/index.js';
import { askPhone, notifyRider, PhoneError, prefetch, takePrefetched } from './rides.js';
import { weatherAt, WeatherError } from './weather.js';

// Pillion's actions, exposed to the LLM as Agora ConvoAI custom tools (llm.tools). Agora's cloud
// calls POST {PUBLIC_BASE_URL}/tools/<name>; anything that needs the phone (GPS, earnings, SMS,
// call) is relayed to the app over RTM. Only the LLM's reply is spoken, never the raw result.

/** A tool failure. Sent back as non-2xx JSON, so the LLM never claims the action worked. */
class ToolError extends Error {
  constructor(status, code, detail = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

const PENDING_ACTION_TTL_MS = 60_000;
// Jev must put at least this probability on "yes" before an SMS goes out or a call is placed.
const CONFIRM_MIN_YES = 0.8;

/** Tool declarations for the agent's `llm.tools`. */
export function toolDefinitions(platform = 'android') {
  const tool = (name, description, properties = {}, timeoutMs = 10_000) => {
    // Agora fails the call if a body placeholder is missing, so every argument is required.
    const args = Object.keys(properties);
    return {
      type: 'function',
      function: { name, description, parameters: { type: 'object', properties, required: args } },
      server: {
        method: 'POST',
        url: `${config.publicBaseUrl}/tools/${name}`,
        headers: { Authorization: '{{template_variables.tool_auth}}', 'Content-Type': 'application/json' },
        body: {
          ...Object.fromEntries(args.map((arg) => [arg, `{{args.${arg}}}`])),
          tool_call_id: '{{tool_call_id}}',
        },
        timeout_ms: timeoutMs,
      },
    };
  };

  // Answer calls by voice (CALL_ANSWER_ENABLED): only offered to the LLM when the feature is on.
  const callTools = config.callAnswer.enabled && platform === 'android'
    ? [
        tool(
          'answerIncomingCall',
          "Answers or declines the phone call that is ringing right now. Only after a \"[Phone event]\" message said the phone is ringing. action \"answer\" only if the rider clearly said yes or to pick it up; \"decline\" if they said no, later or to cut it.",
          { action: { type: 'string', enum: ['answer', 'decline'] } },
          8000,
        ),
      ]
    : [];

  return [
    ...callTools,
    tool(
      'getNextDropEta',
      'Motorbike distance and travel time to the active delivery. Use for how long the delivery will take, when I will reach, or how far to the customer.',
      {},
      25_000,
    ),
    tool('getPendingDeliveries', 'Count the queued deliveries and read the next few stops in their saved order.'),
    tool('getActiveDelivery', 'Read the name on the current delivery. Use when asked who the current customer is or who the rider is delivering to.'),
    tool('getCurrentTime', 'Get the current clock time in India. Use for what time is it now, never for a delivery ETA.'),
    tool('getCurrentLocation', 'Get the rider’s current or last known location and its accuracy. Use for where am I or exact location, never answer with an ETA.', {}, 18_000),
    tool(
      'controlNavigation',
      'Start turn-by-turn directions to the current delivery, repeat the next instruction, stop guidance, or report the active route ETA.',
      { action: { type: 'string', enum: ['start', 'repeat', 'stop', 'eta'] } },
      25_000,
    ),
    tool(
      'findNearby',
      'The nearest places of one kind around the rider, with road distance and time.',
      {
        category: {
          type: 'string',
          enum: PLACE_CATEGORIES,
          description: 'fuel = petrol pump or CNG; bike_repair = puncture or bike mechanic; other = anything not listed.',
        },
        place: { type: 'string', description: 'What the rider asked for, in English, e.g. "petrol pump", "ATM".' },
      },
    ),
    tool(
      'getEarnings',
      "The rider's trips and earnings today, yesterday, and yesterday up to this time of day, with the difference already worked out.",
    ),
    tool(
      'getWeather',
      "The weather where the rider is now: temperature, feels-like, conditions, and the chance of rain in the next few hours. Use when the rider asks about the weather, heat, or rain.",
    ),
    tool(
      'prepareSms',
      "Drafts and speaks the exact SMS to the current order's customer. It waits for approval.",
      {
        message: {
          type: 'string',
          description:
            'The exact short SMS to read and send. Preserve the rider’s intended wording and language.',
        },
      },
      18_000,
    ),
    tool(
      'prepareWhatsApp',
      "Drafts and speaks the exact WhatsApp message to the current order's customer. Use when the rider explicitly asks for WhatsApp. It waits for approval.",
      { message: { type: 'string', description: 'The full exact text in the rider’s intended language.' } },
      18_000,
    ),
    ...(platform === 'android' ? [tool(
      'prepareCall',
      "Prepares a phone call to the current order's customer. Calls nobody: returns the customer's name so you can ask the rider to confirm.",
      {},
      8000,
    ), tool(
      'sendSos',
      "Emergency SOS. The rider's phone texts their emergency contacts their location after a 5-second window in which the rider can cancel. Call it straight away, without asking to confirm, when the rider asks for SOS, help in an emergency, an ambulance, or says they had an accident or are hurt.",
      {},
      8000,
    )] : []),
    tool(
      'confirmPendingAction',
      'After asking the rider to confirm a prepared message or call, use yes only for clear approval and no for refusal. Report the actual result.',
      { answer: { type: 'string', enum: ['yes', 'no'] } },
      20_000,
    ),
  ];
}

const handlers = {
  // The phone checks the call is still ringing and, for "answer", that the rider's own last words
  // were a clear yes; then Telecom answers or rejects it. Pillion steps aside once a call is on.
  async answerIncomingCall(ctx, { action }) {
    const { ride } = ctx;
    if (!config.callAnswer.enabled) throw new ToolError(404, 'unknown_tool');
    if (action !== 'answer' && action !== 'decline') throw new ToolError(400, 'action_missing');
    ctx.label = 'Call';
    if (!ride.incomingCall) throw new ToolError(409, 'no_incoming_call');
    await askPhone(ride, 'call_answer', { action }, 6000);
    ride.incomingCall = null;
    return { body: { status: action === 'answer' ? 'answered' : 'declined' }, line: action === 'answer' ? '✓ Call answered' : '✓ Call declined' };
  },

  // The phone runs the SOS itself (countdown, SMS over the SIM, speaking the result); this only
  // starts it. No action line: the phone shows its own.
  async sendSos(ctx) {
    const result = await askPhone(ctx.ride, 'sos', {}, 6000);
    return { body: result, line: null };
  },

  async getNextDropEta(ctx) {
    const route = await prefetchedOr(ctx, 'eta', () => nextDropRoute(ctx.ride));
    return { body: route, line: `Next drop · ${route.distance_km} km · ${route.minutes} min` };
  },

  async getPendingDeliveries(ctx) {
    const body = await askPhone(ctx.ride, 'deliveries');
    return { body, line: null };
  },

  async getActiveDelivery(ctx) {
    const order = await askPhone(ctx.ride, 'order');
    const name = String(order.customer_name ?? '').trim();
    if (!name) throw new ToolError(409, 'customer_name_unavailable');
    return { body: { customer_name: name }, line: null };
  },

  async getCurrentTime() {
    const time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
    return { body: { time: time.format(new Date()), timezone: 'India Standard Time' }, line: null };
  },

  async getCurrentLocation(ctx) {
    const location = await askPhone(ctx.ride, 'location');
    const place = await reverseLocation(location);
    return { body: { place, approximate: true, accuracy_m: location.accuracy_m, ...locationAge(location) }, line: null };
  },

  async controlNavigation(ctx, { action }) {
    if (!['start', 'repeat', 'stop', 'eta'].includes(action)) throw new ToolError(400, 'unknown_navigation_action');
    const body = await askPhone(ctx.ride, 'navigation', { action }, 22_000);
    return { body, line: null };
  },

  async findNearby(ctx, { category, place }) {
    const query = String(place ?? '').trim().slice(0, 80);
    const kind = PLACE_CATEGORIES.includes(category) ? category : 'other';
    if (!query && kind === 'other') throw new ToolError(400, 'place_missing');
    const location = await prefetchedOr(ctx, 'location', () => askPhone(ctx.ride, 'location'));
    const results = (await placesNear(location, { category: kind, query })).map((p) => ({
      name: p.name ?? `unnamed ${query || kind}`,
      address: p.address,
      distance_km: p.distanceMeters == null ? null : round1(p.distanceMeters / 1000),
      distance_is: p.byRoad ? 'by_road' : 'straight_line',
      minutes: p.durationSeconds == null ? null : Math.max(1, Math.round(p.durationSeconds / 60)),
      open_now: p.openNow,
    }));
    const first = results[0];
    return {
      body: { place: query, results, ...locationAge(location) },
      line: first ? `${first.name} · ${first.distance_km ?? '?'} km` : `No ${query} found nearby`,
    };
  },

  async getEarnings(ctx) {
    const earnings = await prefetchedOr(ctx, 'earnings', () => askPhone(ctx.ride, 'earnings'));
    const today = earnings.today ?? {};
    return { body: earnings, line: `Today ₹${today.earned_rupees ?? '?'} · ${today.trips ?? '?'} trips` };
  },

  async getWeather(ctx) {
    const location = await prefetchedOr(ctx, 'location', () => askPhone(ctx.ride, 'location'));
    const weather = await weatherAt(location);
    return {
      body: { ...weather, ...locationAge(location) },
      line: `Weather · ${weather.temperature_c}°C, feels ${weather.feels_like_c}°C · rain ${weather.rain_chance_next_hours_percent}%`,
    };
  },

  async prepareWhatsApp(ctx, { message }) {
    return handlers.prepareSms(ctx, { message }, 'whatsapp');
  },

  async prepareSms(ctx, { message }, kind = 'sms') {
    const text = String(message ?? '').trim();
    if (!text) throw new ToolError(400, 'message_missing');
    if (text.length > 300) throw new ToolError(400, 'message_too_long');
    const { ride } = ctx;
    const label = kind === 'whatsapp' ? 'WhatsApp' : 'SMS';
    // An edit invalidates the previous draft before any provider or device call.
    const version = (ride.draftVersion ?? 0) + 1;
    ride.draftVersion = version;
    ride.pendingAction = null;
    const order = await prefetchedOr(ctx, 'order', () => askPhone(ride, 'order'));
    const name = String(order.customer_name ?? '').trim().split(/\s+/)[0];
    if (!name) throw new ToolError(409, 'no_active_order');
    const readback = smsReadback(ride.language, name, text, ride.platform, kind);
    if (Buffer.byteLength(readback) > 500) throw new ToolError(400, 'message_too_long');
    if (!ride.session) throw new ToolError(409, 'voice_offline');
    if (ride.draftVersion !== version) throw new ToolError(409, 'draft_changed');
    try {
      await ride.session.say(readback, { priority: 'INTERRUPT', interruptable: false });
    } catch {
      throw new ToolError(424, 'sms_readback_unavailable');
    }
    if (ride.draftVersion !== version) throw new ToolError(409, 'draft_changed');
    ride.pendingAction = { kind, message: text, customerName: name, orderRef: order.order_ref, at: Date.now() };
    if (ride.platform === 'web') void askPhone(ride, 'show_sms_draft', { name, text, kind, order_ref: order.order_ref }, 2500).catch(() => {});
    return {
      body: { status: 'readback_queued_awaiting_approval', customer_name: name, message: text },
      line: `${label} to ${name}: "${text}" · waiting for yes`,
    };
  },

  async prepareCall(ctx) {
    const { ride } = ctx;
    const order = await prefetchedOr(ctx, 'order', () => askPhone(ride, 'order'));
    if (order.sample_order) throw new ToolError(409, 'sample_order');
    const name = String(order.customer_name ?? '').trim().split(/\s+/)[0] || 'customer';
    ride.pendingAction = { kind: 'call', customerName: name, orderRef: order.order_ref, at: Date.now() };
    return { body: { status: 'waiting_for_rider_confirmation', customer_name: name }, line: `Call ${name}? · waiting for yes` };
  },

  async confirmPendingAction(ctx, { answer }) {
    const { ride } = ctx;
    const pending = ride.pendingAction;
    if (!pending || Date.now() - pending.at > PENDING_ACTION_TTL_MS) {
      ride.pendingAction = null;
      throw new ToolError(409, 'nothing_to_confirm');
    }
    ctx.label = { sms: 'SMS', whatsapp: 'WhatsApp', call: 'Call' }[pending.kind];
    if (answer !== 'yes') {
      ride.pendingAction = null;
      if (ride.platform === 'web') void askPhone(ride, 'clear_sms_draft', {}, 2500).catch(() => {});
      return { body: { status: 'cancelled' }, line: `${ctx.label} to ${pending.customerName} cancelled` };
    }

    const gate = pending.kind !== 'call'
      ? { allowed: Boolean(ride.turn?.at >= pending.at && isExplicitApproval(ride.turn.text)), why: 'exact_sms_approval' }
      : await confirmationGate(ride, pending);
    ctx.gate = gate.why;
    if (!gate.allowed) {
      throw new ToolError(409, 'rider_did_not_clearly_confirm', {
        rider_said: gate.riderSaid,
        next_step: 'Nothing was sent. Ask again in a few words for a clear yes or no.',
      });
    }

    if (ride.pendingAction !== pending) throw new ToolError(409, 'draft_changed');
    ride.pendingAction = null;
    if (pending.kind !== 'call') {
      const args = { message: pending.message, order_ref: pending.orderRef ?? '' };
      if (ride.platform === 'web') {
        await askPhone(ride, 'approve_sms_draft', { ...args, kind: pending.kind, name: pending.customerName }, 2500);
        return { body: { status: 'draft_approved', channel: pending.kind }, line: ctx.label + ' draft approved' };
      }
      await askPhone(ride, pending.kind, args, 15_000);
      if (pending.kind === 'whatsapp') {
        return { body: { status: 'whatsapp_draft_opened' }, line: 'WhatsApp draft opened · tap Send in WhatsApp' };
      }
      return { body: { status: 'sms_sent', customer_name: pending.customerName }, line: `✓ SMS sent to ${pending.customerName}` };
    }
    await askPhone(ride, 'call', { order_ref: pending.orderRef ?? '' }, 8000);
    return { body: { status: 'call_started', customer_name: pending.customerName }, line: `✓ Calling ${pending.customerName}` };
  },
};

export function isExplicitApproval(text) {
  const normalized = String(text ?? '').normalize('NFKC').trim().toLowerCase()
    .replace(/[.!।,]+$/gu, '').replace(/\s+/gu, ' ');
  return /^(yes|yes please|yes send it|yes send|send it|send|haan|han|haan bhejo|bhej do|bhejo|हाँ|हां|हाँ भेजो|हां भेजो|भेज दो|भेजो|ಹೌದು|ಹೌದು ಕಳುಹಿಸಿ|ಕಳುಹಿಸಿ|हो|हो पाठवा|पाठवा)$/u.test(normalized);
}

function smsReadback(language, name, text, platform, kind) {
  if (kind === 'whatsapp') {
    const question = {
      'hi-IN': 'क्या WhatsApp में ड्राफ्ट खोल दूँ?',
      hinglish: 'क्या WhatsApp में ड्राफ्ट खोल दूँ?',
      'kn-IN': 'WhatsApp ನಲ್ಲಿ ಕರಡು ತೆರೆಯಲೇ?',
      'mr-IN': 'WhatsApp मध्ये मसुदा उघडू का?',
    }[language] ?? 'Open this draft in WhatsApp?';
    return name + '. WhatsApp: ' + text + '. ' + question;
  }
  const preview = platform === 'web';
  switch (language) {
    case 'hi-IN':
    case 'hinglish': return name + ' को SMS। ' + text + '। ' + (preview ? 'क्या ड्राफ्ट मंजूर है?' : 'क्या भेज दूँ?');
    case 'kn-IN': return name + ' ಅವರಿಗೆ ಸಂದೇಶ. ' + text + '. ' + (preview ? 'ಈ ಕರಡನ್ನು ಒಪ್ಪುತ್ತೀರಾ?' : 'ಕಳುಹಿಸಲೇ?');
    case 'mr-IN': return name + ' यांना SMS. ' + text + '. ' + (preview ? 'हा मसुदा मंजूर आहे का?' : 'पाठवू का?');
    default: return 'SMS to ' + name + '. ' + text + '. ' + (preview ? 'Approve this draft?' : 'Send it?');
  }
}

/**
 * The server-side "yes" check Agora recommends for actions: the rider's own words (the ASR
 * transcript the app posted, not the LLM's reading of them) must be a clear yes according to Jev.
 * If Jev didn't answer, the LLM's judgement stands.
 */
async function confirmationGate(ride, pending) {
  const turn = ride.turn;
  if (!turn || turn.at < pending.at) return { allowed: true, why: 'no transcript since the question, LLM decides' };
  const jev = await turn.jev;
  if (jev.skipped) return { allowed: true, why: `jev ${jev.skipped}, LLM decides` };
  const yes = jev.confirmYes.toFixed(2);
  if (jev.confirm === 'yes' && jev.confirmYes >= CONFIRM_MIN_YES) return { allowed: true, why: `jev yes ${yes}` };
  return { allowed: false, why: `jev ${jev.confirm} (yes ${yes}), blocked`, riderSaid: turn.text };
}

async function nextDropRoute(ride) {
  const order = await askPhone(ride, 'order');
  if (ride.platform === 'web') {
    const sample = order.sample_route;
    if (Number.isFinite(sample?.distanceMeters) && Number.isFinite(sample?.durationSeconds)) {
      return {
        drop_address: order.drop_address,
        distance_km: round1(sample.distanceMeters / 1000),
        minutes: Math.max(1, Math.round(sample.durationSeconds / 60)),
        sample: true,
      };
    }
  }
  let location;
  try {
    location = await askPhone(ride, 'location');
  } catch (error) {
    if (!(error instanceof PhoneError)) throw error;
    throw new PhoneError(error.code, { ...error.detail, active_order: true, drop_address: order.drop_address });
  }
  const drop = await dropPoint(ride, order, location);
  const route = await routeTo(location, drop.destination);
  return {
    drop_address: order.drop_address,
    // Only the drop's locality is known (scanned address): the time is rough.
    ...(drop.approximate && { drop_precision: 'area' }),
    ...(drop.label && { drop_label: drop.label }),
    ...(location.accuracy_m == null || location.accuracy_m > 100 ? { origin_precision: 'approximate' } : {}),
    distance_km: round1(route.distanceMeters / 1000),
    minutes: Math.max(1, Math.round(route.durationSeconds / 60)),
    // 'live' (Google) or 'typical_estimate' (Geoapify: usual traffic, not today's).
    traffic: route.traffic,
    ...(route.trafficDelaySeconds != null && { traffic_delay_minutes: Math.round(route.trafficDelaySeconds / 60) }),
    ...locationAge(location),
  };
}

/**
 * Where to route to. A scanned order comes with the drop's point (looked up when the rider set it)
 * or `drop_location: 'not_found'`, or 'unchecked' if the server couldn't be reached then. The
 * seeded demo order sends only its address, geocoded as before.
 */
async function dropPoint(ride, order, near) {
  if (Number.isFinite(order.drop_lat) && Number.isFinite(order.drop_lng)) {
    return { destination: { lat: order.drop_lat, lng: order.drop_lng }, approximate: order.drop_precision === 'area', label: order.drop_label };
  }
  if (order.drop_location === 'not_found') throw new ToolError(409, 'drop_location_unknown');
  if (order.drop_location === 'unchecked' || (ride.platform === 'web' && !order.sample_route)) {
    const found = await geocodeAddress(order.drop_address, { area: order.drop_area || null, near });
    if (!('lat' in found)) throw new ToolError(409, 'drop_location_unknown', { reason: found.status });
    const approximate = found.status === 'approximate';
    if (order.order_ref) void askPhone(ride, 'save_delivery_point', { ...found, approximate, order_ref: order.order_ref }, 2500).catch(() => {});
    return { destination: found, approximate, label: found.label };
  }
  return { destination: order.drop_address, approximate: false };
}

// Without a fresh GPS fix in time the phone sends its last one (up to 5 min old); say so rather
// than present an old position as the current one.
const locationAge = (location) =>
  location?.age_s > 60 ? { location_age_minutes: Math.round(location.age_s / 60) } : {};

function prefetchedOr(ctx, key, fetcher) {
  const prefetched = takePrefetched(ctx.ride, key);
  if (prefetched) ctx.prefetchHit = true;
  return prefetched ?? fetcher();
}

/** Runs one tool call from Agora. Returns the HTTP status and JSON body for the LLM. */
export async function runTool(ride, name, args) {
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : null;
  if (!handler) return { status: 404, body: { error: 'unknown_tool' } };

  const ctx = { ride, prefetchHit: false, gate: null, label: null };
  const turn = ride.turn;
  const startedAt = Date.now();
  let status = 200;
  let body;
  let line;
  try {
    ({ body, line } = await handler(ctx, args ?? {}));
  } catch (error) {
    ({ status, body } = toolFailure(error));
    line = `✗ ${ctx.label ?? TOOL_LABELS[name]}: ${body.error.replaceAll('_', ' ')}`;
  }
  if (line) notifyRider(ride, line, status === 200);
  logTool(ride, turn, name, status === 200 ? 'ok' : body.error, startedAt, ctx);
  const language = replyLanguage(turn, ride.language);
  return { status, body: language ? { ...body, reply_language: language } : body };
}

// After a tool call the LLM's latest message is the tool result, not the rider, and it drifted to
// Hindi on English questions ("Nearest petrol pump to me" → a Hindi answer). So every result says
// which language the rider's latest words (posted by the app) were in.
const HINGLISH_WORDS = /\b(kya|kitna|kitne|kitni|kahan|kaha|hai|hain|batao|bata|mujhe|mera|meri|aaj|kal|paas|karo|chahiye|nahi|haan|bhai)\b/i;

const UNSUPPORTED_SCRIPTS = [
  [/\p{Script=Gujarati}/u, 'Gujarati'],
  [/\p{Script=Bengali}/u, 'Bengali'],
  [/\p{Script=Gurmukhi}/u, 'Punjabi'],
  [/\p{Script=Tamil}/u, 'Tamil'],
  [/\p{Script=Telugu}/u, 'Telugu'],
  [/\p{Script=Malayalam}/u, 'Malayalam'],
  [/\p{Script=Oriya}/u, 'Odia'],
];

export function replyLanguage(turn, preferred) {
  if (!turn || Date.now() - turn.at > 60_000) return null;
  const unsupported = UNSUPPORTED_SCRIPTS.find(([script]) => script.test(turn.text));
  if (unsupported) return unsupported[1] + ', only a brief supported-language notice';
  if (/[\u0C80-\u0CFF]/u.test(turn.text)) return 'Kannada';
  if (preferred === 'mr-IN' && /[\u0900-\u097F]/u.test(turn.text)) return 'Marathi';
  return /[ऀ-ॿ]/.test(turn.text) || HINGLISH_WORDS.test(turn.text) ? 'Hindi, in Devanagari script' : 'English only';
}

// Never 502/504: Cloudflare (the tunnel) swaps those for its own HTML error page, which would then
// reach the LLM instead of our JSON. 424 = a dependency (phone, maps) failed.
function toolFailure(error) {
  if (error instanceof ToolError) return { status: error.status, body: { error: error.code, ...error.detail } };
  if (error instanceof PhoneError) {
    const status = error.code === 'permission_denied' ? 403 : error.code.startsWith('phone_') ? 424 : 409;
    return { status, body: { error: error.code, ...error.detail } };
  }
  if (error instanceof MapsError) {
    console.warn(`[maps] ${error.message}`);
    return { status: 424, body: { error: error.message.split(':')[0] } };
  }
  if (error instanceof WeatherError) {
    console.warn(`[weather] ${error.message}`);
    return { status: 424, body: { error: 'weather_unavailable' } };
  }
  console.error('[tool] unexpected failure', error);
  return { status: 500, body: { error: 'internal_error' } };
}

// ---- Jev intent routing, one call per final rider transcript (posted by the app).
// Jev runs alongside the LLM, never in front of it: when it is confident, the data the LLM is about
// to ask for is fetched early. Off, slow, rate-limited or unsure → nothing happens; the LLM path is unchanged.

const PREFETCH = {
  eta: ['eta', (ride) => nextDropRoute(ride)],
  nearby: ['location', (ride) => askPhone(ride, 'location')],
  earnings: ['earnings', (ride) => askPhone(ride, 'earnings')],
  sms_customer: ['order', (ride) => askPhone(ride, 'order')],
  call_customer: ['order', (ride) => askPhone(ride, 'order')],
};

export function onRiderTurn(ride, { turnId, text }) {
  const pending =
    ride.pendingAction && Date.now() - ride.pendingAction.at < PENDING_ACTION_TTL_MS ? ride.pendingAction : null;
  const turn = { id: turnId, text, at: Date.now(), jevResult: null };
  ride.turn = turn;

  turn.jev = classifyTurn(text, pending && describePending(pending))
    .then((jev) => {
      const entry = jev.confidence >= config.jev.minConfidence ? PREFETCH[jev.intent] : null;
      if (entry) prefetch(ride, entry[0], () => entry[1](ride));
      const confirm = jev.confirm ? `, confirm=${jev.confirm} (yes ${jev.confirmYes.toFixed(2)})` : '';
      console.log(
        `[jev] ${tag(ride, turn)} ${words(text)} → ${jev.intent} ${jev.confidence.toFixed(2)}${confirm} in ${jev.ms} ms${entry ? ` · prefetching ${entry[0]}` : ''}`,
      );
      return jev;
    })
    .catch((error) => {
      if (!(error instanceof JevSkipped)) console.error('[jev] unexpected', error);
      console.log(`[jev] ${tag(ride, turn)} ${words(text)} → skipped (${error.message}); LLM routes alone`);
      return { skipped: error.message };
    })
    .then((result) => (turn.jevResult = result));
}

const describePending = (p) =>
  p.kind === 'call' ? `Phone the customer ${p.customerName}` : `${p.kind} draft to ${p.customerName}: "${p.message}"`;

// ---- Logging: one line per tool call, with how Jev's routing compared to the LLM's choice.

const TOOL_LABELS = {
  getNextDropEta: 'ETA',
  findNearby: 'Nearby',
  getEarnings: 'Earnings',
  getWeather: 'Weather',
  prepareSms: 'SMS',
  prepareWhatsApp: 'WhatsApp',
  prepareCall: 'Call',
  confirmPendingAction: 'Confirm',
  sendSos: 'SOS',
  answerIncomingCall: 'Call',
};
const TOOL_INTENT = {
  answerIncomingCall: 'chat',
  getNextDropEta: 'eta',
  findNearby: 'nearby',
  getEarnings: 'earnings',
  getWeather: 'weather',
  prepareSms: 'sms_customer',
  prepareWhatsApp: 'sms_customer',
  prepareCall: 'call_customer',
  confirmPendingAction: 'chat',
  sendSos: 'sos',
};

function logTool(ride, turn, name, outcome, startedAt, ctx) {
  const jev = turn?.jevResult;
  const routing = !turn
    ? 'no transcript'
    : !jev
      ? 'jev still pending'
      : jev.skipped
        ? `jev skipped (${jev.skipped})`
        : `jev said ${jev.intent} ${jev.intent === TOOL_INTENT[name] ? '(agrees)' : '(differs)'}`;
  const parts = [
    `[tool] ${tag(ride, turn)} ${name} → ${outcome} in ${Date.now() - startedAt} ms`,
    turn ? `called ${startedAt - turn.at} ms after transcript` : null,
    routing,
    ctx.prefetchHit ? 'prefetch hit' : null,
    ctx.gate ? `confirm: ${ctx.gate}` : null,
  ];
  console.log(parts.filter(Boolean).join(' · '));
}

const tag = (ride, turn) => `ride=${ride.channel.slice(-6)} turn=${turn?.id ?? '-'}`;
// Logs never carry what the rider said (names, numbers, addresses): only its length.
const words = (text) => `(${text.split(/\s+/).filter(Boolean).length} words)`;
const round1 = (n) => Math.round(n * 10) / 10;
