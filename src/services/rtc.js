// Voice/video connection details (Agora RTC).
// Channel = the call or room id (call_7, room_3). Each user joins with their account id as an
// Agora *user account* (usr_12), so the apps use joinChannelWithUserAccount, not an int uid.
// A token lasts RTC_TOKEN_SECONDS. Before it runs out (Agora: onTokenPrivilegeWillExpire) the app
// asks the same /rtc route again and passes the new token to renewToken.
// Without AGORA_APP_ID / AGORA_APP_CERTIFICATE: provider "pending" and an empty token.
import agoraToken from 'agora-token';
import { env } from '../config/env.js';

const { RtcTokenBuilder, RtcRole } = agoraToken;

export const RTC_TOKEN_SECONDS = 3600;

// role: 'publisher' (talks / shows video) or 'subscriber' (only listens). Agora enforces subscriber
// only when co-host authentication is turned on for the project (Agora support does that);
// until then the app must keep a listener's mic off itself.
export function rtcCredentials(channel, account, role = 'publisher', now = new Date()) {
  const expiresAt = new Date(now.getTime() + RTC_TOKEN_SECONDS * 1000).toISOString();
  if (!env.agora) return { provider: 'pending', appId: null, channel, token: '', uid: account, expiresAt };
  const token = RtcTokenBuilder.buildTokenWithUserAccount(
    env.agora.appId,
    env.agora.appCertificate,
    channel,
    account,
    role === 'subscriber' ? RtcRole.SUBSCRIBER : RtcRole.PUBLISHER,
    RTC_TOKEN_SECONDS,
    RTC_TOKEN_SECONDS,
  );
  return { provider: 'agora', appId: env.agora.appId, channel, token, uid: account, expiresAt };
}
