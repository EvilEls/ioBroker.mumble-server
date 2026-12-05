'use strict';

const isIceId = (value, min = 0) => Number.isInteger(value) && value >= min && value <= 2147483647;

function moderationCommand(value) {
    if (!value || !isIceId(value.session, 1) || typeof value.name !== 'string' || !value.name
        || (value.userId !== null && !isIceId(value.userId))) return null;
    const { action, session, name, userId } = value;
    const command = { action, session, name, userId };
    if (action === 'kick') return value.language === 'de' ? { ...command, language: 'de' } : command;
    if (action === 'mute' && typeof value.muted === 'boolean') return { ...command, muted: value.muted };
    if (action === 'move' && isIceId(value.channelId) && typeof value.channelName === 'string') {
        return { ...command, channelId: value.channelId, channelName: value.channelName };
    }
    return null;
}

module.exports = { moderationCommand };
