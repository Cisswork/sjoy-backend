// OpenAPI 3.1 description of the API.
// Served as Swagger UI at /docs and raw at /docs/openapi.json; `npm run docs` turns it into API.md
// and fails if a route in src/routes is missing here. Keep it in step with the routes.
// No imports from config: this file must load without a .env.
import { ROLES, ROLE_LABELS } from '../services/admin/permissions.js';
import { REPORT_REASONS } from '../services/reportReasons.js';
import { GENDERS } from '../services/genders.js';
import { SUPPORT_CATEGORIES } from '../services/supportCategories.js';
import { LEGAL_SLUGS } from '../db/legal-defaults.js';
import { adminSpec } from './openapi-admin.js';

// ---------- Error codes ----------

export const ERRORS = {
  VALIDATION: [400, 'A field is missing or invalid; the message says which'],
  UNAUTHORIZED: [401, 'No, expired or logged-out token (or wrong x-dev-key)'],
  INVALID_CREDENTIALS: [401, 'Admin login: wrong email or password'],
  OTP_INVALID: [401, 'Wrong code, or the code was already used'],
  OTP_EXPIRED: [401, 'Code older than 5 minutes; request a new one'],
  INSUFFICIENT_COINS: [402, 'Not enough coins (or earnings, for payouts)'],
  FORBIDDEN: [403, 'Not allowed for this account (message says why)'],
  USER_BLOCKED: [403, 'One of the two users has blocked the other'],
  HOST_NOT_APPROVED: [403, 'Needs an approved host account'],
  TERMS_NOT_ACCEPTED: [400, 'Sign-up: a new account must accept the Terms & Conditions and Privacy Policy (send acceptTerms: true). The code is not used up: send it again with the box ticked'],
  AGE_NOT_CONFIRMED: [403, 'Call POST /me/age-confirmation first'],
  PROFILE_INCOMPLETE: [403, 'Set a display name first (PATCH /me)'],
  ACCOUNT_SUSPENDED: [403, 'Account suspended by admin; only GET /me and logout work'],
  ACCOUNT_BLOCKED: [403, 'Account blocked by admin; only GET /me and logout work'],
  ACCOUNT_DELETED: [403, 'This account was deleted (DELETE /me)'],
  LINK_EXPIRED: [403, 'Signed media link expired or changed; reload the messages'],
  NOT_FOUND: [404, 'The item does not exist (or is hidden because of a block)'],
  ALREADY_IN_CALL: [409, 'You already have an open call (or a live room)'],
  HOST_UNAVAILABLE: [409, 'Host is offline, busy or suspended'],
  ALREADY_PENDING: [409, 'Host application: one is already under review'],
  ALREADY_APPROVED: [409, 'Host application: you are already an approved host'],
  INVALID_STATE: [409, 'Not possible in the current state (message says why)'],
  ROOM_ENDED: [409, 'The room has ended'],
  ROOM_FULL: [409, 'The room has no free seat at all (becoming VIP would not help)'],
  VIP_SEATS_ONLY: [409, 'Room join: only the seats kept for VIP members are free, and you are not VIP. Offer VIP (GET /vip)'],
  PAYOUT_PENDING: [409, 'Account deletion: a payout request is still waiting; try again once it is paid or rejected'],
  OFFER_EXPIRED: [409, 'Match offer expired, was used, or the host left'],
  MEDIA_LIMIT: [409, 'Host media: hostMaxPhotos photos already (pending and approved count), or a video is already waiting for review'],
  VIDEO_TOO_LONG: [400, 'Host media: the video is longer than coverVideoMaxSeconds (+1 s)'],
  UNSUPPORTED_FORMAT: [400, 'Host media: not a JPEG/PNG/WebP photo, or not a video the server can read (MP4, MOV, 3GP, WebM, MKV)'],
  ALREADY_RATED: [409, 'This call was already rated. Close the rating sheet'],
  CALL_TOO_SHORT: [400, 'The call was shorter than ratingMinCallSeconds, so it cannot be rated'],
  CHAT_MUTED: [403, 'SJoy muted this account in this room\'s chat'],
  MESSAGE_BLOCKED: [400, 'Room chat: the text has a phone number or a link'],
  TOO_MANY_REQUESTS: [429, 'Rate limit hit, or 5 wrong OTP attempts'],
  INTERNAL: [500, 'Server error'],
  PAYMENT_PROVIDER_ERROR: [502, 'Razorpay could not be reached to start the payment; the order failed, nothing was charged. Try again'],
  SMS_NOT_CONFIGURED: [503, 'Production only: SMS provider not set up yet'],
  VIDEO_PROCESSING_UNAVAILABLE: [503, 'Host media: the server has no ffmpeg to process videos (photos still work)'],
};

// ---------- Small schema helpers ----------

const S = (name) => ({ $ref: `#/components/schemas/${name}` });
const orNull = (schema) => ({ anyOf: [schema, { type: 'null' }] });
const str = (example, extra = {}) => ({ type: 'string', example, ...extra });
const strOrNull = (example, extra = {}) => ({ type: ['string', 'null'], example, ...extra });
const int = (example, extra = {}) => ({ type: 'integer', example, ...extra });
const intOrNull = (example, extra = {}) => ({ type: ['integer', 'null'], example, ...extra });
const bool = (example, extra = {}) => ({ type: 'boolean', example, ...extra });
const oneOfStr = (values, example = values[0], extra = {}) => ({ type: 'string', enum: values, example, ...extra });
const id = (prefix, n = 1, extra = {}) => ({ type: 'string', example: `${prefix}_${n}`, ...extra });
// Placeholder values for examples (not the real App ID).
const AGORA_APP_ID_EXAMPLE = '0123456789abcdef0123456789abcdef';
const TOKEN_EXAMPLE = '007eJxTYJgVsS...';
const time = (example = '2026-12-11T06:30:00.000Z', extra = {}) => ({ type: 'string', format: 'date-time', example, ...extra });
const timeOrNull = (example = null, extra = {}) => ({ type: ['string', 'null'], format: 'date-time', example, ...extra });
const arr = (items, extra = {}) => ({ type: 'array', items, ...extra });
const genderOrNull = (description = 'null when not given') => ({ type: ['string', 'null'], enum: [...GENDERS, null], example: 'female', description });

// Object with every property required unless listed in `optional`.
function obj(properties, { optional = [], description } = {}) {
  return {
    type: 'object',
    ...(description ? { description } : {}),
    required: Object.keys(properties).filter((k) => !optional.includes(k)),
    properties,
  };
}

const page = (item, extra = {}) =>
  obj({
    ...extra,
    items: arr(item),
    nextCursor: strOrNull(null, { description: 'Send as ?cursor= to get the next page; null = no more pages' }),
  });

// ---------- Components ----------

const schemas = {
  Error: obj({
    error: obj({ code: str('VALIDATION', { enum: Object.keys(ERRORS) }), message: str('phone is required') }),
  }),
  Ok: obj({ ok: { type: 'boolean', const: true, example: true } }),

  Account: obj(
    {
      id: id('usr', 12),
      countryIso: str('IN'),
      dialCode: str('91'),
      phone: str('9876543210'),
      displayName: str('Asha', { description: 'Empty string until set with PATCH /me' }),
      bio: str('Hello there'),
      avatarUrl: str('https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg', {
        description: 'Empty string when no photo',
      }),
      gender: genderOrNull('Optional; null when not given. Set with PATCH /me'),
      ageConfirmed: bool(true),
      ageConfirmedAt: timeOrNull('2026-12-11T06:31:00.000Z', { description: 'When the 18+ confirmation was given; null until then' }),
      status: oneOfStr(['active', 'suspended', 'blocked']),
      isVip: bool(false),
      vipExpiresAt: timeOrNull(),
      hostVerification: oneOfStr(['none', 'pending', 'approved', 'rejected']),
      availability: oneOfStr(['online', 'offline', 'busy'], 'offline', {
        description: 'Hosts only. "busy" is set by the server during a call or a live room',
      }),
      coinBalance: int(250),
      level: int(3, { description: 'From lifetime coins spent plus earned: level n needs 50 x n x n coins (1 = 50, 10 = 5,000, 30 = 45,000). Updated every 15 minutes' }),
      frame: { type: ['string', 'null'], enum: ['king', 'queen', 'vip', null], example: null, description: 'Border around the picture: king or queen (given by SJoy), vip (given by SJoy, or any active VIP member), null = none. The app adds its own ring from level 30' },
      languages: arr(str('Hindi'), { description: 'Languages the user speaks (PATCH /me); [] when not given. Shown on host cards' }),
      termsAcceptedVersion: intOrNull(1, { description: 'Version of the Terms & Conditions this account accepted; null for accounts from before the Terms existed' }),
      termsAcceptedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
      mustAcceptTerms: bool(false, {
        description: 'true when SJoy published new Terms (or the account never accepted them): show the Terms (termsUrl in GET /config) with an "I agree" button that calls POST /me/terms-acceptance',
      }),
      createdAt: time('2026-12-11T06:30:00.000Z'),
      updatedAt: time('2026-12-11T06:35:00.000Z'),
    },
    { description: 'Your own account. Never shown to other users.' },
  ),
  Peer: obj(
    {
      id: id('usr', 5),
      displayName: str('Maya'),
      avatarUrl: str('https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png'),
      isVip: bool(false),
      level: int(3, { description: 'From lifetime coins spent plus earned: level n needs 50 x n x n coins (1 = 50, 10 = 5,000, 30 = 45,000). Updated every 15 minutes' }),
      frame: { type: ['string', 'null'], enum: ['king', 'queen', 'vip', null], example: null, description: 'Border around the picture: king or queen (given by SJoy), vip (given by SJoy, or any active VIP member), null = none. The app adds its own ring from level 30' },
    },
    { description: 'Another user as others see them (no phone, no balance). The "User" of rooms, chat and gifts.' },
  ),
  BlockedUser: obj(
    {
      id: id('usr', 702),
      displayName: str('Ria'),
      avatarUrl: str('', { description: 'Empty string when no photo' }),
      isVip: bool(false),
      blockedAt: time('2026-12-18T10:00:00.000Z'),
    },
    { description: 'Someone you blocked (Peer fields plus when you blocked them). "Deleted user" when that account was deleted.' },
  ),
  Notification: obj(
    {
      id: id('ntf', 41),
      type: oneOfStr(
        ['call.missed', 'host.approved', 'host.rejected', 'payout.paid', 'payout.rejected', 'wallet.credit', 'vip', 'account.status', 'account.warning', 'report.reviewed', 'support.reply', 'support.closed', 'announcement', 'media.rejected', 'test'],
        'call.missed',
        { description: 'Same as the push data.type. Treat an unknown type as "open nothing"' },
      ),
      title: str('Missed voice call'),
      body: str('Asha tried to call you'),
      createdAt: time('2026-12-18T10:05:00.000Z'),
      readAt: timeOrNull(null, { description: 'null = unread' }),
      data: {
        type: 'object',
        additionalProperties: { type: 'string' },
        example: { callId: 'call_7', callType: 'voice', userId: 'usr_12' },
        description: 'The same ids as the push data, all strings (see the push table). {} when there are none',
      },
    },
    { description: 'One row of the in-app notification list.' },
  ),
  UserSettings: obj(
    {
      pushEnabled: bool(true, {
        description:
          'false: no push to any device of this account (the list still fills). Account suspended/blocked/reactivated and warnings are always pushed. ' +
          'A host with push off hears no incoming call while the app is closed',
      }),
      messagePreview: bool(true, { description: 'false: a chat message push says "New message" instead of the text (title is still the sender name)' }),
    },
    { description: 'Account settings, the same on all devices of the account.' },
  ),
  PeerWithAvailability: obj({
    id: id('usr', 5),
    displayName: str('Maya'),
    avatarUrl: str(''),
    isVip: bool(false),
    level: int(0),
    frame: { type: ['string', 'null'], enum: ['king', 'queen', 'vip', null], example: null },
    availability: oneOfStr(['online', 'offline', 'busy'], 'online'),
  }),
  HostItem: obj(
    {
      id: id('usr', 5),
      displayName: str('Maya'),
      bio: str('Let us talk music'),
      avatarUrl: str(''),
      gender: genderOrNull('Optional; null when the host did not give it'),
      age: intOrNull(24, { description: 'The age the host gave in their host application, plus the full years since they applied; null when not known' }),
      countryIso: str('IN', { description: 'Country of the phone number the host signed up with' }),
      availability: oneOfStr(['online', 'busy', 'offline']),
      isVip: bool(false),
      isHost: bool(true),
      isFavorite: bool(false, { description: 'You saved this host (heart). Change with POST / DELETE /hosts/{id}/favorite' }),
      rating: { type: ['number', 'null'], example: 4.6, description: 'Average call rating, one decimal; null = no rating yet (show "New")' },
      ratingCount: int(28),
      hostApprovedAt: timeOrNull('2026-12-15T09:00:00.000Z', { description: 'When SJoy approved the host. The New tab: within newHostDays (GET /config)' }),
      popularityScore: { type: 'number', example: 63.4, description: '0-100 (plus an admin boost up to 20), updated every 15 minutes from the last 30 days: rating 30, paid minutes 25, repeat callers 15, answered calls 15, gift coins 10, accept rate 5' },
      level: int(12),
      languages: arr(str('Hindi'), { description: '[] when not given' }),
      isBoosted: bool(false, { description: 'Pushed up by SJoy: comes first in For you and Popular' }),
      frame: { type: ['string', 'null'], enum: ['king', 'queen', 'vip', null], example: 'queen' },
      photos: arr(str('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg'), {
        description: 'Approved gallery photos in the host\'s order, at most hostMaxPhotos; [0] is the main photo. [] when none (use avatarUrl)',
      }),
      coverVideoUrl: strOrNull('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4', { description: 'Approved cover video (720p H.264 MP4, at most coverVideoMaxSeconds); null when none' }),
      coverThumbUrl: strOrNull('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg', { description: 'Poster frame of the cover video; null when none' }),
    },
    { description: 'Call rates are the same for every host: show voiceCoinsPerMinute / videoCoinsPerMinute from GET /config.' },
  ),
  HostProfile: {
    allOf: [
      S('HostItem'),
      obj({ totalCalls: int(120, { description: 'Answered calls of this host (including random matches); 0 for a new host' }) }),
    ],
  },
  FavoriteState: obj({ ok: { type: 'boolean', const: true, example: true }, isFavorite: bool(true) }),
  Verification: obj(
    {
      status: oneOfStr(['none', 'pending', 'approved', 'rejected'], 'pending'),
      age: intOrNull(24),
      fullName: strOrNull('Maya Rao'),
      gender: genderOrNull(),
      rejectReason: strOrNull(null, { description: 'Only when status is rejected' }),
      submittedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
      reviewedAt: timeOrNull(null, { description: 'When an admin approved or rejected it' }),
      agreementVersion: intOrNull(1, { description: 'Version of the Host Agreement accepted (with the application, or later with POST /host/agreement-acceptance)' }),
      agreementAcceptedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
      currentAgreementVersion: int(1, { description: 'The Host Agreement version in force now' }),
      mustAcceptAgreement: bool(false, {
        description: 'true when the application is pending or approved but the current Host Agreement is not accepted: show it (hostAgreementUrl in GET /config) and call POST /host/agreement-acceptance. Always false with status none or rejected (the next application form accepts it)',
      }),
    },
    { description: 'Your latest host application. The ID documents are never sent back (they stay private).' },
  ),
  Session: obj({
    accessToken: str('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...', { description: 'JWT, valid 1 hour. Send as Authorization: Bearer <token>' }),
    refreshToken: str('kq3V0y2s7...', { description: 'Valid 30 days. Use POST /auth/refresh to get new tokens' }),
    isNewUser: bool(true, { description: 'true when this login created the account (go to profile setup)' }),
    account: S('Account'),
  }),
  Tokens: obj({ accessToken: str('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...'), refreshToken: str('Zt8pQ1m4...') }),

  LastMessage: obj({
    type: oneOfStr(['text', 'voice']),
    preview: str('See you at 8?', { description: 'Text cut at 100 characters, or "Voice note"' }),
    createdAt: time(),
  }),
  Conversation: obj({
    id: id('cnv', 3),
    peer: S('PeerWithAvailability'),
    lastMessage: orNull(S('LastMessage')),
    unreadCount: int(2),
  }),
  Message: obj({
    id: id('msg', 41),
    senderId: id('usr', 12),
    type: oneOfStr(['text', 'voice']),
    text: strOrNull('See you at 8?', { description: 'Text messages only' }),
    voiceUrl: strOrNull(null, {
      description: 'Voice notes only. Signed link valid 24 hours; after that it returns 403 LINK_EXPIRED, so reload the messages',
    }),
    durationSeconds: intOrNull(null, { description: 'Voice notes only, 1-60' }),
    createdAt: time(),
  }),

  Call: obj(
    {
      id: id('call', 7),
      type: oneOfStr(['voice', 'video']),
      status: oneOfStr(['ringing', 'active', 'ended', 'rejected', 'cancelled', 'missed'], 'active'),
      ratePerMinute: int(4, { description: 'Coins per minute, fixed when the call started' }),
      callerId: id('usr', 12),
      calleeId: id('usr', 5),
      coinsCharged: int(8),
      peer: S('CallPeer'),
      durationSeconds: int(75),
      endReason: {
        type: ['string', 'null'],
        enum: ['hangup', 'rejected', 'cancelled', 'missed', 'insufficient_coins', 'admin', null],
        example: null,
      },
      startedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
      endedAt: timeOrNull(),
      createdAt: time('2026-12-11T06:29:52.000Z'),
      hostEarnings: int(3, { description: 'Only present when you are the host (callee)' }),
    },
    { optional: ['hostEarnings'], description: '`peer` is the other person in the call.' },
  ),
  Rtc: obj(
    {
      provider: oneOfStr(['agora', 'pending'], 'agora', {
        description: '"agora" normally. "pending" (empty token, appId null) only on a server without Agora keys: then no audio/video.',
      }),
      appId: strOrNull(AGORA_APP_ID_EXAMPLE, { description: 'Agora App ID for RtcEngineContext(appId); not a secret' }),
      channel: str('call_7', { description: 'Agora channel name' }),
      token: str(TOKEN_EXAMPLE, { description: 'Works only for this channel and this uid, until expiresAt' }),
      uid: id('usr', 12, { description: 'Your Agora *user account* (a string): join with joinChannelWithUserAccount' }),
      expiresAt: time('2026-12-11T07:30:00.000Z', { description: '1 hour after the request' }),
    },
    {
      description:
        'Voice/video connection details (Agora). Join with `joinChannelWithUserAccount(token, channelId: channel, userAccount: uid)`. ' +
        '`uid` is a string user account, so every app in a channel joins with a user account, never an int uid. ' +
        'Before the token runs out (Agora `onTokenPrivilegeWillExpire`), call the same `/rtc` route again and pass the new token to `renewToken`.',
    },
  ),
  CallWithRtc: { allOf: [S('Call'), obj({ rtc: S('Rtc') })] },
  CallPeer: {
    allOf: [
      S('Peer'),
      obj(
        {
          rating: { type: ['number', 'null'], example: 4.6 },
          ratingCount: int(28),
          hostApprovedAt: timeOrNull('2026-12-15T09:00:00.000Z'),
          popularityScore: { type: 'number', example: 63.4 },
          languages: arr(str('Hindi')),
          isBoosted: bool(false),
          photos: arr(str('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg')),
          coverVideoUrl: strOrNull(null),
          coverThumbUrl: strOrNull(null),
        },
        { optional: ['rating', 'ratingCount', 'hostApprovedAt', 'popularityScore', 'languages', 'isBoosted', 'photos', 'coverVideoUrl', 'coverThumbUrl'] },
      ),
    ],
    description: 'The other person in a call. When that is an approved host it also has the host fields of HostItem (photos and cover video in GET /calls and GET /calls/{id}).',
  },
  CallRating: obj({
    ok: { type: 'boolean', const: true, example: true },
    stars: int(4),
    comment: strOrNull('Nice talk'),
    hostRating: { type: ['number', 'null'], example: 4.5, description: "The host's new average" },
    hostRatingCount: int(29),
  }),
  Media: obj(
    {
      id: id('med', 7),
      kind: oneOfStr(['photo', 'video']),
      url: str('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg', { description: 'Photo, or the transcoded 720p MP4 video' }),
      thumbUrl: str('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg', { description: 'Video: the poster frame (JPEG). Photo: the photo itself' }),
      status: oneOfStr(['pending', 'approved', 'rejected'], 'pending', { description: 'Only approved items show to users' }),
      rejectReason: strOrNull(null, { description: 'Why SJoy rejected it (also sent as a media.rejected push); null otherwise' }),
      durationSeconds: { type: ['number', 'null'], example: null, description: 'Videos: length in seconds (one decimal)' },
      createdAt: time('2026-12-21T09:00:00.000Z'),
    },
    { description: 'One of your gallery photos or your cover video (host).' },
  ),
  RoomRtc: obj(
    {
      provider: oneOfStr(['agora', 'pending'], 'agora'),
      appId: strOrNull(AGORA_APP_ID_EXAMPLE),
      channel: str('room_3'),
      token: str(TOKEN_EXAMPLE),
      uid: id('usr', 12),
      account: id('usr', 12, { description: 'Same as uid: your Agora user account (your user id)' }),
      role: oneOfStr(['host', 'speaker', 'audience'], 'audience', {
        description:
          'host = the room host and speaker = someone on a stage seat: join as broadcaster (publisher token, mic on unless the seat is muted). ' +
          'audience = other listeners: join as audience, never publish. After room.seats moves you on or off a seat, ask again and switch the client role.',
      }),
      seat: intOrNull(null, { description: 'Your stage seat number when role is speaker; otherwise null' }),
      expiresAt: time('2026-12-11T07:30:00.000Z'),
    },
    {
      description:
        'Voice room audio (Agora). Same rules as `Rtc`; use the live-broadcasting channel profile. ' +
        'Channel = the room id, uid = your user id string (joinChannelWithUserAccount). An audience token has no publish rights; Agora enforces that only when ' +
        'co-host authentication is turned on for the project, so the app must also keep the listener mic off.',
    },
  ),

  MatchOffered: obj({
    status: { type: 'string', const: 'offered', example: 'offered' },
    offerId: id('off', 9),
    host: { ...S('HostItem'), description: 'The full host card (photos, cover video, rating, level...). isFavorite is always false here' },
    ratePerMinute: int(6),
    expiresInSeconds: int(20),
  }),
  MatchSearching: obj({ status: { type: 'string', const: 'searching', example: 'searching' } }),
  MatchLeft: obj({ status: { type: 'string', const: 'left', example: 'left' } }),

  Room: obj({
    id: id('room', 3),
    name: str('Night talk'),
    status: oneOfStr(['live', 'ended']),
    isPaid: bool(false),
    entryFee: int(0, { description: 'Coins charged on each join; 0 = free' }),
    listenerCount: int(4),
    listenerLimit: intOrNull(null, { description: 'Most listeners the room can hold; null = no limit' }),
    vipSeats: int(0, { description: 'Of listenerLimit, the last seats only VIP members can take. Others can join while listenerCount < listenerLimit - vipSeats' }),
    notice: strOrNull('Be kind, no spam', { description: 'The host\'s pinned announcement (at most 200 characters); null when none' }),
    seatCount: int(15, { description: 'Stage seats, numbered 0 to seatCount - 1 (roomStageSeats in GET /config)' }),
    host: S('Peer'),
    createdAt: time('2026-12-18T10:00:00.000Z'),
    endedAt: timeOrNull(null, { description: 'null while live' }),
  }),
  RoomDetail: {
    allOf: [
      S('Room'),
      obj({
        hostGiftCoins: int(320, { description: 'Coins of gifts the host received in this room' }),
        seats: arr(S('Seat'), { description: 'All seatCount stage seats, in order' }),
        seatRequests: arr(S('SeatRequest'), { description: 'Only for the room host: who asks for a seat, oldest first. [] for everyone else' }),
        myRequest: { ...orNull(obj({ seat: intOrNull(3, { description: 'The seat asked for; null = any' }), createdAt: time() })), description: 'Your own waiting seat request; null when none (and always for the host)' },
        topGifters: arr(S('TopGifter'), { description: 'The 3 biggest gift senders in this room, most coins first' }),
        listeners: arr(S('Peer'), { description: 'VIP members first, then in the order they joined' }),
      }),
    ],
  },
  Seat: obj(
    {
      index: int(0, { description: '0 to seatCount - 1' }),
      user: { ...orNull(S('Peer')), description: 'Who is on the seat; null when empty' },
      muted: bool(false, { description: 'The app keeps this speaker\'s mic off' }),
      mutedByHost: bool(false, { description: 'Muted by the host: the speaker cannot unmute themselves' }),
      locked: bool(false, { description: 'Locked by the host: nobody can take it (only empty seats are locked)' }),
      giftCoins: int(30, { description: 'Coins of gifts the person on the seat received in this room (only approved hosts can receive gifts); 0 when empty' }),
    },
    { description: 'A stage seat. Someone on a seat speaks (POST /rooms/{id}/rtc gives role speaker).' },
  ),
  SeatRequest: obj({ user: S('Peer'), seat: intOrNull(3, { description: 'The seat asked for; null = any free seat' }), createdAt: time() }),
  TopGifter: obj({ user: S('Peer'), coins: int(150) }),
  SeatsResult: obj(
    {
      seats: arr(S('Seat')),
      myRequest: { ...orNull(obj({ seat: intOrNull(null), createdAt: time() })), description: 'Seat request and leave routes: your waiting request, or null' },
      seatRequests: arr(S('SeatRequest'), { description: 'Host routes (approve, remove, lock): the waiting requests' }),
    },
    { optional: ['myRequest', 'seatRequests'], description: 'The stage after the change. Everyone in the room also gets room.seats when the seats changed.' },
  ),
  RoomMessage: obj(
    {
      id: id('rmsg', 51),
      roomId: id('room', 3),
      type: oneOfStr(['text', 'gift', 'join', 'system'], 'text', { description: 'Treat an unknown type like system' }),
      sender: { ...orNull(S('Peer')), description: 'Who wrote it, sent the gift or joined' },
      text: str('Hello everyone', { description: 'text and system entries; "" for gift and join. Blocked words show as ***' }),
      gift: { ...orNull(S('Gift')), description: 'gift entries only' },
      count: int(1, { description: 'gift entries: how many of the gift (1-99)' }),
      recipient: { ...orNull(S('Peer')), description: 'gift entries: who got it (the room host or a host on a seat)' },
      createdAt: time('2026-12-21T10:00:00.000Z'),
    },
    { description: 'One entry of the room chat.' },
  ),
  RoomJoined: {
    allOf: [
      S('RoomDetail'),
      obj({
        coinsCharged: int(20, { description: 'Coins this request took: the entry fee, or 0 (free room, or you were already inside)' }),
        coinBalance: int(180, { description: 'Your coin balance after the join' }),
      }),
    ],
  },
  Gift: obj({
    id: id('gft', 1),
    name: str('Rose'),
    icon: str('🌹', { description: 'An emoji, or an image URL (starts with http): show it as an image then' }),
    animationUrl: strOrNull(null, { description: 'A Lottie JSON file to play when this gift is sent; null when none' }),
    priceCoins: int(10),
    fullScreen: bool(false, { description: 'true when the gift costs 99 coins or more, or has an animation: play it full screen (room.gift also says fullScreen for price x count)' }),
    isActive: bool(true, { description: 'Always true here: hidden gifts are not listed' }),
  }),
  GiftSent: obj({
    gift: S('Gift'),
    count: int(1),
    coinsCharged: int(10, { description: 'priceCoins x count' }),
    coinBalance: int(170),
    hostEarningsCredited: int(4, { description: "The recipient's share (hostSharePercent of the coins, rounded)" }),
  }),

  CoinPackage: obj({ id: id('pkg', 2), coins: int(250), priceInr: int(99), isPopular: bool(true) }),
  Order: obj({
    id: id('ord', 15),
    purpose: oneOfStr(['coins', 'vip']),
    packageId: { ...id('pkg', 2), type: ['string', 'null'], description: 'The coin package; null for VIP orders' },
    amountInr: int(99),
    coins: intOrNull(250, { description: 'null for VIP orders' }),
    vipDays: intOrNull(null, { description: 'Days of VIP this order adds; null for coin orders' }),
    status: oneOfStr(['pending', 'paid', 'failed'], 'pending', {
      description: 'failed also covers an order the user cancelled or nobody paid for within 24 hours. A payment confirmed later still turns it paid.',
    }),
    provider: oneOfStr(['razorpay', 'pending'], 'razorpay', {
      description: 'razorpay: pay with Razorpay Checkout. pending: this server has no Razorpay keys (dev: use mark-paid)',
    }),
    providerPayload: {
      anyOf: [S('RazorpayCheckout'), { type: 'object', maxProperties: 0 }],
      description: 'Open Razorpay Checkout with this while status is pending. {} once the order is paid or failed, or when provider is pending',
    },
    createdAt: time(),
    paidAt: timeOrNull(null, { description: 'When the payment was confirmed; null until then' }),
  }),
  RazorpayCheckout: obj(
    {
      razorpayKeyId: str('rzp_test_AbCdEf123456', { description: 'Checkout `key`. Test or live key, chosen by the server' }),
      razorpayOrderId: str('order_NRx1y2z3', { description: 'Checkout `order_id`' }),
      amountPaise: int(9900, { description: 'Checkout `amount` (rupees x 100)' }),
      currency: str('INR'),
      name: str('SJoy', { description: 'Checkout `name`' }),
      description: str('250 coins', { description: 'Checkout `description`' }),
      prefill: obj({ contact: str('+919876543210'), email: str('', { description: 'Empty: SJoy has no email' }) }),
      notes: obj({ sjoyOrderId: id('ord', 42), purpose: oneOfStr(['coins', 'vip']), userId: id('usr', 12) }),
    },
    { description: 'Pass these to razorpay_flutter `open()`. The key secret never leaves the server.' },
  ),
  LedgerItem: obj({
    id: id('led', 30),
    type: oneOfStr(['purchase', 'call_charge', 'room_entry', 'gift', 'vip', 'refund', 'correction'], 'call_charge'),
    direction: oneOfStr(['credit', 'debit'], 'debit'),
    coins: int(8, { description: 'One row per call that grows each billed minute' }),
    title: str('Voice call'),
    status: oneOfStr(['pending', 'success', 'failed'], 'success'),
    orderId: { ...id('ord', 15), type: ['string', 'null'], description: 'purchase and vip rows: the order, to poll it again (e.g. after the app restarted); null for other rows' },
    amountInr: intOrNull(null, { description: 'purchase and vip rows: rupees paid (a vip row moves 0 coins); null for other rows' }),
    createdAt: time(),
  }),
  VipStatus: obj({
    name: str('VIP'),
    priceInr: int(299),
    validityDays: int(30),
    benefits: arr(str('VIP badge on your profile, in chat, and in voice rooms')),
    active: bool(false),
    expiresAt: timeOrNull(),
  }),
  EarningItem: obj({
    id: id('led', 31),
    type: oneOfStr(['call_earn', 'room_entry_earn', 'gift_earn']),
    coins: int(2),
    title: str('Voice call'),
    createdAt: time(),
  }),
  Payout: obj({
    id: id('pay', 2),
    coins: int(500),
    method: oneOfStr(['upi', 'bank']),
    status: oneOfStr(['pending', 'paid', 'rejected']),
    rejectReason: strOrNull(null),
    createdAt: time(),
  }),
  Config: obj({
    voiceCoinsPerMinute: int(4, { description: 'Same for every host. Show it on host cards and before a call' }),
    videoCoinsPerMinute: int(6, { description: 'Same for every host' }),
    hostSharePercent: int(40),
    platformSharePercent: int(60),
    vipName: str('VIP'),
    vipPriceInr: int(299),
    vipValidityDays: int(30),
    vipBenefits: arr(str('VIP badge on your profile, in chat, and in voice rooms')),
    roomEntryFeeCoins: intOrNull(null, { description: 'Fee for rooms marked paid; null = no paid rooms' }),
    roomListenerLimit: intOrNull(null, { description: 'Most listeners one room can hold; null = no limit' }),
    roomVipSeats: int(0, { description: 'Of those, the last seats only VIP members can take (VIP priority access); 0 without a limit' }),
    termsUrl: str('https://sjoybackend.cyberimpulses.com/pages/terms', { description: 'Terms & Conditions web page (open in a WebView). Pages are written by SJoy in the admin panel' }),
    privacyUrl: str('https://sjoybackend.cyberimpulses.com/pages/privacy', { description: 'Privacy Policy web page' }),
    guidelinesUrl: str('https://sjoybackend.cyberimpulses.com/pages/guidelines', { description: 'Community Guidelines web page' }),
    hostAgreementUrl: str('https://sjoybackend.cyberimpulses.com/pages/host-agreement', { description: 'Host Agreement web page (show it on the host application form)' }),
    deleteAccountUrl: str('https://sjoybackend.cyberimpulses.com/pages/delete-account', {
      description: 'How to delete an account and what happens to the data. Also the public link for the Play Store "account deletion" form',
    }),
    termsVersion: int(1, { description: 'Current Terms version. Account.mustAcceptTerms already compares it for you' }),
    hostAgreementVersion: int(1, { description: 'Current Host Agreement version' }),
    supportEmail: strOrNull('support@example.com', { description: 'Where users write for help by email; null until set. In the app, Help & Support (/support/tickets) is the main way' }),
    newHostDays: int(5, { description: 'The New tab: hosts approved in the last this many days (GET /hosts?feed=new)' }),
    ratingMinCallSeconds: int(60, { description: 'Ask for a rating only after a call at least this long (POST /calls/{id}/rating)' }),
    hostMaxPhotos: int(10, { description: 'Most gallery photos a host can have (pending ones count)' }),
    coverVideoMaxSeconds: int(15, { description: 'Longest cover video; one second more is tolerated, longer gives VIDEO_TOO_LONG' }),
    roomStageSeats: int(15, { description: 'Stage seats in every voice room' }),
    banners: arr(S('Banner'), { description: 'Home screen carousel, in order; [] when none' }),
  }),
  Banner: obj({
    id: id('bnr', 1),
    title: str('Get 20% extra coins'),
    subtitle: str('Today only', { description: '"" when none' }),
    imageUrl: str('https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png'),
    action: str('wallet', { description: 'wallet, vip or match: open that screen. An https link: open it in the browser. "" (or anything else): do nothing' }),
  }),
  LegalPage: obj(
    {
      slug: oneOfStr(LEGAL_SLUGS, 'terms'),
      title: str('Terms & Conditions'),
      url: str('https://sjoybackend.cyberimpulses.com/pages/terms', { description: 'The web page to open in a WebView (same as the *Url keys of GET /config)' }),
      version: int(1, { description: 'Goes up only when SJoy asks everyone to accept the Terms / Host Agreement again' }),
      updatedAt: time('2026-12-18T10:00:00.000Z', { description: 'Last change, also small fixes that keep the version' }),
    },
    { description: 'A page SJoy writes in the admin panel: terms, privacy, guidelines, host-agreement, delete-account.' },
  ),
  SupportTicket: obj(
    {
      id: id('tkt', 8),
      subject: str('Coins not added'),
      category: oneOfStr(SUPPORT_CATEGORIES, 'payment'),
      status: oneOfStr(['open', 'closed']),
      lastMessage: {
        ...orNull(obj({ sender: oneOfStr(['user', 'admin']), text: str('Sorry! We are checking your payment.', { description: 'First 120 characters' }), createdAt: time('2026-12-18T10:20:00.000Z') })),
        description: 'For the ticket list',
      },
      unreadCount: int(1, { description: 'Replies from SJoy Support you have not read (POST /support/tickets/{id}/read clears it)' }),
      createdAt: time('2026-12-18T10:00:00.000Z'),
      lastMessageAt: time('2026-12-18T10:20:00.000Z'),
      closedAt: timeOrNull(null, { description: 'null while open' }),
      closedBy: { type: ['string', 'null'], enum: ['user', 'admin', null], example: null, description: 'Who closed it; null while open' },
    },
    { description: 'A Help & Support conversation with the SJoy team.' },
  ),
  SupportMessage: obj(
    {
      id: id('tmsg', 31),
      sender: oneOfStr(['user', 'admin'], 'admin', { description: 'user = you, admin = the SJoy team' }),
      senderName: strOrNull('SJoy Support', { description: '"SJoy Support" for the team; null for your own messages' }),
      text: str('Sorry! We are checking your payment.'),
      createdAt: time('2026-12-18T10:20:00.000Z'),
    },
    { description: 'One message in a ticket. The team never shows a personal name.' },
  ),
};

// ---------- Operation builder ----------

const AUTH_TEXT = {
  none: 'Public.',
  any: 'Bearer token. Works for suspended and blocked accounts too.',
  active: 'Bearer token, active account.',
  host: 'Bearer token, active account with an approved host application.',
  dev: 'Development server only. Header `x-dev-key`.',
  signed: 'No token: the link signature is the permission.',
  admin: 'Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.',
};

function op({ tag, summary, description, auth = 'active', path = [], query = [], body, multipart, response, example, errors = [], limit, roles }) {
  const codes = [...errors];
  if (['any', 'active', 'host', 'dev', 'admin'].includes(auth)) codes.push('UNAUTHORIZED');
  if (roles && roles.length < ROLES.length) codes.push('FORBIDDEN');
  if (auth === 'active' || auth === 'host') codes.push('ACCOUNT_SUSPENDED', 'ACCOUNT_BLOCKED');
  if (auth === 'host') codes.push('HOST_NOT_APPROVED');
  if (limit) codes.push('TOO_MANY_REQUESTS');
  const unique = [...new Set(codes)].sort((a, b) => ERRORS[a][0] - ERRORS[b][0]);

  const responses = {};
  if (response) {
    responses[200] = response.content
      ? response
      : { description: 'OK', content: { 'application/json': { schema: response, ...(example ? { example } : {}) } } };
  }
  for (const code of unique) {
    const [status, text] = ERRORS[code];
    const r = (responses[status] ??= { description: '', content: { 'application/json': { schema: S('Error'), examples: {} } } });
    r.description += `${r.description ? '; ' : ''}${code}: ${text}`;
    r.content['application/json'].examples[code] = { value: { error: { code, message: text } } };
  }

  const notes = [
    description,
    `**Auth:** ${AUTH_TEXT[auth]}`,
    roles && `**Roles:** ${roles.length < ROLES.length ? roles.map((r) => ROLE_LABELS[r]).join(', ') : 'all admin roles'}.`,
    limit && `**Rate limit:** ${limit}.`,
  ].filter(Boolean);
  const o = {
    tags: [tag],
    summary,
    description: notes.join('\n\n'),
    security: ['any', 'active', 'host'].includes(auth)
      ? [{ bearerAuth: [] }]
      : auth === 'admin'
        ? [{ adminAuth: [] }]
        : auth === 'dev'
          ? [{ devKey: [] }]
          : [],
    'x-auth': auth,
    ...(roles ? { 'x-roles': roles } : {}),
    'x-error-codes': unique,
    responses,
  };
  const params = [
    ...path.map((p) => ({ in: 'path', required: true, ...p })),
    ...query.map((p) => ({ in: 'query', required: false, ...p })),
  ];
  if (params.length) o.parameters = params;
  if (body) o.requestBody = { required: true, content: { 'application/json': { schema: body } } };
  if (multipart) o.requestBody = { required: true, content: { 'multipart/form-data': { schema: multipart } } };
  return o;
}

// Call examples as each action returns them (caller usr_12 calls host usr_5, voice, 4 coins/min, host share 40%).
const callPeerHost = { id: 'usr_5', displayName: 'Maya', avatarUrl: '', isVip: false, level: 12, frame: null, rating: 4.6, ratingCount: 28, hostApprovedAt: '2026-12-01T09:00:00.000Z', popularityScore: 63.4, languages: ['Hindi'], isBoosted: false, photos: [], coverVideoUrl: null, coverThumbUrl: null };
const callPeerCaller = { id: 'usr_12', displayName: 'Asha', avatarUrl: '', isVip: false, level: 1, frame: null };
const callBase = {
  id: 'call_7', type: 'voice', status: 'ringing', ratePerMinute: 4, callerId: 'usr_12', calleeId: 'usr_5',
  coinsCharged: 0, peer: callPeerHost, durationSeconds: 0, endReason: null,
  startedAt: null, endedAt: null, createdAt: '2026-12-11T06:29:52.000Z',
};
const started = { startedAt: '2026-12-11T06:30:00.000Z' };
const callEx = {
  ringing: callBase,
  cancelled: { ...callBase, status: 'cancelled', endReason: 'cancelled', endedAt: '2026-12-11T06:29:58.000Z' },
  acceptedByHost: { ...callBase, ...started, status: 'active', coinsCharged: 4, peer: callPeerCaller, hostEarnings: 2 },
  rejectedByHost: { ...callBase, status: 'rejected', endReason: 'rejected', endedAt: '2026-12-11T06:29:58.000Z', peer: callPeerCaller, hostEarnings: 0 },
  ended: { ...callBase, ...started, status: 'ended', endReason: 'hangup', coinsCharged: 8, durationSeconds: 75, endedAt: '2026-12-11T06:31:15.000Z' },
  matched: {
    ...callBase, ...started, id: 'call_8', type: 'video', status: 'active', ratePerMinute: 6, coinsCharged: 6,
    createdAt: '2026-12-11T06:30:00.000Z',
    rtc: { provider: 'agora', appId: AGORA_APP_ID_EXAMPLE, channel: 'call_8', token: TOKEN_EXAMPLE, uid: 'usr_12', expiresAt: '2026-12-11T07:30:00.000Z' },
  },
};

// Common parameters
const pathId =(prefix, what, name = 'id') => ({
  name,
  description: `${what} id`,
  schema: { type: 'string', pattern: `^${prefix}_[1-9][0-9]*$`, example: `${prefix}_1` },
});
const cursor = { name: 'cursor', description: 'nextCursor from the previous page. Leave out for the first page.', schema: { type: 'string' } };
const limitQ = (max, def) => ({ name: 'limit', description: `Page size, 1-${max}`, schema: { type: 'integer', minimum: 1, maximum: max, default: def } });
const paging = (max = 50, def = 20) => [cursor, limitQ(max, def)];
const phoneFields = {
  countryIso: str('IN', { description: 'ISO country code, 2 letters' }),
  dialCode: str('91', { description: 'Country calling code, digits only (a number is also accepted). Must match countryIso' }),
  phone: str('9876543210', { description: 'Digits only, no leading 0. India: 10 digits starting 6-9. Others: 6-15 digits' }),
};
const fileField = (description) => ({ type: 'string', format: 'binary', description });

// ---------- Paths ----------

const T = {
  public: 'Public',
  auth: 'Auth',
  me: 'Me (account)',
  hostSide: 'Host: verification, availability, earnings',
  hosts: 'Hosts list',
  chat: 'Chat',
  block: 'Block',
  calls: 'Calls',
  match: 'Random match',
  rooms: 'Voice rooms and gifts',
  wallet: 'Coins, wallet and VIP',
  webhooks: 'Webhooks (server to server)',
  reports: 'Reports',
  notifications: 'Notifications',
  legal: 'Legal pages (Terms, Privacy, Guidelines, Host Agreement, Delete account)',
  support: 'Help & Support',
  media: 'Media',
  adminAuth: 'Admin: login',
  adminDashboard: 'Admin: dashboard',
  adminUsers: 'Admin: users',
  adminHosts: 'Admin: hosts and KYC',
  adminPayouts: 'Admin: payouts',
  adminPayments: 'Admin: payments',
  adminSettings: 'Admin: settings, coin packages and gifts',
  adminAdmins: 'Admin: admin accounts',
  adminReports: 'Admin: reports',
  adminSupport: 'Admin: help & support',
  adminNotifications: 'Admin: send notifications',
  adminLegal: 'Admin: legal pages',
  adminLive: 'Admin: live calls and rooms',
  adminAudit: 'Admin: audit log',
  dev: 'Dev only (testing stand-ins)',
};

const paths = {
  '/': { get: op({ tag: T.public, summary: 'API info', auth: 'none', response: obj({ name: str('SJoy API'), version: str('v1'), docs: strOrNull('https://sjoybackend.cyberimpulses.com/docs') }) }) },
  '/health': { get: op({ tag: T.public, summary: 'Health check', auth: 'none', response: obj({ ok: bool(true) }) }) },
  '/config': {
    get: op({
      tag: T.public,
      summary: 'Prices and app settings',
      description: 'Call rates, host share, VIP price and benefits, room fee, and the links to the legal web pages with their versions. Changed by admin.',
      auth: 'none',
      response: S('Config'),
    }),
  },

  // Auth
  '/auth/otp/send': {
    post: op({
      tag: T.auth,
      summary: 'Send login code (OTP)',
      description:
        'Sends a 6-digit code valid for 5 minutes. At most 5 codes per number per hour.\n\n' +
        'Development server: the code is always **123456** (OTP_DEV_CODE) and is printed in the server log; no SMS is sent.',
      auth: 'none',
      body: obj(phoneFields),
      response: obj({ sent: bool(true), expiresInSeconds: int(300) }),
      errors: ['VALIDATION', 'SMS_NOT_CONFIGURED'],
      limit: '20 per hour per IP, plus 5 codes per hour per number',
    }),
  },
  '/auth/otp/verify': {
    post: op({
      tag: T.auth,
      summary: 'Verify code and log in',
      description:
        'Creates the account on first login. After 5 wrong codes, request a new code.\n\n' +
        '**Terms:** show an "I agree to the Terms & Conditions and Privacy Policy" checkbox (links: termsUrl and privacyUrl from GET /config) on the login screen and send `acceptTerms: true`. ' +
        'A **new** number without it gets TERMS_NOT_ACCEPTED (the code stays valid: send it again with the box ticked). ' +
        'An existing account logs in without it; when it is sent, the account accepts the current version (mustAcceptTerms turns false).',
      auth: 'none',
      body: obj(
        {
          ...phoneFields,
          code: str('123456', { description: '6 digits' }),
          acceptTerms: bool(true, { description: 'The Terms checkbox. Needed to create an account' }),
        },
        { optional: ['acceptTerms'] },
      ),
      response: S('Session'),
      errors: ['VALIDATION', 'TERMS_NOT_ACCEPTED', 'OTP_INVALID', 'OTP_EXPIRED', 'ACCOUNT_DELETED'],
      limit: '60 per 15 minutes per IP',
    }),
  },
  '/auth/refresh': {
    post: op({
      tag: T.auth,
      summary: 'Get new tokens',
      description: 'Rotates the refresh token: the old one stops working. Call it when an API returns 401.',
      auth: 'none',
      body: obj({ refreshToken: str('kq3V0y2s7...') }),
      response: S('Tokens'),
      errors: ['VALIDATION', 'UNAUTHORIZED'],
      limit: '60 per 15 minutes per IP',
    }),
  },
  '/auth/logout': {
    post: op({ tag: T.auth, summary: 'Log out this device', description: 'Ends the session and removes its push token.', auth: 'any', response: S('Ok') }),
  },

  // Me
  '/me': {
    get: op({ tag: T.me, summary: 'My account', description: 'Use status to show a suspended/blocked screen.', auth: 'any', response: S('Account') }),
    delete: op({
      tag: T.me,
      summary: 'Delete my account',
      description:
        'Permanent. Works for suspended and blocked accounts too (app-store rule). Ask the user to confirm first and warn that coins and unpaid earnings are lost. ' +
        'At once: every session is logged out, the profile (name, bio, photo, gender) is cleared, calls, the room and a match search end, and the host leaves the host list. ' +
        'Money, call and report records are kept as the law requires, without the name. For 180 days (IT Rules 2021) the phone number, chats, voice notes, KYC documents, payout details and support tickets are kept; ' +
        'then they are erased (chats also leave the other person\'s list). Without the app: POST /account-deletion/code, or the web page /account/delete. ' +
        'An active account frees its phone number at once, so it can sign up again as a new account; ' +
        'a suspended or blocked account keeps its number blocked, also after the 180 days (logging in with it gives ACCOUNT_DELETED). Not possible while a payout request is waiting.',
      auth: 'any',
      response: S('Ok'),
      errors: ['PAYOUT_PENDING'],
      limit: '5 per hour',
    }),
    patch: op({
      tag: T.me,
      summary: 'Update display name / bio / gender',
      description: 'Send only the fields to change. A display name is needed before calls, match, rooms, gifts and the host application.',
      body: obj(
        {
          displayName: str('Asha', { minLength: 1, maxLength: 32, description: 'Trimmed; cannot be blank' }),
          bio: str('Hello there', { maxLength: 160 }),
          gender: genderOrNull('Optional; send null to clear it'),
          languages: {
            type: ['array', 'null'],
            items: { type: 'string', minLength: 2, maxLength: 20 },
            maxItems: 5,
            example: ['Hindi', 'English'],
            description: 'Up to 5; the same language twice (any case) is kept once. null or [] clears them',
          },
        },
        { optional: ['displayName', 'bio', 'gender', 'languages'] },
      ),
      response: S('Account'),
      errors: ['VALIDATION'],
    }),
  },
  '/me/avatar': {
    post: op({
      tag: T.me,
      summary: 'Upload profile photo',
      description: 'JPEG or PNG, max 5 MB. The real file type is checked, not the file name.',
      multipart: obj({ file: fileField('JPEG or PNG image') }),
      response: S('Account'),
      errors: ['VALIDATION'],
    }),
  },
  '/me/age-confirmation': {
    post: op({
      tag: T.me,
      summary: 'Confirm 18+',
      description: 'Needed once before calls, random match, joining rooms, sending gifts and the host application. Sets ageConfirmedAt (asking again keeps the first time).',
      body: obj({ confirmed: { type: 'boolean', const: true, example: true } }),
      response: S('Account'),
      errors: ['VALIDATION'],
    }),
  },
  '/account-deletion/code': {
    post: op({
      tag: T.me,
      summary: 'Account deletion without the app: send a code',
      description:
        'For deleting an account without logging in (the web page `/account/delete` uses the same flow; Play Store asks for one). ' +
        'Sends a 6-digit deletion code by SMS. The answer is the same whether or not the number has an account, so it tells nobody who uses SJoy; ' +
        'a code is sent only when there is an account to delete. A deletion code cannot log in, and a login code cannot delete. ' +
        'Shares the 5-codes-per-hour limit of the number with login.',
      auth: 'none',
      body: obj(phoneFields),
      response: obj({ sent: bool(true), expiresInSeconds: int(300) }),
      errors: ['VALIDATION', 'SMS_NOT_CONFIGURED'],
      limit: '20 per hour per IP, plus 5 codes per hour per number',
    }),
  },
  '/account-deletion/confirm': {
    post: op({
      tag: T.me,
      summary: 'Account deletion without the app: delete',
      description:
        'Deletes the account of the number, exactly like DELETE /me (also suspended and blocked accounts). ' +
        'Checked before the code is used up: a pending payout gives PAYOUT_PENDING and the same code works again once it is settled.',
      auth: 'none',
      body: obj({
        ...phoneFields,
        code: str('123456', { description: '6 digits, from POST /account-deletion/code' }),
        confirm: { type: 'boolean', const: true, example: true, description: 'The user confirmed: the account is deleted now, coins and unpaid earnings are lost' },
      }),
      response: obj({ ok: { type: 'boolean', const: true, example: true }, deletedAt: time('2026-12-18T12:30:00.000Z') }),
      errors: ['VALIDATION', 'OTP_INVALID', 'OTP_EXPIRED', 'NOT_FOUND', 'PAYOUT_PENDING'],
      limit: '60 per 15 minutes per IP',
    }),
  },
  '/me/terms-acceptance': {
    post: op({
      tag: T.me,
      summary: 'Accept the current Terms',
      description:
        'For an account with mustAcceptTerms true (new Terms were published): show the Terms page with an "I agree" button and call this. ' +
        'Accepting a version the account already accepted keeps the first time. Works for suspended accounts too.',
      auth: 'any',
      body: obj({ accepted: { type: 'boolean', const: true, example: true } }),
      response: S('Account'),
      errors: ['VALIDATION'],
    }),
  },
  '/me/device': {
    put: op({
      tag: T.me,
      summary: 'Save push (FCM) token',
      description:
        'Call after login, on every app start, and whenever Firebase gives a new token (onTokenRefresh). One token per login: a new one replaces ' +
        'the old one. If another account used this token before (same phone), it moves to you. Works for suspended accounts too. ' +
        'Logout removes it, and only logged-in devices get push.',
      auth: 'any',
      body: obj({ token: str('fcm-token-from-firebase', { minLength: 1, maxLength: 512 }), platform: oneOfStr(['android', 'ios']) }),
      response: S('Ok'),
      errors: ['VALIDATION'],
      limit: '60 per hour (with delete)',
    }),
    delete: op({
      tag: T.me,
      summary: 'Stop push to this device',
      description: 'Removes the token of this login, e.g. when the user turns notifications off. No need to call it before logout: logout does it.',
      auth: 'any',
      response: S('Ok'),
      limit: '60 per hour (with save)',
    }),
  },
  '/me/settings': {
    get: op({
      tag: T.me,
      summary: 'Push settings',
      description: 'Load on the Settings screen and after login. Defaults: both true.',
      auth: 'any',
      response: S('UserSettings'),
      example: { pushEnabled: true, messagePreview: true },
    }),
    patch: op({
      tag: T.me,
      summary: 'Change push settings',
      description:
        'Send any of the keys; the answer has all of them. An unknown key is a VALIDATION error that names it. ' +
        'On an error, put the switch back. Other settings (online status, read receipts, private profile) do not exist: no feature uses them.',
      body: obj(
        { pushEnabled: bool(false), messagePreview: bool(true) },
        { optional: ['pushEnabled', 'messagePreview'] },
      ),
      response: S('UserSettings'),
      example: { pushEnabled: false, messagePreview: true },
      errors: ['VALIDATION'],
      limit: '30 per minute',
    }),
  },
  '/me/activity': {
    get: op({
      tag: T.me,
      summary: 'Open call and room',
      description:
        'What is still open for you: your ringing or active call, and the live room you host or listen in. Call it on app start, ' +
        'when the app comes back from the background and after the socket reconnects. If something is open that the app is not ' +
        'showing (it crashed or was closed), take the user back to it, or end it: `POST /calls/{id}/end`, `POST /rooms/{id}/end` ' +
        '(roomRole host) or `POST /rooms/{id}/leave` (roomRole listener). Until then a host shows busy and gets no calls.',
      auth: 'any',
      response: obj({
        call: { ...orNull(S('Call')), description: 'null when no call is ringing or active' },
        room: { ...orNull(S('Room')), description: 'null when you are in no live room' },
        roomRole: { type: ['string', 'null'], enum: ['host', 'listener', null], example: 'host', description: 'null when room is null' },
      }),
    }),
  },

  // Host side
  '/host/verification': {
    post: op({
      tag: T.hostSide,
      summary: 'Apply to become a host',
      description:
        'Allowed when your host status is none or rejected, you have a display name and you confirmed 18+. ' +
        'Show the Host Agreement (hostAgreementUrl in GET /config) with an "I agree" checkbox; without it the answer is VALIDATION ("Please accept the Host Agreement to apply"). ' +
        'Documents are stored privately (never public). An admin approves or rejects; the app then gets the socket event host.verification.',
      multipart: obj(
        {
          fullName: str('Maya Rao', { minLength: 2, maxLength: 64, description: 'Name as on the ID' }),
          age: int(24, { minimum: 18, maximum: 80 }),
          gender: oneOfStr(GENDERS, 'female', { description: 'Optional' }),
          agreementAccepted: str('true', { description: 'The Host Agreement checkbox: "true" (also accepted: "1", "on")' }),
          identity: fileField('ID document: JPEG, PNG or PDF, max 8 MB'),
          ageProof: fileField('Age proof: JPEG, PNG or PDF, max 8 MB'),
        },
        { optional: ['gender'] },
      ),
      response: S('Verification'),
      errors: ['VALIDATION', 'ALREADY_PENDING', 'ALREADY_APPROVED', 'PROFILE_INCOMPLETE', 'AGE_NOT_CONFIRMED'],
    }),
    get: op({ tag: T.hostSide, summary: 'My host application status', response: S('Verification') }),
  },
  '/host/agreement-acceptance': {
    post: op({
      tag: T.hostSide,
      summary: 'Accept the current Host Agreement',
      description:
        'When GET /host/verification has mustAcceptAgreement true (SJoy published a new Host Agreement): show it with an "I agree" button and call this. ' +
        'INVALID_STATE without a pending or approved application (the agreement is accepted with the form).',
      body: obj({ accepted: { type: 'boolean', const: true, example: true } }),
      response: S('Verification'),
      errors: ['VALIDATION', 'INVALID_STATE'],
    }),
  },
  '/host/availability': {
    patch: op({
      tag: T.hostSide,
      summary: 'Go online / offline',
      description: 'Only online or offline. While in a call or live room the server shows busy.',
      auth: 'host',
      body: obj({ availability: oneOfStr(['online', 'offline']) }),
      response: S('Account'),
      errors: ['VALIDATION'],
    }),
  },
  '/host/earnings': {
    get: op({
      tag: T.hostSide,
      summary: 'Earnings balance and history',
      description: 'today and thisMonth are in IST. Items are earning rows, newest first.',
      auth: 'host',
      query: paging(),
      response: page(S('EarningItem'), { earningsBalance: int(1240), today: int(36), thisMonth: int(980) }),
      errors: ['VALIDATION'],
    }),
  },
  '/host/payouts': {
    post: op({
      tag: T.hostSide,
      summary: 'Request a payout',
      description: 'The coins leave the earnings balance at once. If admin rejects, they come back. Bank/UPI details are stored encrypted.',
      auth: 'host',
      body: {
        oneOf: [
          obj({ coins: int(500, { minimum: 1 }), method: { type: 'string', const: 'upi', example: 'upi' }, details: obj({ vpa: str('maya@okaxis') }) }),
          obj({
            coins: int(500, { minimum: 1 }),
            method: { type: 'string', const: 'bank', example: 'bank' },
            details: obj({
              accountName: str('Maya Rao', { maxLength: 80 }),
              accountNumber: str('123456789012', { description: '9-18 digits' }),
              ifsc: str('HDFC0001234', { description: '4 letters, 0, 6 letters/digits' }),
            }),
          }),
        ],
      },
      response: S('Payout'),
      errors: ['VALIDATION', 'INSUFFICIENT_COINS'],
    }),
    get: op({ tag: T.hostSide, summary: 'My payout requests', description: 'Newest first, last 100.', auth: 'host', response: obj({ items: arr(S('Payout')) }) }),
  },

  '/host/media': {
    get: op({
      tag: T.hostSide,
      summary: 'My photos and cover video',
      description: 'Everything you uploaded, also pending and rejected items (with the reason). Photos in your order (main first), then videos. Only approved items show to users.',
      auth: 'host',
      response: obj({ items: arr(S('Media')) }),
    }),
    post: op({
      tag: T.hostSide,
      summary: 'Upload a photo or the cover video',
      description:
        'Every upload waits for SJoy to approve it (a rejection comes as a media.rejected push with the reason). ' +
        'Photos: JPG, PNG or WebP up to 10 MB; at most hostMaxPhotos (GET /config), pending ones count, rejected ones do not (MEDIA_LIMIT). New photos go last. ' +
        'Video: MP4, MOV, 3GP, WebM or MKV up to 100 MB and coverVideoMaxSeconds + 1 s (VIDEO_TOO_LONG); the server makes a 720p H.264 MP4 and a poster frame, which takes a few seconds. ' +
        'One video waits at a time (MEDIA_LIMIT); once approved it replaces your old cover video. VIDEO_PROCESSING_UNAVAILABLE: the server cannot process videos right now.',
      auth: 'host',
      multipart: obj({ kind: oneOfStr(['photo', 'video']), file: fileField('The photo or video') }),
      response: obj({ item: S('Media') }),
      errors: ['VALIDATION', 'MEDIA_LIMIT', 'VIDEO_TOO_LONG', 'UNSUPPORTED_FORMAT', 'VIDEO_PROCESSING_UNAVAILABLE'],
      limit: '30 per hour',
    }),
  },
  '/host/media/order': {
    put: op({
      tag: T.hostSide,
      summary: 'Reorder photos',
      description: 'Your photo ids in the new order; the first is the main photo. Photos you leave out keep their order after these.',
      auth: 'host',
      body: obj({ ids: arr(id('med', 7), { minItems: 1, maxItems: 50 }) }),
      response: obj({ items: arr(S('Media')) }),
      errors: ['VALIDATION', 'NOT_FOUND'],
    }),
  },
  '/host/media/{id}': {
    delete: op({ tag: T.hostSide, summary: 'Delete a photo or video', description: 'Any status. The file is removed.', auth: 'host', path: [pathId('med', 'Media')], response: S('Ok'), errors: ['NOT_FOUND'] }),
  },

  // Hosts list
  '/hosts': {
    get: op({
      tag: T.hosts,
      summary: 'Browse hosts',
      description:
        'Without feed: online first, then busy, then offline. Hides yourself and anyone blocked either way. Filters can be combined; an empty value means no filter. ' +
        'The socket event host.availability tells you when a host turns online, busy or offline.\n\n' +
        '**Tabs (feed):** `live` online now (boosted, then by popularity); `foryou` online first, then busy, then offline, each boosted first and then by popularityScore; ' +
        '`popular` hosts approved more than newHostDays ago, boosted first, then by popularityScore; `new` hosts approved in the last newHostDays days, newest first. ' +
        'The order changes every few minutes, so a feed cursor is a position: a host may appear on two pages; drop duplicates by id.',
      query: [
        { name: 'feed', description: 'A home tab (see above). Leave out for the plain list', schema: oneOfStr(['live', 'foryou', 'popular', 'new'], 'foryou') },
        { name: 'availability', description: 'Only this availability', schema: oneOfStr(['online', 'offline', 'busy']) },
        { name: 'gender', description: 'Only this gender (hosts who did not give one are left out)', schema: oneOfStr(GENDERS) },
        { name: 'q', description: 'Search: part of the display name, any case (max 32 characters)', schema: str('may', { maxLength: 32 }) },
        ...paging(),
      ],
      response: page(S('HostItem')),
      errors: ['VALIDATION'],
    }),
  },
  '/hosts/favorites': {
    get: op({
      tag: T.hosts,
      summary: 'My favorite hosts',
      description: 'Newest saved first. Hosts hidden right now (blocked, suspended, no longer a host) are left out but stay saved.',
      query: paging(),
      response: page(S('HostItem')),
      errors: ['VALIDATION'],
    }),
  },
  '/hosts/{id}': {
    get: op({
      tag: T.hosts,
      summary: 'Host profile',
      description: 'The host list item (photos, cover video, rating, level...) plus totalCalls. Your own host profile works too (preview).',
      path: [pathId('usr', 'Host user')],
      response: S('HostProfile'),
      errors: ['NOT_FOUND'],
    }),
  },
  '/hosts/{id}/favorite': {
    post: op({
      tag: T.hosts,
      summary: 'Add host to favorites',
      description: 'Saving again is fine.',
      path: [pathId('usr', 'Host user')],
      response: S('FavoriteState'),
      errors: ['VALIDATION', 'NOT_FOUND'],
      limit: '60 per minute (with remove)',
    }),
    delete: op({
      tag: T.hosts,
      summary: 'Remove host from favorites',
      description: 'Removing one that is not saved is fine.',
      path: [pathId('usr', 'Host user')],
      response: S('FavoriteState'),
      errors: ['NOT_FOUND'],
      limit: '60 per minute (with add)',
    }),
  },

  // Chat
  '/conversations': {
    get: op({
      tag: T.chat,
      summary: 'My chats',
      description: 'Most recent activity first. Chats without messages and blocked chats are not listed.',
      query: paging(),
      response: page(S('Conversation')),
      errors: ['VALIDATION'],
    }),
    post: op({
      tag: T.chat,
      summary: 'Open a chat with a user',
      description: 'Returns the existing chat or creates it (lastMessage is null for a new one).',
      body: obj({ userId: id('usr', 5) }),
      response: S('Conversation'),
      errors: ['VALIDATION', 'NOT_FOUND', 'USER_BLOCKED'],
      limit: '30 per minute',
    }),
  },
  '/conversations/{id}/messages': {
    get: op({
      tag: T.chat,
      summary: 'Messages of a chat',
      description: 'Newest first.',
      path: [pathId('cnv', 'Conversation')],
      query: paging(100, 30),
      response: page(S('Message')),
      errors: ['VALIDATION', 'NOT_FOUND', 'FORBIDDEN'],
    }),
    post: op({
      tag: T.chat,
      summary: 'Send a text message',
      description: 'Both users get the `chat.message` socket event; the other user also gets a push.',
      path: [pathId('cnv', 'Conversation')],
      body: obj({ type: { type: 'string', const: 'text', example: 'text' }, text: str('See you at 8?', { minLength: 1, maxLength: 2000, description: 'Cannot be blank' }) }),
      response: S('Message'),
      errors: ['VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'USER_BLOCKED'],
      limit: '60 per minute',
    }),
  },
  '/conversations/{id}/voice-notes': {
    post: op({
      tag: T.chat,
      summary: 'Send a voice note',
      description: 'm4a or aac, max 60 seconds, max 5 MB. voiceUrl in the reply is a signed link valid 24 hours.',
      path: [pathId('cnv', 'Conversation')],
      multipart: obj({ file: fileField('m4a or aac audio') }),
      response: S('Message'),
      errors: ['VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'USER_BLOCKED'],
      limit: '20 per minute',
    }),
  },
  '/conversations/{id}/read': {
    post: op({ tag: T.chat, summary: 'Mark chat as read', path: [pathId('cnv', 'Conversation')], response: S('Ok'), errors: ['NOT_FOUND', 'FORBIDDEN'] }),
  },

  // Block
  '/users/blocked': {
    get: op({
      tag: T.block,
      summary: 'People you blocked',
      description: 'Only people you blocked, not who blocked you; newest block first. Use it for Settings → Blocked users (it survives reinstalls). Unblock with DELETE /users/{id}/block.',
      query: paging(100, 50),
      response: page(S('BlockedUser')),
      example: { items: [{ id: 'usr_702', displayName: 'Ria', avatarUrl: '', isVip: false, blockedAt: '2026-12-18T10:00:00.000Z' }], nextCursor: null },
      errors: ['VALIDATION'],
    }),
  },
  '/users/{id}/block': {
    post: op({
      tag: T.block,
      summary: 'Block a user',
      description: 'Hides chats and hosts both ways, and stops messages and calls between you.',
      path: [pathId('usr', 'User')],
      response: S('Ok'),
      errors: ['VALIDATION', 'NOT_FOUND'],
      limit: '30 per minute (with unblock)',
    }),
    delete: op({ tag: T.block, summary: 'Unblock a user', path: [pathId('usr', 'User')], response: S('Ok'), errors: ['VALIDATION', 'NOT_FOUND'], limit: '30 per minute (with block)' }),
  },

  // Calls
  '/calls': {
    get: op({ tag: T.calls, summary: 'Call history', description: 'Calls you made or received, newest first.', query: paging(), response: page(S('Call')), errors: ['VALIDATION'] }),
    post: op({
      tag: T.calls,
      summary: 'Call a host',
      description:
        'Starts a ringing call; nothing is charged yet. The host gets `call.incoming` and a push. ' +
        'Unanswered after 30 s it becomes missed. You need coins for at least one minute.\n\n' +
        'Billing: minute 1 is charged when the host accepts, then each minute at its start. ' +
        'If the next minute cannot be paid the call ends with endReason insufficient_coins (`call.low_balance` comes first).',
      body: obj({ calleeId: id('usr', 5), type: oneOfStr(['voice', 'video']) }),
      response: S('Call'),
      example: callEx.ringing,
      errors: ['VALIDATION', 'AGE_NOT_CONFIRMED', 'PROFILE_INCOMPLETE', 'NOT_FOUND', 'HOST_NOT_APPROVED', 'USER_BLOCKED', 'ALREADY_IN_CALL', 'HOST_UNAVAILABLE', 'INSUFFICIENT_COINS'],
      limit: '20 per minute',
    }),
  },
  '/calls/{id}': {
    get: op({ tag: T.calls, summary: 'Call details', path: [pathId('call', 'Call')], response: S('Call'), errors: ['NOT_FOUND', 'FORBIDDEN'] }),
  },
  '/calls/{id}/cancel': {
    post: op({ tag: T.calls, summary: 'Cancel (caller, while ringing)', path: [pathId('call', 'Call')], response: S('Call'), example: callEx.cancelled, errors: ['NOT_FOUND', 'FORBIDDEN', 'INVALID_STATE'] }),
  },
  '/calls/{id}/end': {
    post: op({
      tag: T.calls,
      summary: 'Hang up / cut (either side, any state)',
      description:
        'Use it for every cut button. Active: the call ends (endReason hangup) and both sides get `call.ended`. ' +
        'Ringing: the caller cancels (both get `call.ended`) or the host rejects (the caller gets `call.rejected`). ' +
        'Already over: returns the call as it is, so calling it twice is safe.',
      path: [pathId('call', 'Call')],
      response: S('Call'),
      example: callEx.ended,
      errors: ['NOT_FOUND', 'FORBIDDEN'],
    }),
  },
  '/calls/{id}/rtc': {
    post: op({ tag: T.calls, summary: 'Voice/video connection details', description: 'Agora details for you in this call (see the Rtc schema). Only for an active call. Ask again to renew the token before it expires.', path: [pathId('call', 'Call')], response: S('Rtc'), errors: ['NOT_FOUND', 'FORBIDDEN', 'INVALID_STATE'] }),
  },
  '/calls/{id}/rating': {
    post: op({
      tag: T.calls,
      summary: 'Rate the host (caller)',
      description:
        'Once per call, by the caller only (NOT_FOUND for anyone else), after the call ended and if it lasted at least ratingMinCallSeconds (CALL_TOO_SHORT). ' +
        'The host rating (HostItem.rating) updates at once; popularity within 15 minutes.',
      path: [pathId('call', 'Call')],
      body: obj({ stars: int(4, { minimum: 1, maximum: 5 }), comment: str('Nice talk', { maxLength: 300 }) }, { optional: ['comment'] }),
      response: S('CallRating'),
      errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE', 'CALL_TOO_SHORT', 'ALREADY_RATED'],
      limit: '20 per minute',
    }),
  },
  '/calls/{id}/accept': {
    post: op({
      tag: T.calls,
      summary: 'Accept (host)',
      description: 'Charges minute 1 and makes the call active; the caller gets `call.accepted`. 402 means the caller could not pay (the call ends); 409 means it already stopped ringing.',
      auth: 'host',
      path: [pathId('call', 'Call')],
      response: S('Call'),
      example: callEx.acceptedByHost,
      errors: ['NOT_FOUND', 'FORBIDDEN', 'INVALID_STATE', 'INSUFFICIENT_COINS'],
    }),
  },
  '/calls/{id}/reject': {
    post: op({ tag: T.calls, summary: 'Reject (host)', description: 'The caller gets `call.rejected`.', auth: 'host', path: [pathId('call', 'Call')], response: S('Call'), example: callEx.rejectedByHost, errors: ['NOT_FOUND', 'FORBIDDEN', 'INVALID_STATE'] }),
  },

  // Random match
  '/match/start': {
    post: op({
      tag: T.match,
      summary: 'Start / poll a random video match',
      description:
        'Returns an offer (a random online host, valid 20 s) or `searching`. While searching, call this again every ~3 s. ' +
        'While an offer is valid, calling again returns the same offer. Needs coins for one video minute.',
      response: { oneOf: [S('MatchOffered'), S('MatchSearching')] },
      errors: ['AGE_NOT_CONFIRMED', 'PROFILE_INCOMPLETE', 'INSUFFICIENT_COINS', 'ALREADY_IN_CALL'],
      limit: '60 per minute (start, accept and skip together)',
    }),
  },
  '/match/accept': {
    post: op({
      tag: T.match,
      summary: 'Accept the offer',
      description: 'Creates an active video call and charges minute 1. The host gets `match.accepted`. Same billing as calls.',
      body: obj({ offerId: id('off', 9) }),
      response: S('CallWithRtc'),
      example: callEx.matched,
      errors: ['VALIDATION', 'NOT_FOUND', 'AGE_NOT_CONFIRMED', 'PROFILE_INCOMPLETE', 'OFFER_EXPIRED', 'ALREADY_IN_CALL', 'INSUFFICIENT_COINS'],
      limit: '60 per minute (start, accept and skip together)',
    }),
  },
  '/match/skip': {
    post: op({
      tag: T.match,
      summary: 'Skip to the next host',
      description: 'A skipped host is not offered again in this search.',
      body: obj({ offerId: id('off', 9) }),
      response: { oneOf: [S('MatchOffered'), S('MatchSearching')] },
      errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE', 'INSUFFICIENT_COINS'],
      limit: '60 per minute (start, accept and skip together)',
    }),
  },
  '/match/decline': {
    post: op({ tag: T.match, summary: 'Decline and stop searching', body: obj({ offerId: id('off', 9) }), response: S('MatchLeft'), errors: ['VALIDATION', 'NOT_FOUND'] }),
  },
  '/match/cancel': {
    post: op({ tag: T.match, summary: 'Stop searching', response: S('MatchLeft') }),
  },

  // Rooms
  '/rooms': {
    get: op({ tag: T.rooms, summary: 'Live voice rooms', description: 'Newest first. Rooms of a host blocked either way are hidden.', query: paging(), response: page(S('Room')), errors: ['VALIDATION'] }),
    post: op({
      tag: T.rooms,
      summary: 'Start a room (host)',
      description:
        'Starts live and free (entryFee 0); only an admin makes a room paid. One live room per host, and not while in a call (ALREADY_IN_CALL); ' +
        'the host shows busy until it ends. The host speaks, and listeners the host puts on a stage seat. Your sockets join the room channel by themselves. ' +
        'A room with no listener for 30 minutes (since it started, or since the last listener left) ends by itself: `room.ended` with reason "empty". ' +
        'A notice with a phone number or a link gives MESSAGE_BLOCKED.',
      auth: 'host',
      body: obj(
        { name: str('Night talk', { minLength: 1, maxLength: 32 }), notice: strOrNull('Be kind, no spam', { maxLength: 200, description: 'Pinned announcement; optional' }) },
        { optional: ['notice'] },
      ),
      response: S('RoomDetail'),
      errors: ['VALIDATION', 'AGE_NOT_CONFIRMED', 'PROFILE_INCOMPLETE', 'ALREADY_IN_CALL', 'MESSAGE_BLOCKED'],
      limit: '30 per minute (with join)',
    }),
  },
  '/rooms/{id}': {
    get: op({
      tag: T.rooms,
      summary: 'Room with seats, listeners and top gifters',
      description: 'Show entryFee and free seats before joining. NOT_FOUND when the room has ended or the host and you blocked each other. seatRequests are filled only for the host.',
      path: [pathId('room', 'Room')],
      response: S('RoomDetail'),
      errors: ['NOT_FOUND'],
    }),
    patch: op({
      tag: T.rooms,
      summary: 'Change the notice (room host)',
      description: 'Only this room\'s host. null or "" clears it. Blocked words show as ***; a phone number or link gives MESSAGE_BLOCKED. Everyone in the room gets `room.updated` with the notice.',
      path: [pathId('room', 'Room')],
      body: obj({ notice: strOrNull('Be kind, no spam', { maxLength: 200 }) }),
      response: S('RoomDetail'),
      errors: ['VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'ROOM_ENDED', 'MESSAGE_BLOCKED'],
      limit: '30 per minute',
    }),
  },
  '/rooms/{id}/join': {
    post: op({
      tag: T.rooms,
      summary: 'Join as listener',
      description:
        'Paid rooms charge entryFee on every join, after the seat is saved; if the charge fails you are not in the room. No refund when you leave or the room ends. ' +
        'Leave and join again = charged again. Joining again while inside charges nothing (coinsCharged 0). A listener is in one room at a time: joining leaves the other room. ' +
        'Your sockets join the room channel by themselves. Someone removed by the host cannot rejoin (FORBIDDEN), and the host cannot join their own room (FORBIDDEN). ' +
        'With a listener limit: ROOM_FULL when every seat is taken (VIP would not help); VIP_SEATS_ONLY when only the vipSeats kept for VIP members are free ' +
        'and you are not VIP (show a "Become VIP" button, GET /vip). VIP members can take those seats (VIP priority access). ' +
        'USER_BLOCKED when the host and you blocked each other.',
      path: [pathId('room', 'Room')],
      response: S('RoomJoined'),
      errors: ['NOT_FOUND', 'ROOM_ENDED', 'ROOM_FULL', 'VIP_SEATS_ONLY', 'FORBIDDEN', 'USER_BLOCKED', 'AGE_NOT_CONFIRMED', 'PROFILE_INCOMPLETE', 'INSUFFICIENT_COINS'],
      limit: '30 per minute (with create)',
    }),
  },
  '/rooms/{id}/leave': {
    post: op({ tag: T.rooms, summary: 'Leave the room', path: [pathId('room', 'Room')], response: S('Ok'), errors: ['NOT_FOUND'] }),
  },
  '/rooms/{id}/rtc': {
    post: op({ tag: T.rooms, summary: 'Room audio connection details', description: 'Agora details for this room (see RoomRtc). The host gets role "host", someone on a stage seat "speaker" (both broadcast), other listeners "audience" (subscribe only). Ask again after room.seats moves you on or off a seat, and to renew the token before it expires.', path: [pathId('room', 'Room')], response: S('RoomRtc'), errors: ['NOT_FOUND', 'ROOM_ENDED', 'FORBIDDEN'] }),
  },
  '/rooms/{id}/gifts': {
    post: op({
      tag: T.rooms,
      summary: 'Send a gift',
      description:
        'Listeners inside the room and the room host can send. The recipient is the room host (default) or an approved host on a stage seat; nobody else ' +
        '(and not yourself) can receive (VALIDATION). price x count coins are charged and the recipient earns the host share, in one step. ' +
        'VALIDATION when the gift is unknown or hidden. Everyone in the room gets `room.gift` (with topGifters and seats), and the gift shows in the room chat.',
      path: [pathId('room', 'Room')],
      body: obj(
        {
          giftId: id('gft', 1),
          recipientId: { ...id('usr', 5), type: ['string', 'null'], description: 'The room host (default) or an approved host on a seat' },
          count: int(1, { minimum: 1, maximum: 99, description: 'How many; default 1' }),
        },
        { optional: ['recipientId', 'count'] },
      ),
      response: S('GiftSent'),
      errors: ['VALIDATION', 'NOT_FOUND', 'ROOM_ENDED', 'FORBIDDEN', 'AGE_NOT_CONFIRMED', 'PROFILE_INCOMPLETE', 'INSUFFICIENT_COINS'],
      limit: '60 per minute',
    }),
  },
  '/rooms/{id}/seats/request': {
    post: op({
      tag: T.rooms,
      summary: 'Ask for a stage seat (listener)',
      description: 'A listener inside the room asks for a seat (any, or a free unlocked one). Asking again replaces the earlier request. The host gets `room.seat_request`.',
      path: [pathId('room', 'Room')],
      body: obj({ seat: intOrNull(null, { minimum: 0, description: 'A seat number; leave out or null for any' }) }, { optional: ['seat'] }),
      response: S('SeatsResult'),
      errors: ['VALIDATION', 'NOT_FOUND', 'ROOM_ENDED', 'FORBIDDEN', 'INVALID_STATE'],
      limit: '60 per minute (all seat routes)',
    }),
  },
  '/rooms/{id}/seats/request/cancel': {
    post: op({ tag: T.rooms, summary: 'Cancel my seat request', description: 'Fine when there is none. The host gets `room.seat_request_cancelled`.', path: [pathId('room', 'Room')], response: S('SeatsResult'), errors: ['NOT_FOUND'], limit: '60 per minute (all seat routes)' }),
  },
  '/rooms/{id}/seats/approve': {
    post: op({
      tag: T.rooms,
      summary: 'Put a listener on a seat (room host)',
      description:
        'Approves a request, or invites a listener straight onto a seat. Seat: the one given (must be free and unlocked), else the one requested if still free, else the first free one. ' +
        'Everyone gets `room.seats`; the speaker\'s app then asks POST /rooms/{id}/rtc again for a publisher token.',
      path: [pathId('room', 'Room')],
      body: obj({ userId: id('usr', 12), seat: intOrNull(null, { minimum: 0 }) }, { optional: ['seat'] }),
      response: S('SeatsResult'),
      errors: ['VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'ROOM_ENDED', 'INVALID_STATE'],
      limit: '60 per minute (all seat routes)',
    }),
  },
  '/rooms/{id}/seats/leave': {
    post: op({ tag: T.rooms, summary: 'Leave my seat (keep listening)', description: 'Also drops a waiting request. Leaving the room, being removed, or the room ending frees the seat too.', path: [pathId('room', 'Room')], response: S('SeatsResult'), errors: ['NOT_FOUND'], limit: '60 per minute (all seat routes)' }),
  },
  '/rooms/{id}/seats/{seat}/mute': {
    post: op({
      tag: T.rooms,
      summary: 'Mute or unmute a seat',
      description: 'The host mutes or unmutes any speaker (then mutedByHost); a speaker mutes or unmutes themselves, but cannot unmute after the host muted them (FORBIDDEN). The app turns the mic off for a muted seat.',
      path: [pathId('room', 'Room'), { name: 'seat', description: 'Seat number', schema: { type: 'integer', minimum: 0, example: 0 } }],
      body: obj({ muted: bool(true) }),
      response: S('SeatsResult'),
      errors: ['VALIDATION', 'NOT_FOUND', 'ROOM_ENDED', 'FORBIDDEN', 'INVALID_STATE'],
      limit: '60 per minute (all seat routes)',
    }),
  },
  '/rooms/{id}/seats/{seat}/remove': {
    post: op({ tag: T.rooms, summary: 'Take a speaker off a seat (room host)', description: 'They keep listening.', path: [pathId('room', 'Room'), { name: 'seat', description: 'Seat number', schema: { type: 'integer', minimum: 0, example: 0 } }], response: S('SeatsResult'), errors: ['NOT_FOUND', 'FORBIDDEN', 'ROOM_ENDED', 'INVALID_STATE'], limit: '60 per minute (all seat routes)' }),
  },
  '/rooms/{id}/seats/{seat}/lock': {
    post: op({
      tag: T.rooms,
      summary: 'Lock or unlock a seat (room host)',
      description: 'Only an empty seat can be locked (INVALID_STATE otherwise). Nobody can take a locked seat.',
      path: [pathId('room', 'Room'), { name: 'seat', description: 'Seat number', schema: { type: 'integer', minimum: 0, example: 0 } }],
      body: obj({ locked: bool(true) }),
      response: S('SeatsResult'),
      errors: ['VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'ROOM_ENDED', 'INVALID_STATE'],
      limit: '60 per minute (all seat routes)',
    }),
  },
  '/rooms/{id}/messages': {
    get: op({
      tag: T.rooms,
      summary: 'Room chat history',
      description: 'For the host and listeners inside (FORBIDDEN otherwise). Newest first, 50 a page; text, gift, join and system entries. Messages SJoy deleted are left out.',
      path: [pathId('room', 'Room')],
      query: paging(50, 50),
      response: page(S('RoomMessage')),
      errors: ['VALIDATION', 'NOT_FOUND', 'ROOM_ENDED', 'FORBIDDEN'],
    }),
    post: op({
      tag: T.rooms,
      summary: 'Send a chat message',
      description:
        'The host and listeners inside. At most 300 characters and one message a second (TOO_MANY_REQUESTS). Blocked words show as ***. ' +
        'Phone numbers and links are refused (MESSAGE_BLOCKED). CHAT_MUTED when SJoy muted you in this room. Everyone in the room gets `room.message`.',
      path: [pathId('room', 'Room')],
      body: obj({ text: str('Hello everyone', { minLength: 1, maxLength: 300 }) }),
      response: obj({ message: S('RoomMessage') }),
      errors: ['VALIDATION', 'NOT_FOUND', 'ROOM_ENDED', 'FORBIDDEN', 'CHAT_MUTED', 'MESSAGE_BLOCKED'],
      limit: '40 per minute, and one a second',
    }),
  },
  '/rooms/{id}/listeners/{userId}/remove': {
    post: op({
      tag: T.rooms,
      summary: 'Remove a listener (room host)',
      description: 'Only this room\'s host (FORBIDDEN for anyone else). The removed listener cannot join this room again. Everyone in the room gets `room.listener_left` with removed true.',
      path: [pathId('room', 'Room'), pathId('usr', 'Listener user', 'userId')],
      response: obj({ ok: bool(true), listenerCount: int(3) }),
      errors: ['NOT_FOUND', 'FORBIDDEN', 'ROOM_ENDED'],
    }),
  },
  '/rooms/{id}/end': {
    post: op({ tag: T.rooms, summary: 'End the room (room host)', description: 'Only this room\'s host (FORBIDDEN for anyone else). Everyone gets `room.ended` with reason "host_ended" and is taken out. Entry fees are not refunded. Ending an ended room just returns it.', path: [pathId('room', 'Room')], response: S('Room'), errors: ['NOT_FOUND', 'FORBIDDEN'] }),
  },
  '/gifts': {
    get: op({ tag: T.rooms, summary: 'Gift catalogue', response: obj({ items: arr(S('Gift')) }) }),
  },

  // Wallet
  '/coin-packages': {
    get: op({ tag: T.wallet, summary: 'Coin packages', response: obj({ items: arr(S('CoinPackage')) }) }),
  },
  '/payments/orders': {
    post: op({
      tag: T.wallet,
      summary: 'Create a payment order',
      description:
        'Creates a pending order (it also shows as a pending wallet row) and its Razorpay order. The price always comes from the server. ' +
        'Open Razorpay Checkout with `providerPayload`. On Checkout success send its result to `POST /payments/orders/{id}/confirm`, ' +
        'then poll `GET /payments/orders/{id}` until paid. Coins or VIP days are added only when Razorpay confirms the payment ' +
        '(webhook, confirm or the server\'s own check every 5 minutes), never because the app says so; then the user also gets a push ' +
        '(type wallet.credit or vip). Without Razorpay keys (dev) provider is pending: use POST /dev/payments/orders/{id}/mark-paid. ' +
        'An order nobody pays for fails after 24 hours. purpose vip works like POST /vip/orders.',
      body: obj({ purpose: oneOfStr(['coins', 'vip']), packageId: id('pkg', 2, { description: 'Required when purpose is coins' }) }, { optional: ['packageId'] }),
      response: S('Order'),
      errors: ['VALIDATION', 'PAYMENT_PROVIDER_ERROR'],
      limit: '20 per hour (with VIP orders)',
    }),
  },
  '/payments/orders/{id}': {
    get: op({
      tag: T.wallet,
      summary: 'Order status',
      description: 'Poll after payment (every 2-3 s, up to about a minute) until status is paid. While pending, providerPayload can reopen Checkout.',
      path: [pathId('ord', 'Order')],
      response: S('Order'),
      errors: ['NOT_FOUND'],
    }),
  },
  '/payments/orders/{id}/confirm': {
    post: op({
      tag: T.wallet,
      summary: 'Send the Razorpay Checkout result',
      description:
        'Call it from the Checkout success callback with the three values Razorpay returned. The server checks the signature and asks Razorpay ' +
        'whether the payment was captured; if so the order is paid in this response. If not yet (rare), it stays pending and the webhook ' +
        'finishes it: keep polling. Already paid: returns the order, so repeating it is safe.',
      path: [pathId('ord', 'Order')],
      body: obj({
        razorpay_order_id: str('order_NRx1y2z3', { description: 'PaymentSuccessResponse.orderId' }),
        razorpay_payment_id: str('pay_NRa1b2c3', { description: 'PaymentSuccessResponse.paymentId' }),
        razorpay_signature: str('9f8e7d...', { description: 'PaymentSuccessResponse.signature' }),
      }),
      response: S('Order'),
      errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      limit: '60 per hour',
    }),
  },
  '/payments/orders/{id}/cancel': {
    post: op({
      tag: T.wallet,
      summary: 'Cancel an unpaid order',
      description:
        'Call it when the user closes Razorpay Checkout without paying (onError / dismissed): the order and its wallet row turn failed. ' +
        'Cancelling a failed order again is fine. If the payment still goes through, the coins are added anyway.',
      path: [pathId('ord', 'Order')],
      response: S('Order'),
      errors: ['NOT_FOUND', 'INVALID_STATE'],
      limit: '60 per hour',
    }),
  },
  '/wallet': {
    get: op({ tag: T.wallet, summary: 'Coin balance and first ledger page', query: paging(), response: page(S('LedgerItem'), { coinBalance: int(250) }), errors: ['VALIDATION'] }),
  },
  '/wallet/ledger': {
    get: op({ tag: T.wallet, summary: 'Wallet history (more pages)', description: 'Newest first.', query: paging(), response: page(S('LedgerItem')), errors: ['VALIDATION'] }),
  },
  '/vip': {
    get: op({ tag: T.wallet, summary: 'VIP plan and my VIP status', response: S('VipStatus') }),
  },
  '/vip/orders': {
    post: op({
      tag: T.wallet,
      summary: 'Buy / renew VIP',
      description: 'Same as POST /payments/orders with purpose vip: same Order and Razorpay payload. Renewing adds days on top of the current expiry.',
      response: S('Order'),
      errors: ['PAYMENT_PROVIDER_ERROR'],
      limit: '20 per hour (with coin orders)',
    }),
  },

  // Reports
  '/reports': {
    post: op({
      tag: T.reports,
      summary: 'Report a user, call or room, or a problem with the app',
      description:
        'Admin reviews reports later. A report does not block anyone or end a call.\n\n' +
        '**Report a problem (Settings):** `{ "targetType": "app", "targetId": "support", "contextType": "settings", "contextId": "support", "reason": "Other", "details": "..." }`. ' +
        'details is required there (at least 5 characters). `settings` goes only with `app`.',
      body: obj(
        {
          targetType: oneOfStr(['user', 'call', 'room', 'app']),
          targetId: id('usr', 5, { description: 'Id of the reported user / call / room; "support" for app' }),
          contextType: oneOfStr(['chat', 'call', 'room', 'settings']),
          contextId: id('cnv', 3, { description: 'Where it happened: conversation / call / room id; "support" for settings' }),
          reason: oneOfStr([...REPORT_REASONS], 'Spam or scam'),
          details: str('Kept asking for money', { maxLength: 1000 }),
        },
        { optional: ['details'] },
      ),
      response: obj({ id: id('rpt', 4), status: { type: 'string', const: 'open', example: 'open' } }),
      errors: ['VALIDATION', 'NOT_FOUND'],
      limit: '20 per hour',
    }),
  },

  // Notifications
  '/notifications': {
    get: op({
      tag: T.notifications,
      summary: 'Notification list',
      description:
        'Newest first, kept 90 days. unreadCount is for the badge (`?limit=1` is enough to read it). Tap: route by type and data, as for a push. ' +
        'Chat messages and ringing calls are not in this list (the chat list and call history show them). While the app is open, ' +
        '`notification.new` brings new rows.',
      query: paging(50, 30),
      response: page(S('Notification'), { unreadCount: int(3) }),
      example: {
        items: [
          { id: 'ntf_41', type: 'call.missed', title: 'Missed voice call', body: 'Asha tried to call you', createdAt: '2026-12-18T10:05:00.000Z', readAt: null, data: { callId: 'call_7', callType: 'voice', userId: 'usr_12' } },
          { id: 'ntf_40', type: 'wallet.credit', title: 'Coins added', body: '50 coins were added to your wallet.', createdAt: '2026-12-18T09:00:00.000Z', readAt: '2026-12-18T09:10:00.000Z', data: { coins: '50', orderId: 'ord_15' } },
        ],
        nextCursor: null,
        unreadCount: 1,
      },
      errors: ['VALIDATION'],
    }),
  },
  '/notifications/{id}/read': {
    post: op({
      tag: T.notifications,
      summary: 'Mark one read',
      description: 'Already read: nothing changes. NOT_FOUND for an unknown id or someone else\'s.',
      path: [pathId('ntf', 'Notification')],
      response: obj({ ok: { type: 'boolean', const: true, example: true }, unreadCount: int(2) }),
      errors: ['NOT_FOUND'],
    }),
  },
  '/notifications/read-all': {
    post: op({
      tag: T.notifications,
      summary: 'Mark all read',
      response: obj({ ok: { type: 'boolean', const: true, example: true }, unreadCount: int(0) }),
    }),
  },

  // Legal pages
  '/pages': {
    get: op({
      tag: T.legal,
      summary: 'Legal pages',
      description: 'The pages SJoy writes in the admin panel. Open `url` in a WebView (no login needed); the same links are in GET /config.',
      auth: 'none',
      response: obj({ items: arr(S('LegalPage')) }),
    }),
  },
  '/pages/{slug}': {
    get: op({
      tag: T.legal,
      summary: 'One legal page as HTML',
      description:
        'For an app that shows the page natively instead of in a WebView: `html` is the page body (headings, paragraphs, lists, links), no <html> wrapper and no scripts. ' +
        'The whole styled page (light and dark mode) is at `url` (`/pages/{slug}` on the same host, outside /v1).',
      auth: 'none',
      path: [{ name: 'slug', description: 'terms, privacy, guidelines, host-agreement or delete-account', schema: { type: 'string', enum: LEGAL_SLUGS } }],
      response: { allOf: [S('LegalPage'), obj({ html: str('<h2>1. Who can use SJoy</h2><p>You must be 18 or older.</p>') })] },
      errors: ['NOT_FOUND'],
    }),
  },

  // Help & Support
  '/support/tickets': {
    get: op({
      tag: T.support,
      summary: 'My support tickets',
      description: 'Newest first. Badge: add up unreadCount. Works for suspended and blocked accounts (so they can ask why).',
      auth: 'any',
      query: [{ name: 'status', description: 'Only open or only closed tickets', schema: { type: 'string', enum: ['open', 'closed'] } }, ...paging(50, 20)],
      response: page(S('SupportTicket')),
      errors: ['VALIDATION'],
    }),
    post: op({
      tag: T.support,
      summary: 'Open a ticket',
      description: `Starts a conversation with the SJoy team, with the first message. At most 3 open tickets per account (INVALID_STATE): write in one of them or close one.`,
      auth: 'any',
      body: obj({
        subject: str('Coins not added', { minLength: 3, maxLength: 120 }),
        category: oneOfStr(SUPPORT_CATEGORIES, 'payment', { description: 'account, payment, calls, host (host program and payouts), safety, other' }),
        message: str('I paid 99 but got no coins. Order ord_15', { minLength: 5, maxLength: 2000 }),
      }),
      response: S('SupportTicket'),
      errors: ['VALIDATION', 'INVALID_STATE'],
      limit: '10 per hour',
    }),
  },
  '/support/tickets/{id}': {
    get: op({
      tag: T.support,
      summary: 'One ticket',
      auth: 'any',
      path: [pathId('tkt', 'Ticket')],
      response: S('SupportTicket'),
      errors: ['NOT_FOUND'],
    }),
  },
  '/support/tickets/{id}/messages': {
    get: op({
      tag: T.support,
      summary: 'Ticket messages',
      description: 'Newest first, like chat. While the screen is open, `support.message` brings new ones.',
      auth: 'any',
      path: [pathId('tkt', 'Ticket')],
      query: paging(100, 30),
      response: page(S('SupportMessage')),
      errors: ['NOT_FOUND', 'VALIDATION'],
    }),
    post: op({
      tag: T.support,
      summary: 'Write in a ticket',
      description: 'Writing in a closed ticket opens it again. Your other devices get it as `support.message`.',
      auth: 'any',
      path: [pathId('tkt', 'Ticket')],
      body: obj({ text: str('Order ord_15', { maxLength: 2000 }) }),
      response: S('SupportMessage'),
      errors: ['VALIDATION', 'NOT_FOUND'],
      limit: '30 per minute',
    }),
  },
  '/support/tickets/{id}/read': {
    post: op({
      tag: T.support,
      summary: 'Mark replies read',
      description: 'Call when the ticket screen shows the newest message. unreadCount turns 0.',
      auth: 'any',
      path: [pathId('tkt', 'Ticket')],
      response: S('Ok'),
      errors: ['NOT_FOUND'],
    }),
  },
  '/support/tickets/{id}/close': {
    post: op({
      tag: T.support,
      summary: 'Close my ticket',
      description: 'When the problem is solved. Writing in it later opens it again.',
      auth: 'any',
      path: [pathId('tkt', 'Ticket')],
      response: S('SupportTicket'),
      errors: ['NOT_FOUND', 'INVALID_STATE'],
    }),
  },

  // Media
  '/media/voice/{name}': {
    get: op({
      tag: T.media,
      summary: 'Voice note file (signed link)',
      description: 'Use the voiceUrl from a message as it is. Supports Range requests.',
      auth: 'signed',
      path: [{ name: 'name', description: 'File name from voiceUrl', schema: { type: 'string', example: '4f1c2b9a8d7e6f5a4b3c2d1e0f9a8b7c.m4a' } }],
      query: [
        { name: 'exp', required: true, description: 'Expiry (unix seconds), from voiceUrl', schema: { type: 'integer' } },
        { name: 'sig', required: true, description: 'Signature, from voiceUrl', schema: { type: 'string' } },
      ],
      response: { description: 'Audio file', content: { 'audio/mp4': { schema: { type: 'string', format: 'binary' } }, 'audio/aac': { schema: { type: 'string', format: 'binary' } } } },
      errors: ['LINK_EXPIRED', 'NOT_FOUND'],
    }),
  },

  // Dev only
  '/dev/hosts/{id}/approve': {
    post: op({ tag: T.dev, summary: 'Approve host application', auth: 'dev', path: [pathId('usr', 'User')], response: S('Verification'), errors: ['NOT_FOUND', 'INVALID_STATE'] }),
  },
  '/dev/hosts/{id}/reject': {
    post: op({ tag: T.dev, summary: 'Reject host application', auth: 'dev', path: [pathId('usr', 'User')], body: obj({ reason: str('Document unclear') }, { optional: ['reason'] }), response: S('Verification'), errors: ['NOT_FOUND', 'INVALID_STATE'] }),
  },
  '/webhooks/razorpay': {
    post: op({
      tag: T.webhooks,
      summary: 'Razorpay webhook',
      description:
        'For Razorpay only, not the apps. Add it in the Razorpay dashboard with the events payment.captured, payment.authorized and order.paid. ' +
        'Checked with the X-Razorpay-Signature header and RAZORPAY_WEBHOOK_SECRET. A captured payment of the right amount pays the order ' +
        '(an authorized one is captured first). Repeats are safe. Other events are ignored. 503 when the server has no webhook secret.',
      auth: 'none',
      body: obj({ event: str('payment.captured'), payload: { type: 'object', description: 'Razorpay event payload' } }),
      response: S('Ok'),
      errors: ['VALIDATION', 'PAYMENT_PROVIDER_ERROR'],
    }),
  },
  '/dev/payments/orders/{id}/mark-paid': {
    post: op({ tag: T.dev, summary: 'Mark order paid (adds coins / VIP)', description: 'What the Razorpay webhook does, without paying. Works for Razorpay orders too. Safe to repeat.', auth: 'dev', path: [pathId('ord', 'Order')], response: S('Order'), errors: ['NOT_FOUND'] }),
  },
  '/dev/payments/orders/{id}/mark-failed': {
    post: op({ tag: T.dev, summary: 'Mark order failed', auth: 'dev', path: [pathId('ord', 'Order')], response: S('Order'), errors: ['NOT_FOUND'] }),
  },
  '/dev/rooms/{id}/paid': {
    post: op({ tag: T.dev, summary: 'Make a room paid / free', description: 'Paid needs roomEntryFeeCoins set (PATCH /dev/config).', auth: 'dev', path: [pathId('room', 'Room')], body: obj({ isPaid: bool(true) }), response: S('Room'), errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'] }),
  },
  '/dev/payouts/{id}/paid': {
    post: op({ tag: T.dev, summary: 'Mark payout paid', auth: 'dev', path: [pathId('pay', 'Payout')], response: S('Payout'), errors: ['NOT_FOUND', 'INVALID_STATE'] }),
  },
  '/dev/payouts/{id}/reject': {
    post: op({ tag: T.dev, summary: 'Reject payout (credits earnings back)', auth: 'dev', path: [pathId('pay', 'Payout')], body: obj({ reason: str('Wrong UPI id') }, { optional: ['reason'] }), response: S('Payout'), errors: ['NOT_FOUND', 'INVALID_STATE'] }),
  },
  '/dev/users/{id}/status': {
    post: op({
      tag: T.dev,
      summary: 'Suspend / block / reactivate a user',
      description: 'Suspend or block also ends their calls, room and match search, and disconnects their sockets.',
      auth: 'dev',
      path: [pathId('usr', 'User')],
      body: obj({ status: oneOfStr(['active', 'suspended', 'blocked'], 'suspended') }),
      response: S('Account'),
      errors: ['VALIDATION', 'NOT_FOUND'],
    }),
  },
  '/dev/push/test': {
    post: op({
      tag: T.dev,
      summary: 'Send a test push',
      description:
        'Sends a test notification (data.type test) to every logged-in device of the user, and adds it to their notification list. ' +
        'firebase false means the server has no Firebase key; pushEnabled false means the user turned push off (nothing sent); ' +
        'devices 0 means the app never called PUT /me/device for a live login. removed = dead tokens deleted.',
      auth: 'dev',
      body: obj(
        { userId: id('usr', 12), title: str('SJoy test', { maxLength: 100 }), body: str('Push notifications work.', { maxLength: 300 }) },
        { optional: ['title', 'body'] },
      ),
      response: obj({ firebase: bool(true), pushEnabled: bool(true), devices: int(1), sent: int(1), failed: int(0), removed: int(0), notificationId: id('ntf', 41) }),
      errors: ['VALIDATION', 'NOT_FOUND'],
    }),
  },
  '/dev/jobs/sync-razorpay-orders': {
    post: op({
      tag: T.dev,
      summary: 'Run the Razorpay check',
      description: 'The job (every 5 minutes) that asks Razorpay about unpaid orders from the last 30 minutes. asOf runs it as if it were that time.',
      auth: 'dev',
      body: obj({ asOf: str('2027-01-02T00:00:00Z', { format: 'date-time' }) }, { optional: ['asOf'] }),
      response: obj({ paid: int(1, { description: 'Orders paid in this run' }) }),
      errors: ['VALIDATION'],
    }),
  },
  '/dev/jobs/close-empty-rooms': {
    post: op({
      tag: T.dev,
      summary: 'Run the empty-room clean-up',
      description: 'The job (every minute) that ends live rooms with no listener for 30 minutes. asOf runs it as if it were that time.',
      auth: 'dev',
      body: obj({ asOf: str('2027-01-02T00:00:00Z', { format: 'date-time' }) }, { optional: ['asOf'] }),
      response: obj({ closed: int(1, { description: 'Rooms ended in this run' }) }),
      errors: ['VALIDATION'],
    }),
  },
  '/dev/jobs/ranking': {
    post: op({
      tag: T.dev,
      summary: 'Recalculate popularity and levels',
      description: 'The job (every 15 minutes) that updates every host\'s popularityScore and every account\'s level.',
      auth: 'dev',
      body: obj({ asOf: str('2027-01-02T00:00:00Z', { format: 'date-time' }) }, { optional: ['asOf'] }),
      response: obj({ hosts: int(3, { description: 'Hosts whose score changed' }), levels: int(2, { description: 'Accounts whose level changed' }) }),
      errors: ['VALIDATION'],
    }),
  },
  '/dev/jobs/cleanup-notifications': {
    post: op({
      tag: T.dev,
      summary: 'Run the notification clean-up',
      description: 'The hourly job that deletes notifications older than 90 days. asOf runs it as if it were that time.',
      auth: 'dev',
      body: obj({ asOf: str('2027-04-01T00:00:00Z', { format: 'date-time' }) }, { optional: ['asOf'] }),
      response: obj({ deleted: int(12, { description: 'Notifications deleted in this run' }) }),
      errors: ['VALIDATION'],
    }),
  },
  '/dev/jobs/expire-pending-orders': {
    post: op({
      tag: T.dev,
      summary: 'Run the unpaid-order clean-up',
      description: 'The hourly job that fails orders still pending after 24 hours. asOf runs it as if it were that time.',
      auth: 'dev',
      body: obj({ asOf: str('2027-01-02T00:00:00Z', { format: 'date-time' }) }, { optional: ['asOf'] }),
      response: obj({ expired: int(1, { description: 'Orders failed in this run' }) }),
      errors: ['VALIDATION'],
    }),
  },
  '/dev/jobs/erase-deleted-accounts': {
    post: op({
      tag: T.dev,
      summary: 'Run the 180-day erase of deleted accounts',
      description:
        'The hourly job that erases what was kept of accounts deleted more than 180 days ago: phone number, chats and voice notes, ' +
        'KYC files and names, payout details, support tickets, blocks and old logins. asOf runs it as if it were that time, to test it without waiting.',
      auth: 'dev',
      body: obj({ asOf: str('2027-07-01T00:00:00Z', { format: 'date-time' }) }, { optional: ['asOf'] }),
      response: obj({ erased: int(1, { description: 'Accounts erased in this run' }) }),
      errors: ['VALIDATION'],
    }),
  },
  '/dev/config': {
    patch: op({
      tag: T.dev,
      summary: 'Change rates and settings',
      description: 'Send at least one field.',
      auth: 'dev',
      body: obj(
        {
          voiceCoinsPerMinute: int(4, { minimum: 1 }),
          videoCoinsPerMinute: int(6, { minimum: 1 }),
          hostSharePercent: int(40, { minimum: 0, maximum: 100 }),
          vipName: str('VIP', { minLength: 1, maxLength: 30 }),
          vipPriceInr: int(299, { minimum: 1 }),
          vipValidityDays: int(30, { minimum: 1 }),
          vipBenefits: arr(str('VIP badge'), { minItems: 1 }),
          roomEntryFeeCoins: intOrNull(20, { minimum: 1 }),
          roomListenerLimit: intOrNull(50, { minimum: 2, maximum: 10000 }),
          roomVipSeats: int(5, { minimum: 0, maximum: 10000 }),
          newHostDays: int(5, { minimum: 1, maximum: 90 }),
          ratingMinCallSeconds: int(60, { minimum: 0, maximum: 3600 }),
          hostMaxPhotos: int(10, { minimum: 1, maximum: 20 }),
          coverVideoMaxSeconds: int(15, { minimum: 5, maximum: 60 }),
          roomStageSeats: int(15, { minimum: 1, maximum: 30 }),
        },
        {
          optional: [
            'newHostDays',
            'ratingMinCallSeconds',
            'hostMaxPhotos',
            'coverVideoMaxSeconds',
            'roomStageSeats',
            'voiceCoinsPerMinute',
            'videoCoinsPerMinute',
            'hostSharePercent',
            'vipName',
            'vipPriceInr',
            'vipValidityDays',
            'vipBenefits',
            'roomEntryFeeCoins',
            'roomListenerLimit',
            'roomVipSeats',
          ],
        },
      ),
      response: S('Config'),
      errors: ['VALIDATION'],
    }),
  },
};

// Admin panel API lives in its own file.
const admin = adminSpec({ S, obj, orNull, str, strOrNull, int, intOrNull, bool, oneOfStr, id, time, timeOrNull, arr, op, pathId, T });
Object.assign(schemas, admin.schemas);
Object.assign(paths, admin.paths);

// ---------- Document ----------

// Push notifications (FCM). The app routes a tap by data.type; every data value is a string.
export const PUSH_TYPES = [
  ['chat.message', 'conversationId', 'New message', 'messages'],
  ['call.incoming', 'callId, callType', 'A user is calling (host). Dropped if it cannot arrive while the call still rings', 'calls'],
  ['call.missed', 'callId, callType, userId', 'Host: a call rang out, or the caller hung up while it rang (userId = the caller)', 'general'],
  ['host.approved / host.rejected', '', 'Host application result', 'general'],
  ['payout.paid / payout.rejected', 'payoutId', 'Payout request settled (host)', 'general'],
  ['wallet.credit', 'coins, orderId (purchases only)', 'Coins added: purchase confirmed, refund or admin credit', 'general'],
  ['vip', 'vipExpiresAt, orderId (purchases only)', 'VIP activated (bought or by admin) or ended by admin', 'general'],
  ['account.status', 'status', 'Account suspended, blocked or active again', 'general'],
  ['account.warning', '', 'Warning from SJoy after a report', 'general'],
  ['report.reviewed', '', 'A report you sent was reviewed', 'general'],
  ['support.reply', 'ticketId', 'SJoy Support replied in a Help & Support ticket (open the ticket)', 'general'],
  ['support.closed', 'ticketId', 'SJoy Support closed a ticket', 'general'],
  ['announcement', '', 'A message from the SJoy team, sent from the admin panel. The title and body are the message: open the notification list', 'general'],
  ['media.rejected', 'mediaId, kind', 'Host: SJoy did not approve a photo or the cover video; the body is the reason (open My photos, GET /host/media)', 'general'],
  ['test', '', 'Test push from POST /dev/push/test', 'general'],
];

export const SOCKET_EVENTS = [
  ['chat.message', '{ conversationId, message: Message }', 'New message in one of your chats (also your own)'],
  ['call.incoming', 'Call', 'Host: someone is calling you'],
  ['call.accepted', 'Call', 'Caller: the host accepted'],
  ['call.rejected', 'Call', 'Caller: the host rejected'],
  ['call.ended', 'Call', 'Both: call ended, cancelled or missed (see status / endReason)'],
  ['call.low_balance', '{ callId, coinBalance, ratePerMinute, endsAt }', 'Caller: not enough coins for the next minute; the call ends at endsAt'],
  ['match.accepted', '{ call: Call, rtc: Rtc }', 'Host: a random-match user accepted you; the call is already active'],
  ['room.listener_joined', '{ roomId, user: Peer, listener: Peer, listenerCount }', 'Room members (user and listener are the same)'],
  ['room.listener_left', '{ roomId, userId, user: Peer, listenerCount, removed }', 'Room members; removed = true when the host removed them. A seat they had is freed (room.seats follows)'],
  ['room.ended', '{ roomId, reason }', 'Room members; reason: "host_ended" (the host ended it or deleted the account), "admin_closed" (SJoy), "host_left" (host app offline), "empty" (nobody listened for 30 minutes). Treat an unknown reason like host_ended'],
  ['room.updated', '{ roomId, isPaid, entryFee, listenerLimit, vipSeats, notice, seatCount }', 'Room members: the host changed the notice, an admin made the room free or paid, or settings changed the fee or seats (only people who join later pay)'],
  ['room.gift', '{ roomId, id, gift: Gift, count, totalCoins, fullScreen, sender: Peer, recipient: Peer, hostId, recipientGiftCoins, topGifters: TopGifter[], seats: Seat[] }', 'Room members. id = the gift entry in the room chat; hostId = the recipient; fullScreen when totalCoins >= 99 or the gift has an animation'],
  ['room.seats', '{ roomId, seats: Seat[] }', 'Room members: someone took, left or lost a seat, or a seat was muted or locked. Replace your seats; if you got or lost a seat, ask POST /rooms/{id}/rtc again'],
  ['room.seat_request', '{ roomId, request: SeatRequest }', 'Room host: a listener asks for a seat'],
  ['room.seat_request_cancelled', '{ roomId, userId }', 'Room host: a request went away (cancelled, or the listener left)'],
  ['room.message', '{ roomId, message: RoomMessage }', 'Room members: a chat message (text or system; gifts and joins come as room.gift and room.listener_joined)'],
  ['room.message_deleted', '{ roomId, messageId }', 'Room members: SJoy deleted a chat message; remove it'],
  ['room.chat_muted', '{ roomId, muted }', 'You: SJoy muted (or unmuted) you in this room chat'],
  ['account.warning', '{ message }', 'You: a warning from SJoy after a report (show it to the user)'],
  ['notification.new', '{ notification: Notification, unreadCount }', 'You: a new row in your notification list (update the list and the badge)'],
  ['support.message', '{ ticketId, message: SupportMessage }', 'You: a new message in one of your support tickets (a reply from SJoy Support, or your own from another device)'],
  ['support.ticket', '{ ticket: SupportTicket }', 'You: SJoy Support closed or reopened one of your tickets'],
  ['host.verification', '{ status, rejectReason? }', 'You: your host application was approved or rejected (rejectReason when rejected); refresh GET /host/verification and GET /me'],
  ['host.availability', '{ hostId, availability }', 'Everyone (except accounts blocked either way): a host turned online, busy or offline; update the host list'],
];

// The overview for the app teams; the full spec adds a paragraph on the admin panel API.
const appIntro = `
Backend for voice/video calls with hosts, random video match, chat with voice notes, voice rooms with gifts, coins and VIP.

**Base URL:** \`https://sjoybackend.cyberimpulses.com/v1\` (local: \`http://localhost:3115/v1\`)

**Login flow:** \`POST /auth/otp/send\` → \`POST /auth/otp/verify\` → send \`Authorization: Bearer <accessToken>\` on every call.
The access token lasts 1 hour; on a 401 call \`POST /auth/refresh\` once and retry. Then \`PATCH /me\` (display name) and
\`POST /me/age-confirmation\`, which calls, match, rooms and gifts need. A new account must tick the Terms box: send \`acceptTerms: true\`
with the code (TERMS_NOT_ACCEPTED otherwise).

**Account deletion:** \`DELETE /me\` in the app. Without the app: \`POST /account-deletion/code\` + \`/account-deletion/confirm\`
(SMS code), or the web page \`/account/delete\` (linked from the Delete account page).

**Legal pages** (Terms, Privacy Policy, Community Guidelines, Host Agreement, Delete account) are web pages SJoy edits in the admin
panel: open the \`*Url\` links from \`GET /config\` in a WebView. When SJoy publishes new Terms, \`GET /me\` has \`mustAcceptTerms: true\`:
show the Terms with an "I agree" button (\`POST /me/terms-acceptance\`). Hosts: the same with \`mustAcceptAgreement\` in
\`GET /host/verification\` and \`POST /host/agreement-acceptance\`.

**Development server:** every number logs in with OTP **123456**. \`/dev/*\` routes (header \`x-dev-key\`) let you test
without the admin panel or a payment provider: approve a host, mark an order paid, settle a payout, change prices.
While testing, new accounts may start with free coins (a \"Welcome bonus (test)\" wallet row); this is off in production.

**Ids** are strings with a prefix: \`usr_12\`, \`cnv_3\`, \`msg_41\`, \`call_7\`, \`off_9\`, \`room_3\`, \`gft_1\`, \`pkg_2\`, \`ord_15\`, \`led_30\`, \`pay_2\`, \`rpt_4\`, \`ntf_41\`, \`tkt_8\`, \`tmsg_31\`, \`med_7\`, \`rmsg_51\`, \`bnr_1\`.
**Times** are ISO-8601 UTC. **Coins** are whole numbers; **money** is whole rupees.

**Lists** return \`{ items, nextCursor }\`, newest first. Pass \`nextCursor\` back as \`?cursor=\`; \`null\` means no more pages.

**Errors** always look like \`{ "error": { "code": "VALIDATION", "message": "phone is required" } }\`. Show \`message\` to the user;
branch on \`code\`.

**Socket.IO** (same host, no /v1): \`io('https://sjoybackend.cyberimpulses.com', { auth: { token: accessToken } })\`.
Keep it connected during calls and rooms: if an app's socket stays away 60 s, its call ends and it leaves its room.
On app start, on resume and after the socket reconnects, call \`GET /me/activity\` to find a call or room the app lost track of.

| Event | Payload | Who / when |
| --- | --- | --- |
${SOCKET_EVENTS.map(([e, p, w]) => `| \`${e}\` | \`${p}\` | ${w} |`).join('\n')}

**Push notifications** (Firebase Cloud Messaging): save the token with \`PUT /me/device\` after login and on every token refresh.
Each push has a title and body, plus \`data.type\` (below) to route a tap. On Android it uses the channel in the last column;
create channels \`calls\` (high importance, ringtone), \`messages\` and \`general\` in the app. Only logged-in devices get push.
Push follows \`GET/PATCH /me/settings\`: pushEnabled false sends nothing (except account.status and account.warning); messagePreview
false shows "New message" instead of the chat text. Every type except \`chat.message\` and \`call.incoming\` is also kept in
\`GET /notifications\`, with the same type and data.

| data.type | Other data | When | Android channel |
| --- | --- | --- | --- |
${PUSH_TYPES.map(([t, d, w, c]) => `| \`${t}\` | ${d ? `\`${d}\`` : '-'} | ${w} | \`${c}\` |`).join('\n')}
`.trim();

const adminNote = `
**Admin panel API** (\`/admin/*\`): separate login with email and password (\`POST /admin/auth/login\`), and its own token
(\`sjadm_...\`), which lasts 12 hours, or until 2 hours without a request. Each endpoint lists the admin roles that may call it;
other roles get 403 FORBIDDEN. Admin lists use \`?page=&limit=\` and return \`{ items, page, limit, total, pages }\`. Every change
is written to the audit log.
`.trim();

const notReady =
  '**Voice/video:** Agora. Connection details come from `POST /calls/{id}/rtc` (and `rtc` in a match result) and `POST /rooms/{id}/rtc`; ' +
  'the `Rtc` schema says how to join and renew the token.\n\n' +
  '**Payments:** Razorpay. `POST /payments/orders` returns what Razorpay Checkout needs (`providerPayload`).\n\n' +
  '**Not ready yet:** SMS provider.';

export const APP_OVERVIEW = [appIntro, notReady].join('\n\n');
const overview = [appIntro, adminNote, notReady].join('\n\n');

export const openapi = {
  openapi: '3.1.0',
  info: { title: 'SJoy API', version: '1.0.0', description: overview },
  servers: [{ url: '/v1', description: 'This server' }],
  tags: Object.values(T).map((name) => ({ name })),
  paths,
  components: {
    schemas,
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'accessToken from POST /auth/otp/verify' },
      adminAuth: { type: 'http', scheme: 'bearer', description: 'token from POST /admin/auth/login (admin panel only)' },
      devKey: { type: 'apiKey', in: 'header', name: 'x-dev-key', description: 'DEV_ROUTES_KEY from the server .env (development only)' },
    },
  },
};
