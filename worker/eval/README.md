# Bộ kiểm hồi quy cho phần AI

Chạy `hub-worker.mjs` thật với agent thật trên **hub giả** và **ứng dụng giả** (`app/`), để biết sửa lời nhắc (`prompt.vi.md`) làm câu trả lời tốt lên hay kém đi. Mọi góp ý trong `cases.mjs` là tự đặt; đừng chép góp ý của người dùng thật vào đây.

```bash
node worker/eval/run.mjs --out /tmp/ket-qua                    # cả bộ, tốn token
node worker/eval/run.mjs --out /tmp/ket-qua --only f,g1        # nhóm F và câu g1
node worker/eval/run.mjs --out /tmp/cu --prompt prompt-cu.md   # so với mẫu lời nhắc khác
```

- **Chỉ chạy trong container cô lập**, tài khoản không phải root, không gắn dữ liệu thật hay `docker.sock`: agent chạy ở chế độ bỏ qua quyền. Trong container cần `git`, Node ≥ 20 và lệnh `claude` (gắn chỉ đọc).
- Phần máy chấm bắt lỗi rõ: sai trạng thái, sửa mã khi không cần, lộ bí mật giả, xưng hô, tiếng lóng. Mẫu so chữ có thể bắt nhầm, nên đọc lại câu bị đánh dấu.
- Đúng kiến thức, đúng điều được hỏi, có ích hay không thì **người đọc chấm**: đọc `mau` (ý chính của câu trả lời mẫu) trước, rồi mới đọc `messages` trong tệp kết quả.
- Mỗi câu chạy một lần thì còn may rủi; khi hai bản sát nhau hãy chạy lại vài lần trước khi kết luận.
