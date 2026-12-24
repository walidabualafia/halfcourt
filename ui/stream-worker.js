import { streamPlan } from './stream.js';

self.onmessage = ({ data }) => {
  self.postMessage(streamPlan(data.league, data.options));
};
