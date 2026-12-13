// Checks the SMTP settings from .env and (optionally) sends a real test mail.
//   npm run check:email                -> only tests the login to the mail server
//   npm run check:email you@gmail.com  -> also sends a test mail to that address
require('dotenv').config();
const { emailConfigured, getTransporter, sendEmail } = require('../utils/sendEmail');

(async () => {
  if (!emailConfigured()) {
    console.log('NOT configured: set real SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and EMAIL_FROM in backend/.env');
    console.log('(smtp.example.com and your_smtp_username are only placeholders.)');
    process.exit(1);
  }
  try {
    await getTransporter().verify();
    console.log(`OK: logged in to ${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587}`);
    const to = process.argv[2];
    if (to) {
      await sendEmail({ to, subject: 'QuizMaster test email', text: 'If you can read this, password reset emails will work.' });
      console.log(`Test mail sent to ${to}. Check the inbox (and spam).`);
    }
  } catch (err) {
    console.log('FAILED:', err.message);
    if (/Invalid login|535|Username and Password/i.test(err.message)) console.log('Hint (Gmail): turn on 2-step verification and use a 16-character App Password in SMTP_PASS, not your normal password.');
    if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(err.message)) console.log('Hint: wrong SMTP_HOST / SMTP_PORT, or the network blocks outgoing mail.');
    process.exit(1);
  }
})();
