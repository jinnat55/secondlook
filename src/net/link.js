// Caller phone -> volunteer dashboard, peer to peer (WebRTC). No photo is stored on any server.
import { Peer } from 'peerjs';

import { validLivePayload } from './payload.js';

function options() {
  const custom = new URLSearchParams(location.search).get('broker'); // self-hosted broker, e.g. localhost:9000
  if (!custom) return {};
  const [host, port] = custom.split(':');
  return { host, port: Number(port), path: '/', secure: false, config: { iceServers: [] } };
}

/** Dashboard side. resolve -> { peerId, close }. onLive(payload) is called for valid payloads only. */
export function hostLink(token, onLive, onStatus) {
  return new Promise((resolve, reject) => {
    const peer = new Peer(options());
    const timer = setTimeout(() => { peer.destroy(); reject(new Error('timeout')); }, 12000);
    peer.on('open', (peerId) => { clearTimeout(timer); resolve({ peerId, close: () => peer.destroy() }); });
    peer.on('error', (e) => { clearTimeout(timer); onStatus?.('error'); reject(e); });
    peer.on('connection', (conn) => {
      onStatus?.('connected');
      conn.on('data', (data) => {
        if (!validLivePayload(data, token)) return;
        onLive(data);
        conn.send({ type: 'ack' });
      });
    });
  });
}

export function sendLive(peerId, payload) {
  return new Promise((resolve, reject) => {
    const peer = new Peer(options());
    const fail = (e) => { clearTimeout(timer); peer.destroy(); reject(e); };
    const timer = setTimeout(() => fail(new Error('timeout')), 20000);
    peer.on('error', fail);
    peer.on('open', () => {
      const conn = peer.connect(peerId, { reliable: true });
      conn.on('open', () => conn.send(payload));
      conn.on('error', fail);
      conn.on('data', (d) => { if (d?.type === 'ack') { clearTimeout(timer); setTimeout(() => peer.destroy(), 500); resolve(); } });
    });
  });
}
