import { useEffect, useState, type FormEvent } from 'react';
import { Check, Clock3, Compass, MapPin, Navigation, Package, Plus, Send, X } from 'lucide-react';
import { formatDuration, formatMeters, money, parsePayout, whatsappLink, type Order, type Route } from './data';

export type Draft = { recipient: string; text: string; orderRef?: string; kind?: 'sms' | 'whatsapp'; approved?: boolean };
export type ActiveRoute = { order: Order; route: Route; step: number };

function remaining(route: Route, step: number) {
  if (!step) return { meters: route.distanceMeters, minutes: Math.ceil(route.durationSeconds / 60) };
  const total = route.steps.reduce((sum, item) => sum + item.meters, 0);
  const meters = route.steps.slice(step).reduce((sum, item) => sum + item.meters, 0);
  const fraction = total > 0 ? meters / total : 0;
  return { meters: Math.round(route.distanceMeters * fraction), minutes: Math.ceil(route.durationSeconds * fraction / 60) };
}

interface OrderPanelProps {
  currentOrder?: Order;
  activeRoute?: ActiveRoute;
  nextTurnMeters?: number;
  draft?: Draft;
  sessionMode: 'idle' | 'preview' | 'live' | 'connecting';
  busy: boolean;
  onRunCommand: (command: string) => void;
  onCompleteOrder: (order: Order) => void;
  onStopRoute: () => void;
  onUpdateOrderPayout: (id: string, payout: number) => void;
  onCopyDraft: (text: string) => void;
}

export function OrderPanel({
  currentOrder, activeRoute, nextTurnMeters, draft, sessionMode, busy,
  onRunCommand, onCompleteOrder, onStopRoute, onUpdateOrderPayout, onCopyDraft,
}: OrderPanelProps) {
  const [editingPayout, setEditingPayout] = useState(false);
  const [payoutError, setPayoutError] = useState('');

  useEffect(() => {
    setEditingPayout(false);
    setPayoutError('');
  }, [currentOrder?.id]);

  const draftLink = draft?.kind === 'whatsapp' && draft.orderRef === currentOrder?.id && !currentOrder?.sample
    ? whatsappLink(currentOrder?.customerPhone, draft.text) : undefined;

  function saveInlinePayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentOrder) return;
    const input = event.currentTarget.elements.namedItem('payout') as HTMLInputElement;
    const value = parsePayout(input.value);
    if (value == null) {
      setPayoutError('Enter a whole rupee amount.');
      input.focus();
      return;
    }
    onUpdateOrderPayout(currentOrder.id, value);
    setEditingPayout(false);
    setPayoutError('');
  }

  return (
    <>
      {currentOrder && (
        <section className="panel order-panel" aria-labelledby="active-order">
          <div className="panel-title">
            <div className="section-icon"><Package size={21} /></div>
            <h2 id="active-order">Current order</h2>
            {currentOrder.sample && <span className="label">Sample</span>}
          </div>
          <div className="order-main">
            <div className="avatar">
              {currentOrder.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('')}
            </div>
            <div>
              <h3>{currentOrder.name}</h3>
              <p>{currentOrder.area || 'Delivery address'}</p>
            </div>
            {currentOrder.payout != null ? (
              <strong className="payout">{money(currentOrder.payout)}</strong>
            ) : (
              <button
                type="button"
                className="payout-chip"
                onClick={() => { setEditingPayout(open => !open); setPayoutError(''); }}
              >
                <Plus size={14} />₹ Payout
              </button>
            )}
          </div>
          {editingPayout && currentOrder.payout == null && (
            <form className="payout-form" noValidate onSubmit={saveInlinePayout}>
              <label>
                Payout in rupees
                <input autoFocus name="payout" type="number" inputMode="numeric" min="0" max="999999" step="1" required />
              </label>
              {payoutError && <p role="alert">{payoutError}</p>}
              <div className="order-actions">
                <button type="submit" className="button secondary">Save payout</button>
                <button type="button" className="button quiet" onClick={() => { setEditingPayout(false); setPayoutError(''); }}>Cancel</button>
              </div>
            </form>
          )}
          <div className="address"><MapPin size={19} /><span>{currentOrder.address}</span></div>
          {currentOrder.approximate && (
            <p className="muted">Approximate drop{currentOrder.dropLabel ? ' · ' + currentOrder.dropLabel : ''}</p>
          )}
          <div className="order-actions">
            <button className="button secondary" onClick={() => onRunCommand('Navigate to my next drop')} disabled={busy}>
              <Navigation size={17} />Directions
            </button>
            <button className="button secondary" onClick={() => onRunCommand('How far is my next drop?')} disabled={busy}>
              <Clock3 size={17} />Check ETA
            </button>
            <button className="button secondary" onClick={() => onCompleteOrder(currentOrder)}>
              <Check size={17} />Mark delivered
            </button>
          </div>
        </section>
      )}

      {activeRoute && (() => {
        const rem = remaining(activeRoute.route, activeRoute.step);
        const steps = activeRoute.route.steps;
        const current = steps[activeRoute.step];
        const upcoming = steps.slice(activeRoute.step + 1, activeRoute.step + 5);
        const remainingAfter = Math.max(0, steps.length - (activeRoute.step + 5));

        return (
          <section className="panel route-panel" aria-label="Route directions">
            <div className="panel-title">
              <div className="section-icon"><Compass size={20} /></div>
              <div>
                <h2>{activeRoute.route.approximate ? 'Approximate directions' : 'Directions'}</h2>
                <p className="muted">{formatMeters(rem.meters)} · {formatDuration(rem.minutes)} remaining</p>
              </div>
              <button className="icon-button quiet" onClick={onStopRoute} aria-label="Stop navigation">
                <X size={18} />
              </button>
            </div>
            {current && (
              <div className="next-turn-hero">
                <span className="turn-distance">
                  {nextTurnMeters != null ? `In ${formatMeters(nextTurnMeters)}` : formatMeters(current.meters)}
                </span>
                <strong>{current.text}</strong>
              </div>
            )}
            {upcoming.length > 0 && (
              <ol className="upcoming-steps" start={activeRoute.step + 2}>
                {upcoming.map((step, i) => (
                  <li key={activeRoute.step + 1 + i}>
                    <span className="step-num" aria-hidden="true">{activeRoute.step + 2 + i}.</span>
                    <span className="step-text">{step.text}</span>
                    <small>{formatMeters(step.meters)}</small>
                  </li>
                ))}
              </ol>
            )}
            {remainingAfter > 0 && (
              <p className="muted more-turns">+{remainingAfter} more {remainingAfter === 1 ? 'turn' : 'turns'} ahead</p>
            )}
          </section>
        );
      })()}

      {draft && (
        <section className="panel draft-panel" aria-label="Message draft">
          <div className="panel-title">
            <div className="section-icon"><Send size={19} /></div>
            <h2>{draft.kind === 'whatsapp' ? 'WhatsApp' : 'SMS'} · {draft.recipient}</h2>
            <span className="label">Draft only</span>
          </div>
          <p className="draft-copy">{draft.text}</p>
          {draft.approved ? (
            <div className="order-actions">
              {draft.kind === 'whatsapp' && draftLink && (
                <a className="button secondary" href={draftLink} target="_blank" rel="noreferrer">Open WhatsApp</a>
              )}
              <button className="button secondary" onClick={() => onCopyDraft(draft.text)}>
                {draft.kind === 'whatsapp' ? 'Copy message' : 'Copy SMS'}
              </button>
            </div>
          ) : sessionMode === 'live' ? (
            <p className="muted">Say yes or cancel.</p>
          ) : (
            <div className="order-actions">
              <button className="button secondary" onClick={() => onRunCommand('Yes')}><Check size={17} />Approve</button>
              <button className="button quiet" onClick={() => onRunCommand('Cancel')}>Cancel</button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
