import * as invoicesService from '../services/invoices.js';
import { asyncHandler } from '../utils/asyncHandler.js';

function context(req) {
  return { user: req.user, ip: req.ip };
}

export const listInvoices = asyncHandler(async (req, res) => {
  const { data, total } = await invoicesService.listInvoices(req.query, context(req));

  res.json({
    data,
    meta: {
      page: req.query.page ?? 1,
      limit: req.query.limit ?? 20,
      total,
    },
  });
});

export const getInvoice = asyncHandler(async (req, res) => {
  const invoice = await invoicesService.getInvoice(req.params.id, context(req));

  res.json({ data: invoice });
});

export const createInvoice = asyncHandler(async (req, res) => {
  const invoice = await invoicesService.createInvoice(req.body, context(req));

  res.status(201).json({ data: invoice });
});

export const updateInvoice = asyncHandler(async (req, res) => {
  const invoice = await invoicesService.updateInvoice(req.params.id, req.body, context(req));

  res.status(200).json({ data: invoice });
});

export const deleteInvoice = asyncHandler(async (req, res) => {
  await invoicesService.deleteInvoice(req.params.id, context(req));

  res.status(204).end();
});

export const issueInvoice = asyncHandler(async (req, res) => {
  const invoice = await invoicesService.issueInvoice(req.params.id, context(req));

  res.status(200).json({ data: invoice });
});

export const cancelInvoice = asyncHandler(async (req, res) => {
  const invoice = await invoicesService.cancelInvoice(req.params.id, req.body, context(req));

  res.status(200).json({ data: invoice });
});

export const getInvoicePdf = asyncHandler(async (req, res) => {
  const { invoice, doc } = await invoicesService.getInvoicePdf(req.params.id, context(req));
  const filename = `${invoice.number ?? 'facture-brouillon'}.pdf`;

  doc.on('error', () => res.destroy());
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

  doc.pipe(res);
  doc.end();
});
