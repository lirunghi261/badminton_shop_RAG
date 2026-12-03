# Xác minh Tuần 12 — Nguyễn Phát Khang

## Kết luận

Phần giao diện và hợp đồng client cho chat RAG của Khang đã hoàn thành. Trang
trợ lý không còn tự tạo câu trả lời từ catalog ở client: nó gửi `POST
/api/rag/chat`, hiển thị đúng các trường server trả về và có trạng thái chờ,
hủy, thử lại, lỗi và hỏi thêm thông tin.

Lỗi `503 RAG_UNAVAILABLE` của server mặc định đã được sửa. Bootstrap server nay
gắn `createCatalogChatService()`: service xếp hạng catalog active theo câu hỏi,
rồi đọc lại sản phẩm live để trả `citedProducts` có SKU, giá và tồn. Giải pháp
này không dùng LLM hay Vector Search; hai phần đó vẫn là bước mở rộng sau.

## Hạng mục đã kiểm chứng

| Hạng mục | Bằng chứng | Kết quả |
| --- | --- | --- |
| Hợp đồng client | `client/src/api/rag/chat.api.ts` gửi `{ message, history }`; type hóa `answer`, `citedProducts`, `needsClarification`, `missingFields`, error envelope. | Đạt |
| Luồng trang tư vấn | `AiAdvisorPage` dùng `AdvisorChatPanel` gọi API, không tải catalog để giả làm chat. | Đạt |
| Service chạy mặc định | `server/src/server.ts` gắn `createCatalogChatService()` vào `createApp`; service đọc lại nguồn qua `loadRagLiveProducts`. | Đạt ở kiểm thử inject dependency |
| Giao diện trạng thái | Loading, cảnh báo phản hồi chậm, hủy bằng `AbortController`, lỗi theo mã API, retry và clarification. | Đạt |
| Liên kết nguồn | Thẻ nguồn nhận `citedProducts` từ API và chỉ dùng `path` dạng `/products/<slug>` do server trả. | Đạt ở mức mã nguồn |
| API chạy với catalog thật | `POST /api/rag/chat` cho câu hỏi “Tìm vợt Yonex dưới 1,5 triệu” trả `200`, 2 vợt Yonex còn hàng và 2 `path` hợp lệ. | Đạt cục bộ |
| Không hồi quy Tuần 11 | Bảo toàn các kiểm tra Top-k/link/add-to-cart cũ. | 8/8 |

## Kết quả lệnh kiểm tra

| Lệnh | Kết quả |
| --- | --- |
| `npm run test:week-12-khang` | 9/9 kiểm tra tĩnh đạt |
| `npm run test:week-11` | 8/8 kiểm tra hồi quy đạt |
| `npm run lint -w client` | Đạt |
| `npm run build -w client` | Đạt |
| `npm run test:week-12 -w server` | 10/10 handler và catalog-chat test đạt |
| `POST /api/rag/chat` với MongoDB cục bộ | `200`; 2 citedProducts Yonex, giá/tồn/SKU được trả lại từ catalog live |
| `GET /api/products/:slug` với 2 nguồn trả về | 2/2 HTTP `200` |

Chi tiết máy đọc được nằm tại
[kết quả kiểm tra Tuần 12](evidence/week12-khang-ui-results.json).

## Cần nghiệm thu tiếp theo

1. Kiểm thử click từng thẻ nguồn bằng trình duyệt với dữ liệu thật, gồm nguồn
   hết hàng/đã ẩn, không có nguồn, timeout, rate-limit và câu hỏi thiếu dữ liệu.
2. Nếu ghép Vector Search/LLM, giữ service live-product làm bước kiểm tra cuối
   và không để provider tự tạo link, SKU, giá hoặc tồn kho.
