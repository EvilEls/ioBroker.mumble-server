'use strict';

const dgram = require('node:dgram');
const { randomBytes } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { isIP } = require('node:net');

function ping(host, port, timeout = 2000) {
    const socket = dgram.createSocket(isIP(host) === 6 ? 'udp6' : 'udp4');
    const packet = Buffer.alloc(12);
    randomBytes(8).copy(packet, 4);
    return new Promise(resolve => {
        const timer = setTimeout(() => finish(null), timeout);
        const started = performance.now();
        let settled = false;
        function finish(value) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            socket.close();
            resolve(value);
        }
        socket.once('error', () => finish(null));
        socket.on('message', reply => {
            if (reply.length !== 24 || !packet.subarray(4).equals(reply.subarray(4, 12))) return;
            finish({
                pingMs: Math.round((performance.now() - started) * 10) / 10,
                usersOnline: reply.readUInt32BE(12),
                usersMax: reply.readUInt32BE(16),
                bandwidth: reply.readUInt32BE(20),
            });
        });
        socket.connect(port, host, () => {
            if (!settled) socket.send(packet, error => { if (error) finish(null); });
        });
    });
}

module.exports = { ping };
