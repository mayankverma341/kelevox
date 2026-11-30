import { AudioLines, ChevronRight, Headphones, Mic, MicOff, Send } from 'lucide-react';
import { prompts, type Language } from './data';
import type { Caption } from './voice';

export type Line = { speaker: 'rider' | 'copilot' | 'activity'; text: string } & Caption;

const shortLang: Record<Language, string> = {
  'en-IN': 'EN',
  'hi-IN': 'HI',
  hinglish: 'Hinglish',
  'kn-IN': 'KN',
  'mr-IN': 'MR',
};

interface VoicePanelProps {
  language: Language;
  sessionMode: 'idle' | 'preview' | 'live' | 'connecting';
  status: string;
  active: boolean;
  muted: boolean;
  busy: boolean;
  elapsed: number;
  lines: Line[];
  captions: boolean;
  typed: string;
  voiceIssue: string;
  talkLabel: string;
  onStartRide: () => void;
  onStartPreview: () => void;
  onEndRide: () => void;
  onToggleTalk: () => void;
  onRunCommand: (text: string) => void;
  onTypedChange: (value: string) => void;
}

export function VoicePanel({
  language, sessionMode, status, active, muted, busy, elapsed, lines, captions, typed, voiceIssue,
  talkLabel, onStartRide, onStartPreview, onEndRide, onToggleTalk, onRunCommand, onTypedChange,
}: VoicePanelProps) {
  const timer = [Math.floor(elapsed / 60), elapsed % 60].map(part => String(part).padStart(2, '0')).join(':');
  const orbStatus = sessionMode === 'live'
    ? (status === 'Ready' ? 'Live' : status)
    : sessionMode === 'preview'
      ? (status === 'Ready' ? 'Preview' : status)
      : status === 'Voice offline' ? 'Offline' : status;

  return (
    <section className="panel voice-panel" aria-labelledby="voice-title">
      <div className="voice-heading">
        <div className="section-icon"><Headphones size={21} /></div>
        <div>
          <h2 id="voice-title">Voice copilot</h2>
          {active && <p>{timer}</p>}
        </div>
        <span className="lang-badge">
          {sessionMode === 'preview' ? `Test mode · ${shortLang[language]}` : shortLang[language]}
        </span>
      </div>
      <div className="orb-stage">
        <div className="orb-orbit first" />
        <div className="orb-orbit second" />
        <div className={'orb ' + (status.toLowerCase() === 'listening' ? 'listening' : '')}>
          <AudioLines size={64} strokeWidth={1.25} aria-hidden="true" />
        </div>
        <span className="orb-status">
          <span className={sessionMode === 'live' ? 'live-dot' : 'sample-dot'} />
          {orbStatus}
        </span>
      </div>
      {active ? (
        <div className="ride-actions">
          <button className="button primary" disabled={busy} onClick={onToggleTalk}>
            {muted ? <MicOff size={21} /> : <Mic size={21} />}
            {talkLabel}
          </button>
          <button className="button secondary end" onClick={onEndRide}>
            {sessionMode === 'preview' ? 'End preview' : 'End ride'}
          </button>
        </div>
      ) : (
        <div className="voice-launch">
          {voiceIssue && <p className="voice-issue" role="status">{voiceIssue}</p>}
          <button className="button primary launch" onClick={onStartRide} disabled={sessionMode === 'connecting'}>
            <Mic size={21} />
            {sessionMode === 'connecting' ? 'Connecting…' : voiceIssue ? 'Retry voice' : 'Start ride'}
          </button>
          {sessionMode === 'idle' && (
            <button className="button quiet preview-entry" onClick={onStartPreview}>
              Test mode
            </button>
          )}
        </div>
      )}
      {(active || lines.length > 0) && <div className="voice-divider" />}
      {lines.length ? (
        <div className="transcript" role="log" aria-label="Ride transcript">
          {lines.slice(-10).map((line, index) => (
            <div className={'line ' + line.speaker} key={lines.length + '-' + index}>
              <span>{line.speaker === 'rider' ? 'You' : line.speaker === 'activity' ? 'Ride activity' : 'Kelevox'}</span>
              <p>{line.roman ?? line.text}</p>
              {captions && line.english && <small>{line.english}</small>}
            </div>
          ))}
        </div>
      ) : active && (
        <div className="suggestions">
          <h3>Try asking</h3>
          {prompts[language].map(prompt => sessionMode === 'preview' ? (
            <button className="suggestion" key={prompt} onClick={() => onRunCommand(prompt)} disabled={busy}>
              <AudioLines size={18} />
              {prompt}
              <ChevronRight size={17} />
            </button>
          ) : (
            <p className="spoken-example" key={prompt}>{prompt}</p>
          ))}
        </div>
      )}
      {sessionMode === 'preview' && (
        <form className="command" noValidate onSubmit={event => { event.preventDefault(); onRunCommand(typed); }}>
          <input
            value={typed}
            onChange={event => onTypedChange(event.target.value)}
            placeholder="Try a command"
            aria-label="Test command"
            maxLength={300}
          />
          <button className="icon-button" type="submit" disabled={!typed.trim() || busy} aria-label="Run command">
            <Send size={18} />
          </button>
        </form>
      )}
    </section>
  );
}
