'use strict';

const { Adapter } = require('@iobroker/adapter-core');
const { ping } = require('./lib/ping');
const { summarize, sessionEvents } = require('./lib/snapshot');
const defaults = require('./io-package.json').native;

function integer(value, fallback, min, max) {
    const number = Number(value);
    return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

class MumbleServerAdapter extends Adapter {
    constructor(options) {
        super({ ...options, name: 'mumble-server' });
        this.history = [];
        this.on('ready', () => void this.start().catch(error => this.log.error(this.safeError(error))));
        this.on('unload', callback => {
            this.stopping = true;
            clearTimeout(this.timer);
            Promise.resolve(this.client?.close()).catch(() => undefined).finally(callback);
        });
    }

    safeError(error) {
        const message = error.message || String(error);
        return (this.config.iceSecret ? message.replaceAll(this.config.iceSecret, '[redacted]') : message)
            .replace(/\s+/g, ' ').slice(0, 360);
    }

    async start() {
        this.interval = integer(this.config.pollSeconds, defaults.pollSeconds, 5, 300) * 1000;
        this.udpHost = String(this.config.udpHost ?? '').trim();
        this.udpPort = integer(this.config.udpPort, defaults.udpPort, 1, 65535);
        try {
            this.history = JSON.parse((await this.getStateAsync('events.recent'))?.val ?? '[]');
            if (!Array.isArray(this.history)) this.history = [];
            this.history = this.history.slice(0, 100);
        } catch {
            this.history = [];
        }
        try {
            const { connectIce } = await import('./lib/ice.mjs');
            if (this.stopping) return;
            this.client = connectIce({
                host: String(this.config.iceHost ?? defaults.iceHost).trim(),
                port: integer(this.config.icePort, defaults.icePort, 1, 65535),
                serverId: integer(this.config.serverId, defaults.serverId, 1, 65535),
                secret: this.config.iceSecret ?? '',
            });
        } catch (error) {
            this.startupError = this.safeError(error);
        }
        if (!this.stopping) await this.poll();
    }

    async poll() {
        try {
            const [ice, udp] = await Promise.allSettled([
                this.client?.read(),
                this.udpHost ? ping(this.udpHost, this.udpPort) : null,
            ]);
            if (this.stopping) return;
            const timestamp = new Date().toISOString();
            const reading = ice.value;
            const probe = udp.value;
            const snapshot = reading?.running ? summarize(reading) : null;
            if (snapshot && this.previous && reading.uptimeSeconds >= this.previousUptime) {
                for (const event of sessionEvents(this.previous, snapshot, timestamp)) {
                    await this.setStateAsync('events.lastEvent', JSON.stringify(event), true);
                    this.history.unshift(event);
                }
                this.history = this.history.slice(0, 100);
            }
            this.previous = snapshot;
            this.previousUptime = reading?.uptimeSeconds;
            const dashboard = {
                connected: Boolean(reading), running: reading?.running ?? (probe ? true : null),
                version: reading?.version ?? null, release: reading?.release ?? null,
                uptimeSeconds: reading?.uptimeSeconds ?? null,
                usersOnline: snapshot?.sessions.length ?? (reading?.running === false ? 0 : probe?.usersOnline ?? null),
                usersMax: probe?.usersMax ?? null, pingMs: probe?.pingMs ?? null,
                udpReachable: this.udpHost ? Boolean(probe) : null,
                lastPoll: timestamp, error: ice.reason ? this.safeError(ice.reason) : this.startupError ?? '',
                channels: snapshot?.channels ?? [], users: snapshot?.sessions ?? [], events: this.history,
            };
            const states = {
                'info.connection': dashboard.connected, 'info.lastPoll': timestamp, 'info.lastError': dashboard.error,
                'server.running': dashboard.running, 'server.version': dashboard.version,
                'server.uptimeSeconds': dashboard.uptimeSeconds, 'server.udpReachable': dashboard.udpReachable,
                'server.pingMs': dashboard.pingMs, 'server.bandwidthLimit': probe?.bandwidth ?? null,
                'users.online': dashboard.usersOnline, 'users.max': dashboard.usersMax,
                'users.sessions': JSON.stringify(dashboard.users), 'channels.list': JSON.stringify(dashboard.channels),
                'events.recent': JSON.stringify(this.history), 'info.dashboard': JSON.stringify(dashboard),
            };
            await Promise.all(Object.entries(states).map(([id, value]) => this.setStateChangedAsync(id, value, true)));
        } catch (error) {
            if (!this.stopping) this.log.warn(this.safeError(error));
        } finally {
            if (!this.stopping) this.timer = setTimeout(() => void this.poll(), this.interval);
        }
    }
}

if (require.main !== module) module.exports = options => new MumbleServerAdapter(options);
else new MumbleServerAdapter();
