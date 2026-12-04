import { z } from 'zod';
import {
  EMPTY_QUOTE_ITEM,
  EXEMPTION_CODE_LABELS,
  EXEMPTION_CODE_OPTIONS,
  previewLine,
  quoteItemSchema,
} from '../quotes/schemas.js';

export const INVOICE_STATUS_OPTIONS = [
  { value: '', label: 'Tous les statuts' },
  { value: 'draft', label: 'Brouillon' },
  { value: 'issued', label: 'Émise' },
  { value: 'cancelled', label: 'Annulée' },
];

export const INVOICE_STATUS_LABELS = {
  draft: 'Brouillon',
  issued: 'Émise',
  cancelled: 'Annulée',
};

export const INVOICE_STATUS_VARIANTS = {
  draft: 'neutral',
  issued: 'info',
  cancelled: 'danger',
};

export const EMPTY_INVOICE_ITEM = EMPTY_QUOTE_ITEM;
export const invoiceItemSchema = quoteItemSchema;
export { EXEMPTION_CODE_LABELS, EXEMPTION_CODE_OPTIONS, previewLine };

export const invoiceFormSchema = z.object({
  client_id: z.string().min(1, 'Sélectionnez un client.'),
  client_reference: z
    .string()
    .trim()
    .max(100, 'La référence client ne doit pas dépasser 100 caractères.'),
  due_date: z
    .string()
    .refine(
      (value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value),
      'La date doit être au format AAAA-MM-JJ.',
    ),
  notes: z.string().max(5000, 'Les notes ne doivent pas dépasser 5000 caractères.'),
  terms: z.string().max(5000, 'Les conditions ne doivent pas dépasser 5000 caractères.'),
  items: z.array(invoiceItemSchema),
});

export function toInvoicePayload(form) {
  return {
    client_id: form.client_id,
    client_reference: form.client_reference.trim() || null,
    due_date: form.due_date || null,
    notes: form.notes.trim() || null,
    terms: form.terms.trim() || null,
    items: form.items.map((item) => {
      const rate = Number(item.tax_rate);

      return {
        product_id: item.product_id || null,
        description: item.description.trim(),
        quantity: item.quantity.trim(),
        unit: item.unit.trim() || null,
        unit_price: Number(item.unit_price.trim() || '0'),
        discount_rate: item.discount_rate.trim() || '0',
        tax_rate: item.tax_rate.trim(),
        tax_exemption_code: rate === 0 ? item.tax_exemption_code || null : null,
        tax_exemption_reason:
          rate === 0 && item.tax_exemption_code === 'other'
            ? item.tax_exemption_reason.trim() || null
            : null,
      };
    }),
  };
}

export function isInvoiceOverdue(invoice) {
  if (invoice?.status !== 'issued' || !invoice.dueDate) return false;

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Ouagadougou',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  return invoice.dueDate < today;
}
