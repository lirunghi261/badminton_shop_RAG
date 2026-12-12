# Chatbot tuần 13–14

## Tuần 13 — So sánh và phản hồi

- Khi chatbot trích dẫn từ hai sản phẩm, bảng hiển thị tối đa ba cột sản phẩm. Mỗi hàng đối chiếu cùng mã thông số trong catalog, giữ đơn vị gốc. Ô thiếu giá trị hiển thị **Chưa có dữ liệu**. Giá và tồn lấy từ SKU đang bán.
- Khách chọn **Hữu ích** hoặc **Không hữu ích** dưới câu trả lời đã nhận từ API. Nếu gửi lỗi, giao diện cho phép thử lại. Backend ghi `rag.feedback` kèm mã yêu cầu và lựa chọn vào stdout. Không lưu câu hỏi, câu trả lời, token đánh giá hay thông tin khách trong sự kiện này. Muốn giữ lịch sử lâu dài, thu stdout bằng hệ thống log.

## Kiểm tra trên Windows

1. Bật Ollama và dùng cấu hình Atlas Vector Search hiện có. Xem [cách bật RAG](week10-12-duong.md). Từ thư mục repo chạy `npm.cmd run dev`, rồi mở [AI Advisor](http://localhost:5173/ai-advisor).
2. Gửi **So sánh độ cứng của Astrox 100ZZ và Arcsaber 7 Play**. Kiểm tra hai sản phẩm trên cùng hàng **Độ cứng thân vợt**, liên kết nguồn và khả năng cuộn ngang trong bảng trên mobile.
3. Bấm **Hữu ích**. DevTools → Network hiển thị `POST /api/rag/feedback` trả `204`. Terminal backend xuất hiện sự kiện `rag.feedback` với `rating: "helpful"`. Gửi một câu hỏi mới và bấm **Không hữu ích** để kiểm tra `not_helpful`.
4. Chạy `npm.cmd run test:week-12 -w server` để kiểm tra hợp đồng chat, phản hồi và đo từng bước. Ca giao diện có thể chạy bằng `npm.cmd run test:e2e -- --grep "advisor aligns catalog specifications"` sau khi cài dependencies của repo và trình duyệt Playwright.

## Tuần 14 — Đo độ trễ

```powershell
npm.cmd run rag:benchmark -w server
```

Script khởi động API trên một cổng localhost tạm, kết nối MongoDB ở chế độ đọc và đo từ lúc gửi HTTP tới lúc nhận xong JSON. Script gửi một lượt làm nóng, sau đó chạy tuần tự bốn câu hỏi hai vòng. Thời gian retrieval gồm lọc catalog, embedding, Atlas Vector Search và đọc lại SKU. Thời gian LLM đo bước gọi Qwen và kiểm tra payload lựa chọn. Lượt thiếu nguồn dừng trước khi gọi LLM.

Kết quả ngày 12/12/2026 trên máy dev với Atlas, `bge-m3` và `qwen2.5:7b`. Cả 8 lượt đo trả HTTP 200. Lượt làm nóng mất 42.741 ms và được tính riêng.

| Bước | Số mẫu | P50 | P95 |
|---|---:|---:|---:|
| Toàn bộ HTTP | 8 | 3.826 ms | 13.458 ms |
| Retrieval | 8 | 898 ms | 1.706 ms |
| LLM | 6 | 2.602 ms | 11.741 ms |

P95 dùng thứ hạng làm tròn lên và bằng thời gian lớn nhất ở cỡ mẫu này. Đây là số đo cục bộ với yêu cầu tuần tự và cấu hình hiện tại. Build, lint và 27 ca backend chọn lọc đều đạt. Ca UI có dữ liệu mô phỏng chạy trên Chrome 390 px để kiểm chứng cùng tiêu chí, ô thiếu dữ liệu và gửi lại đánh giá.

Kiểm tra thêm trên Chrome 390 px với Atlas và Ollama thật. Câu so sánh hiển thị độ cứng **Trung bình** cho Arcsaber 7 Play Limited và **Cứng** cho Astrox 100ZZ VA. Bấm **Hữu ích** nhận HTTP 204 và giao diện xác nhận đã ghi nhận phản hồi.

## Nghiệm thu trước khi nộp

Từ thư mục gốc repo trên Windows, chạy các lệnh sau:

```powershell
npm.cmd ci
npm.cmd run lint
npm.cmd run build
npm.cmd run test:week-12 -w server
npm.cmd run test:week-14 -w server
npm.cmd exec -- playwright install chromium
npm.cmd run test:e2e -- --grep "advisor|chatbot|bag suggestion|chat retries|chat keeps"
npm.cmd run rag:evaluate -w server -- --split evaluation
```

Lệnh Playwright trên chỉ chọn các ca chatbot. Trước khi demo, kiểm tra [API sẵn sàng](http://localhost:5000/api/ready) và gửi thử câu so sánh ở trên để xác nhận cả chuỗi từ Atlas tới Ollama. Dùng `RAG_MODE=ollama` và `RAG_CHAT_TIMEOUT_MS=120000` trong `server/.env` theo hướng dẫn cục bộ. API readiness kiểm tra MongoDB. Câu hỏi có nguồn mới kiểm tra được cả Atlas Vector Search và LLM. Giữ `server/.env` ngoài commit.

Tập đánh giá độc lập chạy với Atlas và BGE-M3 đạt Hit@1, Hit@3 và Hit@5 đều **9/9** trên các câu có nguồn. Cả **5/5** câu kỳ vọng không có kết quả đều trả rỗng. Đây là chỉ số truy xuất theo nhãn của 14 câu kiểm tra.

Build và lint đạt sau khi cài lại theo lockfile. Backend đạt **27/27** ca chọn lọc. Playwright Chromium đạt **8/8** ca chatbot, gồm căn hàng theo tiêu chí, ô thiếu dữ liệu, hai loại đánh giá, chọn SKU và thêm vào giỏ trình duyệt, đổi ngân sách, câu ngoài phạm vi, câu dài, hủy yêu cầu, lỗi mạng và thử lại, desktop và mobile.

Đo lại trên cùng máy sau nghiệm thu, với mô hình đã được nạp trước bởi Playwright. Cả **8/8** request trả 200. P50/P95 lần lượt là **2.980/6.142 ms** toàn bộ API, **700/1.571 ms** retrieval và **2.300/4.804 ms** LLM (6 lượt gọi). Các số này mô tả máy dev và cỡ mẫu hiện tại. Dùng số đo lượt nạp mô hình ở phần trên để chuẩn bị thời gian demo.
