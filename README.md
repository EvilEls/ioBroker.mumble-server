# ioBroker.mumble-server

[English](README.md) · [Deutsch](README.de.md)

Mumble server monitoring with live channels, session activity and optional moderation in ioBroker.

The adapter reads the official Mumble Ice interface and shows an overview in the ioBroker Admin sidebar. An optional Mumble UDP probe adds latency, user capacity and the configured bandwidth limit. Each adapter instance monitors one virtual Mumble server.

## Features

- Server version, running state and virtual-server uptime.
- Channel tree with direct occupancy, plus a filter for occupied channels and their parents.
- Searchable session list with channel, connection duration, client release and TCP or UDP ping.
- Join, leave and channel-change events, with the most recent 100 retained in ioBroker.
- Optional session controls for moving users, applying or lifting a server mute, and disconnecting a session.
- English and German Admin UI with light and dark themes. The interface follows the ioBroker Admin language and defaults to English.

The adapter polls for changes, so a connection that starts and ends between polls can be missed. The first successful poll and the first poll after a detected restart or failed read establish a new baseline. Mumble usernames and channel names are stored in the relevant states. Client IPs, comments, certificates and chat content are excluded.

## Installation

Requires Node.js **22.16 or newer**, js-controller 6.0.11+ and Admin 8.3.11+. The Ice binding uses the Mumble 1.5/1.6 Slice layout. Enable Expert Mode in ioBroker Admin and install from the custom URL `https://github.com/EvilEls/ioBroker.mumble-server`. Add an instance and configure it before enabling it.

## Configuration

Enable Mumble’s Ice interface and make it reachable from the ioBroker host. Configure an Ice read secret for monitoring. [Mumble Ice setup](https://www.mumble.info/documentation/mumble-server/scripting/ice/server-setup/)

| Setting | Default | Description |
|---|---|---|
| Ice host | `127.0.0.1` | Ice endpoint reachable from the ioBroker host. |
| Ice port | `6502` | Port on the configured Ice host. |
| Virtual server ID | `1` | Ice ID of the monitored server. |
| Ice read secret | Empty | Value of `icesecretread` on the server. Stored encrypted by ioBroker. |
| Enable moderation actions | Off | Adds session actions to the dashboard. |
| Ice write secret | Empty | Separate `icesecretwrite` value for moderation. Stored encrypted by ioBroker. |
| Polling interval | 15 seconds | Between 5 and 300 seconds. |
| Mumble host | Empty | Enables the optional UDP probe when filled. |
| Mumble UDP port | `64738` | Public Mumble UDP port. The server must answer UDP status pings. |

After enabling the instance, open **Mumble Server** in the Admin sidebar. The connection label shows whether Ice responded. The server status and counts can still come from UDP if Ice is temporarily unavailable and the optional probe succeeds.

### Session moderation

1. Configure separate `icesecretread` and `icesecretwrite` values on Mumble. If a distinct write secret is already configured, use that value.
2. Enable **Moderation actions** in the adapter instance and enter the **Ice write secret**. Save the settings.
3. Open **Mumble Server → Online sessions** and select **Manage session** beside a user. Choose the action and apply it. Disconnecting ends the current session. A server mute can be lifted from the same dialog.

The adapter refreshes the session before writing and checks the selected user and destination channel. Monitoring continues to use the read secret. ioBroker Admin authorizes the moderation message through its `other.sendto` permission. On installations with delegated users, reserve that permission for trusted accounts if moderation is enabled. Restrict access to the Ice endpoint to trusted hosts.

## ioBroker states

| Under `mumble-server.0` | What it contains |
|---|---|
| `info.connection`, `info.lastPoll`, `info.lastError` | Ice connection flag, last poll timestamp and last Ice error. |
| `server.running`, `server.version`, `server.uptimeSeconds` | Server status, Mumble version and virtual server uptime. |
| `server.udpReachable`, `server.pingMs`, `server.bandwidthLimit` | Optional UDP reachability, round-trip time in milliseconds and maximum bandwidth per user in bit/s. |
| `users.online`, `users.max`, `users.sessions` | Connected session count, UDP-reported capacity and session JSON. Bots can count as sessions. |
| `channels.list` | Channel JSON with parent ID, linked IDs, temporary flag and direct occupancy. |
| `events.lastEvent`, `events.recent` | Latest event and up to 100 recent events. Types are `user.joined`, `user.left` and `user.moved`. |
| `info.dashboard` | Combined JSON snapshot for Admin or custom visualization. |

Unavailable measurements use `null`. Counts from an active Ice connection represent the actual sessions. A failed connection clears the live session and channel arrays while preserving the recent event list.

## Development

`npm test` runs the snapshot tests and local UDP and Ice TCP fixtures. Regenerate the Slice binding with `npm run generate:ice` after changing the Slice definition. The generated binding is included so ioBroker installation does not require the Slice compiler.

The adapter is MIT-licensed. The Slice subset retains the [Mumble license](lib/slice/MUMBLE-LICENSE). The ZeroC Ice runtime is a separate npm dependency.
