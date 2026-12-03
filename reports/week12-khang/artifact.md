# Báo cáo tiến độ Tuần 12 — phần Nguyễn Phát Khang

## Mục đích

Cập nhật có kiểm chứng cho phần việc của Nguyễn Phát Khang (User) trong báo cáo
Tuần 12 của đề tài Badminton Shop RAG. Báo cáo gốc là
`Tuan12_BaoCaoTienDo_BadmintonShopRAG.docx`; bản xuất giữ bố cục báo cáo của
nhóm, nhưng chỉ kết luận về phạm vi Khang đã được kiểm tra.

## Nội dung cập nhật

- Client typed `POST /api/rag/chat` với response `answer`, `citedProducts`,
  `needsClarification` và `missingFields`; bootstrap server gắn service tư vấn
  dựa trên catalog active.
- Giao diện tư vấn gọi API thay cho prototype cục bộ; có loading, báo chậm,
  hủy request, retry, lỗi theo mã API, hỏi thêm dữ liệu và thẻ nguồn mở đường
  dẫn server trả về sau khi kiểm tra.
- Bằng chứng build/lint và kiểm tra HTTP/catalog được ghi rõ, gồm phản hồi 200
  với MongoDB cục bộ và ba đường dẫn nguồn hợp lệ. Vector Search/LLM chưa triển
  khai; cần tiếp tục nghiệm thu click UI trên trình duyệt khi ghép provider.

## Đầu ra

- `Tuan12_BaoCaoTienDo_BadmintonShopRAG_lam_lai.docx`
- `docs/week-12-khang-verification.md`
- `docs/evidence/week12-khang-ui-results.json`
