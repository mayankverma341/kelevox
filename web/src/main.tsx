import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Bike, Moon, Settings, ShieldCheck, Sun, Wallet } from 'lucide-react';
import {
  demoOrders, earningSummary, jsonApi, locate, metresBetween, money,
  parsePayout, readDeliveryLog, readStorage, writeStorage,
  type Capabilities, type DeliveryLog, type Language, type Order, type Point, type Route,
} from './data';
import { Earnings } from './earnings';
import { listenOnce, speakPreview, startLiveVoice, type Caption, type VoiceSession } from './voice';
import { scanOrder, type OrderFields } from './scan';
import { VoicePanel, type Line } from './VoicePanel';
import { OrderPanel, type ActiveRoute, type Draft } from './OrderPanel';
import { QueuePanel } from './QueuePanel';
import { SafetyTab } from './SafetyTab';
import { SettingsDialog } from './SettingsDialog';
import './styles.css';

type Tab = 'Ride' | 'Earnings' | 'Safety';

const defaultCapabilities = { voice: false, maps: false, weather: false };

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
    if (sessionMode === 'live') void session.current?.say(text).catch(() => setNotice('Voice guidance is unavailable. Follow directions on screen.'));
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
        respond(draft.kind === 'whatsapp' ? 'Draft approved. Open WhatsApp to send it.' : 'Draft approved. Copy SMS to send.');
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
      } else if (/(?:mark|marked)\s+(?:as\s+)?delivered|delivery\s+(?:done|complete|completed)|delivered\s+(?:the\s+)?order|deliver\s+ho\s+gaya|डिलीवरी\s+हो\s+गई/iu.test(words)) {
        if (!currentOrder) return respond('No active delivery to mark complete.');
        await completeOrder(currentOrder);
        const next = log.current.orders[0];
        respond(next ? `Marked ${currentOrder.name} delivered. Next stop: ${next.name}.` : `Marked ${currentOrder.name} delivered.`);
      } else if (/pending|baaki|baki|बाकी|ಬಾಕಿ|upcoming|remaining/i.test(words)) {
        const count = orders.length;
        const brief = orders.slice(0, 2).map(order => order.area || order.address).join(' and ');
        const local: Partial<Record<Language, string>> = {
          'hi-IN': count + ' डिलीवरी बाकी हैं।',
          hinglish: count + ' deliveries baaki hain.',
          'kn-IN': count + ' ಡೆಲಿವರಿಗಳು ಬಾಕಿ ಇವೆ.',
          'mr-IN': count + ' डिलिव्हरी बाकी आहेत.',
        };
        respond((local[language] ?? count + (count === 1 ? ' delivery' : ' deliveries') + ' pending.') + (brief ? ' ' + brief + '.' : ''));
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
    if (action === 'complete_delivery' && data.currentOrder) {
      await completeOrder(data.currentOrder);
      const next = log.current.orders[0];
      return { status: 'completed', completed_name: data.currentOrder.name, remaining: log.current.orders.length, next_customer: next?.name ?? null };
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
        const activeRouteState = data.activeRoute;
        if (!activeRouteState || activeRouteState.order.id !== data.currentOrder.id) throw new Error('no_active_navigation');
        return { status: 'navigation_active', instruction: activeRouteState.route.steps[activeRouteState.step]?.text ?? 'You’re at the drop.' };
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
    throw new Error(action === 'order' || action === 'complete_delivery' ? 'no_active_order' : 'android_only');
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
    setNotice(sessionMode === 'live' ? 'Ride ended.' : 'Preview ended.');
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
    if (completed) {
      const next = log.current.orders[0];
      if (next) {
        setSelected(next.id);
        if (active) rideOrderId.current = next.id;
      }
      setNotice(order.sample ? 'Sample added to Earnings.' : 'Marked delivered.');
    }
  }

  function updateOrderPayout(id: string, payout: number) {
    void updateOrders(current => current.map(order => order.id === id ? { ...order, payout } : order));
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
  const talkLabel = active ? sessionMode === 'live' ? muted ? 'Unmute microphone' : 'Mute microphone' : 'Speak' : 'Start ride';

  function handleToggleTalk() {
    if (sessionMode === 'live') {
      const next = !muted;
      void session.current?.mute(next).then(() => {
        setMuted(next);
        setStatus(next ? 'Muted' : 'Listening');
      }).catch(() => setStatus('Microphone unavailable'));
    } else {
      stopRecognition.current?.();
      stopRecognition.current = listenOnce(language, text => void runCommand(text), setStatus);
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="top-inner">
          <a className="brand" href="/" aria-label="Kelevox home">
            <img className="brand-logo brand-logo--light" src="/brand/kelevox-logo-light.svg" alt="Kelevox" width={142} height={40} />
            <img className="brand-logo brand-logo--dark" src="/brand/kelevox-logo-dark.svg" alt="Kelevox" width={142} height={40} />
          </a>
          <nav className="wide-tabs" aria-label="Main sections">
            {tabs.map(({ title, Icon }) => (
              <button key={title} onClick={() => setTab(title)} aria-current={tab === title ? 'page' : undefined}>
                <Icon size={18} />{title}
              </button>
            ))}
          </nav>
          <div className="header-actions">
            <button
              className="icon-button theme-button"
              onClick={() => changeTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? 'Use light appearance' : 'Use dark appearance'}
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </button>
            <button className="icon-button" onClick={() => voiceHost.current?.showModal()} aria-label="Settings">
              <Settings />
            </button>
            <button className="safety-link" type="button" onClick={() => setTab('Safety')}>
              <ShieldCheck size={16} />
              <span>Safety · Android</span>
            </button>
          </div>
        </div>
      </header>
      <main className="main">
        <div className="page-title">
          <h1>
            {tab === 'Ride'
              ? sessionMode === 'preview' ? 'Test mode' : active ? 'Ride active' : 'Ready to ride?'
              : tab === 'Earnings' ? 'Earnings' : 'Safety'}
          </h1>
        </div>
        {tab === 'Ride' && (
          <div className="ride-layout">
            <VoicePanel
              language={language}
              sessionMode={sessionMode}
              status={status}
              active={active}
              muted={muted}
              busy={busy}
              elapsed={elapsed}
              lines={lines}
              captions={captions}
              typed={typed}
              voiceIssue={voiceIssue}
              talkLabel={talkLabel}
              onStartRide={() => void startRide()}
              onStartPreview={startPreview}
              onEndRide={endRide}
              onToggleTalk={handleToggleTalk}
              onRunCommand={text => void runCommand(text)}
              onTypedChange={setTyped}
            />
            <div className="order-column">
              <OrderPanel
                currentOrder={currentOrder}
                activeRoute={activeRoute}
                nextTurnMeters={nextTurnMeters}
                draft={draft}
                sessionMode={sessionMode}
                busy={busy}
                onRunCommand={text => void runCommand(text)}
                onCompleteOrder={order => void completeOrder(order)}
                onStopRoute={() => setActiveRoute(undefined)}
                onUpdateOrderPayout={updateOrderPayout}
                onCopyDraft={text => {
                  void (navigator.clipboard?.writeText(text) ?? Promise.reject())
                    .then(() => setNotice('Message copied.'))
                    .catch(() => setNotice('Copy failed.'));
                }}
              />
              <QueuePanel
                orders={orders}
                currentOrder={currentOrder}
                showForm={showForm}
                savingOrder={savingOrder}
                scanBusy={scanBusy}
                scanned={scanned}
                orderError={orderError}
                imagePicker={imagePicker}
                onSelectOrder={order => {
                  setSelected(order.id);
                  if (active) rideOrderId.current = order.id;
                  if (activeRoute?.order.id !== order.id) setActiveRoute(undefined);
                  if (draft?.orderRef !== order.id) setDraft(undefined);
                }}
                onMoveOrder={moveOrder}
                onRemoveOrder={order => void removeOrder(order)}
                onSubmitOrder={event => void submitOrder(event)}
                onCancelForm={() => { setShowForm(false); setScanned(undefined); setOrderError(undefined); }}
                onOpenForm={() => setShowForm(true)}
                onLoadSample={() => void updateOrders(current => current.length ? current : demoOrders)}
                onPickScanFile={file => {
                  setScanBusy(true);
                  void scanOrder(file, language).then(fields => {
                    setScanned(fields);
                    setShowForm(true);
                  }).catch(error => {
                    setNotice(error instanceof Error ? error.message : 'Screenshot could not be read.');
                  }).finally(() => setScanBusy(false));
                }}
              />
            </div>
          </div>
        )}
        {tab === 'Earnings' && <Earnings trips={trips} updatePayout={updatePayout} />}
        {tab === 'Safety' && <SafetyTab androidInstallUrl={capabilities.androidInstallUrl} />}
        <div className="notice" role="status">
          {notice}
          {storageProblem && <p>Browser storage unavailable; changes kept until reload.</p>}
        </div>
      </main>
      <nav className="mobile-tabs" aria-label="Main sections">
        {tabs.map(({ title, Icon }) => (
          <button key={title} onClick={() => setTab(title)} aria-current={tab === title ? 'page' : undefined}>
            <Icon size={19} />{title}
          </button>
        ))}
      </nav>
      <SettingsDialog
        dialogRef={voiceHost}
        language={language}
        theme={theme}
        captions={captions}
        active={active}
        voiceAvailable={capabilities.voice}
        onChangeLanguage={setLanguage}
        onChangeTheme={changeTheme}
        onChangeCaptions={setCaptions}
      />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
