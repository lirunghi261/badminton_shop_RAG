# Tuần 11 Nguyễn Ngọc Thiện

Theo [kế hoạch 15 tuần](https://drive.google.com/file/d/1hY_w7xwVt9CdzQynzEsW_g_B8xuFIlNo/view), phần Backend của Thiện trong tuần 07–13/12/2026 gồm rà soát service truy xuất, kiểm tra quyền MongoDB và đọc lại giá/tồn theo SKU. Đầu vào là mã sản phẩm ổn định từ catalog tuần 10 và [hợp đồng Retrieval](contracts/rag-api.md).

## Kế hoạch và trạng thái

| Công việc | Kết quả cần kiểm tra | Trạng thái |
|---|---|---|
| Rà soát service truy xuất | Xác minh nhánh của Dương và cách service chuyển ứng viên vào bước kiểm tra catalog | Đã đối chiếu code hiện có và ghi yêu cầu tích hợp. Chờ service retrieval để review và kiểm thử qua endpoint. |
| Kiểm tra quyền MongoDB | Đối chiếu quyền thực tế của tài khoản backend với quyền cần cho retrieval và ingestion | Đã kiểm tra trên Atlas và ghi nhận quyền rộng hơn nhu cầu retrieval. |
| Đọc lại giá/tồn theo SKU | Xác minh nguồn công khai, đường dẫn hiện tại và điều kiện khớp trên cùng một SKU | Đã triển khai hàm đọc catalog theo lô và thêm kiểm thử tích hợp. |

## Rà soát service truy xuất

Nhánh của Dương trên GitHub ở commit `95a7df3`. Module RAG hiện có `/api/rag/preview`, trình dựng document và kế hoạch đồng bộ theo phiên bản. Atlas của dự án chưa có collection `rag_documents` tại thời điểm kiểm tra. Review `$vectorSearch`, lexical fallback và kiểm thử `POST /api/rag/retrieve` cần service được đưa lên nhánh để đối chiếu.

- Service retrieval dùng cùng model và số chiều cho embedding câu hỏi, document và index. Chỉ truy vấn index khi sẵn sàng và áp dụng bộ lọc trạng thái, schema và model theo hợp đồng. [Tài liệu `$vectorSearch`](https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/)
- Cả ứng viên vector và lexical phải đi qua `loadRagLiveProducts`. Gộp metadata truy xuất theo `productId` sau bước kiểm tra. Lấy đủ ứng viên cho bước lọc, sau đó mới cắt `topK` để ứng viên đã ẩn hoặc hết hàng không chiếm chỗ của ứng viên còn hợp lệ.
- Kiểm thử tích hợp cần phân biệt kết quả rỗng hợp lệ với lỗi provider, index hoặc truy vấn catalog. Điểm xếp hạng và phiên bản nội dung lấy từ metadata truy xuất. Đường dẫn, giá và tồn lấy từ catalog tại lượt truy vấn.

## Kiểm tra quyền MongoDB Atlas

`connectionStatus` với `showPrivileges: true` xác nhận tài khoản backend có vai trò `readWriteAnyDatabase`. Quyền quan sát được gồm `find`, `insert`, `update`, `remove`, `listSearchIndexes`, `createSearchIndexes`, `updateSearchIndex` và `dropSearchIndex` trên phạm vi tất cả database. Đây là quyền của kết nối backend hiện tại. Cuộc kiểm tra chỉ dùng lệnh đọc. [Tài liệu `connectionStatus`](https://www.mongodb.com/docs/manual/reference/command/connectionstatus/)

| Thành phần | Quyền theo phạm vi collection |
|---|---|
| Retrieval | `find` trên `rag_documents`, `products`, `brands`, `categories` trong database dự án |
| Job đồng bộ | `find` trên catalog và `find`, `insert`, `update` trên `rag_documents`. Cần `remove` nếu job xóa document vật lý. |
| Tài khoản cấu hình index | Quyền tạo hoặc cập nhật index trên `rag_documents`. Cấp `listSearchIndexes` cho tài khoản kiểm tra trạng thái index. |

Khi triển khai quyền hẹp hơn, dùng kết nối riêng cho retrieval và job đồng bộ. MERN Admin và luồng đơn hàng dùng quyền ghi cho nghiệp vụ riêng, nên thay quyền của tài khoản backend hiện tại bằng vai trò chỉ đọc sẽ làm hỏng các luồng đó. [Vai trò tùy chỉnh Atlas](https://www.mongodb.com/docs/atlas/security-add-mongodb-roles/) · [Quyền MongoDB Search](https://www.mongodb.com/docs/manual/reference/privilege-actions/#mongodb-search-index-actions)

## Đọc lại giá và tồn kho theo SKU

`loadRagLiveProducts` nhận danh sách `productId` đã xếp hạng và bộ lọc nội bộ đã được xác thực. Hàm truy vấn MongoDB primary theo lô, giữ thứ tự ứng viên và gộp mã trùng. Danh sách mã rỗng hoặc toàn mã sai trả kết quả rỗng ngay. Sản phẩm, danh mục và thương hiệu phải còn `active` và chưa bị xóa. Đường dẫn lấy theo slug hiện tại.

Lọc thương hiệu và danh mục ở cấp sản phẩm. Giá hiệu lực, `inStock: true`, SKU, `colorName` và các cặp khóa/giá trị trong `variantAttributes` phải cùng khớp một biến thể. `inStock` bỏ trống hoặc `false` cho phép đọc thông tin SKU đã hết hàng. Khi giá hoặc tồn đổi, lượt đọc kế tiếp lấy giá/tồn mới. Checkout vẫn tự kiểm tra lại trước khi đặt đơn.

Đã đối chiếu chỉ đọc trên Atlas. Cả **31 sản phẩm và 80 SKU** công khai khớp với catalog về đường dẫn, giá theo công thức checkout và tồn kho gốc. Bộ lọc `inStock: true` giữ **29 sản phẩm và 78 SKU**, mỗi SKU đều có tồn lớn hơn 0.

Build và lint toàn repo đều đạt. Các bộ kiểm thử tuần 9–11 chạy trên MongoDB replica set cục bộ đều đạt, gồm 13 ca con. Bốn ca của tuần 11 kiểm tra thứ tự ứng viên và trạng thái catalog, giá theo công thức checkout, giới hạn ngân sách trên cùng SKU, cùng các thay đổi giá/tồn, slug hoặc trạng thái sau khi đã xếp hạng.

Chạy lại bộ tuần 11 với MongoDB riêng.

```powershell
$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:27017'
npm run test:week-11 -w server
```
