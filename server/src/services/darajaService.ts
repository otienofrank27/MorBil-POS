import { timingSafeSecretMatch } from './security.ts';

interface DarajaConfig {
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  shortCode: string;
  passkey: string;
  callbackUrl: string;
  callbackToken: string;
  transactionType: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline';
}

interface ProviderResponse {
  [key: string]: unknown;
}

let cachedAccessToken: { value: string; expiresAt: number } | null = null;

export function getDarajaConfig(): DarajaConfig | null {
  if (process.env.MPESA_DARAJA_ENABLED !== 'true') return null;
  const consumerKey = process.env.MPESA_CONSUMER_KEY?.trim() ?? '';
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET?.trim() ?? '';
  const shortCode = process.env.MPESA_SHORT_CODE?.trim() ?? '';
  const passkey = process.env.MPESA_PASSKEY?.trim() ?? '';
  const callbackUrl = process.env.MPESA_STK_CALLBACK_URL?.trim() ?? '';
  const callbackToken = process.env.MPESA_CALLBACK_TOKEN?.trim() ?? '';
  const environment = process.env.MPESA_ENVIRONMENT?.trim() ?? 'sandbox';
  const transactionType =
    process.env.MPESA_TRANSACTION_TYPE === 'CustomerBuyGoodsOnline'
      ? 'CustomerBuyGoodsOnline'
      : 'CustomerPayBillOnline';
  if (
    !consumerKey ||
    !consumerSecret ||
    !shortCode ||
    !passkey ||
    !callbackToken ||
    !callbackUrl ||
    !['sandbox', 'production'].includes(environment)
  ) {
    return null;
  }
  try {
    const url = new URL(callbackUrl);
    if (url.protocol !== 'https:' || !url.searchParams.has('token')) return null;
    if (!timingSafeSecretMatch(url.searchParams.get('token') ?? '', callbackToken)) return null;
    if (environment === 'production' && url.hostname === 'sandbox.safaricom.co.ke') return null;
  } catch {
    return null;
  }
  return {
    baseUrl:
      environment === 'production'
        ? 'https://api.safaricom.co.ke'
        : 'https://sandbox.safaricom.co.ke',
    consumerKey,
    consumerSecret,
    shortCode,
    passkey,
    callbackUrl,
    callbackToken,
    transactionType,
  };
}

export function darajaReady(): boolean {
  return getDarajaConfig() !== null;
}

async function providerRequest(
  url: string,
  init: RequestInit
): Promise<ProviderResponse> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  let body: ProviderResponse;
  try {
    body = (await response.json()) as ProviderResponse;
  } catch {
    throw new Error('Safaricom Daraja returned an invalid response.');
  }
  if (!response.ok) {
    const providerCode = typeof body.errorCode === 'string' ? body.errorCode : '';
    throw new Error(
      providerCode
        ? `Safaricom Daraja request failed (${providerCode}).`
        : 'Safaricom Daraja request failed.'
    );
  }
  return body;
}

async function getAccessToken(config: DarajaConfig): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 30_000) {
    return cachedAccessToken.value;
  }
  const credentials = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString('base64');
  const response = await providerRequest(
    `${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${credentials}` } }
  );
  const token = typeof response.access_token === 'string' ? response.access_token : '';
  const expiresSeconds = Number(response.expires_in ?? 0);
  if (!token || !Number.isFinite(expiresSeconds) || expiresSeconds <= 0) {
    throw new Error('Safaricom Daraja did not return a usable access token.');
  }
  cachedAccessToken = { value: token, expiresAt: Date.now() + expiresSeconds * 1000 };
  return token;
}

function getTimestamp(): string {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function getPassword(config: DarajaConfig, timestamp: string): string {
  return Buffer.from(`${config.shortCode}${config.passkey}${timestamp}`).toString('base64');
}

export function normalizeKenyanPhone(phone: string): string | null {
  const digits = phone.replace(/[\s()+-]/g, '');
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  return null;
}

export async function initiateDarajaStkPush(input: {
  phoneNumber: string;
  amountMinor: number;
  accountReference: string;
  transactionDescription: string;
}): Promise<{
  merchantRequestId: string;
  checkoutRequestId: string;
  customerMessage: string;
}> {
  const config = getDarajaConfig();
  if (!config) throw new Error('Safaricom Daraja is disabled or not fully configured.');
  const phoneNumber = normalizeKenyanPhone(input.phoneNumber);
  if (!phoneNumber) throw new Error('Enter a valid Kenyan mobile number.');
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0 || input.amountMinor % 100 !== 0) {
    throw new Error('M-Pesa STK Push amount must be a positive whole number of Kenyan shillings.');
  }
  const timestamp = getTimestamp();
  const accessToken = await getAccessToken(config);
  const response = await providerRequest(`${config.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: config.shortCode,
      Password: getPassword(config, timestamp),
      Timestamp: timestamp,
      TransactionType: config.transactionType,
      Amount: input.amountMinor / 100,
      PartyA: phoneNumber,
      PartyB: config.shortCode,
      PhoneNumber: phoneNumber,
      CallBackURL: config.callbackUrl,
      AccountReference: input.accountReference.slice(0, 12),
      TransactionDesc: input.transactionDescription.slice(0, 13),
    }),
  });
  const merchantRequestId = typeof response.MerchantRequestID === 'string' ? response.MerchantRequestID : '';
  const checkoutRequestId = typeof response.CheckoutRequestID === 'string' ? response.CheckoutRequestID : '';
  const responseCode = typeof response.ResponseCode === 'string' ? response.ResponseCode : '';
  if (!merchantRequestId || !checkoutRequestId || responseCode !== '0') {
    throw new Error('Safaricom Daraja did not accept the STK Push request.');
  }
  return {
    merchantRequestId,
    checkoutRequestId,
    customerMessage: typeof response.CustomerMessage === 'string' ? response.CustomerMessage : 'STK Push sent.',
  };
}

export async function queryDarajaStkStatus(checkoutRequestId: string): Promise<{
  resultCode: string;
  resultDescription: string;
  receiptNumber: string;
  amountMinor: number | null;
  phoneNumber: string;
}> {
  const config = getDarajaConfig();
  if (!config) throw new Error('Safaricom Daraja is disabled or not fully configured.');
  const timestamp = getTimestamp();
  const accessToken = await getAccessToken(config);
  const response = await providerRequest(`${config.baseUrl}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: config.shortCode,
      Password: getPassword(config, timestamp),
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
  });
  return {
    resultCode: String(response.ResultCode ?? ''),
    resultDescription: String(response.ResultDesc ?? ''),
    receiptNumber: typeof response.MpesaReceiptNumber === 'string' ? response.MpesaReceiptNumber : '',
    amountMinor: Number.isFinite(Number(response.Amount))
      ? Math.round(Number(response.Amount) * 100)
      : null,
    phoneNumber: typeof response.PhoneNumber === 'string' ? response.PhoneNumber : '',
  };
}
