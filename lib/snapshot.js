'use strict';

const difference = (left, right) => left - right;

function summarize({ users, channels }) {
    const sessions = [...users.values()].sort((a, b) => difference(a.session, b.session)).map(user => ({
        session: user.session, userId: user.userid < 0 ? null : user.userid, name: user.name, channelId: user.channel,
        onlineSeconds: user.onlinesecs, idleSeconds: user.idlesecs, client: user.release,
        tcpPingMs: user.tcpPing, udpPingMs: user.tcponly ? null : user.udpPing, tcpOnly: user.tcponly,
        muted: user.mute || user.selfMute, deafened: user.deaf || user.selfDeaf, serverMuted: user.mute,
    }));
    const counts = new Map();
    for (const { channelId } of sessions) counts.set(channelId, (counts.get(channelId) ?? 0) + 1);
    const rooms = [...channels.values()].sort((a, b) => (a.position - b.position) || a.name.localeCompare(b.name) || a.id - b.id)
        .map(channel => ({
            id: channel.id, parentId: channel.parent, name: channel.name, temporary: channel.temporary,
            usersOnline: counts.get(channel.id) ?? 0, linkedChannelIds: [...(channel.links ?? [])].sort(difference),
        }));
    return { sessions, channels: rooms };
}

function sessionEvents(previous, current, timestamp) {
    const before = new Map(previous.sessions.map(user => [user.session, user]));
    const after = new Map(current.sessions.map(user => [user.session, user]));
    const oldRooms = new Map(previous.channels.map(channel => [channel.id, channel.name]));
    const rooms = new Map(current.channels.map(channel => [channel.id, channel.name]));
    const events = [];
    for (const user of previous.sessions) {
        if (after.has(user.session)) continue;
        events.push({
            type: 'user.left', timestamp, session: user.session, user: user.name,
            channelId: user.channelId, channel: oldRooms.get(user.channelId) ?? '',
        });
    }
    for (const user of current.sessions) {
        const old = before.get(user.session);
        if (old?.channelId === user.channelId) continue;
        const event = {
            type: old ? 'user.moved' : 'user.joined', timestamp, session: user.session,
            user: user.name, channelId: user.channelId, channel: rooms.get(user.channelId) ?? '',
        };
        if (old) {
            event.previousChannelId = old.channelId;
            event.previousChannel = oldRooms.get(old.channelId) ?? '';
        }
        events.push(event);
    }
    return events;
}

module.exports = { summarize, sessionEvents };
