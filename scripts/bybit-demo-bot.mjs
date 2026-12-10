import { createHmac, randomUUID } from 'node:crypto';
import { open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const demo = 'https://api-demo.bybit.com';
const telegram = 'https://api.telegram.org';
const market = { category: 'spot', symbol: 'BTCUSDT' };
const fastPeriod = 5;
const slowPeriod = 20;
const interval = 15;
const intervalMs = interval * 60_000;
const pollMs = 15_000;
const lookupTimeoutMs = 120_000;
const stateFile = 'bybit-demo-state.json';
const lockFile = stateFile + '.lock';
const terminal = new Set(['Filled', 'PartiallyFilledCanceled', 'Cancelled', 'Rejected', 'Deactivated']);
const definitelyRejected = new Set([10001, 10003, 10004, 10005, 170131, 170136, 170137, 170140, 170341]);

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('Set ' + name + ' in your local .env file.');
  return value;
}

function positiveDecimal(value) {
  return typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) &&
    Number.isFinite(Number(value)) && Number(value) > 0;
}

// Store BTC and BTC-denominated fees as exact decimals.
const scale = 10n ** 18n;
function units(value) {
  const match = /^(\d+)(?:\.(\d{1,18}))?$/.exec(value);
  if (!match) throw new Error('Invalid BTC quantity or fee in Bybit data.');
  return BigInt(match[1]) * scale + BigInt((match[2] ?? '').padEnd(18, '0'));
}

function decimal(value) {
  const fraction = (value % scale).toString().padStart(18, '0').replace(/0+$/, '');
  return (value / scale).toString() + (fraction ? '.' + fraction : '');
}

async function bybit(path, parameters, credentials, method = 'GET') {
  const url = new URL(path, demo);
  const payload = method === 'POST' ? JSON.stringify(parameters) : new URLSearchParams(parameters).toString();
  if (method === 'GET') url.search = payload;

  const headers = {};
  if (credentials) {
    const timestamp = Date.now().toString();
    const window = '5000';
    const signature = createHmac('sha256', credentials.secret)
      .update(timestamp + credentials.key + window + payload).digest('hex');
    Object.assign(headers, {
      'X-BAPI-API-KEY': credentials.key,
      'X-BAPI-TIMESTAMP': timestamp,
      'X-BAPI-RECV-WINDOW': window,
      'X-BAPI-SIGN': signature,
    });
  }
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  const response = await fetch(url, {
    method, headers, body: method === 'POST' ? payload : undefined,
    signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Bybit ' + path + ' returned HTTP ' + response.status);
  const data = await response.json().catch(() => null);
  if (!data || typeof data.retCode !== 'number') throw new Error('Bybit ' + path + ' returned an invalid API response.');
  if (data.retCode !== 0) {
    const error = new Error('Bybit ' + path + ' returned code ' + (data.retCode ?? 'unknown'));
    error.bybitCode = data.retCode;
    throw error;
  }
  return data;
}

async function telegramRequest(token, method, payload) {
  if (!/^\d+:[a-zA-Z0-9_-]+$/.test(token)) throw new Error('Invalid Telegram bot token format.');
  let response;
  try {
    response = await fetch(telegram + '/bot' + token + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(8000), redirect: 'error',
    });
  } catch {
    throw new Error('Telegram ' + method + ' could not reach the Bot API.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    throw new Error('Telegram ' + method + ' failed (' + (data?.error_code ?? response.status) + ').');
  }
  return data.result;
}

function sendAlert(config, text) {
  return telegramRequest(config.token, 'sendMessage', { chat_id: config.chatId, text });
}

async function loadState() {
  try {
    const state = JSON.parse(await readFile(stateFile, 'utf8'));
    if (state.version !== 1 || !Number.isSafeInteger(state.lastCandle) ||
      !Array.isArray(state.alerts) || typeof state.btc !== 'string') {
      throw new Error('Invalid demo state in ' + stateFile);
    }
    units(state.btc);
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { version: 1, btc: '0', lastCandle: 0, pending: null, alerts: [] };
  }
}

async function saveState(state) {
  const temporary = stateFile + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    await rename(temporary, stateFile);
  } finally {
    await unlink(temporary).catch(() => { });
  }
}

function average(closes, period, end) {
  return closes.slice(end - period, end).reduce((sum, close) => sum + close, 0) / period;
}

function getSignal(closes) {
  const end = closes.length;
  const previous = average(closes, fastPeriod, end - 1) - average(closes, slowPeriod, end - 1);
  const current = average(closes, fastPeriod, end) - average(closes, slowPeriod, end);
  if (previous <= 0 && current > 0) return 'Buy';
  if (previous >= 0 && current < 0) return 'Sell';
  return null;
}

async function getCandles() {
  const { result, time } = await bybit('/v5/market/kline', {
    ...market, interval: String(interval), limit: String(slowPeriod + 2),
  });
  if (!Number.isFinite(time) || time <= 0 || result?.symbol !== market.symbol || !Array.isArray(result.list)) {
    throw new Error('Invalid Bybit candle response.');
  }
  const currentStart = Math.floor(time / intervalMs) * intervalMs;
  const candles = result.list.map(([start, , , , close]) => ({ start: Number(start), close: Number(close) }))
    .filter(({ start }) => start < currentStart).slice(0, slowPeriod + 1).reverse();
  if (candles.length !== slowPeriod + 1 || candles.some(({ start, close }, index) =>
    start !== currentStart - (candles.length - index) * intervalMs || !Number.isFinite(close) || close <= 0)) {
    throw new Error('Waiting for a fresh series of completed Bybit candles.');
  }
  return candles;
}

async function getMarketRules(buyUsdt) {
  const { result } = await bybit('/v5/market/instruments-info', market);
  const instrument = result?.list?.find((item) => item.symbol === market.symbol && item.status === 'Trading');
  const { basePrecision, quotePrecision, minOrderAmt } = instrument?.lotSizeFilter ?? {};
  if (![basePrecision, quotePrecision, minOrderAmt].every(positiveDecimal)) {
    throw new Error('Could not load BTCUSDT spot quantity rules.');
  }
  if (units(buyUsdt) % units(quotePrecision) !== 0n || Number(buyUsdt) < Number(minOrderAmt)) {
    throw new Error('BYBIT_DEMO_ORDER_USDT must meet Bybit spot minimum and quote precision.');
  }
  return { baseStep: units(basePrecision), minAmount: Number(minOrderAmt) };
}

async function getOrder(credentials, orderLinkId) {
  const query = { ...market, orderLinkId };
  for (const path of ['/v5/order/realtime', '/v5/order/history']) {
    const { result } = await bybit(path, query, credentials);
    if (!Array.isArray(result?.list)) throw new Error('Invalid Bybit order lookup response.');
    const order = result.list.find((item) => item.orderLinkId === orderLinkId && item.symbol === market.symbol);
    if (order) return order;
  }
  return null;
}

async function finishOrder(state, order) {
  const { pending } = state;
  if (order.side !== pending.side || !order.orderId) throw new Error('Bybit returned an unexpected order.');
  const filled = units(order.cumExecQty || '0');
  if (order.orderStatus === 'Filled' && filled === 0n) throw new Error('Bybit fill details are pending.');
  const fees = order.cumFeeDetail;
  if (filled > 0n && (fees === null || typeof fees !== 'object' || Array.isArray(fees))) {
    throw new Error('Waiting for Bybit spot fill fees.');
  }
  const btcFee = units(fees?.BTC ?? '0');
  const position = units(state.btc);
  const remaining = (pending.side === 'Buy' ? position + filled : position - filled) - btcFee;
  if (remaining < 0n) throw new Error('Bybit fill exceeded this bot’s tracked BTC. Trading is paused.');

  const alert = [
    'Bybit DEMO • BTC/USDT • ' + pending.side.toUpperCase(),
    'Status: ' + order.orderStatus,
    'Executed: ' + decimal(filled) + ' BTC',
    ...(filled > 0n ? ['Average price: ' + order.avgPrice + ' USDT', 'Executed value: ' + order.cumExecValue + ' USDT'] : []),
    'Order ID: ' + order.orderId,
  ].join('\n');
  const next = { ...state, btc: decimal(remaining), pending: null, alerts: [...state.alerts, alert] };
  await saveState(next);
  return next;
}

async function reconcile(state, config) {
  const { pending } = state;
  if (!pending) return state;
  const order = await getOrder(config, pending.orderLinkId);
  if (order && terminal.has(order.orderStatus)) return finishOrder(state, order);
  if (Date.now() - pending.createdAt < lookupTimeoutMs || pending.warned) return state;

  const alert = 'Bybit DEMO • BTC/USDT\nOrder still unconfirmed. New orders are paused while the bot checks Bybit.\nClient order ID: ' + pending.orderLinkId;
  const next = { ...state, pending: { ...pending, warned: true }, alerts: [...state.alerts, alert] };
  await saveState(next);
  return next;
}

async function stageAndSubmit(state, candles, config, rules) {
  const candle = candles.at(-1);
  if (candle.start <= state.lastCandle) return state;
  const side = getSignal(candles.map(({ close }) => close));
  const balance = units(state.btc);
  const available = decimal(balance - balance % rules.baseStep);
  const positionTradable = Number(available) * candle.close >= rules.minAmount;
  const shouldTrade = (side === 'Buy' && !positionTradable) || (side === 'Sell' && positionTradable);
  let next = { ...state, lastCandle: candle.start };
  if (!shouldTrade) {
    await saveState(next);
    return next;
  }

  const orderLinkId = 'demo-btc-' + candle.start + '-' + side.toLowerCase();
  const pending = { orderLinkId, side, createdAt: Date.now(), warned: false };
  next = { ...next, pending };
  await saveState(next);
  try {
    const { result } = await bybit('/v5/order/create', {
      ...market, side, orderType: 'Market', isLeverage: 0,
      qty: side === 'Buy' ? config.buyUsdt : available,
      marketUnit: side === 'Buy' ? 'quoteCoin' : 'baseCoin',
      slippageToleranceType: 'Percent', slippageTolerance: '0.25', orderLinkId,
    }, config, 'POST');
    console.log('Bybit Demo accepted request ' + (result?.orderId ?? orderLinkId) + '. Waiting for final status.');
  } catch (error) {
    if (!definitelyRejected.has(error.bybitCode)) {
      console.error('Order submission could not be confirmed. Looking up ' + orderLinkId + ' before trading again.');
      return next;
    }
    const alert = 'Bybit DEMO • BTC/USDT • ' + side.toUpperCase() + '\nOrder rejected. Bybit code: ' +
      error.bybitCode + '\nClient order ID: ' + orderLinkId;
    next = { ...next, pending: null, alerts: [...next.alerts, alert] };
    await saveState(next);
  }
  return next;
}

async function sendPendingAlerts(state, config) {
  if (state.alerts.length === 0) return state;
  await sendAlert(config, state.alerts[0]);
  const next = { ...state, alerts: state.alerts.slice(1) };
  await saveState(next);
  return next;
}

function getConfig() {
  const buyUsdt = process.env.BYBIT_DEMO_ORDER_USDT?.trim() || '100';
  if (!positiveDecimal(buyUsdt)) throw new Error('BYBIT_DEMO_ORDER_USDT must be a positive decimal.');
  return {
    key: required('BYBIT_DEMO_API_KEY'), secret: required('BYBIT_DEMO_API_SECRET'),
    token: required('TELEGRAM_BOT_TOKEN'), chatId: required('TELEGRAM_CHAT_ID'), buyUsdt,
  };
}

async function run(config, rules) {
  let lock;
  try {
    lock = await open(lockFile, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Bot lock exists. Stop the other process first. If it crashed, confirm it is stopped before removing ' + lockFile + '.');
    throw error;
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  try {
    await lock.writeFile(String(process.pid) + '\n');
    let state = await loadState();
    console.log('Bybit DEMO BTC/USDT spot bot running. Press Ctrl+C to stop.');
    while (!controller.signal.aborted) {
      try {
        state = await reconcile(state, config);
        if (!state.pending && !controller.signal.aborted) {
          const candles = await getCandles();
          if (!controller.signal.aborted) state = await stageAndSubmit(state, candles, config, rules);
        }
      } catch (error) {
        // Reload the durable intent after any interruption between a write and response.
        state = await loadState();
        console.error(error.message);
      }
      try {
        state = await sendPendingAlerts(state, config);
      } catch (error) {
        console.error('Will retry the Telegram alert. ' + error.message);
      }
      await sleep(pollMs, undefined, { signal: controller.signal }).catch((error) => {
        if (error.name !== 'AbortError') throw error;
      });
    }
  } finally {
    await lock.close();
    await unlink(lockFile);
  }
}

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || !['--run', '--check', '--telegram-chat-id'].includes(mode)) {
    console.log('Usage: node --env-file=.env bybit-demo-bot.mjs --telegram-chat-id | --check | --run');
    process.exitCode = extra.length || mode ? 1 : 0;
    return;
  }
  if (mode === '--telegram-chat-id') {
    const updates = await telegramRequest(required('TELEGRAM_BOT_TOKEN'), 'getUpdates', { allowed_updates: ['message'] });
    const ids = new Set(updates.flatMap(({ message }) => message?.chat?.type === 'private' ? [message.chat.id] : []));
    if (ids.size === 0) throw new Error('Open your Telegram bot, tap Start, and try again.');
    for (const id of ids) console.log('TELEGRAM_CHAT_ID=' + id);
    return;
  }

  const config = getConfig();
  await bybit('/v5/account/wallet-balance', { accountType: 'UNIFIED' }, config);
  const rules = await getMarketRules(config.buyUsdt);
  if (mode === '--check') {
    await sendAlert(config, 'Bybit DEMO bot check passed. Demo credentials and Telegram delivery are working.');
    console.log('Bybit Demo and Telegram check passed.');
    return;
  }
  await run(config, rules);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
