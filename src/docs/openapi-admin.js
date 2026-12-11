// Admin panel API (/v1/admin/*) for the OpenAPI document. openapi.js passes in its helpers.
// No imports that need a .env.
import { ROLES, ROLE_LABELS, PERMISSION_NAMES, rolesFor } from '../services/admin/permissions.js';
import { AUDIT_ACTIONS } from '../services/admin/actions.js';

export function adminSpec(h) {
  const { S, obj, orNull, str, strOrNull, int, bool, oneOfStr, id, time, timeOrNull, arr, op, pathId, T } = h;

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
        phone: str('9876543210'),
        status: oneOfStr(['active', 'suspended', 'blocked']),
        isVip: bool(false),
        vipExpiresAt: timeOrNull(),
        hostVerification: oneOfStr(['none', 'pending', 'approved', 'rejected']),
        availability: oneOfStr(['online', 'offline', 'busy'], 'offline'),
        coinBalance: int(250),
        earningsBalance: int(0, { description: 'Host earnings not paid out yet (coins)' }),
        createdAt: time(),
      },
      { description: 'A user as the admin panel sees it: with phone number and balances.' },
    ),
    AdminUserDetail: {
      allOf: [
        S('AdminUser'),
        obj({ bio: str('Hello there'), ageConfirmed: bool(true), hostOnlinePref: bool(false), updatedAt: time() }),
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
      refType: str('order', { description: 'order, call, room_join, gift_send or payout' }),
      refId: str('ord_15'),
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
      targetType: oneOfStr(['user', 'call', 'room']),
      targetId: str('usr_5'),
      target: orNull(userRef),
      contextType: oneOfStr(['chat', 'call', 'room']),
      contextId: str('cnv_3'),
      reason: str('Spam or scam'),
      details: str(''),
      status: oneOfStr(['open', 'reviewed', 'closed']),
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
          documents: {
            type: ['array', 'null'],
            description: 'null when your role may not see ID documents. Open one with GET /admin/hosts/{id}/kyc/{kycId}/{document}',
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
      targetType: { type: ['string', 'null'], enum: ['user', 'admin', 'verification', null], example: 'user' },
      targetId: strOrNull('usr_12'),
      details: {
        type: ['object', 'null'],
        description: 'Depends on the action, e.g. { before, after, reason }',
        example: { before: { status: 'active' }, after: { status: 'suspended' }, reason: 'Abusive messages' },
      },
      ip: str('203.0.113.7'),
      createdAt: time(),
    }),
  };

  const A = (o) => op({ auth: 'admin', ...o });

  const paths = {
    '/admin/auth/login': {
      post: op({
        tag: T.adminAuth,
        summary: 'Admin login',
        description:
          'Email and password (admins are created on the server with `npm run admin -- create`). ' +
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
          { name: 'status', schema: { type: 'string', enum: ['active', 'suspended', 'blocked'] } },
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
          'Suspend or block ends their calls (end reason "admin"), their room and match search, takes a host offline and drops their sockets. ' +
          'The app then gets ACCOUNT_SUSPENDED / ACCOUNT_BLOCKED. A reason (3+ characters) is required except for active. Sends a push.',
        roles: roles('users.status'),
        path: userPath,
        body: obj({ status: oneOfStr(['active', 'suspended', 'blocked'], 'suspended'), reason: str('Abusive messages', { maxLength: 500 }) }, { optional: ['reason'] }),
        response: S('AdminUserView'),
        errors: ['VALIDATION', 'NOT_FOUND', 'INVALID_STATE'],
      }),
    },

    '/admin/hosts': {
      get: A({
        tag: T.adminHosts,
        summary: 'Host applications',
        description: 'Users who applied, with their latest application. Pending comes oldest first (a queue); the others newest first. `q` also matches the name on the ID.',
        roles: roles('hosts.view'),
        query: [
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

    '/admin/audit-logs': {
      get: A({
        tag: T.adminAudit,
        summary: 'Audit log',
        description: 'Every admin action, newest first.',
        roles: roles('audit.view'),
        query: [
          { name: 'action', schema: { type: 'string', enum: AUDIT_ACTIONS } },
          { name: 'target', description: 'Id of what was changed', schema: { type: 'string', example: 'usr_12' } },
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
