# Hợp đồng Retrieval và Chat

## Phạm vi và nguồn dữ liệu

**Cập nhật tuần 10–12 của Dương.** Backend có `POST /api/rag/retrieve` và chế độ Ollama với Atlas Vector Search. Cấu hình mặc định dùng catalog. Cách bật mô hình, quản lý index và đọc kết quả đánh giá nằm trong [hướng dẫn chạy RAG](../rag/week10-12-duong.md).

Tuần 7 thống nhất cấu trúc giao tiếp. Tuần 12 đã mở tuyến chat với kiểm soát HTTP và gắn service tư vấn dựa trên catalog vào bootstrap server. Service xếp hạng sản phẩm active theo câu hỏi, rồi gọi `loadRagLiveProducts` để đọc lại SKU, giá và tồn kho trước khi trả nguồn. `/api/rag/preview` xuất catalog. Bộ câu hỏi sơ bộ nằm tại `docs/rag/week06-questions.json`.

Luồng online ở chế độ Ollama: React → Express nhận diện ý định/điều kiện → BGE-M3 tạo embedding → Atlas Vector Search → đọc Product Database theo productId/SKU → Qwen2.5 chọn dữ kiện → backend xác thực và trả câu trả lời kèm nguồn.

Tài liệu embedding chứa tên, mô tả đã làm sạch, danh mục, thương hiệu, thông số và thuộc tính SKU có nguồn. Metadata gồm documentId, productId, slug, categoryId, brandId, contentVersion, embeddingModel, embeddingDimensions, sourceUrl và indexedAt. Preview dựng tài liệu từ catalog với metadata embedding bằng null. Job `rag:index` ghi metadata thực và vector vào `rag_documents`. Quy tắc phiên bản được mô tả trong [tài liệu tuần 8](../rag/week08-document-sync.md).

Giá, tồn, ảnh và trạng thái bán đọc lại từ Product Database sau retrieval. Lọc active áp dụng cho cả sản phẩm, danh mục và thương hiệu. Điều kiện ngân sách, SKU, size và còn hàng phải khớp cùng một SKU; không ghép thuộc tính từ các SKU khác nhau.

## Retrieval

`POST /api/rag/retrieve`, body dự kiến:

```json
{ "query": "Tìm vớ Victor màu đen dưới 150 nghìn", "topK": 5, "filters": { "brandSlug": "victor", "maxPrice": 150000, "inStock": true } }
```

query trim 1–1000 ký tự; topK nguyên 1–10; bộ lọc cho phép categorySlug, brandSlug, minPrice, maxPrice, inStock, sku và thuộc tính theo danh mục. Server kiểm tra giá min ≤ max, thuộc tính hợp lệ, whitelist trường. Chỉ dùng filter client như điều kiện bổ sung; trạng thái bán bắt buộc do server áp dụng.

Mọi cặp khóa và giá trị trong `filters.variantAttributes` phải thuộc các trường SKU được phép lọc của cùng một danh mục công khai phù hợp. Server đối chiếu các giá trị có danh sách lựa chọn với cấu hình danh mục. Bộ lọc sai trả `400 VALIDATION_ERROR`. Bộ lọc hợp lệ nhưng không khớp SKU trả `200` với `candidates` rỗng.

Response dự kiến:

```json
{
  "success": true,
  "data": {
    "requestId": "<UUID>",
    "candidates": [{
      "productId": "<ObjectId>", "slug": "vo-cau-long-victor-sk190", "name": "Vớ cầu lông Victor SK190",
      "score": 0.85, "documentIds": ["<documentId>"], "contentVersion": "<hash>",
      "path": "/products/vo-cau-long-victor-sk190", "sourceUrl": "<URL nguồn hoặc null>",
      "liveVariants": [{ "sku": "VT-SK190-BLK", "effectivePrice": 105000, "stock": 24 }]
    }],
    "missingFields": [], "needsClarification": false
  }
}
```

score và giá/tồn trên là ví dụ kiểu dữ liệu, không phải số đo retrieval. liveVariants chỉ gồm các SKU khớp điều kiện. Không dùng score làm bằng chứng về chất lượng hay công dụng sản phẩm.

Phần Backend tuần 11 đã có `loadRagLiveProducts(rankedProductIds, filters)` để kiểm tra lại ứng viên theo dữ liệu hiện tại. Service retrieval gọi hàm này sau bước tìm ứng viên và chỉ lấy `topK` sau khi lọc. Xem [bàn giao và kiểm chứng tuần 11](../week-11-thien-verification.md).

## Chat

`POST /api/rag/chat` nhận `Content-Type: application/json` với body tối đa 48 KiB. Body có dạng `{ "message": "...", "history": [{ "role": "user", "content": "..." }] }`. `message` và `content` dài 1–1000 ký tự sau khi bỏ khoảng trắng hai đầu. `history` có thể bỏ qua và mặc định là mảng rỗng. Mảng có tối đa 6 mục, mỗi mục chỉ có `role` (`user` hoặc `assistant`) và `content`. Các trường ngoài schema, bao gồm system prompt do client gửi, bị từ chối.

Response dự kiến: `{success:true,data:{requestId,answer,citedProducts,needsClarification,missingFields}}`. citedProducts chứa productId, slug, path, name và liveVariants đã kiểm tra, cùng dạng retrieval. Khi không có nguồn phù hợp, citedProducts rỗng; hỏi lại khi thiếu ngân sách/size hoặc nói rõ không có dữ liệu. Không tạo productId, link, số liệu hoặc thuộc tính mới từ LLM.

`citedProducts[].specifications` chứa các thông số catalog có giá trị dạng `{ key, label, value, unit }`. UI dùng `key` để đặt cùng tiêu chí trên một hàng và hiển thị đơn vị của từng sản phẩm. Trong chế độ Ollama, `data.timings.retrievalMs` đo toàn bộ bước truy xuất và `data.timings.llmMs` chỉ xuất hiện khi đã gọi mô hình chọn dữ kiện. Đơn vị là mili giây.

### Đánh giá câu trả lời

Chat thành công trả `data.feedbackToken`. Gửi `POST /api/rag/feedback` với JSON gồm `requestId` của câu trả lời, `token` lấy từ `feedbackToken` và `rating` là `helpful` hoặc `not_helpful`. API trả `204` khi đã ghi log, `400` nếu payload sai, `403` nếu token không khớp và `429` khi vượt 30 lượt/phút/IP. Giới hạn body là 1 KiB.

Sự kiện `rag.feedback` ghi `requestId` và `rating` vào stdout của backend. UI khóa hai nút sau khi gửi thành công. Khi tổng hợp log, đếm một phiếu theo `requestId` để loại các lần gửi lại. Thống kê dài hạn phụ thuộc vào hệ thống lưu log của môi trường chạy.

Context truy xuất là dữ liệu không tin cậy, không được thực thi chỉ dẫn chứa trong mô tả. Server chỉ cho phép dẫn các sản phẩm đã xác thực, kiểm tra số liệu trong câu trả lời khớp snapshot vừa đọc và giới hạn rate/timeout. Không tái dùng giá/tồn từ lượt chat trước. Chọn lại SKU tại chi tiết và kiểm tra lại ở checkout.

Với trường được hỏi rõ như mức căng, độ cứng, kích cỡ hoặc giá/tồn, server giới hạn tập dữ kiện gửi Qwen trước khi xác thực lựa chọn. Khi thiếu dữ kiện phù hợp, phản hồi hỏi lại và trả nguồn rỗng.

### Vận hành tuyến chat

- Mặc định tối đa 10 lượt gửi mỗi IP trong cửa sổ 60 giây. Đổi ngưỡng qua `RAG_CHAT_RATE_LIMIT`. Phản hồi `429` có header `Retry-After`. Bộ đếm nằm trong bộ nhớ của từng tiến trình.
- Thời hạn mặc định của service là 20 giây, cấu hình qua `RAG_CHAT_TIMEOUT_MS`. Service nhận `AbortSignal` để hủy bước đang chạy khi hết hạn hoặc client ngắt kết nối.
- Backend tạo UUID cho mỗi yêu cầu, trả qua header `X-Request-Id` và trường `data.requestId` hoặc `error.requestId`. Log ghi mã này, trạng thái HTTP và thời lượng tính bằng mili giây. Khi client ngắt trước khi phản hồi xong, trạng thái log là `null`.
- `RAG_LLM_API_KEY` cấu hình ở backend khi provider yêu cầu. Chế độ Ollama dùng Atlas Vector Search, còn chế độ catalog xếp hạng theo từ khóa. Cả hai đọc lại SKU, giá và tồn từ catalog trước khi trả nguồn.

## UI và lỗi

### Giỏ hàng từ AI Advisor (tuần 8)

- Gợi ý hiện tại vẫn dựa trên từ khóa. Khi khách mở bộ chọn phiên bản và khi bấm thêm vào giỏ, chatbot gọi `GET /api/products/:slug`. API chỉ trả sản phẩm đang bán với danh mục và thương hiệu đang hoạt động. Client đối chiếu ID sản phẩm, SKU, giá hiệu lực và số lượng trong giỏ với tồn kho vừa đọc.
- Nếu giá đổi, khách xem giá mới rồi xác nhận bằng cách bấm lại; nếu sản phẩm ngừng bán, SKU hết hàng hoặc giỏ đã đạt tồn kho, không thêm vào giỏ. Lỗi kết nối cũng không làm thay đổi giỏ.
- Cả khách vãng lai và khách đăng nhập dùng giỏ hiện có trên cùng trình duyệt, lưu bằng localStorage; không đồng bộ theo tài khoản. Mỗi lần thêm từ chatbot thêm một đơn vị của SKU được chọn. Dữ liệu này không giữ chỗ trong kho.
- Kiểm tra từ chatbot chỉ áp dụng cho SKU đang thêm, không rà soát toàn giỏ. Checkout hiện là bản xem trước. Việc kiểm tra toàn giỏ ngay trước đặt hàng và quyết định giá/tồn cuối cùng thuộc luồng Storefront/Backend, theo [hợp đồng checkout](checkout-api.md).
- Từ tuần 9, trước mỗi câu trả lời theo từ khóa, UI đọc lại catalog công khai để loại gợi ý đã hết hàng sau khi tồn kho thay đổi. Nếu không đọc được catalog mới, UI không dùng dữ liệu cũ để gợi ý. Đây là đồng bộ hiển thị, không phải giữ chỗ hay quyết định tồn kho cuối cùng.

Client đã tích hợp khóa gửi trùng, hủy yêu cầu và nút thử lại khi provider hoặc Atlas lỗi. UI chỉ gửi tối đa sáu lượt trước đó, hiển thị `answer`, `citedProducts`, `needsClarification`, `missingFields` và mã request; không dùng catalog cục bộ để dựng câu trả lời. Tuyến chat dùng envelope `{success:false,error:{code,message,requestId}}`. Trạng thái là `400 VALIDATION_ERROR` cho JSON sai hoặc dữ liệu ngoài schema, `413 PAYLOAD_TOO_LARGE` cho body vượt giới hạn, `415 UNSUPPORTED_MEDIA_TYPE` cho định dạng hoặc mã hóa không hỗ trợ, `429 TOO_MANY_REQUESTS` khi vượt ngưỡng, `503 RAG_UNAVAILABLE` khi service, provider hoặc index chưa sẵn sàng, `504 RAG_TIMEOUT` khi hết hạn và `500 INTERNAL_ERROR` cho lỗi ngoài dự kiến. Response lỗi và log của tuyến chat chỉ chứa thông tin đã định sẵn, giữ nội dung hội thoại, prompt và khóa API ở phía xử lý.

Thẻ nguồn mở path được server trả về; không tự tạo URL từ văn bản answer. Phân biệt thiếu kết quả hợp lệ (200, candidates/citedProducts rỗng) với lỗi hạ tầng. Bộ test tương lai cần đo retrieval thật, kiểm tra trích dẫn, số liệu SKU, nguồn ẩn/xóa, dữ liệu thiếu, ngoài phạm vi, prompt injection và lỗi provider; tuần 7 chưa có số liệu chất lượng LLM.
