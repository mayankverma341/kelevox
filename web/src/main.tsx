import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDown, ArrowUp, AudioLines, Bike, Check, ChevronRight, Clock3, Compass, Download,
  Headphones, MapPin, Mic, MicOff, Moon, Navigation, Package, Plus, Radio, ScanLine,
  Send, Settings, ShieldCheck, Siren, Sun, Trash2, Wallet, X,
} from 'lucide-react';
import {
  demoOrders, earningSummary, formatDuration, formatMeters, jsonApi, languages, locate, metresBetween, money,
  parsePayout, prompts, whatsappLink, readDeliveryLog, readStorage, writeStorage,
  type Capabilities, type DeliveryLog, type Language, type Order, type Point, type Route,
} from './data';
import { Earnings } from './earnings';
import { listenOnce, speakPreview, startLiveVoice, type Caption, type VoiceSession } from './voice';
import { scanOrder, type OrderFields } from './scan';
import './styles.css';

type Tab = 'Ride' | 'Earnings' | 'Safety';
type Line = { speaker: 'rider' | 'copilot' | 'activity'; text: string } & Caption;
type Draft = { recipient: string; text: string; orderRef?: string; kind?: 'sms' | 'whatsapp'; approved?: boolean };
type ActiveRoute = { order: Order; route: Route; step: number };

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
  const [deliveryLog, setDeliveryLog] = useState(() => readDeliveryLog());
  const log = useRef(deliveryLog);
  const [storageProblem, setStorageProblem] = useState(false);
  const canPersistLog = useRef(true);
  const { orders, trips } = deliveryLog;
  const [selected, setSelected] = useState(() => readStorage('selected', ''));
  const [capabilities, setCapabilities] = useState<Capabilities>(defaultCapabilities);
  const [sessionMode, setSessionMode] = useState<'idle' | 'preview' | 'live' | 'connecting'>('idle');
  const [status, setStatus] = useState('Ready');
  const [muted, setMuted] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [typed, setTyped] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const orderSave = useRef(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanned, setScanned] = useState<OrderFields>();
  const [orderError, setOrderError] = useState<{ field: string; message: string }>();
  const [draft, setDraft] = useState<Draft>();
  const [activeRoute, setActiveRoute] = useState<ActiveRoute>();
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [nextTurnMeters, setNextTurnMeters] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [voiceIssue, setVoiceIssue] = useState('');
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
  const context = useRef({ currentOrder, orders, captions, activeRoute });
  context.current = { currentOrder, orders, captions, activeRoute };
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
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; writeStorage('theme', theme); }, [theme]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => { writeStorage('language', language); }, [language]);
  useEffect(() => { writeStorage('captions', captions); }, [captions]);
  useEffect(() => { writeStorage('selected', selected); }, [selected]);
  useEffect(() => {
    function syncDeliveries(event: StorageEvent) {
      if (event.key !== 'kelevox.deliveryLog' || !canPersistLog.current) return;
      log.current = readDeliveryLog(log.current);
      setDeliveryLog(log.current);
    }
    window.addEventListener('storage', syncDeliveries);
    return () => window.removeEventListener('storage', syncDeliveries);
  }, []);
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
      setVoiceIssue('');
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

  function changeDeliveryLog(update: (current: DeliveryLog) => DeliveryLog) {
    function commit() {
      const current = canPersistLog.current ? readDeliveryLog(log.current) : log.current;
      const next = update(current);
      if (next === current) return false;
      log.current = next;
      canPersistLog.current = writeStorage('deliveryLog', next);
      setStorageProblem(!canPersistLog.current);
      setDeliveryLog(next);
      return true;
    }
    return navigator.locks?.request('kelevox-delivery-log', commit).catch(commit) ?? Promise.resolve(commit());
  }

  function changeTheme(value: typeof theme) {
    document.documentElement.dataset.theme = value;
    setTheme(value);
  }

  function updateOrders(update: (current: Order[]) => Order[]) {
    return changeDeliveryLog(current => ({ ...current, orders: update(current.orders) }));
  }

  const addLine = (speaker: Line['speaker'], text: string) => {
    setLines(current => [...current.slice(-24), { speaker, text }]);
  };

  function respond(text: string, spoken = text) {
    addLine(sessionMode === 'preview' ? 'copilot' : 'activity', text);
    if (sessionMode === 'preview') speakPreview(spoken, language);
  }

  function announceRoute(text: string) {
    respond(text);
    if (sessionMode === 'live') void session.current?.say(text).catch(() => setNotice('Voice guidance is unavailable. Follow the directions on screen when parked.'));
  }

  function addCaption(speaker: Line['speaker'], text: string, caption: Caption) {
    setLines(current => current.map(line => line.speaker === speaker && line.text === text ? { ...line, ...caption } : line));
  }

  async function routeFor(order: Order, point?: Point) {
    const origin = point ?? await locate();
    const drop = order.point ?? await lookupDrop(order, origin);
    if (!drop) throw new Error('The delivery address could not be located. Add a street, landmark or PIN code.');
    const route = await jsonApi<Route>('/web/route', { origin, destination: drop });
    return order.approximate || (order.point == null && 'approximate' in drop && drop.approximate)
      ? { ...route, approximate: true } : route;
  }

  useEffect(() => {
    setShowAllSteps(false);
  }, [activeRoute?.route]);

  useEffect(() => {
    setNextTurnMeters(undefined);
    if (!activeRoute || !navigator.geolocation) return;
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
      setNextTurnMeters(Math.round(distance));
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
          hinglish: remaining + ' deliveries baaki hain.',
          'kn-IN': remaining + ' ಡೆಲಿವರಿಗಳು ಬಾಕಿ ಇವೆ.',
          'mr-IN': remaining + ' डिलिव्हरी बाकी आहेत.',
        };
        respond((local[language] ?? remaining + (remaining === 1 ? ' delivery' : ' deliveries') + ' pending.') + (brief ? ' ' + brief + '.' : ''));
      } else if (/earn|how much did i (?:make|made)|completed (?:rides|deliveries)|how many rides|kamay|kama[iy]|कमाई|कमाया|कमाव|ಗಳಿಸಿ|ಗಳಿಕೆ/i.test(words)) {
        const yesterday = /yesterday|कल|काल/i.test(words);
        const summary = earningSummary(log.current.trips, new Date(), true);
        const totals = yesterday ? summary.yesterday_full_day : summary.today;
        const amount = totals.earned_rupees;
        const local: Partial<Record<Language, string>> = {
          'hi-IN': 'आज की कमाई ' + amount + ' रुपये।',
          hinglish: 'Aaj ' + amount + ' rupees kamaye.',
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
        announceRoute((route.approximate ? 'Directions to the approximate drop. ' : '') + (route.steps[0]?.text ?? 'The route is ready.'));
      } else if (/^(?:(?:where(?:'s| is) (?:my |the )?)?next (?:stop|drop|delivery)(?: (?:kahan|kaha)(?: par)? hai)?|(?:नेक्स्ट|अगली) (?:स्टॉप|टॉप|ड्रॉप|डिलीवरी)(?: कह[ांँ]+(?: पर)? है(?: मेर[ीा])?)?)[?. ।]*$/iu.test(words)) {
        if (!currentOrder) return respond('Add a delivery to check the next stop.');
        respond((language === 'hinglish' ? 'Aapki next delivery yahan hai. ' : 'Your next drop is ') + (currentOrder.address || currentOrder.area) + '.');
      } else if (/\b(?:date|month|weekday|year|day of the week)\b|तारीख|कौन सा महीना|कौन सा दिन|वर्ष/iu.test(words)) {
        const date = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        respond(date + ' in India.');
      } else if (/^(?:what(?:'s| is) the (?:current )?time|what time is it|current time|(?:अभी )?(?:समय|टाइम) क्या (?:हुआ )?है|कितने बजे हैं|(?:abhi )?(?:time kya (?:hua )?hai|kitne baje hain))[?. ।]*$/iu.test(words)) {
        const time = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
        respond(language === 'hinglish' ? 'Abhi India mein ' + time + ' hai.' : time + ' India Standard Time.');
      } else if (/weather|rain|mausam|मौसम|वेदर|ಹವಾಮಾನ/i.test(words)) {
        if (!capabilities.weather) return respond('Live weather is unavailable in preview.');
        const weather = await jsonApi<{ temperature_c: number; rain_chance_next_hours_percent: number }>('/web/weather', await locate());
        respond(language === 'hinglish'
          ? 'Abhi ' + weather.temperature_c + ' degrees hain. Baarish ka chance ' + weather.rain_chance_next_hours_percent + ' percent hai.'
          : 'It’s ' + weather.temperature_c + ' degrees with a ' + weather.rain_chance_next_hours_percent + ' percent chance of rain.');
      } else if (/next|drop|eta|how far|kitna|दूर|ದೂರ|नेक्स्ट|स्टॉप|ड्रॉप|टॉप|ऐस्टीमेटेड|डिलीवरी|how long|time/i.test(words)) {
        if (!currentOrder) return respond('Add a delivery to get an ETA.');
        const route = await routeFor(currentOrder);
        const minutes = Math.max(1, Math.round(route.durationSeconds / 60));
        const hours = Math.floor(minutes / 60);
        const englishTime = hours ? hours + (hours === 1 ? ' hour' : ' hours') + ' and ' + minutes % 60 + ' minutes' : minutes + ' minutes';
        const hinglishTime = hours ? hours + ' ghante aur ' + minutes % 60 + ' minute' : minutes + ' minute';
        const local: Partial<Record<Language, string>> = {
          'hi-IN': 'अगली डिलीवरी लगभग ' + minutes + ' मिनट दूर है।',
          hinglish: 'Next drop tak lagbhag ' + hinglishTime + ' lagenge.',
          'kn-IN': 'ಮುಂದಿನ ಡೆಲಿವರಿಗೆ ಸುಮಾರು ' + minutes + ' ನಿಮಿಷ.',
          'mr-IN': 'पुढची डिलिव्हरी साधारण ' + minutes + ' मिनिटांवर आहे.',
        };
        respond((route.approximate ? 'Estimate to the drop area. ' : '')
          + (local[language] ?? 'Your next drop is about ' + englishTime + ' away.'));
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
    if (action === 'earnings') return earningSummary(log.current.trips);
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
        ...(order.sample ? { sample_order: true } : {}),
        ...(order.point ? { drop_lat: order.point.lat, drop_lng: order.point.lng, drop_precision: order.approximate ? 'area' : 'exact', drop_label: order.dropLabel } : {}),
      };
    }
    if (action === 'save_delivery_point' && args?.order_ref && args.order_ref === data.currentOrder?.id) {
      const lat = Number(args.lat);
      const lng = Number(args.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('invalid_drop_point');
      await saveDrop(args.order_ref, { lat, lng, approximate: String(args.approximate) === 'true', label: args.label });
      return { status: 'saved' };
    }
    if (action === 'navigation') {
      if (!data.currentOrder) throw new Error('no_active_order');
      if (args?.action === 'stop') {
        setActiveRoute(undefined);
        return { status: 'navigation_stopped' };
      }
      if (args?.action === 'repeat') {
        const active = data.activeRoute;
        if (!active || active.order.id !== data.currentOrder.id) throw new Error('no_active_navigation');
        return { status: 'navigation_active', instruction: active.route.steps[active.step]?.text ?? 'You’re at the drop.' };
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
    setVoiceIssue('');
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
        line: addLine, caption: addCaption, shouldTranslate: () => context.current.captions,
        device: handleLiveDevice, status: setStatus,
        ended: () => {
          session.current = undefined;
          setSessionMode('idle');
          setStatus('Voice offline');
          setMuted(false);
          setDraft(undefined);
          setVoiceIssue('The live voice session ended. Reconnect when you’re ready.');
        },
      }, language, controller.signal);
      if (controller.signal.aborted) {
        await opened.stop();
        return;
      }
      session.current = opened;
      launchStarted.current = Date.now();
      setSessionMode('live');
    } catch (error) {
      if (controller.signal.aborted) return;
      setSessionMode('idle');
      setStatus('Voice offline');
      const detail = error instanceof Error ? error.message : 'Connection failed.';
      setVoiceIssue(/permission|denied|notallowed/i.test(detail)
        ? 'Microphone access is off. Allow it in your browser, then retry.'
        : 'Live voice could not connect. ' + detail);
    } finally {
      if (voiceStart.current === controller) voiceStart.current = undefined;
    }
  }

  function endRide() {
    stopRecognition.current?.();
    stopRecognition.current = undefined;
    const completed = orders.find(order => order.id === rideOrderId.current);
    setNotice(sessionMode === 'live' ? 'Ride ended.' : 'Preview ended.');
    if (completed && sessionMode === 'live') void completeOrder(completed);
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
    setNotice('');
    launchStarted.current = Date.now();
    rideOrderId.current = currentOrder?.id;
    breakReminder.current = false;
    setElapsed(0);
  }

  function saveDrop(id: string, drop: Point & { approximate?: boolean; label?: string }) {
    return updateOrders(current => current.map(order => order.id === id
      ? { ...order, point: { lat: drop.lat, lng: drop.lng }, approximate: !!drop.approximate, dropLabel: drop.label } : order));
  }

  async function lookupDrop(order: Order, near?: Point) {
    const result = await jsonApi<Partial<Point> & { status: string; label?: string }>('/web/geocode',
      { address: order.address, area: order.area, near });
    if (typeof result.lat !== 'number' || typeof result.lng !== 'number') return undefined;
    const drop = { lat: result.lat, lng: result.lng, label: result.label, approximate: result.status === 'approximate' };
    await saveDrop(order.id, drop);
    return drop;
  }

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (orderSave.current) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    const address = String(data.get('address') ?? '').trim();
    const area = String(data.get('area') ?? '').trim();
    const payoutInput = event.currentTarget.elements.namedItem('payout') as HTMLInputElement;
    const payout = payoutInput.validity.badInput ? undefined : parsePayout(data.get('payout'));
    if (!name || !address || payout === undefined) {
      const field = !name ? 'name' : !address ? 'address' : 'payout';
      const message = { name: 'Enter the customer name.', address: 'Enter the delivery address.', payout: 'Enter a whole-rupee payout from 0 to 999999.' }[field];
      setOrderError({ field, message });
      (event.currentTarget.elements.namedItem(field) as HTMLInputElement).focus();
      return;
    }
    const customerPhone = String(data.get('phone') ?? '').trim();
    const order = { id: globalThis.crypto?.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'), name, address, area, payout, customerPhone };
    orderSave.current = true;
    setSavingOrder(true);
    try {
      await updateOrders(current => [...current, order]);
    } finally {
      orderSave.current = false;
      setSavingOrder(false);
    }
    setSelected(order.id);
    if (active) rideOrderId.current = order.id;
    setShowForm(false);
    setScanned(undefined);
    setOrderError(undefined);
    setNotice('Delivery added.');
    if (capabilities.maps) void lookupDrop(order).catch(() => {});
  }

  function clearOrderControls(order: Order) {
    if (rideOrderId.current === order.id) rideOrderId.current = undefined;
    if (activeRoute?.order.id === order.id) setActiveRoute(undefined);
    if (draft?.orderRef === order.id) setDraft(undefined);
  }

  async function removeOrder(order: Order) {
    await updateOrders(current => current.filter(item => item.id !== order.id));
    clearOrderControls(order);
    setNotice('Delivery removed.');
  }

  async function completeOrder(order: Order) {
    const startedAt = active && rideOrderId.current === order.id ? launchStarted.current : undefined;
    const endedAt = Date.now();
    const completed = await changeDeliveryLog(current => {
      const item = current.orders.find(candidate => candidate.id === order.id);
      if (!item) return current;
      return {
        orders: current.orders.filter(candidate => candidate.id !== item.id),
        trips: [...current.trips, {
          startedAt,
          endedAt,
          customerName: item.name,
          area: item.area,
          address: item.address,
          drop: item.area || item.address,
          payout: item.payout,
          sample: item.sample,
        }],
      };
    });
    clearOrderControls(order);
    if (completed) setNotice(order.sample ? 'Sample delivery added to Earnings.' : 'Delivery added to Earnings.');
  }

  function updatePayout(index: number, payout: number) {
    return changeDeliveryLog(current => {
      if (!current.trips[index]) return current;
      return { ...current, trips: current.trips.map((trip, row) => row === index ? { ...trip, payout } : trip) };
    });
  }

  function moveOrder(index: number, delta: number) {
    const id = orders[index]?.id;
    void updateOrders(existing => {
      const from = existing.findIndex(order => order.id === id);
      const to = from + delta;
      if (from < 0 || !existing[to]) return existing;
      const updated = [...existing];
      [updated[from], updated[to]] = [updated[to], updated[from]];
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
            <button className="icon-button theme-button" onClick={() => changeTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Use light appearance' : 'Use dark appearance'}>{theme === 'dark' ? <Sun /> : <Moon />}</button>
            <button className="icon-button" onClick={() => voiceHost.current?.showModal()} aria-label="Settings"><Settings /></button>
            <button className="sos" disabled title="Emergency SOS is available in the Android app"><Siren size={17} />SOS</button>
          </div>
        </div>
      </header>
      <main className="main">
        <div className="page-title">
          <div>
            <h1>{tab === 'Ride' ? sessionMode === 'preview' ? 'Browser preview' : active ? 'Ride in progress' : 'Ready to ride?' : tab === 'Earnings' ? 'Your earnings' : 'Ride safety'}</h1>
            <p>{tab === 'Ride' ? 'Talk to Kelevox about your deliveries, directions, and weather.' : tab === 'Earnings' ? 'Review your recorded payouts and completed deliveries.' : 'See what an emergency contact receives.'}</p>
          </div>
          {tab === 'Ride' && <span className="mode-tag"><span className={sessionMode === 'live' ? 'live-dot' : 'sample-dot'} />{sessionMode === 'live' ? 'Voice connected' : sessionMode === 'preview' ? 'Browser preview' : status === 'Voice offline' ? status : capabilities.voice ? 'Voice available' : 'Voice status unknown'}</span>}
        </div>
        {tab === 'Ride' && <div className="ride-layout">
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
              <button className="button secondary end" onClick={endRide}>{sessionMode === 'preview' ? 'End preview' : 'End ride'}</button>
            </div> : <div className="voice-launch">
              {voiceIssue && <p className="voice-issue" role="status">{voiceIssue}</p>}
              <button className="button primary launch" onClick={() => void startRide()} disabled={sessionMode === 'connecting'}><Mic size={21} />{sessionMode === 'connecting' ? 'Connecting…' : voiceIssue ? 'Retry live voice' : 'Start ride'}</button>
              {sessionMode === 'idle' && <button className="button quiet preview-entry" onClick={startPreview}>Browser preview <small>· Test mode</small></button>}
            </div>}
            {sessionMode === 'preview' && <p className="preview-note">Test mode uses your browser’s voice. Ending the preview leaves your deliveries in the queue.</p>}
            {(active || lines.length > 0) && <div className="voice-divider" />}
            {lines.length ? <div className="transcript" role="log" aria-label="Ride transcript">{lines.slice(-10).map((line, index) => <div className={'line ' + line.speaker} key={lines.length + '-' + index}><span>{line.speaker === 'rider' ? 'You' : line.speaker === 'activity' ? 'Ride activity' : 'Kelevox'}</span><p>{line.roman ?? line.text}</p>{captions && line.english && <small>{line.english}</small>}</div>)}</div> : active && <div className="suggestions"><h3>Try asking</h3>{prompts[language].map(prompt => sessionMode === 'preview' ? <button className="suggestion" key={prompt} onClick={() => void runCommand(prompt)} disabled={busy}><AudioLines size={18} />{prompt}<ChevronRight size={17} /></button> : <p className="spoken-example" key={prompt}>{prompt}</p>)}</div>}
            {sessionMode === 'preview' && <form className="command" noValidate onSubmit={event => { event.preventDefault(); void runCommand(typed); }}>
              <input value={typed} onChange={event => setTyped(event.target.value)} placeholder="Try a preview command" aria-label="Preview command" maxLength={300} />
              <button className="icon-button" type="submit" disabled={!typed.trim() || busy} aria-label="Run command"><Send size={18} /></button>
            </form>}
          </section>
          <div className="order-column">
            {currentOrder && <section className="panel order-panel" aria-labelledby="active-order">
              <div className="panel-title"><div className="section-icon"><Package size={21} /></div><h2 id="active-order">Current order</h2>{currentOrder?.sample && <span className="label">Sample</span>}</div>
                <div className="order-main"><div className="avatar">{currentOrder.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('')}</div><div><h3>{currentOrder.name}</h3><p>{currentOrder.area || 'Delivery address'}</p></div>{currentOrder.payout == null ? <span className="payout-unknown">Payout not set</span> : <strong className="payout">{money(currentOrder.payout)}</strong>}</div>
                <div className="address"><MapPin size={19} /><span>{currentOrder.address}</span></div>
                {currentOrder.approximate && <p className="muted">Approximate drop{currentOrder.dropLabel ? ' · ' + currentOrder.dropLabel : ''}</p>}
                <div className="order-actions">
                  <button className="button secondary" onClick={() => void runCommand('Navigate to my next drop')} disabled={busy}><Navigation size={17} />Directions</button>
                  <button className="button secondary" onClick={() => void runCommand('How far is my next drop?')} disabled={busy}><Clock3 size={17} />Check ETA</button>
                  <button className="button secondary" onClick={() => completeOrder(currentOrder)}><Check size={17} />Mark delivered</button>
                </div>
            </section>}
            {activeRoute && (() => {
              const rem = remaining(activeRoute.route, activeRoute.step);
              const steps = activeRoute.route.steps;
              const current = steps[activeRoute.step];
              const upcoming = steps.slice(activeRoute.step + 1, activeRoute.step + 4);
              const hiddenCount = Math.max(0, steps.length - (activeRoute.step + 4));

              return <section className="panel route-panel" aria-label="Route directions">
                <div className="panel-title">
                  <div className="section-icon"><Compass size={20} /></div>
                  <div>
                    <h2>{activeRoute.route.approximate ? 'Approximate directions' : 'Directions'}</h2>
                    <p className="muted">{formatMeters(rem.meters)} · {formatDuration(rem.minutes)} remaining</p>
                  </div>
                  <button className="icon-button quiet" onClick={() => setActiveRoute(undefined)} aria-label="Stop navigation"><X size={18} /></button>
                </div>
                {current && <div className="next-turn-hero">
                  <span className="turn-distance">{nextTurnMeters != null ? `In ${formatMeters(nextTurnMeters)}` : formatMeters(current.meters)}</span>
                  <strong>{current.text}</strong>
                </div>}
                {!showAllSteps ? <>
                  {upcoming.length > 0 && <ol className="upcoming-steps" start={activeRoute.step + 2}>
                    {upcoming.map((step, i) => <li key={activeRoute.step + 1 + i}><span className="step-row"><span>{step.text}</span><small>{formatMeters(step.meters)}</small></span></li>)}
                  </ol>}
                  {hiddenCount > 0 && <button className="button quiet" onClick={() => setShowAllSteps(true)}>Show all {steps.length - activeRoute.step} remaining turns</button>}
                </> : <>
                  <ol className="all-steps" start={activeRoute.step + 1}>
                    {steps.slice(activeRoute.step).map((step, i) => <li className={i === 0 ? 'current-step' : ''} key={activeRoute.step + i}><span className="step-row"><span>{step.text}</span><small>{formatMeters(step.meters)}</small></span></li>)}
                  </ol>
                  <button className="button quiet" onClick={() => setShowAllSteps(false)}>Show fewer turns</button>
                </>}
              </section>;
            })()}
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
              <div className="panel-title"><div className="section-icon"><Package size={21} /></div><h2 id="pending-deliveries">{orders.length ? 'Delivery queue' : 'Deliveries'}</h2>{orders.length > 0 && <span className="label">{orders.length} pending</span>}</div>
              {orders.length === 0 && !showForm && <div className="empty">No deliveries yet. Scan a screenshot or add an order.</div>}
              {orders.length > 0 && <ul className="queue">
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
              </ul>}
              {showForm ? <form className="order-form" noValidate onSubmit={event => void submitOrder(event)}>
                {scanned && <p className="muted">Check the extracted details before saving.</p>}
                <label>Customer name<input name="name" defaultValue={scanned?.name} maxLength={65} required aria-invalid={orderError?.field === 'name'} aria-describedby={orderError?.field === 'name' ? 'order-form-error' : undefined} /></label>
                <label>Customer number<input name="phone" type="tel" autoComplete="off" defaultValue={scanned?.phone} maxLength={25} /></label>
                <label>Drop address<input name="address" defaultValue={scanned?.address} maxLength={220} required aria-invalid={orderError?.field === 'address'} aria-describedby={orderError?.field === 'address' ? 'order-form-error' : undefined} /></label>
                <div className="form-row"><label>Area<input name="area" defaultValue={scanned?.area} maxLength={70} /></label><label><span>Payout in rupees <small>(optional)</small></span><input name="payout" defaultValue={scanned?.payout} type="number" min="0" max="999999" step="1" aria-invalid={orderError?.field === 'payout'} aria-describedby={orderError?.field === 'payout' ? 'order-form-error' : undefined} /></label></div>
                {orderError && <p className="form-error" id="order-form-error" role="alert">{orderError.message}</p>}
                <div className="order-actions"><button className="button secondary" type="submit" disabled={savingOrder}>{savingOrder ? 'Saving…' : 'Save delivery'}</button><button className="button quiet" type="button" disabled={savingOrder} onClick={() => { setShowForm(false); setScanned(undefined); setOrderError(undefined); }}>Cancel</button></div>
              </form> : <div className="order-actions queue-actions">
                <button className="button secondary" disabled={scanBusy} onClick={() => imagePicker.current?.click()}><ScanLine size={17} />{scanBusy ? 'Reading screenshot…' : 'Scan order'}</button>
                <button className="button secondary" onClick={() => setShowForm(true)}><Plus size={17} />Add delivery</button>
                {orders.length === 0 && <button className="button quiet" onClick={() => void updateOrders(current => current.length ? current : demoOrders)}>Load sample</button>}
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
        </div>}
        {tab === 'Earnings' && <Earnings trips={trips} updatePayout={updatePayout} />}
        {tab === 'Safety' && <div className="secondary-layout">
          <section className="panel safety-panel" aria-labelledby="guardian-preview">
            <div className="panel-title"><div className="section-icon"><Radio size={21} /></div><h2 id="guardian-preview">Live Guardian preview</h2></div>
            <details className="guardian-preview" open>
              <summary>Emergency contact view</summary>
              <div className="guardian-example">
                <div className="guardian-example-title"><strong>Sample rider</strong><span className="label">Preview</span></div>
                <div className="guardian-feed"><MapPin size={20} /><div><strong>Location</strong><p>Preet Vihar, Delhi</p></div></div>
                <div className="guardian-feed"><Headphones size={20} /><div><strong>Voice</strong><p>Listen and talk to the rider.</p></div></div>
              </div>
            </details>
          </section>
          <section className="panel safety-panel" aria-labelledby="android-safety">
            <div className="panel-title"><div className="section-icon"><ShieldCheck size={21} /></div><h2 id="android-safety">Set up safety on Android</h2></div>
            <p>Add an emergency contact to share your location and audio through an SOS link.</p>
            {capabilities.androidInstallUrl && <a className="button primary android-install" href={capabilities.androidInstallUrl} rel="noreferrer"><Download size={18} />Get Kelevox for Android</a>}
          </section>
        </div>}
        <div className="notice" role="status">{notice}{storageProblem && <p>Browser storage is unavailable. Delivery changes are kept until you reload this tab.</p>}</div>
      </main>
      <nav className="mobile-tabs" aria-label="Main sections">
        {tabs.map(({ title, Icon }) => <button key={title} onClick={() => setTab(title)} aria-current={tab === title ? 'page' : undefined}><Icon size={19} />{title}</button>)}
      </nav>
      <dialog ref={voiceHost} className="settings" aria-labelledby="settings-title" onClick={event => { if (event.target === event.currentTarget) voiceHost.current?.close(); }}>
        <form method="dialog" noValidate>
          <div className="panel-title"><div className="section-icon"><Settings size={21} /></div><h2 id="settings-title">Settings</h2><button className="icon-button quiet" aria-label="Close settings"><X size={20} /></button></div>
          <label>Voice language<select value={language} disabled={active} onChange={event => setLanguage(event.target.value as Language)}>{Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Appearance<select value={theme} onChange={event => changeTheme(event.target.value as typeof theme)}><option value="dark">Dark</option><option value="light">Light</option></select></label>
          <label className="switch-label"><input type="checkbox" checked={captions} onChange={event => setCaptions(event.target.checked)} />Show English subtitles</label>
          <div className="helper"><Mic size={19} /><span>{capabilities.voice ? 'Voice ready' : 'Live voice unavailable'}</span></div>
          <button className="button primary">Done</button>
        </form>
      </dialog>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
