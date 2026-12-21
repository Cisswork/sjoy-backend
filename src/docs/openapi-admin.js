// Admin panel API (/v1/admin/*) for the OpenAPI document. openapi.js passes in its helpers.
// No imports that need a .env.
import { ROLES, ROLE_LABELS, PERMISSION_NAMES, rolesFor } from '../services/admin/permissions.js';
import { AUDIT_ACTIONS } from '../services/admin/actions.js';
import { REPORT_REASONS } from '../services/reportReasons.js';
import { GENDERS } from '../services/genders.js';
import { SUPPORT_CATEGORIES } from '../services/supportCategories.js';
import { LEGAL_SLUGS } from '../db/legal-defaults.js';

export function adminSpec(h) {
  const { S, obj, orNull, str, strOrNull, int, intOrNull, bool, oneOfStr, id, time, timeOrNull, arr, op, pathId, T } = h;

  const offsetPageOf = (item) =>
    obj({
      items: arr(item),
      page: int(1),
      limit: int(25),
      total: int(134, { description: 'Rows matching the filters' }),
      pages: int(6, { description: 'At least 1' }),
    });
  const pageQ = (def = 25, max = 100) => [
    { name: 'page', description: 'Page number, from 1', schema: { type: 'integer', minimum: 1, default: 1 } },
    { name: 'limit', description: `Rows per page, 1-${max}`, schema: { type: 'integer', minimum: 1, maximum: max, default: def } },
  ];
  const userPath = [pathId('usr', 'User')];
  const roles = (permission) => rolesFor(permission);
  const REVIEW_OUTCOMES = ['dismissed', 'warned', 'suspended', 'blocked'];
  const userRef = obj({ id: id('usr', 12), displayName: str('Asha') });
  const dayFigures = {
    newUsers: int(12),
    revenueInr: int(1490, { description: 'Paid orders (coins and VIP), by payment time' }),
    paidOrders: int(9),
    coinsPurchased: int(2250),
    coinsSpent: int(1880, { description: 'Calls, room entries and gifts' }),
    hostEarnings: int(752),
    platformCoins: int(1128, { description: 'coinsSpent minus hostEarnings' }),
    calls: int(40),
    callsConnected: int(26),
    callMinutes: int(118, { description: 'Billed minutes' }),
  };

  const schemas = {
    Admin: obj(
      {
        id: id('adm', 1),
        email: str('owner@example.com'),
        name: str('Riya'),
        role: oneOfStr(ROLES),
        roleLabel: str('Super Admin'),
        status: oneOfStr(['active', 'disabled']),
        lastLoginAt: timeOrNull('2026-12-11T06:30:00.000Z'),
        createdAt: time(),
      },
      { description: 'An admin panel account.' },
    ),
    AdminRef: obj({ id: id('adm', 1), name: str('Riya'), email: str('owner@example.com') }),
    AdminLogin: obj({
      token: str('sjadm_Qm9yZ2V0LW1lLW5vdC1hLXJlYWwtdG9rZW4', { description: 'Send as Authorization: Bearer <token>' }),
      expiresAt: time('2026-12-11T18:30:00.000Z', { description: '12 hours after login. Also ends after 2 hours without a request' }),
      admin: S('Admin'),
      permissions: arr(oneOfStr(PERMISSION_NAMES, 'users.view')),
    }),
    AdminMe: obj({
      admin: S('Admin'),
      permissions: arr(oneOfStr(PERMISSION_NAMES, 'users.view'), { description: 'What this role may do; hide the rest in the panel' }),
      session: obj({ expiresAt: time('2026-12-11T18:30:00.000Z'), idleMinutes: int(120) }),
    }),
    AdminUser: obj(
      {
        id: id('usr', 12),
        displayName: str('Asha'),
        avatarUrl: str(''),
        countryIso: str('IN'),
        dialCode: str('91'),
        phone: strOrNull('9876543210', { description: 'For a deleted account, the number it had; null once it was removed, 180 days after the deletion' }),
        status: oneOfStr(['active', 'suspended', 'blocked', 'deleted'], 'active', { description: 'deleted = the owner deleted the account in the app (cannot be changed)' }),
        deletedAt: timeOrNull(null, { description: 'When the owner deleted the account' }),
        erasedAt: timeOrNull(null, {
          description: 'When the data kept for 180 days after the deletion (number, chats, voice notes, KYC files, payout details, support tickets) was erased',
        }),
        isVip: bool(false),
        vipExpiresAt: timeOrNull(),
        hostVerification: oneOfStr(['none', 'pending', 'approved', 'rejected']),
        availability: oneOfStr(['online', 'offline', 'busy'], 'offline'),
        coinBalance: int(250),
        earningsBalance: int(0, { description: 'Host earnings not paid out yet (coins)' }),
        level: int(3, { description: 'From lifetime coins spent plus earned (updated every 15 minutes)' }),
        frame: { type: ['string', 'null'], enum: ['king', 'queen', 'vip', null], example: null, description: 'Frame given by an admin; null = none (a VIP member still shows the vip frame in the app)' },
        rating: { type: ['number', 'null'], example: 4.6, description: 'Hosts: average call rating; null = none yet' },
        ratingCount: int(28),
        popularityScore: { type: 'number', example: 63.4, description: 'Hosts: Popular / For you score, boost included' },
        isBoosted: bool(false, { description: 'Hosts: comes first in For you and Popular' }),
        boost: int(0, { description: 'Hosts: added to the score, 0-20' }),
        hostApprovedAt: timeOrNull(null, { description: 'When the host was approved (the New tab)' }),
        createdAt: time(),
      },
      { description: 'A user as the admin panel sees it: with phone number and balances.' },
    ),
    AdminUserDetail: {
      allOf: [
        S('AdminUser'),
        obj({
          bio: str('Hello there'),
          gender: { type: ['string', 'null'], enum: [...GENDERS, null], example: 'female', description: 'null when not given' },
          languages: arr(str('Hindi')),
          ageConfirmed: bool(true),
          ageConfirmedAt: timeOrNull('2026-12-11T06:31:00.000Z'),
          termsVersion: intOrNull(1, { description: 'Terms & Conditions version this account accepted; null = never (account from before the Terms)' }),
          termsAcceptedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
          hostAgreementVersion: intOrNull(null, { description: 'Host Agreement version accepted; null = never (not a host applicant)' }),
          hostAgreementAcceptedAt: timeOrNull(null),
          hostOnlinePref: bool(false),
          updatedAt: time(),
        }),
      ],
    },
    StatusChange: obj({
      status: oneOfStr(['active', 'suspended', 'blocked'], 'suspended'),
      reason: strOrNull('Abusive messages'),
      admin: orNull(S('AdminRef')),
      at: time(),
    }),
    AdminUserView: obj({
      user: S('AdminUserDetail'),
      stats: obj({
        coinsPurchased: int(500),
        coinsSpent: int(320),
        amountPaidInr: int(198),
        callsMade: int(14),
        callsReceived: int(0),
        reportsAgainst: int(1),
        reportsFiled: int(0),
      }),
      lastStatusChange: orNull(S('StatusChange')),
    }),
    AdminLedgerItem: obj({
      id: id('led', 30),
      type: oneOfStr(
        ['purchase', 'call_charge', 'room_entry', 'gift', 'vip', 'refund', 'correction', 'call_earn', 'room_entry_earn', 'gift_earn', 'payout', 'payout_reversal'],
        'purchase',
      ),
      direction: oneOfStr(['credit', 'debit']),
      coins: int(250),
      title: str('250 coins'),
      status: oneOfStr(['pending', 'success', 'failed'], 'success', { description: 'Earnings rows are always success' }),
      refType: str('order', { description: 'order, call, room_join, gift_send, payout or adjustment' }),
      refId: str('ord_15'),
      adjustment: {
        ...orNull(obj({ reason: str('Call dropped after 10 seconds'), admin: orNull(S('AdminRef')) })),
        description: 'Coins added or removed by an admin (refType adjustment): why and who. Wallet ledger only.',
      },
      createdAt: time(),
    }),
    AdminCall: obj({
      id: id('call', 7),
      type: oneOfStr(['voice', 'video']),
      source: oneOfStr(['direct', 'match']),
      status: oneOfStr(['ringing', 'active', 'ended', 'rejected', 'cancelled', 'missed'], 'ended'),
      endReason: { ...oneOfStr(['hangup', 'rejected', 'cancelled', 'missed', 'insufficient_coins', 'admin', null], 'hangup'), type: ['string', 'null'] },
      role: oneOfStr(['caller', 'callee'], 'caller', { description: 'This user\'s side of the call' }),
      peer: userRef,
      ratePerMinute: int(4),
      hostSharePercent: int(40),
      minutesCharged: int(2),
      coinsCharged: int(8),
      hostEarned: int(4),
      platformEarned: int(4),
      durationSeconds: int(75),
      createdAt: time(),
      startedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
      endedAt: timeOrNull('2026-12-11T06:31:15.000Z'),
    }),
    AdminOrder: obj({
      id: id('ord', 15),
      purpose: oneOfStr(['coins', 'vip']),
      packageId: strOrNull('pkg_2'),
      amountInr: int(99),
      coins: { type: ['integer', 'null'], example: 250 },
      vipDays: { type: ['integer', 'null'], example: null },
      status: oneOfStr(['pending', 'paid', 'failed'], 'paid'),
      provider: str('razorpay'),
      providerOrderId: strOrNull('order_Nk2...'),
      providerPaymentId: strOrNull('pay_Nk3...'),
      createdAt: time(),
      paidAt: timeOrNull('2026-12-11T06:31:00.000Z'),
    }),
    AdminReport: obj({
      id: id('rpt', 4),
      reporter: userRef,
      targetType: oneOfStr(['user', 'call', 'room', 'app'], 'user', { description: 'app: "Report a problem" from the app Settings (no person to act on: only dismiss)' }),
      targetId: strOrNull('usr_5', { description: 'null for app' }),
      target: orNull(userRef),
      subject: { ...orNull(userRef), description: 'Who the report is about: the user, the other side of the call, or the room host' },
      contextType: oneOfStr(['chat', 'call', 'room', 'settings']),
      contextId: strOrNull('cnv_3', { description: 'null for settings' }),
      reason: str('Spam or scam'),
      details: str(''),
      status: oneOfStr(['open', 'closed'], 'open', { description: 'closed after an admin review' }),
      outcome: { ...oneOfStr([...REVIEW_OUTCOMES, null], null), type: ['string', 'null'] },
      adminNote: strOrNull(null, { description: 'Admin only' }),
      reviewedBy: orNull(S('AdminRef')),
      reviewedAt: timeOrNull(),
      createdAt: time(),
    }),
    AdminReportItem: {
      allOf: [
        S('AdminReport'),
        obj({
          subjectStatus: { ...oneOfStr(['active', 'suspended', 'blocked', null], 'active'), type: ['string', 'null'] },
          subjectOpenReports: int(3, { description: 'Open reports about the same person (this one included)' }),
        }),
      ],
    },
    ChatEvidenceMessage: obj({
      id: id('msg', 88),
      senderId: id('usr', 5),
      type: oneOfStr(['text', 'voice']),
      text: strOrNull('send me your number'),
      voiceUrl: strOrNull(null, { description: 'Signed link, valid 24 hours' }),
      durationSeconds: intOrNull(null),
      createdAt: time(),
    }),
    AdminCallSummary: obj({
      id: id('call', 7),
      type: oneOfStr(['voice', 'video']),
      source: oneOfStr(['direct', 'match']),
      status: oneOfStr(['ringing', 'active', 'ended', 'rejected', 'cancelled', 'missed'], 'active'),
      endReason: { ...oneOfStr(['hangup', 'rejected', 'cancelled', 'missed', 'insufficient_coins', 'admin', null], null), type: ['string', 'null'] },
      caller: userRef,
      callee: userRef,
      ratePerMinute: int(6),
      minutesCharged: int(3),
      coinsCharged: int(18),
      hostEarned: int(7),
      durationSeconds: int(140, { description: '0 while ringing' }),
      createdAt: time(),
      startedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
      endedAt: timeOrNull(),
    }),
    AdminRoom: obj({
      id: id('room', 3),
      name: str('Night talks'),
      status: oneOfStr(['live', 'ended']),
      isPaid: bool(false),
      host: userRef,
      notice: strOrNull('Be kind', { description: "The host's pinned notice" }),
      listenerCount: int(12, { description: 'Inside right now' }),
      durationSeconds: int(1800),
      createdAt: time(),
      endedAt: timeOrNull(),
    }),
    AdminReportDetail: obj({
      report: S('AdminReport'),
      reporter: S('AdminUser'),
      subject: orNull(S('AdminUser')),
      subjectStats: orNull(obj({ reportsTotal: int(4), reportsOpen: int(2) })),
      lastStatusChange: orNull(S('StatusChange')),
      context: obj(
        {
          type: oneOfStr(['chat', 'call', 'room', 'settings']),
          id: strOrNull('cnv_3', { description: 'null for settings' }),
          messages: {
            ...orNull(arr(S('ChatEvidenceMessage'))),
            description: 'Chat only: the last 50 messages up to the report, oldest first. Null for roles that cannot read chats, or when the reporter is not in that chat.',
          },
          hasOlder: bool(false),
          call: orNull(S('AdminCallSummary')),
          room: orNull(S('AdminRoom')),
          note: strOrNull(null, { description: 'Why something is not shown' }),
        },
        { description: 'Where it happened' },
      ),
      otherReports: arr(S('AdminReport'), { description: 'Up to 10 other reports about the same person, newest first' }),
    }),
    AdminLive: obj({
      calls: arr(S('AdminCallSummary'), { description: 'Ringing and active, oldest first (up to 200)' }),
      rooms: arr({ allOf: [S('AdminRoom'), obj({ giftCoins: int(120, { description: 'Gifts sent in this room' }) })] }),
      matchSearching: int(2, { description: 'People in random match search' }),
      roomEntryFeeCoins: intOrNull(20, { description: 'What a paid room charges each new listener; null = not set, so rooms cannot be made paid' }),
      at: time(),
    }),
    CoinAdjustment: obj({
      id: int(3),
      direction: oneOfStr(['credit', 'debit']),
      kind: oneOfStr(['refund', 'correction']),
      coins: int(40),
      balanceAfter: int(140),
      reason: str('Call dropped after 10 seconds'),
      createdAt: time(),
    }),
    HostApplicationSummary: obj({
      id: id('kyc', 3),
      status: oneOfStr(['pending', 'approved', 'rejected']),
      fullName: str('Maya Rao', { description: 'Name on the ID, from the application' }),
      age: int(24),
      rejectReason: strOrNull(null),
      submittedAt: time(),
      reviewedAt: timeOrNull(),
    }),
    HostApplication: {
      allOf: [
        S('HostApplicationSummary'),
        obj({
          gender: { type: ['string', 'null'], enum: [...GENDERS, null], example: 'female', description: 'From the application; null when not given' },
          agreementVersion: intOrNull(1, { description: 'Host Agreement version accepted with this application; null for applications from before the agreement' }),
          agreementAcceptedAt: timeOrNull('2026-12-11T06:30:00.000Z'),
          documents: {
            type: ['array', 'null'],
            description:
              'null when your role may not see ID documents; [] once they were erased (180 days after the account was deleted). Open one with GET /admin/hosts/{id}/kyc/{kycId}/{document}',
            items: obj({
              kind: oneOfStr(['identity', 'age-proof']),
              label: str('Identity document'),
              fileType: oneOfStr(['image', 'pdf']),
            }),
          },
        }),
      ],
    },
    HostQueueItem: { allOf: [S('AdminUser'), obj({ application: S('HostApplicationSummary') })] },
    HostDetail: obj({
      user: S('AdminUserDetail'),
      application: S('HostApplication'),
      history: arr(S('HostApplication'), { description: 'Earlier applications, newest first' }),
      stats: obj({
        earningsBalance: int(120),
        totalEarned: int(840),
        earnedThisMonth: int(260),
        callsAnswered: int(31),
        minutesBilled: int(96),
        roomsHosted: int(4),
        giftsReceived: int(12),
        payoutsPaid: int(600, { description: 'Coins paid out' }),
        payoutsPending: int(0, { description: 'Coins in pending payout requests' }),
      }),
      media: arr(S('AdminMedia'), { description: 'Gallery photos and cover videos, every status' }),
    }),
    AdminMedia: obj({
      id: id('med', 7),
      kind: oneOfStr(['photo', 'video']),
      url: str('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg'),
      thumbUrl: str('https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg', { description: 'Video: poster frame' }),
      status: oneOfStr(['pending', 'approved', 'rejected']),
      rejectReason: strOrNull(null),
      durationSeconds: { type: ['number', 'null'], example: null },
      createdAt: time(),
      reviewedAt: timeOrNull(null),
      host: { ...orNull(obj({ id: id('usr', 5), displayName: str('Maya'), avatarUrl: str(''), status: oneOfStr(['active', 'suspended', 'blocked', 'deleted']) })), description: 'null inside the host page' },
    }),
    AdminBanner: obj({
      id: id('bnr', 1),
      title: str('Get 20% extra coins'),
      subtitle: str('Today only'),
      imageUrl: str('https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png'),
      action: str('wallet', { description: 'wallet, vip, match, an https link, or "" (nothing)' }),
      isActive: bool(true),
      sortOrder: int(1, { description: 'Lower first' }),
      createdAt: time(),
    }),
    AdminRoomMessage: obj({
      id: id('rmsg', 51),
      roomId: id('room', 3),
      type: oneOfStr(['text', 'gift', 'join', 'system']),
      sender: { ...orNull(obj({ id: id('usr', 12), displayName: str('Asha'), avatarUrl: str(''), isVip: bool(false), level: int(1), frame: strOrNull(null) })) },
      text: str('Hello everyone'),
      gift: { ...orNull(S('AdminGift')), description: 'gift entries (app gift fields)' },
      count: int(1),
      recipient: { ...orNull(obj({ id: id('usr', 5), displayName: str('Maya') })) },
      createdAt: time(),
      deletedAt: timeOrNull(null, { description: 'When an admin deleted it; the app no longer shows it' }),
    }),
    DaySummary: obj({
      date: str('2026-12-11', { description: 'Local day (REPORTING_UTC_OFFSET_MINUTES, IST by default)' }),
      ...dayFigures,
    }),
    PeriodTotals: obj(dayFigures, { description: 'DaySummary figures added up over the period' }),
    Dashboard: obj({
      generatedAt: time(),
      days: int(7),
      utcOffsetMinutes: int(330),
      totals: obj({ users: int(1204), hosts: int(45), vipActive: int(31), suspended: int(3), blocked: int(1) }),
      live: obj({
        hostsOnline: int(12),
        hostsBusy: int(4),
        activeCalls: int(3),
        ringingCalls: int(1),
        liveRooms: int(2),
        roomListeners: int(25),
        matchSearching: int(2),
      }),
      pending: obj({ kyc: int(5), payouts: int(2), payoutCoins: int(900), reports: int(7) }),
      today: S('DaySummary'),
      period: S('PeriodTotals'),
      series: arr(S('DaySummary'), { description: 'One row per day, oldest first, `days` rows' }),
    }),
    AuditEntry: obj({
      id: id('aud', 51),
      action: oneOfStr(AUDIT_ACTIONS, 'user.status'),
      admin: orNull(S('AdminRef')),
      targetType: { type: ['string', 'null'], enum: ['user', 'admin', 'verification', 'payout', 'package', 'gift', 'report', 'call', 'room', 'ticket', 'page', 'broadcast', null], example: 'user' },
      targetId: strOrNull('usr_12', { description: 'null for page (the slug is in details.page)' }),
      details: {
        type: ['object', 'null'],
        description: 'Depends on the action, e.g. { before, after, reason }',
        example: { before: { status: 'active' }, after: { status: 'suspended' }, reason: 'Abusive messages' },
      },
      ip: str('203.0.113.7'),
      createdAt: time(),
    }),

    AdminPayout: obj({
      id: id('pay', 9),
      coins: int(500),
      method: oneOfStr(['upi', 'bank']),
      status: oneOfStr(['pending', 'paid', 'rejected'], 'paid'),
      rejectReason: strOrNull(null, { description: 'Shown to the host in the app' }),
      reference: strOrNull('UTR 4455 6677', { description: 'Bank / UPI reference of the transfer, when paid from the panel' }),
      paidAmountInr: intOrNull(250, { description: 'Rupees sent, when paid from the panel' }),
      processedBy: orNull(S('AdminRef')),
      createdAt: time(),
      processedAt: timeOrNull('2026-12-11T09:15:00.000Z'),
    }),
    AdminPayoutItem: { allOf: [S('AdminPayout'), obj({ host: S('AdminUser') })] },
    AdminPayoutDetail: obj({
      payout: S('AdminPayout'),
      host: S('AdminUser'),
      details: {
        type: ['object', 'null'],
        description:
          'Where to send the money: { vpa } for UPI, { accountName, accountNumber, ifsc } for bank. ' +
          'null when your role may not see it (detailsHidden), it was erased (detailsErased) or it cannot be decrypted on this server.',
        example: { vpa: 'asha@okaxis' },
      },
      detailsHidden: bool(false, { description: 'true when your role may not see the details' }),
      detailsErased: bool(false, { description: 'true when they were erased, 180 days after the host deleted the account' }),
      history: arr(S('AdminPayout'), { description: "The host's other payout requests, newest first (up to 10)" }),
    }),
    AdminPayment: {
      allOf: [
        S('AdminOrder'),
        obj({
          user: obj({ id: id('usr', 12), displayName: str('Asha'), avatarUrl: str(''), dialCode: str('91'), phone: strOrNull('9876543210', { description: 'Same rule as AdminUser.phone' }) }),
        }),
      ],
    },
    AdminSettings: obj({
      settings: obj({
        voiceCoinsPerMinute: int(4),
        videoCoinsPerMinute: int(6),
        hostSharePercent: int(40, { description: 'Host part of every call minute, room entry and gift; SJoy keeps the rest' }),
        vipName: str('VIP'),
        vipPriceInr: int(299),
        vipValidityDays: int(30),
        vipBenefits: arr(str('VIP badge on your profile')),
        roomEntryFeeCoins: intOrNull(20, { description: 'Fee to enter a paid room; null = paid rooms are free to enter' }),
        roomListenerLimit: intOrNull(50, { description: 'Most listeners one room can hold; null = no limit' }),
        roomVipSeats: int(5, { description: 'Of those, the last seats only VIP members can take (VIP priority access); used only with a limit' }),
        supportEmail: strOrNull('support@example.com', { description: 'Shown on the legal pages (delete account, privacy) and in GET /config. Set it before launch' }),
        newHostDays: int(5, { description: 'The New tab: hosts approved in the last this many days' }),
        ratingMinCallSeconds: int(60, { description: 'Shorter calls cannot be rated' }),
        hostMaxPhotos: int(10),
        coverVideoMaxSeconds: int(15),
        roomStageSeats: int(15, { description: 'Stage seats in every voice room' }),
        chatBlockedWords: arr(str('badword'), { description: 'Hidden as *** in room chat and room notices (whole words, any case)' }),
      }),
      updatedAt: timeOrNull('2026-12-11T09:15:00.000Z', { description: 'Last change to any setting; null = all defaults' }),
    }),
    AdminCoinPackage: obj({
      id: id('pkg', 2),
      coins: int(250),
      priceInr: int(99),
      isPopular: bool(true),
      isActive: bool(true, { description: 'false = hidden from the app' }),
      sortOrder: int(2, { description: 'Lower first' }),
      sold: int(41, { description: 'Paid orders of this package' }),
      createdAt: time(),
    }),
    AdminGift: obj({
      id: id('gft', 1),
      name: str('Rose'),
      icon: str('🌹', { description: 'An emoji or an image URL' }),
      animationUrl: strOrNull(null, { description: 'Lottie JSON played when the gift is sent' }),
      priceCoins: int(10),
      isActive: bool(true, { description: 'false = hidden from the app' }),
      sortOrder: int(1, { description: 'Lower first' }),
      sent: int(130, { description: 'Times sent' }),
      createdAt: time(),
    }),
    AdminAccount: {
      allOf: [
        S('Admin'),
        obj({ lockedUntil: timeOrNull(null, { description: 'Locked after 5 wrong passwords until then; a password reset unlocks' }) }),
      ],
    },
    AdminLegalPage: obj({
      slug: oneOfStr(LEGAL_SLUGS, 'terms'),
      title: str('Terms & Conditions'),
      url: str('https://sjoybackend.cyberimpulses.com/pages/terms', { description: 'The public web page the app opens' }),
      version: int(1),
      updatedAt: time(),
      acceptance: bool(true, { description: 'true for terms and host-agreement: users accept them, and a new version asks them again' }),
    }),
    AdminLegalPageDetail: {
      allOf: [
        S('AdminLegalPage'),
        obj({
          content: str('## 1. Who can use SJoy\nYou must be **18 or older**.', { description: 'The text in Markdown (the editor shows this)' }),
          html: str('<h2>1. Who can use SJoy</h2><p>You must be <strong>18 or older</strong>.</p>', { description: 'The page body as the app shows it' }),
          document: str('<!DOCTYPE html><html lang="en">...', { description: 'The whole web page, for a preview (iframe srcdoc)' }),
          updatedBy: { ...orNull(S('AdminRef')), description: 'Who saved it last; null = the starting text' },
        }),
      ],
    },
    AdminTicket: obj({
      id: id('tkt', 8),
      subject: str('Coins not added'),
      category: oneOfStr(SUPPORT_CATEGORIES, 'payment'),
      status: oneOfStr(['open', 'closed']),
      lastMessage: orNull(obj({ sender: oneOfStr(['user', 'admin'], 'user'), text: str('My coins did not arrive'), createdAt: time() })),
      unreadCount: int(1, { description: 'Messages from the user the team has not opened yet' }),
      createdAt: time(),
      lastMessageAt: time(),
      closedAt: timeOrNull(),
      closedBy: { type: ['string', 'null'], enum: ['user', 'admin', null], example: null },
      user: obj({
        id: id('usr', 12),
        displayName: str('Asha'),
        status: { type: ['string', 'null'], enum: ['active', 'suspended', 'blocked', 'deleted', null], example: 'active' },
        isHost: bool(false),
      }),
      waitingForReply: bool(true, { description: 'Open, and the user wrote last: the team owes a reply' }),
      closedByAdmin: { ...orNull(S('AdminRef')), description: 'When an admin closed it' },
    }),
    AdminTicketMessage: obj({
      id: id('tmsg', 31),
      sender: oneOfStr(['user', 'admin']),
      senderName: strOrNull(null, { description: '"SJoy Support" for team replies (what the user sees)' }),
      text: str('My coins did not arrive'),
      createdAt: time(),
      admin: { ...orNull(S('AdminRef')), description: 'Which admin wrote a team reply; null for the user' },
    }),
    AdminTicketView: obj({
      ticket: S('AdminTicket'),
      user: { ...orNull(S('AdminUser')), description: 'The user, with phone and balances' },
      messages: arr(S('AdminTicketMessage'), { description: 'The last 200 messages, oldest first' }),
      hasOlder: bool(false, { description: 'true when the ticket has more than 200 messages' }),
    }),
    AdminTicketReply: {
      allOf: [
        S('AdminTicketView'),
        obj({
          push: obj({
            status: oneOfStr(['sent', 'no_device', 'push_off', 'not_configured', 'failed', 'pending'], 'sent', {
              description:
                'sent: Firebase took it for the user\'s phone. no_device: no logged-in phone has saved its token (PUT /me/device). ' +
                'push_off: the user turned notifications off. not_configured: the server has no Firebase key. ' +
                'failed: Firebase refused the token. pending: no answer from Firebase within 5 s. ' +
                'The reply is saved and in the notification list in every case.',
            }),
            devices: int(1, { description: 'Phones it was sent to (sent), or tried (failed, not_configured); otherwise 0' }),
          }),
        }),
      ],
    },
    AdminBroadcast: obj({
      id: id('bc', 3),
      audience: oneOfStr(['chosen', 'hosts', 'users', 'everyone'], 'chosen', {
        description: 'chosen: the accounts the admin picked. hosts: approved hosts. users: accounts that are not hosts. everyone: both. Groups are active accounts only',
      }),
      title: str('New gifts are here'),
      message: str('Send the new Diwali gifts in voice rooms this week.'),
      status: oneOfStr(['sending', 'sent'], 'sent', { description: 'A group is sent in batches in the background: sending until every account has it' }),
      recipients: int(2, { description: 'Accounts it is for' }),
      done: int(2, { description: 'Accounts that have it in their notification list so far' }),
      push: obj(
        {
          sent: int(1, { description: 'At least one of their phones got the push' }),
          off: int(0, { description: 'Turned notifications off in the app' }),
          noPhone: int(1, { description: 'No logged-in phone has saved its push token' }),
          failed: int(0, { description: 'Firebase refused their phones, or the server has no Firebase key' }),
        },
        { description: 'Counts accounts, not phones. Every account still has it in the notification list' },
      ),
      admin: { ...orNull(S('AdminRef')), description: 'Who sent it' },
      createdAt: time(),
      finishedAt: timeOrNull('2026-12-19T10:00:02.000Z', { description: 'null while sending' }),
    }),
    AdminBroadcastView: obj({
      notification: S('AdminBroadcast'),
      users: arr(S('AdminUser'), { description: 'The chosen accounts (audience chosen); [] for a group' }),
    }),
    AdminAccountWithPassword: obj({
      admin: S('AdminAccount'),
      password: str('xY3kP9qLm2Rt8vWz', { description: 'Shown only in this response. Give it to the admin privately' }),
    }),
  };

  const settingsBody = obj(
    {
      voiceCoinsPerMinute: int(4, { minimum: 1, maximum: 10000 }),
      videoCoinsPerMinute: int(6, { minimum: 1, maximum: 10000 }),
      hostSharePercent: int(40, { minimum: 0, maximum: 100 }),
      vipName: str('VIP', { minLength: 1, maxLength: 30 }),
      vipPriceInr: int(299, { minimum: 1, maximum: 100000 }),
      vipValidityDays: int(30, { minimum: 1, maximum: 3650 }),
      vipBenefits: arr(str('VIP badge', { maxLength: 120 }), { minItems: 1, maxItems: 10 }),
      roomEntryFeeCoins: intOrNull(20, { minimum: 1, maximum: 100000 }),
      roomListenerLimit: intOrNull(50, { minimum: 2, maximum: 10000, description: 'null = no limit' }),
      roomVipSeats: int(5, { minimum: 0, maximum: 10000, description: 'Must be less than roomListenerLimit' }),
      supportEmail: strOrNull('support@example.com', { maxLength: 120, description: 'An email address; null removes it' }),
      newHostDays: int(5, { minimum: 1, maximum: 90 }),
      ratingMinCallSeconds: int(60, { minimum: 0, maximum: 3600 }),
      hostMaxPhotos: int(10, { minimum: 1, maximum: 20 }),
      coverVideoMaxSeconds: int(15, { minimum: 5, maximum: 60 }),
      roomStageSeats: int(15, { minimum: 1, maximum: 30, description: 'Fewer seats frees the seats that are gone in live rooms' }),
      chatBlockedWords: arr(str('badword', { minLength: 1, maxLength: 40 }), { maxItems: 500, description: 'Saved lower-case, without duplicates' }),
    },
    {
      optional: [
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
        'supportEmail',
      ],
    },
  );
  const packageFields = {
    coins: int(250, { minimum: 1, maximum: 1000000 }),
    priceInr: int(99, { minimum: 1, maximum: 100000 }),
    isPopular: bool(false),
    isActive: bool(true),
    sortOrder: int(2, { minimum: 0, maximum: 9999 }),
  };
  const giftFields = {
    name: str('Rose', { minLength: 1, maxLength: 40 }),
    icon: str('🌹', { description: 'An emoji (up to 16 characters) or an image URL (POST /admin/uploads)' }),
    animationUrl: strOrNull(null, { maxLength: 500, description: 'A Lottie JSON link (POST /admin/uploads); null removes it' }),
    priceCoins: int(10, { minimum: 1, maximum: 1000000 }),
    isActive: bool(true),
    sortOrder: int(1, { minimum: 0, maximum: 9999 }),
  };
  const bannerFields = {
    title: str('Get 20% extra coins', { minLength: 1, maxLength: 60 }),
    subtitle: str('Today only', { maxLength: 120 }),
    imageUrl: str('https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png', { maxLength: 500, description: 'Upload with POST /admin/uploads' }),
    action: str('wallet', { maxLength: 500, description: 'wallet, vip, match, an https link, or "" (nothing)' }),
    isActive: bool(true),
    sortOrder: int(1, { minimum: 0, maximum: 9999 }),
  };
  const allOptional = (fields) => Object.keys(fields);
  const adminName = str('Riya', { minLength: 1, maxLength: 80 });
  const roleField = oneOfStr(ROLES, 'support');

  const A = (o) => op({ auth: 'admin', ...o });

  const paths = {
    '/admin/auth/login': {
      post: op({
        tag: T.adminAuth,
        summary: 'Admin login',
        description:
          'Email and password. A Super Admin adds admins in the panel; the first one is created on the server with `npm run admin -- create`. ' +
          '5 wrong passwords in a row lock the account for 15 minutes.',
        auth: 'none',
        body: obj({ email: str('owner@example.com'), password: str('correct horse battery') }),
        response: S('AdminLogin'),
        errors: ['VALIDATION', 'INVALID_CREDENTIALS', 'FORBIDDEN'],
        limit: '30 per 15 minutes per IP, plus the 5-try lock per account',
      }),
    },
    '/admin/auth/me': {
      get: A({ tag: T.adminAuth, summary: 'Who is logged in', description: 'Use permissions to show only what this role may do.', response: S('AdminMe') }),
    },
    '/admin/auth/logout': {
      post: A({ tag: T.adminAuth, summary: 'Log out', description: 'Ends this session only.', response: S('Ok') }),
    },
    '/admin/auth/password': {
      post: A({
        tag: T.adminAuth,
        summary: 'Change my password',
        description: 'Logs out your other sessions; this one stays logged in.',
        body: obj({ currentPassword: str('old password'), newPassword: str('a new long password', { minLength: 10, maxLength: 128 }) }),
        response: S('Ok'),
        errors: ['VALIDATION'],
        limit: '10 per 15 minutes per admin',
      }),
    },

    '/admin/dashboard': {
      get: A({
        tag: T.adminDashboard,
        summary: 'Dashboard numbers',
        description: 'Totals, what is live now, pending work, and per-day figures for the last 7, 30 or 90 days.',
        roles: roles('dashboard.view'),
        query: [{ name: 'days', description: 'Period length', schema: { type: 'integer', enum: [7, 30, 90], default: 7 } }],
        response: S('Dashboard'),
        errors: ['VALIDATION'],
      }),
    },

    '/admin/users': {
      get: A({
        tag: T.adminUsers,
        summary: 'Users list',
        description: 'Newest first. `q` finds a usr_ id, phone digits (with or without the country code) or part of the name.',
        roles: roles('users.view'),
        query: [
          { name: 'q', description: 'Search text', schema: { type: 'string', maxLength: 80, example: '98765' } },
          { name: 'status', schema: { type: 'string', enum: ['active', 'suspended', 'blocked', 'deleted'] } },
          { name: 'type', description: 'host = approved hosts, applicant = pending application, user = everyone else', schema: { type: 'string', enum: ['user', 'host', 'applicant'] } },
          { name: 'vip', description: 'true = VIP now', schema: { type: 'string', enum: ['true', 'false'] } },
          ...pageQ(),
        ],
        response: offsetPageOf(S('AdminUser')),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/users/{id}': {
      get: A({ tag: T.adminUsers, summary: 'User detail', roles: roles('users.view'), path: userPath, response: S('AdminUserView'), errors: ['NOT_FOUND'] }),
    },
    '/admin/users/{id}/wallet-ledger': {
      get: A({ tag: T.adminUsers, summary: 'User coin ledger', description: 'Every coin movement, newest first.', roles: roles('users.view'), path: userPath, query: pageQ(20), response: offsetPageOf(S('AdminLedgerItem')), errors: ['VALIDATION', 'NOT_FOUND'] }),
    },
    '/admin/users/{id}/earnings-ledger': {
      get: A({ tag: T.adminUsers, summary: 'Host earnings ledger', description: 'Earnings and payouts, newest first. Empty for non-hosts.', roles: roles('users.view'), path: userPath, query: pageQ(20), response: offsetPageOf(S('AdminLedgerItem')), errors: ['VALIDATION', 'NOT_FOUND'] }),
    },
    '/admin/users/{id}/calls': {
      get: A({ tag: T.adminUsers, summary: 'User calls', description: 'Calls made and received, newest first.', roles: roles('users.view'), path: userPath, query: pageQ(20), response: offsetPageOf(S('AdminCall')), errors: ['VALIDATION', 'NOT_FOUND'] }),
    },
    '/admin/users/{id}/payments': {
      get: A({ tag: T.adminUsers, summary: 'User payments', description: 'Coin and VIP orders, newest first.', roles: roles('users.view'), path: userPath, query: pageQ(20), response: offsetPageOf(S('AdminOrder')), errors: ['VALIDATION', 'NOT_FOUND'] }),
    },
    '/admin/users/{id}/reports': {
      get: A({
        tag: T.adminUsers,
        summary: 'Reports about or by a user',
        roles: roles('users.view'),
        path: userPath,
        query: [{ name: 'side', description: 'against = reports about this user; filed = reports this user sent', schema: { type: 'string', enum: ['against', 'filed'], default: 'against' } }, ...pageQ(20)],
        response: offsetPageOf(S('AdminReport')),
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
    },
    '/admin/users/{id}/status': {
      post: A({
        tag: T.adminUsers,
        summary: 'Suspend, block or reactivate',
        description:
          'Suspend or block ends their calls (end reason "admin"), their room (room.ended reason "admin_closed") and match search, takes a host offline and drops their sockets. ' +
          'The app then gets ACCOUNT_SUSPENDED / ACCOUNT_BLOCKED. A reason (3+ characters) is required except for active. Sends a push. ' +
          'A deleted account cannot be changed (INVALID_STATE).',
        roles: roles('users.status'),
        path: userPath,
        body: obj({ status: oneOfStr(['active', 'suspended', 'blocked'], 'suspended'), reason: str('Abusive messages', { maxLength: 500 }) }, { optional: ['reason'] }),
        response: S('AdminUserView'),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/users/{id}/coins': {
      post: A({
        tag: T.adminUsers,
        summary: 'Add or remove coins',
        description:
          'For refunds and fixing mistakes. The user sees a wallet row ("Refund", "Coins added by support" or "Coins removed by support"), ' +
          'not the reason; the reason is in the audit log and in the admin wallet ledger. A refund only adds coins. ' +
          'Removing more coins than they have is refused. Adding sends a push.',
        roles: roles('coins.adjust'),
        path: userPath,
        limit: '60 per 15 minutes per admin',
        body: obj(
          {
            direction: oneOfStr(['credit', 'debit'], 'credit', { description: 'credit adds, debit removes' }),
            kind: oneOfStr(['refund', 'correction'], 'refund', { description: 'Default correction' }),
            coins: int(40, { minimum: 1, maximum: 100000 }),
            reason: str('Call dropped after 10 seconds', { minLength: 3, maxLength: 500 }),
          },
          { optional: ['kind'] },
        ),
        response: obj({ user: S('AdminUserDetail'), adjustment: S('CoinAdjustment') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/users/{id}/vip': {
      post: A({
        tag: T.adminUsers,
        summary: 'Activate or deactivate VIP',
        description:
          'activate adds days to a running membership, or starts one now (default days: vipValidityDays from settings). ' +
          'deactivate ends it now; it then shows as expired. Not a payment: the reason and the dates before and after go to the audit log. Sends a push.',
        roles: roles('vip.manage'),
        path: userPath,
        limit: '60 per 15 minutes per admin',
        body: obj(
          {
            action: oneOfStr(['activate', 'deactivate']),
            days: int(30, { minimum: 1, maximum: 3650, description: 'Only with activate' }),
            reason: str('Compensation for a failed payment', { minLength: 3, maxLength: 500 }),
          },
          { optional: ['days'] },
        ),
        response: S('AdminUserView'),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },

    '/admin/users/{id}/frame': {
      post: A({
        tag: T.adminUsers,
        summary: 'Give or remove a picture frame',
        description: 'king, queen or vip around the user\'s picture in the app; null removes it (a VIP member then shows the vip frame while the membership runs). Written to the audit log.',
        roles: roles('users.frame'),
        path: userPath,
        body: obj({ frame: { type: ['string', 'null'], enum: ['king', 'queen', 'vip', null], example: 'king' } }),
        response: S('AdminUserView'),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },

    '/admin/hosts': {
      get: A({
        tag: T.adminHosts,
        summary: 'Host applications',
        description:
          'Users who applied, with their latest application. Pending comes oldest first (a queue); the others newest first, unless sort is given. `q` also matches the name on the ID. ' +
          'Each row has the ranking fields (rating, ratingCount, popularityScore, isBoosted, boost, level).',
        roles: roles('hosts.view'),
        query: [
          { name: 'sort', description: 'popularity (highest score first) or rating (best first, unrated last)', schema: { type: 'string', enum: ['popularity', 'rating'] } },
          { name: 'verification', schema: { type: 'string', enum: ['pending', 'approved', 'rejected', 'all'], default: 'pending' } },
          { name: 'availability', schema: { type: 'string', enum: ['online', 'offline', 'busy'] } },
          { name: 'status', schema: { type: 'string', enum: ['active', 'suspended', 'blocked'] } },
          { name: 'q', description: 'Search text', schema: { type: 'string', maxLength: 80 } },
          ...pageQ(),
        ],
        response: offsetPageOf(S('HostQueueItem')),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/hosts/{id}': {
      get: A({
        tag: T.adminHosts,
        summary: 'Host application detail',
        description: '404 when the user never applied.',
        roles: roles('hosts.view'),
        path: userPath,
        response: S('HostDetail'),
        errors: ['NOT_FOUND'],
      }),
    },
    '/admin/hosts/{id}/approve': {
      post: A({ tag: T.adminHosts, summary: 'Approve application', description: 'The user becomes a host (offline until they go online). Sends a push.', roles: roles('hosts.review'), path: userPath, response: S('HostDetail'), errors: ['NOT_FOUND', 'INVALID_STATE'] }),
    },
    '/admin/hosts/{id}/reject': {
      post: A({
        tag: T.adminHosts,
        summary: 'Reject application',
        description: 'The app shows the reason; the user can apply again. Sends a push.',
        roles: roles('hosts.review'),
        path: userPath,
        body: obj({ reason: str('ID photo is blurry', { minLength: 3, maxLength: 500 }) }),
        response: S('HostDetail'),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/hosts/{id}/boost': {
      post: A({
        tag: T.adminHosts,
        summary: 'Boost a host',
        description: 'isBoosted puts the host first in For you and Popular; boost (0-20) is added to the popularity score (applied at once). Approved hosts only. Written to the audit log.',
        roles: roles('hosts.boost'),
        path: userPath,
        body: obj({ isBoosted: bool(true), boost: int(10, { minimum: 0, maximum: 20 }) }, { optional: ['isBoosted', 'boost'] }),
        response: S('HostDetail'),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/host-media': {
      get: A({
        tag: T.adminHosts,
        summary: 'Host photos and videos to review',
        description: 'Pending comes oldest first (a queue); the others newest first. Accounts deleted by their owner are left out.',
        roles: roles('hosts.view'),
        query: [
          { name: 'status', schema: { type: 'string', enum: ['pending', 'approved', 'rejected', 'all'], default: 'pending' } },
          { name: 'kind', schema: { type: 'string', enum: ['photo', 'video'] } },
          { name: 'hostId', description: 'Only this host', schema: { type: 'string', example: 'usr_5' } },
          ...pageQ(24),
        ],
        response: offsetPageOf(S('AdminMedia')),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/host-media/counts': {
      get: A({ tag: T.adminHosts, summary: 'Media counts by status', roles: roles('hosts.view'), response: obj({ pending: int(4), approved: int(120), rejected: int(9) }) }),
    },
    '/admin/host-media/{id}/approve': {
      post: A({
        tag: T.adminHosts,
        summary: 'Approve a photo or video',
        description: 'It shows in the app at once. Approving a cover video removes the host\'s earlier approved video.',
        roles: roles('hosts.review'),
        path: [pathId('med', 'Media')],
        response: obj({ item: S('AdminMedia') }),
        errors: ['NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/host-media/{id}/reject': {
      post: A({
        tag: T.adminHosts,
        summary: 'Reject a photo or video',
        description: 'The host sees the reason and gets a media.rejected push. An approved item can be rejected too (it leaves the app).',
        roles: roles('hosts.review'),
        path: [pathId('med', 'Media')],
        body: obj({ reason: str('Face not clearly visible', { minLength: 3, maxLength: 200 }) }),
        response: obj({ item: S('AdminMedia') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/hosts/{id}/kyc/{kycId}/{document}': {
      get: A({
        tag: T.adminHosts,
        summary: 'ID document file',
        description: 'The uploaded file, not cached. Each view is written to the audit log.',
        roles: roles('kyc.documents'),
        path: [
          ...userPath,
          pathId('kyc', 'Application', 'kycId'),
          { name: 'document', description: 'Which file', schema: { type: 'string', enum: ['identity', 'age-proof'] } },
        ],
        response: {
          description: 'The file',
          content: Object.fromEntries(['image/jpeg', 'image/png', 'application/pdf'].map((t) => [t, { schema: { type: 'string', format: 'binary' } }])),
        },
        errors: ['NOT_FOUND'],
      }),
    },

    '/admin/payouts': {
      get: A({
        tag: T.adminPayouts,
        summary: 'Payout requests',
        description:
          'Waiting requests come oldest first (a queue); the others newest first. `q` finds a pay_ id, or the host by name, phone or usr_ id. ' +
          'totalCoins adds up the coins of every matching request (all pages).',
        roles: roles('payouts.view'),
        query: [
          { name: 'status', schema: { type: 'string', enum: ['pending', 'paid', 'rejected', 'all'], default: 'pending' } },
          { name: 'method', schema: { type: 'string', enum: ['upi', 'bank'] } },
          { name: 'host', description: 'Only this host', schema: { type: 'string', example: 'usr_5' } },
          { name: 'q', description: 'Search text', schema: { type: 'string', maxLength: 80 } },
          ...pageQ(),
        ],
        response: {
          allOf: [offsetPageOf(S('AdminPayoutItem')), obj({ totalCoins: int(1800, { description: 'Coins of all matching requests' }) })],
        },
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
    },
    '/admin/payouts/{id}': {
      get: A({
        tag: T.adminPayouts,
        summary: 'Payout request detail',
        description:
          `The UPI / bank details only for ${rolesFor('payouts.manage').map((r) => ROLE_LABELS[r]).join(' and ')}; ` +
          'every time they are shown it is written to the audit log (payout.details_view).',
        roles: roles('payouts.view'),
        path: [pathId('pay', 'Payout')],
        response: S('AdminPayoutDetail'),
        errors: ['NOT_FOUND'],
      }),
    },
    '/admin/payouts/{id}/paid': {
      post: A({
        tag: T.adminPayouts,
        summary: 'Mark payout as paid',
        description:
          'Send the money first (bank or UPI, outside the app), then record it here with the transfer reference (UTR) and the rupees sent. ' +
          'The coins were already taken from the host\'s earnings when they asked. Sends the host a push.',
        roles: roles('payouts.manage'),
        path: [pathId('pay', 'Payout')],
        body: obj(
          {
            reference: str('UTR 4455 6677', { minLength: 4, maxLength: 100, description: 'Letters, digits, spaces and . / _ -' }),
            amountInr: int(250, { minimum: 1, maximum: 10000000, description: 'Whole rupees sent' }),
            note: str('Paid by IMPS', { maxLength: 500, description: 'For the audit log only' }),
          },
          { optional: ['note'] },
        ),
        response: obj({ payout: S('AdminPayout') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/payouts/{id}/reject': {
      post: A({
        tag: T.adminPayouts,
        summary: 'Reject payout',
        description: 'The coins go back to the host\'s earnings balance; the app shows the reason. Sends the host a push.',
        roles: roles('payouts.manage'),
        path: [pathId('pay', 'Payout')],
        body: obj({ reason: str('Account number does not match the name', { minLength: 3, maxLength: 500 }) }),
        response: obj({ payout: S('AdminPayout') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },

    '/admin/payments': {
      get: A({
        tag: T.adminPayments,
        summary: 'Coin and VIP orders',
        description:
          'Newest first. `q` finds an ord_ id, a Razorpay order_ or pay_ id, or the buyer by name, phone or usr_ id. ' +
          'paidAmountInr adds up the paid orders that match the filters (all pages).',
        roles: roles('payments.view'),
        query: [
          { name: 'status', schema: { type: 'string', enum: ['pending', 'paid', 'failed'] } },
          { name: 'purpose', schema: { type: 'string', enum: ['coins', 'vip'] } },
          { name: 'user', description: 'Only this user', schema: { type: 'string', example: 'usr_12' } },
          { name: 'q', description: 'Search text', schema: { type: 'string', maxLength: 80 } },
          ...pageQ(),
        ],
        response: { allOf: [offsetPageOf(S('AdminPayment')), obj({ paidAmountInr: int(14990) })] },
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
    },

    '/admin/settings': {
      get: A({ tag: T.adminSettings, summary: 'Prices and settings', roles: roles('settings.view'), response: S('AdminSettings') }),
      patch: A({
        tag: T.adminSettings,
        summary: 'Change prices and settings',
        description:
          'Send only what changes. Calls, room entries, gifts and orders already started keep their price; the app reads the new values from GET /config. ' +
          'Only real changes are saved and written to the audit log ({ before, after }); 400 "Nothing changed" otherwise. ' +
          'A change to roomEntryFeeCoins (paid rooms), roomListenerLimit, roomVipSeats or roomStageSeats (all rooms) sends room.updated to the live rooms it affects; ' +
          'fewer roomStageSeats also frees the seats that are gone (room.seats).',
        roles: roles('settings.edit'),
        body: settingsBody,
        response: S('AdminSettings'),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/coin-packages': {
      get: A({ tag: T.adminSettings, summary: 'Coin packages', description: 'Hidden ones too, in app order.', roles: roles('settings.view'), response: obj({ items: arr(S('AdminCoinPackage')) }) }),
      post: A({
        tag: T.adminSettings,
        summary: 'Add coin package',
        roles: roles('settings.edit'),
        body: obj(packageFields, { optional: ['isPopular', 'isActive', 'sortOrder'] }),
        response: obj({ package: S('AdminCoinPackage') }),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/coin-packages/{id}': {
      patch: A({
        tag: T.adminSettings,
        summary: 'Change or hide coin package',
        description: 'Packages are hidden (isActive false), never deleted. Orders already started keep their price.',
        roles: roles('settings.edit'),
        path: [pathId('pkg', 'Coin package')],
        body: obj(packageFields, { optional: allOptional(packageFields) }),
        response: obj({ package: S('AdminCoinPackage') }),
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
    },
    '/admin/gifts': {
      get: A({ tag: T.adminSettings, summary: 'Gifts', description: 'Hidden ones too, in app order.', roles: roles('settings.view'), response: obj({ items: arr(S('AdminGift')) }) }),
      post: A({
        tag: T.adminSettings,
        summary: 'Add gift',
        roles: roles('settings.edit'),
        body: obj(giftFields, { optional: ['animationUrl', 'isActive', 'sortOrder'] }),
        response: obj({ gift: S('AdminGift') }),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/gifts/{id}': {
      patch: A({
        tag: T.adminSettings,
        summary: 'Change or hide gift',
        description: 'Gifts are hidden (isActive false), never deleted.',
        roles: roles('settings.edit'),
        path: [pathId('gft', 'Gift')],
        body: obj(giftFields, { optional: allOptional(giftFields) }),
        response: obj({ gift: S('AdminGift') }),
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
    },

    '/admin/banners': {
      get: A({ tag: T.adminSettings, summary: 'Home banners', description: 'Hidden ones too, in app order.', roles: roles('settings.view'), response: obj({ items: arr(S('AdminBanner')) }) }),
      post: A({
        tag: T.adminSettings,
        summary: 'Add a banner',
        description: 'Active banners show in GET /config (banners), by sortOrder.',
        roles: roles('settings.edit'),
        body: obj(bannerFields, { optional: ['subtitle', 'action', 'isActive', 'sortOrder'] }),
        response: obj({ banner: S('AdminBanner') }),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/banners/{id}': {
      patch: A({
        tag: T.adminSettings,
        summary: 'Change or hide a banner',
        roles: roles('settings.edit'),
        path: [pathId('bnr', 'Banner')],
        body: obj(bannerFields, { optional: allOptional(bannerFields) }),
        response: obj({ banner: S('AdminBanner') }),
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
      delete: A({ tag: T.adminSettings, summary: 'Delete a banner', roles: roles('settings.edit'), path: [pathId('bnr', 'Banner')], response: S('Ok'), errors: ['NOT_FOUND'] }),
    },
    '/admin/uploads': {
      post: A({
        tag: T.adminSettings,
        summary: 'Upload a banner image, gift icon or gift animation',
        description: 'JPG, PNG, WebP or GIF image, or a Lottie JSON animation, up to 5 MB. Returns the public URL to put in a banner or gift.',
        roles: roles('settings.edit'),
        limit: '60 per hour per admin',
        multipart: obj({ file: { type: 'string', format: 'binary' } }),
        response: obj({ url: str('https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png'), type: oneOfStr(['image', 'animation']), bytes: int(48213) }),
        errors: ['VALIDATION', 'UNSUPPORTED_FORMAT'],
      }),
    },

    '/admin/admins': {
      get: A({ tag: T.adminAdmins, summary: 'Admin accounts', roles: roles('admins.manage'), response: obj({ items: arr(S('AdminAccount')) }) }),
      post: A({
        tag: T.adminAdmins,
        summary: 'Add admin',
        description: 'A password is generated and returned once; they change it under My account.',
        roles: roles('admins.manage'),
        body: obj({ email: str('riya@example.com', { maxLength: 190 }), name: adminName, role: roleField }),
        response: S('AdminAccountWithPassword'),
        errors: ['VALIDATION', 'INVALID_STATE'],
        limit: '30 per 15 minutes per admin, with reset-password',
      }),
    },
    '/admin/admins/{id}': {
      patch: A({
        tag: T.adminAdmins,
        summary: 'Change admin name or role',
        description: 'A new role applies from their next request. You cannot change your own role, and one active Super Admin must stay.',
        roles: roles('admins.manage'),
        path: [pathId('adm', 'Admin')],
        body: obj({ name: adminName, role: roleField }, { optional: ['name', 'role'] }),
        response: obj({ admin: S('AdminAccount') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/admins/{id}/status': {
      post: A({
        tag: T.adminAdmins,
        summary: 'Disable or enable admin',
        description: 'Disabling logs them out everywhere. Not for yourself; one active Super Admin must stay.',
        roles: roles('admins.manage'),
        path: [pathId('adm', 'Admin')],
        body: obj({ status: oneOfStr(['active', 'disabled'], 'disabled') }),
        response: obj({ admin: S('AdminAccount') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/admins/{id}/reset-password': {
      post: A({
        tag: T.adminAdmins,
        summary: 'Reset admin password',
        description: 'New password returned once; also unlocks the account and logs them out everywhere. For your own password use POST /admin/auth/password.',
        roles: roles('admins.manage'),
        path: [pathId('adm', 'Admin')],
        response: S('AdminAccountWithPassword'),
        errors: ['VALIDATION', 'NOT_FOUND'],
        limit: '30 per 15 minutes per admin, with add admin',
      }),
    },

    '/admin/reports': {
      get: A({
        tag: T.adminReports,
        summary: 'Reports',
        description:
          'Open reports come oldest first (a queue); the others newest first. `q` finds an rpt_ id, or the person reported by name, phone or usr_ id. ' +
          'subjectOpenReports shows repeat offenders.',
        roles: roles('reports.view'),
        query: [
          { name: 'status', schema: { type: 'string', enum: ['open', 'closed', 'all'], default: 'open' } },
          { name: 'reason', schema: { type: 'string', enum: [...REPORT_REASONS] } },
          { name: 'targetType', description: 'app = problem reports from the app Settings', schema: { type: 'string', enum: ['user', 'call', 'room', 'app'] } },
          { name: 'outcome', schema: { type: 'string', enum: REVIEW_OUTCOMES } },
          { name: 'subject', description: 'Reports about this person', schema: { type: 'string', example: 'usr_5' } },
          { name: 'reporter', description: 'Reports sent by this person', schema: { type: 'string', example: 'usr_9' } },
          { name: 'q', description: 'Search text', schema: { type: 'string', maxLength: 80 } },
          ...pageQ(),
        ],
        response: offsetPageOf(S('AdminReportItem')),
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
    },
    '/admin/reports/{id}': {
      get: A({
        tag: T.adminReports,
        summary: 'Report detail with evidence',
        description:
          `Reporter, the person reported (status, report counts, other reports) and where it happened. For a chat, the last 50 messages up to the report, ` +
          `only for ${rolesFor('reports.review').map((r) => ROLE_LABELS[r]).join(' and ')} and only when the reporter is in that chat; ` +
          'every time they are shown it is written to the audit log (report.chat_view).',
        roles: roles('reports.view'),
        path: [pathId('rpt', 'Report')],
        response: S('AdminReportDetail'),
        errors: ['NOT_FOUND'],
      }),
    },
    '/admin/reports/{id}/review': {
      post: A({
        tag: T.adminReports,
        summary: 'Close a report with a decision',
        description:
          'dismissed: nothing to do. warned: the person gets `message` as a push and the `account.warning` socket event (never who reported them). ' +
          'suspended / blocked: also sets their account status, like POST /admin/users/{id}/status, with `note` as the reason ' +
          '(a stricter status they already have is kept; statusChanged says if it changed). ' +
          'closeOthers closes their other open reports with the same decision. Every reporter gets a "report reviewed" push.',
        roles: roles('reports.review'),
        path: [pathId('rpt', 'Report')],
        body: obj(
          {
            outcome: oneOfStr(REVIEW_OUTCOMES, 'warned'),
            note: str('Asked for phone numbers twice', { maxLength: 500, description: 'Admin only. Required (3+) for suspended and blocked' }),
            message: str('Sharing phone numbers is not allowed on SJoy.', { maxLength: 300, description: 'Required (3+) for warned: what they see' }),
            closeOthers: bool(false),
          },
          { optional: ['note', 'message', 'closeOthers'] },
        ),
        response: obj({ report: S('AdminReport'), closedReports: int(1, { description: 'This one plus closeOthers' }), statusChanged: bool(false) }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },

    '/admin/live': {
      get: A({
        tag: T.adminLive,
        summary: 'Calls and voice rooms happening now',
        description: 'Ringing and active calls, live rooms (with listeners and gift coins) and how many people are in random match search.',
        roles: roles('live.view'),
        response: S('AdminLive'),
      }),
    },
    '/admin/calls/{id}/end': {
      post: A({
        tag: T.adminLive,
        summary: 'End a call',
        description:
          'An active call ends with endReason "admin" (both apps get call.ended); a ringing one is cancelled. Minutes already charged stay charged.',
        roles: roles('live.end'),
        path: [pathId('call', 'Call')],
        body: obj({ reason: str('Nudity reported during the call', { minLength: 3, maxLength: 300, description: 'For the audit log' }) }),
        response: obj({ call: S('AdminCallSummary') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/rooms/{id}/end': {
      post: A({
        tag: T.adminLive,
        summary: 'End a voice room',
        description: 'Everyone in it gets room.ended with reason "admin_closed". Entry fees are not refunded.',
        roles: roles('live.end'),
        path: [pathId('room', 'Room')],
        body: obj({ reason: str('Hate speech in the room', { minLength: 3, maxLength: 300, description: 'For the audit log' }) }),
        response: obj({ room: S('AdminRoom') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/rooms/{id}/entry': {
      post: A({
        tag: T.adminLive,
        summary: 'Make a live room free or paid',
        description:
          'Paid rooms charge the one standard entry fee (roomEntryFeeCoins in settings, which must be set first). ' +
          'Only people who join after the change pay; nobody inside is charged or refunded. The room gets the socket event room.updated.',
        roles: roles('rooms.entry'),
        path: [pathId('room', 'Room')],
        body: obj({ isPaid: bool(true) }),
        response: obj({ room: S('AdminRoom') }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },

    '/admin/rooms/{id}/messages': {
      get: A({
        tag: T.adminLive,
        summary: 'Room chat (moderation)',
        description: 'Newest first, deleted messages too (deletedAt). Also the room and who is muted in its chat. Works for ended rooms.',
        roles: roles('live.view'),
        path: [pathId('room', 'Room')],
        query: [{ name: 'type', schema: { type: 'string', enum: ['text', 'gift', 'join', 'system'] } }, ...pageQ(50)],
        response: {
          allOf: [
            offsetPageOf(S('AdminRoomMessage')),
            obj({
              room: S('AdminRoom'),
              mutedUsers: arr(obj({ user: userRef, admin: { ...orNull(obj({ id: id('adm', 1), name: str('Riya') })) }, createdAt: time() })),
            }),
          ],
        },
        errors: ['VALIDATION', 'NOT_FOUND'],
      }),
    },
    '/admin/rooms/{id}/messages/{messageId}/delete': {
      post: A({
        tag: T.adminLive,
        summary: 'Delete a room chat message',
        description: 'Everyone in the room gets room.message_deleted. Written to the audit log with the text.',
        roles: roles('live.end'),
        path: [pathId('room', 'Room'), pathId('rmsg', 'Room message', 'messageId')],
        response: obj({ ok: bool(true), messageId: id('rmsg', 51) }),
        errors: ['NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/rooms/{id}/chat-mute': {
      post: A({
        tag: T.adminLive,
        summary: 'Mute or unmute someone in a room chat',
        description: 'A muted user gets CHAT_MUTED when sending in this room, and the socket event room.chat_muted. Written to the audit log.',
        roles: roles('live.end'),
        path: [pathId('room', 'Room')],
        body: obj({ userId: id('usr', 12), muted: bool(true) }),
        response: obj({ ok: bool(true), mutedUsers: arr(obj({ user: userRef, admin: { ...orNull(obj({ id: id('adm', 1), name: str('Riya') })) }, createdAt: time() })) }),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },

    '/admin/pages': {
      get: A({
        tag: T.adminLegal,
        summary: 'Legal pages',
        description: 'Terms & Conditions, Privacy Policy, Community Guidelines, Host Agreement and Delete account: the pages the app opens in a WebView.',
        roles: roles('legal.view'),
        response: obj({ items: arr(S('AdminLegalPage')) }),
      }),
    },
    '/admin/pages/{slug}': {
      get: A({
        tag: T.adminLegal,
        summary: 'One legal page (for the editor)',
        roles: roles('legal.view'),
        path: [{ name: 'slug', schema: { type: 'string', enum: LEGAL_SLUGS } }],
        response: S('AdminLegalPageDetail'),
        errors: ['NOT_FOUND'],
      }),
      put: A({
        tag: T.adminLegal,
        summary: 'Save a legal page',
        description:
          'The text is Markdown: `## Heading`, `### Small heading`, `**bold**`, `*italic*`, `- list`, `1. list`, `[text](https://...)`, `---`. ' +
          'HTML is shown as text, never run. `{{supportEmail}}` becomes the support email from settings. The app sees the change at once. ' +
          'newVersion (terms and host-agreement only) raises the version: every user (or host) must accept the page again (mustAcceptTerms / mustAcceptAgreement). ' +
          'Leave it off for small fixes. Written to the audit log (page.update: title, version and text length before and after).',
        roles: roles('legal.edit'),
        path: [{ name: 'slug', schema: { type: 'string', enum: LEGAL_SLUGS } }],
        body: obj(
          {
            title: str('Terms & Conditions', { minLength: 2, maxLength: 120 }),
            content: str('## 1. Who can use SJoy\nYou must be **18 or older**.', { minLength: 20, maxLength: 100000 }),
            newVersion: bool(false, { description: 'Only for terms and host-agreement (VALIDATION on the others)' }),
          },
          { optional: ['newVersion'] },
        ),
        response: S('AdminLegalPageDetail'),
        errors: ['VALIDATION', 'NOT_FOUND'],
        limit: '30 per minute per admin',
      }),
    },
    '/admin/support/tickets': {
      get: A({
        tag: T.adminSupport,
        summary: 'Support tickets',
        description: 'Open (default): tickets waiting for a reply first, the longest wait first. Closed and all: latest message first.',
        roles: roles('support.view'),
        query: [
          { name: 'status', schema: { type: 'string', enum: ['open', 'closed', 'all'], default: 'open' } },
          { name: 'waiting', description: 'true = only open tickets the team owes a reply (the sidebar badge)', schema: { type: 'string', enum: ['true', 'false'] } },
          { name: 'category', schema: { type: 'string', enum: SUPPORT_CATEGORIES } },
          { name: 'user', description: 'One user\'s tickets', schema: { type: 'string', example: 'usr_12' } },
          { name: 'q', description: 'Ticket id (tkt_8), user id (usr_12), or part of the subject, name or phone', schema: { type: 'string' } },
          ...pageQ(25),
        ],
        response: offsetPageOf(S('AdminTicket')),
        errors: ['VALIDATION'],
      }),
    },
    '/admin/support/tickets/{id}': {
      get: A({
        tag: T.adminSupport,
        summary: 'Ticket with its messages',
        description: 'Opening it marks the user\'s messages read for the team.',
        roles: roles('support.view'),
        path: [pathId('tkt', 'Ticket')],
        response: S('AdminTicketView'),
        errors: ['NOT_FOUND'],
      }),
    },
    '/admin/support/tickets/{id}/messages': {
      post: A({
        tag: T.adminSupport,
        summary: 'Reply',
        description:
          'The user sees it from "SJoy Support" (never the admin name): socket support.message, a push and a row in the notification list (support.reply). ' +
          'Replying to a closed ticket opens it again. `push` says whether the user\'s phone got the push, and if not, why.',
        roles: roles('support.reply'),
        path: [pathId('tkt', 'Ticket')],
        body: obj({ text: str('Sorry! We are checking your payment.', { maxLength: 2000 }) }),
        response: S('AdminTicketReply'),
        errors: ['VALIDATION', 'NOT_FOUND'],
        limit: '60 per minute per admin',
      }),
    },
    '/admin/support/tickets/{id}/close': {
      post: A({
        tag: T.adminSupport,
        summary: 'Close a ticket',
        description: 'The user gets support.ticket, a push and a list row (support.closed). They can still write in it, which opens it again. Audit: support.close.',
        roles: roles('support.reply'),
        path: [pathId('tkt', 'Ticket')],
        response: S('AdminTicketView'),
        errors: ['NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/support/tickets/{id}/reopen': {
      post: A({
        tag: T.adminSupport,
        summary: 'Reopen a ticket',
        description: 'The user gets support.ticket. Audit: support.reopen.',
        roles: roles('support.reply'),
        path: [pathId('tkt', 'Ticket')],
        response: S('AdminTicketView'),
        errors: ['NOT_FOUND', 'INVALID_STATE'],
      }),
    },
    '/admin/notifications/audiences': {
      get: A({
        tag: T.adminNotifications,
        summary: 'Group sizes',
        description: 'How many active accounts each group has now, for the "Send to" choice. pushReady is false when the server has no working Firebase key (then nobody gets a push, only the list row).',
        roles: roles('notifications.send'),
        response: obj({ everyone: int(1250), hosts: int(85), users: int(1165), pushReady: bool(true) }),
      }),
    },
    '/admin/notifications': {
      get: A({
        tag: T.adminNotifications,
        summary: 'Sent notifications',
        description: 'Newest first.',
        roles: roles('notifications.send'),
        query: pageQ(25),
        response: offsetPageOf(S('AdminBroadcast')),
        errors: ['VALIDATION'],
      }),
      post: A({
        tag: T.adminNotifications,
        summary: 'Send a notification',
        description:
          'A subject and a message. Every account gets a row in its notification list (type announcement), the socket event notification.new and a push (Android channel general), ' +
          'following its push setting. The app shows the team as SJoy, never the admin name.\n\n' +
          '- **chosen**: userIds with 1 to 100 usr_ ids. Suspended and blocked accounts can be chosen; deleted ones cannot. Sent before the answer comes back (status sent, with the push counts).\n' +
          '- **hosts**, **users**, **everyone**: active accounts only. Needs confirm: true. Answers at once with status sending; the rest goes out in the background (GET /admin/notifications/{id} shows how far it got). ' +
          'Only one group notification is sent at a time (INVALID_STATE).\n\n' +
          'Audit: notification.send.',
        roles: roles('notifications.send'),
        body: obj(
          {
            audience: oneOfStr(['chosen', 'hosts', 'users', 'everyone'], 'chosen'),
            userIds: arr(str('usr_12'), { description: 'Only for chosen: 1 to 100 ids', maxItems: 100 }),
            title: str('New gifts are here', { maxLength: 100 }),
            message: str('Send the new Diwali gifts in voice rooms this week.', { maxLength: 500 }),
            confirm: bool(true, { description: 'Must be true for a group' }),
          },
          { optional: ['userIds', 'confirm'] },
        ),
        response: S('AdminBroadcastView'),
        errors: ['VALIDATION', 'INVALID_STATE'],
        limit: '30 per hour per admin',
      }),
    },
    '/admin/notifications/{id}': {
      get: A({
        tag: T.adminNotifications,
        summary: 'A sent notification',
        description: 'With the chosen accounts. Ask again while status is sending to see the progress.',
        roles: roles('notifications.send'),
        path: [pathId('bc', 'Notification')],
        response: S('AdminBroadcastView'),
        errors: ['NOT_FOUND'],
      }),
    },
    '/admin/audit-logs': {
      get: A({
        tag: T.adminAudit,
        summary: 'Audit log',
        description: 'Every admin action, newest first.',
        roles: roles('audit.view'),
        query: [
          { name: 'action', schema: { type: 'string', enum: AUDIT_ACTIONS } },
          { name: 'target', description: 'Id of what was changed: usr_, kyc_, adm_, pay_, pkg_, gft_, rpt_, call_, room_ or tkt_', schema: { type: 'string', example: 'usr_12' } },
          { name: 'admin', description: 'Who did it', schema: { type: 'string', example: 'adm_1' } },
          ...pageQ(50),
        ],
        response: offsetPageOf(S('AuditEntry')),
        errors: ['VALIDATION'],
      }),
    },
  };

  return { schemas, paths, roleLabels: ROLE_LABELS };
}
