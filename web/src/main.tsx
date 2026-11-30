import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDown, ArrowUp, AudioLines, Bike, Check, ChevronRight, Clock3, CloudSun, Compass,
  Headphones, MapPin, Mic, MicOff, Moon, Navigation, Package, Phone, Plus, Radio, ScanLine,
  Send, Settings, ShieldCheck, Siren, Sun, Trash2, Wallet, X,
} from 'lucide-react';
import {
  demoOrders, earningSummary, jsonApi, languages, locate, metresBetween, money, prompts, whatsappLink,
  readStorage, sampleRoute, writeStorage, type Capabilities, type Language, type Order, type Point,
  type Route, type Trip,
} from './data';
import { listenOnce, speakPreview, startLiveVoice, type VoiceSession } from './voice';
import { scanOrder, type OrderFields } from './scan';
import './styles.css';

type Tab = 'Ride' | 'Earnings' | 'Safety';
type Line = { speaker: 'rider' | 'copilot' | 'activity'; text: string; subtitle?: string };
type Draft = { recipient: string; text: string; orderRef?: string; kind?: 'sms' | 'whatsapp'; approved?: boolean };
type ActiveRoute = { order: Order; route: Route; step: number };

const featureRows = [
  { title: 'Customer calls', detail: 'Place, answer, or decline calls by voice.', Icon: Phone },
  { title: 'Customer SMS', detail: 'Send an approved text using your phone’s SIM.', Icon: Send },
  { title: 'Crash detection', detail: 'Checks whether you’re okay after a suspected fall.', Icon: ShieldCheck },
  { title: 'Offline SOS', detail: 'Texts your location over your phone’s SIM.', Icon: Siren },
  { title: 'Live Guardian', detail: 'Share live location and audio with your emergency contact.', Icon: Radio },
];
const defaultCapabilities = { voice: false, maps: false, weather: false };

function remaining(route: Route, step: number) {
  if (!step) return { meters: route.distanceMeters, minutes: Math.ceil(route.durationSeconds / 60) };
  const total = route.steps.reduce((sum, item) => sum + item.meters, 0);
  const meters = route.steps.slice(step).reduce((sum, item) => sum + item.meters, 0);
  const fraction = total > 0 ? meters / total : 0;
  return { meters: Math.round(route.distanceMeters * fraction), minutes: Math.ceil(route.durationSeconds * fraction / 60) };
}

function App() {
  const [tab, setTab] = useState<Tab>('Ride');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => readStorage('theme', 'dark'));
  const [language, setLanguage] = useState<Language>(() => readStorage('language', 'en-IN'));
  const [captions, setCaptions] = useState(() => readStorage('captions', true));
  const [orders, setOrders] = useState<Order[]>(() => readStorage('orders', []));
  const [selected, setSelected] = useState(() => readStorage('selected', ''));
  const [trips, setTrips] = useState<Trip[]>(() => readStorage('trips', []));
  const [capabilities, setCapabilities] = useState<Capabilities>(defaultCapabilities);
  const [sessionMode, setSessionMode] = useState<'idle' | 'preview' | 'live' | 'connecting'>('idle');
  const [status, setStatus] = useState('Ready');
  const [muted, setMuted] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [typed, setTyped] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanned, setScanned] = useState<OrderFields>();
  const [draft, setDraft] = useState<Draft>();
  const [activeRoute, setActiveRoute] = useState<ActiveRoute>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const launchStarted = useRef(0);
  const rideOrderId = useRef<string>(undefined);
  const breakReminder = useRef(false);
  const session = useRef<VoiceSession>(undefined);
  const voiceStart = useRef<AbortController>(undefined);
  const stopRecognition = useRef<() => void>(undefined);
  const voiceHost = useRef<HTMLDialogElement>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  const currentOrder = orders.find(order => order.id === selected) ?? orders[0];
  const draftLink = draft?.kind === 'whatsapp' && draft.orderRef === currentOrder?.id && !currentOrder?.sample
    ? whatsappLink(currentOrder?.customerPhone, draft.text) : undefined;
  const rideSummary = earningSummary(trips);
  const summary = sessionMode === 'preview' ? earningSummary(trips, new Date(), true) : rideSummary;
  const context = useRef({ currentOrder, orders, summary: rideSummary, captions, activeRoute });
  context.current = { currentOrder, orders, summary: rideSummary, captions, activeRoute };
  const pendingReroute = useRef(0);
  const active = sessionMode === 'preview' || sessionMode === 'live';

  useEffect(() => {
    const abort = new AbortController();
    fetch('/web/capabilities', { signal: abort.signal })
      .then(response => response.ok ? response.json() : defaultCapabilities)
      .then(setCapabilities)
      .catch(() => {});
    return () => abort.abort();
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; writeStorage('theme', theme); }, [theme]);
  useEffect(() => { writeStorage('language', language); }, [language]);
  useEffect(() => { writeStorage('captions', captions); }, [captions]);
  useEffect(() => { writeStorage('orders', orders); writeStorage('selected', selected); }, [orders, selected]);
  useEffect(() => { writeStorage('trips', trips); }, [trips]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - launchStarted.current) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active]);
  useEffect(() => {
    if (!active || elapsed < 7200 || breakReminder.current) return;
    breakReminder.current = true;
    const reminder = 'You’ve been riding for two hours. Take a break when you can.';
    setNotice(reminder);
    if (sessionMode === 'preview') speakPreview(reminder, language);
  }, [active, elapsed, sessionMode, language]);
  useEffect(() => {
    const stopOnPageExit = () => {
      const pendingStart = voiceStart.current;
      voiceStart.current = undefined;
      pendingStart?.abort();
      stopRecognition.current?.();
      stopRecognition.current = undefined;
      const previous = session.current;
      session.current = undefined;
      void previous?.stop();
    };
    const restorePage = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setSessionMode('idle');
      setStatus('Ready');
      setMuted(false);
      setActiveRoute(undefined);
      setDraft(undefined);
    };
    window.addEventListener('pagehide', stopOnPageExit);
    window.addEventListener('pageshow', restorePage);
    return () => {
      window.removeEventListener('pagehide', stopOnPageExit);
      window.removeEventListener('pageshow', restorePage);
      stopOnPageExit();
    };
  }, []);

  const addLine = (speaker: Line['speaker'], text: string, subtitle?: string) => {
    setLines(current => [...current.slice(-24), { speaker, text, subtitle }]);
  };

  function respond(text: string, spoken = text) {
    addLine(sessionMode === 'preview' ? 'copilot' : 'activity', text);
    if (sessionMode === 'preview') speakPreview(spoken, language);
  }

  function announceRoute(text: string) {
    respond(text);
    if (sessionMode === 'live') void session.current?.say(text).catch(() => setNotice('Voice guidance is unavailable. Follow the directions on screen when parked.'));
  }

  function addSubtitle(text: string, english: string) {
    setLines(current => current.map(line => line.text === text ? { ...line, subtitle: english } : line));
  }

  async function routeFor(order: Order, point?: Point) {
    if (order.sample) return sampleRoute(order);
    const origin = point ?? await locate();
    const drop = order.point ?? await lookupDrop(order, origin);
    if (!drop) throw new Error('The delivery address could not be located. Add a street, landmark or PIN code.');
    const route = await jsonApi<Route>('/web/route', { origin, destination: drop });
    return order.approximate || (order.point == null && 'approximate' in drop && drop.approximate)
      ? { ...route, approximate: true } : route;
  }

  useEffect(() => {
    if (!activeRoute || activeRoute.route.sample || !navigator.geolocation) return;
    const { order, route } = activeRoute;
    if (!route.steps[activeRoute.step]) return;
    const completionPoint = route.steps[activeRoute.step + 1]?.point ?? route.destination ?? order.point;
    if (!completionPoint) return;
    let advanced = false;
    let closest = Infinity;
    const tracking = navigator.geolocation.watchPosition(position => {
      if (advanced || position.coords.accuracy > 60) return;
      const point = { lat: position.coords.latitude, lng: position.coords.longitude };
      const distance = metresBetween(point, completionPoint);
      closest = Math.min(closest, distance);
      if (distance <= 38) {
        advanced = true;
        const following = route.steps[activeRoute.step + 1];
        setActiveRoute(current => current?.route === route ? { ...current, step: current.step + 1 } : current);
        announceRoute(following?.text ?? (route.approximate ? 'You’re at the approximate drop.' : 'You’re at the drop.'));
      } else if (closest < 160 && distance > closest + 120 && Date.now() - pendingReroute.current > 25_000) {
        pendingReroute.current = Date.now();
        void routeFor(order, point).then(newRoute => {
          setActiveRoute(current => current?.route === route ? { order, route: newRoute, step: 0 } : current);
          if (!advanced) announceRoute('Route updated. ' + (newRoute.steps[0]?.text ?? 'Follow the updated route.'));
        }).catch(() => setNotice('The route could not be updated.'));
      }
    }, () => setNotice('Location is unavailable. Guidance is paused.'), { enableHighAccuracy: true, maximumAge: 5000 });
    return () => {
      advanced = true;
      navigator.geolocation.clearWatch(tracking);
    };
  }, [activeRoute, language, capabilities.maps, sessionMode]);

  async function runCommand(value: string) {
    const phrase = value.trim();
    if (!phrase) return;
    addLine('rider', phrase);
    setTyped('');
    setBusy(true);
    const words = phrase.toLowerCase();
    try {
      if (/^(yes|haan|han|हाँ|हां|हो|ಹೌದು)[.! ]*$/iu.test(words) && draft) {
        setDraft({ ...draft, approved: true });
        respond(draft.kind === 'whatsapp' ? 'Draft approved. Open WhatsApp to send it.' : 'Draft approved. Copy it, or use Android to send SMS.');
      } else if (/cancel|रद्द|ಬೇಡ/i.test(words) && draft) {
        setDraft(undefined);
        respond('Draft cancelled.');
      } else if (draft && /^(change|replace|badal|बदल)/i.test(words)) {
        const edit = phrase.match(/^(?:change|replace|badal|बदल)\s+(.+?)\s+(?:to|with|se)\s+(.+)$/i);
        if (!edit || !draft.text.toLowerCase().includes(edit[1].toLowerCase())) {
          respond('Say what to replace and the new wording.');
        } else {
          const start = draft.text.toLowerCase().indexOf(edit[1].toLowerCase());
          const text = draft.text.slice(0, start) + edit[2] + draft.text.slice(start + edit[1].length);
          setDraft({ ...draft, text, approved: false });
          respond((draft.kind === 'whatsapp' ? 'WhatsApp' : 'SMS') + ' to ' + draft.recipient + '. “' + text + '” Approve this draft?');
        }
      } else if (/stop (navigation|directions)|navigation band|नेविगेशन बंद/i.test(words)) {
        setActiveRoute(undefined);
        respond('Navigation stopped.');
      } else if (/repeat|दोबारा|पुन्हा|ಮತ್ತೆ/i.test(words) && activeRoute) {
        respond(activeRoute.route.steps[activeRoute.step]?.text ?? 'You’re at the drop.');
      } else if (/pending|baaki|baki|बाकी|ಬಾಕಿ|upcoming|remaining/i.test(words)) {
        const remaining = orders.length;
        const brief = orders.slice(0, 2).map(order => order.area || order.address).join(' and ');
        const local: Partial<Record<Language, string>> = {
          'hi-IN': remaining + ' डिलीवरी बाकी हैं।',
          hinglish: remaining + ' delivery बाकी हैं।',
          'kn-IN': remaining + ' ಡೆಲಿವರಿಗಳು ಬಾಕಿ ಇವೆ.',
          'mr-IN': remaining + ' डिलिव्हरी बाकी आहेत.',
        };
        respond((local[language] ?? remaining + (remaining === 1 ? ' delivery' : ' deliveries') + ' pending.') + (brief ? ' ' + brief + '.' : ''));
      } else if (/earn|how much did i (?:make|made)|completed (?:rides|deliveries)|how many rides|kamay|kama[iy]|कमाई|कमाया|कमाव|ಗಳಿಸಿ|ಗಳಿಕೆ/i.test(words)) {
        const yesterday = /yesterday|कल|काल/i.test(words);
        const totals = yesterday ? summary.yesterday_full_day : summary.today;
        const amount = totals.earned_rupees;
        const local: Partial<Record<Language, string>> = {
          'hi-IN': 'आज की कमाई ' + amount + ' रुपये।',
          hinglish: 'आज ' + amount + ' रुपये कमाए।',
          'kn-IN': 'ಇಂದಿನ ಗಳಿಕೆ ' + amount + ' ರೂಪಾಯಿ.',
          'mr-IN': 'आजची कमाई ' + amount + ' रुपये.',
        };
        respond(((yesterday ? undefined : local[language]) ?? (yesterday ? 'Yesterday' : 'Today') + ' you recorded ' + money(amount) + ' across ' + totals.trips + ' rides.') + (totals.sample ? ' Includes sample trips.' : ''));
      } else if (/sms|text|message|whatsapp|bhejo|भेजो|मेसेज|संदेश|ಸಂದೇಶ/i.test(words)) {
        if (!currentOrder) return respond('Add a delivery before drafting a message.');
        const text = phrase.match(/(?:that|ki|कि|saying|बोलो)\s+(.+)/iu)?.[1] ?? phrase.match(/[:“"]\s*(.+?)["”]?$/)?.[1];
        if (!text) return respond('Tell me what the message should say.');
        const kind = /whatsapp/i.test(words) ? 'whatsapp' : 'sms';
        setDraft({ recipient: currentOrder.name, text, orderRef: currentOrder.id, kind });
        respond((kind === 'whatsapp' ? 'WhatsApp' : 'SMS') + ' to ' + currentOrder.name + '. “' + text + '” Approve this draft?');
      } else if (/navigate|directions|turn.by.turn|navigation|रास्ता|ದಾರಿ|मार्ग/i.test(words)) {
        if (!currentOrder) return respond('Add a delivery to get directions.');
        const route = await routeFor(currentOrder);
        setActiveRoute({ order: currentOrder, route, step: 0 });
        announceRoute((route.sample ? 'Sample route. ' : route.approximate ? 'Directions to the approximate drop. ' : '') + (route.steps[0]?.text ?? 'The route is ready.'));
      } else if (/^(?:where(?:'s| is) (?:my |the )?)?(?:next (?:stop|drop)|नेक्स्ट (?:स्टॉप|टॉप|ड्रॉप)(?: कहां पर है)?)[?. ]*$/iu.test(words)) {
        if (!currentOrder) return respond('Add a delivery to check the next stop.');
        respond('Your next drop is ' + (currentOrder.area || currentOrder.address) + '.');
      } else if (/\b(?:date|month|weekday|year|day of the week)\b|तारीख|कौन सा महीना|कौन सा दिन|वर्ष/iu.test(words)) {
        const date = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        respond(date + ' in India.');
      } else if (/^(?:what(?:'s| is) the (?:current )?time|what time is it|current time|समय क्या है|कितने बजे हैं)[?. ]*$/iu.test(words)) {
        respond(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }) + ' India Standard Time.');
      } else if (/next|drop|eta|how far|kitna|दूर|ದೂರ|नेक्स्ट|स्टॉप|ड्रॉप|टॉप|ऐस्टीमेटेड|डिलीवरी|how long|time/i.test(words)) {
        if (!currentOrder) return respond('Add a delivery to get an ETA.');
        const current = activeRoute?.order.id === currentOrder.id ? activeRoute : undefined;
        const route = current?.route ?? await routeFor(currentOrder);
        const { minutes } = remaining(route, current?.step ?? 0);
        if (minutes === 0) return respond('You’re at the drop.');
        const local: Partial<Record<Language, string>> = {
          'hi-IN': 'अगली डिलीवरी लगभग ' + minutes + ' मिनट दूर है।',
          hinglish: 'अगला drop करीब ' + minutes + ' मिनट दूर है।',
          'kn-IN': 'ಮುಂದಿನ ಡೆಲಿವರಿಗೆ ಸುಮಾರು ' + minutes + ' ನಿಮಿಷ.',
          'mr-IN': 'पुढची डिलिव्हरी साधारण ' + minutes + ' मिनिटांवर आहे.',
        };
        respond((route.sample ? 'Sample ETA. ' : route.approximate ? 'Estimate to the drop area. ' : '')
          + (local[language] ?? 'Your next drop is about ' + minutes + ' minutes away.'));
      } else if (/weather|rain|mausam|मौसम|ಹವಾಮಾನ/i.test(words)) {
        if (!capabilities.weather) return respond('Live weather is unavailable in preview.');
        const weather = await jsonApi<{ temperature_c: number; rain_chance_next_hours_percent: number }>('/web/weather', await locate());
        respond('It’s ' + weather.temperature_c + ' degrees with a ' + weather.rain_chance_next_hours_percent + ' percent chance of rain.');
      } else if (/petrol|fuel|pump|puncture|atm|toilet/i.test(words)) {
        if (!capabilities.maps) return respond('Nearby search needs live maps.');
        const category = /atm/i.test(words) ? 'atm' : /toilet/i.test(words) ? 'toilet' : /puncture/i.test(words) ? 'bike_repair' : 'fuel';
        const places = await jsonApi<Array<{ name?: string; address: string }>>('/web/nearby', { origin: await locate(), category });
        respond(places[0] ? (places[0].name ?? 'Nearest result') + ', ' + places[0].address + '.' : 'No matching places nearby.');
      } else if (/sos|emergency|call|crash/i.test(words)) {
        respond('Calls and emergency alerts are available in the Android app.');
      } else {
        respond('Try asking for your next drop, pending deliveries, or today’s earnings.');
      }
    } catch (error) {
      respond(error instanceof Error ? error.message : 'That action is unavailable.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLiveDevice({ action, args }: { action: string; args?: Record<string, string> }) {
    const data = context.current;
    if (action === 'location') {
      try { return await locate(); } catch { throw new Error('location_unavailable'); }
    }
    if (action === 'earnings') return data.summary;
    if (action === 'deliveries') return {
      count: data.orders.length,
      stops: (data.currentOrder
        ? [data.currentOrder, ...data.orders.filter(order => order.id !== data.currentOrder?.id)]
        : data.orders).slice(0, 5).map(order => ({ area: order.area, address: order.address, sample: order.sample === true })),
    };
    if (action === 'order' && data.currentOrder) {
      const order = data.currentOrder;
      return {
        customer_name: order.name, drop_address: order.address, drop_area: order.area, order_ref: order.id,
        ...(order.sample ? { sample_order: true, sample_route: sampleRoute(order) } : {}),
        ...(order.point ? { drop_lat: order.point.lat, drop_lng: order.point.lng, drop_precision: order.approximate ? 'area' : 'exact', drop_label: order.dropLabel } : {}),
      };
    }
    if (action === 'save_delivery_point' && args?.order_ref && args.order_ref === data.currentOrder?.id) {
      const lat = Number(args.lat);
      const lng = Number(args.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('invalid_drop_point');
      saveDrop(args.order_ref, { lat, lng, approximate: String(args.approximate) === 'true', label: args.label });
      return { status: 'saved' };
    }
    if (action === 'navigation') {
      if (!data.currentOrder) throw new Error('no_active_order');
      if (args?.action === 'stop') {
        setActiveRoute(undefined);
        return { status: 'navigation_stopped' };
      }
      if (args?.action === 'repeat' || args?.action === 'eta') {
        const active = data.activeRoute;
        if (!active) throw new Error('no_active_navigation');
        return { status: 'navigation_active', instruction: active.route.steps[active.step]?.text ?? 'You’re at the drop.', minutes: remaining(active.route, active.step).minutes };
      }
      const order = data.currentOrder;
      const route = await routeFor(order);
      setActiveRoute({ order, route, step: 0 });
      return { status: 'navigation_started', instruction: route.steps[0]?.text, minutes: Math.round(route.durationSeconds / 60), approximate: route.approximate === true };
    }
    if (action === 'show_sms_draft') {
      if (args?.name && args.text) setDraft({ recipient: args.name, text: args.text,
        orderRef: args.order_ref, kind: args.kind === 'whatsapp' ? 'whatsapp' : 'sms' });
      return { status: 'draft_visible' };
    }
    if (action === 'approve_sms_draft') {
      if (!args?.order_ref || args.order_ref !== data.currentOrder?.id) throw new Error('draft_order_changed');
      setDraft({ recipient: args.name, text: args.message, orderRef: args.order_ref,
        kind: args.kind === 'whatsapp' ? 'whatsapp' : 'sms', approved: true });
      return { status: 'draft_approved' };
    }
    if (action === 'clear_sms_draft') {
      setDraft(undefined);
      return { status: 'cancelled' };
    }
    throw new Error(action === 'order' ? 'no_active_order' : 'android_only');
  }

  async function startRide() {
    if (voiceStart.current || sessionMode === 'live') return;
    const controller = new AbortController();
    voiceStart.current = controller;
    setTab('Ride');
    setLines([]);
    setNotice('');
    launchStarted.current = Date.now();
    rideOrderId.current = currentOrder?.id;
    breakReminder.current = false;
    setElapsed(0);
    setSessionMode('connecting');
    setStatus('Connecting');
    try {
      const available = await jsonApi<Capabilities>('/web/capabilities');
      controller.signal.throwIfAborted();
      setCapabilities(available);
      if (!available.voice) throw new Error('The server reports live voice is unavailable.');
      const opened = await startLiveVoice({
        line: addLine, subtitle: addSubtitle, shouldTranslate: () => context.current.captions,
        device: handleLiveDevice, status: setStatus,
        ended: () => {
          session.current = undefined;
          setSessionMode('idle');
          setStatus('Voice offline');
          setMuted(false);
          setDraft(undefined);
          setNotice('The voice session ended. Tap Start ride to reconnect.');
        },
      }, language, controller.signal);
      if (controller.signal.aborted) {
        await opened.stop();
        return;
      }
      session.current = opened;
      setSessionMode('live');
    } catch (error) {
      if (controller.signal.aborted) return;
      setSessionMode('idle');
      setStatus('Voice offline');
      const detail = error instanceof Error ? error.message : 'Connection failed.';
      setNotice('Live voice could not connect. ' + detail + ' Tap Start ride to retry.');
    } finally {
      if (voiceStart.current === controller) voiceStart.current = undefined;
    }
  }

  function endRide() {
    stopRecognition.current?.();
    stopRecognition.current = undefined;
    const completed = orders.find(order => order.id === rideOrderId.current);
    if (completed && (sessionMode === 'live' || completed.sample)) completeOrder(completed);
    else setNotice(sessionMode === 'live' ? 'Ride ended.' : 'Preview ended.');
    rideOrderId.current = undefined;
    void session.current?.stop();
    session.current = undefined;
    setSessionMode('idle');
    setActiveRoute(undefined);
    setDraft(undefined);
    setStatus('Ready');
    setMuted(false);
    window.speechSynthesis?.cancel();
  }

  function startPreview() {
    setLines([]);
    setSessionMode('preview');
    setStatus('Preview');
    setNotice('Browser preview uses your browser’s speech recognition and voice.');
    launchStarted.current = Date.now();
    rideOrderId.current = currentOrder?.id;
    setElapsed(0);
  }

  function saveDrop(id: string, drop: Point & { approximate?: boolean; label?: string }) {
    setOrders(current => current.map(order => order.id === id
      ? { ...order, point: { lat: drop.lat, lng: drop.lng }, approximate: !!drop.approximate, dropLabel: drop.label } : order));
  }

  async function lookupDrop(order: Order, near?: Point) {
    const result = await jsonApi<Partial<Point> & { status: string; label?: string }>('/web/geocode',
      { address: order.address, area: order.area, near });
    if (typeof result.lat !== 'number' || typeof result.lng !== 'number') return undefined;
    const drop = { lat: result.lat, lng: result.lng, label: result.label, approximate: result.status === 'approximate' };
    saveDrop(order.id, drop);
    return drop;
  }

  function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    const address = String(data.get('address') ?? '').trim();
    const area = String(data.get('area') ?? '').trim();
    const payout = Number(data.get('payout') ?? 0);
    if (!name || !address || !Number.isFinite(payout) || payout < 0) return;
    const customerPhone = String(data.get('phone') ?? '').trim();
    const order = { id: globalThis.crypto?.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'), name, address, area, payout, customerPhone };
    setOrders(current => [...current, order]);
    setSelected(order.id);
    if (active) rideOrderId.current = order.id;
    setShowForm(false);
    setScanned(undefined);
    setNotice('Delivery added.');
    if (capabilities.maps) void lookupDrop(order).catch(() => {});
  }

  function removeOrder(order: Order) {
    if (rideOrderId.current === order.id) rideOrderId.current = undefined;
    setOrders(current => current.filter(item => item.id !== order.id));
    if (activeRoute?.order.id === order.id) setActiveRoute(undefined);
    if (draft?.orderRef === order.id) setDraft(undefined);
    setNotice('Delivery removed.');
  }

  function completeOrder(order: Order) {
    setTrips(existing => [...existing, { endedAt: Date.now(), payout: order.payout, sample: order.sample }]);
    removeOrder(order);
    setNotice(order.sample ? 'Sample delivery completed.' : 'Delivery completed and saved to earnings.');
  }

  function moveOrder(index: number, delta: number) {
    setOrders(existing => {
      const updated = [...existing];
      [updated[index], updated[index + delta]] = [updated[index + delta], updated[index]];
      return updated;
    });
  }

  const tabs = [{ title: 'Ride', Icon: Bike }, { title: 'Earnings', Icon: Wallet }, { title: 'Safety', Icon: ShieldCheck }] as const;
  const talkLabel = active ? sessionMode === 'live' ? muted ? 'Unmute microphone' : 'Mute microphone' : 'Speak a command' : 'Start ride';

  return (
    <>
      <header className="topbar">
        <div className="top-inner">
          <a className="brand" href="/" aria-label="Kelevox home"><img src="/kelevox.svg" alt="" /><span>Kelevox</span></a>
          <nav className="wide-tabs" aria-label="Main sections">
            {tabs.map(({ title, Icon }) => <button key={title} onClick={() => setTab(title)} aria-current={tab === title ? 'page' : undefined}><Icon size={18} />{title}</button>)}
          </nav>
          <div className="header-actions">
            <button className="icon-button theme-button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Use light appearance' : 'Use dark appearance'}>{theme === 'dark' ? <Sun /> : <Moon />}</button>
            <button className="icon-button" onClick={() => voiceHost.current?.showModal()} aria-label="Settings"><Settings /></button>
            <button className="sos" disabled title="Emergency SOS is available in the Android app"><Siren size={17} />SOS</button>
          </div>
        </div>
      </header>
      <main className="main">
        <div className="page-title">
          <div>
            <h1>{tab === 'Ride' ? active ? 'Ride in progress' : 'Ready to ride?' : tab === 'Earnings' ? 'Your earnings' : 'Ride safety'}</h1>
            <p>{tab === 'Ride' ? 'Check your next drop, or start a ride to talk to Kelevox.' : tab === 'Earnings' ? 'Review what you’ve earned on your rides.' : 'See which safety features are available on your phone.'}</p>
          </div>
          {tab === 'Ride' && <span className="mode-tag"><span className={sessionMode === 'live' ? 'live-dot' : 'sample-dot'} />{sessionMode === 'live' ? 'Voice connected' : sessionMode === 'preview' ? 'Browser preview' : status === 'Voice offline' ? status : capabilities.voice ? 'Voice available' : 'Voice status unknown'}</span>}
        </div>
        {tab === 'Ride' && <div className="ride-layout">
          <div className="order-column">
            <section className="panel order-panel" aria-labelledby="active-order">
              <div className="panel-title"><div className="section-icon"><Package size={21} /></div><h2 id="active-order">Current order</h2>{currentOrder?.sample && <span className="label">Sample</span>}</div>
              {currentOrder ? <>
                <div className="order-main"><div className="avatar">{currentOrder.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('')}</div><div><h3>{currentOrder.name}</h3><p>{currentOrder.area || 'Delivery address'}</p></div><strong className="payout">{money(currentOrder.payout)}</strong></div>
                <div className="address"><MapPin size={19} /><span>{currentOrder.address}</span></div>
                {currentOrder.approximate && <p className="muted">Approximate drop{currentOrder.dropLabel ? ' · ' + currentOrder.dropLabel : ''}</p>}
                <div className="order-actions">
                  <button className="button secondary" onClick={() => void runCommand('Navigate to my next drop')} disabled={busy}><Navigation size={17} />Directions</button>
                  <button className="button secondary" onClick={() => void runCommand('How far is my next drop?')} disabled={busy}><Clock3 size={17} />Check ETA</button>
                  <button className="button secondary" onClick={() => completeOrder(currentOrder)}><Check size={17} />Mark delivered</button>
                </div>
              </> : <div className="empty">Add a delivery to get an ETA or directions.</div>}
            </section>
            {activeRoute && <section className="panel route-panel" aria-label="Route directions">
              <div className="panel-title"><div className="section-icon"><Compass size={20} /></div><h2>{activeRoute.route.sample ? 'Sample directions' : activeRoute.route.approximate ? 'Directions to approximate drop' : 'Directions'}</h2><button className="icon-button quiet" onClick={() => setActiveRoute(undefined)} aria-label="Stop navigation"><X size={18} /></button></div>
              <p className="route-summary">{(remaining(activeRoute.route, activeRoute.step).meters / 1000).toFixed(1)} km · {remaining(activeRoute.route, activeRoute.step).minutes} min</p>
              <ol>{activeRoute.route.steps.map((step, index) => <li className={index === activeRoute.step ? 'current-step' : ''} key={index}>{step.text}</li>)}</ol>
              {activeRoute.route.sample && <button className="button secondary" onClick={() => {
                const step = activeRoute.step + 1;
                setActiveRoute({ ...activeRoute, step });
                respond(activeRoute.route.steps[step]?.text ?? 'You’re at the sample drop.');
              }} disabled={activeRoute.step >= activeRoute.route.steps.length}>Advance sample route</button>}
            </section>}
            {draft && <section className="panel draft-panel" aria-label="Message draft">
              <div className="panel-title"><div className="section-icon"><Send size={19} /></div><h2>{draft.kind === 'whatsapp' ? 'WhatsApp' : 'SMS'} to {draft.recipient}</h2></div>
              <p className="draft-copy">{draft.text}</p>
              {draft.approved ? <div className="order-actions">
                {draft.kind === 'whatsapp' && (draftLink ? <a className="button secondary" href={draftLink} target="_blank" rel="noreferrer">Open WhatsApp</a> : <p className="muted">A valid number for this customer is needed to open WhatsApp.</p>)}
                <button className="button secondary" onClick={() => void (navigator.clipboard?.writeText(draft.text) ?? Promise.reject()).then(() => setNotice('Message copied.')).catch(() => setNotice('Clipboard access unavailable. Select the message to copy it.'))}>Copy message</button>
                {draft.kind !== 'whatsapp' && <p className="muted">Direct SMS sending is available on Android.</p>}
              </div> : sessionMode === 'live'
                ? <p className="muted">Say yes to approve this draft or say cancel.</p>
                : <div className="order-actions"><button className="button secondary" onClick={() => void runCommand('Yes')}><Check size={17} />Approve draft</button><button className="button quiet" onClick={() => void runCommand('Cancel')}>Cancel</button></div>}
              <p className="muted">Sending uses the Android app.</p>
            </section>}
            <section className="panel queue-panel" aria-labelledby="pending-deliveries">
              <div className="panel-title"><div className="section-icon"><Bike size={21} /></div><h2 id="pending-deliveries">Delivery queue</h2><span className="label">{orders.length} pending</span></div>
              {orders.length === 0 && <div className="empty">Your delivery queue is empty.</div>}
              <ul className="queue">
                {orders.map((order, index) => <li key={order.id}>
                  <button className={'queue-order ' + (currentOrder?.id === order.id ? 'selected' : '')} onClick={() => { setSelected(order.id); if (active) rideOrderId.current = order.id; if (activeRoute?.order.id !== order.id) setActiveRoute(undefined); if (draft?.orderRef !== order.id) setDraft(undefined); }} aria-pressed={currentOrder?.id === order.id}>
                    <span className="queue-index">{index + 1}</span><span><strong>{order.name}</strong><small>{order.area || order.address}</small></span><ChevronRight className="chevron" size={18} />
                  </button>
                  <div className="row-utilities">
                    <button className="icon-button quiet" disabled={index === 0} onClick={() => moveOrder(index, -1)} aria-label={'Move ' + order.name + ' up'}><ArrowUp size={16} /></button>
                    <button className="icon-button quiet" disabled={index === orders.length - 1} onClick={() => moveOrder(index, 1)} aria-label={'Move ' + order.name + ' down'}><ArrowDown size={16} /></button>
                    <button className="icon-button quiet" onClick={() => removeOrder(order)} aria-label={'Remove ' + order.name}><Trash2 size={16} /></button>
                  </div>
                </li>)}
              </ul>
              {showForm ? <form className="order-form" onSubmit={submitOrder}>
                {scanned && <p className="muted">Check the extracted details before saving.</p>}
                <label>Customer name<input name="name" defaultValue={scanned?.name} maxLength={65} required /></label>
                <label>Customer number<input name="phone" type="tel" autoComplete="off" defaultValue={scanned?.phone} maxLength={25} /></label>
                <label>Drop address<input name="address" defaultValue={scanned?.address} maxLength={220} required /></label>
                <div className="form-row"><label>Area<input name="area" defaultValue={scanned?.area} maxLength={70} /></label><label>Payout in rupees<input name="payout" defaultValue={scanned?.payout} type="number" min="0" max="999999" step="1" /></label></div>
                <div className="order-actions"><button className="button secondary" type="submit">Save delivery</button><button className="button quiet" type="button" onClick={() => { setShowForm(false); setScanned(undefined); }}>Cancel</button></div>
              </form> : <div className="order-actions queue-actions">
                <button className="button secondary" onClick={() => setShowForm(true)}><Plus size={17} />Add delivery</button>
                <button className="button secondary" disabled={scanBusy} onClick={() => imagePicker.current?.click()}><ScanLine size={17} />{scanBusy ? 'Reading screenshot…' : 'Scan order'}</button>
                {orders.length === 0 && <button className="button quiet" onClick={() => setOrders(demoOrders)}>Load sample deliveries</button>}
                <input type="file" ref={imagePicker} hidden accept="image/png,image/jpeg,image/webp" onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (!file) return;
                  setScanBusy(true);
                  void scanOrder(file, language).then(fields => {
                    setScanned(fields);
                    setShowForm(true);
                  }).catch(error => {
                    setNotice(error instanceof Error ? error.message : 'Screenshot could not be read.');
                  }).finally(() => setScanBusy(false));
                }} />
              </div>}
            </section>
          </div>
          <section className="panel voice-panel" aria-labelledby="voice-title">
            <div className="voice-heading"><div className="section-icon"><Headphones size={21} /></div><div><h2 id="voice-title">Voice copilot</h2><p>{languages[language]} · {active ? [Math.floor(elapsed / 60), elapsed % 60].map(part => String(part).padStart(2, '0')).join(':') : 'Ready when you are'}</p></div><span className="inline-voice-mode">{sessionMode === 'live' ? 'Live' : sessionMode === 'preview' ? 'Preview' : status}</span></div>
            <div className="orb-stage">
              <div className="orb-orbit first" /><div className="orb-orbit second" />
              <div className={'orb ' + (status.toLowerCase() === 'listening' ? 'listening' : '')}><AudioLines size={64} strokeWidth={1.25} aria-hidden="true" /></div>
              <span className="orb-status"><span className={active ? 'live-dot' : 'sample-dot'} />{status}</span>
            </div>
            {active ? <div className="ride-actions">
              <button className="button primary" disabled={busy} onClick={() => {
                if (sessionMode === 'live') {
                  const next = !muted;
                  void session.current?.mute(next).then(() => {
                    setMuted(next); setStatus(next ? 'Muted' : 'Listening');
                  }).catch(() => setStatus('Microphone unavailable'));
                } else {
                  stopRecognition.current?.();
                  stopRecognition.current = listenOnce(language, text => void runCommand(text), setStatus);
                }
              }}>{muted ? <MicOff size={21} /> : <Mic size={21} />}{talkLabel}</button>
              <button className="button secondary end" onClick={endRide}>End ride</button>
            </div> : <div className="ride-actions">
              <button className="button primary launch" onClick={() => void startRide()} disabled={sessionMode === 'connecting'}><Mic size={21} />{sessionMode === 'connecting' ? 'Connecting…' : 'Start ride'}</button>
              {sessionMode === 'idle' && <button className="button secondary" onClick={startPreview}>Browser preview</button>}
            </div>}
            <div className="voice-divider" />
            {lines.length ? <div className="transcript" role="log" aria-label="Ride transcript">{lines.slice(-10).map((line, index) => <div className={'line ' + line.speaker} key={lines.length + '-' + index}><span>{line.speaker === 'rider' ? 'You' : line.speaker === 'activity' ? 'Ride activity' : 'Kelevox'}</span><p>{line.text}</p>{captions && line.subtitle && <small>{line.subtitle}</small>}</div>)}</div> : <div className="suggestions"><h3>Try asking</h3>{prompts[language].map(prompt => <button className="suggestion" key={prompt} onClick={() => void runCommand(prompt)} disabled={busy}><AudioLines size={18} />{prompt}<ChevronRight size={17} /></button>)}</div>}
            {sessionMode === 'preview' && <form className="command" onSubmit={event => { event.preventDefault(); void runCommand(typed); }}>
              <input value={typed} onChange={event => setTyped(event.target.value)} placeholder="Try a preview command" aria-label="Preview command" maxLength={300} />
              <button className="icon-button" type="submit" disabled={!typed.trim() || busy} aria-label="Run command"><Send size={18} /></button>
            </form>}
          </section>
        </div>}
        {tab === 'Earnings' && <div className="secondary-layout">
          <section className="panel stats">
            <div className="panel-title"><div className="section-icon"><Wallet size={21} /></div><h2>Today</h2>{summary.today.sample && <span className="label">Includes samples</span>}</div>
            <strong className="big-number">{money(summary.today.earned_rupees)}</strong>
            <p>{summary.today.trips} {summary.today.trips === 1 ? 'ride' : 'rides'}</p>
            <div className="metrics"><div><span>Yesterday</span><strong>{money(summary.yesterday_full_day.earned_rupees)}</strong></div><div><span>Change at this time</span><strong>{money(summary.today_minus_yesterday_until_this_time_rupees)}</strong></div></div>
          </section>
          <section className="panel stats">
            <div className="panel-title"><div className="section-icon"><Clock3 size={21} /></div><h2>Last 7 days</h2></div>
            <strong className="big-number">{money(summary.last_7_days.earned_rupees)}</strong>
            <div className="chart" aria-label="Seven-day earnings bar chart">{summary.week.map((day, index, week) => <div key={index} title={day.day + ' ' + money(day.earned_rupees)}><span style={{ height: Math.max(3, day.earned_rupees / Math.max(1, ...week.map(item => item.earned_rupees)) * 100) + '%' }} /><small>{day.day}</small></div>)}</div>
          </section>
        </div>}
        {tab === 'Safety' && <div className="secondary-layout">
          <section className="panel safety-panel">
            <div className="panel-title"><div className="section-icon"><ShieldCheck size={21} /></div><h2>On-road safety</h2></div>
            <div className="safety-list">{featureRows.map(({ title, detail, Icon }) => <div key={title}><Icon size={21} /><div><h3>{title}</h3><p>{detail}</p></div><span className="label">Android only</span></div>)}</div>
          </section>
          <section className="panel safety-panel">
            <div className="panel-title"><div className="section-icon"><Clock3 size={21} /></div><h2>Safety history</h2></div>
            <p>Android keeps alerts and emergency contacts on your phone.</p>
            <div className="helper"><ShieldCheck size={20} /><span>Open the Kelevox Android app to manage your safety settings.</span></div>
          </section>
        </div>}
        <div className="notice" role="status">{notice}</div>
      </main>
      <nav className="mobile-tabs" aria-label="Main sections">
        {tabs.map(({ title, Icon }) => <button key={title} onClick={() => setTab(title)} aria-current={tab === title ? 'page' : undefined}><Icon size={19} />{title}</button>)}
      </nav>
      <dialog ref={voiceHost} className="settings" onClick={event => { if (event.target === event.currentTarget) voiceHost.current?.close(); }}>
        <form method="dialog">
          <div className="panel-title"><div className="section-icon"><Settings size={21} /></div><h2>Settings</h2><button className="icon-button quiet" aria-label="Close settings"><X size={20} /></button></div>
          <label>Voice language<select value={language} disabled={active} onChange={event => setLanguage(event.target.value as Language)}>{Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Appearance<select value={theme} onChange={event => setTheme(event.target.value as typeof theme)}><option value="dark">Dark</option><option value="light">Light</option></select></label>
          <label className="switch-label"><input type="checkbox" checked={captions} onChange={event => setCaptions(event.target.checked)} />Show English subtitles</label>
          <div className="helper"><CloudSun size={19} /><span>{capabilities.voice ? 'Live voice is configured.' : 'Live voice requires provider credentials. Preview commands are available.'}</span></div>
          <button className="button primary">Done</button>
        </form>
      </dialog>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
