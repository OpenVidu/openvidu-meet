## MODIFIED Requirements

### Requirement: Command catalogue

Meet SHALL accept exactly the commands `meetingLeave`, `meetingEnd`, `participantKick`, `participantMute`, `participantMuteAll`, `participantUpdateRole`, `participantRaiseHand`, `participantLowerHand`, `participantLowerAllHands`, `participantSendReaction`, `chatSendMessage`, `chatReactToMessage`, `chatEditMessage`, `chatDeleteMessage`, `mediaToggleAudio`, `mediaToggleVideo`, `mediaToggleScreenShare`, `recordingStart`, `recordingStop`, `broadcastStart`, `broadcastStop`, `broadcastStopAll`, `waitingParticipantAdmit`, `waitingParticipantAdmitAll`, `waitingParticipantReject` and `waitingParticipantRejectAll`, and the deprecated `endMeeting`, `leaveRoom` and `kickParticipant`.

#### Scenario: Owner of each command

- **WHEN** a reviewer looks up what a command does
- **THEN** `meetingLeave` is specified in `meeting-join`
- **AND** `meetingEnd` in `meetings`
- **AND** `participantKick`, `participantMute`, `participantMuteAll` and `participantUpdateRole` in `meeting-moderation`
- **AND** `participantRaiseHand`, `participantLowerHand` and `participantLowerAllHands` in `raise-hand`
- **AND** `participantSendReaction` in `reactions`
- **AND** `chatSendMessage`, `chatReactToMessage`, `chatEditMessage` and `chatDeleteMessage` in `meeting-chat`
- **AND** `mediaToggleAudio`, `mediaToggleVideo` and `mediaToggleScreenShare` in `meeting-media`
- **AND** `recordingStart` and `recordingStop` in `recordings`
- **AND** `broadcastStart`, `broadcastStop` and `broadcastStopAll` in `live-broadcast`
- **AND** `waitingParticipantAdmit`, `waitingParticipantAdmitAll`, `waitingParticipantReject` and `waitingParticipantRejectAll` in `locked-room`
- **AND** `endMeeting`, `leaveRoom` and `kickParticipant` in this capability, as aliases

### Requirement: Event catalogue

Meet SHALL emit exactly the events `meetingJoined`, `meetingLeft`, `participantJoined`, `participantLeft`, `waitingParticipantKnocked`, `participantRoleChanged`, `participantHandChanged`, `participantReactionSent`, `chatMessageReceived`, `chatMessageReactionsChanged`, `chatMessageUpdated`, `chatMessageDeleted`, `mediaAudioStatusChanged`, `mediaVideoStatusChanged`, `mediaScreenShareStatusChanged`, `recordingStarted`, `recordingUpdated`, `recordingEnded`, `broadcastStarted`, `broadcastUpdated`, `broadcastEnded`, `waitingParticipantListUpdated`, `waitingParticipantStatusChanged` and `embeddedCloseRequested`, plus the deprecated `joined`, `left` and `closed`.

#### Scenario: Owner of each event

- **WHEN** a reviewer looks up when an event is emitted and what its payload means
- **THEN** `meetingJoined`, `meetingLeft` and `embeddedCloseRequested` are specified in `meeting-join`
- **AND** `participantJoined` and `participantLeft` in `meetings`
- **AND** `participantRoleChanged` in `meeting-moderation`
- **AND** `participantHandChanged` in `raise-hand`
- **AND** `participantReactionSent` in `reactions`
- **AND** `chatMessageReceived`, `chatMessageReactionsChanged`, `chatMessageUpdated` and `chatMessageDeleted` in `meeting-chat`
- **AND** `mediaAudioStatusChanged`, `mediaVideoStatusChanged` and `mediaScreenShareStatusChanged` in `meeting-media`
- **AND** `recordingStarted`, `recordingUpdated` and `recordingEnded` in `recordings`
- **AND** `broadcastStarted`, `broadcastUpdated` and `broadcastEnded` in `live-broadcast`
- **AND** `waitingParticipantKnocked`, `waitingParticipantListUpdated` and `waitingParticipantStatusChanged` in `locked-room`
- **AND** `joined`, `left` and `closed` in this capability, as aliases
