import type { RefObject } from 'react';
import { Mic, Settings, X } from 'lucide-react';
import { languages, type Language } from './data';

interface SettingsDialogProps {
  dialogRef: RefObject<HTMLDialogElement | null>;
  language: Language;
  theme: 'light' | 'dark';
  captions: boolean;
  active: boolean;
  voiceAvailable: boolean;
  onChangeLanguage: (language: Language) => void;
  onChangeTheme: (theme: 'light' | 'dark') => void;
  onChangeCaptions: (enabled: boolean) => void;
}

export function SettingsDialog({
  dialogRef, language, theme, captions, active, voiceAvailable,
  onChangeLanguage, onChangeTheme, onChangeCaptions,
}: SettingsDialogProps) {
  return (
    <dialog
      ref={dialogRef}
      className="settings"
      aria-labelledby="settings-title"
      onClick={event => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}
    >
      <form method="dialog" noValidate>
        <div className="panel-title">
          <div className="section-icon"><Settings size={21} /></div>
          <h2 id="settings-title">Settings</h2>
          <button className="icon-button quiet" aria-label="Close settings"><X size={20} /></button>
        </div>
        <label>
          Voice language
          <select value={language} disabled={active} onChange={event => onChangeLanguage(event.target.value as Language)}>
            {Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>
          Appearance
          <select value={theme} onChange={event => onChangeTheme(event.target.value as 'light' | 'dark')}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>
        <label className="switch-label">
          <input type="checkbox" checked={captions} onChange={event => onChangeCaptions(event.target.checked)} />
          English subtitles
        </label>
        <div className="helper">
          <Mic size={19} />
          <span>{voiceAvailable ? 'Voice ready' : 'Voice unavailable'}</span>
        </div>
        <button className="button primary">Done</button>
      </form>
    </dialog>
  );
}
