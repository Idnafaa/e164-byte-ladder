// Fastest Phone Normalizer: messy international numbers -> E.164 (or INVALID).
// One pass over the input bytes. Digits of the current line are collected in a
// reused 64-byte scratch; the answer is written straight into a preallocated
// output buffer. No strings, no regex, no per-line allocation on the hot path.
//
// Rules (kit brief, seven steps): drop a trailing extension (x / ext / ext. /
// extension / # plus 1-6 digits); strip noise (space, tab, - . / ( )); one
// optional leading +; 00 / 011 international prefixes; a bare trunk 0 is
// INVALID; exactly ten digits starting 2-9 are North American (+1); otherwise
// the digits start with one of 46 calling codes, an optional trunk 0 after
// the code is dropped where the table says so, and the national number must
// have a listed length and not start with 0 (Italy +39 keeps its 0; +1 must
// start 2-9).
//
// Calling-code table, packed: info = trunk bit (32768) | length mask
// (bit L set = national length L allowed). Two lookup arrays, by 2-digit and
// 3-digit code; 0 means "not in the table". No code prefixes another, and a
// code never starts with 0, so at most one lookup can hit.
const fs = require('fs');
const T2 = new Int32Array(100);
const T3 = new Int32Array(1000);
// Flat code/info pairs: one array, no per-entry subarray allocation at startup.
const PAIRS = [
  20,34560, 27,33280, 30,1024, 31,33280, 32,33536, 33,33280, 34,512,
  39,4032, 40,33280, 41,33280, 44,34304, 45,256, 46,33664, 47,256,
  48,512, 49,36800, 51,33536, 52,1024, 55,35840, 56,512, 60,34560,
  61,33280, 64,34560, 65,256, 66,33536, 81,34304, 82,34560, 84,34304,
  86,35840, 90,33792, 91,33792, 92,34304, 94,33280,
  212,33280, 234,34048, 254,33280, 351,512, 353,33664, 380,33280,
  420,512, 852,256, 886,33536, 966,33280, 971,33536, 972,33536,
];
for (let k = 0; k < PAIRS.length; k += 2) {
  const code = PAIRS[k];
  (code < 100 ? T2 : T3)[code] = PAIRS[k + 1];
}

const name = fs.readdirSync('/input')[0];
const buf = fs.readFileSync('/input/' + name);
const n = buf.length;
let out = Buffer.allocUnsafe(n + 65536);
let op = 0;
const dig = new Uint8Array(64);
let pos = 0;
while (pos < n) {
  let dn = 0, plus = 0, bad = 0, i = pos;
  while (i < n) {
    const c = buf[i];
    if (c >= 48 && c <= 57) { if (dn < 64) dig[dn] = c - 48; dn++; i++; continue; }
    if (c === 32 || c === 45 || c === 46 || c === 47 || c === 40 || c === 41 || c === 9) { i++; continue; }
    if (c === 10) break;
    if (c === 43) { if (plus || dn) bad = 1; plus = 1; i++; continue; }
    if (c === 13) { if (i + 1 >= n || buf[i + 1] === 10) { i++; break; } bad = 1; i++; continue; }
    if (c === 35 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      // First letter or #: the rest of the line must be an extension.
      let j = i;
      if (c === 35 || (c | 32) === 120) j = i + 1;                       // # or x
      else if ((c | 32) === 101 && i + 2 < n && (buf[i + 1] | 32) === 120 && (buf[i + 2] | 32) === 116) {
        if (i + 8 < n && (buf[i + 3] | 32) === 101 && (buf[i + 4] | 32) === 110 &&
            (buf[i + 5] | 32) === 115 && (buf[i + 6] | 32) === 105 &&
            (buf[i + 7] | 32) === 111 && (buf[i + 8] | 32) === 110) j = i + 9;  // extension
        else if (buf[i + 3] === 46) j = i + 4;                           // ext.
        else j = i + 3;                                                  // ext
      } else bad = 1;
      if (!bad) {
        while (j < n && (buf[j] === 32 || buf[j] === 9)) j++;
        let cnt = 0;
        while (j < n && buf[j] >= 48 && buf[j] <= 57) { cnt++; j++; }
        if (cnt < 1 || cnt > 6) bad = 1;
        while (j < n && (buf[j] === 32 || buf[j] === 9)) j++;
        if (j < n && buf[j] === 13 && (j + 1 >= n || buf[j + 1] === 10)) j++;
        if (j < n && buf[j] !== 10) bad = 1;
        i = j;
      }
      while (i < n && buf[i] !== 10) i++;
      break;
    }
    bad = 1; i++;
  }
  pos = i + 1;
  if (op + 24 > out.length) { const b = Buffer.allocUnsafe(out.length * 2 + 65536); out.copy(b); out = b; }
  if (bad || dn === 0 || dn > 20) {
    out[op++]=73;out[op++]=78;out[op++]=86;out[op++]=65;out[op++]=76;out[op++]=73;out[op++]=68;out[op++]=10;
    continue;
  }
  let s = 0; // index in dig where the calling code starts
  if (!plus) {
    if (dig[0] === 0 && dig[1] === 0) s = 2;                             // 00 prefix
    else if (dig[0] === 0 && dig[1] === 1 && dig[2] === 1) s = 3;        // 011 prefix
    else if (dig[0] === 0) {                                            // bare trunk
      out[op++]=73;out[op++]=78;out[op++]=86;out[op++]=65;out[op++]=76;out[op++]=73;out[op++]=68;out[op++]=10;
      continue;
    }
    else if (dn === 10 && dig[0] >= 2) {                                 // North American
      out[op++] = 43; out[op++] = 49;
      for (let k = 0; k < 10; k++) out[op++] = dig[k] + 48;
      out[op++] = 10; continue;
    }
  }
  const rem = dn - s;
  let clen = 0, info = 0, code = 0;
  if (dig[s] === 0) { /* a calling code never starts with 0 */ }
  else if (dig[s] === 1) { clen = 1; info = 1024; code = 1; }            // +1, national 10
  else if (rem >= 2) {
    const c2 = dig[s] * 10 + dig[s + 1];
    info = T2[c2];
    if (info) { clen = 2; code = c2; }
    else if (rem >= 3) {
      const c3 = c2 * 10 + dig[s + 2];
      info = T3[c3];
      if (info) { clen = 3; code = c3; }
    }
  }
  if (!clen) {
    out[op++]=73;out[op++]=78;out[op++]=86;out[op++]=65;out[op++]=76;out[op++]=73;out[op++]=68;out[op++]=10;
    continue;
  }
  let ns = s + clen;                                                     // national start
  if ((info & 32768) && dig[ns] === 0) ns++;                             // trunk drop
  const nlen = dn - ns;
  if (nlen < 6 || nlen > 11 || !(info & (1 << nlen)) ||
      (dig[ns] === 0 && code !== 39) || (code === 1 && dig[ns] < 2)) {
    out[op++]=73;out[op++]=78;out[op++]=86;out[op++]=65;out[op++]=76;out[op++]=73;out[op++]=68;out[op++]=10;
    continue;
  }
  out[op++] = 43;
  for (let k = s; k < s + clen; k++) out[op++] = dig[k] + 48;
  for (let k = ns; k < dn; k++) out[op++] = dig[k] + 48;
  out[op++] = 10;
}
fs.writeFileSync('/output/' + name.slice(0, -2) + 'out', out.subarray(0, op));
