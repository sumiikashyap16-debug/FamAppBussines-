const express = require('express');
const cors = require('cors');
const Imap = require('imap');
const { simpleParser } = require('mailparser');

const app = express();
app.use(cors());
app.use(express.json());

// In-memory session store (gmail -> payments)
const sessions = {};

// ================= START: Gmail connect test =================
app.post('/start', (req, res) => {
  const { gmail, appPassword } = req.body;

  if (!gmail || !appPassword) {
    return res.json({ status: 'error', message: 'Gmail/App Password missing' });
  }

  const imap = new Imap({
    user: gmail,
    password: appPassword.replace(/\s/g, ''),
    host: 'imap.gmail.com',
    port: 993,
    tls: true,
    tlsOptions: { rejectUnauthorized: false }
  });

  imap.once('ready', () => {
    imap.end();
    sessions[gmail] = { payments: [], connected: true };
    // Background listener start
    listenGmail(gmail, appPassword.replace(/\s/g, ''));
    res.json({ status: 'ok', message: 'Gmail connected' });
  });

  imap.once('error', (err) => {
    res.json({ status: 'error', message: 'Gmail connect fail: ' + err.message });
  });

  imap.connect();
});

// ================= Gmail Background Listener =================
function listenGmail(gmail, appPassword) {
  const imap = new Imap({
    user: gmail,
    password: appPassword,
    host: 'imap.gmail.com',
    port: 993,
    tls: true,
    tlsOptions: { rejectUnauthorized: false }
  });

  imap.once('ready', () => {
    imap.openBox('INBOX', false, () => {
      checkUnseen(imap, gmail);
    });
  });

  imap.once('error', (err) => console.log('IMAP error:', err.message));
  imap.connect();

  // Har 60 sec me naye emails check karo
  setInterval(() => {
    if (imap.state !== 'authenticated') return;
    checkUnseen(imap, gmail);
  }, 60000);
}

function checkUnseen(imap, gmail) {
  imap.search(['UNSEEN'], (err, results) => {
    if (err || !results || results.length === 0) return;
    const fetch = imap.fetch(results, { bodies: '' });
    fetch.on('message', (msg) => {
      msg.on('body', (stream) => {
        simpleParser(stream, (err, parsed) => {
          if (err) return;
          processEmail(gmail, parsed);
        });
      });
    });
  });
}

// ================= FamPay email parse =================
function processEmail(gmail, parsed) {
  const subject = (parsed.subject || '').toLowerCase();
  const text = (parsed.text || '').toLowerCase();
  const body = subject + ' ' + text;

  // FamPay email detect
  if (!body.includes('fampay') && !body.includes('fam pay')) return;

  // Amount nikaalo (₹100 / Rs.100 / INR 100)
  const amountMatch = body.match(/(?:₹|rs\.?|inr)\s*([\d,]+)/i);
  const amount = amountMatch ? amountMatch[1].replace(/,/g, '') : '0';

  // Sender name nikaalo ("from Sumit Kumar" / "Sumit Kumar sent")
  let sender = 'Kisi ne';
  const senderMatch = body.match(/(?:from|sent by|dwara)\s+([a-z\s]{3,30})/i);
  if (senderMatch) sender = senderMatch[1].trim();

  // UTR nikaalo (12 digit)
  const utrMatch = body.match(/\b(\d{12})\b/);
  const utr = utrMatch ? utrMatch[1] : 'N/A';

  if (!sessions[gmail]) sessions[gmail] = { payments: [] };
  sessions[gmail].payments.push({
    amount,
    sender: sender.replace(/\b\w/g, c => c.toUpperCase()),
    utr,
    time: new Date().toISOString()
  });
}

// ================= POLL: frontend payments maange =================
app.get('/poll', (req, res) => {
  const { gmail } = req.query;
  const s = sessions[gmail];
  if (!s) return res.json({ payments: [] });
  const payments = s.payments;
  s.payments = []; // ek baar bhej ke clear
  res.json({ payments });
});

// ================= Health check =================
app.get('/', (req, res) => {
  res.json({ status: 'ok', message: 'FamApp backend running' });
});

// ================= Vercel export =================
module.exports = app;
