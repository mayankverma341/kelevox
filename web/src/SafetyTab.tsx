import { Download, Headphones, MapPin, Radio, ShieldCheck } from 'lucide-react';

export function SafetyTab({ androidInstallUrl }: { androidInstallUrl?: string }) {
  return (
    <div className="secondary-layout">
      <section className="panel safety-panel" aria-labelledby="guardian-preview">
        <div className="panel-title">
          <div className="section-icon"><Radio size={21} /></div>
          <h2 id="guardian-preview">Live Guardian preview</h2>
        </div>
        <details className="guardian-preview" open>
          <summary>Emergency contact view</summary>
          <div className="guardian-example">
            <div className="guardian-example-title">
              <strong>Sample rider</strong>
              <span className="label">Preview</span>
            </div>
            <div className="guardian-feed">
              <MapPin size={20} />
              <div>
                <strong>Location</strong>
                <p>Preet Vihar, Delhi</p>
              </div>
            </div>
            <div className="guardian-feed">
              <Headphones size={20} />
              <div>
                <strong>Voice</strong>
                <p>Two-way live audio</p>
              </div>
            </div>
          </div>
        </details>
      </section>
      <section className="panel safety-panel" aria-labelledby="android-safety">
        <div className="panel-title">
          <div className="section-icon"><ShieldCheck size={21} /></div>
          <h2 id="android-safety">SOS on Android</h2>
        </div>
        <p>Add up to 3 contacts for automatic crash alerts and live SOS links.</p>
        {androidInstallUrl && (
          <a className="button primary android-install" href={androidInstallUrl} rel="noreferrer">
            <Download size={18} />Get Kelevox for Android
          </a>
        )}
      </section>
    </div>
  );
}
