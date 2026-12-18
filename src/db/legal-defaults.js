// First text of the legal pages, put in by the migration. Admins edit it in the panel
// (Legal pages); this file is not read again after that. It is a starting draft: the client
// should have it checked before launch. {{supportEmail}} becomes the support email from Settings.

export const LEGAL_SLUGS = Object.freeze(['terms', 'privacy', 'guidelines', 'host-agreement', 'delete-account']);

export const LEGAL_DEFAULTS = {
  terms: {
    title: 'Terms & Conditions',
    content: `These Terms & Conditions ("Terms") are an agreement between you and SJoy ("SJoy", "we", "us"). They apply when you use the SJoy app and its services. By creating an account you accept these Terms and our Privacy Policy.

## 1. Who can use SJoy
- You must be **18 years or older**.
- You may have only one account, and the details you give must be true.
- You must not use SJoy if we have suspended or blocked an account of yours before.

## 2. Your account
- You log in with your mobile number and a one-time code (OTP). Keep your phone and codes safe.
- You are responsible for everything done with your account.
- We may ask you to confirm your age, name or other details at any time.

## 3. Coins, payments and VIP
- Coins are bought with money through our payment partner. Prices are shown in the app before you pay.
- Coins are used for calls, voice rooms and gifts inside SJoy only. They have no cash value, cannot be transferred and cannot be exchanged for money.
- Coins you have used are not refunded. Coins you bought are refunded only where the law requires it or where we decide to, for example when a payment went through but no coins were added.
- VIP membership lasts for the number of days shown when you buy it. It is not renewed automatically.
- We may change prices. A change never affects a call that has already started.

## 4. Calls, voice rooms and gifts
- Calls are charged per started minute at the price shown in the app. A call ends by itself when your coins run out.
- Paid voice rooms charge the entry fee each time you join. There is no refund when you leave or the room ends.
- Gifts cannot be taken back once sent.
- SJoy does not record your calls or voice rooms.

## 5. Hosts
Hosts are users we have verified to take calls and run voice rooms. Hosts also accept the Host Agreement. Hosts are not employees or agents of SJoy, and SJoy is not responsible for what a host says or does.

## 6. How you must behave
You must follow our Community Guidelines. In short:
- Be respectful.
- No sexual content, harassment, hate, threats or illegal content.
- No sharing personal contact details or asking for money outside the app.
- No pretending to be someone else.

## 7. Reports, suspension and blocking
- You can report a person, call or room, and block anyone.
- We review reports. We may warn you, end your calls or rooms, or suspend or block your account if you break these Terms or the Community Guidelines.
- Coins or earnings in an account blocked for breaking the rules may be lost.

## 8. Deleting your account
You can delete your account at any time, in the app (Settings → Delete account) or on the Delete Your Account page. Coins and unpaid earnings are lost when you delete it. See the Delete Account page for what we keep and for how long.

## 9. Our responsibility
- SJoy is provided "as is". We try to keep it working, but we cannot promise it will always be available or free of errors.
- As far as the law allows, we are not liable for indirect loss, or for what other users say or do.
- Nothing in these Terms limits rights you have by law.

## 10. Changes to these Terms
We may change these Terms. When the change is important, the app asks you to accept the new version before you go on.

## 11. Law
These Terms are governed by the laws of India.

## 12. Contact and grievances
For help, use **Help & Support** in the app or write to {{supportEmail}}.
`,
  },

  privacy: {
    title: 'Privacy Policy',
    content: `This Privacy Policy explains what information SJoy ("we") collects when you use the SJoy app, how we use it and the choices you have.

## 1. What we collect
- **Account:** your mobile number, display name, bio, photo, gender (optional) and your confirmation that you are 18 or older.
- **Hosts:** the full name, age, identity document and age-proof document given in the host application, and the UPI or bank details given for payouts.
- **Activity:**
  - chat messages and voice notes;
  - the time, length and cost of calls;
  - the voice rooms you joined;
  - gifts, coin purchases, VIP and your wallet history.
- **Payments:** order and payment ids from our payment partner. We never see or store your card, UPI PIN or bank login.
- **Device:** a push notification token, your app version and basic technical logs such as IP address.
- **Support and safety:** reports you send or receive, blocks, and your Help & Support messages.

## 2. How we use it
- To run SJoy: log you in, connect calls and voice rooms, deliver messages, charge coins and pay hosts.
- To keep SJoy safe: review reports, prevent fraud and enforce our rules.
- To send notifications you can turn off in the app's settings.
- To answer your support requests.
- To follow the law.

## 3. Who we share it with
We share only what each service needs to work:
- **Voice and video calls:** a real-time audio/video provider connects calls. We do not record calls or voice rooms.
- **Push notifications:** Google Firebase Cloud Messaging.
- **Payments:** our payment partner (Razorpay).
- **Login codes:** an SMS provider.
- **The law:** police or courts when Indian law requires it.

Other users see only your display name, photo, bio and VIP badge. They never see your phone number or wallet. We do not sell your information.

## 4. How long we keep it
- While your account is open, we keep your information.
- When you delete your account, your profile is removed at once.
  - As the IT Rules, 2021 require, we keep your mobile number, chats, identity documents and payout details for 180 days. Then we delete them.
  - Payment and wallet records are kept as long as tax and accounting law requires, without your name or number.
  - Reports and records needed for safety are also kept.
- Notifications older than 90 days are deleted.

## 5. Your choices
- Edit your profile in the app.
- Turn push notifications or message previews off in Settings.
- Block people.
- Delete your account at any time (Settings → Delete account, or on the Delete Your Account page).
- Ask us about your information through Help & Support or at {{supportEmail}}.

## 6. Security
Identity documents are kept in private storage that only authorised SJoy staff can open, and every view is logged. No system is perfectly secure, but we work to protect your information.

## 7. Children
SJoy is only for people 18 or older. If we learn that a user is younger, we close the account.

## 8. Changes
We may update this policy. We will tell you in the app when the change is important.

## 9. Contact
Help & Support in the app, or {{supportEmail}}.
`,
  },

  guidelines: {
    title: 'Community Guidelines',
    content: `SJoy is a place to talk and have fun. These rules keep it safe for everyone. Breaking them can lead to a warning, the end of a call or room, or your account being suspended or blocked.

## Be respectful
- Treat people the way you want to be treated.
- No bullying, harassment, insults, threats or hate against anyone, including because of religion, caste, gender, sexuality or where they come from.

## Keep it clean
- No nudity, sexual acts or sexual requests, on video or in voice, chat or photos.
- No violent, shocking or illegal content.
- No promotion of drugs, weapons, gambling or self-harm.

## Adults only
- SJoy is for people 18 or older.
- Report anyone who seems younger.

## Stay safe inside the app
- Do not share phone numbers, addresses, social media handles or other contact details.
- Do not ask for, offer or send money, gifts or payments outside SJoy.
- Never share OTPs, passwords or bank details with anyone.

## Be real
- No fake profiles and no pretending to be another person, a host or SJoy staff.
- No spam, scams, advertising or links to other apps.

## Hosts
- Hosts follow these rules and the Host Agreement.
- Hosts must be polite to every caller and listener and must not push anyone to spend coins.

## If something is wrong
- **Report:** use Report in the chat, call history or voice room. We review every report. The other person is never told who reported them.
- **Block:** blocking someone stops their messages and calls and hides them from you.
- **Danger:** if someone is in danger, contact the local police first.
`,
  },

  'host-agreement': {
    title: 'Host Agreement',
    content: `This Host Agreement is between you and SJoy. It applies when you apply to become a host and while you are a host. It adds to the Terms & Conditions and the Community Guidelines, which also apply to you.

## 1. Who can be a host
- You must be **18 years or older**.
- You must give your real full name and age, and a valid identity document and age-proof document.
- SJoy decides whether to approve an application and may ask for more information.

## 2. Your relationship with SJoy
- You are an independent user of the platform. You are not an employee, partner or agent of SJoy.
- You choose when you are online.
- You are responsible for any taxes on what you earn.

## 3. How you earn
- When users pay coins for calls with you, entry to your paid voice rooms or gifts to you, you earn the host share of those coins. The share is shown in the app and may change; a change never affects a call that has already started.
- Earnings are shown in coins in your host dashboard.
- You can ask for a payout to your own UPI ID or bank account. SJoy checks each request before paying it. Only one request can wait at a time.
- SJoy may hold or cancel earnings that come from fraud, payment reversals, fake activity or breaking the rules.

## 4. How you must behave
- Follow the Community Guidelines on every call and in every room.
- No sexual content.
- No sharing contact details.
- No asking for money or payments outside SJoy.
- Never pressure a user to spend coins or send gifts.
- Do not record calls or rooms, and do not share what users tell you.
- Keep your profile honest. Your photo and name must be your own.

## 5. Your documents and data
Your identity and age-proof documents are stored privately and are seen only by authorised SJoy staff to verify you. Every view is logged. See the Privacy Policy.

## 6. Suspension and ending
- SJoy may stop you from hosting, or suspend or block your account, if you break this agreement, the Terms or the Community Guidelines.
- You can stop being active at any time by going offline, or delete your account once any payout request has been settled. Unpaid earnings are lost when you delete your account.

## 7. Changes
SJoy may change this agreement. When the change is important, the app asks you to accept the new version before you go on hosting.

## 8. Contact
Help & Support in the app, or {{supportEmail}}.

By ticking "I agree to the Host Agreement" when you apply, you accept this agreement.
`,
  },

  'delete-account': {
    title: 'Delete Your Account',
    content: `You can delete your SJoy account and the personal information linked to it at any time.

## Delete it in the app
1. Open the SJoy app and log in.
2. Go to **Settings**.
3. Tap **Delete account** and confirm.

## Delete it on this page
Tap **Delete my account** at the top of this page. Enter the mobile number of your account and the code we send to it by SMS. You do not need the app.

Either way, your account is deleted at once.

## If neither works
Write to {{supportEmail}} from any email address. Give the mobile number of your SJoy account (with the country code) and ask for it to be deleted. To protect you, we may ask you to confirm that the number is yours. We delete the account within 7 days.

## What is deleted at once
- Your profile: display name, bio, photo and gender.
- Your logins and push notification tokens. You are logged out on every phone.
- Your favourites and notifications.

## What happens to coins and earnings
- Coins left in your wallet are lost and are not refunded.
- **Hosts:** unpaid earnings are lost. If a payout request is still waiting, wait until it is paid or rejected, then delete the account.

## What is deleted after 180 days
The IT Rules, 2021 ask us to keep some details for 180 days after an account is deleted. During that time your messages stay in the other person's chat, shown as from "Deleted user". After 180 days we delete:
- your mobile number;
- your chats and voice notes (they also leave the other person's chat list);
- the ID documents of your host application;
- the UPI or bank details of your payouts;
- your Help & Support tickets and your block list.

During the 180 days you can sign up again with the same number as a new account, unless the old account was suspended or blocked. For a suspended or blocked account we keep only a coded fingerprint of the number, never the number itself, so that it cannot sign up again.

## What we keep longer
- **Payment and wallet records, payouts and calls:** kept as long as tax and accounting law requires, without your name or number.
- **Reports and safety records:** kept so that they can still be reviewed.
`,
  },
};
