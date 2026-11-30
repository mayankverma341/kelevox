import { jsonApi } from './data';

type DeviceCommand = { id: string; action: string; args?: Record<string, string> };
type Credentials = { appId: string; uid: number; channel: string; token: string; rideToken: string; agentId: string };
export type Caption = { roman?: string; english?: string };
type Callbacks = {
  line: (speaker: 'rider' | 'copilot' | 'activity', text: string) => void;
  status: (state: string) => void;
  shouldTranslate: () => boolean;
  caption: (speaker: 'rider' | 'copilot', text: string, caption: Caption) => void;
  device: (command: DeviceCommand) => Promise<unknown>;
  ended: () => void;
};

export type VoiceSession = { stop(): Promise<void>; mute(value: boolean): Promise<void>; say(text: string): Promise<unknown> };

export async function startLiveVoice(callbacks: Callbacks, language: string, signal?: AbortSignal): Promise<VoiceSession> {
  const [{ default: AgoraRTC }, rtmModule] = await Promise.all([import('agora-rtc-sdk-ng'), import('agora-rtm')]);
  const microphone = await AgoraRTC.createMicrophoneAudioTrack({ AEC: true, ANS: true, AGC: true });
  const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
  let credentials: Credentials | undefined;
  let clientJoined = false;
  const rtm = rtmModule.default;
  let signaling: InstanceType<typeof rtm.RTM> | undefined;
  let stopped = false;
  const seen = new Set<string>();

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    microphone.close();
    await Promise.allSettled([
      signaling?.logout(),
      clientJoined ? client.leave() : undefined,
      credentials ? jsonApi('/web/agent/stop', {}, credentials.rideToken, { keepalive: true }) : undefined,
    ]);
  };

  try {
    signal?.throwIfAborted();
    credentials = await jsonApi<Credentials>('/web/agent/start', { language });
    const session = credentials;
    signal?.throwIfAborted();
    signal?.addEventListener('abort', () => {
      if (!stopped) void jsonApi('/web/agent/stop', {}, session.rideToken, { keepalive: true }).catch(() => {});
    }, { once: true });
    signaling = new rtm.RTM(session.appId, String(session.uid));
    signaling.addEventListener('message', async event => {
      try {
        const payload = JSON.parse(typeof event.message === 'string' ? event.message : new TextDecoder().decode(event.message));
        if (payload.object === 'pillion.request') {
          let result;
          try {
            result = { id: payload.id, ok: true, data: await callbacks.device(payload) };
          } catch (error) {
            result = { id: payload.id, ok: false, error: error instanceof Error ? error.message : 'browser_action_failed' };
          }
          await jsonApi('/ride/device-result', result, session.rideToken).catch(error => {
            if (error?.status !== 410) throw error;
          });
        } else if (payload.object === 'user.transcription' || payload.object === 'assistant.transcription') {
          const rider = payload.object === 'user.transcription';
          const partial = rider ? payload.final === false : Number(payload.turn_status ?? 1) === 0;
          if (partial || typeof payload.text !== 'string' || !payload.text.trim()) return;
          const turnId = Number(payload.turn_id);
          const key = rider && Number.isInteger(turnId) && turnId >= 0
            ? payload.object + '|' + turnId
            : [payload.object, payload.turn_id ?? '', payload.text].join('|');
          if (seen.has(key)) return;
          if (seen.size > 150) seen.clear();
          seen.add(key);
          const speaker = rider ? 'rider' : 'copilot';
          const text = payload.text;
          callbacks.line(speaker, text);
          if (rider) void jsonApi('/ride/turn', { text, turnId: payload.turn_id }, session.rideToken).catch(() => {});
          const roman = language === 'hinglish' && /\p{Script=Devanagari}/u.test(text);
          const english = !rider && callbacks.shouldTranslate() && /[\u0900-\u097F\u0C80-\u0CFF]/u.test(text);
          if (roman || english) {
            void jsonApi<Caption>('/ride/translate', { text, roman, english }, session.rideToken)
              .then(result => { if (!stopped) callbacks.caption(speaker, text, result); }).catch(() => {});
          }
        } else if (payload.object === 'message.state') {
          callbacks.status(String(payload.state ?? 'Listening'));
        } else if (payload.object === 'pillion.action' && payload.text) {
          callbacks.line('activity', payload.text);
        } else if (payload.object === 'pillion.notice' && payload.code === 'ride_time_limit') {
          callbacks.ended();
          await stop();
        }
      } catch {
        if (!stopped) callbacks.status('Voice signal interrupted');
      }
    });
    client.on('user-published', async (user, mediaType) => {
      if (mediaType !== 'audio') return;
      try {
        await client.subscribe(user, mediaType);
        user.audioTrack?.play();
      } catch {
        if (!stopped) callbacks.status('Playback needs permission');
      }
    });
    client.on('connection-state-change', current => {
      if (stopped) return;
      if (current === 'RECONNECTING') callbacks.status('Reconnecting');
      if (current === 'CONNECTED') callbacks.status('Listening');
      if (current === 'DISCONNECTED' && clientJoined) {
        callbacks.ended();
        void stop();
      }
    });
    await signaling.login({ token: session.token });
    signal?.throwIfAborted();
    await signaling.subscribe(session.channel, { withMessage: true, withPresence: false });
    signal?.throwIfAborted();
    await client.join(session.appId, session.channel, session.token, session.uid);
    clientJoined = true;
    signal?.throwIfAborted();
    await client.publish(microphone);
    signal?.throwIfAborted();
    callbacks.status('Listening');
    return { stop, mute: value => microphone.setMuted(value),
      say: text => jsonApi('/ride/say', { text, interrupt: false }, session.rideToken),
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

type BrowserRecognition = {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};

export function listenOnce(language: string, heard: (text: string) => void, status: (value: string) => void) {
  const browser = window as Window & {
    SpeechRecognition?: new () => BrowserRecognition;
    webkitSpeechRecognition?: new () => BrowserRecognition;
  };
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  if (!Recognition) {
    status('Voice input is unavailable here. Try a sample command.');
    return;
  }
  const recognition = new Recognition();
  recognition.lang = language === 'hinglish' ? 'en-IN' : language;
  let failed = false;
  recognition.onresult = event => {
    const phrase = event.results[0]?.[0]?.transcript.trim();
    if (phrase) heard(phrase);
  };
  recognition.onerror = event => {
    failed = true;
    status(event.error === 'not-allowed' ? 'Microphone permission is off.' : 'Could not hear you. Try again.');
  };
  recognition.onend = () => { if (!failed) status('Ready'); };
  try {
    recognition.start();
    status('Listening');
  } catch {
    status('Microphone is busy. Try again.');
  }
  return () => {
    recognition.onresult = recognition.onerror = recognition.onend = null;
    try {
      recognition.abort();
    } catch {
      // Some browsers reject abort once recognition has already ended.
    }
  };
}

export function speakPreview(text: string, language: string) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = language === 'hinglish' ? 'hi-IN' : language;
  window.speechSynthesis.speak(speech);
}
