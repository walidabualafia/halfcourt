import { analyzeTrade, discoverTrades } from './trades.js';

self.onmessage = ({ data: { league, offer, now } }) => {
  self.postMessage(offer ? analyzeTrade(league, offer, now) : discoverTrades(league, now));
};
