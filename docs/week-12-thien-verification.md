# Tuần 12 Nguyễn Ngọc Thiện

Tuần 14–20/12/2026. Phần Backend theo kế hoạch gồm rà soát validation, rate limit, timeout, cấu hình khóa LLM và log theo `requestId`. [Kế hoạch 15 tuần](https://drive.google.com/file/d/1hY_w7xwVt9CdzQynzEsW_g_B8xuFIlNo/view) · [Bàn giao tuần 11](week-11-thien-verification.md)

| Hạng mục | Kết quả |
|---|---|
| Validation | Kiểm tra JSON tối đa 48 KiB và schema của tin nhắn, lịch sử. Từ chối trường ngoài schema và role ngoài `user`/`assistant` trước khi gọi service. |
| Rate limit | Tối đa 10 yêu cầu mỗi IP mỗi phút theo mặc định. Vượt ngưỡng trả `429` cùng `Retry-After`. Kiểm tra ngưỡng trước khi đọc body. |
| Timeout | Mặc định 20 giây từ lúc gọi service. Hết hạn trả `504` và phát tín hiệu hủy. Khi client ngắt kết nối, backend phát tín hiệu hủy công việc đang chạy. |
| Khóa LLM | Backend đọc `RAG_LLM_API_KEY` từ biến môi trường hoặc `server/.env`. File mẫu để trống và `server/.env` được Git bỏ qua. |
| Log và phản hồi | UUID do server tạo xuất hiện trong `X-Request-Id`, JSON phản hồi và log. Mỗi log ghi sự kiện, mã yêu cầu, trạng thái và thời lượng. Nội dung chat, prompt, lỗi thô và khóa không được ghi vào log tuyến chat. |

## Bàn giao tích hợp

- Truyền service của Dương vào `createApp({ ragChat })` ở điểm khởi động backend. Service nhận input chuẩn hóa và `{ requestId, signal }`, trả `{ answer, citedProducts, needsClarification, missingFields }`. Response HTTP bổ sung `requestId`.
- Khi tích hợp, đưa `signal` xuống các lời gọi embedding, retrieval, đọc catalog và LLM có hỗ trợ hủy. Lấy `RAG_LLM_API_KEY` từ cấu hình server khi tạo client LLM. Báo `RagChatUnavailableError` khi cấu hình, provider hoặc index chưa sẵn sàng để HTTP trả lỗi `503`.
- Bộ đếm rate limit áp dụng theo IP mà Express nhận được, lưu trong từng tiến trình. Nếu triển khai qua reverse proxy, cấu hình `trust proxy` theo proxy đã xác minh để tách IP khách. Nhiều replica cần kho đếm dùng chung nếu muốn một ngưỡng toàn hệ thống.

Đối chiếu nhánh GitHub của Dương thấy nhánh đang ở `95a7df3`, chưa có service chat. Yêu cầu hợp lệ hiện trả `503 RAG_UNAVAILABLE` trên app mặc định. Nghiệm thu chat với Atlas và LLM thật, kiểm tra nguồn trích dẫn và đối chiếu giá/tồn theo SKU cần chạy sau khi ghép service. [Hợp đồng Retrieval và Chat](contracts/rag-api.md)

## Kiểm chứng

Build server, build client và lint toàn repo đều đạt. Bộ tuần 12 chạy qua HTTP localhost với service giả lập và không cần MongoDB hay khóa LLM thật. Cả 8 ca đều đạt, gồm tuyến chưa gắn service, input hợp lệ và request ID qua CORS, input ngoài schema, lỗi phân tích JSON và giới hạn body, rate limit, timeout, ngắt kết nối và kiểm tra log/response khi service gặp lỗi.

```powershell
npm run test:week-12 -w server
npm run build
npm run lint
```
