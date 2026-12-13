const nodemailer = require('nodemailer');

let transporter;

// Builds the SMTP connection from environment variables (only once)
// True only when real SMTP settings are present (the placeholder from .env.example does not count)
const emailConfigured = () => {
  const host = (process.env.SMTP_HOST || '').trim();
  return Boolean(host) && !/example\.com$/i.test(host) && !/^your_/i.test(process.env.SMTP_USER || 'x');
};

const getTransporter = () => {
  if (transporter) return transporter;

  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_HOST) {
    throw new Error('SMTP is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS in .env');
  }

  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT) || 587,
    secure: SMTP_SECURE === 'true', // true for port 465, false for 587 (STARTTLS)
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
  });
  return transporter;
};

const sendEmail = ({ to, subject, text, html }) =>
  getTransporter().sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to,
    subject,
    text,
    html,
  });

// User names are typed by users, so escape them before putting them in HTML
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
      `If you did not request this, you can ignore this email. Your password will not change.`,
    html: layout(`
      <p>Hi ${escapeHtml(user.name)},</p>
      <p>We received a request to reset your QuizMaster password. This link works once and expires in ${minutes} minutes.</p>
      <p><a href="${resetUrl}" style="display:inline-block;background:#12935c;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Reset password</a></p>
      <p style="font-size:13px;color:#5b6b7b">Or copy this link into your browser:<br>${resetUrl}</p>
      <p style="font-size:13px;color:#5b6b7b">If you did not request this, you can ignore this email. Your password will not change.</p>`),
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

module.exports = { emailConfigured, getTransporter, sendEmail, sendVerificationOtpEmail, sendPasswordResetEmail, sendPasswordChangedEmail };
