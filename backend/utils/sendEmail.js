const { google } = require('googleapis');

const getGmailClient = () => {
  const {
    GMAIL_USER,
    GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET,
    GMAIL_REFRESH_TOKEN,
  } = process.env;

  if (
    !GMAIL_USER ||
    !GMAIL_CLIENT_ID ||
    !GMAIL_CLIENT_SECRET ||
    !GMAIL_REFRESH_TOKEN
  ) {
    throw new Error('Gmail API environment variables are missing');
  }

  const oauth2Client = new google.auth.OAuth2(
    GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET,
    'https://developers.google.com/oauthplayground'
  );

  oauth2Client.setCredentials({
    refresh_token: GMAIL_REFRESH_TOKEN,
  });

  return google.gmail({
    version: 'v1',
    auth: oauth2Client,
  });
};

const emailConfigured = () => {
  return Boolean(
    process.env.GMAIL_USER &&
    process.env.GMAIL_CLIENT_ID &&
    process.env.GMAIL_CLIENT_SECRET &&
    process.env.GMAIL_REFRESH_TOKEN
  );
};

const getTransporter = () => {
  return getGmailClient();
};

const sendEmail = async ({ to, subject, text, html }) => {
  if (!emailConfigured()) {
    throw new Error('Gmail API configuration is missing');
  }

  try {
    const boundary = 'QuizMaster_' + Date.now();

    const message = [
      `From: QuizMaster <${process.env.GMAIL_USER}>`,
      `To: ${to}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(text || '').toString('base64'),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(html || '').toString('base64'),
      `--${boundary}--`,
    ].join('\r\n');

    const raw = Buffer.from(message).toString('base64url');

    const gmail = getGmailClient();

    const response = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw },
    });

    console.log(
      `[email-otp] Gmail email sent successfully: ${response.data.id}`
    );

    return response.data;

  } catch (error) {
    console.error('[email-otp] Gmail API failed:', error.message);
    throw new Error(error.message);
  }
};

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

const layout = (body) => `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0f2a3d">
    <h2 style="color:#1d5fd6;margin:0 0 16px">QuizMaster</h2>
    ${body}
  </div>`;

const sendPasswordResetEmail = (user, resetUrl, minutes) =>
  sendEmail({
    to: user.email,
    subject: 'Reset your QuizMaster password',
    text:
      `Hi ${user.name},\n\nWe received a request to reset your QuizMaster password.\n` +
      `Open this link within ${minutes} minutes to choose a new password:\n\n${resetUrl}\n\n` +
      `If you did not request this, you can ignore this email.`,
    html: layout(`
      <p>Hi ${escapeHtml(user.name)},</p>
      <p>We received a request to reset your QuizMaster password. This link works once and expires in ${minutes} minutes.</p>
      <p><a href="${resetUrl}" style="display:inline-block;background:#12935c;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Reset password</a></p>
      <p style="font-size:13px;color:#5b6b7b">Or copy this link into your browser:<br>${escapeHtml(resetUrl)}</p>
      <p style="font-size:13px;color:#5b6b7b">If you did not request this, you can ignore this email.</p>`),
  });

const sendVerificationOtpEmail = (user, otp, minutes) =>
  sendEmail({
    to: user.email,
    subject: `${otp} is your QuizMaster verification code`,
    text:
      `Hi ${user.name},\n\nYour QuizMaster verification code is: ${otp}\n\n` +
      `It expires in ${minutes} minutes. If you did not register, ignore this email.`,
    html: layout(`
      <p>Hi ${escapeHtml(user.name)},</p>
      <p>Use this code to verify your email and finish registering:</p>
      <p style="font-size:32px;letter-spacing:8px;font-weight:bold;color:#1d5fd6;margin:16px 0">${otp}</p>
      <p style="font-size:13px;color:#5b6b7b">The code expires in ${minutes} minutes. If you did not register, you can ignore this email.</p>`),
  });

const sendPasswordChangedEmail = (user) =>
  sendEmail({
    to: user.email,
    subject: 'Your QuizMaster password was changed',
    text:
      `Hi ${user.name},\n\nYour QuizMaster password was just changed. ` +
      `If this was not you, request a new password reset immediately and contact your administrator.`,
    html: layout(`
      <p>Hi ${escapeHtml(user.name)},</p>
      <p>Your QuizMaster password was just changed.</p>
      <p style="color:#5b6b7b">If this was not you, reset your password again immediately and contact your administrator.</p>`),
  });

module.exports = {
  emailConfigured,
  getTransporter,
  sendEmail,
  sendVerificationOtpEmail,
  sendPasswordResetEmail,
  sendPasswordChangedEmail,
};
