import { useState } from 'react';
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx';
import Input from '../../components/ui/Input.jsx';
import Select from '../../components/ui/Select.jsx';
import Textarea from '../../components/ui/Textarea.jsx';
import { apiErrorMessage, apiFieldErrors, zodFieldErrors } from '../../lib/errors.js';
import { formatAmount } from '../../lib/format.js';
import { createPayment } from './api.js';
import {
  EMPTY_PAYMENT_FORM,
  PAYMENT_METHOD_OPTIONS,
  paymentFormSchema,
  toPaymentPayload,
} from './schemas.js';

export default function RecordPaymentDialog({ open, invoice, onClose, onRecorded }) {
  const [form, setForm] = useState(() => ({
    ...EMPTY_PAYMENT_FORM,
    amount: invoice?.balanceDue ? String(invoice.balanceDue) : '',
  }));
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function handleConfirm() {
    const parsed = paymentFormSchema.safeParse(form);

    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }

    setIsSaving(true);
    setErrors({});
    setApiError('');

    try {
      const payment = await createPayment(invoice.id, toPaymentPayload(parsed.data));
      onRecorded?.(payment);
    } catch (error) {
      setErrors(apiFieldErrors(error));
      setApiError(apiErrorMessage(error, "Impossible d'enregistrer le paiement."));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title="Enregistrer un paiement"
      description={
        invoice
          ? `Facture ${invoice.number} · solde restant ${formatAmount(invoice.balanceDue)}`
          : undefined
      }
      confirmLabel="Enregistrer"
      isLoading={isSaving}
      error={apiError}
      onConfirm={handleConfirm}
      onCancel={onClose}
    >
      <div className="space-y-4">
        <Input
          label="Montant (FCFA)"
          type="number"
          min="1"
          step="1"
          inputMode="numeric"
          value={form.amount}
          error={errors.amount}
          onChange={(event) => update('amount', event.target.value)}
        />
        <Select
          label="Moyen de paiement"
          options={PAYMENT_METHOD_OPTIONS}
          value={form.method}
          error={errors.method}
          onChange={(event) => update('method', event.target.value)}
        />
        <Input
          label="Date du paiement (optionnel)"
          type="date"
          value={form.paid_at}
          error={errors.paid_at}
          onChange={(event) => update('paid_at', event.target.value)}
        />
        <Input
          label="Référence (optionnel)"
          value={form.reference}
          error={errors.reference}
          hint="Numéro de transaction, chèque ou reçu."
          onChange={(event) => update('reference', event.target.value)}
        />
        <Textarea
          label="Notes (optionnel)"
          rows={2}
          value={form.notes}
          error={errors.notes}
          onChange={(event) => update('notes', event.target.value)}
        />
      </div>
    </ConfirmDialog>
  );
}
