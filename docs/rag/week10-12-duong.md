# Chatbot tuần 10–12 · Tạ Đặng Anh Dương

Provider cho chat RAG tuần 12 là **Ollama chạy cục bộ**. BGE-M3 tạo embedding và Qwen2.5:7B chọn dữ kiện. Atlas Vector Search truy xuất ứng viên. Backend xác thực dữ kiện và dựng câu trả lời từ catalog.

## Bật trên Windows

1. Cài [Ollama cho Windows](https://ollama.com/download/windows) và mở ứng dụng. Trong PowerShell, chạy:

   ```powershell
   ollama pull bge-m3
   ollama pull qwen2.5:7b
   ollama list
   ```

2. Thêm các dòng sau vào `server/.env` trên máy chạy backend. Giữ cấu hình MongoDB và xác thực hiện có.

   ```dotenv
   RAG_MODE=ollama
   RAG_OLLAMA_URL=http://127.0.0.1:11434
   RAG_EMBED_MODEL=bge-m3
   RAG_EMBED_DIMENSIONS=1024
   RAG_CHAT_MODEL=qwen2.5:7b
   RAG_CHAT_TIMEOUT_MS=120000
   ```

3. Từ thư mục gốc repo, chạy lần lượt:

   ```powershell
   npm.cmd run rag:index -w server
   npm.cmd run rag:evaluate -w server -- --split evaluation
   npm.cmd run dev
   ```

4. Mở `/ai-advisor` trên địa chỉ Vite in trong terminal. Hỏi “VT-SK190-BLK giá bao nhiêu, còn hàng không?”. Đối chiếu SKU, giá và tồn trên thẻ nguồn với trang chi tiết. Hỏi tiếp “Viết bài luận lịch sử” để kiểm tra trường hợp ngoài phạm vi. Trong Network, kiểm tra `POST /api/rag/chat`, `requestId`, `answer` và `citedProducts`.

5. Kiểm tra riêng retrieval bằng PowerShell:

   ```powershell
   $body = @{query='Quấn cán Yonex dưới 50 nghìn'; topK=3} | ConvertTo-Json
   Invoke-RestMethod http://localhost:5000/api/rag/retrieve -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | ConvertTo-Json -Depth 10
   ```

Nếu nhận 503, kiểm tra MongoDB, `ollama list` và chạy lại job index. Nếu nhận 504, kiểm tra thời gian tải mô hình trên máy. Để dùng lại bản tư vấn catalog của nhóm, đặt `RAG_MODE=catalog` rồi khởi động lại backend. Ollama cục bộ dùng được khi để trống khóa API.

## Tài liệu và chỉ mục

Mỗi sản phẩm công khai ứng với một document có `productId`, `slug`, đường dẫn, thương hiệu, danh mục và `contentVersion`. Bản [dữ liệu Tuần 10](week10-products.json) có 31 tài liệu. Văn bản bỏ HTML, các câu mẫu từ dữ liệu demo và phần mô tả dài trùng với mô tả ngắn. Các thông số và thuộc tính SKU được giữ theo catalog. Mỗi tài liệu ngắn gắn với một sản phẩm nên dùng nguyên tài liệu làm đơn vị truy xuất.

Xuất lại dữ liệu từ thư mục gốc bằng `npm.cmd run rag:plan -- --output ../docs/rag/week10-products.json`. Mã sản phẩm và đường dẫn của bản đã kiểm tra giữ nguyên. Có 30 tài liệu đổi `contentVersion` sau khi bỏ câu mẫu. Chạy lại job index để cập nhật vector tương ứng. Giá và tồn lấy từ biến thể tại lúc truy vấn.

BGE-M3 tạo vector 1.024 chiều cho câu hỏi và nội dung sản phẩm. `rag:index` ghi vào `rag_documents` và tạo Atlas Vector Search index `rag_product_vectors` với cosine. Job chuẩn bị embedding trước khi ghi, dùng lại vector khi model, số chiều và phiên bản nội dung khớp, rồi chuyển document rời catalog công khai sang `inactive` và bỏ vector. Chạy lại job sau khi cập nhật catalog. Nếu thay trọng số, dùng tag phiên bản mới. Cấu hình index hiện có phải khớp với số chiều của model.

Ở chế độ `ollama`, backend dùng `$vectorSearch` trên các ứng viên thuộc catalog công khai, lọc theo phiên bản schema và model, rồi kết hợp điểm vector với tên và SKU. Backend đọc lại giá, tồn và thuộc tính như size `2XL` từ cùng một SKU trước khi lấy `topK`. Tài khoản truy xuất cần quyền `find` trên các collection đọc và `listSearchIndexes` trên `rag_documents`. Tài khoản chạy job cần thêm quyền ghi collection và quyền tạo search index nếu chưa được khởi tạo. [MongoDB Vector Search](https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/)

## Luồng trả lời

```mermaid
sequenceDiagram
  participant U as AI Advisor
  participant S as Express
  participant M as Ollama
  participant D as Catalog MongoDB Atlas
  U->>S: Câu hỏi và lịch sử ngắn
  S->>D: Đọc catalog công khai và nhận diện bộ lọc
  S->>M: Embedding câu hỏi
  S->>D: Atlas Vector Search với embedding câu hỏi
  S->>S: Kết hợp điểm vector, tên model và SKU
  S->>D: Đọc lại giá, tồn và lọc cùng SKU
  S->>M: Chọn nguồn và dữ kiện hỗ trợ từ context
  S->>S: Kiểm tra chỉ số nguồn và dữ kiện
  S-->>U: Trả câu tiếng Việt, nguồn, bộ lọc và requestId
```

Mô hình chọn bằng chứng bằng JSON có schema. Backend chỉ hiển thị nội dung được chọn trong catalog và số liệu SKU đã kiểm tra. Khi nguồn rỗng hoặc mô hình chọn chỉ số không tồn tại, chatbot yêu cầu làm rõ. Chi phí API của mô hình local bằng 0; log tách số token khỏi nội dung hội thoại.

Backend giới hạn cửa sổ ngữ cảnh Qwen ở 2.048 token và giữ model trong bộ nhớ sau lượt dùng. Với câu hỏi về một trường nhận diện được như mức căng, độ cứng, kích cỡ hoặc giá/tồn, Ollama chỉ nhận dữ kiện thuộc trường phù hợp. Backend đối chiếu chỉ số với đúng tập dữ kiện đã gửi. Câu hỏi bảo hành cho sản phẩm thiếu dữ kiện bảo hành được trả về để làm rõ. Chế độ `catalog` dùng cho phát triển khi chưa cấu hình Ollama.

## Kiểm chứng

Giữ 32 câu đã dùng để chỉnh hệ thống trong [tập chỉnh tham số](week10-tuning.jsonl). [Tập đánh giá](week10-evaluation.jsonl) có 14 câu mới, không trùng câu hỏi hoặc nguồn mong đợi với tập chỉnh tham số. Hai tập có nhãn, nguồn và hành vi mong đợi, gồm tình huống thiếu thông tin và ngoài phạm vi.

Chạy riêng từng tập với chế độ truy xuất đã cấu hình. Lệnh mặc định dùng tập chỉnh tham số. Chạy tập đánh giá sau khi chốt cấu hình.

```powershell
npm.cmd run rag:evaluate -w server -- --split tuning
npm.cmd run rag:evaluate -w server -- --split evaluation
npm.cmd run test:week-10-rag -w server
```

Báo cáo JSON ghi chế độ, model, số chiều, số câu có kết quả vector, Hit@5 và Precision@5. Hit@5 là tỷ lệ câu có ít nhất một nguồn đúng trong năm kết quả đầu. Precision@5 chia số nguồn đúng cho năm vị trí trên mỗi câu có đáp án, kể cả khi trả ít hơn năm kết quả. Câu không có đáp án được kiểm tra riêng bằng số lần trả rỗng đúng. Mục tiêu nghiệm thu Hit@5 là ít nhất 80% trên tập đánh giá ở chế độ `ollama`.

Ngày 10/12/2026, index Atlas `rag_product_vectors` báo `READY` với 31 sản phẩm. Lần đồng bộ kế tiếp dùng lại cả 31 vector. Tập đánh giá độc lập gồm 14 câu chạy với BGE-M3 1.024 chiều. Hit@5 đạt **100% (9/9)**, Precision@5 đạt **22,2% (10/45)** và **5/5** câu không có nguồn được trả rỗng đúng. Atlas trả kết quả vector cho 10 câu trước khi lọc theo SKU. `POST /api/rag/retrieve` với “Áo Yonex size 2XL” trả `200` và chỉ chứa `YX-OB26147-ORG-2XL` còn hàng.

Tập chỉnh tham số gồm 32 câu cũng chạy với cùng index và model. Hit@5 đạt 100% (22/22), Precision@5 đạt 22,7% (25/110) và 10/10 câu không có nguồn được trả rỗng đúng.

Sau khi dọn văn bản, chạy lại chế độ tra cứu catalog trên MongoDB Atlas. Cột “Đủ nguồn trong top 3” yêu cầu cả hai nguồn xuất hiện với câu so sánh. Kết quả này kiểm tra danh sách sản phẩm truy xuất. Giá, tồn và câu trả lời hoàn chỉnh cần kiểm tra qua luồng chat.

| Tập | Số câu | Hit@1 | Hit@3 | Đủ nguồn trong top 3 | Trả rỗng đúng |
|---|---:|---:|---:|---:|---:|
| Chỉnh tham số | 32 | 22/22 | 22/22 | 22/22 | 10/10 |
| Đánh giá | 14 | 9/9 | 9/9 | 9/9 | 5/5 |

Kết quả dưới đây được đo trước khi dọn dữ liệu, trên 32 câu hiện dùng để chỉnh tham số.

| Chế độ đo trên catalog thật | Hit@1 | Hit@3 | Trả rỗng đúng |
|---|---:|---:|---:|
| Từ khóa ban đầu | 22/22 | 22/22 | 9/10 |
| Sau điều chỉnh nhận diện mã | 22/22 | 22/22 | 10/10 |
| Hybrid với Ollama và BGE-M3 | 22/22 | 22/22 | 10/10 |

Đây là tập đánh giá phát triển có nhiều câu nêu rõ model. Số liệu hybrid đo khả năng truy xuất sản phẩm trong bộ 32 câu. Bộ kiểm thử backend chạy bằng `npm.cmd run test:week-12 -w server` và đạt 20/20 ca.

### Kiểm thử API chat với Ollama

`POST /api/rag/chat` đạt **16/16 ca** với MongoDB Atlas, BGE-M3 và Qwen2.5:7B. Cả 9 câu có đáp án gọi LLM và dẫn đúng nguồn. Mã sản phẩm, đường dẫn, giá và tồn của từng SKU được đối chiếu với API chi tiết sản phẩm. Cả 7 câu không có dữ kiện phù hợp yêu cầu làm rõ và trả nguồn rỗng. Câu hỏi về mức căng của Yonex Astrox 100ZZ VA trả đúng **28 lbs**. Câu ngoài phạm vi có nhắc tên sản phẩm đã được đưa tới Qwen để kiểm tra nhánh không chọn dữ kiện.

### Kiểm tra đổi ngân sách trên AI Advisor

Ngày 10/12/2026, kiểm tra trên trình duyệt với MongoDB và Ollama (`bge-m3`, `qwen2.5:7b`). Gửi ba câu liên tiếp trong cùng hội thoại tại `/ai-advisor`.

| Câu hỏi | Giới hạn API áp dụng | Kết quả trên giao diện |
|---|---:|---|
| Tìm vợt Yonex dưới 2 triệu | 2.000.000 đồng | Hai vợt Yonex có liên kết nguồn, giá 939.000 và 1.200.000 đồng |
| Dưới 1 nghìn đồng thì sao? | 1.000 đồng | Báo chưa tìm thấy sản phẩm, không hiển thị liên kết nguồn |
| Vậy tối đa 2 triệu | 2.000.000 đồng | Hiển thị lại hai vợt Yonex trong ngân sách |
