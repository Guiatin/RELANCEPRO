import { z } from 'zod';
import { validationError } from '../utils/errors.js';

const BIGINT_UNSIGNED_MAX = '18446744073709551615';
const MAX_AMOUNT = 999999999999;

export const PAYMENT_METHODS = [
  'cash',
  'mobile_money',
  'bank_transfer',
  'cheque',
  'card',
  'other',
];
export const PAYMENT_STATUSES = ['recorded', 'voided'];

function isPositiveBigIntString(value) {
  if (!/^[1-9]\d*$/.test(value)) return false;

  return value.length < 20 || (value.length === 20 && value <= BIGINT_UNSIGNED_MAX);
}

const idSchema = z.string().refine(isPositiveBigIntString, 'Identifiant invalide.');

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La date doit être au format AAAA-MM-JJ.')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Date invalide.');

const optionalText = (max, message) => z.string().trim().max(max, message).nullable().optional();

export const createPaymentSchema = z
  .object({
    amount: z
      .number({ message: 'Le montant doit être un nombre entier.' })
      .int('Le montant doit être un entier.')
      .positive('Le montant doit être supérieur à zéro.')
      .max(MAX_AMOUNT, 'Le montant ne doit pas dépasser 999 999 999 999.'),
    method: z.enum(PAYMENT_METHODS, { message: 'Moyen de paiement invalide.' }),
    reference: optionalText(100, 'La référence ne doit pas dépasser 100 caractères.'),
    paid_at: dateSchema.nullable().optional(),
    notes: optionalText(5000, 'Les notes ne doivent pas dépasser 5000 caractères.'),
  })
  .strict();

export const voidPaymentSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1, "Le motif d'annulation est requis.")
      .max(255, "Le motif d'annulation ne doit pas dépasser 255 caractères."),
  })
  .strict();

export const listPaymentsQuerySchema = z
  .object({
    invoice_id: idSchema.optional(),
    method: z.enum(PAYMENT_METHODS, { message: 'Moyen de paiement invalide.' }).optional(),
    status: z.enum(PAYMENT_STATUSES, { message: 'Statut de paiement invalide.' }).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    page: z.coerce.number().int('Page invalide.').min(1, 'Page invalide.').optional(),
    limit: z.coerce
      .number()
      .int('Limite invalide.')
      .min(1, 'Limite invalide.')
      .max(100, 'La limite maximale est 100.')
      .optional(),
  })
  .strict();

export const paymentIdParamSchema = z
  .object({
    id: z.string().refine(isPositiveBigIntString, 'Identifiant invalide.'),
  })
  .strict();

function toValidationDetails(error) {
  return error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys' && Array.isArray(issue.keys)) {
      return issue.keys.map((key) => ({ field: key, message: 'Champ non autorisé.' }));
    }

    return [{ field: issue.path.join('.'), message: issue.message }];
  });
}

export function parseCreatePayment(data) {
  const result = createPaymentSchema.safeParse(data);

  if (!result.success) throw validationError(toValidationDetails(result.error));

  return result.data;
}

export function parseVoidPayment(data) {
  const result = voidPaymentSchema.safeParse(data);

  if (!result.success) throw validationError(toValidationDetails(result.error));

  return result.data;
}
