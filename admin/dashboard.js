'use strict';

const query = new URLSearchParams(location.search);
const instance = /^\d+$/.test(query.get('instance') ?? '') ? query.get('instance') : '0';
const namespace = `mumble-server.${instance}`;
const modelId = `${namespace}.info.dashboard`;
const aliveId = `system.adapter.${namespace}.alive`;
const documentRoot = document.documentElement;
documentRoot.dataset.theme = query.get('react') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

const words = {
    status: ['Server status', 'Serverstatus'], online: ['Online users', 'Nutzer online'], uptime: ['Uptime', 'Laufzeit'],
    latency: ['UDP response time', 'UDP-Antwortzeit'], version: ['Mumble version', 'Mumble-Version'], poll: ['Last poll', 'Letzter Abruf'],
    channels: ['Channels', 'Kanäle'], occupied: ['Occupied channels only', 'Nur belegte Kanäle'],
    sessions: ['Online sessions', 'Aktive Sitzungen'], search: ['Search by name or channel', 'Nach Name oder Kanal suchen'],
    events: ['Recent activity', 'Letzte Aktivität'], running: ['Online', 'Online'], stopped: ['Stopped', 'Gestoppt'],
    offline: ['Unknown', 'Unbekannt'], waiting: ['Waiting for adapter data…', 'Warte auf Adapter-Daten …'],
    disconnected: ['Cannot connect to ioBroker Admin.', 'Keine Verbindung zu ioBroker Admin.'],
    adapterStopped: ['The adapter is stopped. Showing the last known data.', 'Der Adapter ist gestoppt. Zuletzt bekannte Daten werden angezeigt.'],
    iceOnline: ['Ice connected', 'Ice verbunden'], iceOffline: ['Ice unavailable', 'Ice nicht erreichbar'],
    iceError: ['Ice connection error', 'Fehler bei der Ice-Verbindung'],
    noChannels: ['No channels to show.', 'Keine Kanäle vorhanden.'],
    noUsers: ['No matching online users.', 'Keine passenden Online-Nutzer.'],
    noEvents: ['No activity recorded yet.', 'Bisher wurde keine Aktivität erfasst.'],
    'user.joined': ['joined', 'beigetreten'], 'user.left': ['left', 'verlassen'], 'user.moved': ['moved', 'gewechselt'],
    muted: ['Muted', 'Stumm'], deafened: ['Deafened', 'Taub'],
    serverMuted: ['Server-muted', 'Serverseitig stumm'],
    manage: ['Manage session', 'Sitzung verwalten'], action: ['Action', 'Aktion'], destination: ['Destination channel', 'Zielkanal'],
    move: ['Move to channel', 'In Kanal verschieben'], mute: ['Mute on server', 'Serverseitig stummschalten'],
    unmute: ['Remove server mute', 'Server-Stummschaltung aufheben'], kick: ['Disconnect from server', 'Vom Server trennen'],
    kickHint: ['The session ends immediately. The user can rejoin.', 'Die Sitzung endet sofort. Der Nutzer kann erneut beitreten.'],
    pickAction: ['Choose an action', 'Aktion auswählen'], pickChannel: ['Choose a channel', 'Kanal auswählen'],
    apply: ['Apply', 'Ausführen'], cancel: ['Cancel', 'Abbrechen'], sending: ['Applying…', 'Wird ausgeführt …'],
    success: ['Action applied.', 'Aktion ausgeführt.'],
    writeSecretRequired: ['Moderation requires a separate Ice write secret.', 'Moderation benötigt einen separaten Ice-Schreibschlüssel.'],
    disabled: ['Moderation is unavailable.', 'Moderation ist nicht verfügbar.'],
    invalid: ['Invalid moderation action.', 'Ungültige Moderationsaktion.'],
    denied: ['Permission denied. Check the Ice write secret and ioBroker access rights.',
        'Zugriff verweigert. Prüfe Ice-Schreibschlüssel und ioBroker-Berechtigungen.'],
    sessionChanged: ['The session has changed. Close this dialog and select the user again.',
        'Die Sitzung hat sich geändert. Schließe den Dialog und wähle den Nutzer erneut aus.'],
    channelChanged: ['The destination channel has changed. Reopen this dialog and choose it again.',
        'Der Zielkanal hat sich geändert. Öffne den Dialog neu und wähle den Kanal erneut aus.'],
    busy: ['Another moderation action is running.', 'Eine andere Moderationsaktion läuft bereits.'],
    failed: ['The server could not apply the action.', 'Der Server konnte die Aktion nicht ausführen.'],
    timeout: ['No response yet. Check the session before retrying.', 'Keine Antwort. Prüfe die Sitzung, bevor du es erneut versuchst.'],
};
const byId = id => document.getElementById(id);
let language;
let dashboard;
let alive;
let transport = 'waiting';
let lastTimestamp = 0;
let socket;
let selection;
let pending = false;
let lastAction = '';
const t = key => Object.hasOwn(words, key) ? words[key][language === 'de' ? 1 : 0] : key;

function node(tag, value, style) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (style) element.className = style;
    return element;
}

function setLanguage(value) {
    language = documentRoot.lang = /^de(?:-|$)/i.test(value ?? '') ? 'de' : 'en';
    for (const element of document.querySelectorAll('[data-label]')) element.textContent = t(element.dataset.label);
    render();
}

function date(value) {
    const parsed = new Date(value ?? NaN);
    if (!Number.isFinite(parsed.getTime())) return node('span', '—');
    const element = node('time', new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'medium' }).format(parsed));
    element.dateTime = element.title = value;
    return element;
}

function duration(value) {
    if (!Number.isFinite(value)) return '—';
    const days = Math.floor(value / 86400);
    const hours = Math.floor(value / 3600) % 24;
    const minutes = Math.floor(value / 60) % 60;
    return days ? `${days} ${language === 'de' ? 'T' : 'd'} ${hours} h`
        : hours ? `${hours} h ${minutes} min` : `${minutes} min ${value % 60} s`;
}

function renderChannels(channels) {
    const children = new Map();
    const ids = new Set(channels.map(channel => channel.id));
    for (const channel of channels) {
        const parent = ids.has(channel.parentId) ? channel.parentId : -1;
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(channel);
    }
    const filter = byId('occupied').checked;
    const seen = new Set();
    function branch(parent) {
        const list = node('ul', undefined, 'tree');
        for (const channel of children.get(parent) ?? []) {
            if (seen.has(channel.id)) continue;
            seen.add(channel.id);
            const nested = branch(channel.id);
            if (filter && !channel.usersOnline && !nested.childElementCount) continue;
            const item = node('li');
            const row = node('div', undefined, 'room');
            const label = node('span', channel.name);
            label.title = `#${channel.id}`;
            row.append(label, node('span', channel.usersOnline, 'pill'));
            item.append(row);
            if (nested.childElementCount) item.append(nested);
            list.append(item);
        }
        return list;
    }
    const tree = branch(-1);
    byId('channels').replaceChildren(tree.childElementCount ? tree : node('p', t('noChannels'), 'empty'));
}

function list(target, rows, empty) {
    const container = node('ul', undefined, 'rows');
    container.append(...rows);
    byId(target).replaceChildren(rows.length ? container : node('p', t(empty), 'empty'));
}

function renderUsers(channels) {
    const channelNames = new Map(channels.map(channel => [channel.id, channel.name]));
    const term = byId('search').value.trim().toLocaleLowerCase(language);
    const rows = [];
    for (const user of dashboard?.users ?? []) {
        const channel = channelNames.get(user.channelId) ?? `#${user.channelId}`;
        if (![user.name, channel].some(value => value.toLocaleLowerCase(language).includes(term))) continue;
        const row = node('li');
        const label = node('div');
        const details = [channel, user.serverMuted ? t('serverMuted') : user.deafened ? t('deafened') : user.muted ? t('muted') : '', user.client]
            .filter(Boolean).join(' · ');
        label.append(node('strong', user.name), node('div', details, 'muted'));
        const delay = user.udpPingMs ?? user.tcpPingMs;
        const stats = [duration(user.onlineSeconds)];
        if (Number.isFinite(delay) && delay > 0) stats.push(`${Math.round(delay)} ms ${user.tcpOnly ? 'TCP' : 'UDP'}`);
        const tools = node('div', undefined, 'session-tools');
        tools.append(node('span', stats.join(' · '), 'muted'));
        if (canModerate()) {
            const button = node('button', t('manage'));
            button.type = 'button';
            button.setAttribute('aria-label', `${t('manage')} · ${user.name}`);
            button.addEventListener('click', () => openModeration(user, channels));
            tools.append(button);
        }
        row.append(label, tools);
        rows.push(row);
    }
    list('users', rows, 'noUsers');
}

function render() {
    const model = dashboard;
    const message = transport === 'disconnected' ? t('disconnected')
        : alive === false ? t('adapterStopped')
            : model?.error ? `${t('iceError')} · ${model.error}` : '';
    byId('notice').hidden = !message;
    byId('notice').textContent = message ?? '';
    byId('connection').textContent = t(model ? model.connected ? 'iceOnline' : 'iceOffline' : transport);
    byId('running').textContent = t(model?.running === true ? 'running' : model?.running === false ? 'stopped' : 'offline');
    byId('online').textContent = model?.usersOnline == null ? '—'
        : model.usersMax == null ? model.usersOnline : `${model.usersOnline} / ${model.usersMax}`;
    byId('uptime').textContent = duration(model?.uptimeSeconds);
    byId('latency').textContent = model?.pingMs == null ? '—' : `${model.pingMs} ms`;
    byId('version').textContent = model?.version ?? '—';
    byId('poll').replaceChildren(date(model?.lastPoll));
    const moderationStatus = model?.moderation === 'writeSecretRequired' ? t('writeSecretRequired')
        : lastAction ? `${t('success')} ${lastAction}` : '';
    byId('moderation-status').hidden = !moderationStatus;
    byId('moderation-status').textContent = moderationStatus;
    if (byId('moderation-dialog').open) updateModerationForm();
    renderChannels(model?.channels ?? []);
    renderUsers(model?.channels ?? []);
    list('events', (model?.events ?? []).map(event => {
        const row = node('li');
        const route = [event.previousChannel, event.channel].filter(Boolean).join(' → ');
        const label = node('span');
        label.append(node('strong', event.user), ` · ${t(event.type)}`, route ? ` · ${route}` : '');
        row.append(label, date(event.timestamp));
        return row;
    }), 'noEvents');
}

function update(id, state) {
    if (id === aliveId) alive = state?.val;
    else if (id === modelId && (state?.ts ?? 0) >= lastTimestamp) {
        lastTimestamp = state?.ts ?? 0;
        try { dashboard = JSON.parse(state?.val ?? 'null'); } catch { dashboard = null; }
    } else return;
    render();
}

function connect() {
    const client = globalThis.io || globalThis.iob;
    if (!client?.connect) return disconnect();
    const base = new URL('../../', location.href);
    socket = client.connect(location.origin + (globalThis.socketPath || ''), {
        path: base.pathname + 'socket.io', query: 'ws=true', name: namespace, timeout: 5000,
    });
    const load = () => socket.emit('authenticate', (ok, secure) => {
        if (!ok && secure) return disconnect();
        socket.emit('subscribe', [modelId, aliveId]);
        socket.emit('getObject', 'system.config', (error, config) => {
            if (!error && config?.common?.language) setLanguage(config.common.language);
        });
        socket.emit('getStates', [modelId, aliveId], (error, states) => {
            if (error || !states) return disconnect();
            transport = 'waiting';
            update(aliveId, states[aliveId]);
            update(modelId, states[modelId]);
        });
    });
    socket.on('stateChange', update);
    socket.on('connect', load);
    socket.on('reconnect', load);
    socket.on('disconnect', disconnect);
    socket.on('connect_error', disconnect);
    socket.on('error', disconnect);
}

function disconnect() {
    transport = 'disconnected';
    render();
}

function canModerate() {
    return Boolean(socket && transport !== 'disconnected' && alive !== false
        && dashboard?.running && dashboard?.connected && dashboard?.moderation === 'enabled');
}

function option(value, text) {
    const item = node('option', text);
    item.value = value;
    return item;
}

function openModeration(user, channels) {
    const byChannel = new Map(channels.map(channel => [channel.id, channel]));
    const pathTo = channel => {
        const names = [channel.name];
        const seen = new Set([channel.id]);
        let parent = byChannel.get(channel.parentId);
        while (parent && !seen.has(parent.id)) {
            seen.add(parent.id);
            names.unshift(parent.name);
            parent = byChannel.get(parent.parentId);
        }
        return names.join(' / ');
    };
    selection = { user, channels: byChannel };
    byId('moderation-user').textContent = `${user.name} · ${byChannel.get(user.channelId)?.name ?? '#' + user.channelId}`;
    const actions = [option('', t('pickAction'))];
    if (channels.some(channel => channel.id !== user.channelId)) actions.push(option('move', t('move')));
    actions.push(option('mute', t(user.serverMuted ? 'unmute' : 'mute')), option('kick', t('kick')));
    byId('moderation-action').replaceChildren(...actions);
    byId('moderation-channel').replaceChildren(option('', t('pickChannel')),
        ...channels.filter(channel => channel.id !== user.channelId).map(channel => option(channel.id, pathTo(channel))));
    moderationError('');
    byId('moderation-dialog').showModal();
    updateModerationForm();
    byId('moderation-action').focus();
}

function updateModerationForm() {
    const action = byId('moderation-action').value;
    const moving = action === 'move';
    const kicking = action === 'kick';
    byId('moderation-destination').hidden = !moving;
    byId('moderation-channel').disabled = pending || !moving;
    byId('moderation-action').disabled = pending;
    byId('moderation-close').disabled = pending;
    byId('moderation-hint').hidden = !kicking;
    byId('moderation-hint').textContent = kicking ? t('kickHint') : '';
    const submit = byId('moderation-submit');
    submit.disabled = pending || !canModerate() || !action || (moving && !byId('moderation-channel').value);
    submit.classList.toggle('danger', kicking);
    submit.textContent = t(pending ? 'sending' : kicking ? 'kick' : 'apply');
}

function moderationError(text) {
    byId('moderation-error').hidden = !text;
    byId('moderation-error').textContent = text;
}

function submitModeration(event) {
    event.preventDefault();
    if (!selection || byId('moderation-submit').disabled) return;
    const { user, channels } = selection;
    const { session, name, userId } = user;
    const action = byId('moderation-action').value;
    const command = { action, session, name, userId };
    if (action === 'kick') command.language = language;
    if (action === 'mute') command.muted = !user.serverMuted;
    if (action === 'move') {
        const channel = channels.get(Number(byId('moderation-channel').value));
        if (!channel) return;
        Object.assign(command, { channelId: channel.id, channelName: channel.name });
    }
    pending = true;
    updateModerationForm();
    moderationError('');
    let completed = false;
    const timer = setTimeout(() => finish({ code: 'timeout' }), 20000);
    function finish(response) {
        if (completed) return;
        completed = true;
        clearTimeout(timer);
        pending = false;
        if (response?.code === 'success') {
            lastAction = user.name;
            byId('moderation-dialog').close();
            render();
        } else {
            updateModerationForm();
            const code = response?.code ?? (response?.error === 'permissionError' ? 'denied' : 'failed');
            moderationError([t(code), response?.detail].filter(Boolean).join(' '));
        }
    }
    socket.emit('sendTo', namespace, 'moderate', command, finish);
}

byId('instance').textContent = namespace;
byId('occupied').addEventListener('change', () => renderChannels(dashboard?.channels ?? []));
byId('search').addEventListener('input', () => renderUsers(dashboard?.channels ?? []));
byId('moderation-form').addEventListener('submit', submitModeration);
byId('moderation-action').addEventListener('change', updateModerationForm);
byId('moderation-channel').addEventListener('change', updateModerationForm);
byId('moderation-close').addEventListener('click', () => byId('moderation-dialog').close());
byId('moderation-dialog').addEventListener('cancel', event => { if (pending) event.preventDefault(); });
setLanguage('en');
connect();
