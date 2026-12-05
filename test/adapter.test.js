'use strict';

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const net = require('node:net');
const { once } = require('node:events');
const test = require('node:test');
const { ping } = require('../lib/ping');
const { summarize, sessionEvents } = require('../lib/snapshot');
const metadata = require('../io-package.json');

test('the snapshot maps sessions to channels and excludes private fields', () => {
    const snapshot = summarize({
        users: new Map([[7, {
            session: 7, userid: -1, name: 'Freya', channel: 3, tcponly: true, udpPing: 52,
            selfMute: true, address: [1, 2, 3, 4], comment: 'private', identity: 'private',
        }]]),
        channels: new Map([[3, { id: 3, name: 'Games', parent: 0, links: [9, 2] }], [0, { id: 0, name: 'Lobby', parent: -1 }]]),
    });
    const user = snapshot.sessions[0];
    assert.equal(user.name, 'Freya');
    assert.equal(user.userId, null);
    assert.equal(user.udpPingMs, null);
    assert.equal(user.muted, true);
    for (const key of ['address', 'comment', 'identity', 'context']) assert.ok(!Object.hasOwn(user, key));
    const channel = snapshot.channels.find(room => room.id === 3);
    assert.equal(channel.usersOnline, 1);
    assert.deepEqual(channel.linkedChannelIds, [2, 9]);
});

test('session events preserve channel names and avoid reporting unchanged sessions', () => {
    const channels = [{ id: 0, name: 'Lobby' }, { id: 3, name: 'Games' }];
    const previous = { channels, sessions: [{ session: 1, name: 'Freya', channelId: 0 }, { session: 2, name: 'Odin', channelId: 3 }] };
    const current = { channels, sessions: [{ session: 1, name: 'Freya', channelId: 3 }, { session: 3, name: 'Thor', channelId: 0 }] };
    const events = sessionEvents(previous, current, 'now');
    assert.deepEqual(events.map(event => [event.type, event.user, event.channel]), [
        ['user.left', 'Odin', 'Games'], ['user.moved', 'Freya', 'Games'], ['user.joined', 'Thor', 'Lobby'],
    ]);
    assert.equal(events[1].previousChannel, 'Lobby');
    assert.deepEqual(sessionEvents(current, current, 'now'), []);
});

test('UDP probe accepts only a matching Mumble response', async t => {
    const socket = dgram.createSocket('udp4');
    socket.bind(0, '127.0.0.1');
    await once(socket, 'listening');
    t.after(() => socket.close());
    socket.on('message', (request, source) => {
        assert.equal(request.length, 12);
        const reply = Buffer.alloc(24);
        reply.writeUInt32BE(9, 12);
        reply.writeUInt32BE(20, 16);
        reply.writeUInt32BE(72000, 20);
        socket.send(Buffer.from(reply), source.port, source.address);
        request.copy(reply, 4, 4);
        reply.writeUInt32BE(3, 12);
        socket.send(reply, source.port, source.address);
    });
    const value = await ping('127.0.0.1', socket.address().port);
    assert.equal(value.usersOnline, 3);
    assert.equal(value.usersMax, 20);
    assert.equal(value.bandwidth, 72000);
    assert.ok(value.pingMs >= 0);
});

test('the generated Ice binding reads authenticated 1.0 requests over TCP', async t => {
    const { Ice } = await import('@zeroc/ice');
    const { MumbleServer } = await import('../lib/slice/MumbleRead.js');
    const { connectIce } = await import('../lib/ice.mjs');
    const communicator = Ice.initialize();
    t.after(() => communicator.destroy());
    const header = (type, size) => {
        const value = Buffer.from([73, 99, 101, 80, 1, 0, 1, 0, type, 0, 0, 0, 0, 0]);
        value.writeInt32LE(size, 10);
        return value;
    };
    const requests = [];
    const connections = new Set();
    const server = net.createServer(socket => {
        connections.add(socket);
        socket.on('close', () => connections.delete(socket));
        socket.write(header(3, 14));
        let remaining = Buffer.alloc(0);
        socket.on('data', data => {
            remaining = Buffer.concat([remaining, data]);
            while (remaining.length >= 14 && remaining.length >= remaining.readInt32LE(10)) {
                const requestSize = remaining.readInt32LE(10);
                const frame = remaining.subarray(0, requestSize);
                remaining = remaining.subarray(requestSize);
                if (frame[8] === 4) {
                    socket.end();
                    return;
                }
                if (frame[8] !== 0) continue;
                const request = new Ice.InputStream(communicator, new Uint8Array(frame.subarray(14)));
                const id = request.readInt();
                const identity = request.readString();
                request.readString(); // Identity category
                assert.equal(request.readSize(), 0); // Facet path
                const method = request.readString();
                requests.push(method);
                request.readByte(); // Operation mode
                const context = new Map();
                for (let count = request.readSize(); count > 0; count--) context.set(request.readString(), request.readString());
                assert.equal(context.get('secret'), 'fixture-read-only');
                request.startEncapsulation();
                const response = new Ice.OutputStream(communicator);
                response.writeInt(id);
                response.writeByte(0); // ReplyStatus.Ok
                response.startEncapsulation(Ice.Encoding_1_0);
                switch (method) {
                    case 'getServer':
                        assert.equal(identity, 'Meta');
                        assert.equal(request.readInt(), 1);
                        response.writeProxy(communicator.stringToProxy('1:tcp -h 192.0.2.1 -p 6502'));
                        break;
                    case 'getVersion':
                        for (const value of [1, 6, 870]) response.writeInt(value);
                        response.writeString('1.6.870');
                        break;
                    case 'isRunning': response.writeBool(true); break;
                    case 'getUptime': response.writeInt(3600); break;
                    case 'getUsers': {
                        const user = new MumbleServer.User();
                        user.name = 'Freya';
                        user.session = 4;
                        MumbleServer.UserMapHelper.write(response, new Map([[4, user]]));
                        break;
                    }
                    case 'getChannels': {
                        const channel = new MumbleServer.Channel();
                        channel.name = 'Lobby';
                        MumbleServer.ChannelMapHelper.write(response, new Map([[0, channel]]));
                        break;
                    }
                    default: assert.fail(method);
                }
                response.endEncapsulation();
                const data = Buffer.from(response.finished());
                socket.write(Buffer.concat([header(2, 14 + data.length), data]));
            }
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        for (const socket of connections) socket.destroy();
        server.close();
    });
    const client = connectIce({ host: '127.0.0.1', port: server.address().port, secret: 'fixture-read-only', serverId: 1 });
    try {
        const reading = await client.read();
        assert.equal(reading.version, '1.6.870');
        assert.equal(reading.uptimeSeconds, 3600);
        assert.equal(reading.users.get(4).name, 'Freya');
        assert.equal(reading.channels.get(0).name, 'Lobby');
        assert.deepEqual(requests.sort(), ['getChannels', 'getServer', 'getUptime', 'getUsers', 'getVersion', 'isRunning']);
    } finally {
        await client.close();
    }
});

test('adapter states are read-only and the Ice secret is protected and encrypted', () => {
    assert.ok(metadata.instanceObjects.filter(object => object.type === 'state').every(object => !object.common.write));
    assert.deepEqual(metadata.protectedNative, ['iceSecret']);
    assert.deepEqual(metadata.encryptedNative, ['iceSecret']);
});
