import { Router } from 'express';
import * as paymentsController from '../controllers/payments.js';
import { requireActiveUser, requireAuth } from '../middlewares/auth.js';
import { csrfProtect } from '../middlewares/csrf.js';
import { validate, validateParams, validateQuery } from '../middlewares/validate.js';
import {
  listPaymentsQuerySchema,
  paymentIdParamSchema,
  voidPaymentSchema,
} from '../validators/payments.js';

const router = Router();

router.use(requireAuth, requireActiveUser);

router.get('/', validateQuery(listPaymentsQuerySchema), paymentsController.listPayments);
router.post(
  '/:id/void',
  csrfProtect,
  validateParams(paymentIdParamSchema),
  validate(voidPaymentSchema),
  paymentsController.voidPayment,
);

export default router;
