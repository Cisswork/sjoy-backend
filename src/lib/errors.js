// Every failure leaves the API as: { "error": { "code": "...", "message": "..." } }
export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const validation = (m) => new AppError(400, 'VALIDATION', m);
export const unauthorized = (m = 'Please log in again') => new AppError(401, 'UNAUTHORIZED', m);
export const forbidden = (m = 'You are not allowed to do this') => new AppError(403, 'FORBIDDEN', m);
export const notFound = (m = 'Not found') => new AppError(404, 'NOT_FOUND', m);
export const insufficientCoins = (m = 'Not enough coins. Please recharge.') =>
  new AppError(402, 'INSUFFICIENT_COINS', m);
export const userBlocked = (m = 'You cannot interact with this user') => new AppError(403, 'USER_BLOCKED', m);
export const hostNotApproved = (m = 'Host verification is not approved') =>
  new AppError(403, 'HOST_NOT_APPROVED', m);
export const termsNotAccepted = () =>
  new AppError(400, 'TERMS_NOT_ACCEPTED', 'Please accept the Terms & Conditions and Privacy Policy to sign up');
export const ageNotConfirmed = () => new AppError(403, 'AGE_NOT_CONFIRMED', 'Please confirm you are 18 or older');
export const profileIncomplete = () => new AppError(403, 'PROFILE_INCOMPLETE', 'Please add a display name first');
export const alreadyInCall = (m = 'You are already in a call') => new AppError(409, 'ALREADY_IN_CALL', m);
export const hostUnavailable = (m = 'This host is not available right now') =>
  new AppError(409, 'HOST_UNAVAILABLE', m);
export const invalidState = (m) => new AppError(409, 'INVALID_STATE', m);
export const paymentProviderError = () =>
  new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Payment could not be started. Please try again in a moment.');
export const alreadyPending = () => new AppError(409, 'ALREADY_PENDING', 'Your host application is already under review');
export const alreadyApproved = () => new AppError(409, 'ALREADY_APPROVED', 'You are already an approved host');
export const roomEnded = () => new AppError(409, 'ROOM_ENDED', 'This room has ended');
export const roomFull = (m = 'This room is full') => new AppError(409, 'ROOM_FULL', m);
export const vipSeatsOnly = () =>
  new AppError(409, 'VIP_SEATS_ONLY', 'This room is full. Only VIP seats are left. Become a VIP member to join.');
export const payoutPending = () =>
  new AppError(409, 'PAYOUT_PENDING', 'You have a payout request in progress. Wait until it is paid or rejected.');
export const accountDeleted = () => new AppError(403, 'ACCOUNT_DELETED', 'This account was deleted');
export const offerExpired = (m = 'This match offer has expired') => new AppError(409, 'OFFER_EXPIRED', m);
export const tooManyRequests = (m = 'Too many requests. Please try again later.') =>
  new AppError(429, 'TOO_MANY_REQUESTS', m);
export const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Wrong email or password');

// Host media (gallery photos and cover video).
export const mediaLimit = (m) => new AppError(409, 'MEDIA_LIMIT', m);
export const videoTooLong = (max) => new AppError(400, 'VIDEO_TOO_LONG', `The video can be at most ${max} seconds`);
export const unsupportedFormat = (m) => new AppError(400, 'UNSUPPORTED_FORMAT', m);
export const videoUnavailable = () =>
  new AppError(503, 'VIDEO_PROCESSING_UNAVAILABLE', 'Videos cannot be processed on the server right now. Try again later.');
// Call ratings.
export const alreadyRated = () => new AppError(409, 'ALREADY_RATED', 'You already rated this call');
export const callTooShort = (min) => new AppError(400, 'CALL_TOO_SHORT', `Only calls of at least ${min} seconds can be rated`);
// Room chat.
export const chatMuted = () => new AppError(403, 'CHAT_MUTED', 'SJoy muted you in this room chat');
export const messageBlocked = (m) => new AppError(400, 'MESSAGE_BLOCKED', m);
