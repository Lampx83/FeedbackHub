# Quy trình nghiệp vụ và kiểm thử trong Feedback Hub (đợt 1)

Trạng thái: chủ hub đã duyệt 30/12/2026.

## Mục đích

Nhóm phân tích nghiệp vụ (BA) đang giữ bảng quy trình trong Excel, nhóm kiểm thử giữ kết quả trong một tệp Excel khác, góp ý thì ở hub. Ba nơi không nối với nhau nên không trả lời được: bước nào chưa có chức năng, chức năng nào chưa ai kiểm, lỗi nào đã sửa mà chưa kiểm lại. Hub nối chúng thành một chuỗi:

`quy trình → bước → chức năng → kịch bản → kết quả của từng người kiểm → góp ý → kiểm lại`

## Cách làm đã chọn

- **Đã chọn:** nối thành một chuỗi ngay trong hub, dùng chung dự án, tài khoản, phân quyền và bảng góp ý.
- Không chọn: dùng công cụ kiểm thử có sẵn (thêm một hệ thống, không nối với góp ý); chỉ lưu tệp Excel đính kèm (không tính được độ phủ).

## Phạm vi đợt 1

1. **Bảng quy trình.** Quy trình có nhiều bước; bước có mã, vai trò, thao tác, đầu vào/ra, thời hạn, bước tiếp, nơi trả về khi không đạt, đánh dấu (giữ nguyên, sửa, bổ sung, thừa), nguồn, lịch sử trước/sau. Xem dạng bảng, theo cột vai trò, và sơ đồ làn bơi vẽ tự động.
2. **Trao đổi và điểm cần xác nhận** ở từng quy trình hoặc từng bước, có tên người và ngày, có câu trả lời đã chốt.
3. **Danh mục chức năng** nối nhiều–nhiều với bước.
4. **Kiểm thử.** Kịch bản theo chức năng, đợt kiểm, người kiểm, kết quả; ma trận chức năng × người kiểm; ô lệch ý; danh sách cần kiểm lại.
5. **Nhập, xuất Excel** theo mẫu các nhóm đang dùng; luôn xem trước khi ghi.
6. **Bảng điều khiển** mới: chuỗi độ phủ, đang chờ ai, tiến độ kiểm theo dự án.

Đợt 2: yêu cầu và tiêu chí đạt. Đợt 3: AI soạn nháp, gói giao việc cho AI lập trình.

## Quy tắc

- Bật riêng cho từng dự án (`features.processTable`, `features.testing`), mặc định tắt. Hộp góp ý hiện có không đổi.
- Mỗi bảng có `projectId`; quyền kiểm ở API.
- Hai vai trò mới: `reviewer` (xem, trao đổi, trả lời điểm cần xác nhận; không sửa) và `tester` (thêm quyền ghi kết quả kiểm của chính mình).
- Kết quả kiểm là phán quyết của **người**: chỉ chính người kiểm ghi được, token cá nhân (AI) bị từ chối. Nhập từ Excel giữ tên người kiểm và ghi rõ là kết quả nhập; không ghi đè kết quả người kiểm đã tự ghi trên hub.
- Trạng thái "đã có trên hệ thống" của bước suy ra từ kết quả kiểm của chức năng nối với nó, không gõ tay khi đã có kết quả.
- Mũi tên trong sơ đồ: nét liền khi người dùng khai bước tiếp; nét chấm khi chỉ suy từ thứ tự trong bảng.
- Không xoá hẳn: bỏ bước, chức năng, kịch bản là lưu trữ (`archivedAt`).
- Kết quả "Chưa đạt" tạo góp ý gắn với chức năng (`contentRef = function:<mã>`); góp ý hoàn thành thì chức năng vào danh sách cần kiểm lại.
- Tệp Excel tải lên là dữ liệu không đáng tin: giới hạn dung lượng tệp, dung lượng giải nén và số dòng; xuất ra thì chặn công thức.
