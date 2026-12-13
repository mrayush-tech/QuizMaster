const crypto = require('crypto');

// Test codes: 8 characters from an alphabet without look-alikes (no 0, O, 1, I, L), e.g. 7K3F9PX2.
// Shown as "7K3F-9PX2" so it is easy to read out and type. About 850 billion possibilities (31^8).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 31 characters
const LENGTH = 8;

const generateTestCode = () => Array.from(crypto.randomBytes(LENGTH), (b) => ALPHABET[b % ALPHABET.length]).join('');

// "7k3f-9px2" / " 7K3F 9PX2 " -> "7K3F9PX2"
const normalizeTestCode = (input) => String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const formatTestCode = (code) => (code ? `${code.slice(0, 4)}-${code.slice(4)}` : '');

module.exports = { generateTestCode, normalizeTestCode, formatTestCode, LENGTH };
