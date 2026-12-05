// Subset of the Mumble server Slice ABI used by the adapter.
// Based on MumbleServer.ice, copyright The Mumble Developers.
// BSD-3-Clause, see MUMBLE-LICENSE in this directory.

module MumbleServer {
    sequence<byte> NetAddress;
    sequence<int> IntList;

    struct User {
        int session;
        int userid;
        bool mute;
        bool deaf;
        bool suppress;
        bool prioritySpeaker;
        bool selfMute;
        bool selfDeaf;
        bool recording;
        int channel;
        string name;
        int onlinesecs;
        int bytespersec;
        int version;
        long version2;
        string release;
        string os;
        string osversion;
        string identity;
        string context;
        string comment;
        NetAddress address;
        bool tcponly;
        int idlesecs;
        float udpPing;
        float tcpPing;
    }

    struct Channel {
        int id;
        string name;
        int parent;
        IntList links;
        string description;
        bool temporary;
        int position;
    }

    dictionary<int, User> UserMap;
    dictionary<int, Channel> ChannelMap;
    exception ServerException {}
    exception ServerBootedException extends ServerException {}
    exception InvalidSecretException extends ServerException {}
    exception InvalidSessionException extends ServerException {}
    exception InvalidChannelException extends ServerException {}

    interface Server {
        idempotent bool isRunning() throws InvalidSecretException;
        idempotent int getUptime() throws ServerBootedException, InvalidSecretException;
        idempotent UserMap getUsers() throws ServerBootedException, InvalidSecretException;
        idempotent ChannelMap getChannels() throws ServerBootedException, InvalidSecretException;
        idempotent User getState(int session) throws ServerBootedException, InvalidSessionException, InvalidSecretException;
        idempotent void setState(User state) throws ServerBootedException, InvalidSessionException, InvalidChannelException, InvalidSecretException;
        void kickUser(int session, string reason) throws ServerBootedException, InvalidSessionException, InvalidSecretException;
    }

    interface Meta {
        idempotent Server* getServer(int id) throws InvalidSecretException;
        idempotent void getVersion(out int major, out int minor, out int patch, out string text);
    }
}
