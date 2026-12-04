import { api } from '../../lib/http.js';

export async function listPayments(params = {}) {
  const response = await api.get('/payments', { params });

  return response.data;
}

export async function createPayment(invoiceId, payload) {
  const response = await api.post(`/invoices/${invoiceId}/payments`, payload);

  return response.data.data;
}

export async function voidPayment(paymentId, reason) {
  const response = await api.post(`/payments/${paymentId}/void`, { reason });

  return response.data.data;
}
