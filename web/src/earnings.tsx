import { useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, Clock3, Plus, Wallet } from 'lucide-react';
import { DAY_MS, INDIA_TIME_ZONE, earningSummary, money, parsePayout, tripDisplay, type Trip } from './data';

const VISIBLE_TRIPS = 3;

const date = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: INDIA_TIME_ZONE });
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: INDIA_TIME_ZONE });
const deliveryCount = (count: number) => count + (count === 1 ? ' delivery' : ' deliveries');

export function Earnings({ trips, updatePayout }: { trips: Trip[]; updatePayout(index: number, payout: number): Promise<boolean> }) {
  const [selected, setSelected] = useState<number>();
  const [editing, setEditing] = useState<number>();
  const [showAll, setShowAll] = useState(false);
  const [payoutError, setPayoutError] = useState('');
  const [saving, setSaving] = useState(false);
  const summary = earningSummary(trips, new Date(), true);
  const today = summary.week[summary.week.length - 1];
  const day = summary.week.find(item => item.start === selected) ?? today;
  const dayName = day === today ? 'Today' : date.format(day.start);
  const max = Math.max(1, ...summary.week.map(item => item.earned_rupees));
  const history = trips.map((trip, index) => ({ trip, index }))
    .filter(({ trip }) => trip.endedAt >= day.start && trip.endedAt < day.start + DAY_MS)
    .sort((a, b) => b.trip.endedAt - a.trip.endedAt);
  const missing = history.filter(({ trip }) => trip.payout == null).length;

  function closeEditor(index: number) {
    setEditing(undefined);
    setPayoutError('');
    requestAnimationFrame(() => document.getElementById('edit-payout-' + index)?.focus());
  }

  async function savePayout(event: FormEvent<HTMLFormElement>, index: number) {
    event.preventDefault();
    if (saving) return;
    const input = event.currentTarget.elements.namedItem('payout') as HTMLInputElement;
    const amount = parsePayout(input.value);
    if (amount == null) {
      setPayoutError('Enter a whole-rupee payout from 0 to 999999.');
      input.focus();
      return;
    }
    setSaving(true);
    if (await updatePayout(index, amount)) closeEditor(index);
    else setPayoutError('The payout could not be saved. Try again.');
    setSaving(false);
  }

  const paceDelta = summary.today_minus_yesterday_until_this_time_rupees;

  const visibleHistory = history.slice(0, VISIBLE_TRIPS);
  const extraHistory = history.slice(VISIBLE_TRIPS);

  function renderTrip({ trip, index }: { trip: Trip; index: number }) {
    const info = tripDisplay(trip);
    return <li key={index}>
      <div className="trip-row">
        <div><strong>{info.title}</strong>{info.address && <p className="trip-address">{info.address}</p>}<p>{trip.startedAt ? clock.formatRange(trip.startedAt, trip.endedAt) : clock.format(trip.endedAt)}{trip.sample && ' · Sample delivery'}</p></div>
        <div className="trip-money">
          {trip.payout == null ? (
            !trip.sample && editing !== index && (
              <button
                type="button"
                className="payout-chip"
                id={'edit-payout-' + index}
                onClick={() => { setEditing(index); setPayoutError(''); }}
              >
                <Plus size={13} />₹ Payout
              </button>
            )
          ) : (
            <>
              <strong>{money(trip.payout)}</strong>
              {!trip.sample && editing !== index && (
                <button
                  type="button"
                  className="button quiet payout-edit"
                  id={'edit-payout-' + index}
                  onClick={() => { setEditing(index); setPayoutError(''); }}
                >
                  Edit
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {editing === index && <form className="payout-form" noValidate onSubmit={event => void savePayout(event, index)}>
        <label>Payout in rupees<input autoFocus name="payout" type="number" inputMode="numeric" min="0" max="999999" step="1" defaultValue={trip.payout ?? ''} required aria-invalid={!!payoutError} aria-describedby={payoutError ? 'payout-error' : undefined} /></label>
        {payoutError && <p id="payout-error" role="alert">{payoutError}</p>}
        <div className="order-actions"><button type="submit" className="button secondary" disabled={saving}>{saving ? 'Saving…' : 'Save payout'}</button><button type="button" className="button quiet" disabled={saving} onClick={() => closeEditor(index)}>Cancel</button></div>
      </form>}
    </li>;
  }

  return <div className="secondary-layout">
    <section className="panel stats" aria-labelledby="earnings-week">
      <div className="panel-title"><div className="section-icon"><Wallet size={21} /></div><h2 id="earnings-week">Last 7 days</h2></div>
      <strong className="big-number">{money(summary.last_7_days.earned_rupees)}</strong>
      <p>{deliveryCount(summary.last_7_days.trips)}{summary.last_7_days.sample && ' · Includes samples'}</p>
      <div className="chart" role="group" aria-label="View earnings by day">
        {summary.week.map(item => <button key={item.start} type="button" aria-pressed={item === day}
          aria-label={(item === today ? 'Today, ' : '') + date.format(item.start) + ', ' + money(item.earned_rupees) + ', ' + deliveryCount(item.trips)}
          onClick={() => { setSelected(item.start); setEditing(undefined); setShowAll(false); setPayoutError(''); }}>
          <span className="chart-track" aria-hidden="true"><span className="chart-bar" style={{ height: Math.max(3, item.earned_rupees / max * 100) + '%' }} /></span>
          <small>{item === today ? 'Today' : item.day}</small>
        </button>)}
      </div>
      <div className="metrics">
        <div><span>Yesterday</span><strong>{money(summary.yesterday_full_day.earned_rupees)}</strong></div>
        <div>
          <span>Pace</span>
          <strong className={'pace-pill ' + (paceDelta > 0 ? 'pace-ahead' : paceDelta < 0 ? 'pace-behind' : '')}>
            {paceDelta > 0 ? `▲ +${money(paceDelta)} vs yest.` : paceDelta < 0 ? `▼ ${money(paceDelta)} vs yest.` : 'On pace vs yest.'}
          </strong>
        </div>
      </div>
    </section>
    <section className="panel stats" aria-labelledby="delivery-history">
      <div className="panel-title"><div className="section-icon"><Clock3 size={21} /></div><h2 id="delivery-history">Delivery history</h2></div>
      <div className="history-heading" aria-live="polite"><div><h3>{dayName}</h3><p>{deliveryCount(day.trips)}{missing > 0 && ` · ${missing} missing`}</p></div><strong>{money(day.earned_rupees)}</strong></div>
      {history.length === 0 ? <p className="empty">No trips</p> : <>
        <ul className="trip-history" role="list">
          {(showAll ? history : visibleHistory).map(renderTrip)}
        </ul>
        {extraHistory.length > 0 && (
          <button type="button" className="button secondary history-toggle" aria-expanded={showAll} onClick={() => setShowAll(open => !open)}>
            {showAll ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
            {showAll ? 'Hide earlier deliveries' : `Show ${extraHistory.length} more ${extraHistory.length === 1 ? 'delivery' : 'deliveries'}`}
          </button>
        )}
      </>}
    </section>
  </div>;
}
