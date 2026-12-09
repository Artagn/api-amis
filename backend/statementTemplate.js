// Excel template for bank statements (sổ phụ) whose bank export does not match
// the automatic column detection. The first sheet is the data sheet (the importer
// reads only the first sheet); the second sheet explains how to fill it in.
import * as XLSX from 'xlsx';

export const TEMPLATE_HEADERS = [
  'Ngày giao dịch',
  'Số tham chiếu',
  'Số tiền ghi có',
  'Số tiền ghi nợ',
  'Nội dung chuyển khoản'
];

// Rows pre-formatted as text in the date column, so Excel keeps "05/12/2026"
// as typed instead of re-reading it as a month/day date on non-Vietnamese locales.
const PREFORMATTED_ROWS = 1000;

const EXAMPLE_ROWS = [
  ['05/12/2026', 'FT26339001', 2700000, '', 'DH-261205-0001 thanh toan don hang'],
  ['05/12/2026', 'FT26339002', 1000000, '', 'CT DEN:5678 DH2612050002 dot 1'],
  ['06/12/2026', 'FT26340003', '', 150000, 'Phi quan ly tai khoan'],
  ['07/12/2026', 'FT26341004', 1450000, '', 'TT DH2612050003 DH2612050004']
];

const GUIDE_LINES = [
  ['HƯỚNG DẪN ĐIỀN SỔ PHỤ NGÂN HÀNG'],
  [],
  ['1. Điền dữ liệu vào sheet đầu tiên ("SoPhu"), bắt đầu từ dòng 2. Giữ nguyên dòng tiêu đề.'],
  ['2. Mỗi file chỉ chứa giao dịch của MỘT tài khoản ngân hàng; chọn đúng tài khoản khi nhập trên CRM.'],
  ['3. Ngày giao dịch: dạng dd/mm/yyyy (ví dụ 05/12/2026) hoặc yyyy-mm-dd.'],
  ['4. Số tiền ghi có = tiền VÀO tài khoản. Chỉ các dòng này được dùng để đối chiếu đơn hàng.'],
  ['   Số tiền ghi nợ = tiền RA (phí, chi trả...): có thể để trống, CRM tự bỏ qua.'],
  ['   Số tiền nhập số thuần (2700000) hoặc có dấu phân cách (2.700.000).'],
  ['5. Nội dung chuyển khoản: chép nguyên văn từ sao kê. CRM tìm mã đơn hàng trong nội dung để tự ghép,'],
  ['   kể cả khi ngân hàng bỏ dấu "-" (DH2612050002) hoặc thêm chữ phía trước (CT DEN:...).'],
  ['6. Số tham chiếu (mã giao dịch của ngân hàng) nên điền: giúp CRM bỏ qua dòng trùng khi nhập lại cùng file.'],
  ['7. Không cần xoá dòng trống; dòng "Tổng cộng" hay dòng không có ngày/số tiền sẽ tự bị bỏ qua.'],
  [],
  ['VÍ DỤ (không nhập sheet này):'],
  TEMPLATE_HEADERS,
  ...EXAMPLE_ROWS
];

/** Build the template workbook and return it as an .xlsx Buffer. */
export function buildStatementTemplate() {
  const data = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS]);
  for (let r = 1; r <= PREFORMATTED_ROWS; r++) {
    data[XLSX.utils.encode_cell({ r, c: 0 })] = { t: 's', v: '', z: '@' };
  }
  data['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: PREFORMATTED_ROWS, c: TEMPLATE_HEADERS.length - 1 } });
  data['!cols'] = [{ wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 16 }, { wch: 60 }];

  const guide = XLSX.utils.aoa_to_sheet(GUIDE_LINES);
  guide['!cols'] = [{ wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 16 }, { wch: 60 }];
  // Thousands separators on the example amounts
  const firstExampleRow = GUIDE_LINES.length - EXAMPLE_ROWS.length;
  for (let r = firstExampleRow; r < GUIDE_LINES.length; r++) {
    for (const c of [2, 3]) {
      const cell = guide[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.z = '#,##0';
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, data, 'SoPhu');
  XLSX.utils.book_append_sheet(workbook, guide, 'Huong dan');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}
