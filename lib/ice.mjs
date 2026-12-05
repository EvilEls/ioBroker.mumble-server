import { Ice } from '@zeroc/ice';
import { MumbleServer } from './slice/MumbleRead.js';

export function connectIce({ host, port, secret, serverId }) {
    if (!/^[\w.:-]+$/.test(host)) throw new Error('Invalid Ice host');
    const communicator = Ice.initialize();
    const context = new Map(secret ? [['secret', secret]] : []);
    const prepare = proxy => proxy.ice_encodingVersion(Ice.Encoding_1_0)
        .ice_invocationTimeout(3500).ice_context(context);
    const meta = MumbleServer.MetaPrx.uncheckedCast(
        prepare(communicator.stringToProxy(`Meta:tcp -h "${host}" -p ${port}`)),
    );
    return {
        async read() {
            const [server, [major, minor, patch, release]] = await Promise.all([
                meta.getServer(serverId), meta.getVersion(),
            ]);
            if (!server) throw new Error(`Mumble server ID ${serverId} was not found`);
            // Mumble may advertise its container address, which is unreachable through a tunnel.
            const proxy = prepare(server.ice_endpoints(meta.ice_getEndpoints()));
            const running = await proxy.isRunning();
            const [uptimeSeconds, users, channels] = running
                ? await Promise.all([proxy.getUptime(), proxy.getUsers(), proxy.getChannels()])
                : [null, new Map(), new Map()];
            return { running, version: `${major}.${minor}.${patch}`, release, uptimeSeconds, users, channels };
        },
        close: () => communicator.destroy(),
    };
}
