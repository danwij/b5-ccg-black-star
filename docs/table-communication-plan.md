# Table communication: text chat and voice call

Status: first version, 2026-11-27. Human players at a multiplayer table talk in one chat and one voice call. Communication stays outside the rules kernel: it is never a game command, a replay event or an enforced agreement (see [monitored-deal-communication.md](monitored-deal-communication.md)).

## Chat

- One chat for the table. A plain message goes to every human player.
- `/name message` sends a private message to that player only. `name` is the player's display name, or the start of it when that is unambiguous; a full name containing spaces also works.
- A private message you receive is marked "private" and ends with a small reply icon. Activating it puts `/name ` in the message box.
- Computer players cannot be messaged.
- The chat button in the player bar shows the number of unread messages while the panel is closed.

## Voice

- One conference call per table. A player joins and leaves it explicitly; nobody's microphone is requested before they press "Join call".
- Refusing the microphone, or having none, joins as a listener: you still hear everyone.
- In the call: microphone on/off (starts off), call sound on/off (silences what you hear, your microphone is unaffected), leave.
- Everyone at the table sees who is in the call, who is muted and who is speaking, whether or not they joined.

## Where it lives

- The turn-order bar is the player bar. Its right end has the chat button and a round call icon: a telephone to join, then the microphone toggle. Each seat slot shows a stripe when that player is in the call and an outline while they speak.
- The chat panel opens under the bar. Its header holds the call controls as round icons: a telephone to join, then microphone, loudspeaker and a red hang-up while in the call. A slash through an icon means off. The line under the header lists the players in the call, or names the icon under the mouse pointer.
- Both are drawn on the shared 2D canvas layer above either table renderer, with one invisible native text input for typing, so the 3D and 2D tables share one implementation.

## Server

- The gateway keeps the set of seats that joined the call. `voiceReady` joins, `voiceLeave` leaves, losing the last socket leaves.
- `voicePeer` is sent to every human seat at the table and lists only the seats in the call. A client connects audio only when it asked to join.
- Chat routing is unchanged: private messages reach only the two seats.

## Not in this version

- The consented one-to-one private call still exists on the server and in the session, but the client no longer offers it.
- Lobby and post-game chat.
- Per-player volume, push-to-talk, input-device choice.
- A TURN relay. Without one, voice fails for some players behind strict NAT; `B5_ICE_SERVERS` already accepts relay entries.
- Measurement of the audio mesh above a few players.
