'use strict';

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const net = require('node:net');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const test = require('node:test');
const vm = require('node:vm');
const { ping } = require('../lib/ping');
const { summarize, sessionEvents } = require('../lib/snapshot');
const { moderationCommand } = require('../lib/moderation');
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

test('Ice reads with the read key and applies moderation with the separate write key', async t => {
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
    const user = new MumbleServer.User();
    Object.assign(user, { session: 4, userid: -1, name: 'Freya', deaf: true, suppress: true, comment: 'status' });
    const changes = [];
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
                const writes = method === 'setState' || method === 'kickUser';
                assert.equal(context.get('secret'), writes ? 'fixture-write' : 'fixture-read-only');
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
                        MumbleServer.UserMapHelper.write(response, new Map([[4, user]]));
                        break;
                    }
                    case 'getChannels': {
                        const channel = new MumbleServer.Channel();
                        channel.name = 'Lobby';
                        const destination = new MumbleServer.Channel();
                        Object.assign(destination, { id: 2, name: 'Games' });
                        MumbleServer.ChannelMapHelper.write(response, new Map([[0, channel], [2, destination]]));
                        break;
                    }
                    case 'getState':
                        assert.equal(request.readInt(), 4);
                        MumbleServer.User.write(response, user);
                        break;
                    case 'setState': {
                        const state = MumbleServer.User.read(request);
                        assert.equal(state.name, user.name);
                        assert.equal(state.deaf, true);
                        assert.equal(state.suppress, true);
                        assert.equal(state.comment, 'status');
                        changes.push({ channel: state.channel, mute: state.mute });
                        Object.assign(user, state);
                        break;
                    }
                    case 'kickUser':
                        assert.equal(request.readInt(), 4);
                        changes.push(request.readString());
                        break;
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
    const config = { host: '127.0.0.1', port: server.address().port, secret: 'fixture-read-only', serverId: 1 };
    const client = connectIce({ ...config, writeSecret: 'fixture-write' });
    try {
        const reading = await client.read();
        assert.equal(reading.version, '1.6.870');
        assert.equal(reading.uptimeSeconds, 3600);
        assert.equal(reading.users.get(4).name, 'Freya');
        assert.equal(reading.channels.get(0).name, 'Lobby');
        assert.deepEqual(requests.sort(), ['getChannels', 'getServer', 'getUptime', 'getUsers', 'getVersion', 'isRunning']);
        const target = { session: 4, userId: null, name: 'Freya' };
        assert.equal(await client.moderate({ ...target, action: 'kick', name: 'Old name' }), 'sessionChanged');
        assert.equal(await client.moderate({ ...target, action: 'move', channelId: 2, channelName: 'Old channel' }), 'channelChanged');
        assert.deepEqual(changes, []);
        assert.equal(await client.moderate({ ...target, action: 'move', channelId: 2, channelName: 'Games' }), 'success');
        assert.equal(await client.moderate({ ...target, action: 'mute', muted: true }), 'success');
        assert.equal(await client.moderate({ ...target, action: 'mute', muted: false }), 'success');
        assert.equal(await client.moderate({ ...target, action: 'kick' }), 'success');
        assert.equal(await client.moderate({ ...target, action: 'kick', language: 'de' }), 'success');
        assert.deepEqual(changes, [
            { channel: 2, mute: false }, { channel: 2, mute: true }, { channel: 2, mute: false },
            'Disconnected by a Mumble administrator.', 'Ein Mumble-Administrator hat deine Verbindung getrennt.',
        ]);
        const readOnly = connectIce(config);
        try {
            assert.equal(await readOnly.moderate({ ...target, action: 'kick' }), 'disabled');
        } finally {
            await readOnly.close();
        }
    } finally {
        await client.close();
    }
});

test('adapter states are read-only and moderation and secrets default safely', () => {
    assert.ok(metadata.instanceObjects.filter(object => object.type === 'state').every(object => !object.common.write));
    assert.deepEqual(metadata.protectedNative, ['iceSecret', 'iceWriteSecret']);
    assert.deepEqual(metadata.encryptedNative, ['iceSecret', 'iceWriteSecret']);
    assert.equal(metadata.native.moderationEnabled, false);
    assert.equal(metadata.native.iceWriteSecret, '');
    assert.equal(metadata.common.messagebox, true);
});

test('moderation validates the session, action and target without forwarding extra fields', () => {
    const target = { session: 4, userId: null, name: 'Freya' };
    assert.equal(moderationCommand({ ...target, action: 'reset' }), null);
    assert.equal(moderationCommand({ ...target, action: 'mute', muted: 'true' }), null);
    assert.equal(moderationCommand({ ...target, action: 'move', channelId: 0 }), null);
    assert.equal(moderationCommand({ ...target, action: 'kick', session: '4' }), null);
    assert.deepEqual(moderationCommand({ ...target, action: 'kick', reason: '<script>' }), { ...target, action: 'kick' });
    assert.deepEqual(moderationCommand({ ...target, action: 'kick', language: 'de' }), { ...target, action: 'kick', language: 'de' });
    assert.deepEqual(moderationCommand({ ...target, action: 'kick', language: 'fr' }), { ...target, action: 'kick' });
    assert.deepEqual(moderationCommand({ ...target, action: 'move', channelId: 0, channelName: 'Root' }),
        { ...target, action: 'move', channelId: 0, channelName: 'Root' });
});

test('all Admin configuration and state labels are available in English and German', () => {
    const config = require('../admin/jsonConfig.json');
    const english = require('../admin/i18n/en/translations.json');
    const german = require('../admin/i18n/de/translations.json');
    for (const field of Object.values(config.items)) {
        const label = field.label ?? field.text;
        assert.ok(english[label] && german[label], label);
    }
    for (const object of metadata.instanceObjects) {
        assert.ok(object.common.name.en && object.common.name.de, object._id);
    }
});

test('the dashboard starts in English and follows supported ioBroker Admin languages', () => {
    const source = readFileSync(require.resolve('../admin/dashboard.js'), 'utf8');
    class Element {
        dataset = {};
        value = '';
        children = [];
        get childElementCount() { return this.children.length; }
        addEventListener() {}
        append(...items) { this.children.push(...items); }
        replaceChildren(...items) { this.children = items; }
    }
    const elements = new Map();
    const document = {
        documentElement: new Element(),
        createElement: () => new Element(),
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, new Element());
            return elements.get(id);
        },
        querySelectorAll: () => [],
    };
    const events = {};
    let adminLanguage = 'de';
    const socket = {
        on(name, callback) { events[name] = callback; },
        emit(command, ...args) {
            if (command === 'authenticate') args[0](true, false);
            if (command === 'getObject') args[1](null, { common: { language: adminLanguage } });
            if (command === 'getStates') args[1](null, {});
        },
    };
    vm.runInNewContext(source, {
        document, URL, URLSearchParams, location: new URL('http://localhost/adapter/mumble-server/tab.html'),
        navigator: { language: 'de-DE' }, matchMedia: () => ({ matches: false }), io: { connect: () => socket },
    });
    assert.equal(document.documentElement.lang, 'en');
    assert.equal(elements.get('running').textContent, 'Unknown');
    events.connect();
    assert.equal(document.documentElement.lang, 'de');
    assert.equal(elements.get('running').textContent, 'Unbekannt');
    adminLanguage = 'fr';
    events.reconnect();
    assert.equal(document.documentElement.lang, 'en');
});

test('the adapter refuses disabled or overlapping moderation and refreshes after success', async () => {
    class MockAdapter {
        on() {}
        log = { info() {} };
        sendTo(from, command, response, callback) { callback(response); }
    }
    const load = Module._load;
    let adapter;
    try {
        Module._load = function (id, ...args) {
            return id === '@iobroker/adapter-core' ? { Adapter: MockAdapter } : load.call(this, id, ...args);
        };
        adapter = require('../main')();
    } finally {
        Module._load = load;
    }
    const command = { action: 'mute', session: 4, name: 'Freya', userId: null, muted: true };
    const request = message => new Promise(callback => void adapter.onMessage({
        command: 'moderate', from: 'system.adapter.admin.0', message, callback,
    }));
    let finish;
    let calls = 0;
    adapter.client = { moderate: action => {
        assert.deepEqual(action, command);
        calls++;
        return new Promise(resolve => { finish = resolve; });
    } };
    assert.equal((await request(command)).code, 'disabled');
    adapter.moderation = 'enabled';
    assert.equal((await request({ ...command, session: null })).code, 'invalid');
    adapter.polling = true;
    const first = request(command);
    assert.equal((await request(command)).code, 'busy');
    finish('success');
    assert.equal((await first).code, 'success');
    assert.equal(calls, 1);
    assert.equal(adapter.refreshRequested, true);
});
