import { useState, type FormEvent, type RefObject } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, Package, Plus, ScanLine, Trash2 } from 'lucide-react';
import type { OrderFields } from './scan';
import type { Order } from './data';

interface QueuePanelProps {
  orders: Order[];
  currentOrder?: Order;
  showForm: boolean;
  savingOrder: boolean;
  scanBusy: boolean;
  scanned?: OrderFields;
  orderError?: { field: string; message: string };
  imagePicker: RefObject<HTMLInputElement | null>;
  onSelectOrder: (order: Order) => void;
  onMoveOrder: (index: number, delta: number) => void;
  onRemoveOrder: (order: Order) => void;
  onSubmitOrder: (event: FormEvent<HTMLFormElement>) => void;
  onCancelForm: () => void;
  onOpenForm: () => void;
  onLoadSample: () => void;
  onPickScanFile: (file: File) => void;
}

export function QueuePanel({
  orders, currentOrder, showForm, savingOrder, scanBusy, scanned, orderError, imagePicker,
  onSelectOrder, onMoveOrder, onRemoveOrder, onSubmitOrder, onCancelForm, onOpenForm, onLoadSample, onPickScanFile,
}: QueuePanelProps) {
  const [editing, setEditing] = useState(false);

  return (
    <section className="panel queue-panel" aria-labelledby="pending-deliveries">
      <div className="panel-title">
        <div className="section-icon"><Package size={21} /></div>
        <h2 id="pending-deliveries">{orders.length ? 'Delivery queue' : 'Deliveries'}</h2>
        {orders.length > 0 && <span className="label">{orders.length}</span>}
        {orders.length > 0 && (
          <button
            type="button"
            className="button quiet queue-edit-toggle"
            onClick={() => setEditing(value => !value)}
          >
            {editing ? 'Done' : 'Edit'}
          </button>
        )}
      </div>

      {!showForm && (
        <div className="order-actions" style={{ marginTop: 0, marginBottom: orders.length ? 12 : 14 }}>
          <button className="button secondary" disabled={scanBusy} onClick={() => imagePicker.current?.click()}>
            <ScanLine size={17} />{scanBusy ? 'Reading…' : 'Scan order'}
          </button>
          <button className="button secondary" onClick={onOpenForm}>
            <Plus size={17} />Add delivery
          </button>
          {orders.length === 0 && (
            <button className="button quiet" onClick={onLoadSample}>Load sample</button>
          )}
          <input
            type="file"
            ref={imagePicker}
            hidden
            accept="image/png,image/jpeg,image/webp"
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) onPickScanFile(file);
            }}
          />
        </div>
      )}

      {orders.length === 0 && !showForm && (
        <div className="empty">No deliveries yet</div>
      )}

      {orders.length > 0 && (
        <ul className="queue">
          {orders.map((order, index) => {
            const isActive = currentOrder?.id === order.id;
            return (
              <li key={order.id}>
                <button
                  className={'queue-order ' + (isActive ? 'selected' : '')}
                  onClick={() => onSelectOrder(order)}
                  aria-pressed={isActive}
                >
                  <span className="queue-index">{index + 1}</span>
                  <span>
                    <strong>{order.name}</strong>
                    <small>{order.area || order.address}</small>
                  </span>
                  {isActive ? <span className="active-badge">Active</span> : <ChevronRight className="chevron" size={18} />}
                </button>
                {editing && (
                  <div className="row-utilities">
                    <button
                      className="icon-button quiet"
                      disabled={index === 0}
                      onClick={() => onMoveOrder(index, -1)}
                      aria-label={'Move ' + order.name + ' up'}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      className="icon-button quiet"
                      disabled={index === orders.length - 1}
                      onClick={() => onMoveOrder(index, 1)}
                      aria-label={'Move ' + order.name + ' down'}
                    >
                      <ArrowDown size={16} />
                    </button>
                    <button
                      className="icon-button quiet"
                      onClick={() => onRemoveOrder(order)}
                      aria-label={'Remove ' + order.name}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {showForm && (
        <form className="order-form" noValidate onSubmit={onSubmitOrder}>
          {scanned && <p className="muted">Check extracted details</p>}
          <label>
            Customer name
            <input
              name="name"
              defaultValue={scanned?.name}
              maxLength={65}
              required
              aria-invalid={orderError?.field === 'name'}
              aria-describedby={orderError?.field === 'name' ? 'order-form-error' : undefined}
            />
          </label>
          <label>
            Customer number
            <input name="phone" type="tel" autoComplete="off" defaultValue={scanned?.phone} maxLength={25} />
          </label>
          <label>
            Drop address
            <input
              name="address"
              defaultValue={scanned?.address}
              maxLength={220}
              required
              aria-invalid={orderError?.field === 'address'}
              aria-describedby={orderError?.field === 'address' ? 'order-form-error' : undefined}
            />
          </label>
          <div className="form-row">
            <label>
              Area
              <input name="area" defaultValue={scanned?.area} maxLength={70} />
            </label>
            <label>
              <span>Payout ₹ <small>(optional)</small></span>
              <input
                name="payout"
                defaultValue={scanned?.payout}
                type="number"
                min="0"
                max="999999"
                step="1"
                aria-invalid={orderError?.field === 'payout'}
                aria-describedby={orderError?.field === 'payout' ? 'order-form-error' : undefined}
              />
            </label>
          </div>
          {orderError && <p className="form-error" id="order-form-error" role="alert">{orderError.message}</p>}
          <div className="order-actions">
            <button className="button secondary" type="submit" disabled={savingOrder}>
              {savingOrder ? 'Saving…' : 'Save delivery'}
            </button>
            <button className="button quiet" type="button" disabled={savingOrder} onClick={onCancelForm}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
