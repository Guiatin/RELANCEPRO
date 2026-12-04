import { useState } from 'react';
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx';
import Textarea from '../../components/ui/Textarea.jsx';
import { apiErrorMessage, apiFieldErrors, zodFieldErrors } from '../../lib/errors.js';
import { formatAmount } from '../../lib/format.js';
import { voidPayment } from './api.js';
import { voidPaymentFormSchema } from './schemas.js';

export default function VoidPaymentDialog({ open, payment, onClose, onVoided }) {
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  async function handleConfirm() {
    const parsed = voidPaymentFormSchema.safeParse({ reason });

    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }

    setIsSaving(true);
    setErrors({});
    setApiError('');

    try {
      const updated = await voidPayment(payment.id, parsed.data.reason);
      onVoided?.(updated);
    } catch (error) {
      setErrors(apiFieldErrors(error));
      setApiError(apiErrorMessage(error, "Impossible d'annuler le paiement."));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title="Annuler le paiement"
      description={
        payment
          ? `${formatAmount(payment.amount)} · ${payment.invoiceNumber ?? 'Facture'}`
          : undefined
      }
      confirmLabel="Annuler le paiement"
      isLoading={isSaving}
      error={apiError}
      onConfirm={handleConfirm}
      onCancel={onClose}
    >
      <Textarea
        label="Motif de l’annulation"
        rows={3}
        value={reason}
        error={errors.reason}
        onChange={(event) => setReason(event.target.value)}
      />
    </ConfirmDialog>
  );
}
