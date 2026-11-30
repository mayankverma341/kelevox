import { config } from './config.js';
import { classifyTurn, JevSkipped } from './jev.js';
import { geocodeAddress, MapsError, PLACE_CATEGORIES, placesNear, reverseLocation, routeTo } from './maps/index.js';
import { askPhone, notifyRider, PhoneError, prefetch, takePrefetched } from './rides.js';
import { weatherAt, WeatherError } from './weather.js';
import { setTimeout as delay } from 'node:timers/promises';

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
    tool(
      'completeActiveDelivery',
      'Mark the current active delivery as delivered, log its trip to earnings, and advance to the next queued stop without ending the voice ride.',
      {},
      10_000,
    ),
    tool('getCurrentTime', 'Get the current date, weekday, month, year and clock time in India. Use for calendar and time questions.'),
    tool('getCurrentLocation', 'Get the rider’s current or last known location and its accuracy. Use for where am I or exact location, never answer with an ETA.', {}, 18_000),
    tool(
      'controlNavigation',
      'Start turn-by-turn directions to the current delivery, repeat the next instruction, stop guidance, or calculate the delivery ETA from the rider’s current location.',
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
      "Reads back a WhatsApp message to the current order's customer and offers draft or direct send.",
      { message: { type: 'string', description: 'The full exact text in the rider’s intended language.' } },
      18_000,
    ),
    ...(platform === 'android' ? [tool(
      'prepareWhatsAppNumber',
      'Reads back a WhatsApp message to a complete phone number the rider just said. Use this when the rider gives a number instead of the current customer.',
      { message: { type: 'string', description: 'The full exact text in the rider’s intended language.' } },
      18_000,
    ), tool(
      'prepareCall',
      "Prepares a phone call to the current order's customer. Calls nobody: returns the customer's name so you can ask the rider to confirm.",
      {},
      8000,
    ), tool(
      'prepareNumberCall',
      'Prepares a call to a phone number the rider just said. Use this instead of prepareCall for a spoken number, even without a delivery. The tool reads back the digits and asks for approval.',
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
      'Use after a prepared message or call. Choose yes for clear approval, including a choice to open the WhatsApp draft or send directly. Choose no for a clear refusal. The server interprets delivery mode from their words.',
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
    const call = ride.incomingCall;
    const result = await askPhone(ride, 'call_answer', { action }, 6000);
    ride.incomingCall = null;
    const declined = (result.status ?? (action === 'answer' ? 'answered' : 'declined')) === 'declined';
    return { body: { status: declined ? 'declined' : 'call_pickup_requested' },
      line: call.localPrompt ? null : declined ? 'Call declined' : 'Call pickup requested' };
  },

  // The phone runs the SOS itself (countdown, SMS over the SIM, speaking the result); this only
  // starts it. No action line: the phone shows its own.
  async sendSos(ctx) {
    const result = await askPhone(ctx.ride, 'sos', {}, 6000);
    return { body: result, line: null };
  },

  async getNextDropEta(ctx) {
    const route = await nextDropRoute(ctx.ride);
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

  async completeActiveDelivery(ctx) {
    const body = await askPhone(ctx.ride, 'complete_delivery', {}, 8000);
    const completed = String(body.completed_name ?? '').trim();
    const next = String(body.next_customer ?? '').trim();
    return {
      body,
      line: completed
        ? next ? `Delivered · Next: ${next}` : `Delivered (${completed})`
        : 'Delivery completed',
    };
  },

  async getCurrentTime() {
    const now = new Date();
    const format = (options) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options }).format(now);
    return { body: {
      time: format({ hour: 'numeric', minute: '2-digit', hour12: true }),
      date: format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      month: format({ month: 'long' }),
      year: format({ year: 'numeric' }),
      timezone: 'India Standard Time',
    }, line: null };
  },

  async getCurrentLocation(ctx) {
    const location = await askPhone(ctx.ride, 'location');
    const place = await reverseLocation(location);
    return { body: { place, approximate: true, accuracy_m: location.accuracy_m, ...locationAge(location) }, line: null };
  },

  async controlNavigation(ctx, { action }) {
    if (!['start', 'repeat', 'stop', 'eta'].includes(action)) throw new ToolError(400, 'unknown_navigation_action');
    if (action === 'eta') return handlers.getNextDropEta(ctx);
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
    const earnings = await askPhone(ctx.ride, 'earnings');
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

  async prepareWhatsAppNumber(ctx, { message }) {
    if (ctx.ride.platform !== 'android') throw new ToolError(403, 'android_only');
    const existing = await reuseApproval(ctx, 'whatsapp');
    if (existing) return existing;
    return handlers.prepareSms(ctx, { message }, 'whatsapp', await recentPhoneNumber(ctx.ride));
  },

  async prepareSms(ctx, { message }, kind = 'sms', number) {
    const text = String(message ?? '').trim();
    if (!text) throw new ToolError(400, 'message_missing');
    if (text.length > 300) throw new ToolError(400, 'message_too_long');
    const { ride } = ctx;
    const label = kind === 'whatsapp' ? 'WhatsApp' : 'SMS';
    const existing = await reuseApproval(ctx, kind);
    if (existing) return existing;
    if (ride.pendingAction?.kind === kind && ride.pendingAction.message === text && ride.pendingAction.number === number &&
        Date.now() - ride.pendingAction.at < PENDING_ACTION_TTL_MS) {
      return { body: { status: 'readback_queued_awaiting_approval' }, line: null };
    }
    // An edit invalidates the previous draft before any provider or device call.
    const version = beginDraft(ride);
    const order = number ? { customer_name: 'number ending ' + number.slice(-4) }
      : await prefetchedOr(ctx, 'order', () => askPhone(ride, 'order'));
    if (ride.platform === 'android' && order.sample_order) throw new ToolError(409, 'sample_order');
    const name = number ? order.customer_name : String(order.customer_name ?? '').trim().split(/\s+/)[0];
    if (!name) throw new ToolError(409, 'no_active_order');
    const readback = smsReadback(ride.language, name, text, ride.platform, kind, ride.handsFreeWhatsApp === true);
    if (Buffer.byteLength(readback) > 500) throw new ToolError(400, 'message_too_long');
    if (!ride.session) throw new ToolError(409, 'voice_offline');
    if (ride.draftVersion !== version) throw new ToolError(409, 'draft_changed');
    try {
      await ride.session.say(readback, { priority: 'INTERRUPT', interruptable: false });
    } catch {
      throw new ToolError(424, 'sms_readback_unavailable');
    }
    if (ride.draftVersion !== version) throw new ToolError(409, 'draft_changed');
    ride.pendingAction = { kind, number, message: text, customerName: name, orderRef: order.order_ref, at: Date.now() };
    if (ride.platform === 'web') void askPhone(ride, 'show_sms_draft', { name, text, kind, order_ref: order.order_ref }, 2500).catch(() => {});
    return {
      body: { status: 'readback_queued_awaiting_approval', customer_name: name, message: text },
      line: `${label} to ${name}: "${text}" · waiting for yes`,
    };
  },

  async prepareCall(ctx) {
    const { ride } = ctx;
    if (ride.platform !== 'android') throw new ToolError(403, 'android_only');
    const existing = await reuseApproval(ctx, 'call');
    if (existing) return existing;
    if (Date.now() - (ride.turn?.at ?? 0) < 5000 && spokenPhoneNumber(ride.turn.text)) {
      return handlers.prepareNumberCall(ctx);
    }
    const version = beginDraft(ride);
    const order = await prefetchedOr(ctx, 'order', () => askPhone(ride, 'order'));
    if (ride.draftVersion !== version) throw new ToolError(409, 'draft_changed');
    if (order.sample_order) throw new ToolError(409, 'sample_order');
    const name = String(order.customer_name ?? '').trim().split(/\s+/)[0] || 'customer';
    ride.pendingAction = { kind: 'call', customerName: name, orderRef: order.order_ref, at: Date.now() };
    return { body: { status: 'waiting_for_rider_confirmation', customer_name: name }, line: `Call ${name}? · waiting for yes` };
  },

  async prepareNumberCall(ctx) {
    const { ride } = ctx;
    if (ride.platform !== 'android') throw new ToolError(403, 'android_only');
    const existing = await reuseApproval(ctx, 'call');
    if (existing) return existing;
    const number = await recentPhoneNumber(ride);
    if (ride.pendingAction?.kind === 'call' && ride.pendingAction.number === number &&
        Date.now() - ride.pendingAction.at < PENDING_ACTION_TTL_MS) {
      return { body: { status: 'readback_queued_awaiting_approval' }, line: null };
    }
    if (!ride.session) throw new ToolError(409, 'voice_offline');
    const version = beginDraft(ride);
    const digits = [...number.slice(1)].join(' ');
    const hindi = replyLanguage(ride.turn, ride.language)?.startsWith('Hindi');
    try {
      await ride.session.say(hindi ? 'इस नंबर पर कॉल करूँ? प्लस ' + digits : 'Call plus ' + digits + '?', { priority: 'INTERRUPT', interruptable: false });
    } catch {
      throw new ToolError(424, 'call_readback_unavailable');
    }
    if (ride.draftVersion !== version) throw new ToolError(409, 'draft_changed');
    ride.pendingAction = { kind: 'call', number, customerName: 'number ending ' + number.slice(-4), at: Date.now() };
    return { body: { status: 'readback_queued_awaiting_approval' }, line: 'Call ending ' + number.slice(-4) + ' · waiting for yes' };
  },

  async confirmPendingAction(ctx, { answer }) {
    const { ride } = ctx;
    const existing = await reuseApproval(ctx, undefined, true);
    if (existing) return existing;
    const pending = ride.pendingAction;
    if (!pending || Date.now() - pending.at > PENDING_ACTION_TTL_MS) {
      const raced = await reuseApproval(ctx, undefined, true);
      if (raced) return raced;
      ride.pendingAction = null;
      throw new ToolError(409, 'nothing_to_confirm');
    }
    ctx.label = { sms: 'SMS', whatsapp: 'WhatsApp', call: 'Call' }[pending.kind];
    if (answer !== 'yes') {
      ride.pendingAction = null;
      if (ride.platform === 'web') void askPhone(ride, 'clear_sms_draft', {}, 2500).catch(() => {});
      return { body: { status: 'cancelled' }, line: `${ctx.label} to ${pending.customerName} cancelled` };
    }

    const turn = await waitForRiderTurn(ride, turn => turn.at >= pending.at);
    ctx.gate = 'explicit_rider_confirmation';
    if (ride.pendingAction !== pending) {
      const raced = await reuseApproval(ctx, undefined, true);
      if (raced) return raced;
    }
    if (!turn || !isExplicitApproval(turn.text, pending.kind) || ride.incomingCall) {
      throw new ToolError(409, 'rider_did_not_clearly_confirm');
    }
    return { body: await approveOnce(ride, pending, turn), line: null };
  },
};

export function isExplicitApproval(text, kind = 'sms') {
  const normalized = cleanReply(text);
  if (kind === 'whatsapp' && whatsappMode(text)) return true;
  if (/^(?:yes(?:,? please)?|haan(?: ji)?|han|ha|हाँ(?: जी)?|हां(?: जी)?|यस|ಹೌದು|हो)$/u.test(normalized)) return true;
  if (kind === 'call') return /^(?:(?:yes,? )?call (?:it|them|the number)|go ahead and call|कॉल कर दो|हाँ कॉल करो|haan call karo)$/u.test(normalized);
  return /^(?:(?:yes,? )?send(?: it)?|go ahead and send it|haan bhejo|bhej do|bhejo|हाँ भेजो|हां भेजो|भेज दो|भेजो|ಹೌದು ಕಳುಹಿಸಿ|ಕಳುಹಿಸಿ|हो पाठवा|पाठवा)$/u.test(normalized);
}

function cleanReply(text) {
  return String(text ?? '').normalize('NFKC').trim().toLowerCase()
    .replace(/[.!।,]+$/gu, '').replace(/\s+/gu, ' ');
}

export function whatsappMode(text) {
  const words = cleanReply(text).replace(/^(?:yes|haan|हाँ|हां),? /u, '');
  if (/^(?:send(?: it)?(?: directly)?|go ahead and send it|auto[ -]?send|bhej do|bhejo|भेज दो|भेजो|सीधे भेज दो|ಸ್ವಯಂಚಾಲಿತವಾಗಿ ಕಳುಹಿಸಿ|ಕಳುಹಿಸಿ|पाठवा|थेट पाठवा)$/u.test(words)) return 'auto_send';
  if (/^(?:open(?: it| (?:the )?draft| whatsapp)?|let me check|kholo|खोल दो|ड्राफ्ट खोलो|ಕರಡು ತೆರೆಯಿರಿ|मसुदा उघडा)$/u.test(words)) return 'draft';
  return null;
}

function smsReadback(language, name, text, platform, kind, handsFreeWhatsApp) {
  if (kind === 'whatsapp') {
    const question = platform === 'web' || !handsFreeWhatsApp ? ({
      'hi-IN': 'WhatsApp में ड्राफ्ट खोलूँ?', hinglish: 'WhatsApp में ड्राफ्ट खोलूँ?',
      'kn-IN': 'WhatsApp ನಲ್ಲಿ ಕರಡು ತೆರೆಯಲೇ?', 'mr-IN': 'WhatsApp मध्ये मसुदा उघडू?',
    }[language] ?? 'Open the draft in WhatsApp?') : ({
      'hi-IN': 'ड्राफ्ट खोलूँ या सीधे भेज दूँ?',
      hinglish: 'ड्राफ्ट खोलूँ या सीधे भेज दूँ?',
      'kn-IN': 'ಕರಡು ತೆರೆಯಲೇ ಅಥವಾ ನೇರವಾಗಿ ಕಳುಹಿಸಲೇ?',
      'mr-IN': 'मसुदा उघडू की थेट पाठवू?',
    }[language] ?? 'Open the draft or send it directly?');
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

async function waitForRiderTurn(ride, accepts) {
  const deadline = Date.now() + 1500;
  do {
    if (ride.turn && accepts(ride.turn)) return ride.turn;
    await delay(75);
  } while (Date.now() < deadline);
  return null;
}

async function recentPhoneNumber(ride) {
  const since = Date.now() - 5000;
  const turn = await waitForRiderTurn(ride, turn => turn.at >= since && spokenPhoneNumber(turn.text));
  const number = spokenPhoneNumber(turn?.text);
  if (!number) throw new ToolError(400, 'spoken_number_unclear');
  return number;
}

function beginDraft(ride) {
  ride.pendingAction = null;
  ride.draftVersion = (ride.draftVersion ?? 0) + 1;
  return ride.draftVersion;
}

async function reuseApproval({ ride, commandTurn }, kind, allowDelayedConfirmation = false) {
  const handled = ride.lastApproval;
  if (!handled || handled.version !== ride.draftVersion) return null;
  const sameTurn = handled.turn === ride.turn || handled.turn === commandTurn;
  const lateConfirmation = allowDelayedConfirmation && !ride.pendingAction && Date.now() - handled.turn.at < 20_000;
  if (!sameTurn && !lateConfirmation) return null;
  if (kind && kind !== handled.kind) throw new ToolError(409, 'approval_already_used');
  const body = await handled.result;
  return { body: sameTurn ? body : { ...body, previous_action: true }, line: null };
}

function approveOnce(ride, pending, turn, cancelled = false) {
  if (ride.lastApproval?.turn === turn) return ride.lastApproval.result;
  if (ride.pendingAction !== pending) throw new ToolError(409, 'draft_changed');
  ride.pendingAction = null;
  const result = (async () => {
    if (cancelled && ride.platform === 'web') {
      await askPhone(ride, 'clear_sms_draft', {}, 2500).catch(() => {});
    }
    const mode = pending.kind === 'whatsapp' && ride.handsFreeWhatsApp ? whatsappMode(turn.text) ?? 'draft' : 'draft';
    const body = cancelled ? { status: 'cancelled' } : await executeApprovedAction(ride, pending, mode);
    const line = {
      cancelled: 'Action cancelled',
      draft_approved: 'Message draft approved',
      sms_sent: 'SMS accepted by the phone’s carrier',
      whatsapp_draft_opened: 'WhatsApp draft opened. Tap Send in WhatsApp.',
      whatsapp_send_requested: 'Tapped Send in WhatsApp',
      whatsapp_draft_needs_setup: 'Draft opened · enable Hands-free WhatsApp to send by voice',
      whatsapp_draft_unverified: 'Draft left open · check the customer and tap Send',
      call_started: 'Call requested',
    }[body.status];
    notifyRider(ride, line);
    return body;
  })();
  ride.lastApproval = { turn, kind: pending.kind, version: ride.draftVersion, result };
  result.catch(error => notifyRider(ride, 'Action failed · ' + toolFailure(error).body.error.replaceAll('_', ' '), false));
  return result;
}

async function executeApprovedAction(ride, pending, mode) {
  if (pending.kind === 'call') {
    const args = pending.number ? { number: pending.number } : { order_ref: pending.orderRef ?? '' };
    const result = await askPhone(ride, 'call', args, 8000);
    if (result.status !== 'calling') throw new ToolError(424, 'call_failed');
    return { status: 'call_started', customer_name: pending.customerName };
  }
  const args = { message: pending.message, order_ref: pending.orderRef ?? '' };
  if (ride.platform === 'web') {
    await askPhone(ride, 'approve_sms_draft', { ...args, kind: pending.kind, name: pending.customerName }, 2500);
    return { status: 'draft_approved', channel: pending.kind };
  }
  if (pending.kind === 'whatsapp') {
    const data = await askPhone(ride, 'whatsapp', { ...args, mode, ...(pending.number ? { number: pending.number.slice(1) } : {}) }, 15_000);
    if (!['whatsapp_send_requested', 'whatsapp_draft_opened', 'whatsapp_draft_needs_setup', 'whatsapp_draft_unverified'].includes(data.status)) {
      throw new ToolError(409, data.status || 'whatsapp_unavailable');
    }
    return { status: data.status };
  }
  const result = await askPhone(ride, 'sms', args, 15_000);
  if (result.status !== 'sent') throw new ToolError(424, 'sms_unconfirmed');
  return { status: 'sms_sent', customer_name: pending.customerName };
}

export function spokenPhoneNumber(text = '') {
  const englishDigits = 'zero one two three four five six seven eight nine'.split(' ');
  const hindiDigits = 'शून्य एक दो तीन चार पाँच छह सात आठ नौ'.split(' ');
  const normalized = text.normalize('NFKC')
    .replace(/[०-९೦-೯]/gu, digit => String(digit.codePointAt(0) - (digit < '೦' ? '०' : '೦').codePointAt(0)))
    .replace(/\bplus\b|प्लस/giu, '+')
    .replace(/[\p{L}\p{M}]+/gu, word => {
      const english = englishDigits.indexOf(word.toLowerCase());
      const native = hindiDigits.indexOf(word);
      return english >= 0 || native >= 0 ? String(Math.max(english, native)) : word;
    });
  const numbers = new Set();
  for (const match of normalized.matchAll(/\+?[\s(]*\d(?:[\d ().-]*\d)?/gu)) {
    const input = match[0].trim();
    const digits = input.replace(/\D/gu, '');
    if (input.startsWith('+')) {
      if (/^[1-9]\d{9,14}$/u.test(digits)) numbers.add('+' + digits);
    } else if (/^91\d{10}$/u.test(digits)) numbers.add('+' + digits);
    else if (/^0[1-9]\d{9}$/u.test(digits)) numbers.add('+91' + digits.slice(1));
    else if (/^[1-9]\d{9}$/u.test(digits)) numbers.add('+91' + digits);
  }
  return numbers.size === 1 ? [...numbers][0] : null;
}

async function nextDropRoute(ride) {
  const order = await askPhone(ride, 'order');
  let location;
  try {
    location = await askPhone(ride, 'location');
    if (!Number.isFinite(location?.lat) || Math.abs(location.lat) > 90
      || !Number.isFinite(location.lng) || Math.abs(location.lng) > 180 || location.age_s > 60) {
      throw new PhoneError('location_unavailable');
    }
  } catch (error) {
    if (!(error instanceof PhoneError)) throw error;
    throw new PhoneError(error.code, { ...error.detail, active_order: true, drop_address: order.drop_address });
  }
  const drop = await dropPoint(ride, order, location);
  const route = await routeTo(location, drop.destination);
  if (!Number.isFinite(route.durationSeconds) || !Number.isFinite(route.distanceMeters)
    || route.durationSeconds < 0 || route.distanceMeters < 0 || (route.durationSeconds === 0 && route.distanceMeters > 0)) {
    throw new MapsError('no_route_found');
  }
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
  };
}

/**
 * Where to route to. A scanned order comes with the drop's point (looked up when the rider set it)
 * or `drop_location: 'not_found'`, or 'unchecked' if the server couldn't be reached then. The
 * demo order uses its seeded destination coordinates and the rider's live origin.
 */
async function dropPoint(ride, order, near) {
  if (Number.isFinite(order.drop_lat) && Number.isFinite(order.drop_lng)) {
    return { destination: { lat: order.drop_lat, lng: order.drop_lng }, approximate: order.drop_precision === 'area', label: order.drop_label };
  }
  if (['not_found', 'unchecked'].includes(order.drop_location) || ride.platform === 'web') {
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

  const ctx = { ride, commandTurn: ride.turn, prefetchHit: false, gate: null, label: null };
  const turn = ride.turn;
  const startedAt = Date.now();
  let status = 200;
  let body;
  let line;
  try {
    ({ body, line } = await handler(ctx, args ?? {}));
  } catch (error) {
    ({ status, body } = toolFailure(error));
    const reason = body.error === 'no_active_navigation' ? 'Start directions first' : body.error.replaceAll('_', ' ');
    line = `✗ ${ctx.label ?? TOOL_LABELS[name] ?? 'Voice action'} · ${reason}`;
  }
  if (line) notifyRider(ride, line, status === 200);
  logTool(ride, turn, name, status === 200 ? 'ok' : body.error, startedAt, ctx);
  const language = replyLanguage(turn, ride.language);
  return { status, body: language ? { ...body, reply_language: language } : body };
}

// After a tool call the LLM's latest message is the tool result, not the rider, and it drifted to
// Hindi on English questions ("Nearest petrol pump to me" → a Hindi answer). So every result says
// which language to use, including the selected Hinglish mode.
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
  const hinglish = 'conversational Hinglish, using native script for Hindi words and Latin script for English words';
  if (!turn || Date.now() - turn.at > 60_000) return preferred === 'hinglish' ? hinglish : null;
  const unsupported = UNSUPPORTED_SCRIPTS.find(([script]) => script.test(turn.text));
  if (unsupported) return unsupported[1] + ', only a brief supported-language notice';
  if (/[\u0C80-\u0CFF]/u.test(turn.text)) return 'Kannada';
  if (preferred === 'mr-IN' && /[\u0900-\u097F]/u.test(turn.text)) return 'Marathi';
  if (preferred === 'hinglish') return hinglish;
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
  nearby: ['location', (ride) => askPhone(ride, 'location')],
  sms_customer: ['order', (ride) => askPhone(ride, 'order')],
  call_customer: ['order', (ride) => askPhone(ride, 'order')],
};

export function onRiderTurn(ride, { turnId, text }) {
  if (ride.turn?.id === turnId && ride.turn.text === text && Date.now() - ride.turn.at < 10_000) return;
  const pending =
    ride.pendingAction && Date.now() - ride.pendingAction.at < PENDING_ACTION_TTL_MS ? ride.pendingAction : null;
  const turn = { id: turnId, text, at: Date.now(), jevResult: null };
  ride.turn = turn;
  if (pending && !ride.incomingCall) {
    const refused = /^(?:no|no thanks|cancel|do not send|don['’]t send|nahi|nahin|नहीं|नही|रद्द करो|ಬೇಡ|नको)[.!। ]*$/iu.test(text);
    if (refused || (pending.autoConfirm !== false && isExplicitApproval(text, pending.kind))) {
      void approveOnce(ride, pending, turn, refused).catch(() => {});
    } else {
      pending.autoConfirm = false;
    }
  }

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
  getPendingDeliveries: 'Queue',
  getActiveDelivery: 'Order',
  completeActiveDelivery: 'Delivery',
  getCurrentTime: 'Time',
  getCurrentLocation: 'Location',
  controlNavigation: 'Navigation',
  findNearby: 'Nearby',
  getEarnings: 'Earnings',
  getWeather: 'Weather',
  prepareSms: 'SMS',
  prepareWhatsApp: 'WhatsApp',
  prepareWhatsAppNumber: 'WhatsApp',
  prepareCall: 'Call',
  prepareNumberCall: 'Call',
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
  prepareWhatsAppNumber: 'sms_customer',
  prepareCall: 'call_customer',
  prepareNumberCall: 'call_customer',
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
