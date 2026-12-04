import { Router } from 'express';
import * as invoicesController from '../controllers/invoices.js';
import * as paymentsController from '../controllers/payments.js';
import { requireActiveUser, requireAuth } from '../middlewares/auth.js';
import { csrfProtect } from '../middlewares/csrf.js';
import { validate, validateParams, validateQuery } from '../middlewares/validate.js';
import {
  cancelInvoiceSchema,
  createInvoiceSchema,
  invoiceIdParamSchema,
  listInvoicesQuerySchema,
  updateInvoiceSchema,
} from '../validators/invoices.js';
import { createPaymentSchema } from '../validators/payments.js';

const router = Router();

router.use(requireAuth, requireActiveUser);

router.get('/', validateQuery(listInvoicesQuerySchema), invoicesController.listInvoices);
router.post('/', csrfProtect, validate(createInvoiceSchema), invoicesController.createInvoice);
router.get('/:id/pdf', validateParams(invoiceIdParamSchema), invoicesController.getInvoicePdf);
router.get('/:id', validateParams(invoiceIdParamSchema), invoicesController.getInvoice);
router.patch(
  '/:id',
  csrfProtect,
  validateParams(invoiceIdParamSchema),
  validate(updateInvoiceSchema),
  invoicesController.updateInvoice,
);
router.delete(
  '/:id',
  csrfProtect,
  validateParams(invoiceIdParamSchema),
  invoicesController.deleteInvoice,
);
router.post(
  '/:id/issue',
  csrfProtect,
  validateParams(invoiceIdParamSchema),
  invoicesController.issueInvoice,
);
router.post(
  '/:id/cancel',
  csrfProtect,
  validateParams(invoiceIdParamSchema),
  validate(cancelInvoiceSchema),
  invoicesController.cancelInvoice,
);
router.post(
  '/:id/payments',
  csrfProtect,
  validateParams(invoiceIdParamSchema),
  validate(createPaymentSchema),
  paymentsController.recordPayment,
);

export default router;
