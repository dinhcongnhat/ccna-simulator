// The words the builder itself puts on the pages. BOOK_LANG=en builds the English edition from books/en.
export const en = process.env.BOOK_LANG === 'en';
const vi = {
  more: 'tiếp', term: 'Kỳ', chapter: 'Chương', goals: 'Học xong chương này', contents: 'Trong chương này',
  legal: 'Giáo trình do OneNetLab biên soạn. Mọi khung console trong sách được chạy trên trình mô phỏng của OneNetLab.<br>CCNA, Cisco và IOS là nhãn hiệu của Cisco Systems, Inc. OneNetLab hoạt động độc lập, không liên kết với Cisco.',
  note: 'Ghi nhớ', warn: 'Cẩn thận', tip: 'Mẹo', real: 'Thực tế',
  quiz: 'Câu hỏi ôn tập', question: 'Câu', choose: (n) => `chọn ${n}`, answers: 'Đáp án và giải thích',
  id: 'Mã', level: 'Mức', minutes: 'phút', open: 'Mở console ngay trên trang này',
  steps: 'Các bước', step: 'Bước', results: 'Đối chiếu kết quả', after: 'Nhìn lại',
  check: 'Bấm <b>Kiểm tra</b> trong khung console. Hệ thống đọc cấu hình bạn vừa làm, chạy phép thử trên chính mạng của bạn rồi so với các mục dưới đây.',
  item: 'Mục kiểm tra', before: 'Khi chưa làm', done: 'Khi hoàn thành', pass: 'Đạt', fail: 'Chưa đạt', open0: 'Chưa trả lời',
};
const english = {
  more: 'continued', term: 'Term', chapter: 'Chapter', goals: 'After this chapter you can', contents: 'In this chapter',
  legal: 'Written by OneNetLab. Every console in this book was run on the OneNetLab simulator.<br>CCNA, Cisco and IOS are trademarks of Cisco Systems, Inc. OneNetLab is independent and not affiliated with Cisco.',
  note: 'Remember', warn: 'Careful', tip: 'Tip', real: 'In practice',
  quiz: 'Review questions', question: 'Question', choose: (n) => `choose ${n}`, answers: 'Answers and explanations',
  id: 'ID', level: 'Level', minutes: 'min', open: 'Open the console on this page',
  steps: 'Steps', step: 'Step', results: 'Check your results', after: 'Looking back',
  check: 'Press <b>Check</b> in the console panel. It reads the configuration you just made, runs the tests on your own network and compares them with the items below.',
  item: 'Item', before: 'Before', done: 'When finished', pass: 'Pass', fail: 'Not yet', open0: 'Not answered',
};
export const w = en ? english : vi;
