# Tuần 14 · Kiểm thử và triển khai backend

Phạm vi của Nguyễn Ngọc Thiện gồm xác thực, phân quyền, đơn COD, tranh chấp tồn kho, upload ảnh, lọc HTML mô tả sản phẩm, cấu hình backend, log và phục hồi MongoDB.

## Cấu hình bản demo

Trên máy chủ Node.js, cài dependencies và build từ thư mục gốc. Đặt biến môi trường trong cấu hình của dịch vụ hoặc `server/.env` trên máy chủ, rồi chạy tiến trình dưới trình quản lý dịch vụ của môi trường triển khai.

```sh
npm ci
npm run build -w server
npm run start -w server
```

| Biến | Thiết lập cho demo |
|---|---|
| `NODE_ENV`, `PORT` | `production` và cổng nội bộ do môi trường chạy cấp. |
| `CLIENT_URL` | Origin HTTPS của frontend, gồm scheme và host, không có đường dẫn hoặc dấu `/` cuối. |
| `MONGODB_URI` | Kết nối TLS đến database demo trên replica set hỗ trợ giao dịch. Dùng tài khoản dành cho ứng dụng, có quyền cần thiết trên database demo. |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Hai giá trị riêng, đủ dài, lưu trong kho bí mật của máy chủ. |
| `TRUST_PROXY_HOPS` | Mặc định `0`. Dùng `1` khi Node chỉ nhận lưu lượng qua đúng một reverse proxy tin cậy và proxy ghi đè các header `X-Forwarded-*` do client gửi. |
| `RAG_MODE`, `RAG_OLLAMA_URL` | Dùng `ollama` cho demo RAG và trỏ đến Ollama mà backend truy cập được. Dùng `catalog` khi chỉ kiểm tra backend và checkout. |

Proxy `/api` và `/uploads` qua cùng origin HTTPS của frontend để tương thích với đường dẫn tương đối và cookie `SameSite=Lax`. Cho phép kích thước request lớn hơn 5 MB để phần bao multipart không làm từ chối tệp đúng giới hạn. Đối chiếu quyền truy cập MongoDB và tên database trước khi seed hoặc mở demo.

| Kiểm tra | Kết quả cần thấy |
|---|---|
| `GET /api/health` | HTTP `200` khi tiến trình API hoạt động. |
| `GET /api/ready` | HTTP `200` khi ping MongoDB thành công. HTTP `503` khi database không sẵn sàng. |
| Đăng nhập trên HTTPS | Cookie phiên có `Secure`, `HttpOnly` và `SameSite=Lax`. |
| Luồng sau khi triển khai | Đọc sản phẩm, mở ảnh GridFS, đặt COD trên dữ liệu demo, đọc lại đơn và đối chiếu tồn của đúng SKU. |

## Theo dõi log

Thu stdout và stderr về hệ thống log của dịch vụ. Dùng `server.started` để phát hiện lần khởi động, `http.request` để xem mẫu route, mã HTTP và thời gian xử lý, và `http.error` để xem loại lỗi máy chủ. `X-Request-Id` nối phản hồi HTTP với `http.request` và với `rag.chat` khi có. Log HTTP ghi mẫu route thay vì URL đầy đủ và chỉ lấy metadata cần thiết để theo dõi request.

Dùng `/api/health` để theo dõi tiến trình và `/api/ready` để quyết định có chuyển lưu lượng sang backend hay không. Khi `/api/ready` trả `503`, kiểm tra kết nối MongoDB từ máy chủ, quyền database, tình trạng replica set và log khởi động trước khi chuyển lưu lượng trở lại.

## Sao lưu và phục hồi

1. Kiểm tra tính năng backup của Atlas theo loại cluster. Nếu đã bật Cloud Backup, chọn bản chụp theo thời điểm cần phục hồi và khôi phục vào cluster đích dành riêng cho diễn tập. Atlas có thể xóa dữ liệu sẵn có trên cluster đích khi phục hồi ở cấp cluster. [Hướng dẫn snapshot Atlas](https://www.mongodb.com/docs/atlas/backup/cloud-backup/restore-from-snapshot/)
2. Nếu dùng MongoDB Database Tools, tạm dừng các luồng ghi khi tạo bản sao logic giới hạn trong database ứng dụng. Sao lưu toàn bộ database để giữ cả đơn hàng, tồn SKU, dữ liệu RAG và hai collection GridFS `catalogImages.files` và `catalogImages.chunks`. Phục hồi sang database thử nghiệm riêng bằng bản archive tương ứng. [mongodump](https://www.mongodb.com/docs/database-tools/mongodump/) · [mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/)
3. Trỏ backend kiểm thử sang bản phục hồi. Xác nhận `/api/ready` trả `200`, đối chiếu một đơn COD và tồn SKU, gửi lại với cùng khóa idempotency để kiểm tra đơn không bị tạo trùng, mở ảnh GridFS, và kiểm tra các index ứng dụng. Với demo Ollama, kiểm tra thêm trạng thái Atlas Vector Search trước khi chuyển lưu lượng.
4. Ghi lại thời điểm của bản sao, thời gian phục hồi, kết quả các bước đối chiếu và quyết định chuyển lưu lượng. Giữ database cũ để có đường quay lại cho đến khi xác nhận bản phục hồi.

## Chạy lại kiểm thử

```sh
npm run lint
npm run test:week-14 -w server
npm run test:week-12 -w server
```

Đặt `MONGODB_URI` và `TEST_MONGODB_URI` trỏ đến MongoDB replica set dùng riêng cho kiểm thử trước khi chạy các bộ có dữ liệu bên dưới.

```sh
npm run test:weeks-01-04 -w server
npm run test:week-07 -w server
npm run test:week-08 -w server
npm run test:week-09 -w server
```

## Kết quả kiểm chứng

Kiểm tra trên Node.js 26.13.0 và MongoDB 8.2.3, replica set cục bộ với database và dữ liệu riêng. TypeScript backend được build vào thư mục tạm. Tiến trình kiểm chứng chạy từ JavaScript đã build với `NODE_ENV=production`, dùng `RAG_MODE=catalog`.

| Hạng mục | Kết quả |
|---|---|
| Build và lint | Build backend và frontend đạt. Lint toàn repo đạt. |
| Hồi quy xác thực, phân quyền, quản trị và upload | Bộ kiểm thử tuần 01–04 đạt 101/101 kiểm tra, tuần 07 đạt 157/157, tuần 08 đạt 82/82. |
| COD, bảo mật API RAG và vận hành | Node test runner báo 34/34, gồm các bộ hồi quy trên, bộ COD tuần 09, các bộ RAG tuần 12 và ba ca mới tuần 14. Bộ COD kiểm tra giao dịch tồn kho và gửi đồng thời cùng khóa hoặc tranh SKU cuối. |
| Cookie và log | Phản hồi tạo tài khoản ở chế độ production có hai cookie `Secure`, `HttpOnly` và `SameSite=Lax`. Log chat và HTTP dùng cùng ID, có mã HTTP và thời gian xử lý. Ca lọc mô tả xác nhận giữ định dạng hợp lệ và loại thuộc tính, kiểu ngoài danh sách cho phép. |
| Phục hồi MongoDB cục bộ | Sau khi dừng MongoDB, `/api/health` trả `200` và `/api/ready` trả `503`. Từ lúc bắt đầu khôi phục thư mục dữ liệu đã được tắt an toàn tới khi `/api/ready` trả `200` mất 9,821 giây. Đọc lại được đơn COD 125.000 đồng và ảnh GridFS 631 byte. Gửi lại cùng khóa giữ đúng một đơn và tồn SKU vẫn là 2. Index duy nhất cho khóa idempotency còn nguyên. |

Còn chờ máy chủ demo và database Atlas đích để kiểm tra URL HTTPS, cookie qua trình duyệt, reverse proxy, backup Atlas và luồng thật sau khi triển khai.
