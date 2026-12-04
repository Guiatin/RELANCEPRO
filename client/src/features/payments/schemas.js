import { z } from 'zod';

const MAX_AMOUNT = 999999999999;

export const PAYMENT_METHOD_OPTIONS = [
  { value: 'cash', label: 'Espèces' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'bank_transfer', label: 'Virement bancaire' },
  { value: 'cheque', label: 'Chèque' },
  { value: 'card', label: 'Carte' },
  { value: 'other', label: 'Autre' },
];

export const PAYMENT_METHOD_LABELS = Object.fromEntries(
  PAYMENT_METHOD_OPTIONS.map((option) => [option.value, option.label]),
);

export const PAYMENT_FILTER_OPTIONS = [
  { value: '', label: 'Tous les moyens' },
  ...PAYMENT_METHOD_OPTIONS,
];

export const PAYMENT_STATUS_LABELS = {
  recorded: 'Enregistré',
  voided: 'Annulé',
};

export const PAYMENT_STATUS_VARIANTS = {
  recorded: 'success',
  voided: 'danger',
};

export const INVOICE_PAYMENT_STATUS_LABELS = {
  draft: 'Brouillon',
  cancelled: 'Annulée',
  pending: 'En attente',
  partial: 'Partiellement payée',
  paid: 'Payée',
  overdue: 'En retard',
};

export const INVOICE_PAYMENT_STATUS_VARIANTS = {
  draft: 'neutral',
  cancelled: 'danger',
  pending: 'neutral',
  partial: 'info',
  paid: 'success',
  overdue: 'danger',
};

export const INVOICE_PAYMENT_STATUS_FILTER_OPTIONS = [
  { value: '', label: 'Tous les états de paiement' },
  { value: 'pending', label: 'En attente' },
  { value: 'partial', label: 'Partiellement payée' },
  { value: 'paid', label: 'Payée' },
  { value: 'overdue', label: 'En retard' },
];

export const EMPTY_PAYMENT_FORM = {
  amount: '',
  method: 'cash',
  paid_at: '',
  reference: '',
  notes: '',
};

const amountSchema = z
  .string()
  .trim()
  .min(1, 'Le montant est requis.')
  .regex(/^\d+$/, 'Le montant doit être un entier positif.')
  .refine((value) => Number(value) > 0, 'Le montant doit être supérieur à zéro.')
  .refine(
    (value) => Number(value) <= MAX_AMOUNT,
    'Le montant ne doit pas dépasser 999 999 999 999.',
  );

export const paymentFormSchema = z.object({
  amount: amountSchema,
  method: z.enum(PAYMENT_METHOD_OPTIONS.map((option) => option.value), {
    message: 'Moyen de paiement invalide.',
  }),
  paid_at: z
    .string()
    .refine(
      (value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value),
      'La date doit être au format AAAA-MM-JJ.',
    ),
  reference: z
    .string()
    .trim()
    .max(100, 'La référence ne doit pas dépasser 100 caractères.'),
  notes: z.string().max(5000, 'Les notes ne doivent pas dépasser 5000 caractères.'),
});

export const voidPaymentFormSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, "Le motif d'annulation est requis.")
    .max(255, "Le motif ne doit pas dépasser 255 caractères."),
});

export function toPaymentPayload(form) {
  return {
    amount: Number(form.amount),
    method: form.method,
    paid_at: form.paid_at || null,
    reference: form.reference.trim() || null,
    notes: form.notes.trim() || null,
  };
}
