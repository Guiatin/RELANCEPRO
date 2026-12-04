import * as paymentsService from '../services/payments.js';
import { asyncHandler } from '../utils/asyncHandler.js';

function context(req) {
  return { user: req.user, ip: req.ip };
}

export const listPayments = asyncHandler(async (req, res) => {
  const { data, total } = await paymentsService.listPayments(req.query, context(req));

  res.json({
    data,
    meta: {
      page: req.query.page ?? 1,
      limit: req.query.limit ?? 20,
      total,
    },
  });
});

export const recordPayment = asyncHandler(async (req, res) => {
  const payment = await paymentsService.recordPayment(req.params.id, req.body, context(req));

  res.status(201).json({ data: payment });
});

export const voidPayment = asyncHandler(async (req, res) => {
  const payment = await paymentsService.voidPayment(req.params.id, req.body, context(req));

  res.status(200).json({ data: payment });
});
