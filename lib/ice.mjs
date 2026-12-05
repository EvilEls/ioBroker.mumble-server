import { Ice } from '@zeroc/ice';
import { MumbleServer } from './slice/MumbleRead.js';

export function connectIce({ host, port, secret, writeSecret, serverId }) {
    if (!/^[\w.:-]+$/.test(host)) throw new Error('Invalid Ice host');
    const communicator = Ice.initialize();
    const prepare = (proxy, key = secret) => proxy.ice_encodingVersion(Ice.Encoding_1_0)
        .ice_invocationTimeout(3500).ice_context(new Map(key ? [['secret', key]] : []));
    const meta = MumbleServer.MetaPrx.uncheckedCast(
        prepare(communicator.stringToProxy(`Meta:tcp -h "${host}" -p ${port}`)),
    );
    async function serverProxy() {
        const server = await meta.getServer(serverId);
        if (!server) throw new Error(`Mumble server ID ${serverId} was not found`);
        // Mumble may advertise its container address, which is unreachable through a tunnel.
        return prepare(server.ice_endpoints(meta.ice_getEndpoints()));
    }

    return {
        async read() {
            const [proxy, [major, minor, patch, release]] = await Promise.all([
                serverProxy(), meta.getVersion(),
            ]);
            const running = await proxy.isRunning();
            const [uptimeSeconds, users, channels] = running
                ? await Promise.all([proxy.getUptime(), proxy.getUsers(), proxy.getChannels()])
                : [null, new Map(), new Map()];
            return { running, version: `${major}.${minor}.${patch}`, release, uptimeSeconds, users, channels };
        },
        async moderate(command) {
            if (!writeSecret) return 'disabled';
            const proxy = await serverProxy();
            if (command.action === 'move') {
                const channels = await proxy.getChannels();
                if (channels.get(command.channelId)?.name !== command.channelName) return 'channelChanged';
            }
            const user = await proxy.getState(command.session);
            if (user.name !== command.name || (user.userid < 0 ? null : user.userid) !== command.userId) {
                return 'sessionChanged';
            }
            const writer = prepare(proxy, writeSecret);
            if (command.action === 'kick') {
                const reason = command.language === 'de'
                    ? 'Ein Mumble-Administrator hat deine Verbindung getrennt.'
                    : 'Disconnected by a Mumble administrator.';
                await writer.kickUser(user.session, reason);
            } else {
                if (command.action === 'move') {
                    if (user.channel === command.channelId) return 'success';
                    user.channel = command.channelId;
                } else if (command.action === 'mute') {
                    if (user.mute === command.muted) return 'success';
                    user.mute = command.muted;
                } else {
                    return 'invalid';
                }
                await writer.setState(user);
            }
            return 'success';
        },
        close: () => communicator.destroy(),
    };
}
