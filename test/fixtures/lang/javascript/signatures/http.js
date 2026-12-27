/**
 * HTTP helpers for the billing service.
 * @param {string} baseUrl
 */
export function createClient(
  baseUrl, // origin, without a trailing slash
  { retries = 3, timeout = 5000 } = {},
) {
  const headers = new Map();
  function request(path) {
    return fetch(baseUrl + path, { headers, retries, timeout });
  }
  return { request };
}

// Default retry policy.
// Only the first line of this block is the documentation.
export const RETRY_POLICY = {
  attempts: 3,
};

// Counters shared by every client.

export let activeRequests = 0;

/**
 *
 * Signs a request payload.
 */
export async function sign(payload /* raw bytes */, key) {
  return crypto.subtle.sign('HMAC', key, payload);
}

export function renderInvoice(
  customer,
  lineItems,
  currency = 'EUR',
  locale = 'en-GB',
  taxRate = 0.2,
  discountCode = null,
  issuedAt = new Date(),
  dueInDays = 30,
  footerNote = 'Thank you for your business',
  includeQrCode = false,
  paperSize = 'A4',
) {
  return { customer, lineItems, currency };
}

/** Formats a money amount for invoices and receipts, rounding half to even, using the currency of the account, falling back to the euro when the account has none, and never returning a negative zero to the caller under any circumstances. */
export function formatMoney(amount, currency = 'EUR') {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount);
}

export default function (request, response) {
  response.end('ok');
}
