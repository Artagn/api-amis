// VietQR (NAPAS 247) payload builder, following the EMVCo merchant-presented QR format.
// Scanning the QR in a Vietnamese banking app pre-fills the beneficiary bank,
// account number, amount and transfer content. Built locally: no external API.

/**
 * Common Vietnamese banks and their NAPAS BINs. Any other BIN can still be entered
 * manually when creating a bank account.
 */
export const VIETQR_BANKS = [
  { bin: '970436', code: 'VCB', name: 'Vietcombank' },
  { bin: '970415', code: 'ICB', name: 'VietinBank' },
  { bin: '970418', code: 'BIDV', name: 'BIDV' },
  { bin: '970405', code: 'VBA', name: 'Agribank' },
  { bin: '970407', code: 'TCB', name: 'Techcombank' },
  { bin: '970422', code: 'MB', name: 'MB Bank' },
  { bin: '970416', code: 'ACB', name: 'ACB' },
  { bin: '970432', code: 'VPB', name: 'VPBank' },
  { bin: '970423', code: 'TPB', name: 'TPBank' },
  { bin: '970403', code: 'STB', name: 'Sacombank' },
  { bin: '970437', code: 'HDB', name: 'HDBank' },
  { bin: '970441', code: 'VIB', name: 'VIB' },
  { bin: '970443', code: 'SHB', name: 'SHB' },
  { bin: '970431', code: 'EIB', name: 'Eximbank' },
  { bin: '970426', code: 'MSB', name: 'MSB' },
  { bin: '970448', code: 'OCB', name: 'OCB' },
  { bin: '970440', code: 'SEAB', name: 'SeABank' },
  { bin: '970449', code: 'LPB', name: 'LPBank' },
  { bin: '970428', code: 'NAB', name: 'Nam A Bank' },
  { bin: '970409', code: 'BAB', name: 'Bac A Bank' },
  { bin: '970425', code: 'ABB', name: 'ABBank' },
  { bin: '970412', code: 'PVCB', name: 'PVcomBank' },
  { bin: '970454', code: 'VCCB', name: 'BVBank (Bản Việt)' },
  { bin: '970429', code: 'SCB', name: 'SCB' },
  { bin: '970419', code: 'NCB', name: 'NCB' },
  { bin: '970400', code: 'SGICB', name: 'Saigonbank' },
  { bin: '970433', code: 'VIETBANK', name: 'Vietbank' },
  { bin: '970438', code: 'BVB', name: 'BaoViet Bank' },
  { bin: '970452', code: 'KLB', name: 'KienlongBank' },
  { bin: '970430', code: 'PGB', name: 'PGBank' },
  { bin: '970427', code: 'VAB', name: 'VietABank' },
  { bin: '970408', code: 'GPB', name: 'GPBank' },
  { bin: '970424', code: 'SHBVN', name: 'Shinhan Bank' }
];

// EMVCo limits the "purpose of transaction" field (62-08) to 25 characters.
export const MAX_TRANSFER_CONTENT_LENGTH = 25;

/** Remove Vietnamese diacritics and characters banks commonly reject. */
export function sanitizeTransferContent(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 .-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), as required by EMVCo QR. */
export function crc16(str) {
  let crc = 0xffff;
  for (const byte of Buffer.from(str, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(id, value) {
  const v = String(value);
  if (v.length > 99) throw new Error(`VietQR field ${id} is too long.`);
  return `${id}${String(v.length).padStart(2, '0')}${v}`;
}

/**
 * Build the VietQR payload string.
 * @param {object} p
 * @param {string} p.bin            NAPAS bank BIN (6 digits)
 * @param {string} p.accountNumber  beneficiary account number
 * @param {number} [p.amount]       amount in VND (integer); omitted -> payer enters it
 * @param {string} [p.content]      transfer content (sanitized, max 25 chars)
 */
export function buildVietQrPayload({ bin, accountNumber, amount, content }) {
  if (!/^\d{6}$/.test(String(bin || ''))) throw new Error('BIN ngân hàng phải gồm 6 chữ số.');
  if (!/^[A-Za-z0-9]{1,19}$/.test(String(accountNumber || ''))) {
    throw new Error('Số tài khoản chỉ gồm chữ và số, tối đa 19 ký tự.');
  }
  const cleanContent = sanitizeTransferContent(content);
  if (cleanContent.length > MAX_TRANSFER_CONTENT_LENGTH) {
    throw new Error(`Nội dung chuyển khoản tối đa ${MAX_TRANSFER_CONTENT_LENGTH} ký tự (đang có ${cleanContent.length}).`);
  }
  const hasAmount = Number.isFinite(amount) && amount > 0;

  const merchantAccount =
    tlv('00', 'A000000727') +                                   // NAPAS GUID
    tlv('01', tlv('00', bin) + tlv('01', accountNumber)) +      // beneficiary bank + account
    tlv('02', 'QRIBFTTA');                                      // transfer to account

  let payload =
    tlv('00', '01') +                     // payload format indicator
    tlv('01', hasAmount ? '12' : '11') +  // 12 = dynamic (amount fixed), 11 = static
    tlv('38', merchantAccount) +
    tlv('53', '704') +                    // VND
    (hasAmount ? tlv('54', String(Math.round(amount))) : '') +
    tlv('58', 'VN') +
    (cleanContent ? tlv('62', tlv('08', cleanContent)) : '');

  payload += '6304';
  return payload + crc16(payload);
}
